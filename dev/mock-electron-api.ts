// DEV SERVER ONLY. A stand-in for the Electron preload (electron/preload.ts) so the renderer runs in
// a plain browser for layout work and screenshots. vite.config.mts injects it only while serving
// (`apply: 'serve'`), it is never part of `vite build`, and it does nothing when a real
// window.electronAPI exists (`npm run dev` inside Electron keeps the real bridge).
//
// URL parameters:
//   ?scenario=empty|answers|consolidated|thread|errors|load-error   (default: empty)
//   &saved=1          a couple of saved messages
//   &missing=kimi,agy providers reported as not installed
//   &hold=1           runs started from the composer never finish (to look at running cards)
//   &theme=light      light theme (the app itself has no theme switch)
import type { AgentChunk, AgentDone, AgentError, ElectronAPI, Message, SavedMessage, Settings, UiState } from '../shared/types';
import { DEFAULT_SETTINGS, PROVIDERS } from '../shared/catalog';
import { CANNED_REPLY, SAVED, SCENARIOS, UI_STATE } from './sample-data.ts';

if (!window.electronAPI) {
  const q = new URLSearchParams(location.search);
  const scenario = q.get('scenario') ?? 'empty';
  const missing = new Set((q.get('missing') ?? '').split(',').filter(Boolean));
  const hold = q.has('hold');
  if (q.get('theme') === 'light') document.documentElement.setAttribute('data-theme', 'light');

  type Listener<T> = (data: T) => void;
  const listeners = { chunk: new Set<Listener<AgentChunk>>(), done: new Set<Listener<AgentDone>>(), error: new Set<Listener<AgentError>>() };
  const on = <T,>(set: Set<Listener<T>>, cb: Listener<T>) => { set.add(cb); return () => { set.delete(cb); }; };
  const runs = new Map<string, number[]>();
  const later = <T,>(value: T, ms = 60) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

  let settings: Settings = { ...DEFAULT_SETTINGS };
  let saved: SavedMessage[] = q.has('saved') ? [...SAVED] : [];
  let ui: Partial<UiState> = { ...UI_STATE };
  let history: Message[] = SCENARIOS[scenario] ?? [];

  const TICKS = ['Reading README.md', 'Searching: git merge vs rebase', 'Reading docs/git-rebase.txt', 'Drafting the answer'];

  const api: ElectronAPI = {
    platform: 'win32',
    sendPrompt(req) {
      const started = Date.now();
      let n = 0;
      const timers: number[] = [];
      timers.push(window.setInterval(() => {
        const tick = TICKS[n++ % TICKS.length];
        listeners.chunk.forEach((cb) => cb({ id: req.id, tick, stderr: `${tick}\n` }));
      }, 900));
      if (!hold) {
        timers.push(window.setTimeout(() => {
          timers.forEach((t) => clearInterval(t));
          runs.delete(req.id);
          const durationMs = Date.now() - started;
          listeners.done.forEach((cb) => cb({ id: req.id, code: 0, content: CANNED_REPLY, stats: { durationMs, tokens: 12_400 } }));
        }, 3500 + Math.random() * 3000));
      }
      runs.set(req.id, timers);
    },
    cancelPrompt(id) {
      runs.get(id)?.forEach((t) => { clearInterval(t); clearTimeout(t); });
      runs.delete(id);
    },
    onAgentChunk: (cb) => on(listeners.chunk, cb),
    onAgentDone: (cb) => on(listeners.done, cb),
    onAgentError: (cb) => on(listeners.error, cb),
    detectProviders: () => later(Object.fromEntries(PROVIDERS.map((p) => [p.key, missing.has(p.key) ? null : `C:\\Tools\\${p.bin}.exe`]))),
    pickDirectory: () => later('C:\\Users\\dev\\code\\magik-chat'),
    getSavedMessages: () => later(saved),
    saveMessage: (msg) => later((saved = [...saved.filter((m) => m.id !== msg.id), msg])),
    deleteSavedMessage: (id) => later((saved = saved.filter((m) => m.id !== id))),
    getSettings: () => later(settings),
    saveSettings: async (s) => { settings = s; },
    getUiState: () => later(ui),
    saveUiState: async (s) => { ui = s; },
    getHistory: () => (scenario === 'load-error'
      ? Promise.reject(new Error("EACCES: permission denied, open 'C:\\Users\\dev\\.magik-chat\\history.json'"))
      : later(history)),
    saveHistory: async (m) => { history = m; },
  };

  window.electronAPI = api;
}
