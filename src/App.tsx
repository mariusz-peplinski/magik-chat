import { useState, useRef, useEffect, useCallback, Fragment } from 'react';
import { marked } from 'marked';
import type { ElectronAPI, PlatformInfo } from '../electron/preload';

declare global {
  interface Window {
    electronAPI: ElectronAPI & PlatformInfo;
  }
}

type MessageStatus = 'pending' | 'streaming' | 'done' | 'error';
type ChatMode = 'single' | 'multi' | 'multi-double' | 'triple' | 'sextuple';

interface Message {
  id: string;
  agent: string;
  role: 'user' | 'agent';
  content: string;
  stderr: string;
  status: MessageStatus;
  error?: string;
  isDivider?: boolean;
  isVerify?: boolean;
  groupId?: string;
  isMulti?: boolean;
  isContext?: boolean;
}

interface SavedMessage {
  id: string;
  content: string;
  agent: string;
  timestamp: number;
}

interface Settings {
  verifyPrompt: string;
  consolidationPrompt: string;
}

const AGENTS = [
  { key: 'kimi', name: 'Kimi', color: '#3b82f6' },
  { key: 'claude-opus', name: 'Claude Opus', color: '#d97706' },
  { key: 'claude-sonnet', name: 'Claude Sonnet', color: '#f59e0b' },
  { key: 'codex', name: 'Codex', color: '#10b981' },
  { key: 'gemini-pro', name: 'Gemini Pro', color: '#8b5cf6' },
  { key: 'gemini-flash', name: 'Gemini Flash', color: '#a78bfa' },
];

const MODES: { key: ChatMode; label: string }[] = [
  { key: 'single', label: 'Single' },
  { key: 'multi', label: 'All Models' },
  { key: 'multi-double', label: 'All ×2' },
  { key: 'triple', label: '×3' },
  { key: 'sextuple', label: '×6' },
];

function renderMarkdown(text: string): string {
  const html = marked.parse(text, { breaks: true, async: false }) as string;
  return html.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
}

function buildHistory(msgs: Message[], agent: string): string {
  let lastDividerIdx = -1;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].isDivider) {
      lastDividerIdx = i;
      break;
    }
  }
  const lines: string[] = [];
  for (const msg of msgs.slice(lastDividerIdx + 1)) {
    if (msg.isDivider || msg.isVerify || msg.isMulti) continue;
    if (msg.isContext) {
      lines.push(`Context:\n${msg.content}`);
      continue;
    }
    if (msg.agent !== agent && !(msg.role === 'user' && (msg.groupId || msg.isContext))) continue;
    if (msg.role === 'user') {
      lines.push(`User: ${msg.content}`);
    } else if (msg.role === 'agent' && msg.status === 'done' && msg.content.trim()) {
      lines.push(`Assistant: ${msg.content}`);
    }
  }
  if (lines.length === 0) return '';
  return `Here is our conversation so far:\n\n${lines.join('\n\n')}\n\n`;
}

function getAgentName(key: string): string {
  return AGENTS.find((a) => a.key === key)?.name || key;
}

function getAgentColor(key: string): string {
  return AGENTS.find((a) => a.key === key)?.color || '#3f3f46';
}

type GroupedItem =
  | { type: 'divider'; msg: Message }
  | { type: 'standalone'; msg: Message }
  | { type: 'group'; groupId: string; msgs: Message[] };

function groupMessages(msgs: Message[]): GroupedItem[] {
  const result: GroupedItem[] = [];
  let currentGroup: Message[] = [];
  let currentGroupId: string | null = null;

  for (const msg of msgs) {
    if (msg.isDivider) {
      if (currentGroupId) {
        result.push({ type: 'group', groupId: currentGroupId, msgs: currentGroup });
        currentGroup = [];
        currentGroupId = null;
      }
      result.push({ type: 'divider', msg });
      continue;
    }

    if (msg.groupId) {
      if (currentGroupId === msg.groupId) {
        currentGroup.push(msg);
      } else {
        if (currentGroupId) {
          result.push({ type: 'group', groupId: currentGroupId, msgs: currentGroup });
        }
        currentGroup = [msg];
        currentGroupId = msg.groupId;
      }
    } else {
      if (currentGroupId) {
        result.push({ type: 'group', groupId: currentGroupId, msgs: currentGroup });
        currentGroup = [];
        currentGroupId = null;
      }
      result.push({ type: 'standalone', msg });
    }
  }

  if (currentGroupId) {
    result.push({ type: 'group', groupId: currentGroupId, msgs: currentGroup });
  }

  return result;
}

export default function App() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [selectedAgent, setSelectedAgent] = useState('kimi');
  const [cwd, setCwd] = useState('');
  const [savedMessages, setSavedMessages] = useState<SavedMessage[]>([]);
  const [settings, setSettings] = useState<Settings>({ verifyPrompt: '', consolidationPrompt: '' });
  const [showSaved, setShowSaved] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [verifyTarget, setVerifyTarget] = useState<Message | null>(null);
  const [verifyAgent, setVerifyAgent] = useState('kimi');
  const [verifyDetails, setVerifyDetails] = useState('');
  const [settingsDraft, setSettingsDraft] = useState<Settings>({ verifyPrompt: '', consolidationPrompt: '' });
  const [mode, setMode] = useState<ChatMode>('single');
  const [consolidateGroupId, setConsolidateGroupId] = useState<string | null>(null);
  const [consolidateAgent, setConsolidateAgent] = useState('kimi');
  const [consolidatePromptDraft, setConsolidatePromptDraft] = useState('');
  const [consolidateFocus, setConsolidateFocus] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    window.electronAPI.getSettings()
      .then((s) => {
        setSettings(s);
        setSettingsDraft(s);
      })
      .catch((err) => console.error('Failed to load settings:', err));
    window.electronAPI.getSavedMessages()
      .then((m) => setSavedMessages(m))
      .catch((err) => console.error('Failed to load saved messages:', err));
  }, []);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  useEffect(() => {
    const handleChunk = (
      _event: unknown,
      data: { id: string; chunk: string; stderr: boolean }
    ) => {
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id !== data.id) return msg;
          if (data.stderr) {
            return { ...msg, stderr: msg.stderr + data.chunk, status: 'streaming' };
          }
          return { ...msg, status: 'streaming' };
        })
      );
    };

    const handleDone = (
      _event: unknown,
      data: { id: string; code: number | null; stdout: string; stderr: string }
    ) => {
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id !== data.id) return msg;
          const success = data.code === 0;
          return {
            ...msg,
            content: data.stdout || msg.content,
            stderr: data.stderr || msg.stderr,
            status: success ? 'done' : 'error',
            error: !success ? `Exited with code ${data.code}` : undefined,
          };
        })
      );
    };

    const handleError = (_event: unknown, data: { id: string; error: string }) => {
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id !== data.id) return msg;
          return { ...msg, status: 'error', error: data.error };
        })
      );
    };

    window.electronAPI.onAgentChunk(handleChunk);
    window.electronAPI.onAgentDone(handleDone);
    window.electronAPI.onAgentError(handleError);

    return () => {
      window.electronAPI.removeAllListeners('agent-chunk');
      window.electronAPI.removeAllListeners('agent-done');
      window.electronAPI.removeAllListeners('agent-error');
    };
  }, []);

  const sendMessage = useCallback(() => {
    if (!input.trim()) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const trimmed = input.trim();

    if (mode === 'single') {
      const history = buildHistory(messages, selectedAgent);
      const fullPrompt = history
        ? `${history}User: ${trimmed}\n\nAssistant:`
        : trimmed;

      const userMsg: Message = {
        id: `${id}-user`,
        agent: selectedAgent,
        role: 'user',
        content: trimmed,
        stderr: '',
        status: 'done',
      };

      const agentMsg: Message = {
        id,
        agent: selectedAgent,
        role: 'agent',
        content: '',
        stderr: '',
        status: 'pending',
      };

      setMessages((prev) => [...prev, userMsg, agentMsg]);
      window.electronAPI.sendPrompt({
        agent: selectedAgent,
        prompt: fullPrompt,
        id,
        cwd: cwd.trim() || undefined,
      });
      setInput('');
      return;
    }

    const groupId = `group-${id}`;
    const userMsg: Message = {
      id: `${id}-user`,
      agent: mode === 'triple' || mode === 'sextuple' ? selectedAgent : '',
      role: 'user',
      content: trimmed,
      stderr: '',
      status: 'done',
      groupId,
    };

    const agentsToUse = (() => {
      switch (mode) {
        case 'multi': return AGENTS.map((a) => a.key);
        case 'multi-double': return [...AGENTS.map((a) => a.key), ...AGENTS.map((a) => a.key)];
        case 'triple': return Array(3).fill(selectedAgent);
        case 'sextuple': return Array(6).fill(selectedAgent);
        default: return AGENTS.map((a) => a.key);
      }
    })();

    const newAgentMsgs: Message[] = [];

    agentsToUse.forEach((agent, idx) => {
      const agentId = `${id}-${idx}`;
      const history = buildHistory(messages, agent);
      const fullPrompt = history
        ? `${history}User: ${trimmed}\n\nAssistant:`
        : trimmed;

      const agentMsg: Message = {
        id: agentId,
        agent,
        role: 'agent',
        content: '',
        stderr: '',
        status: 'pending',
        groupId,
      };

      newAgentMsgs.push(agentMsg);
      window.electronAPI.sendPrompt({
        agent,
        prompt: fullPrompt,
        id: agentId,
        cwd: cwd.trim() || undefined,
      });
    });

    setMessages((prev) => [...prev, userMsg, ...newAgentMsgs]);
    setInput('');
  }, [input, selectedAgent, cwd, messages, mode]);

  const newThread = useCallback(() => {
    const divider: Message = {
      id: `divider-${Date.now()}`,
      agent: '',
      role: 'user',
      content: 'New Thread',
      stderr: '',
      status: 'done',
      isDivider: true,
    };
    setMessages((prev) => [...prev, divider]);
  }, []);

  const handleUseAsContext = useCallback((msg: Message) => {
    const divider: Message = {
      id: `divider-${Date.now()}`,
      agent: '',
      role: 'user',
      content: 'New Thread',
      stderr: '',
      status: 'done',
      isDivider: true,
    };
    const contextMsg: Message = {
      id: `ctx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      agent: msg.agent,
      role: 'user',
      content: msg.content,
      stderr: '',
      status: 'done',
      isContext: true,
    };
    setMessages((prev) => [...prev, divider, contextMsg]);
  }, []);

  const cancelMessage = useCallback((id: string) => {
    window.electronAPI.cancelPrompt(id);
    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === id ? { ...msg, status: 'error' as const, error: 'Cancelled by user' } : msg
      )
    );
  }, []);

  const handleSaveMessage = async (msg: Message) => {
    try {
      const saved: SavedMessage = {
        id: msg.id,
        content: msg.content,
        agent: msg.agent,
        timestamp: Date.now(),
      };
      await window.electronAPI.saveMessage(saved);
      const updated = await window.electronAPI.getSavedMessages();
      setSavedMessages(updated);
    } catch (err) {
      console.error('Failed to save message:', err);
      alert('Failed to save message. Check console for details.');
    }
  };

  const handleDeleteSaved = async (id: string) => {
    try {
      await window.electronAPI.deleteSavedMessage(id);
      const updated = await window.electronAPI.getSavedMessages();
      setSavedMessages(updated);
    } catch (err) {
      console.error('Failed to delete saved message:', err);
    }
  };

  const handleOpenVerify = (msg: Message) => {
    setVerifyTarget(msg);
    setVerifyAgent(selectedAgent);
    setVerifyDetails('');
  };

  const handleVerify = () => {
    if (!verifyTarget) return;
    const fullPrompt = `${settings.verifyPrompt}\n\nMessage to verify:\n${verifyTarget.content}${verifyDetails ? `\n\nAdditional focus: ${verifyDetails}` : ''}`;

    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const userMsg: Message = {
      id: `${id}-user`,
      agent: verifyAgent,
      role: 'user',
      content: `[Verifying message from ${getAgentName(verifyTarget.agent)}]\n\n${fullPrompt}`,
      stderr: '',
      status: 'done',
      isVerify: true,
    };
    const agentMsg: Message = {
      id,
      agent: verifyAgent,
      role: 'agent',
      content: '',
      stderr: '',
      status: 'pending',
      isVerify: true,
    };
    setMessages((prev) => [...prev, userMsg, agentMsg]);
    window.electronAPI.sendPrompt({
      agent: verifyAgent,
      prompt: fullPrompt,
      id,
      cwd: cwd.trim() || undefined,
    });
    setVerifyTarget(null);
    setVerifyDetails('');
  };

  const openConsolidateModal = useCallback((groupId: string) => {
    setConsolidateGroupId(groupId);
    setConsolidateAgent(selectedAgent);
    setConsolidatePromptDraft(settings.consolidationPrompt);
    setConsolidateFocus('');
  }, [selectedAgent, settings.consolidationPrompt]);

  const handleConsolidate = useCallback(() => {
    if (!consolidateGroupId) return;
    const groupId = consolidateGroupId;
    const groupMsgs = messages.filter((m) => m.groupId === groupId);
    const userMsg = groupMsgs.find((m) => m.role === 'user' && !m.isMulti);
    const agentMsgs = groupMsgs.filter(
      (m) => m.role === 'agent' && !m.isMulti && (m.status === 'done' || m.status === 'error')
    );

    if (!userMsg || agentMsgs.length === 0) return;

    const question = userMsg.content;
    const formattedAnswers = agentMsgs
      .map((m) => `**${getAgentName(m.agent)}**:\n${m.content}`)
      .join('\n\n');

    // Use function replacers so '$' characters in the answers aren't treated as
    // special replacement patterns (e.g. $', $$, $&).
    let prompt = consolidatePromptDraft
      .replace('{question}', () => question)
      .replace('{answers}', () => formattedAnswers);

    // Safety fallback: if the template doesn't contain the placeholders,
    // make sure the question and answers are still included.
    if (!consolidatePromptDraft.includes('{question}')) {
      prompt = `Question: ${question}\n\n${prompt}`;
    }
    if (!consolidatePromptDraft.includes('{answers}')) {
      prompt += `\n\n${formattedAnswers}`;
    }

    if (consolidateFocus.trim()) {
      prompt += `\n\nAdditional focus: ${consolidateFocus.trim()}`;
    }

    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const consolidationUserMsg: Message = {
      id: `${id}-user`,
      agent: consolidateAgent,
      role: 'user',
      content: prompt,
      stderr: '',
      status: 'done',
      groupId,
      isMulti: true,
    };
    const consolidationAgentMsg: Message = {
      id,
      agent: consolidateAgent,
      role: 'agent',
      content: '',
      stderr: '',
      status: 'pending',
      groupId,
      isMulti: true,
    };

    setMessages((prev) => [...prev, consolidationUserMsg, consolidationAgentMsg]);
    window.electronAPI.sendPrompt({
      agent: consolidateAgent,
      prompt,
      id,
      cwd: cwd.trim() || undefined,
    });
    setConsolidateGroupId(null);
    setConsolidatePromptDraft('');
    setConsolidateFocus('');
  }, [messages, consolidateGroupId, consolidatePromptDraft, consolidateFocus, consolidateAgent, cwd]);

  const handleSaveSettings = async () => {
    try {
      await window.electronAPI.saveSettings(settingsDraft);
      setSettings(settingsDraft);
      setShowSettings(false);
    } catch (err) {
      console.error('Failed to save settings:', err);
      alert('Failed to save settings. Check console for details.');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const currentAgent = AGENTS.find((a) => a.key === selectedAgent)!;

  const modalOverlayStyle: React.CSSProperties = {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0,0,0,0.7)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
  };

  const modalBoxStyle: React.CSSProperties = {
    background: '#18181b',
    border: '1px solid #27272a',
    borderRadius: 12,
    padding: 24,
    width: 520,
    maxHeight: '80vh',
    overflow: 'auto',
    display: 'flex',
    flexDirection: 'column',
  };

  const groupedMessages = groupMessages(messages);

  const renderMessage = (msg: Message, isInGroup: boolean) => {
    const agentColor = getAgentColor(msg.agent);
    const agentName = getAgentName(msg.agent);

    return (
      <div
        style={{
          marginBottom: isInGroup ? 8 : 18,
          display: 'flex',
          flexDirection: 'column',
          alignItems: msg.role === 'user' && !msg.isContext ? 'flex-end' : 'flex-start',
        }}
      >
        <div style={{ maxWidth: '82%', minWidth: 60 }}>
          <div
            style={{
              fontSize: 11,
              color: msg.isVerify ? '#a1a1aa' : '#71717a',
              marginBottom: 4,
              textTransform: 'uppercase',
              letterSpacing: 0.6,
              fontWeight: 600,
            }}
          >
            {msg.isContext
              ? `Context from ${agentName || 'message'}`
              : msg.isVerify
                ? `Verified by ${agentName}`
                : msg.role === 'user'
                  ? 'You'
                  : agentName}
          </div>
          {msg.status === 'done' || msg.status === 'error' ? (
            <div
              className="markdown-body"
              style={{
                padding: '12px 16px',
                borderRadius: 14,
                background: msg.isContext
                  ? '#1e1b4b'
                  : msg.role === 'user'
                    ? (msg.isVerify ? '#3f3f46' : agentColor)
                    : (msg.isVerify ? '#27272a' : '#18181b'),
                color: msg.role === 'user' && !msg.isContext ? '#fff' : '#e5e5e5',
                fontSize: 14,
                lineHeight: 1.65,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                border: msg.isContext
                  ? '1px dashed #6366f1'
                  : msg.isVerify
                    ? '1px dashed #52525b'
                    : msg.role === 'agent'
                      ? '1px solid #27272a'
                      : 'none',
              }}
              dangerouslySetInnerHTML={{ __html: renderMarkdown(msg.content) || '(No output)' }}
            />
          ) : (
            <div
              style={{
                padding: '12px 16px',
                borderRadius: 14,
                background: msg.role === 'user'
                  ? (msg.isVerify ? '#3f3f46' : agentColor)
                  : (msg.isVerify ? '#27272a' : '#18181b'),
                color: msg.role === 'user' ? '#fff' : '#e5e5e5',
                fontSize: 14,
                lineHeight: 1.65,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                border: msg.isContext
                  ? '1px dashed #6366f1'
                  : msg.isVerify
                    ? '1px dashed #52525b'
                    : msg.role === 'agent'
                      ? '1px solid #27272a'
                      : 'none',
              }}
            >
              Working…
              <span style={{ opacity: 0.5, marginLeft: 2 }}>▋</span>
            </div>
          )}

          {msg.stderr && msg.role === 'agent' && (
            <details style={{ marginTop: 8 }}>
              <summary
                style={{
                  fontSize: 11,
                  color: '#52525b',
                  cursor: 'pointer',
                  fontWeight: 500,
                }}
              >
                Thinking / progress
              </summary>
              <pre
                style={{
                  fontSize: 11,
                  color: '#a1a1aa',
                  background: '#09090b',
                  padding: 10,
                  borderRadius: 8,
                  marginTop: 6,
                  overflow: 'auto',
                  maxHeight: 220,
                  lineHeight: 1.5,
                }}
              >
                {msg.stderr.split('\n').slice(-200).join('\n')}
              </pre>
            </details>
          )}

          {msg.error && (
            <div style={{ fontSize: 12, color: '#ef4444', marginTop: 6, fontWeight: 500 }}>
              {msg.error}
            </div>
          )}

          {(msg.role === 'agent' || msg.role === 'user') && msg.status === 'done' && !msg.isDivider && !msg.isContext && (
            <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
              {msg.role === 'agent' && (
                <>
                  <button
                    onClick={() => handleSaveMessage(msg)}
                    style={{
                      fontSize: 11,
                      padding: '4px 10px',
                      background: '#27272a',
                      border: '1px solid #3f3f46',
                      borderRadius: 6,
                      color: '#e5e5e5',
                      cursor: 'pointer',
                      fontWeight: 500,
                    }}
                  >
                    💾 Save
                  </button>
                  <button
                    onClick={() => handleOpenVerify(msg)}
                    style={{
                      fontSize: 11,
                      padding: '4px 10px',
                      background: '#27272a',
                      border: '1px solid #3f3f46',
                      borderRadius: 6,
                      color: '#e5e5e5',
                      cursor: 'pointer',
                      fontWeight: 500,
                    }}
                  >
                    ✓ Verify
                  </button>
                </>
              )}
              <button
                onClick={() => handleUseAsContext(msg)}
                style={{
                  fontSize: 11,
                  padding: '4px 10px',
                  background: '#27272a',
                  border: '1px solid #3f3f46',
                  borderRadius: 6,
                  color: '#e5e5e5',
                  cursor: 'pointer',
                  fontWeight: 500,
                }}
              >
                📌 Use as context
              </button>
            </div>
          )}

          {msg.role === 'agent' && msg.status === 'pending' && (
            <button
              onClick={() => cancelMessage(msg.id)}
              style={{
                marginTop: 8,
                fontSize: 11,
                padding: '4px 12px',
                background: '#27272a',
                border: '1px solid #3f3f46',
                borderRadius: 6,
                color: '#e5e5e5',
                cursor: 'pointer',
                fontWeight: 500,
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </div>
    );
  };

  const canConsolidate = (msgs: Message[]): boolean => {
    const hasConsolidation = msgs.some((m) => m.isMulti);
    if (hasConsolidation) return false;
    const agentMsgs = msgs.filter((m) => m.role === 'agent' && !m.isMulti);
    if (agentMsgs.length === 0) return false;
    return agentMsgs.every((m) => m.status === 'done' || m.status === 'error');
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        background: '#0f0f0f',
        color: '#e5e5e5',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: '14px 20px',
          borderBottom: '1px solid #27272a',
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          flexShrink: 0,
        }}
      >
        <h1 style={{ margin: 0, fontSize: 18, fontWeight: 700, letterSpacing: -0.3 }}>
          Magik Chat
        </h1>

        <div style={{ display: 'flex', gap: 6 }}>
          {MODES.map((m) => (
            <button
              key={m.key}
              onClick={() => setMode(m.key)}
              style={{
                padding: '6px 14px',
                borderRadius: 6,
                border: 'none',
                cursor: 'pointer',
                fontSize: 13,
                fontWeight: 600,
                background: mode === m.key ? '#3f3f46' : '#18181b',
                color: '#fff',
                opacity: mode === m.key ? 1 : 0.7,
                transition: 'all 0.15s',
              }}
            >
              {m.label}
            </button>
          ))}
        </div>

        {(mode === 'single' || mode === 'triple' || mode === 'sextuple') && (
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            {AGENTS.map((agent) => (
              <button
                key={agent.key}
                title={agent.name}
                onClick={() => setSelectedAgent(agent.key)}
                style={{
                  padding: '5px 10px',
                  borderRadius: 6,
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: 12,
                  fontWeight: 600,
                  background: selectedAgent === agent.key ? agent.color : '#18181b',
                  color: '#fff',
                  opacity: selectedAgent === agent.key ? 1 : 0.7,
                  transition: 'all 0.15s',
                  whiteSpace: 'nowrap',
                }}
              >
                {agent.name}
              </button>
            ))}
          </div>
        )}

        <button
          onClick={newThread}
          style={{
            padding: '6px 14px',
            borderRadius: 6,
            border: '1px solid #3f3f46',
            cursor: 'pointer',
            fontSize: 13,
            fontWeight: 600,
            background: '#18181b',
            color: '#a1a1aa',
            transition: 'all 0.15s',
          }}
        >
          + New Thread
        </button>
        <button
          onClick={() => { if (confirm('Clear chat and reset context?')) setMessages([]); }}
          style={{
            padding: '6px 14px',
            borderRadius: 6,
            border: '1px solid #3f3f46',
            cursor: 'pointer',
            fontSize: 13,
            fontWeight: 600,
            background: '#18181b',
            color: '#a1a1aa',
            transition: 'all 0.15s',
          }}
        >
          🗑 Clear
        </button>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            onClick={() => setShowSaved(true)}
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              border: '1px solid #3f3f46',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 600,
              background: '#18181b',
              color: '#a1a1aa',
            }}
          >
            Saved ({savedMessages.length})
          </button>
          <button
            onClick={() => {
              setSettingsDraft(settings);
              setShowSettings(true);
            }}
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              border: '1px solid #3f3f46',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 600,
              background: '#18181b',
              color: '#a1a1aa',
            }}
          >
            ⚙ Settings
          </button>
          <span style={{ fontSize: 12, color: '#71717a' }}>Working dir:</span>
          <input
            placeholder={window.electronAPI.platform === 'win32' ? 'C:\\Users\\...' : '/home/...'}
            value={cwd}
            onChange={(e) => setCwd(e.target.value)}
            style={{
              background: '#18181b',
              border: '1px solid #27272a',
              borderRadius: 6,
              padding: '6px 12px',
              color: '#e5e5e5',
              fontSize: 13,
              outline: 'none',
              width: 180,
            }}
          />
        </div>
      </div>

      {/* Messages */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '20px 20px 4px' }}>
        {messages.length === 0 && (
          <div style={{ textAlign: 'center', color: '#71717a', marginTop: 120 }}>
            <p style={{ fontSize: 15, marginBottom: 8 }}>
              Select an agent and start chatting with your local CLI LLMs.
            </p>
            <p style={{ fontSize: 13 }}>
              Make sure <code>kimi</code>, <code>claude</code>, <code>codex</code>, and{' '}
              <code>gemini</code> CLI tools are installed and available in your PATH.
            </p>
          </div>
        )}

        {groupedMessages.map((item) => {
          if (item.type === 'divider') {
            return (
              <div
                key={item.msg.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  margin: '28px 0',
                  gap: 12,
                }}
              >
                <div style={{ flex: 1, height: 1, background: '#27272a' }} />
                <span
                  style={{
                    fontSize: 11,
                    color: '#71717a',
                    textTransform: 'uppercase',
                    letterSpacing: 1,
                    fontWeight: 600,
                  }}
                >
                  New Thread
                </span>
                <div style={{ flex: 1, height: 1, background: '#27272a' }} />
              </div>
            );
          }

          if (item.type === 'standalone') {
            return (
              <Fragment key={item.msg.id}>
                {renderMessage(item.msg, false)}
              </Fragment>
            );
          }

          const showConsolidate = canConsolidate(item.msgs);

          return (
            <div
              key={item.groupId}
              style={{
                border: '1px solid #3f3f46',
                borderRadius: 12,
                padding: 8,
                marginBottom: 18,
                background: '#141414',
              }}
            >
              {item.msgs.map((msg, idx) => (
                <div key={msg.id} style={{ marginBottom: idx < item.msgs.length - 1 ? 8 : 0 }}>
                  {renderMessage(msg, true)}
                </div>
              ))}

              {showConsolidate && (
                <div style={{ marginTop: 8, paddingLeft: 4 }}>
                  <button
                    onClick={() => openConsolidateModal(item.groupId)}
                    style={{
                      fontSize: 11,
                      padding: '4px 12px',
                      background: '#27272a',
                      border: '1px solid #3f3f46',
                      borderRadius: 6,
                      color: '#e5e5e5',
                      cursor: 'pointer',
                      fontWeight: 500,
                    }}
                  >
                    Consolidate
                  </button>
                </div>
              )}
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div
        style={{
          padding: '14px 20px 18px',
          borderTop: '1px solid #27272a',
          display: 'flex',
          gap: 10,
          flexShrink: 0,
        }}
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            mode === 'multi'
              ? 'Message all models...'
              : mode === 'multi-double'
                ? 'Message all models ×2...'
                : mode === 'triple'
                  ? `Message ${currentAgent.name} ×3...`
                  : mode === 'sextuple'
                    ? `Message ${currentAgent.name} ×6...`
                    : `Message ${currentAgent.name}...`
          }
          rows={1}
          style={{
            flex: 1,
            background: '#18181b',
            border: '1px solid #27272a',
            borderRadius: 12,
            padding: '12px 16px',
            color: '#e5e5e5',
            fontSize: 14,
            resize: 'none',
            outline: 'none',
            fontFamily: 'inherit',
            minHeight: 24,
            maxHeight: 140,
            lineHeight: 1.5,
          }}
        />
        <button
          onClick={sendMessage}
          disabled={!input.trim()}
          style={{
            padding: '12px 22px',
            background: mode === 'multi' ? '#3f3f46' : currentAgent.color,
            color: '#fff',
            border: 'none',
            borderRadius: 12,
            fontSize: 14,
            fontWeight: 700,
            cursor: input.trim() ? 'pointer' : 'not-allowed',
            opacity: input.trim() ? 1 : 0.5,
            alignSelf: 'flex-end',
          }}
        >
          Send
        </button>
      </div>

      {/* Saved Messages Modal */}
      {showSaved && (
        <div style={modalOverlayStyle} onClick={() => setShowSaved(false)}>
          <div style={modalBoxStyle} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ margin: '0 0 16px', fontSize: 18 }}>Saved Messages</h2>
            {savedMessages.length === 0 ? (
              <p style={{ color: '#71717a', fontSize: 14 }}>No saved messages yet.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {savedMessages.map((saved) => (
                  <div
                    key={saved.id}
                    style={{
                      background: '#0f0f0f',
                      border: '1px solid #27272a',
                      borderRadius: 8,
                      padding: 12,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 6,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: getAgentColor(saved.agent),
                        }}
                      >
                        {getAgentName(saved.agent)}
                      </span>
                      <span style={{ fontSize: 11, color: '#71717a' }}>
                        {new Date(saved.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <pre
                      style={{
                        fontSize: 13,
                        color: '#e5e5e5',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        margin: 0,
                        lineHeight: 1.5,
                      }}
                    >
                      {saved.content}
                    </pre>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                      <button
                        onClick={() => handleDeleteSaved(saved.id)}
                        style={{
                          fontSize: 11,
                          padding: '4px 10px',
                          background: '#27272a',
                          border: '1px solid #3f3f46',
                          borderRadius: 6,
                          color: '#ef4444',
                          cursor: 'pointer',
                          fontWeight: 500,
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
              <button
                onClick={() => setShowSaved(false)}
                style={{
                  padding: '8px 16px',
                  background: '#27272a',
                  border: '1px solid #3f3f46',
                  borderRadius: 6,
                  color: '#e5e5e5',
                  cursor: 'pointer',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Verify Modal */}
      {verifyTarget && (
        <div style={modalOverlayStyle} onClick={() => setVerifyTarget(null)}>
          <div style={modalBoxStyle} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ margin: '0 0 12px', fontSize: 18 }}>Verify Message</h2>
            <div
              style={{
                background: '#0f0f0f',
                border: '1px solid #27272a',
                borderRadius: 8,
                padding: 10,
                fontSize: 12,
                color: '#a1a1aa',
                maxHeight: 100,
                overflow: 'auto',
                marginBottom: 12,
              }}
            >
              {verifyTarget.content.slice(0, 500)}
              {verifyTarget.content.length > 500 ? '…' : ''}
            </div>
            <label style={{ fontSize: 12, color: '#a1a1aa', display: 'block', marginBottom: 6 }}>
              Verify with:
            </label>
            <select
              value={verifyAgent}
              onChange={(e) => setVerifyAgent(e.target.value)}
              style={{
                background: '#0f0f0f',
                border: '1px solid #27272a',
                borderRadius: 6,
                padding: '6px 10px',
                color: '#e5e5e5',
                fontSize: 13,
                marginBottom: 12,
                width: '100%',
              }}
            >
              {AGENTS.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.name}
                </option>
              ))}
            </select>
            <label style={{ fontSize: 12, color: '#a1a1aa', display: 'block', marginBottom: 6 }}>
              Additional focus (optional):
            </label>
            <textarea
              value={verifyDetails}
              onChange={(e) => setVerifyDetails(e.target.value)}
              placeholder="e.g. focus on correctness of the code examples"
              rows={2}
              style={{
                width: '100%',
                background: '#0f0f0f',
                border: '1px solid #27272a',
                borderRadius: 8,
                padding: 10,
                color: '#e5e5e5',
                fontSize: 13,
                fontFamily: 'inherit',
                resize: 'vertical',
                marginBottom: 16,
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                onClick={() => setVerifyTarget(null)}
                style={{
                  padding: '8px 16px',
                  background: '#27272a',
                  border: '1px solid #3f3f46',
                  borderRadius: 6,
                  color: '#e5e5e5',
                  cursor: 'pointer',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleVerify}
                style={{
                  padding: '8px 16px',
                  background: '#2563eb',
                  border: 'none',
                  borderRadius: 6,
                  color: '#fff',
                  cursor: 'pointer',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                Verify
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Consolidate Modal */}
      {consolidateGroupId && (
        <div style={modalOverlayStyle} onClick={() => setConsolidateGroupId(null)}>
          <div style={{ ...modalBoxStyle, width: 600 }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ margin: '0 0 12px', fontSize: 18 }}>Consolidate Answers</h2>
            {(() => {
              const groupMsgs = messages.filter((m) => m.groupId === consolidateGroupId);
              const userMsg = groupMsgs.find((m) => m.role === 'user' && !m.isMulti);
              const agentMsgs = groupMsgs.filter(
                (m) => m.role === 'agent' && !m.isMulti && (m.status === 'done' || m.status === 'error')
              );
              const question = userMsg?.content || '';
              return (
                <>
                  <div
                    style={{
                      background: '#0f0f0f',
                      border: '1px solid #27272a',
                      borderRadius: 8,
                      padding: 10,
                      fontSize: 12,
                      color: '#a1a1aa',
                      maxHeight: 80,
                      overflow: 'auto',
                      marginBottom: 12,
                    }}
                  >
                    <strong style={{ color: '#e5e5e5' }}>Question:</strong>
                    <br />
                    {question.slice(0, 400)}
                    {question.length > 400 ? '…' : ''}
                  </div>
                  <div style={{ marginBottom: 12 }}>
                    <span style={{ fontSize: 12, color: '#71717a' }}>
                      {agentMsgs.length} answer{agentMsgs.length !== 1 ? 's' : ''} from: {agentMsgs.map((m) => getAgentName(m.agent)).join(', ')}
                    </span>
                  </div>
                </>
              );
            })()}
            <label style={{ fontSize: 12, color: '#a1a1aa', display: 'block', marginBottom: 6 }}>
              Consolidate with:
            </label>
            <select
              value={consolidateAgent}
              onChange={(e) => setConsolidateAgent(e.target.value)}
              style={{
                background: '#0f0f0f',
                border: '1px solid #27272a',
                borderRadius: 6,
                padding: '6px 10px',
                color: '#e5e5e5',
                fontSize: 13,
                marginBottom: 12,
                width: '100%',
              }}
            >
              {AGENTS.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.name}
                </option>
              ))}
            </select>
            <label style={{ fontSize: 12, color: '#a1a1aa', display: 'block', marginBottom: 6 }}>
              Consolidation prompt
            </label>
            <textarea
              value={consolidatePromptDraft}
              onChange={(e) => setConsolidatePromptDraft(e.target.value)}
              rows={4}
              style={{
                width: '100%',
                background: '#0f0f0f',
                border: '1px solid #27272a',
                borderRadius: 8,
                padding: 10,
                color: '#e5e5e5',
                fontSize: 13,
                fontFamily: 'inherit',
                resize: 'vertical',
                marginBottom: 12,
              }}
            />
            <label style={{ fontSize: 12, color: '#a1a1aa', display: 'block', marginBottom: 6 }}>
              Additional focus (optional):
            </label>
            <textarea
              value={consolidateFocus}
              onChange={(e) => setConsolidateFocus(e.target.value)}
              placeholder="e.g. focus on the security implications"
              rows={2}
              style={{
                width: '100%',
                background: '#0f0f0f',
                border: '1px solid #27272a',
                borderRadius: 8,
                padding: 10,
                color: '#e5e5e5',
                fontSize: 13,
                fontFamily: 'inherit',
                resize: 'vertical',
                marginBottom: 16,
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                onClick={() => setConsolidateGroupId(null)}
                style={{
                  padding: '8px 16px',
                  background: '#27272a',
                  border: '1px solid #3f3f46',
                  borderRadius: 6,
                  color: '#e5e5e5',
                  cursor: 'pointer',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleConsolidate}
                style={{
                  padding: '8px 16px',
                  background: '#2563eb',
                  border: 'none',
                  borderRadius: 6,
                  color: '#fff',
                  cursor: 'pointer',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                Consolidate
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Settings Modal */}
      {showSettings && (
        <div style={modalOverlayStyle} onClick={() => setShowSettings(false)}>
          <div style={modalBoxStyle} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ margin: '0 0 16px', fontSize: 18 }}>Settings</h2>
            <label style={{ fontSize: 12, color: '#a1a1aa', display: 'block', marginBottom: 6 }}>
              Verify Prompt
            </label>
            <textarea
              value={settingsDraft.verifyPrompt}
              onChange={(e) => setSettingsDraft({ ...settingsDraft, verifyPrompt: e.target.value })}
              rows={4}
              style={{
                width: '100%',
                background: '#0f0f0f',
                border: '1px solid #27272a',
                borderRadius: 8,
                padding: 10,
                color: '#e5e5e5',
                fontSize: 13,
                fontFamily: 'inherit',
                resize: 'vertical',
                marginBottom: 16,
              }}
            />
            <label style={{ fontSize: 12, color: '#a1a1aa', display: 'block', marginBottom: 6 }}>
              Consolidation Prompt
            </label>
            <textarea
              value={settingsDraft.consolidationPrompt}
              onChange={(e) => setSettingsDraft({ ...settingsDraft, consolidationPrompt: e.target.value })}
              rows={4}
              style={{
                width: '100%',
                background: '#0f0f0f',
                border: '1px solid #27272a',
                borderRadius: 8,
                padding: 10,
                color: '#e5e5e5',
                fontSize: 13,
                fontFamily: 'inherit',
                resize: 'vertical',
                marginBottom: 16,
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                onClick={() => setShowSettings(false)}
                style={{
                  padding: '8px 16px',
                  background: '#27272a',
                  border: '1px solid #3f3f46',
                  borderRadius: 6,
                  color: '#e5e5e5',
                  cursor: 'pointer',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleSaveSettings}
                style={{
                  padding: '8px 16px',
                  background: '#2563eb',
                  border: 'none',
                  borderRadius: 6,
                  color: '#fff',
                  cursor: 'pointer',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
