import { marked } from 'marked';
import type { Message, Settings } from '../../shared/types';

export const newId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const targetKey = (provider: string, model: string): string => `${provider}/${model}`;

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const safeUrl = (href: string) => (/^(https?:|mailto:)/i.test(href.trim()) ? href : null);

// Agent output is untrusted (it may quote web pages): raw HTML is shown as text
// and only http(s)/mailto links survive. The CSP is the second line of defence.
marked.use({
  renderer: {
    html({ text }) {
      return escapeHtml(text);
    },
    link({ href, title, text }) {
      const url = safeUrl(href);
      if (!url) return text;
      const t = title ? ` title="${escapeHtml(title)}"` : '';
      return `<a href="${escapeHtml(url)}"${t} target="_blank" rel="noopener noreferrer">${text}</a>`;
    },
    image({ href, title, text }) {
      const url = safeUrl(href);
      if (!url) return escapeHtml(text);
      const t = title ? ` title="${escapeHtml(title)}"` : '';
      return `<img src="${escapeHtml(url)}" alt="${escapeHtml(text)}"${t}>`;
    },
  },
});

export function renderMarkdown(text: string): string {
  return marked.parse(text, { breaks: true, async: false }) as string;
}

/**
 * Builds the conversation context for one agent: everything after the last
 * divider, limited to plain chat turns this agent took part in (plus pinned
 * context). Capped by turns and characters to keep prompts cheap.
 */
export function buildHistory(msgs: Message[], provider: string, model: string, settings: Settings): string {
  let start = 0;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].kind === 'divider') {
      start = i + 1;
      break;
    }
  }
  const key = targetKey(provider, model);
  // Pinned context always goes first; chat turns are paired (question, this agent's answer)
  // and only complete pairs count, so unanswered questions add nothing.
  const context: string[] = [];
  const pairs: string[] = [];
  const questions = new Map<string, string>();
  for (const m of msgs.slice(start)) {
    if (m.kind === 'context') {
      context.push(`Context:\n${m.content}`);
    } else if (m.kind !== 'chat') {
      continue;
    } else if (m.role === 'user' && m.groupId) {
      questions.set(m.groupId, m.content);
    } else if (m.role === 'agent' && m.status === 'done' && m.content.trim() && m.groupId
      && targetKey(m.provider, m.model) === key && questions.has(m.groupId)) {
      pairs.push(`User: ${questions.get(m.groupId)}\n\nAssistant: ${m.content}`);
      questions.delete(m.groupId); // one answer per question (×N copies share the question)
    }
  }
  const max = Math.max(0, settings.historyMaxChars);
  let kept = pairs.slice(-Math.max(0, settings.historyTurns));
  const render = () => [...context, ...kept].join('\n\n');
  let text = render();
  while (kept.length > 1 && max && text.length > max) {
    kept = kept.slice(1);
    text = render();
  }
  if (!text) return '';
  if (max && text.length > max) text = `…${text.slice(-max)}`;
  return `Here is our conversation so far:\n\n${text}\n\n`;
}

export interface Group {
  id: string;
  user?: Message;
  answers: Message[];
}

export type Item = { type: 'divider'; msg: Message } | { type: 'context'; msg: Message } | { type: 'group'; group: Group };

/** Turns the flat message list into dividers, pinned context and fan-out groups. */
export function groupMessages(msgs: Message[]): Item[] {
  const items: Item[] = [];
  const groups = new Map<string, Group>();
  for (const m of msgs) {
    if (m.kind === 'divider') {
      items.push({ type: 'divider', msg: m });
    } else if (m.kind === 'context') {
      items.push({ type: 'context', msg: m });
    } else {
      const gid = m.groupId || m.id;
      let g = groups.get(gid);
      if (!g) {
        g = { id: gid, answers: [] };
        groups.set(gid, g);
        items.push({ type: 'group', group: g });
      }
      if (m.role === 'user') g.user = m;
      else g.answers.push(m);
    }
  }
  return items;
}

export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function formatStats(m: Message): string {
  const parts: string[] = [];
  if (m.stats?.durationMs) parts.push(formatDuration(m.stats.durationMs));
  if (m.stats?.tokens) parts.push(`${(m.stats.tokens / 1000).toFixed(1)}k tok`);
  if (m.stats?.costUsd) parts.push(`$${m.stats.costUsd.toFixed(3)}`);
  return parts.join(' · ');
}

/** Last meaningful line of the progress stream, for the live status ticker. */
export function lastLine(text: string): string {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !/^[-=]{3,}$/.test(l));
  return lines[lines.length - 1] || '';
}
