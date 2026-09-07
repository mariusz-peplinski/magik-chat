import { useEffect, useState, type ReactNode } from 'react';
import type { Message, ProviderDef, RosterEntry, SavedMessage, Settings } from '../../shared/types';
import { agentLabel, validateCatalog } from '../../shared/catalog';
import { EffortSelect, Roster } from './Roster';

// --- Generic modal shell ----------------------------------------------------

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}

export function Modal({ title, onClose, children, footer, wide }: ModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className={`modal${wide ? ' modal-wide' : ''}`} onMouseDown={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

/** Two-level provider → model select used wherever a single agent is picked. */
export function TargetSelect({ catalog, available, value, onChange }: {
  catalog: ProviderDef[];
  available: Record<string, string | null>;
  value: RosterEntry;
  onChange: (v: RosterEntry) => void;
}) {
  const p = catalog.find((x) => x.key === value.provider) ?? catalog[0];
  return (
    <div className="target-select">
      <select value={p.key} onChange={(e) => {
        const np = catalog.find((x) => x.key === e.target.value)!;
        onChange({ provider: np.key, model: np.models[0]?.key ?? '', count: 1 });
      }}>
        {catalog.map((x) => (
          <option key={x.key} value={x.key} disabled={!available[x.key]}>
            {x.name}{available[x.key] ? '' : ' (not installed)'}
          </option>
        ))}
      </select>
      <select value={value.model} onChange={(e) => onChange({ ...value, model: e.target.value })}>
        {p.models.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
      </select>
      <EffortSelect efforts={p.efforts} value={value.effort}
        onChange={(e) => onChange({ ...value, effort: e === 'default' ? undefined : e })} />
    </div>
  );
}

const Excerpt = ({ text, max = 500 }: { text: string; max?: number }) => (
  <div className="excerpt">{text.slice(0, max)}{text.length > max ? '…' : ''}</div>
);

// --- Saved messages ---------------------------------------------------------

export function SavedModal({ saved, catalog, onDelete, onClose }: {
  saved: SavedMessage[];
  catalog: ProviderDef[];
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <Modal title={`Saved messages (${saved.length})`} onClose={onClose} wide
      footer={<button className="btn" onClick={onClose}>Close</button>}>
      {saved.length === 0 && <p className="muted">Nothing saved yet.</p>}
      {saved.map((s) => (
        <div key={s.id} className="saved">
          <div className="saved-head">
            <span>{agentLabel(catalog, s.provider, s.model)}</span>
            <span className="muted">{new Date(s.timestamp).toLocaleString()}</span>
          </div>
          <pre>{s.content}</pre>
          <div className="row-end">
            <button className="btn btn-sm" onClick={() => navigator.clipboard.writeText(s.content)}>Copy</button>
            <button className="btn btn-sm btn-danger" onClick={() => onDelete(s.id)}>Delete</button>
          </div>
        </div>
      ))}
    </Modal>
  );
}

// --- Settings ---------------------------------------------------------------

export function SettingsModal({ settings, catalog, onSave, onClose }: {
  settings: Settings;
  catalog: ProviderDef[];
  onSave: (s: Settings) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Settings>(settings);
  const [catalogText, setCatalogText] = useState(JSON.stringify(settings.catalog, null, 2));
  const [catalogError, setCatalogError] = useState('');
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft((d) => ({ ...d, [k]: v }));

  const save = () => {
    let parsed: unknown = {};
    try {
      parsed = catalogText.trim() ? JSON.parse(catalogText) : {};
    } catch (e) {
      return setCatalogError((e as Error).message);
    }
    const problem = validateCatalog(parsed);
    if (problem) return setCatalogError(problem);
    onSave({ ...draft, catalog: parsed as Settings['catalog'] });
  };

  const example = JSON.stringify(
    Object.fromEntries(catalog.slice(0, 1).map((p) => [p.key, p.models.slice(0, 2)])), null, 2,
  );

  return (
    <Modal title="Settings" onClose={onClose} wide footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={save}>Save</button>
      </>
    }>
      <label>Verify prompt</label>
      <textarea rows={3} value={draft.verifyPrompt} onChange={(e) => set('verifyPrompt', e.target.value)} />

      <label>Consolidation prompt <span className="muted">(placeholders: {'{question}'}, {'{answers}'})</span></label>
      <textarea rows={4} value={draft.consolidationPrompt} onChange={(e) => set('consolidationPrompt', e.target.value)} />

      <div className="grid-2">
        <div>
          <label>Context: max past exchanges</label>
          <input type="number" min={0} max={50} value={draft.historyTurns}
            onChange={(e) => set('historyTurns', Number(e.target.value) || 0)} />
        </div>
        <div>
          <label>Context: max characters</label>
          <input type="number" min={0} step={1000} value={draft.historyMaxChars}
            onChange={(e) => set('historyMaxChars', Number(e.target.value) || 0)} />
        </div>
        <div>
          <label>Run timeout (seconds, 0 = none)</label>
          <input type="number" min={0} step={60} value={draft.timeoutSec}
            onChange={(e) => set('timeoutSec', Math.max(0, Number(e.target.value) || 0))} />
        </div>
      </div>

      <label className="check">
        <input type="checkbox" checked={draft.claudeSafeMode} onChange={(e) => set('claudeSafeMode', e.target.checked)} />
        Run Claude in safe mode (skips CLAUDE.md, hooks, MCP and skills: neutral verifier, fewer tokens)
      </label>

      <label>Model catalog overrides <span className="muted">(JSON: provider key → list of {'{key, name}'}; empty = built-in defaults)</span></label>
      <textarea rows={6} className="mono" value={catalogText} placeholder={example}
        onChange={(e) => { setCatalogText(e.target.value); setCatalogError(''); }} />
      {catalogError && <div className="card-error">{catalogError}</div>}
      <p className="muted small">
        Built-in providers: {catalog.map((p) => `${p.name} (${p.bin})`).join(', ')}. Model keys are passed verbatim to each CLI's model flag.
      </p>
    </Modal>
  );
}

// --- Verify -----------------------------------------------------------------

export function VerifyModal({ target, catalog, available, roster, prompt, onRun, onClose }: {
  target: Message;
  catalog: ProviderDef[];
  available: Record<string, string | null>;
  roster: RosterEntry[];
  prompt: string;
  onRun: (verifiers: RosterEntry[], focus: string) => void;
  onClose: () => void;
}) {
  const [verifiers, setVerifiers] = useState<RosterEntry[]>(roster);
  const [focus, setFocus] = useState('');
  const total = verifiers.reduce((n, r) => n + r.count, 0);
  return (
    <Modal title="Verify answer" onClose={onClose} wide footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={total === 0} onClick={() => onRun(verifiers, focus)}>
          Verify with {total} agent{total === 1 ? '' : 's'}
        </button>
      </>
    }>
      <label>Answer from {agentLabel(catalog, target.provider, target.model, target.effort)}</label>
      <Excerpt text={target.content} />
      <label>Verifiers</label>
      <Roster roster={verifiers} catalog={catalog} available={available} onChange={setVerifiers} compact />
      <label>Verify prompt <span className="muted">(edit in Settings)</span></label>
      <Excerpt text={prompt} max={300} />
      <label>Additional focus (optional)</label>
      <textarea rows={2} value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="e.g. check the code examples actually compile" />
    </Modal>
  );
}

// --- Consolidate ------------------------------------------------------------

export function ConsolidateModal({ question, answers, catalog, available, initial, template, onRun, onClose }: {
  question: string;
  answers: Message[];
  catalog: ProviderDef[];
  available: Record<string, string | null>;
  initial: RosterEntry;
  template: string;
  onRun: (target: RosterEntry, template: string, focus: string) => void;
  onClose: () => void;
}) {
  const [target, setTarget] = useState<RosterEntry>(initial);
  const [tpl, setTpl] = useState(template);
  const [focus, setFocus] = useState('');
  return (
    <Modal title="Consolidate answers" onClose={onClose} wide footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={() => onRun(target, tpl, focus)}>Consolidate</button>
      </>
    }>
      <label>Question</label>
      <Excerpt text={question} max={400} />
      <p className="muted small">
        {answers.length} answer{answers.length === 1 ? '' : 's'}: {answers.map((a) => agentLabel(catalog, a.provider, a.model, a.effort)).join(', ')}
      </p>
      <label>Consolidate with</label>
      <TargetSelect catalog={catalog} available={available} value={target} onChange={setTarget} />
      <label>Prompt template</label>
      <textarea rows={4} value={tpl} onChange={(e) => setTpl(e.target.value)} />
      <label>Additional focus (optional)</label>
      <textarea rows={2} value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="e.g. focus on security implications" />
    </Modal>
  );
}
