import { useEffect, useId, useRef, useState } from 'react';
import type { Effort, ProviderDef, RosterEntry } from '../../shared/types';

interface Props {
  roster: RosterEntry[];
  catalog: ProviderDef[];
  available: Record<string, string | null>;
  onChange: (roster: RosterEntry[]) => void;
  compact?: boolean;
}

const MAX_COUNT = 6;

const sameAgent = (a: RosterEntry, b: RosterEntry) =>
  a.provider === b.provider && a.model === b.model && (a.effort ?? 'default') === (b.effort ?? 'default');

/** Provider name with its category square (Magik tag in the provider's palette colour). `inline`
 *  takes the type of the surrounding title or menu item. */
export function ProviderTag({ provider, label, inline }: { provider?: ProviderDef; label: React.ReactNode; inline?: boolean }) {
  return <span className={`mg-tag${inline ? ' mg-tag--inline' : ''}${provider ? ` mg-tag--${provider.color}` : ''}`}>{label}</span>;
}

/** Effort chooser shown on chips (extra small) and in dialogs for providers that support it. */
export function EffortSelect({ efforts, value, onChange, xs }: {
  efforts?: Effort[];
  value?: Effort;
  onChange: (e: Effort) => void;
  xs?: boolean;
}) {
  if (!efforts?.length) return null;
  return (
    <div className={`mg-select${xs ? ' mg-select--xs' : ''}`}>
      <select className={`mg-input${xs ? ' mg-input--xs' : ''}`} value={value ?? 'default'}
        onChange={(e) => onChange(e.target.value)} title="Reasoning effort" aria-label="Reasoning effort">
        <option value="default">auto</option>
        {efforts.map((e) => <option key={e} value={e}>{e}</option>)}
      </select>
    </div>
  );
}

/** The set of agents a prompt fans out to: provider/model/effort chips with a copies stepper. */
export function Roster({ roster, catalog, available, onChange, compact }: Props) {
  const [provider, setProvider] = useState<string>('');
  const [effort, setEffort] = useState<Effort>('default');
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const effortName = useId();

  /** Applies a patch; if the result collides with another chip, the two are merged. */
  const update = (i: number, patch: Partial<RosterEntry>) => {
    const next = roster.map((r, j) => (j === i ? { ...r, ...patch } : r));
    const twin = next.findIndex((r, j) => j !== i && sameAgent(r, next[i]));
    if (twin < 0) return onChange(next);
    next[twin] = { ...next[twin], count: Math.min(MAX_COUNT, next[twin].count + next[i].count) };
    onChange(next.filter((_, j) => j !== i));
  };

  const add = (entry: RosterEntry) => {
    const i = roster.findIndex((r) => sameAgent(r, entry));
    if (i >= 0) update(i, { count: Math.min(MAX_COUNT, roster[i].count + 1) });
    else onChange([...roster, entry]);
  };

  const oneOfEach = () => {
    const next = [...roster];
    for (const p of catalog) {
      if (!available[p.key] || next.some((r) => r.provider === p.key)) continue;
      next.push({ provider: p.key, model: p.models[0]?.key ?? '', count: 1 });
    }
    onChange(next);
  };

  const current = catalog.find((p) => p.key === provider) ?? catalog.find((p) => available[p.key]) ?? catalog[0];
  const pickEffort = current.efforts?.includes(effort) ? effort : 'default';

  // React sets the radios' `checked` as a property, which magik.js cannot observe: re-measure the
  // effort segment's sliding indicator after the provider or the effort changed.
  useEffect(() => {
    if (listRef.current) window.Magik?.refresh(listRef.current);
  }, [current.key, pickEffort]);

  return (
    <div className={`mc-roster${compact ? ' mc-roster--compact' : ''}`}>
      {roster.map((r, i) => {
        const p = catalog.find((x) => x.key === r.provider);
        const m = p?.models.find((x) => x.key === r.model);
        const missing = !available[r.provider];
        return (
          <span
            key={`${r.provider}/${r.model}/${r.effort ?? 'default'}`}
            className={`mg-chip${p ? ` mg-chip--${p.color}` : ''}`}
            aria-disabled={missing ? 'true' : undefined}
            title={missing ? `${p?.bin ?? r.provider} is not installed` : `${p?.name} · ${r.model || 'default model'}`}
          >
            <span className="mg-chip__tag" aria-hidden="true" />
            <span className="mg-chip__label">
              {p?.name ?? r.provider} <span className="mc-chip__model">{m?.name ?? r.model ?? 'default'}</span>
            </span>
            <EffortSelect xs efforts={p?.efforts} value={r.effort} onChange={(e) => update(i, { effort: e })} />
            {/* magik.js steps the number on the buttons' clicks and fires input/change for onChange. */}
            <span className="mg-stepper mg-stepper--xs mg-stepper--narrow" role="group" aria-label="Copies">
              <button type="button" className="mg-stepper__btn" data-mg-step="-1" aria-label="One copy fewer" disabled={r.count <= 1}>−</button>
              <span className="mg-stepper__unit" aria-hidden="true">×</span>
              <input className="mg-stepper__value" type="number" min={1} max={MAX_COUNT} value={r.count} aria-label="Copies"
                onChange={(e) => {
                  const n = Math.round(Number(e.target.value));
                  if (n >= 1) update(i, { count: Math.min(MAX_COUNT, n) });
                }} />
              <button type="button" className="mg-stepper__btn" data-mg-step="1" aria-label="One copy more" disabled={r.count >= MAX_COUNT}>+</button>
            </span>
            <button type="button" className="mg-chip__remove" aria-label="Remove" title="Remove"
              onClick={() => onChange(roster.filter((_, j) => j !== i))}>×</button>
          </span>
        );
      })}

      {/* A library menu: magik.js opens and closes it (button, outside click, Escape, a chosen model
          or "One of each"; switching provider keeps it open), moves through items with the arrow keys
          and keeps the list inside the window or the dialog body. React only fills the panes, so the
          constant `hidden` and `aria-expanded` below are set once and then owned by the script. */}
      <div className="mg-menu">
        <button type="button" className="mg-btn mg-btn--secondary mg-btn--sm" aria-expanded="false" aria-controls={listId}>
          <span className="mg-btn__glyph" aria-hidden="true">+</span>Agent
        </button>
        <div ref={listRef} id={listId} className="mg-menu__list mg-menu__list--split mc-picker" hidden>
          <div className="mg-menu__pane mg-menu__pane--groups">
            <div role="listbox" aria-label="Provider" data-mg-keep-open="">
              {catalog.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  role="option"
                  className="mg-menu__item"
                  aria-selected={current.key === p.key}
                  onMouseEnter={() => setProvider(p.key)}
                  onClick={() => setProvider(p.key)}
                  title={available[p.key] ?? `${p.bin} not found on PATH`}
                >
                  <ProviderTag inline provider={p} label={p.name} />
                  {!available[p.key] && <span className="mg-menu__hint">not installed</span>}
                </button>
              ))}
            </div>
            <span className="mg-menu__sep" role="separator" />
            <button type="button" className="mg-menu__item" onClick={oneOfEach}><span>One of each</span></button>
          </div>
          <div className="mg-menu__pane">
            {current.efforts?.length ? (
              <>
                <p className="mg-menu__label">Effort</p>
                <div className="mc-picker__efforts">
                  <div className="mg-seg mg-seg--sm" role="radiogroup" aria-label="Effort">
                    {['default', ...current.efforts].map((e) => (
                      <label key={e} className="mg-seg__item">
                        <input type="radio" name={effortName} checked={pickEffort === e} onChange={() => setEffort(e)} />
                        <span className="mg-seg__label">{e === 'default' ? 'auto' : e}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <span className="mg-menu__sep" role="separator" />
              </>
            ) : null}
            {current.note && (
              <>
                <p className="mg-hint mc-picker__note">{current.note}</p>
                <span className="mg-menu__sep" role="separator" />
              </>
            )}
            {current.models.map((m) => (
              <button
                key={m.key}
                type="button"
                className="mg-menu__item"
                disabled={!available[current.key]}
                onClick={() => add({ provider: current.key, model: m.key, count: 1, effort: pickEffort === 'default' ? undefined : pickEffort })}
              >
                <span>{m.name}</span>
                <span className="mg-count mg-count--plain">{m.key || 'default'}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
