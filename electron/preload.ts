import { contextBridge, ipcRenderer } from 'electron';

export interface ElectronAPI {
  sendPrompt: (data: { agent: string; prompt: string; id: string; cwd?: string }) => void;
  cancelPrompt: (id: string) => void;
  onAgentChunk: (callback: (event: unknown, data: { id: string; chunk: string; stderr: boolean }) => void) => void;
  onAgentDone: (callback: (event: unknown, data: { id: string; code: number | null; stdout: string; stderr: string }) => void) => void;
  onAgentError: (callback: (event: unknown, data: { id: string; error: string }) => void) => void;
  removeAllListeners: (channel: string) => void;
  getSavedMessages: () => Promise<any[]>;
  saveMessage: (msg: any) => Promise<void>;
  deleteSavedMessage: (id: string) => Promise<void>;
  getSettings: () => Promise<any>;
  saveSettings: (settings: any) => Promise<void>;
}

export interface PlatformInfo {
  platform: string;
}

const api: ElectronAPI & PlatformInfo = {
  sendPrompt: (data) => ipcRenderer.send('send-prompt', data),
  cancelPrompt: (id) => ipcRenderer.send('cancel-prompt', id),
  onAgentChunk: (callback) => ipcRenderer.on('agent-chunk', callback),
  onAgentDone: (callback) => ipcRenderer.on('agent-done', callback),
  onAgentError: (callback) => ipcRenderer.on('agent-error', callback),
  removeAllListeners: (channel) => ipcRenderer.removeAllListeners(channel),
  platform: process.platform,
  getSavedMessages: () => ipcRenderer.invoke('get-saved-messages'),
  saveMessage: (msg) => ipcRenderer.invoke('save-message', msg),
  deleteSavedMessage: (id) => ipcRenderer.invoke('delete-saved-message', id),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (settings) => ipcRenderer.invoke('save-settings', settings),
};

contextBridge.exposeInMainWorld('electronAPI', api);
