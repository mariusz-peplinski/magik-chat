import { app, BrowserWindow, ipcMain, IpcMainEvent } from 'electron';
import type { SpawnOptions } from 'child_process';
import * as path from 'path';
import { spawn, ChildProcess, execSync } from 'child_process';
import * as os from 'os';
import * as fs from 'fs';

let mainWindow: BrowserWindow | null = null;
const activeProcesses = new Map<string, ChildProcess>();

const DATA_DIR = path.join(os.homedir(), '.magik-chat');
const SAVED_MESSAGES_FILE = path.join(DATA_DIR, 'saved-messages.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function getSavedMessages(): any[] {
  ensureDataDir();
  if (!fs.existsSync(SAVED_MESSAGES_FILE)) return [];
  try {
    return JSON.parse(fs.readFileSync(SAVED_MESSAGES_FILE, 'utf-8'));
  } catch {
    return [];
  }
}

function saveMessage(msg: any) {
  ensureDataDir();
  const messages = getSavedMessages();
  messages.push(msg);
  fs.writeFileSync(SAVED_MESSAGES_FILE, JSON.stringify(messages, null, 2));
}

function deleteSavedMessage(id: string) {
  ensureDataDir();
  const messages = getSavedMessages().filter((m) => m.id !== id);
  fs.writeFileSync(SAVED_MESSAGES_FILE, JSON.stringify(messages, null, 2));
}

const DEFAULT_SETTINGS = {
  verifyPrompt: 'Please verify the accuracy of the following message. Point out any errors, omissions, or misleading statements.',
  consolidationPrompt: 'I asked multiple AI models the same question. Please consolidate their answers into one comprehensive, factual response. Include information that only some models mentioned. Point out any outliers, contradictions, or likely hallucinations.\n\nQuestion: {question}\n\n{answers}',
};

function getSettings(): any {
  ensureDataDir();
  if (!fs.existsSync(SETTINGS_FILE)) return { ...DEFAULT_SETTINGS };
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8')) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(settings: any) {
  ensureDataDir();
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

console.log('[Magik Chat] Main process starting. Persistence handlers registered.');

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.argv.includes('--dev')) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  activeProcesses.forEach((proc) => proc.kill());
  activeProcesses.clear();
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (mainWindow === null) createWindow();
});

interface AgentConfig {
  cmd: string;
  args: (prompt: string) => string[];
  shell: boolean;
}

function resolveAgentCmd(cmd: string): string {
  try {
    if (process.platform === 'win32') {
      const result = execSync(`where "${cmd}"`, {
        encoding: 'utf-8',
        timeout: 5000,
        windowsHide: true,
      });
      const lines = result.trim().split('\r\n').map((l) => l.trim()).filter(Boolean);
      const exe = lines.find((l) => l.toLowerCase().endsWith('.exe'));
      const cmdFile = lines.find((l) => l.toLowerCase().endsWith('.cmd'));
      const batFile = lines.find((l) => l.toLowerCase().endsWith('.bat'));
      return exe || cmdFile || batFile || lines[0] || cmd;
    } else {
      const result = execSync(`which "${cmd}"`, { encoding: 'utf-8', timeout: 5000 });
      return result.trim() || cmd;
    }
  } catch {
    return cmd;
  }
}

const agents: Record<string, AgentConfig> = {
  kimi: { cmd: resolveAgentCmd('kimi'), args: (p) => ['--print', '--output-format', 'text', '--final-message-only', '-p', p], shell: false },
  'claude-opus': { cmd: resolveAgentCmd('claude'), args: (p) => ['--model', 'opus', '-p', p], shell: false },
  'claude-sonnet': { cmd: resolveAgentCmd('claude'), args: (p) => ['--model', 'sonnet', '-p', p], shell: false },
  codex: { cmd: resolveAgentCmd('codex'), args: (p) => ['exec', p, '--skip-git-repo-check'], shell: true },
  'gemini-pro': { cmd: resolveAgentCmd('gemini'), args: (p) => ['-m', 'gemini-2.5-pro', '-p', p], shell: true },
  'gemini-flash': { cmd: resolveAgentCmd('gemini'), args: (p) => ['-m', 'gemini-2.5-flash', '-p', p], shell: true },
};

function stripAnsi(str: string): string {
  return str
    .replace(/\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]/g, '')
    .replace(/\x1b\][\x20-\x7e]*\x07/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

// Kimi outputs a lot of TUI progress noise to stdout even in --print mode.
// This filters out spinner frames, context bars, and incremental typing.
function filterKimiOutput(stdout: string): string {
  const lines = stdout.split('\n');
  const braille = /^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣾⣷⣯⣟⡿⢿⣻⣽]/;
  const noisePatterns = [
    braille,
    /^context:\s*\d/,
    /^Loading\s/,
    /^Scanning\s/,
    /^Restoring\s/,
    /^Thinking\.\.\./,
    /^\s*[🌑🌒🌓🌔🌕🌖🌗🌘🌙⭕]\s*$/,
    /^\s*$/, // empty lines
  ];

  const clean = lines.filter((line) => {
    return !noisePatterns.some((p) => p.test(line));
  });

  // Kimi prints the response cumulatively (each frame adds a word).
  // Keep only lines that are NOT a prefix of a later line.
  const deduped: string[] = [];
  for (const line of clean) {
    const last = deduped[deduped.length - 1];
    if (last && line.startsWith(last)) {
      deduped[deduped.length - 1] = line;
    } else {
      deduped.push(line);
    }
  }

  return deduped.join('\n').trim();
}

ipcMain.on(
  'send-prompt',
  (event: IpcMainEvent, data: { agent: string; prompt: string; id: string; cwd?: string }) => {
    const { agent, prompt, id, cwd } = data;
    const config = agents[agent];

    if (!config) {
      event.reply('agent-error', { id, error: `Unknown agent: ${agent}` });
      return;
    }

    const args = config.args(prompt);

    // Codex needs an attached stdin that is immediately closed so it does not
    // hang waiting for interactive input. All other agents can ignore stdin.
    const stdio = agent === 'codex'
      ? (['pipe', 'pipe', 'pipe'] as const)
      : (['ignore', 'pipe', 'pipe'] as const);

    const options: SpawnOptions = {
      shell: config.shell,
      stdio: stdio as any,
      cwd: cwd && cwd.trim() ? cwd.trim() : os.homedir(),
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
      },
    };

    const proc = spawn(config.cmd, args, options);
    activeProcesses.set(id, proc);

    if (agent === 'codex') {
      proc.stdin?.end();
    }

    let stdout = '';
    let stderr = '';

    proc.stdout?.on('data', (chunk: Buffer) => {
      const text = stripAnsi(chunk.toString());
      stdout += text;
      event.reply('agent-chunk', { id, chunk: text, stderr: false });
    });

    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = stripAnsi(chunk.toString());
      stderr += text;
      event.reply('agent-chunk', { id, chunk: text, stderr: true });
    });

    proc.on('close', (code: number | null) => {
      activeProcesses.delete(id);
      const finalStdout = agent === 'kimi' ? filterKimiOutput(stdout) : stdout;
      event.reply('agent-done', { id, code, stdout: finalStdout, stderr });
    });

    proc.on('error', (err: Error) => {
      activeProcesses.delete(id);
      event.reply('agent-error', { id, error: err.message });
    });
  }
);

ipcMain.on('cancel-prompt', (_event: IpcMainEvent, id: string) => {
  const proc = activeProcesses.get(id);
  if (proc) {
    proc.kill();
    activeProcesses.delete(id);
  }
});

// Persistence IPC handlers
ipcMain.handle('get-saved-messages', () => getSavedMessages());
ipcMain.handle('save-message', (_event, msg) => saveMessage(msg));
ipcMain.handle('delete-saved-message', (_event, id) => deleteSavedMessage(id));
ipcMain.handle('get-settings', () => getSettings());
ipcMain.handle('save-settings', (_event, settings) => saveSettings(settings));
