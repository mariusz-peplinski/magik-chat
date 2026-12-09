import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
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
  /** Open at the top even when the focused field is below the fold (`data-mg-scroll="start"`). */
  scrollStart?: boolean;
}

/**
 * A Magik dialog opened as a modal while mounted. Escape, a click on the backdrop and buttons with
 * `data-mg-close` close it (magik.js fades it out first); the dialog's own `close` event then tells
 * the parent. The footer sits outside the scrolling body so it stays in view. On open magik.js
 * focuses `[data-mg-autofocus]`, else the first text field, else the `data-mg-close` button.
 * By default the body then scrolls just far enough to show that field. `scrollStart` keeps it at the
 * top instead (`data-mg-scroll="start"`), for Consolidate: its question and its "Consolidate with"
 * agent are up there, while the focused field is the optional "Additional focus" at the bottom
 * (typing scrolls it in) and the run button sits in the footer. Verify keeps the default: at the top
 * of a short window its agent picker sits low and opens upward, and an upward list that grows when
 * another provider is hovered slides its rows under the pointer.
 */
export function Modal({ title, onClose, children, footer, wide, scrollStart }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) {
      if (window.Magik) window.Magik.dialog.open(d);
      else d.showModal();
    }
    const closed = () => onCloseRef.current();
    d.addEventListener('close', closed);
    return () => d.removeEventListener('close', closed);
  }, []);

  return (
    <dialog ref={ref} className={`mg-dialog ${wide ? 'mg-dialog--lg' : 'mg-dialog--md'}`} aria-labelledby={titleId}
      data-mg-scroll={scrollStart ? 'start' : undefined}>
      <div className="mg-dialog__body">
        <h2 className="mg-dialog__title" id={titleId}>{title}</h2>
        <div className="mc-dialog__content">{children}</div>
      </div>
      {footer && <div className="mg-dialog__footer">{footer}</div>}
    </dialog>
  );
}

/** Closes the enclosing dialog through magik.js (with the fade); without the script, directly. */
const CloseButton = ({ label, onClose }: { label: string; onClose: () => void }) => (
  <button type="button" className="mg-btn mg-btn--secondary" data-mg-close=""
    onClick={() => { if (!window.Magik) onClose(); }}>{label}</button>
);

/** A labelled field: Magik label above the control. */
function Field({ label, children, htmlFor }: { label: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="mg-field">
      <label className="mg-label" htmlFor={htmlFor}>{label}</label>
      {children}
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
    <div className="mc-target">
      <div className="mg-select">
        <select className="mg-input" aria-label="Provider" value={p.key} onChange={(e) => {
          const np = catalog.find((x) => x.key === e.target.value)!;
          onChange({ provider: np.key, model: np.models[0]?.key ?? '', count: 1 });
        }}>
          {catalog.map((x) => (
            <option key={x.key} value={x.key} disabled={!available[x.key]}>
              {x.name}{available[x.key] ? '' : ' (not installed)'}
            </option>
          ))}
        </select>
      </div>
      <div className="mg-select">
        <select className="mg-input" aria-label="Model" value={value.model} onChange={(e) => onChange({ ...value, model: e.target.value })}>
          {p.models.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
        </select>
      </div>
      <EffortSelect efforts={p.efforts} value={value.effort}
        onChange={(e) => onChange({ ...value, effort: e === 'default' ? undefined : e })} />
    </div>
  );
}

const Excerpt = ({ text, max = 500 }: { text: string; max?: number }) => (
  <div className="mc-excerpt">{text.slice(0, max)}{text.length > max ? '…' : ''}</div>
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
      footer={<CloseButton label="Close" onClose={onClose} />}>
      {saved.length === 0 && (
        <div className="mg-empty"><p className="mg-empty__text">Nothing saved yet.</p></div>
      )}
      {saved.map((s) => (
        <article key={s.id} className="mg-card">
          <header className="mg-card__head">
            <h3 className="mg-card__title">{agentLabel(catalog, s.provider, s.model)}</h3>
            <span className="mg-card__meta mg-card__meta--mono">{new Date(s.timestamp).toLocaleString()}</span>
          </header>
          <div className="mg-card__body mc-saved__text">{s.content}</div>
          <footer className="mg-card__actions">
            <button type="button" className="mg-btn mg-btn--secondary mg-btn--sm" onClick={() => navigator.clipboard.writeText(s.content)}>Copy</button>
            <button type="button" className="mg-btn mg-btn--danger mg-btn--sm" onClick={() => onDelete(s.id)}>
              <span className="mg-btn__glyph" aria-hidden="true">×</span>Delete
            </button>
          </footer>
        </article>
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
  const id = useId();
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
        <CloseButton label="Cancel" onClose={onClose} />
        <button type="button" className="mg-btn mg-btn--primary" onClick={save}>Save</button>
      </>
    }>
      <Field label="Verify prompt" htmlFor={`${id}-verify`}>
        <textarea id={`${id}-verify`} className="mg-input mg-input--textarea" rows={3} value={draft.verifyPrompt}
          onChange={(e) => set('verifyPrompt', e.target.value)} />
      </Field>

      <Field htmlFor={`${id}-consolidate`}
        label={<>Consolidation prompt <span className="mc-label-note">(placeholders: {'{question}'}, {'{answers}'})</span></>}>
        <textarea id={`${id}-consolidate`} className="mg-input mg-input--textarea" rows={4} value={draft.consolidationPrompt}
          onChange={(e) => set('consolidationPrompt', e.target.value)} />
      </Field>

      <div className="mc-grid-2">
        <Field label="Context: max past exchanges" htmlFor={`${id}-turns`}>
          <input id={`${id}-turns`} className="mg-input" type="number" min={0} max={50} value={draft.historyTurns}
            onChange={(e) => set('historyTurns', Number(e.target.value) || 0)} />
        </Field>
        <Field label="Context: max characters" htmlFor={`${id}-chars`}>
          <input id={`${id}-chars`} className="mg-input" type="number" min={0} step={1000} value={draft.historyMaxChars}
            onChange={(e) => set('historyMaxChars', Number(e.target.value) || 0)} />
        </Field>
        <Field label="Run timeout (seconds, 0 = none)" htmlFor={`${id}-timeout`}>
          <input id={`${id}-timeout`} className="mg-input" type="number" min={0} step={60} value={draft.timeoutSec}
            onChange={(e) => set('timeoutSec', Math.max(0, Number(e.target.value) || 0))} />
        </Field>
      </div>

      <label className="mg-check">
        <input type="checkbox" checked={draft.claudeSafeMode} onChange={(e) => set('claudeSafeMode', e.target.checked)} />
        <span className="mg-check__box" aria-hidden="true" />
        Run Claude in safe mode (skips CLAUDE.md, hooks, MCP and skills: neutral verifier, fewer tokens)
      </label>

      <Field htmlFor={`${id}-catalog`}
        label={<>Model catalog overrides <span className="mc-label-note">(JSON: provider key → list of {'{key, name}'}; empty = built-in defaults)</span></>}>
        <textarea id={`${id}-catalog`} className="mg-input mg-input--textarea mg-input--mono" rows={6} value={catalogText}
          placeholder={example} aria-invalid={catalogError ? true : undefined}
          onChange={(e) => { setCatalogText(e.target.value); setCatalogError(''); }} />
        {catalogError && (
          <p className="mg-hint mg-hint--error"><span className="mg-mono" aria-hidden="true">×</span> {catalogError}</p>
        )}
      </Field>
      <p className="mg-hint">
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
  const id = useId();
  const total = verifiers.reduce((n, r) => n + r.count, 0);
  return (
    <Modal title="Verify answer" onClose={onClose} wide footer={
      <>
        <CloseButton label="Cancel" onClose={onClose} />
        <button type="button" className="mg-btn mg-btn--primary" disabled={total === 0} onClick={() => onRun(verifiers, focus)}>
          Verify with {total} agent{total === 1 ? '' : 's'}
        </button>
      </>
    }>
      <Field label={`Answer from ${agentLabel(catalog, target.provider, target.model, target.effort)}`}>
        <Excerpt text={target.content} />
      </Field>
      <Field label="Verifiers">
        <Roster roster={verifiers} catalog={catalog} available={available} onChange={setVerifiers} compact />
      </Field>
      <Field label={<>Verify prompt <span className="mc-label-note">(edit in Settings)</span></>}>
        <Excerpt text={prompt} max={300} />
      </Field>
      <Field label="Additional focus (optional)" htmlFor={`${id}-focus`}>
        <textarea id={`${id}-focus`} className="mg-input mg-input--textarea" rows={2} value={focus}
          onChange={(e) => setFocus(e.target.value)} placeholder="e.g. check the code examples actually compile" />
      </Field>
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
  const id = useId();
  return (
    <Modal title="Consolidate answers" onClose={onClose} wide scrollStart footer={
      <>
        <CloseButton label="Cancel" onClose={onClose} />
        <button type="button" className="mg-btn mg-btn--primary" onClick={() => onRun(target, tpl, focus)}>Consolidate</button>
      </>
    }>
      <Field label="Question">
        <Excerpt text={question} max={400} />
        <p className="mg-hint">
          {answers.length} answer{answers.length === 1 ? '' : 's'}: {answers.map((a) => agentLabel(catalog, a.provider, a.model, a.effort)).join(', ')}
        </p>
      </Field>
      <Field label="Consolidate with">
        <TargetSelect catalog={catalog} available={available} value={target} onChange={setTarget} />
      </Field>
      <Field label="Prompt template" htmlFor={`${id}-tpl`}>
        <textarea id={`${id}-tpl`} className="mg-input mg-input--textarea" rows={4} value={tpl} onChange={(e) => setTpl(e.target.value)} />
      </Field>
      <Field label="Additional focus (optional)" htmlFor={`${id}-focus`}>
        <textarea id={`${id}-focus`} className="mg-input mg-input--textarea" rows={2} value={focus} data-mg-autofocus=""
          onChange={(e) => setFocus(e.target.value)} placeholder="e.g. focus on security implications" />
      </Field>
    </Modal>
  );
}
