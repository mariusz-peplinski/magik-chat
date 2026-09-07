import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';
import type { ElectronAPI } from '../shared/types';

function subscribe<T>(channel: string, cb: (data: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, data: T) => cb(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: ElectronAPI = {
  platform: process.platform,
  sendPrompt: (req) => ipcRenderer.send('send-prompt', req),
  cancelPrompt: (id) => ipcRenderer.send('cancel-prompt', id),
  onAgentChunk: (cb) => subscribe('agent-chunk', cb),
  onAgentDone: (cb) => subscribe('agent-done', cb),
  onAgentError: (cb) => subscribe('agent-error', cb),
  detectProviders: () => ipcRenderer.invoke('detect-providers'),
  pickDirectory: () => ipcRenderer.invoke('pick-directory'),
  getSavedMessages: () => ipcRenderer.invoke('get-saved-messages'),
  saveMessage: (msg) => ipcRenderer.invoke('save-message', msg),
  deleteSavedMessage: (id) => ipcRenderer.invoke('delete-saved-message', id),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (s) => ipcRenderer.invoke('save-settings', s),
  getUiState: () => ipcRenderer.invoke('get-ui-state'),
  saveUiState: (s) => ipcRenderer.invoke('save-ui-state', s),
  getHistory: () => ipcRenderer.invoke('get-history'),
  saveHistory: (m) => ipcRenderer.invoke('save-history', m),
};

contextBridge.exposeInMainWorld('electronAPI', api);
