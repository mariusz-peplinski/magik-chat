import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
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

/** Provider name with its category square (Magik tag in the provider's palette colour). */
export function ProviderTag({ provider, label, className }: { provider?: ProviderDef; label: React.ReactNode; className?: string }) {
  return <span className={`mg-tag${provider ? ` mg-tag--${provider.color}` : ''}${className ? ` ${className}` : ''}`}>{label}</span>;
}

/** Effort chooser shown on chips and in the picker for providers that support it. */
export function EffortSelect({ efforts, value, onChange, small }: {
  efforts?: Effort[];
  value?: Effort;
  onChange: (e: Effort) => void;
  small?: boolean;
}) {
  if (!efforts?.length) return null;
  return (
    <div className={`mg-select${small ? ' mg-select--sm' : ''}`}>
      <select className={`mg-input${small ? ' mg-input--sm' : ''}`} value={value ?? 'default'}
        onChange={(e) => onChange(e.target.value)} title="Reasoning effort" aria-label="Reasoning effort">
        <option value="default">auto</option>
        {efforts.map((e) => <option key={e} value={e}>{e}</option>)}
      </select>
    </div>
  );
}

/** The set of agents a prompt fans out to: provider/model/effort chips with a ×N stepper. */
export function Roster({ roster, catalog, available, onChange, compact }: Props) {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<string>('');
  const [effort, setEffort] = useState<Effort>('default');
  const [shift, setShift] = useState(0);
  const pickerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const effortName = useId();

  const toggle = () => setOpen((o) => !o);

  // Open under the button and slide left only as far as needed to stay inside the window, or
  // inside the dialog that clips it (offsetWidth, because the opening animation scales the list).
  useLayoutEffect(() => {
    const wrap = pickerRef.current, list = listRef.current;
    if (!open || !wrap || !list) return;
    const box = wrap.closest('dialog')?.getBoundingClientRect() ?? { left: 0, right: window.innerWidth };
    const left = wrap.getBoundingClientRect().left, margin = 12;
    setShift(Math.max(box.left + margin - left, Math.min(0, box.right - margin - (left + list.offsetWidth))));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!pickerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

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
    setOpen(false);
  };

  const oneOfEach = () => {
    const next = [...roster];
    for (const p of catalog) {
      if (!available[p.key] || next.some((r) => r.provider === p.key)) continue;
      next.push({ provider: p.key, model: p.models[0]?.key ?? '', count: 1 });
    }
    onChange(next);
    setOpen(false);
  };

  const current = catalog.find((p) => p.key === provider) ?? catalog.find((p) => available[p.key]) ?? catalog[0];
  const pickEffort = current.efforts?.includes(effort) ? effort : 'default';

  return (
    <div className={`mc-roster${compact ? ' mc-roster--compact' : ''}`}>
      {roster.map((r, i) => {
        const p = catalog.find((x) => x.key === r.provider);
        const m = p?.models.find((x) => x.key === r.model);
        const missing = !available[r.provider];
        return (
          <div
            key={`${r.provider}/${r.model}/${r.effort ?? 'default'}`}
            className={`mc-chip${missing ? ' mc-chip--missing' : ''}`}
            title={missing ? `${p?.bin ?? r.provider} is not installed` : `${p?.name} · ${r.model || 'default model'}`}
          >
            <ProviderTag provider={p} label={p?.name ?? r.provider} />
            <span className="mc-chip__model">{m?.name ?? r.model ?? 'default'}</span>
            <EffortSelect small efforts={p?.efforts} value={r.effort} onChange={(e) => update(i, { effort: e })} />
            <span className="mc-chip__count">
              <button className="mg-btn mg-btn--ghost mg-btn--sm mg-btn--icon" aria-label="One copy fewer"
                onClick={() => update(i, { count: Math.max(1, r.count - 1) })} disabled={r.count <= 1}>
                <span className="mg-btn__glyph" aria-hidden="true">−</span>
              </button>
              ×{r.count}
              <button className="mg-btn mg-btn--ghost mg-btn--sm mg-btn--icon" aria-label="One copy more"
                onClick={() => update(i, { count: Math.min(MAX_COUNT, r.count + 1) })} disabled={r.count >= MAX_COUNT}>
                <span className="mg-btn__glyph" aria-hidden="true">+</span>
              </button>
            </span>
            <button className="mg-btn mg-btn--ghost mg-btn--sm mg-btn--icon" aria-label="Remove" title="Remove"
              onClick={() => onChange(roster.filter((_, j) => j !== i))}>
              <span className="mg-btn__glyph" aria-hidden="true">×</span>
            </button>
          </div>
        );
      })}

      <div className="mc-picker-wrap" ref={pickerRef}>
        <button className="mg-btn mg-btn--secondary mg-btn--sm" onClick={toggle} aria-expanded={open}>
          <span className="mg-btn__glyph" aria-hidden="true">+</span>Agent
        </button>
        {open && (
          <div ref={listRef} className="mg-menu__list mc-picker" style={{ left: shift }}>
            <div className="mc-picker__providers">
              {catalog.map((p) => (
                <button
                  key={p.key}
                  className="mg-menu__item mc-picker__provider"
                  aria-current={current.key === p.key ? 'true' : undefined}
                  onMouseEnter={() => setProvider(p.key)}
                  onClick={() => setProvider(p.key)}
                  title={available[p.key] ?? `${p.bin} not found on PATH`}
                >
                  <ProviderTag provider={p} label={p.name} />
                  {!available[p.key] && <span className="mc-picker__missing">not installed</span>}
                </button>
              ))}
              <span className="mg-menu__sep" role="separator" />
              <button className="mg-menu__item" onClick={oneOfEach}><span>One of each</span></button>
            </div>
            <div className="mc-picker__models">
              {current.efforts?.length ? (
                <div className="mc-picker__efforts">
                  <span className="mg-label">Effort</span>
                  {/* React sets `checked` as a property, which Magik's sliding indicator does not see:
                      keep the CSS-only segment box. */}
                  <div className="mg-seg" role="radiogroup" aria-label="Effort" data-mg-indicator="off">
                    {['default', ...current.efforts].map((e) => (
                      <label key={e} className="mg-seg__item">
                        <input type="radio" name={effortName} checked={pickEffort === e} onChange={() => setEffort(e)} />
                        <span className="mg-seg__label">{e === 'default' ? 'auto' : e}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}
              {current.note && <p className="mg-hint mc-picker__note">{current.note}</p>}
              {current.models.map((m) => (
                <button
                  key={m.key}
                  className="mg-menu__item"
                  disabled={!available[current.key]}
                  onClick={() => add({ provider: current.key, model: m.key, count: 1, effort: pickEffort === 'default' ? undefined : pickEffort })}
                >
                  <span>{m.name}</span>
                  <code className="mc-picker__key">{m.key || 'default'}</code>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
