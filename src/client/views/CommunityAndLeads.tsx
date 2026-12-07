import React, { useEffect, useState } from 'react';
import {
  Download,
  PhoneCall,
  Plus,
  Search,
  HelpCircle,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { PageSummary } from './DashboardAndPages.tsx';
import { KpiCard } from '../components/KpiCard.tsx';
import { KpiSeriesPoint } from '../utils/kpiMetrics.ts';
import { HybridEngagementCenter } from '../components/HybridEngagementCenter.tsx';
import { LEAD_CATEGORIES } from '../../shared/types.ts';

export const CommunityInboxView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
}> = ({ api, pages, selectedPageId }) => {
  const [subTab, setSubTab] = useState<'threads' | 'questions'>('threads');
  const [conversations, setConversations] = useState<Array<Record<string, any>>>([]);
  const [questions, setQuestions] = useState<Array<Record<string, any>>>([]);
  const [extracting, setExtracting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const activeQuestionPageId = selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '';

  const loadQuestions = async () => {
    const qPage = selectedPageId !== 'all' ? `?pageId=${selectedPageId}` : '';
    const qRes = await api.get<{ questions: Array<Record<string, any>> }>(`/api/community/questions${qPage}`);
    setQuestions(qRes.questions || []);
  };

  useEffect(() => {
    void loadQuestions();
  }, [selectedPageId]);

  const handleExtractQuestions = async () => {
    if (!activeQuestionPageId) return;
    setExtracting(true);
    setFeedback(null);
    try {
      const res = await api.post<any>('/api/community/questions/extract', { pageId: activeQuestionPageId });
      setFeedback(`Extracted ${res.extracted ?? 0} recurring audience question(s)/objection(s).`);
      await loadQuestions();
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
      await loadQuestions();
    } catch (err: any) {
      setFeedback(err.message);
    }
  };

  const openCount = conversations.filter((c) => c.status === 'OPEN').length;
  const escalatedCount = conversations.filter((c) => c.needs_attention || c.status === 'ESCALATED').length;
  const resolvedCount = conversations.filter((c) => c.status === 'RESOLVED' || c.ownership_state === 'RESOLVED').length;
  const humanCount = conversations.filter((c) => c.ownership_state === 'HUMAN_MANAGED' || c.ai_paused).length;
  const draftedFaqCount = questions.filter((q) => Boolean(q.drafted_content_id)).length;
  const maxQuestionFreq = Math.max(1, ...questions.map((q) => Number(q.frequency_count || 1)));
  const statusBars: KpiSeriesPoint[] = [
    { label: 'Open', value: openCount },
    { label: 'Human', value: humanCount },
    { label: 'Attention', value: escalatedCount },
    { label: 'Resolved', value: resolvedCount },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">
            Hybrid Customer Engagement Center
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Unified manual Facebook comments &amp; Messenger inbox alongside conversation-level AI Autopilot and FAQ insights.
          </p>
        </div>

        <div className="segmented-track flex gap-1 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setSubTab('threads')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              subTab === 'threads' ? 'segmented-item-active' : 'segmented-item-idle'
            }`}
          >
            Engagement Inbox ({conversations.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('questions')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              subTab === 'questions' ? 'segmented-item-active' : 'segmented-item-idle'
            }`}
          >
            Audience Question Bank ({questions.length})
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-stretch">
        <KpiCard
          title="Active Conversations"
          value={conversations.length}
          visualization={conversations.length > 0 ? 'bar' : 'none'}
          series={statusBars}
          comparisonLabel={`${openCount} open · ${humanCount} human managed`}
          chartColor="cyan"
        />
        <KpiCard
          title="Resolution Rate"
          value={conversations.length > 0 ? Math.round((resolvedCount / conversations.length) * 100) : 0}
          unit="%"
          tone={resolvedCount > 0 ? 'success' : 'default'}
          visualization={conversations.length > 0 ? 'ring' : 'none'}
          progress={conversations.length > 0 ? { value: resolvedCount, max: conversations.length } : null}
          comparisonLabel={conversations.length > 0 ? `${resolvedCount}/${conversations.length} closed` : 'No threads yet'}
          chartColor="teal"
        />
        <KpiCard
          title="Needs Attention"
          value={escalatedCount}
          tone={escalatedCount > 0 ? 'warning' : 'default'}
          visualization={conversations.length > 0 ? 'progress' : 'none'}
          progress={
            conversations.length > 0
              ? { value: escalatedCount, max: conversations.length, label: 'Escalated / Failed' }
              : null
          }
          comparisonLabel={escalatedCount > 0 ? 'Operator review needed' : 'No escalations or send errors'}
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
              disabled={extracting || !activeQuestionPageId}
              className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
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
              {questions.map((q) => {
                const freq = Number(q.frequency_count || 1);
                const intensityPct = Math.max(8, Math.round((freq / maxQuestionFreq) * 100));
                return (
                  <div key={q.id} className="surface-card rounded-2xl p-5 space-y-3 text-xs">
                    <div className="flex items-center justify-between gap-2 text-[var(--text-muted)]">
                      <span className="font-mono text-[var(--accent-cyan)]">
                        {q.question_type} · {q.page_name}
                      </span>
                      <span className="tabular-nums font-mono text-[var(--text-secondary)]">
                        Seen {freq}x · {q.status}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-[var(--text-primary)]">{q.question_text}</div>
                    <div className="h-1.5 w-full rounded-sm bg-[var(--bg-inset)] overflow-hidden">
                      <div
                        className="h-full rounded-sm bg-[var(--accent-cyan)]"
                        style={{ width: `${intensityPct}%` }}
                      />
                    </div>
                    <div className="text-[var(--text-secondary)]">Suggested angle: {q.suggested_post_angle}</div>
                    <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between">
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {q.drafted_content_id ? 'Draft created in Queue' : 'Unaddressed audience demand'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDraftFromQuestion(q.id)}
                        className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium whitespace-nowrap cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Draft Post</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <HybridEngagementCenter
          api={api}
          pages={pages}
          selectedPageId={selectedPageId}
          onConversationsLoaded={setConversations}
        />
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

  const newCount = leads.filter((l) => l.status === 'NEW').length;
  const contactedCount = leads.filter((l) => l.status === 'CONTACTED').length;
  const qualifiedOnlyCount = leads.filter((l) => l.status === 'QUALIFIED').length;
  const convertedCount = leads.filter((l) => l.status === 'CONVERTED').length;
  const maxStage = Math.max(1, newCount, contactedCount, qualifiedOnlyCount, convertedCount);

  const catCounts = new Map<string, number>();
  for (const l of leads) {
    const c = String(l.lead_category || 'General');
    catCounts.set(c, (catCounts.get(c) ?? 0) + 1);
  }
  const topCats = Array.from(catCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);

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
          className="btn-secondary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
          <span>Export CSV</span>
        </button>
      </div>

      {(() => {
        const qualifiedCount = leads.filter(
          (l) => l.status === 'QUALIFIED' || l.status === 'CONVERTED' || l.priority === 'HIGH'
        ).length;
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
          { label: 'NEW', value: newCount },
          { label: 'CONTACTED', value: contactedCount },
          { label: 'QUALIFIED', value: qualifiedOnlyCount },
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

      {/* Lead Pipeline Funnel & Category Breakdown */}
      {leads.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 surface-card rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-2 font-semibold text-[var(--text-primary)]">
                <TrendingUp className="w-4 h-4 text-[var(--accent-cyan)]" />
                <span>Conversion Pipeline Funnel</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                {leads.length} active records
              </span>
            </div>
            <div className="space-y-2.5">
              {[
                { label: 'NEW', count: newCount, color: 'var(--text-muted)' },
                { label: 'CONTACTED', count: contactedCount, color: 'var(--accent-cyan)' },
                { label: 'QUALIFIED', count: qualifiedOnlyCount, color: 'var(--status-info-text)' },
                { label: 'CONVERTED', count: convertedCount, color: 'var(--accent-teal)' },
              ].map((st) => (
                <div key={st.label} className="flex items-center gap-3 text-xs">
                  <span className="font-mono text-[11px] text-[var(--text-secondary)] w-24 shrink-0">{st.label}</span>
                  <div className="flex-1 h-2.5 rounded-sm bg-[var(--bg-inset)] overflow-hidden">
                    <div
                      className="h-full rounded-sm transition-all duration-300"
                      style={{
                        width: st.count > 0 ? `${Math.max(6, Math.round((st.count / maxStage) * 100))}%` : '0%',
                        backgroundColor: st.color,
                      }}
                    />
                  </div>
                  <span className="font-mono tabular-nums text-[var(--text-primary)] w-12 text-right">
                    {st.count} ({Math.round((st.count / Math.max(1, leads.length)) * 100)}%)
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 surface-card rounded-2xl p-5 space-y-3">
            <div className="text-xs font-semibold text-[var(--text-primary)]">Top Lead Intent Categories</div>
            <div className="space-y-2.5">
              {topCats.map(([catName, count]) => (
                <div key={catName} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-secondary)] truncate">{catName}</span>
                    <span className="font-mono tabular-nums text-[var(--accent-cyan)] shrink-0">{count}</span>
                  </div>
                  <div className="h-1.5 w-full rounded-sm bg-[var(--bg-inset)] overflow-hidden">
                    <div
                      className="h-full rounded-sm bg-[var(--accent-cyan)]"
                      style={{ width: `${Math.max(6, Math.round((count / Math.max(1, leads.length)) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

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
                const score = Math.max(0, Math.min(100, Number(l.lead_score ?? 50)));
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
                    <td className="py-3.5 px-4 space-y-1.5 min-w-[130px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[var(--accent-cyan)] tabular-nums">{score}/100</span>
                        <span className="font-mono uppercase text-[10px] text-[var(--text-secondary)]">{l.priority}</span>
                      </div>
                      <div className="h-1.5 w-full rounded-sm bg-[var(--bg-inset)] overflow-hidden">
                        <div
                          className="h-full rounded-sm"
                          style={{
                            width: `${Math.max(5, score)}%`,
                            backgroundColor:
                              score >= 75
                                ? 'var(--accent-teal)'
                                : score >= 50
                                  ? 'var(--accent-cyan)'
                                  : 'var(--status-warning)',
                          }}
                        />
                      </div>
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
                        className="btn-accent-subtle inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] whitespace-nowrap cursor-pointer"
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
