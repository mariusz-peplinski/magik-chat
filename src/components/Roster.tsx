import { useEffect, useRef, useState } from 'react';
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

/** Effort chooser shown on chips and in the picker for providers that support it. */
export function EffortSelect({ efforts, value, onChange, className }: {
  efforts?: Effort[];
  value?: Effort;
  onChange: (e: Effort) => void;
  className?: string;
}) {
  if (!efforts?.length) return null;
  return (
    <select className={className} value={value ?? 'default'} onChange={(e) => onChange(e.target.value)} title="Reasoning effort">
      <option value="default">auto</option>
      {efforts.map((e) => <option key={e} value={e}>{e}</option>)}
    </select>
  );
}

/** The set of agents a prompt fans out to: provider/model/effort chips with a ×N stepper. */
export function Roster({ roster, catalog, available, onChange, compact }: Props) {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<string>('');
  const [effort, setEffort] = useState<Effort>('default');
  const [alignRight, setAlignRight] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  const toggle = () => {
    const rect = pickerRef.current?.getBoundingClientRect();
    setAlignRight(!!rect && rect.left + 540 > window.innerWidth);
    setOpen((o) => !o);
  };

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
    <div className={`roster${compact ? ' roster-compact' : ''}`}>
      {roster.map((r, i) => {
        const p = catalog.find((x) => x.key === r.provider);
        const m = p?.models.find((x) => x.key === r.model);
        const missing = !available[r.provider];
        return (
          <div
            key={`${r.provider}/${r.model}/${r.effort ?? 'default'}`}
            className={`chip${missing ? ' chip-missing' : ''}`}
            style={{ '--chip': p?.color ?? '#71717a' } as React.CSSProperties}
            title={missing ? `${p?.bin ?? r.provider} is not installed` : `${p?.name} · ${r.model || 'default model'}`}
          >
            <span className="chip-dot" />
            <span className="chip-name">{p?.name ?? r.provider}</span>
            <span className="chip-model">{m?.name ?? r.model ?? 'default'}</span>
            <EffortSelect className="chip-effort" efforts={p?.efforts} value={r.effort} onChange={(e) => update(i, { effort: e })} />
            <span className="chip-count">
              <button onClick={() => update(i, { count: Math.max(1, r.count - 1) })} disabled={r.count <= 1}>−</button>
              ×{r.count}
              <button onClick={() => update(i, { count: Math.min(MAX_COUNT, r.count + 1) })} disabled={r.count >= MAX_COUNT}>+</button>
            </span>
            <button className="chip-x" onClick={() => onChange(roster.filter((_, j) => j !== i))} title="Remove">×</button>
          </div>
        );
      })}

      <div className="picker-wrap" ref={pickerRef}>
        <button className="btn btn-ghost" onClick={toggle}>+ Agent</button>
        {open && (
          <div className={`picker${alignRight ? ' picker-right' : ''}`}>
            <div className="picker-providers">
              {catalog.map((p) => (
                <button
                  key={p.key}
                  className={`picker-provider${current.key === p.key ? ' active' : ''}${available[p.key] ? '' : ' missing'}`}
                  style={{ '--chip': p.color } as React.CSSProperties}
                  onMouseEnter={() => setProvider(p.key)}
                  onClick={() => setProvider(p.key)}
                  title={available[p.key] ?? `${p.bin} not found on PATH`}
                >
                  <span className="chip-dot" />
                  {p.name}
                  {!available[p.key] && <span className="picker-missing">not installed</span>}
                </button>
              ))}
              <div className="picker-sep" />
              <button className="picker-provider" onClick={oneOfEach}>⚡ One of each</button>
            </div>
            <div className="picker-models">
              {current.efforts?.length ? (
                <div className="picker-efforts">
                  <span>Effort</span>
                  {['default', ...current.efforts].map((e) => (
                    <button key={e} className={pickEffort === e ? 'active' : ''} onClick={() => setEffort(e)}>{e === 'default' ? 'auto' : e}</button>
                  ))}
                </div>
              ) : null}
              {current.note && <div className="picker-note">{current.note}</div>}
              {current.models.map((m) => (
                <button
                  key={m.key}
                  className="picker-model"
                  disabled={!available[current.key]}
                  onClick={() => add({ provider: current.key, model: m.key, count: 1, effort: pickEffort === 'default' ? undefined : pickEffort })}
                >
                  <span>{m.name}</span>
                  <code>{m.key || 'default'}</code>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
