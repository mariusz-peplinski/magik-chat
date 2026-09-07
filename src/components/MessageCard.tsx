import { memo, useMemo, useState } from 'react';
import type { Message, ProviderDef } from '../../shared/types';
import { agentLabel } from '../../shared/catalog';
import { formatDuration, formatStats, lastLine, renderMarkdown } from '../lib/chat';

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
  const provider = catalog.find((p) => p.key === msg.provider);
  const pending = msg.status === 'pending';
  const elapsed = pending && msg.startedAt && now ? formatDuration(now - msg.startedAt) : '';
  const html = useMemo(() => (pending ? '' : renderMarkdown(msg.content) || '<em>(no output)</em>'), [pending, msg.content]);
  const ticker = pending ? msg.tick || lastLine(msg.stderr) || 'Starting…' : '';

  const copy = async () => {
    await navigator.clipboard.writeText(msg.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className={`card card-${msg.kind}${pending ? ' card-pending' : ''}`} style={{ '--chip': provider?.color ?? '#71717a' } as React.CSSProperties}>
      <div className="card-head">
        <span className="chip-dot" />
        <span className="card-title">
          {agentLabel(catalog, msg.provider, msg.model, msg.effort)}
          {index ? <span className="card-index">#{index}</span> : null}
        </span>
        <span className="card-meta">
          {pending ? elapsed : formatStats(msg)}
        </span>
      </div>

      {pending ? (
        <div className="card-body card-working">
          <span className="spinner" />
          <span className="ticker" title={ticker}>{ticker}</span>
        </div>
      ) : (
        <div className="card-body markdown-body" dangerouslySetInnerHTML={{ __html: html }} />
      )}

      {msg.error && <div className="card-error">{msg.error}</div>}

      {msg.stderr && (
        <details className="progress">
          <summary>Progress log</summary>
          <pre>{msg.stderr.split('\n').slice(-300).join('\n')}</pre>
        </details>
      )}

      <div className="card-actions">
        {pending ? (
          <button className="btn btn-sm" onClick={() => onCancel(msg.id)}>Cancel</button>
        ) : (
          <>
            <button className="btn btn-sm" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
            <button className="btn btn-sm" onClick={() => onSave(msg)}>Save</button>
            <button className="btn btn-sm" onClick={() => onVerify(msg)}>Verify</button>
            <button className="btn btn-sm" onClick={() => onContext(msg)}>Use as context</button>
          </>
        )}
      </div>
    </div>
  );
});
