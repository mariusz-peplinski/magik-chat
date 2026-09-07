import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DEFAULT_SETTINGS } from '../shared/catalog';
import type { Message, SavedMessage, Settings, UiState } from '../shared/types';

// All persistent state lives as small JSON files under ~/.magik-chat.
const DATA_DIR = path.join(os.homedir(), '.magik-chat');
const FILES = {
  saved: path.join(DATA_DIR, 'saved-messages.json'),
  settings: path.join(DATA_DIR, 'settings.json'),
  ui: path.join(DATA_DIR, 'ui-state.json'),
  history: path.join(DATA_DIR, 'history.json'),
};

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export const store = {
  getSaved: (): SavedMessage[] => readJson<SavedMessage[]>(FILES.saved, []),
  addSaved(msg: SavedMessage): SavedMessage[] {
    const list = [...store.getSaved().filter((m) => m.id !== msg.id), msg];
    writeJson(FILES.saved, list);
    return list;
  },
  deleteSaved(id: string): SavedMessage[] {
    const list = store.getSaved().filter((m) => m.id !== id);
    writeJson(FILES.saved, list);
    return list;
  },

  getSettings: (): Settings => ({ ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>(FILES.settings, {}) }),
  saveSettings: (s: Settings) => writeJson(FILES.settings, s),

  getUiState: (): Partial<UiState> => readJson<Partial<UiState>>(FILES.ui, {}),
  saveUiState: (s: UiState) => writeJson(FILES.ui, s),

  getHistory: (): Message[] => readJson<Message[]>(FILES.history, []),
  saveHistory: (m: Message[]) => writeJson(FILES.history, m),
};
