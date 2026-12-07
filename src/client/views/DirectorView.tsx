import React, { useEffect, useState } from 'react';
import { Bot, Send, Plus, Play, CheckCircle2, Sparkles, AlertCircle } from 'lucide-react';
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
    if (!window.confirm('Delete this Director session and its messages?')) return;
    await api.del(`/api/director/threads/${threadId}`);
    if (activeThreadId === threadId) {
      setActiveThreadId(null);
      setMessages([]);
    }
    await loadThreads();
  };

  const handleExecuteAction = async (messageId: string, action: any, idx: number) => {
    const key = `${messageId}_${idx}`;
    setExecutingKey(key);
    setFeedback(null);
    try {
      let res = await api.post<any>('/api/director/execute', {
        messageId,
        actionType: action.actionType,
        pageId: action.pageId,
        briefOrGoal: action.params?.briefOrGoal,
      });
      if (res.requiresConfirmation) {
        const ok = window.confirm(
          `The Director wants to run "${action.actionType}"${action.label ? ` — ${action.label}` : ''}.\n\nThis is a sensitive operation. Proceed?`
        );
        if (!ok) {
          setFeedback('Action cancelled — no changes made.');
          return;
        }
        res = await api.post<any>('/api/director/execute', {
          messageId,
          actionType: action.actionType,
          pageId: action.pageId,
          briefOrGoal: action.params?.briefOrGoal,
          confirmed: true,
        });
      }
      setFeedback(res.outcomeSummary);
      if (activeThreadId) await loadThreadMessages(activeThreadId);
    } catch (err: any) {
      setFeedback(err.message);
    } finally {
      setExecutingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">AI Marketing Director 2.0</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Conversational marketing operations assistant grounded in live workspace analytics, leads, comments, and content history.
          </p>
        </div>

        <div className="flex items-center gap-3">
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
            }}
            className="btn-accent-subtle inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Session</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className="px-4 py-3 rounded-xl banner-info text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[var(--accent-cyan)] shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-3 surface-card rounded-2xl p-4 space-y-2 max-h-[640px] overflow-y-auto">
          <div className="text-xs font-semibold text-[var(--text-secondary)] px-2 pb-2 border-b border-[var(--border-default)]">
            Director Sessions
          </div>
          {threads.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] px-2 py-4">Ask your first operational question to begin a session.</p>
          ) : (
            threads.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveThreadId(t.id)}
                className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition-colors cursor-pointer ${
                  activeThreadId === t.id
                    ? 'bg-[var(--bg-selected)] border border-[var(--border-selected)] text-[var(--text-primary)] shadow-[var(--glow-active)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] border border-transparent'
                }`}
              >
                <div className="flex items-center gap-1">
                  <div className="min-w-0">
                    <div className="font-medium line-clamp-1">{t.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                      {t.message_count} messages · {String(t.updated_at).slice(0, 10)}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Delete session"
                    onClick={(e) => { e.stopPropagation(); void handleDeleteThread(t.id); }}
                    className="ml-auto p-1 rounded text-[var(--text-muted)] hover:text-[var(--status-error-text)] cursor-pointer shrink-0"
                  >
                    ×
                  </button>
                </div>
              </button>
            ))
          )}
        </div>

        <div className="lg:col-span-9 surface-card rounded-2xl flex flex-col min-h-[600px] max-h-[680px]">
          <div className="flex-1 overflow-y-auto p-6 space-y-5">
            {messages.length === 0 ? (
              <div className="py-10 space-y-6">
                <div className="flex items-center gap-3 text-[var(--text-primary)]">
                  <div className="w-10 h-10 rounded-xl bg-[var(--bg-selected)] border border-[var(--border-selected)] flex items-center justify-center ai-active-glow shrink-0">
                    <Bot className="w-5 h-5 text-[var(--accent-cyan)]" />
                  </div>
                  <div>
                    <div className="text-base font-semibold">Operational Command Briefing Ready</div>
                    <div className="text-xs text-[var(--text-muted)]">
                      Ask about Page performance, content overlap, unanswered leads, or ask the Director to execute a campaign or draft plan.
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {PROMPT_STARTERS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void handleAsk(q)}
                      className="surface-inset text-left p-4 rounded-xl hover:border-[var(--border-selected)] hover:bg-[var(--bg-elevated)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[var(--accent-cyan)] mb-1.5" />
                      <div>{q}</div>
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
                      ? 'bg-[var(--bg-selected)] border-[var(--border-selected)] ml-4 sm:ml-8'
                      : 'surface-inset mr-2 sm:mr-4'
                  }`}
                >
                  <div className="text-[11px] font-mono uppercase text-[var(--text-muted)]">
                    {m.role === 'user' ? 'Operator Directive' : 'AI Marketing Director'} · {String(m.created_at).slice(11, 16)}
                  </div>

                  <div className="text-sm text-[var(--text-primary)] whitespace-pre-line leading-relaxed">
                    {renderDirectorText(String(m.message_text))}
                  </div>

                  {m.role === 'assistant' && Array.isArray(m.evidence) && m.evidence.length > 0 && (
                    <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1">
                      <div className="text-[11px] font-medium text-[var(--accent-cyan)]">Observed Supporting Evidence</div>
                      <ul className="list-disc list-inside text-xs text-[var(--text-secondary)] space-y-0.5">
                        {m.evidence.map((ev: string, i: number) => (
                          <li key={i}>{ev}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {m.role === 'assistant' && m.uncertainty_note && (
                    <div className="flex items-start gap-2 text-xs text-[var(--status-warning-text)]">
                      <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>Confidence &amp; Scope Note: {m.uncertainty_note}</span>
                    </div>
                  )}

                  {m.role === 'assistant' && Array.isArray(m.recommendedActions) && m.recommendedActions.length > 0 && (
                    <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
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
                              className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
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
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {FOLLOW_UPS.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => void handleAsk(q)}
                          className="text-[11px] px-2.5 py-1 rounded-full border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-selected)] transition-colors cursor-pointer"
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
            <span className="text-[10px] text-[var(--text-muted)] shrink-0 hidden sm:inline">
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
                onClick={() => { askCancelled.current = true; setAsking(false); setFeedback('Request cancelled.'); }}
                className="btn-secondary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs cursor-pointer"
              >
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs cursor-pointer"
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
