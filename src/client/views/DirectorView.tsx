import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Send,
  Plus,
  Play,
  CheckCircle2,
  Sparkles,
  AlertCircle,
  Search,
  Trash2,
  User,
  Layers,
  ShieldAlert,
  MessageSquare,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { PageSummary } from './DashboardAndPages.tsx';

const PROMPT_STARTERS = [
  'Analyze all my Pages and identify my weakest-performing Page.',
  'Show unanswered comments and customers showing buying intent.',
  'Find repetitive or high-similarity content across my workspace.',
  'What content opportunities and focus areas should my Pages prioritize next week?',
];

const FOLLOW_UPS = [
  'Dig deeper into that.',
  'Create content from this insight.',
  'Which Page should I focus on first?',
];

// Minimal markdown-lite renderer: **bold** and line breaks (no external deps).
function renderDirectorText(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? (
      <strong key={i} className="font-semibold text-[var(--text-primary)]">{part.slice(2, -2)}</strong>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

export const DirectorView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
}> = ({ api, pages, selectedPageId }) => {
  const [threads, setThreads] = useState<Array<Record<string, any>>>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Array<Record<string, any>>>([]);
  const [scopePageId, setScopePageId] = useState<string>(selectedPageId !== 'all' ? selectedPageId : '');
  const [threadSearch, setThreadSearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pendingSensitiveAction, setPendingSensitiveAction] = useState<{
    messageId: string;
    action: any;
    idx: number;
  } | null>(null);
  const [input, setInput] = useState('');
  const [asking, setAsking] = useState(false);
  const askCancelled = React.useRef(false);
  const [executingKey, setExecutingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setScopePageId(selectedPageId !== 'all' ? selectedPageId : '');
  }, [selectedPageId]);

  const loadThreads = async () => {
    const res = await api.get<{ threads: Array<Record<string, any>> }>('/api/director/threads');
    setThreads(res.threads);
    if (!activeThreadId && res.threads.length > 0) {
      setActiveThreadId(res.threads[0].id);
    }
  };

  const loadThreadMessages = async (threadId: string) => {
    const res = await api.get<{ messages: Array<Record<string, any>> }>(`/api/director/threads/${threadId}`);
    setMessages(res.messages);
  };

  useEffect(() => {
    void loadThreads();
  }, []);

  useEffect(() => {
    if (activeThreadId) void loadThreadMessages(activeThreadId);
    else setMessages([]);
  }, [activeThreadId]);

  const handleAsk = async (promptText?: string) => {
    const msg = (promptText ?? input).trim();
    if (!msg || asking) return;
    setAsking(true);
    askCancelled.current = false;
    setFeedback(null);
    if (!promptText) setInput('');
    try {
      const res = await api.post<any>('/api/director/ask', {
        threadId: activeThreadId,
        scopePageId: scopePageId || null,
        message: msg,
      });
      if (askCancelled.current) return;
      setActiveThreadId(res.threadId);
      await loadThreads();
      await loadThreadMessages(res.threadId);
    } catch (err: any) {
      if (!askCancelled.current) setFeedback(err.message);
    } finally {
      setAsking(false);
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    await api.del(`/api/director/threads/${threadId}`);
    setConfirmDeleteId(null);
    if (activeThreadId === threadId) {
      setActiveThreadId(null);
      setMessages([]);
    }
    await loadThreads();
  };

  const handleExecuteAction = async (
    messageId: string,
    action: any,
    idx: number,
    confirmed = false
  ) => {
    const key = `${messageId}_${idx}`;
    setExecutingKey(key);
    setFeedback(null);
    try {
      const res = await api.post<any>('/api/director/execute', {
        messageId,
        actionType: action.actionType,
        pageId: action.pageId,
        briefOrGoal: action.params?.briefOrGoal,
        ...(confirmed ? { confirmed: true } : {}),
      });
      if (res.requiresConfirmation && !confirmed) {
        setPendingSensitiveAction({ messageId, action, idx });
        return;
      }
      setPendingSensitiveAction(null);
      setFeedback(res.outcomeSummary);
      if (activeThreadId) await loadThreadMessages(activeThreadId);
    } catch (err: any) {
      setFeedback(err.message);
    } finally {
      setExecutingKey(null);
    }
  };

  const scopedPages = useMemo(
    () => (scopePageId ? pages.filter((p) => p.id === scopePageId) : pages),
    [pages, scopePageId]
  );
  const totalFollowers = scopedPages.reduce((sum, p) => sum + Number(p.followers_count || 0), 0);
  const avgHealth =
    scopedPages.length > 0
      ? Math.round(scopedPages.reduce((sum, p) => sum + Number(p.health_score || 0), 0) / scopedPages.length)
      : 0;
  const activeScopePage = scopePageId ? pages.find((p) => p.id === scopePageId) : null;

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((t) => String(t.title || '').toLowerCase().includes(q));
  }, [threads, threadSearch]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">AI Marketing Director 2.0</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Conversational marketing operations assistant grounded in live workspace analytics, leads, comments, and content history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Director Page Scope"
            value={scopePageId}
            onChange={(e) => setScopePageId(e.target.value)}
            className="app-input px-3 py-2 rounded-lg text-xs"
          >
            <option value="">All Pages Scope</option>
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.page_name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              setActiveThreadId(null);
              setMessages([]);
              setPendingSensitiveAction(null);
            }}
            className="btn-accent-subtle inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Session</span>
          </button>
        </div>
      </div>

      {/* Live Context Grounding Strip */}
      <div className="surface-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[var(--bg-selected)] border border-[var(--border-selected)] flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-[var(--accent-cyan)]" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] text-[var(--text-muted)] uppercase tracking-wider font-medium">
              Operational Scope
            </div>
            <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
              {activeScopePage ? activeScopePage.page_name : `All Pages (${scopedPages.length})`}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-start gap-6 border-t sm:border-t-0 sm:border-l border-[var(--border-subtle)] pt-3 sm:pt-0 sm:pl-4">
          <div>
            <div className="text-[11px] text-[var(--text-muted)]">Scoped Audience</div>
            <div className="text-sm font-semibold font-mono tabular-nums text-[var(--text-primary)]">
              {totalFollowers.toLocaleString()} followers
            </div>
          </div>
          <div className="flex-1 max-w-[160px]">
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-[var(--text-muted)]">Page Health</span>
              <span className="font-mono tabular-nums text-[var(--accent-teal-hover)] font-medium">{avgHealth}%</span>
            </div>
            <div className="h-1.5 w-full rounded-sm bg-[var(--bg-inset)] overflow-hidden">
              <div
                className="h-full rounded-sm transition-all duration-300"
                style={{
                  width: `${Math.max(4, Math.min(100, avgHealth))}%`,
                  backgroundColor:
                    avgHealth >= 80
                      ? 'var(--accent-teal)'
                      : avgHealth >= 50
                        ? 'var(--status-warning)'
                        : 'var(--status-error)',
                }}
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-4 border-t sm:border-t-0 sm:border-l border-[var(--border-subtle)] pt-3 sm:pt-0 sm:pl-4 text-xs">
          <div className="flex items-center gap-2 text-[var(--text-secondary)]">
            <MessageSquare className="w-4 h-4 text-[var(--accent-cyan)] shrink-0" />
            <span className="tabular-nums font-mono">{threads.length} saved session(s)</span>
          </div>
          <span className="text-[11px] text-[var(--text-muted)] tabular-nums font-mono">
            {messages.length} turn(s)
          </span>
        </div>
      </div>

      {feedback && (
        <div className="px-4 py-3 rounded-xl banner-info text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[var(--accent-cyan)] shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {pendingSensitiveAction && (
        <div className="px-4 py-3.5 rounded-xl banner-warning text-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">
                Confirm sensitive operation: {pendingSensitiveAction.action.actionType}
              </div>
              <div className="opacity-90 mt-0.5">
                {pendingSensitiveAction.action.label || 'This action modifies live workspace state or queued items.'}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                void handleExecuteAction(
                  pendingSensitiveAction.messageId,
                  pendingSensitiveAction.action,
                  pendingSensitiveAction.idx,
                  true
                )
              }
              className="btn-primary px-3 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
            >
              Confirm Execute
            </button>
            <button
              type="button"
              onClick={() => {
                setPendingSensitiveAction(null);
                setFeedback('Action cancelled — no changes made.');
              }}
              className="btn-secondary px-3 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-3 surface-card rounded-2xl p-4 flex flex-col gap-3 max-h-[680px]">
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-xs font-semibold text-[var(--text-secondary)]">Director Sessions</span>
            <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">{threads.length}</span>
          </div>

          {threads.length > 0 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-2.5" />
              <input
                value={threadSearch}
                onChange={(e) => setThreadSearch(e.target.value)}
                placeholder="Filter sessions..."
                className="app-input w-full pl-8 pr-2.5 py-1.5 rounded-lg text-xs"
              />
            </div>
          )}

          <div className="flex-1 overflow-y-auto space-y-1.5 pr-0.5">
            {filteredThreads.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] px-2 py-4">
                {threads.length === 0
                  ? 'Ask your first operational question to begin a session.'
                  : 'No sessions match this filter.'}
              </p>
            ) : (
              filteredThreads.map((t) => {
                const isSelected = activeThreadId === t.id;
                const isConfirmingDelete = confirmDeleteId === t.id;
                return (
                  <div
                    key={t.id}
                    className={`rounded-xl p-2.5 transition-colors border ${
                      isSelected
                        ? 'bg-[var(--bg-selected)] border-[var(--border-selected)] shadow-[var(--glow-active)]'
                        : 'border-transparent hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          setActiveThreadId(t.id);
                        }}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div className="text-xs font-medium text-[var(--text-primary)] line-clamp-1">{t.title}</div>
                        <div className="text-[11px] text-[var(--text-muted)] mt-0.5 tabular-nums font-mono">
                          {t.message_count} msg · {String(t.updated_at).slice(0, 10)}
                        </div>
                      </button>
                      {!isConfirmingDelete && (
                        <button
                          type="button"
                          aria-label="Delete session"
                          onClick={() => setConfirmDeleteId(t.id)}
                          className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--status-error-text)] cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    {isConfirmingDelete && (
                      <div className="mt-2 pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-[var(--status-error-text)]">Delete session?</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDeleteThread(t.id)}
                            className="btn-danger px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="btn-secondary px-2 py-0.5 rounded text-[11px] cursor-pointer"
                          >
                            Keep
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="lg:col-span-9 surface-card rounded-2xl flex flex-col min-h-[600px] max-h-[680px]">
          <div className="flex-1 overflow-y-auto p-6 space-y-5">
            {messages.length === 0 ? (
              <div className="py-8 space-y-6">
                <div className="flex items-center gap-3.5 text-[var(--text-primary)]">
                  <div className="w-11 h-11 rounded-xl bg-[var(--bg-selected)] border border-[var(--border-selected)] flex items-center justify-center ai-active-glow shrink-0">
                    <Bot className="w-5 h-5 text-[var(--accent-cyan)]" />
                  </div>
                  <div>
                    <div className="text-base font-semibold">Operational Command Briefing Ready</div>
                    <div className="text-xs text-[var(--text-muted)] mt-0.5">
                      Ask about Page performance, content overlap, unanswered leads, or trigger permission-checked workflows.
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {PROMPT_STARTERS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void handleAsk(q)}
                      className="surface-inset text-left p-4 rounded-xl hover:border-[var(--border-selected)] hover:bg-[var(--bg-elevated)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer group"
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                        <span className="text-[10px] font-mono text-[var(--text-muted)] group-hover:text-[var(--accent-cyan)]">
                          Run Directive
                        </span>
                      </div>
                      <div className="leading-relaxed">{q}</div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-2xl p-5 space-y-3 border ${
                    m.role === 'user'
                      ? 'bg-[var(--bg-selected)] border-[var(--border-selected)] ml-4 sm:ml-10'
                      : 'surface-inset mr-2 sm:mr-6'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono uppercase text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] font-semibold">
                      {m.role === 'user' ? (
                        <User className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                      ) : (
                        <Bot className="w-3.5 h-3.5 text-[var(--accent-teal-hover)]" />
                      )}
                      <span>{m.role === 'user' ? 'Operator Directive' : 'AI Marketing Director'}</span>
                    </span>
                    <span className="tabular-nums">{String(m.created_at).slice(11, 16)}</span>
                  </div>

                  <div className="text-sm text-[var(--text-primary)] whitespace-pre-line leading-relaxed">
                    {renderDirectorText(String(m.message_text))}
                  </div>

                  {m.role === 'assistant' && Array.isArray(m.evidence) && m.evidence.length > 0 && (
                    <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-1.5">
                      <div className="text-[11px] font-semibold text-[var(--accent-cyan)] flex items-center gap-1.5">
                        <span>Observed Supporting Evidence</span>
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">({m.evidence.length})</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {m.evidence.map((ev: string, i: number) => (
                          <div
                            key={i}
                            className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-lg px-3 py-2 text-xs text-[var(--text-secondary)] leading-snug"
                          >
                            {ev}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {m.role === 'assistant' && m.uncertainty_note && (
                    <div className="flex items-start gap-2 text-xs text-[var(--status-warning-text)]">
                      <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>Confidence &amp; Scope Note: {m.uncertainty_note}</span>
                    </div>
                  )}

                  {m.role === 'assistant' && Array.isArray(m.recommendedActions) && m.recommendedActions.length > 0 && (
                    <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-2">
                      <div className="text-[11px] font-medium text-[var(--text-muted)]">
                        Recommended Permission-Checked Actions
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {m.recommendedActions.map((act: any, idx: number) => {
                          const key = `${m.id}_${idx}`;
                          return (
                            <button
                              key={key}
                              type="button"
                              disabled={executingKey === key}
                              onClick={() => void handleExecuteAction(m.id, act, idx)}
                              className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
                            >
                              <Play className="w-3 h-3" />
                              <span>{executingKey === key ? 'Executing...' : act.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {m.role === 'assistant' && m.id === messages[messages.length - 1]?.id && !asking && (
                    <div className="flex flex-wrap gap-2 pt-1.5">
                      {FOLLOW_UPS.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => void handleAsk(q)}
                          className="btn-secondary text-[11px] px-2.5 py-1 rounded-lg whitespace-nowrap cursor-pointer"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  )}

                  {m.role === 'assistant' && Array.isArray(m.executedActions) && m.executedActions.length > 0 && (
                    <div className="text-xs text-[var(--status-success-text)] space-y-1 pt-1">
                      {m.executedActions.map((ex: any, i: number) => (
                        <div key={i} className="flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{ex.outcomeSummary}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAsk();
            }}
            className="p-4 border-t border-[var(--border-default)] flex gap-3 items-center"
          >
            <span className="text-[11px] font-mono text-[var(--text-muted)] shrink-0 hidden sm:inline">
              Scope: {scopePageId ? (pages.find((p) => p.id === scopePageId)?.page_name || 'Page') : 'All Pages'}
            </span>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask e.g. 'Compare my Pages this week' or 'Create a campaign for our best offer'..."
              className="app-input flex-1 px-4 py-2.5 rounded-xl text-sm"
            />
            {asking ? (
              <button
                type="button"
                onClick={() => {
                  askCancelled.current = true;
                  setAsking(false);
                  setFeedback('Request cancelled.');
                }}
                className="btn-secondary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Ask Director</span>
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};
