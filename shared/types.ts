// Types shared between the Electron main process and the React renderer.

export type ToolMode = 'readonly' | 'full';
/** Reasoning effort level; 'default' leaves the CLI's own default in place. */
export type Effort = string;

export interface ModelDef {
  key: string;
  name: string;
}

/** Category colours of the Magik Design System palette (rendered as `mg-tag--<colour>`). */
export type TagColor = 'red' | 'orange' | 'yellow' | 'green' | 'cyan' | 'blue' | 'violet';

export interface ProviderDef {
  key: string;
  name: string;
  bin: string;
  color: TagColor;
  models: ModelDef[];
  /** Effort levels the CLI accepts (empty/undefined = no effort control). */
  efforts?: Effort[];
  /** Prompt is passed via argv, so it is subject to the OS command-line limit. */
  argvPrompt?: boolean;
  note?: string;
}

/** One agent instance in the roster: which provider/model and how many parallel copies. */
export interface RosterEntry {
  provider: string;
  model: string;
  count: number;
  effort?: Effort;
}

export interface SendRequest {
  id: string;
  provider: string;
  model: string;
  prompt: string;
  cwd?: string;
  toolMode: ToolMode;
  effort: Effort;
}

export interface AgentStats {
  durationMs: number;
  costUsd?: number;
  tokens?: number;
}

/** Progress event: stderr text to append and/or the latest stdout line for the ticker. */
export interface AgentChunk {
  id: string;
  stderr?: string;
  tick?: string;
}

export interface AgentDone {
  id: string;
  code: number | null;
  /** Final answer text after provider-specific parsing. */
  content: string;
  stats: AgentStats;
}

export interface AgentError {
  id: string;
  error: string;
}

export type MessageStatus = 'pending' | 'done' | 'error';
export type MessageKind = 'chat' | 'divider' | 'context' | 'verify' | 'consolidate';

export interface Message {
  id: string;
  role: 'user' | 'agent';
  kind: MessageKind;
  provider: string;
  model: string;
  effort?: Effort;
  content: string;
  stderr: string;
  /** Latest stdout line while running (live ticker). */
  tick?: string;
  status: MessageStatus;
  error?: string;
  /** Fan-out group this message belongs to (user prompt + N answers). */
  groupId?: string;
  startedAt?: number;
  stats?: AgentStats;
}

export interface SavedMessage {
  id: string;
  content: string;
  provider: string;
  model: string;
  timestamp: number;
}

export interface Settings {
  verifyPrompt: string;
  consolidationPrompt: string;
  /** Max number of prior exchanges included as context. */
  historyTurns: number;
  /** Max characters of history text included as context. */
  historyMaxChars: number;
  /** Run `claude` with --safe-mode (no CLAUDE.md, hooks, MCP, skills): neutral and cheaper. */
  claudeSafeMode: boolean;
  /** Kill a run after this many seconds (0 = never). */
  timeoutSec: number;
  /** Per-provider model list overrides, keyed by provider key. */
  catalog: Record<string, ModelDef[]>;
}

export interface UiState {
  roster: RosterEntry[];
  cwd: string;
  toolMode: ToolMode;
  includeContext: boolean;
}

export interface ElectronAPI {
  platform: string;
  sendPrompt: (req: SendRequest) => void;
  cancelPrompt: (id: string) => void;
  onAgentChunk: (cb: (data: AgentChunk) => void) => () => void;
  onAgentDone: (cb: (data: AgentDone) => void) => () => void;
  onAgentError: (cb: (data: AgentError) => void) => () => void;
  detectProviders: () => Promise<Record<string, string | null>>;
  pickDirectory: () => Promise<string | null>;
  getSavedMessages: () => Promise<SavedMessage[]>;
  saveMessage: (msg: SavedMessage) => Promise<SavedMessage[]>;
  deleteSavedMessage: (id: string) => Promise<SavedMessage[]>;
  getSettings: () => Promise<Settings>;
  saveSettings: (settings: Settings) => Promise<void>;
  getUiState: () => Promise<Partial<UiState>>;
  saveUiState: (state: UiState) => Promise<void>;
  getHistory: () => Promise<Message[]>;
  saveHistory: (messages: Message[]) => Promise<void>;
}
