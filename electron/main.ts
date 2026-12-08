import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import * as path from 'path';
import { cancelAgent, cancelAll, detectProviders, runAgent } from './agents';
import { store } from './store';
import type { SendRequest } from '../shared/types';

// Window colour before the renderer paints: the Magik frame colour (dark, cool greys). The design
// system exports its tokens only as `magik-design-system/tokens.json`, which Node resolves through
// the package's "exports" but this CommonJS tsconfig cannot, hence a plain runtime require.
const tokens = require('magik-design-system/tokens.json') as { theme: Record<string, Record<string, string>> };

let mainWindow: BrowserWindow | null = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: tokens.theme['dark-cool']['mg-bg'],
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Answers contain live links: open them in the OS browser, never inside the app
  // (a navigated renderer would hand the preload bridge to a remote page).
  const external = (url: string) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
  };
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    external(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (url !== mainWindow?.webContents.getURL()) {
      e.preventDefault();
      external(url);
    }
  });

  if (process.argv.includes('--dev')) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  cancelAll();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', cancelAll);

app.on('activate', () => {
  if (mainWindow === null) createWindow();
});

// --- Agents -----------------------------------------------------------------

ipcMain.on('send-prompt', (event, req: SendRequest) => {
  const reply = (channel: string, payload: unknown) => {
    if (!event.sender.isDestroyed()) event.sender.send(channel, payload);
  };
  void runAgent(req, store.getSettings(), {
    progress: (stderr, tick) => reply('agent-chunk', { id: req.id, stderr, tick }),
    done: (data) => reply('agent-done', data),
    error: (error) => reply('agent-error', { id: req.id, error }),
  });
});

ipcMain.on('cancel-prompt', (_e, id: string) => cancelAgent(id));
ipcMain.handle('detect-providers', () => detectProviders());

ipcMain.handle('pick-directory', async () => {
  const win = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined;
  const res = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] });
  return res.canceled ? null : res.filePaths[0];
});

// --- Persistence ------------------------------------------------------------

ipcMain.handle('get-saved-messages', () => store.getSaved());
ipcMain.handle('save-message', (_e, msg) => store.addSaved(msg));
ipcMain.handle('delete-saved-message', (_e, id: string) => store.deleteSaved(id));
ipcMain.handle('get-settings', () => store.getSettings());
ipcMain.handle('save-settings', (_e, s) => store.saveSettings(s));
ipcMain.handle('get-ui-state', () => store.getUiState());
ipcMain.handle('save-ui-state', (_e, s) => store.saveUiState(s));
ipcMain.handle('get-history', () => store.getHistory());
ipcMain.handle('save-history', (_e, m) => store.saveHistory(m));
