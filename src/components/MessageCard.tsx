import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { Message, ProviderDef } from '../../shared/types';
import { agentLabel } from '../../shared/catalog';
import { formatDuration, formatStats, lastLine, renderMarkdown } from '../lib/chat';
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
  const ref = useRef<HTMLElement>(null);
  const provider = catalog.find((p) => p.key === msg.provider);
  const pending = msg.status === 'pending';
  const elapsed = pending && msg.startedAt && now ? formatDuration(now - msg.startedAt) : '';
  const html = useMemo(() => (pending ? '' : renderMarkdown(msg.content) || '<em>(no output)</em>'), [pending, msg.content]);
  const ticker = pending ? msg.tick || lastLine(msg.stderr) || 'Starting…' : '';

  // The spinner is ticked by magik.js once it has been set up.
  useEffect(() => {
    if (pending && ref.current) window.Magik?.init(ref.current);
  }, [pending]);

  const copy = async () => {
    await navigator.clipboard.writeText(msg.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <article ref={ref} className={`mg-card mg-card--raised mc-card mc-card--${msg.kind}${pending ? ' mc-card--pending' : ''}`}>
      <header className="mg-card__head">
        <h3 className="mg-card__title mc-card__title">
          <ProviderTag provider={provider} label={
            <>
              <span className="mc-card__name">{agentLabel(catalog, msg.provider, msg.model, msg.effort)}</span>
              {index ? <span className="mc-card__index">#{index}</span> : null}
            </>
          } />
        </h3>
        <span className="mg-card__meta"><span className="mg-mono">{pending ? elapsed : formatStats(msg)}</span></span>
      </header>

      <div className="mg-card__body mc-card__body">
        {pending ? (
          <div className="mc-card__working">
            <span className="mg-spinner mc-card__spinner" aria-hidden="true">▖</span>
            <span className="mc-card__ticker" title={ticker}>{ticker}</span>
          </div>
        ) : (
          <div className="mg-prose mg-prose--dense" dangerouslySetInnerHTML={{ __html: html }} />
        )}

        {msg.error && (
          <p className="mg-hint mg-hint--error"><span className="mg-mono" aria-hidden="true">×</span> {msg.error}</p>
        )}

        {msg.stderr && (
          <details className="mg-disclosure">
            <summary className="mg-disclosure__summary">Progress log</summary>
            <div className="mg-disclosure__body mg-prose mg-prose--dense">
              <pre className="mc-card__log">{msg.stderr.split('\n').slice(-300).join('\n')}</pre>
            </div>
          </details>
        )}
      </div>

      <footer className="mg-card__actions">
        {pending ? (
          <button type="button" className="mg-btn mg-btn--danger mg-btn--sm" onClick={() => onCancel(msg.id)}>
            <span className="mg-btn__glyph" aria-hidden="true">×</span>Cancel
          </button>
        ) : (
          <>
            <button type="button" className="mg-btn mg-btn--ghost mg-btn--sm" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
            <button type="button" className="mg-btn mg-btn--ghost mg-btn--sm" onClick={() => onSave(msg)}>Save</button>
            <button type="button" className="mg-btn mg-btn--ghost mg-btn--sm" onClick={() => onVerify(msg)}>Verify</button>
            <button type="button" className="mg-btn mg-btn--ghost mg-btn--sm" onClick={() => onContext(msg)}>Use as context</button>
          </>
        )}
      </footer>
    </article>
  );
});
