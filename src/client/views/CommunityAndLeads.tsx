import React, { useEffect, useState } from 'react';
import { useAutoRefresh } from '../useAutoRefresh.ts';
import {
  MessageSquare,
  Send,
  ShieldAlert,
  CheckCircle2,
  Download,
  Plus,
  Search,
  RefreshCw,
  HelpCircle,
  Sparkles,
  PhoneCall,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { PageSummary } from './DashboardAndPages.tsx';
import { KpiCard } from '../components/KpiCard.tsx';
import { KpiSeriesPoint } from '../utils/kpiMetrics.ts';
import { LEAD_CATEGORIES } from '../../shared/types.ts';

export const CommunityInboxView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
}> = ({ api, pages, selectedPageId }) => {
  const [subTab, setSubTab] = useState<'threads' | 'questions'>('threads');
  const [conversations, setConversations] = useState<Array<Record<string, any>>>([]);
  const [questions, setQuestions] = useState<Array<Record<string, any>>>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  // Safe test simulator for testing autonomous reply, memory, and safety escalation
  const [simPageId, setSimPageId] = useState(selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '');
  const [simAuthor, setSimAuthor] = useState('Jordan Lee');
  const [simThreadId, setSimThreadId] = useState('');
  const [simMessage, setSimMessage] = useState('');
  const [simRunning, setSimRunning] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (selectedPageId !== 'all') setSimPageId(selectedPageId);
    else if (!simPageId && pages[0]?.id) setSimPageId(pages[0].id);
  }, [selectedPageId, pages]);

  const load = async () => {
    const q = new URLSearchParams();
    if (selectedPageId !== 'all') q.set('pageId', selectedPageId);
    if (statusFilter !== 'ALL') q.set('status', statusFilter);
    const qPage = selectedPageId !== 'all' ? `?pageId=${selectedPageId}` : '';
    const [convRes, qRes] = await Promise.all([
      api.get<{ conversations: Array<Record<string, any>> }>(`/api/community/conversations?${q.toString()}`),
      api.get<{ questions: Array<Record<string, any>> }>(`/api/community/questions${qPage}`),
    ]);
    setConversations(convRes.conversations);
    setQuestions(qRes.questions);
  };

  useEffect(() => {
    void load();
  }, [selectedPageId, statusFilter]);

  useAutoRefresh(load, 60_000);

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simPageId || !simMessage.trim()) return;
    setSimRunning(true);
    setFeedback(null);
    try {
      const res = await api.post<any>('/api/community/simulate-comment', {
        pageId: simPageId,
        authorName: simAuthor,
        message: simMessage,
        threadId: simThreadId || undefined,
      });
      setSimThreadId(res.conversationId || simThreadId || '');
      setSimMessage('');
      setFeedback(`Comment processed: ${res.result?.status || 'Done'}`);
      await load();
    } catch (err: any) {
      setFeedback(err.message);
    } finally {
      setSimRunning(false);
    }
  };

  const handleSyncFallback = async () => {
    if (!simPageId) return;
    setSyncing(true);
    setFeedback(null);
    try {
      const res = await api.post<any>('/api/community/sync-fallback', { pageId: simPageId });
      setFeedback(
        `Graph API polling fallback completed (${res.mode || 'LIVE_META'}): ${res.importedCount ?? 0} new comment(s) synced.`
      );
      await load();
    } catch (err: any) {
      setFeedback(err.message);
    } finally {
      setSyncing(false);
    }
  };

  const handleExtractQuestions = async () => {
    if (!simPageId) return;
    setExtracting(true);
    setFeedback(null);
    try {
      const res = await api.post<any>('/api/community/questions/extract', { pageId: simPageId });
      setFeedback(`Extracted ${res.extracted ?? 0} recurring audience question(s)/objection(s).`);
      await load();
    } catch (err: any) {
      setFeedback(err.message);
    } finally {
      setExtracting(false);
    }
  };

  const handleDraftFromQuestion = async (questionId: string) => {
    setFeedback(null);
    try {
      const res = await api.post<any>(`/api/community/questions/${questionId}/draft-post`);
      setFeedback(`Drafted post "${res.content?.headline || 'New draft'}" into the Publishing Queue.`);
      await load();
    } catch (err: any) {
      setFeedback(err.message);
    }
  };

  const handleManualReply = async (commentId: string) => {
    const txt = replyDrafts[commentId];
    if (!txt?.trim()) return;
    setFeedback(null);
    try {
      await api.post(`/api/community/comments/${commentId}/reply`, { replyText: txt });
      setReplyDrafts({ ...replyDrafts, [commentId]: '' });
      await load();
    } catch (err: any) {
      setFeedback(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Community Inbox &amp; Audience Questions</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Autonomous comment replies grounded in verified Page Knowledge, Graph fallback sync, and recurring FAQ extraction.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleSyncFallback}
            disabled={syncing || !simPageId}
            className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[var(--accent-cyan)] ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing...' : 'Sync Graph Comments'}</span>
          </button>

          <div className="segmented-track flex gap-1 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setSubTab('threads')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                subTab === 'threads' ? 'segmented-item-active' : 'segmented-item-idle'
              }`}
            >
              Threads ({conversations.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('questions')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                subTab === 'questions' ? 'segmented-item-active' : 'segmented-item-idle'
              }`}
            >
              Audience Question Bank ({questions.length})
            </button>
          </div>
        </div>
      </div>

      {(() => {
        const openCount = conversations.filter((c) => c.status === 'OPEN').length;
        const escalatedCount = conversations.filter((c) => c.status === 'ESCALATED').length;
        const resolvedCount = conversations.filter((c) => c.status === 'RESOLVED').length;
        const draftedFaqCount = questions.filter((q) => Boolean(q.drafted_content_id)).length;
        const statusBars: KpiSeriesPoint[] = [
          { label: 'Open', value: openCount },
          { label: 'Escalated', value: escalatedCount },
          { label: 'Resolved', value: resolvedCount },
        ];
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-stretch">
            <KpiCard
              title="Comment Threads"
              value={conversations.length}
              visualization={conversations.length > 0 ? 'bar' : 'none'}
              series={statusBars}
              comparisonLabel={`${openCount} open · ${resolvedCount} resolved`}
              chartColor="cyan"
            />
            <KpiCard
              title="Resolution Rate"
              value={
                conversations.length > 0 ? Math.round((resolvedCount / conversations.length) * 100) : 0
              }
              unit="%"
              tone={resolvedCount > 0 ? 'success' : 'default'}
              visualization={conversations.length > 0 ? 'ring' : 'none'}
              progress={conversations.length > 0 ? { value: resolvedCount, max: conversations.length } : null}
              comparisonLabel={conversations.length > 0 ? `${resolvedCount}/${conversations.length} closed` : 'No threads yet'}
              chartColor="teal"
            />
            <KpiCard
              title="Safety Escalations"
              value={escalatedCount}
              tone={escalatedCount > 0 ? 'warning' : 'default'}
              visualization={conversations.length > 0 ? 'progress' : 'none'}
              progress={
                conversations.length > 0
                  ? { value: escalatedCount, max: conversations.length, label: 'Escalated' }
                  : null
              }
              comparisonLabel={escalatedCount > 0 ? 'Human review needed' : 'No safety flags'}
              chartColor={escalatedCount > 0 ? 'warning' : 'teal'}
            />
            <KpiCard
              title="Audience FAQs"
              value={questions.length}
              visualization={questions.length > 0 ? 'progress' : 'none'}
              progress={
                questions.length > 0 ? { value: draftedFaqCount, max: questions.length, label: 'Drafted' } : null
              }
              comparisonLabel={`${draftedFaqCount} turned into drafts`}
              chartColor="cyan"
            />
          </div>
        );
      })()}

      <form onSubmit={handleSimulate} className="surface-card rounded-2xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-3">
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Page</label>
          <select
            value={simPageId}
            onChange={(e) => setSimPageId(e.target.value)}
            className="app-input w-full px-3 py-2 rounded-lg text-xs"
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.page_name}
              </option>
            ))}
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Visitor Name</label>
          <input
            value={simAuthor}
            onChange={(e) => setSimAuthor(e.target.value)}
            className="app-input w-full px-3 py-2 rounded-lg text-xs"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Thread Key (memory)</label>
          <input
            value={simThreadId}
            onChange={(e) => setSimThreadId(e.target.value)}
            placeholder="e.g. post_42_user1"
            className="app-input w-full px-3 py-2 rounded-lg text-xs"
          />
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Incoming Comment (Test Webhook/Poll)</label>
          <input
            required
            value={simMessage}
            onChange={(e) => setSimMessage(e.target.value)}
            placeholder="How much does your enterprise plan cost?"
            className="app-input w-full px-3 py-2 rounded-lg text-xs"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={simRunning || !simPageId}
            className="btn-primary w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>{simRunning ? 'Processing...' : 'Ingest Comment'}</span>
          </button>
        </div>
      </form>

      {feedback && (
        <div className="px-4 py-2.5 rounded-xl banner-info text-xs">
          {feedback}
        </div>
      )}

      {subTab === 'questions' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[var(--text-muted)]">
              AI clusters recurring comments into FAQs, objections, and product inquiries to fuel targeted content.
            </div>
            <button
              type="button"
              onClick={handleExtractQuestions}
              disabled={extracting || !simPageId}
              className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>{extracting ? 'Clustering...' : 'Extract Recurring Questions'}</span>
            </button>
          </div>

          {questions.length === 0 ? (
            <div className="surface-card rounded-2xl p-10 text-center text-sm text-[var(--text-muted)]">
              No recurring audience questions extracted yet. Click Extract Recurring Questions above.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {questions.map((q) => (
                <div key={q.id} className="surface-card rounded-2xl p-5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2 text-[var(--text-muted)]">
                    <span className="font-mono text-[var(--accent-cyan)]">
                      {q.question_type} · {q.page_name}
                    </span>
                    <span className="tabular-nums font-mono text-[var(--text-secondary)]">
                      Seen {q.frequency_count}x · {q.status}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">{q.question_text}</div>
                  <div className="text-[var(--text-secondary)]">Suggested angle: {q.suggested_post_angle}</div>
                  <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between">
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {q.drafted_content_id ? 'Draft created in Queue' : 'Unaddressed audience demand'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDraftFromQuestion(q.id)}
                      className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Draft Post</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="segmented-track flex flex-wrap gap-1.5 p-1 rounded-xl w-fit">
            {['ALL', 'OPEN', 'ESCALATED', 'RESOLVED'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  statusFilter === st ? 'segmented-item-active' : 'segmented-item-idle'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {conversations.length === 0 ? (
            <div className="surface-card rounded-2xl p-10 text-center text-sm text-[var(--text-muted)]">
              No comment threads recorded yet. Live Meta webhooks or test comments above will appear here.
            </div>
          ) : (
            <div className="space-y-4">
              {conversations.map((conv) => (
                <div key={conv.id} className="surface-card rounded-2xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-default)]">
                    <div>
                      <div className="text-sm font-semibold text-[var(--text-primary)]">{conv.participant_name}</div>
                      <div className="text-xs text-[var(--text-muted)] mt-0.5">
                        {conv.page_name} · Topic: {conv.topic_tag || 'General'} · Status:{' '}
                        <span
                          className={
                            conv.status === 'ESCALATED'
                              ? 'text-[var(--status-warning-text)] font-medium'
                              : 'text-[var(--status-success-text)]'
                          }
                        >
                          {conv.status}
                        </span>
                      </div>
                    </div>
                    {conv.status !== 'RESOLVED' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.post(`/api/community/conversations/${conv.id}/resolve`);
                          await load();
                        }}
                        className="btn-success inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Mark Resolved</span>
                      </button>
                    )}
                  </div>

                  {conv.context_summary && (
                    <div className="text-xs text-[var(--text-secondary)]">Memory summary: {conv.context_summary}</div>
                  )}

                  <div className="space-y-3">
                    {(conv.messages ?? []).map((m: any) => (
                      <div key={m.id} className="surface-inset p-4 rounded-xl space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                          <span>
                            <strong className="text-[var(--text-primary)]">{m.author_name}</strong>
                            {m.channel === 'DM' && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-mono uppercase bg-[var(--accent-cyan)]/15 text-[var(--accent-cyan)] border border-[var(--accent-cyan)]/30">
                                DM
                              </span>
                            )}{' '}
                            · {m.intent || 'comment'} ·{' '}
                            {m.sentiment} · {m.language}
                            {m.is_buying_intent ? ' · Buying Intent' : ''}
                          </span>
                          <span className="font-mono text-[var(--text-secondary)]">{m.reply_status}</span>
                        </div>
                        <p className="text-sm text-[var(--text-primary)]">{m.message}</p>

                        {m.requires_human_escalation === 1 && (
                          <div className="flex items-center gap-2 text-xs text-[var(--status-warning-text)]">
                            <ShieldAlert className="w-4 h-4 shrink-0" />
                            <span>Escalated to operator ({m.escalation_category || 'Safety policy'})</span>
                          </div>
                        )}

                        {m.reply_text ? (
                          <div className="mt-2 pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--status-info-text)]">
                            <span className="text-[var(--text-muted)]">Reply ({m.reply_mode}): </span>
                            {m.reply_text}
                          </div>
                        ) : (
                          <div className="flex gap-2 pt-2">
                            <input
                              value={replyDrafts[m.id] || ''}
                              onChange={(e) => setReplyDrafts({ ...replyDrafts, [m.id]: e.target.value })}
                              placeholder="Write operator reply..."
                              className="app-input flex-1 px-3 py-1.5 rounded-lg text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => handleManualReply(m.id)}
                              className="btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>Send Reply</span>
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export const LeadCenterView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
}> = ({ api, pages, selectedPageId }) => {
  const [leads, setLeads] = useState<Array<Record<string, any>>>([]);
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [newLead, setNewLead] = useState({
    pageId: selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '',
    leadName: '',
    message: '',
  });
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (selectedPageId !== 'all') setNewLead((n) => ({ ...n, pageId: selectedPageId }));
    else if (!newLead.pageId && pages[0]?.id) setNewLead((n) => ({ ...n, pageId: pages[0].id }));
  }, [selectedPageId, pages]);

  const load = async () => {
    const q = new URLSearchParams();
    if (selectedPageId !== 'all') q.set('pageId', selectedPageId);
    if (category) q.set('category', category);
    if (search) q.set('search', search);
    const res = await api.get<{ leads: Array<Record<string, any>> }>(`/api/leads?${q.toString()}`);
    setLeads(res.leads);
  };

  useEffect(() => {
    void load();
  }, [selectedPageId, category, search]);

  const handleCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLead.pageId || !newLead.leadName) return;
    await api.post('/api/leads', { ...newLead, sourceChannel: 'MANUAL' });
    setNewLead({ ...newLead, leadName: '', message: '' });
    await load();
  };

  const handleUpdateLead = async (id: string, patch: Record<string, string>) => {
    await api.patch(`/api/leads/${id}`, patch);
    await load();
  };

  const handleLogContactAttempt = async (id: string) => {
    setFeedback(null);
    const note = notesDraft[id] || 'Logged follow-up outreach';
    const res = await api.post<{ contactAttempts: number; status: string }>(`/api/leads/${id}/contact-attempt`, {
      note,
    });
    setFeedback(`Follow-up logged (attempt #${res.contactAttempts}, status ${res.status}).`);
    await load();
  };

  const handleExportCsv = async () => {
    const csv = await api.get<string>('/api/leads/export');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'meridian-leads.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Lead Intelligence &amp; Conversion CRM</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Lead scoring (0–100), direct vs. estimated post/campaign attribution, AI follow-ups, and outreach tracking.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          className="btn-secondary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
          <span>Export CSV</span>
        </button>
      </div>

      {(() => {
        const qualifiedCount = leads.filter(
          (l) => l.status === 'QUALIFIED' || l.status === 'CONVERTED' || l.priority === 'HIGH'
        ).length;
        const convertedCount = leads.filter((l) => l.status === 'CONVERTED').length;
        const avgScore =
          leads.length > 0
            ? Math.round(leads.reduce((sum, l) => sum + Number(l.lead_score ?? 50), 0) / leads.length)
            : 0;
        const byDateMap = new Map<string, number>();
        for (const l of leads) {
          const day = String(l.created_at || '').slice(0, 10);
          if (day) byDateMap.set(day, (byDateMap.get(day) ?? 0) + 1);
        }
        const dateSeries: KpiSeriesPoint[] = Array.from(byDateMap.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([label, value]) => ({ label, value }));
        const stageBars: KpiSeriesPoint[] = [
          { label: 'NEW', value: leads.filter((l) => l.status === 'NEW').length },
          { label: 'CONTACTED', value: leads.filter((l) => l.status === 'CONTACTED').length },
          { label: 'QUALIFIED', value: leads.filter((l) => l.status === 'QUALIFIED').length },
          { label: 'CONVERTED', value: convertedCount },
        ];
        const leadBars = dateSeries.length >= 2 ? dateSeries : stageBars;

        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-stretch">
            <KpiCard
              title="Captured Leads"
              value={leads.length}
              visualization={leads.length > 0 ? 'bar' : 'none'}
              series={leadBars}
              comparisonLabel={dateSeries.length >= 2 ? `${dateSeries.length}d capture` : 'By pipeline stage'}
              chartColor="cyan"
            />
            <KpiCard
              title="Qualified / High-Intent"
              value={qualifiedCount}
              visualization={leads.length > 0 ? 'ring' : 'none'}
              progress={leads.length > 0 ? { value: qualifiedCount, max: leads.length } : null}
              comparisonLabel={leads.length > 0 ? `${leads.length} filtered leads` : 'No leads yet'}
              chartColor="teal"
            />
            <KpiCard
              title="Converted Leads"
              value={convertedCount}
              tone={convertedCount > 0 ? 'success' : 'default'}
              visualization={leads.length > 0 ? 'progress' : 'none'}
              progress={leads.length > 0 ? { value: convertedCount, max: leads.length, label: 'Conv. rate' } : null}
              comparisonLabel={convertedCount > 0 ? 'Pipeline conversions' : 'Awaiting conversion'}
              chartColor="teal"
            />
            <KpiCard
              title="Avg Lead Score"
              value={avgScore}
              unit="/100"
              visualization={leads.length > 0 ? 'ring' : 'none'}
              progress={leads.length > 0 ? { value: avgScore, max: 100 } : null}
              comparisonLabel="AI buyer-intent score"
              chartColor="cyan"
            />
          </div>
        );
      })()}

      <form onSubmit={handleCreateLead} className="surface-card rounded-2xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-3">
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Page</label>
          <select
            value={newLead.pageId}
            onChange={(e) => setNewLead({ ...newLead, pageId: e.target.value })}
            className="app-input w-full px-3 py-2 rounded-lg text-xs"
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.page_name}
              </option>
            ))}
          </select>
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Lead Name / Handle</label>
          <input
            required
            value={newLead.leadName}
            onChange={(e) => setNewLead({ ...newLead, leadName: e.target.value })}
            placeholder="Samira Patel"
            className="app-input w-full px-3 py-2 rounded-lg text-xs"
          />
        </div>
        <div className="md:col-span-4">
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Customer Inquiry Text</label>
          <input
            required
            value={newLead.message}
            onChange={(e) => setNewLead({ ...newLead, message: e.target.value })}
            placeholder="Interested in pricing for 5 team seats"
            className="app-input w-full px-3 py-2 rounded-lg text-xs"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={!newLead.pageId}
            className="btn-primary w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Classify &amp; Add</span>
          </button>
        </div>
      </form>

      {feedback && (
        <div className="px-4 py-2.5 rounded-xl banner-info text-xs">
          {feedback}
        </div>
      )}

      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search lead name or interest..."
            className="app-input w-full pl-9 pr-3 py-2 rounded-lg text-xs"
          />
        </div>
        <select
          aria-label="Filter leads by category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="app-input px-3 py-2 rounded-lg text-xs"
        >
          <option value="">All 9 Lead Categories</option>
          {LEAD_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <div className="surface-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)] bg-[var(--bg-inset)]">
              <tr>
                <th className="py-3 px-5 font-medium">Lead &amp; AI Follow-up</th>
                <th className="py-3 px-4 font-medium">Page &amp; Attribution</th>
                <th className="py-3 px-4 font-medium">Score / Priority</th>
                <th className="py-3 px-4 font-medium">Pipeline Status</th>
                <th className="py-3 px-5 font-medium">Outreach &amp; Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {leads.map((l) => {
                const score = Number(l.lead_score ?? 50);
                const attempts = Number(l.contact_attempts ?? 0);
                return (
                  <tr key={l.id} className="hover:bg-[var(--bg-hover)]/40 align-top transition-colors">
                    <td className="py-3.5 px-5 max-w-xs space-y-1">
                      <div className="font-medium text-[var(--text-primary)]">{l.lead_name}</div>
                      <div className="text-[11px] text-[var(--text-secondary)]">{l.customer_interest}</div>
                      <div className="text-[11px] text-[var(--accent-cyan)]">{l.lead_category}</div>
                      {l.suggested_follow_up_message && (
                        <div className="text-[11px] text-[var(--accent-teal-hover)] pt-1 border-t border-[var(--border-subtle)]">
                          Suggested DM: {l.suggested_follow_up_message}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 space-y-1">
                      <div className="text-[var(--text-primary)]">{l.page_name}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {l.attribution_type || 'UNATTRIBUTED'}
                        {l.attributed_headline ? ` · Post: ${l.attributed_headline}` : ''}
                        {l.attributed_campaign_name ? ` · Campaign: ${l.attributed_campaign_name}` : ''}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 space-y-1">
                      <div className="font-mono font-semibold text-[var(--accent-cyan)] tabular-nums">{score}/100</div>
                      <div className="font-mono uppercase text-[11px] text-[var(--text-secondary)]">{l.priority}</div>
                      <div className="text-[11px] text-[var(--text-muted)] tabular-nums">{attempts} attempt(s)</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <select
                        aria-label={`Pipeline status for ${l.lead_name}`}
                        value={l.status}
                        onChange={(e) => handleUpdateLead(l.id, { status: e.target.value })}
                        className="app-input px-2 py-1 rounded text-xs"
                      >
                        <option value="NEW">NEW</option>
                        <option value="CONTACTED">CONTACTED</option>
                        <option value="QUALIFIED">QUALIFIED</option>
                        <option value="CONVERTED">CONVERTED</option>
                        <option value="ARCHIVED">ARCHIVED</option>
                      </select>
                    </td>
                    <td className="py-3.5 px-5 space-y-2">
                      <div className="flex gap-2">
                        <input
                          value={notesDraft[l.id] ?? l.follow_up_notes ?? ''}
                          onChange={(e) => setNotesDraft({ ...notesDraft, [l.id]: e.target.value })}
                          className="app-input px-2.5 py-1 rounded text-xs w-44"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateLead(l.id, {
                              followUpNotes: notesDraft[l.id] ?? l.follow_up_notes ?? '',
                            })
                          }
                          className="btn-secondary px-2.5 py-1 rounded text-[11px] text-[var(--accent-cyan)] cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleLogContactAttempt(l.id)}
                        className="btn-accent-subtle inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] cursor-pointer"
                      >
                        <PhoneCall className="w-3 h-3" />
                        <span>Log Follow-up Attempt</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
              {leads.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-[var(--text-muted)]">
                    No leads captured yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
