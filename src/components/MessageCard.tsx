import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { Message, ProviderDef } from '../../shared/types';
import { agentLabel } from '../../shared/catalog';
import { formatDuration, formatStats, lastLine, renderMarkdown } from '../lib/chat';
import { magikInit } from '../lib/magik';
import { ProviderTag } from './Roster';

interface Props {
  msg: Message;
  catalog: ProviderDef[];
  /** Current time, only passed while the message is pending (keeps finished cards memoized). */
  now?: number;
  /** 1-based index when the same agent runs several copies in one group. */
  index?: number;
  onCancel: (id: string) => void;
  onSave: (msg: Message) => void;
  onVerify: (msg: Message) => void;
  onContext: (msg: Message) => void;
}

export const MessageCard = memo(function MessageCard({ msg, catalog, now, index, onCancel, onSave, onVerify, onContext }: Props) {
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const provider = catalog.find((p) => p.key === msg.provider);
  const pending = msg.status === 'pending';
  const elapsed = pending && msg.startedAt && now ? formatDuration(now - msg.startedAt) : '';
  const html = useMemo(() => (pending ? '' : renderMarkdown(msg.content) || '<em>(no output)</em>'), [pending, msg.content]);
  const ticker = pending ? msg.tick || lastLine(msg.stderr) || 'Starting…' : '';

  // The spinner is ticked by magik.js once it has been set up.
  useEffect(() => {
    if (pending) magikInit(ref.current);
  }, [pending]);

  const copy = async () => {
    await navigator.clipboard.writeText(msg.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div ref={ref} className={`mg-layer-2 mc-card mc-card--${msg.kind}${pending ? ' mc-card--pending' : ''}`}>
      <div className="mc-card__head">
        <ProviderTag provider={provider} className="mc-card__who" label={
          <>
            <span className="mc-card__title">{agentLabel(catalog, msg.provider, msg.model, msg.effort)}</span>
            {index ? <span className="mc-card__index">#{index}</span> : null}
          </>
        } />
        <span className="mc-card__meta">
          {pending ? elapsed : formatStats(msg)}
        </span>
      </div>

      {pending ? (
        <div className="mc-card__body mc-card__working">
          <span className="mg-spinner mc-card__spinner" aria-hidden="true">▖</span>
          <span className="mc-card__ticker" title={ticker}>{ticker}</span>
        </div>
      ) : (
        <div className="mc-card__body mc-md" dangerouslySetInnerHTML={{ __html: html }} />
      )}

      {msg.error && (
        <p className="mg-hint mg-hint--error mc-card__error"><span className="mg-mono" aria-hidden="true">×</span> {msg.error}</p>
      )}

      {msg.stderr && (
        <details className="mc-card__log">
          <summary><span className="mg-chevron" aria-hidden="true" />Progress log</summary>
          <pre>{msg.stderr.split('\n').slice(-300).join('\n')}</pre>
        </details>
      )}

      <div className="mc-card__actions">
        {pending ? (
          <button className="mg-btn mg-btn--danger mg-btn--sm" onClick={() => onCancel(msg.id)}>
            <span className="mg-btn__glyph" aria-hidden="true">×</span>Cancel
          </button>
        ) : (
          <>
            <button className="mg-btn mg-btn--ghost mg-btn--sm" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
            <button className="mg-btn mg-btn--ghost mg-btn--sm" onClick={() => onSave(msg)}>Save</button>
            <button className="mg-btn mg-btn--ghost mg-btn--sm" onClick={() => onVerify(msg)}>Verify</button>
            <button className="mg-btn mg-btn--ghost mg-btn--sm" onClick={() => onContext(msg)}>Use as context</button>
          </>
        )}
      </div>
    </div>
  );
});
