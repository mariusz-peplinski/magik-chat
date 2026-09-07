import { spawn, execFile, ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { PROVIDERS } from '../shared/catalog';
import type { AgentDone, AgentStats, SendRequest, Settings } from '../shared/types';

const execFileP = promisify(execFile);
const WIN = process.platform === 'win32';
// Windows CreateProcess limit is 32767 chars; keep headroom for the other args.
const MAX_ARGV_PROMPT = 30000;
// Progress logs are kept for display only; cap what we hold in memory.
const MAX_STDERR = 64 * 1024;

interface Resolved {
  cmd: string;
  prefix: string[];
}

const resolveCache = new Map<string, Promise<Resolved | null>>();

async function whereAll(bin: string): Promise<string[]> {
  try {
    const { stdout } = await execFileP(WIN ? 'where' : 'which', [bin], { timeout: 5000, windowsHide: true });
    return stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Finds a CLI on PATH. On Windows, npm installs `.cmd`/`.ps1` shims that cannot
 * be spawned without a shell (and cmd.exe mangles quotes/newlines in prompts),
 * so npm shims are unwrapped into the real target: either `node <pkg>/bin/x.js`
 * or the packaged `<pkg>/bin/x.exe`.
 */
export function resolveBin(bin: string): Promise<Resolved | null> {
  let cached = resolveCache.get(bin);
  if (!cached) {
    cached = resolveUncached(bin);
    resolveCache.set(bin, cached);
  }
  return cached;
}

async function resolveUncached(bin: string): Promise<Resolved | null> {
  const found = await whereAll(bin);
  if (!WIN) return found[0] ? { cmd: found[0], prefix: [] } : null;

  const exe = found.find((f) => /\.exe$/i.test(f));
  if (exe) return { cmd: exe, prefix: [] };
  const shim = found.find((f) => /\.cmd$/i.test(f));
  if (!shim) return null;

  const body = fs.readFileSync(shim, 'utf-8');
  const target = body.match(/"%dp0%\\(node_modules\\[^"]+\.(?:js|exe))"/i);
  if (!target) return null;
  const file = path.join(path.dirname(shim), target[1]);
  if (/\.exe$/i.test(file)) return { cmd: file, prefix: [] };
  const node = (await whereAll('node')).find((f) => /\.exe$/i.test(f));
  return node ? { cmd: node, prefix: [file] } : null;
}

/** Map of provider key -> resolved executable path (null when not installed). */
export async function detectProviders(): Promise<Record<string, string | null>> {
  const entries = await Promise.all(PROVIDERS.map(async (p) => {
    const r = await resolveBin(p.bin);
    return [p.key, r ? [r.cmd, ...r.prefix].join(' ') : null] as const;
  }));
  return Object.fromEntries(entries);
}

export function stripAnsi(str: string): string {
  return str
    .replace(/\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]/g, '')
    .replace(/\x1b\][^\x07]*\x07/g, '')
    .replace(/\r\n?/g, '\n');
}

interface Command {
  args: string[];
  /** Prompt delivered on stdin (avoids OS argv limits and shell quoting). */
  stdin?: string;
}

const READONLY_CLAUDE_TOOLS = 'Read,Glob,Grep,WebSearch,WebFetch';
const READONLY_HINT =
  'Constraints: you are in read-only mode. You may read files and search the web, but must not create, modify or delete files, and must not run commands with side effects.\n\n';

function buildCommand(req: SendRequest, settings: Settings, cwd: string): Command {
  const { provider, model, toolMode, effort } = req;
  let { prompt } = req;
  const full = toolMode === 'full';
  const eff = effort !== 'default' ? effort : null;

  switch (provider) {
    case 'claude':
      return {
        args: [
          '-p', '--output-format', 'json', '--no-session-persistence',
          ...(model ? ['--model', model] : []),
          ...(settings.claudeSafeMode ? ['--safe-mode'] : []),
          ...(eff ? ['--effort', eff] : []),
          ...(full ? ['--dangerously-skip-permissions'] : ['--allowedTools', READONLY_CLAUDE_TOOLS]),
        ],
        stdin: prompt,
      };
    case 'codex':
      return {
        args: [
          'exec', '-', '--skip-git-repo-check', '--color', 'never', '--ephemeral',
          ...(model ? ['-m', model] : []),
          ...(eff ? ['-c', `model_reasoning_effort="${eff}"`] : []),
          ...(full ? ['--dangerously-bypass-approvals-and-sandbox'] : ['-s', 'read-only']),
        ],
        stdin: prompt,
      };
    case 'kimi':
      // Prompt mode auto-approves regular tools and cannot be combined with -y/--auto/--plan,
      // so read-only is only a prompt-level constraint here.
      // stream-json yields clean assistant text (text mode prefixes bullets and echoes to stderr).
      if (!full) prompt = READONLY_HINT + prompt;
      return { args: ['-p', prompt, '--output-format', 'stream-json', ...(model ? ['-m', model] : [])] };
    case 'agy': {
      // Headless mode auto-denies every permission prompt, so tools only work with the skip flag;
      // plan mode turns any write into a plan artifact instead. Gemini model keys are effort-less
      // bases that require --effort; other models bake it in.
      const bare = /^gemini/.test(model) && !/-(low|medium|high)$/.test(model);
      const agyEffort = bare ? eff ?? 'medium' : null;
      return {
        args: [
          '-p', prompt, '--output-format', 'text', '--add-dir', cwd, '--dangerously-skip-permissions',
          ...(model ? ['--model', model] : []),
          ...(agyEffort ? ['--effort', agyEffort] : []),
          ...(full ? [] : ['--mode', 'plan']),
        ],
      };
    }
    case 'copilot':
      return {
        args: [
          '-p', prompt, '-s', '--no-color', '--no-auto-update', '--no-ask-user',
          '--allow-all-tools', '--allow-all-urls',
          ...(model ? ['--model', model] : []),
          ...(full ? ['--allow-all-paths'] : ['--deny-tool', 'write', '--deny-tool', 'shell']),
        ],
      };
    case 'opencode':
      return {
        args: [
          'run', '--dir', cwd,
          ...(model ? ['-m', model] : []),
          ...(eff ? ['--variant', eff] : []),
          ...(full ? ['--dangerously-skip-permissions'] : ['--agent', 'plan']),
          prompt,
        ],
      };
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}

// --- Output post-processing -------------------------------------------------

interface Final {
  content: string;
  stats: Partial<AgentStats>;
}

function parseClaudeJson(stdout: string): Final {
  try {
    const j = JSON.parse(stdout.trim());
    const usage = j.usage || {};
    const tokens = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens']
      .reduce((n, k) => n + (Number(usage[k]) || 0), 0);
    const content = j.is_error ? `Error: ${j.result || j.error || 'unknown'}` : String(j.result ?? '');
    return { content, stats: { costUsd: j.total_cost_usd, tokens: tokens || undefined } };
  } catch {
    return { content: stdout, stats: {} };
  }
}

/** Kimi stream-json: one JSON object per line; assistant lines carry the answer. */
function parseKimiStream(stdout: string): string {
  const parts: string[] = [];
  for (const line of stdout.split('\n')) {
    const text = kimiLine(line);
    if (text) parts.push(text);
  }
  return parts.length ? parts.join('\n\n').trim() : stdout.replace(/^• ?/gm, '').trim();
}

function kimiLine(line: string): string | null {
  if (!line.trim().startsWith('{')) return null;
  try {
    const j = JSON.parse(line);
    if (j.role === 'assistant' && typeof j.content === 'string') return j.content;
    if (j.role === 'error' || j.type === 'error') return `Error: ${j.content || j.message || line}`;
  } catch {
    /* partial line */
  }
  return null;
}

function parseCodexTokens(stderr: string): number | undefined {
  const m = stderr.match(/tokens used\s*\n\s*([\d,]+)/i);
  return m ? Number(m[1].replace(/,/g, '')) : undefined;
}

function finalize(provider: string, stdout: string, stderr: string): Final {
  switch (provider) {
    case 'claude':
      return parseClaudeJson(stdout);
    case 'codex':
      return { content: stdout.trim(), stats: { tokens: parseCodexTokens(stderr) } };
    case 'kimi':
      return { content: parseKimiStream(stdout), stats: {} };
    default:
      return { content: stdout.trim(), stats: {} };
  }
}

/** Last non-empty line of a stdout chunk, for the live ticker. */
function tickOf(provider: string, chunk: string): string | undefined {
  const lines = chunk.split('\n').map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1];
  if (!last) return undefined;
  if (provider === 'claude' && last.startsWith('{')) return undefined; // final JSON blob, not progress
  const text = provider === 'kimi' ? kimiLine(last) ?? '' : last;
  return text.replace(/\s+/g, ' ').slice(0, 200) || undefined;
}

// --- Process management -----------------------------------------------------

const active = new Map<string, ChildProcess>();
const cancelled = new Set<string>();

export interface AgentEvents {
  progress: (stderr?: string, tick?: string) => void;
  done: (data: AgentDone) => void;
  error: (error: string) => void;
}

export async function runAgent(req: SendRequest, settings: Settings, ev: AgentEvents): Promise<void> {
  const provider = PROVIDERS.find((p) => p.key === req.provider);
  if (!provider) return ev.error(`Unknown provider: ${req.provider}`);
  const bin = await resolveBin(provider.bin);
  if (!bin) return ev.error(`'${provider.bin}' not found on PATH. Install it or check your PATH.`);
  if (provider.argvPrompt && req.prompt.length > MAX_ARGV_PROMPT) {
    return ev.error(`Prompt too long for ${provider.name} (${req.prompt.length} chars, limit ${MAX_ARGV_PROMPT}). Shorten the context.`);
  }

  const cwd = req.cwd?.trim() || os.homedir();
  if (!fs.existsSync(cwd)) return ev.error(`Working directory does not exist: ${cwd}`);

  let cmd: Command;
  try {
    cmd = buildCommand(req, settings, cwd);
  } catch (e) {
    return ev.error((e as Error).message);
  }

  const start = Date.now();
  const proc = spawn(bin.cmd, [...bin.prefix, ...cmd.args], {
    cwd,
    stdio: [cmd.stdin !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
  });
  active.set(req.id, proc);

  if (cmd.stdin !== undefined) {
    proc.stdin?.on('error', () => undefined);
    proc.stdin?.end(cmd.stdin);
  }

  const timer = settings.timeoutSec > 0
    ? setTimeout(() => {
      if (!active.has(req.id)) return;
      cancelAgent(req.id);
      ev.error(`Timed out after ${settings.timeoutSec}s`);
    }, settings.timeoutSec * 1000)
    : null;

  let stdout = '';
  let stderr = '';
  let lastTick: string | undefined;
  proc.stdout?.setEncoding('utf8');
  proc.stderr?.setEncoding('utf8');
  proc.stdout?.on('data', (t: string) => {
    stdout += t;
    const tick = tickOf(req.provider, stripAnsi(t));
    if (tick && tick !== lastTick) {
      lastTick = tick;
      ev.progress(undefined, tick);
    }
  });
  proc.stderr?.on('data', (t: string) => {
    const clean = stripAnsi(t);
    stderr = (stderr + clean).slice(-MAX_STDERR);
    ev.progress(clean);
  });
  /** Clears bookkeeping once; returns false when the outcome was already reported. */
  let ended = false;
  const finish = () => {
    if (ended) return false;
    ended = true;
    if (timer) clearTimeout(timer);
    active.delete(req.id);
    return !cancelled.delete(req.id); // cancelled/timed out: the renderer already knows
  };
  proc.on('error', (err) => {
    if (finish()) ev.error(err.message);
  });
  proc.on('close', (code) => {
    if (!finish()) return;
    const fin = finalize(req.provider, stripAnsi(stdout), stderr);
    ev.done({ id: req.id, code, content: fin.content, stats: { durationMs: Date.now() - start, ...fin.stats } });
  });
}

export function cancelAgent(id: string): void {
  const proc = active.get(id);
  if (!proc) return;
  cancelled.add(id);
  killTree(proc);
}

export function cancelAll(): void {
  for (const id of [...active.keys()]) cancelAgent(id);
}

/** Kills the whole process tree: npm shims spawn the real binary as a child. */
function killTree(proc: ChildProcess): void {
  if (!proc.pid) return;
  if (WIN) {
    execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, () => {
      if (proc.exitCode === null && !proc.killed) proc.kill();
    });
  } else {
    proc.kill();
  }
}
