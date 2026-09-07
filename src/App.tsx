import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentChunk, AgentDone, AgentError, ElectronAPI, Message, MessageKind, RosterEntry, SavedMessage, Settings, ToolMode,
  UiState,
} from '../shared/types';
import { DEFAULT_SETTINGS, agentLabel, resolveCatalog } from '../shared/catalog';
import { buildHistory, groupMessages, newId } from './lib/chat';
import { Roster } from './components/Roster';
import { MessageCard } from './components/MessageCard';
import { ConsolidateModal, SavedModal, SettingsModal, VerifyModal } from './components/Modals';

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}

const api = window.electronAPI;

const DEFAULT_ROSTER: RosterEntry[] = [{ provider: 'claude', model: 'sonnet', count: 1 }];
/** Progress log kept in memory per message / persisted to disk / messages kept in history. */
const MAX_STDERR = 64 * 1024;
const SAVED_STDERR = 4 * 1024;
const MAX_HISTORY = 600;

export default function App() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [roster, setRoster] = useState<RosterEntry[]>(DEFAULT_ROSTER);
  const [cwd, setCwd] = useState('');
  const [toolMode, setToolMode] = useState<ToolMode>('readonly');
  const [includeContext, setIncludeContext] = useState(true);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [saved, setSaved] = useState<SavedMessage[]>([]);
  const [available, setAvailable] = useState<Record<string, string | null>>({});
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [now, setNow] = useState(Date.now());

  const [showSaved, setShowSaved] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [verifyTarget, setVerifyTarget] = useState<Message | null>(null);
  const [consolidateGroup, setConsolidateGroup] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const catalog = useMemo(() => resolveCatalog(settings.catalog), [settings.catalog]);
  const items = useMemo(() => groupMessages(messages), [messages]);
  const pendingCount = messages.filter((m) => m.status === 'pending').length;
  const rosterSize = roster.reduce((n, r) => n + r.count, 0);

  // --- Boot: load persisted state and subscribe to agent events -------------
  useEffect(() => {
    Promise.all([api.getSettings(), api.getSavedMessages(), api.detectProviders(), api.getUiState(), api.getHistory()])
      .then(([s, sv, av, ui, hist]) => {
        setSettings(s);
        setSaved(sv);
        setAvailable(av);
        if (ui.roster?.length) setRoster(ui.roster);
        if (ui.cwd !== undefined) setCwd(ui.cwd);
        if (ui.toolMode) setToolMode(ui.toolMode);
        if (ui.includeContext !== undefined) setIncludeContext(ui.includeContext);
        // Runs that were in flight when the app closed cannot be resumed.
        setMessages(hist.map((m) => (m.status === 'pending' ? { ...m, status: 'error', error: 'Interrupted (app closed)' } : m)));
        setLoaded(true); // persistence stays off if loading failed, so nothing gets overwritten
      })
      .catch((err) => {
        console.error('Failed to load state:', err);
        setLoadError(String(err));
      });

    const patch = (id: string, fn: (m: Message) => Message) =>
      setMessages((prev) => {
        const i = prev.findIndex((m) => m.id === id);
        if (i < 0) return prev;
        const next = fn(prev[i]);
        if (next === prev[i]) return prev;
        const out = prev.slice();
        out[i] = next;
        return out;
      });

    const offChunk = api.onAgentChunk((d: AgentChunk) =>
      patch(d.id, (m) => {
        if (m.status !== 'pending') return m;
        const stderr = d.stderr ? (m.stderr + d.stderr).slice(-MAX_STDERR) : m.stderr;
        const tick = d.tick ?? m.tick;
        return stderr === m.stderr && tick === m.tick ? m : { ...m, stderr, tick };
      }));
    const offDone = api.onAgentDone((d: AgentDone) =>
      patch(d.id, (m) => ({
        ...m,
        content: d.content || m.content,
        tick: undefined,
        stats: d.stats,
        status: d.code === 0 ? 'done' : 'error',
        error: d.code === 0 ? undefined : `Exited with code ${d.code}`,
      })));
    const offError = api.onAgentError((d: AgentError) =>
      patch(d.id, (m) => ({ ...m, status: 'error', error: d.error })));
    return () => { offChunk(); offDone(); offError(); };
  }, []);

  // --- Persistence (debounced) ---------------------------------------------
  useEffect(() => {
    if (!loaded) return;
    // Progress logs are trimmed on disk; only the last runs' tails are worth keeping.
    const slim = messages.slice(-MAX_HISTORY).map((m) =>
      (m.stderr.length > SAVED_STDERR ? { ...m, stderr: m.stderr.slice(-SAVED_STDERR) } : m));
    const t = setTimeout(() => api.saveHistory(slim), 400);
    return () => clearTimeout(t);
  }, [messages, loaded]);

  useEffect(() => {
    if (!loaded) return;
    const state: UiState = { roster, cwd, toolMode, includeContext };
    const t = setTimeout(() => api.saveUiState(state), 300);
    return () => clearTimeout(t);
  }, [roster, cwd, toolMode, includeContext, loaded]);

  // Live elapsed-time ticker while anything is running.
  useEffect(() => {
    if (!pendingCount) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [pendingCount]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // --- Sending ---------------------------------------------------------------

  /** Fans one prompt out to every roster entry (× count). */
  const fanOut = useCallback((kind: MessageKind, userContent: string, prompt: string, targets: RosterEntry[], withHistory: boolean) => {
    const groupId = `g-${newId()}`;
    const first = targets[0];
    const userMsg: Message = {
      id: `${groupId}-user`, role: 'user', kind, provider: first?.provider ?? '', model: first?.model ?? '',
      content: userContent, stderr: '', status: 'done', groupId,
    };
    const agentMsgs: Message[] = [];
    const startedAt = Date.now();
    for (const t of targets) {
      const history = withHistory ? buildHistory(messagesRef.current, t.provider, t.model, settings) : '';
      const fullPrompt = history ? `${history}User: ${prompt}\n\nAssistant:` : prompt;
      for (let i = 0; i < t.count; i++) {
        const id = newId();
        agentMsgs.push({
          id, role: 'agent', kind, provider: t.provider, model: t.model, effort: t.effort,
          content: '', stderr: '', status: 'pending', groupId, startedAt,
        });
        api.sendPrompt({
          id, provider: t.provider, model: t.model, prompt: fullPrompt, cwd: cwd.trim() || undefined, toolMode,
          effort: t.effort ?? 'default',
        });
      }
    }
    setMessages((prev) => [...prev, userMsg, ...agentMsgs]);
    setNow(Date.now());
  }, [settings, cwd, toolMode]);

  const send = () => {
    const text = input.trim();
    if (!text || rosterSize === 0) return;
    fanOut('chat', text, text, roster, includeContext);
    setInput('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
  };

  const cancel = useCallback((id: string) => {
    api.cancelPrompt(id);
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, status: 'error', error: 'Cancelled', tick: undefined } : m)));
  }, []);

  const cancelAll = () => messages.filter((m) => m.status === 'pending').forEach((m) => cancel(m.id));

  const addSpecial = (kind: 'divider' | 'context', content: string, src?: Message) =>
    setMessages((prev) => [...prev, {
      id: `${kind}-${newId()}`, role: 'user', kind, provider: src?.provider ?? '', model: src?.model ?? '',
      content, stderr: '', status: 'done',
    }]);

  const newThread = () => addSpecial('divider', 'New thread');

  const useAsContext = useCallback((msg: Message) => {
    addSpecial('divider', 'New thread');
    addSpecial('context', msg.content, msg);
  }, []);

  const clearChat = () => {
    if (!confirm('Clear the whole chat? Saved messages are kept.')) return;
    cancelAll();
    setMessages([]);
  };

  // --- Verify / consolidate -------------------------------------------------

  const runVerify = (verifiers: RosterEntry[], focus: string) => {
    if (!verifyTarget) return;
    const label = agentLabel(catalog, verifyTarget.provider, verifyTarget.model, verifyTarget.effort);
    const prompt = `${settings.verifyPrompt}\n\nMessage to verify (from ${label}):\n${verifyTarget.content}`
      + (focus.trim() ? `\n\nAdditional focus: ${focus.trim()}` : '');
    fanOut('verify', `Verify the answer from ${label}${focus.trim() ? `\n\nFocus: ${focus.trim()}` : ''}`, prompt, verifiers, false);
    setVerifyTarget(null);
  };

  const consolidateData = useMemo(() => {
    if (!consolidateGroup) return null;
    const g = items.find((i) => i.type === 'group' && i.group.id === consolidateGroup);
    if (!g || g.type !== 'group') return null;
    return { question: g.group.user?.content ?? '', answers: g.group.answers.filter((a) => a.status !== 'pending' && a.content.trim()) };
  }, [consolidateGroup, items]);

  const runConsolidate = (target: RosterEntry, template: string, focus: string) => {
    if (!consolidateData) return;
    const { question, answers } = consolidateData;
    const formatted = answers.map((a) => `### ${agentLabel(catalog, a.provider, a.model, a.effort)}\n${a.content}`).join('\n\n');
    // Function replacers so `$` sequences inside answers are not treated as patterns.
    let prompt = template.replace('{question}', () => question).replace('{answers}', () => formatted);
    if (!template.includes('{question}')) prompt = `Question: ${question}\n\n${prompt}`;
    if (!template.includes('{answers}')) prompt += `\n\n${formatted}`;
    if (focus.trim()) prompt += `\n\nAdditional focus: ${focus.trim()}`;
    fanOut('consolidate', `Consolidate ${answers.length} answers to: ${question}`, prompt, [{ ...target, count: 1 }], false);
    setConsolidateGroup(null);
  };

  // --- Saved / settings -----------------------------------------------------

  const saveMessage = useCallback(async (msg: Message) => {
    setSaved(await api.saveMessage({ id: msg.id, content: msg.content, provider: msg.provider, model: msg.model, timestamp: Date.now() }));
  }, []);

  const saveSettings = async (s: Settings) => {
    await api.saveSettings(s);
    setSettings(s);
    setShowSettings(false);
  };

  const pickDir = async () => {
    const dir = await api.pickDirectory();
    if (dir) setCwd(dir);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const autosize = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  };

  // --- Render ----------------------------------------------------------------

  return (
    <div className="app">
      <header className="topbar">
        <h1>Magik Chat</h1>
        <Roster roster={roster} catalog={catalog} available={available} onChange={setRoster} />
        <div className="topbar-right">
          <button className="btn btn-ghost" onClick={newThread} title="Start a fresh context (previous messages are not sent along)">+ Thread</button>
          <button className="btn btn-ghost" onClick={() => setShowSaved(true)}>Saved ({saved.length})</button>
          <button className="btn btn-ghost" onClick={() => setShowSettings(true)}>Settings</button>
          <button className="btn btn-ghost" onClick={clearChat} title="Clear chat">Clear</button>
        </div>
      </header>

      <main className="messages">
        {loadError && <div className="card-error">Could not load saved state ({loadError}); nothing will be persisted this session.</div>}
        {items.length === 0 && (
          <div className="empty">
            <p>Pick agents in the roster, type a question, and every agent answers side by side.</p>
            <p className="muted">Answers can be verified by other agents, consolidated into one, saved, or pinned as context.</p>
            <p className="muted small">
              Installed: {catalog.filter((p) => available[p.key]).map((p) => p.name).join(', ') || 'none detected'}
              {catalog.some((p) => !available[p.key]) && ` · missing: ${catalog.filter((p) => !available[p.key]).map((p) => p.bin).join(', ')}`}
            </p>
          </div>
        )}

        {items.map((item) => {
          if (item.type === 'divider') {
            return <div key={item.msg.id} className="divider"><span>New thread</span></div>;
          }
          if (item.type === 'context') {
            return (
              <div key={item.msg.id} className="context">
                <div className="context-head">Pinned context from {agentLabel(catalog, item.msg.provider, item.msg.model)}</div>
                <pre>{item.msg.content}</pre>
              </div>
            );
          }
          const { group } = item;
          const done = group.answers.filter((a) => a.status !== 'pending');
          const seen = new Map<string, number>();
          const dupes = new Set<string>();
          const keyOf = (a: Message) => `${a.provider}/${a.model}/${a.effort ?? ''}`;
          for (const a of group.answers) {
            const k = keyOf(a);
            seen.set(k, (seen.get(k) ?? 0) + 1);
            if (seen.get(k)! > 1) dupes.add(k);
          }
          const counters = new Map<string, number>();
          return (
            <section key={group.id} className={`group group-${group.user?.kind ?? 'chat'}`}>
              {group.user && (
                <div className="user">
                  <div className="user-label">{group.user.kind === 'chat' ? 'You' : group.user.kind}</div>
                  <div className="user-bubble">{group.user.content}</div>
                </div>
              )}
              <div className={`answers${group.answers.length > 1 ? ' answers-grid' : ''}`}>
                {group.answers.map((a) => {
                  const k = keyOf(a);
                  const idx = dupes.has(k) ? (counters.set(k, (counters.get(k) ?? 0) + 1), counters.get(k)) : undefined;
                  return (
                    <MessageCard key={a.id} msg={a} catalog={catalog} now={a.status === 'pending' ? now : undefined} index={idx}
                      onCancel={cancel} onSave={saveMessage} onVerify={setVerifyTarget} onContext={useAsContext} />
                  );
                })}
              </div>
              {done.length > 1 && done.length === group.answers.length && group.user?.kind !== 'consolidate' && (
                <div className="group-actions">
                  <button className="btn btn-sm" onClick={() => setConsolidateGroup(group.id)}>Consolidate {done.length} answers</button>
                </div>
              )}
            </section>
          );
        })}
        <div ref={bottomRef} />
      </main>

      <footer className="composer">
        <div className="composer-opts">
          <label className="check" title="Read-only: agents may read files and search the web but not edit or run commands. Full: agents may edit files and run commands without asking.">
            <span className="seg">
              <button className={toolMode === 'readonly' ? 'active' : ''} onClick={() => setToolMode('readonly')}>Read-only + web</button>
              <button className={toolMode === 'full' ? 'active' : ''} onClick={() => setToolMode('full')}>Full access</button>
            </span>
          </label>
          <label className="check" title="Send previous turns of this thread along with the prompt">
            <input type="checkbox" checked={includeContext} onChange={(e) => setIncludeContext(e.target.checked)} />
            Thread context
          </label>
          <label className="check cwd">
            Dir
            <input value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder={api.platform === 'win32' ? 'C:\\path\\to\\project (default: home)' : '/path/to/project (default: home)'} />
            <button className="btn btn-sm" onClick={pickDir} title="Choose folder">…</button>
          </label>
          {pendingCount > 0 && (
            <button className="btn btn-sm btn-danger" onClick={cancelAll}>Stop all ({pendingCount})</button>
          )}
        </div>
        <div className="composer-row">
          <textarea
            ref={inputRef}
            value={input}
            rows={1}
            placeholder={rosterSize ? `Ask ${rosterSize} agent${rosterSize === 1 ? '' : 's'}… (Enter to send, Shift+Enter for newline)` : 'Add at least one agent to the roster'}
            onChange={(e) => { setInput(e.target.value); autosize(e.target); }}
            onKeyDown={onKeyDown}
          />
          <button className="btn btn-primary btn-send" onClick={send} disabled={!input.trim() || rosterSize === 0}>
            Send{rosterSize > 1 ? ` ×${rosterSize}` : ''}
          </button>
        </div>
      </footer>

      {showSaved && (
        <SavedModal saved={saved} catalog={catalog} onClose={() => setShowSaved(false)}
          onDelete={async (id) => setSaved(await api.deleteSavedMessage(id))} />
      )}
      {showSettings && (
        <SettingsModal settings={settings} catalog={catalog} onSave={saveSettings} onClose={() => setShowSettings(false)} />
      )}
      {verifyTarget && (
        <VerifyModal target={verifyTarget} catalog={catalog} available={available} roster={roster}
          prompt={settings.verifyPrompt} onRun={runVerify} onClose={() => setVerifyTarget(null)} />
      )}
      {consolidateData && (
        <ConsolidateModal question={consolidateData.question} answers={consolidateData.answers} catalog={catalog}
          available={available} initial={roster[0] ?? DEFAULT_ROSTER[0]} template={settings.consolidationPrompt}
          onRun={runConsolidate} onClose={() => setConsolidateGroup(null)} />
      )}
    </div>
  );
}
