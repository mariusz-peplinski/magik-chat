import type { ModelDef, ProviderDef, Settings } from './types';

// Two-level catalog: provider -> models. Model keys are what each CLI accepts
// on its --model / -m flag. Lists can be overridden per provider in Settings.
export const PROVIDERS: ProviderDef[] = [
  {
    key: 'claude',
    name: 'Claude',
    bin: 'claude',
    color: '#d97706',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    models: [
      { key: 'fable', name: 'Fable 5.1' },
      { key: 'opus', name: 'Opus 5' },
      { key: 'sonnet', name: 'Sonnet 5' },
      { key: 'haiku', name: 'Haiku 4.5' },
    ],
  },
  {
    key: 'codex',
    name: 'Codex',
    bin: 'codex',
    color: '#10b981',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    models: [
      { key: 'gpt-6-astra', name: 'GPT-6 Astra' },
      { key: 'gpt-5.6-sol', name: 'GPT-5.6 Sol' },
      { key: 'gpt-5.6-terra', name: 'GPT-5.6 Terra' },
      { key: 'gpt-5.6-luna', name: 'GPT-5.6 Luna' },
      { key: 'gpt-5.5', name: 'GPT-5.5' },
      { key: 'gpt-5.4-mini', name: 'GPT-5.4 Mini' },
    ],
  },
  {
    key: 'kimi',
    name: 'Kimi',
    bin: 'kimi',
    color: '#3b82f6',
    argvPrompt: true,
    note: 'Thinking is controlled by default_thinking in ~/.kimi/config.toml; the CLI has no per-run effort flag. Read-only mode is enforced only via the prompt (-p cannot be combined with --plan).',
    models: [
      { key: 'kimi-code/k3', name: 'K3' },
      { key: 'kimi-code/k3-256k', name: 'K3 256k' },
      { key: 'kimi-code/kimi-for-coding', name: 'K2.7 Coding' },
      { key: 'kimi-code/kimi-for-coding-highspeed', name: 'K2.7 Highspeed' },
    ],
  },
  {
    key: 'agy',
    name: 'Antigravity',
    bin: 'agy',
    color: '#8b5cf6',
    argvPrompt: true,
    efforts: ['low', 'medium', 'high'],
    note: 'Effort picks the -low/-medium/-high variant of Gemini models (see `agy models`).',
    models: [
      { key: 'gemini-3.1-pro', name: 'Gemini 3.1 Pro' },
      { key: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
      { key: 'gemini-3.7-flash', name: 'Gemini 3.7 Flash' },
      { key: 'claude-opus-4-6-thinking', name: 'Claude Opus 4.6 (thinking)' },
      { key: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6' },
      { key: 'gpt-oss-120b-medium', name: 'GPT-OSS 120B' },
    ],
  },
];

export const DEFAULT_SETTINGS: Settings = {
  verifyPrompt:
    'Verify the accuracy of the following message. Point out any errors, omissions, or misleading statements. Be concrete and cite evidence (files, docs, sources) where you can.',
  consolidationPrompt:
    'I asked multiple AI models the same question. Consolidate their answers into one comprehensive, factual response. Include information that only some models mentioned. Point out any outliers, contradictions, or likely hallucinations.\n\nQuestion: {question}\n\n{answers}',
  historyTurns: 6,
  historyMaxChars: 16000,
  claudeSafeMode: true,
  timeoutSec: 900,
  catalog: {},
};

const isModelList = (v: unknown): v is ModelDef[] =>
  Array.isArray(v) && v.every((m) => m && typeof m.key === 'string' && typeof m.name === 'string');

/** Validates a catalog override object; returns an error message or null. */
export function validateCatalog(v: unknown): string | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return 'Catalog must be an object keyed by provider.';
  for (const [k, list] of Object.entries(v as Record<string, unknown>)) {
    if (!PROVIDERS.some((p) => p.key === k)) return `Unknown provider key "${k}".`;
    if (!isModelList(list)) return `"${k}" must be a list of {key, name} objects.`;
  }
  return null;
}

/** Providers with model lists merged with user overrides from settings. */
export function resolveCatalog(overrides: Record<string, ModelDef[]> = {}): ProviderDef[] {
  return PROVIDERS.map((p) => {
    const custom = overrides[p.key];
    return isModelList(custom) && custom.length ? { ...p, models: custom } : p;
  });
}

export function modelName(catalog: ProviderDef[], provider: string, model: string): string {
  const p = catalog.find((x) => x.key === provider);
  const m = p?.models.find((x) => x.key === model);
  return m?.name || model || 'default';
}

export function agentLabel(catalog: ProviderDef[], provider: string, model: string, effort?: string): string {
  const p = catalog.find((x) => x.key === provider);
  const eff = effort && effort !== 'default' ? ` (${effort})` : '';
  return `${p?.name || provider} · ${modelName(catalog, provider, model)}${eff}`;
}
