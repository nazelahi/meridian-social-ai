import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, Send, Clock, Calendar as CalIcon, Edit3, Sparkles, ShieldCheck } from 'lucide-react';
import { ApiClient } from '../api.ts';
import { PageSummary } from './DashboardAndPages.tsx';
import { KpiCard } from '../components/KpiCard.tsx';
import { KpiSeriesPoint } from '../utils/kpiMetrics.ts';
import { sendNotification } from '../adapters/platformAdapter.ts';
import { resolveMediaUrl } from '../apiBase.ts';
import { useAutoRefresh } from '../useAutoRefresh.ts';

export const CalendarView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
}> = ({ api, pages, selectedPageId }) => {
  const [items, setItems] = useState<Array<Record<string, any>>>([]);
  const [planEntries, setPlanEntries] = useState<Array<Record<string, any>>>([]);
  const [planPageId, setPlanPageId] = useState(selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '');
  const [generating, setGenerating] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [strategySummary, setStrategySummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedPageId !== 'all') setPlanPageId(selectedPageId);
    else if (!planPageId && pages[0]?.id) setPlanPageId(pages[0].id);
  }, [selectedPageId, pages]);

  const load = async () => {
    const q = selectedPageId !== 'all' ? `?pageId=${selectedPageId}` : '';
    const r = await api.get<{ items: Array<Record<string, any>> }>(`/api/content${q}`);
    setItems(r.items);
    if (planPageId) {
      try {
        const cal = await api.get<{ entries: Array<Record<string, any>> }>(
          `/api/pages/${planPageId}/calendar?days=21`
        );
        setPlanEntries(cal.entries || []);
      } catch {
        setPlanEntries([]);
      }
    }
  };

  useEffect(() => {
    void load();
  }, [selectedPageId, planPageId]);

  useAutoRefresh(load, 60_000);

  const handleGenerateCalendar = async () => {
    if (!planPageId) return;
    setGenerating(true);
    setError(null);
    try {
      const res = await api.post<{ strategySummary: string; createdSlots: Array<any> }>('/api/calendar/generate', {
        pageId: planPageId,
        days: 7,
        createDraftSlots: true,
      });
      setStrategySummary(
        `${res.strategySummary} (${res.createdSlots?.length || 0} draft slots added to your 7-day calendar)`
      );
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setGenerating(false);
    }
  };

  const handleGeneratePlan = async () => {
    if (!planPageId) return;
    setPlanning(true);
    setError(null);
    try {
      const res = await api.post<{ entries: number }>('/api/pages/' + planPageId + '/calendar/generate', {});
      setStrategySummary(`AI weekly plan generated — ${res.entries} calendar entries created.`);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setPlanning(false);
    }
  };

  const setEntryStatus = async (entryId: string, status: string) => {
    try {
      await api.patch('/api/calendar/' + entryId, { status });
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const upcomingDays = Array.from({ length: 7 }).map((_, idx) => {
    const d = new Date(Date.now() + idx * 86_400_000);
    return {
      dateStr: d.toISOString().slice(0, 10),
      label: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
    };
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Content Calendar</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            7-day rolling publication schedule &amp; AI pillar-balanced strategic planner.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Calendar Page Filter"
            value={planPageId}
            onChange={(e) => setPlanPageId(e.target.value)}
            className="app-input px-3 py-2 rounded-lg text-xs"
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.page_name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleGenerateCalendar}
            disabled={generating || !planPageId}
            className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{generating ? 'Planning 7 Days...' : 'Generate AI Strategic Calendar'}</span>
          </button>
          <button
            type="button"
            onClick={handleGeneratePlan}
            disabled={planning || !planPageId}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs border border-[var(--border-color)] hover:border-[var(--color-accent)]/40 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{planning ? 'Planning Week...' : 'AI Weekly Plan'}</span>
          </button>
        </div>
      </div>

      {strategySummary && (
        <div className="px-4 py-3 rounded-xl banner-info text-xs">
          {strategySummary}
        </div>
      )}
      {error && (
        <div className="px-4 py-3 rounded-xl banner-error text-xs">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
        {upcomingDays.map((day) => {
          const dayPosts = items.filter((it) => {
            const target = it.scheduled_for || it.recommended_publish_time || it.created_at;
            return String(target || '').slice(0, 10) === day.dateStr;
          });
          const dayEntries = planEntries.filter((en) => String(en.entry_date || '') === day.dateStr);
          return (
            <div key={day.dateStr} className="surface-card rounded-xl p-3.5 min-h-[220px] flex flex-col">
              <div className="text-xs font-medium text-[var(--accent-cyan)] pb-2 mb-2 border-b border-[var(--border-subtle)] flex items-center gap-1.5">
                <CalIcon className="w-3.5 h-3.5 shrink-0" />
                <span>{day.label}</span>
              </div>
              <div className="space-y-2 flex-1">
                {dayEntries.map((en) => (
                  <div key={en.id} className="surface-inset p-2.5 rounded-lg text-xs border border-dashed border-[var(--color-accent)]/30">
                    <div className="font-medium text-[var(--text-primary)] line-clamp-2">{en.topic || '(untitled)'}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-1 flex items-center gap-1 flex-wrap">
                      <span className="uppercase tracking-wide text-[10px] text-[var(--color-accent)]">{en.category}</span>
                      <span>· {en.status}</span>
                      {en.hook ? <span className="italic line-clamp-1">· “{en.hook}”</span> : null}
                    </div>
                    {en.status === 'PLANNED' && (
                      <div className="flex gap-1 mt-1.5">
                        <button type="button" onClick={() => void setEntryStatus(en.id, 'APPROVED')} className="text-[10px] px-1.5 py-0.5 rounded border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10">Approve</button>
                        <button type="button" onClick={() => void setEntryStatus(en.id, 'SKIPPED')} className="text-[10px] px-1.5 py-0.5 rounded border border-gray-500/40 text-gray-400 hover:bg-gray-500/10">Skip</button>
                      </div>
                    )}
                  </div>
                ))}
                {dayPosts.map((post) => (
                  <div key={post.id} className="surface-inset p-2.5 rounded-lg text-xs">
                    <div className="font-medium text-[var(--text-primary)] line-clamp-2">{post.headline}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-1">
                      {post.page_name} · {post.lifecycle_status}
                      {Number(post.max_similarity_score || 0) >= 35 ? (
                        <span className="text-[var(--status-warning-text)]"> · {post.max_similarity_score}% sim</span>
                      ) : null}
                    </div>
                  </div>
                ))}
                {dayPosts.length === 0 && (
                  <div className="text-[11px] text-[var(--text-muted)] py-4 text-center">No posts scheduled</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const PublishingQueueView: React.FC<{
  api: ApiClient;
  selectedPageId: string;
}> = ({ api, selectedPageId }) => {
  const [items, setItems] = useState<Array<Record<string, any>>>([]);
  const [history, setHistory] = useState<Array<Record<string, any>>>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [scheduleInput, setScheduleInput] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [approvalHistory, setApprovalHistory] = useState<Record<string, Array<Record<string, any>>>>({});
  const [historyLoading, setHistoryLoading] = useState<Record<string, boolean>>({});

  const load = async () => {
    const q = new URLSearchParams();
    if (selectedPageId !== 'all') q.set('pageId', selectedPageId);
    if (statusFilter !== 'ALL') q.set('status', statusFilter);
    const [contentRes, histRes] = await Promise.all([
      api.get<{ items: Array<Record<string, any>> }>(`/api/content?${q.toString()}`),
      api.get<{ posts: Array<Record<string, any>> }>('/api/publishing/history'),
    ]);
    setItems(contentRes.items);
    setHistory(histRes.posts);
  };

  useEffect(() => {
    void load();
  }, [selectedPageId, statusFilter]);

  const handleAction = async (id: string, action: 'approve' | 'reject' | 'cancel' | 'publish-now') => {
    if (action === 'reject' && !window.confirm('Reject this post? It will be removed from the publishing pipeline.')) return;
    setFeedback(null);
    try {
      const body = action === 'approve' && scheduleInput[id] ? { scheduledFor: scheduleInput[id] } : undefined;
      const res = await api.post<any>(`/api/content/${id}/${action}`, body);
      if (action === 'publish-now') {
        setFeedback(`Published in ${res.mode || 'LIVE_META'} mode (${res.metaPostId || 'confirmed'}).`);
        void sendNotification('Post Published', {
          body: `Published in ${res.mode || 'LIVE_META'} mode.`,
        });
      } else {
        setFeedback(`Updated post lifecycle status.`);
      }
      await load();
    } catch (err: any) {
      setFeedback(err.message);
      if (action === 'publish-now') {
        void sendNotification('Publishing Failed', { body: err.message });
      }
    }
  };

  const handleCheckFreshness = async (id: string) => {
    setFeedback(null);
    try {
      const res = await api.post<any>(`/api/content/${id}/freshness-check`);
      setFeedback(
        res.freshnessWarning
          ? `Freshness check: ${res.maxSimilarityScore}% overlap (${res.freshnessWarning}).`
          : `Freshness check passed (${res.maxSimilarityScore ?? 0}% overlap with recent content).`
      );
      await load();
    } catch (err: any) {
      setFeedback(err.message);
    }
  };

  const handleCheckDuplicate = async (id: string) => {
    setFeedback(null);
    try {
      const res = await api.post<any>(`/api/content/${id}/duplicate-check`);
      const color = res.status === 'UNIQUE' ? 'OK' : res.status;
      setFeedback(
        `${color}: ${res.reason} ${res.recommendedAction ? `— ${res.recommendedAction}` : ''} (score ${res.similarityScore ?? 0})`
      );
      await load();
    } catch (err: any) {
      setFeedback(err.message);
    }
  };

  const handleSaveEdit = async (id: string) => {
    await api.patch(`/api/content/${id}`, { bodyText: editBody });
    setEditingId(null);
    await load();
  };

  const handleLoadApprovals = async (id: string) => {
    setHistoryLoading((s) => ({ ...s, [id]: true }));
    try {
      const r = await api.get<{ approvals: Array<Record<string, any>> }>(`/api/content/${id}/approvals`);
      setApprovalHistory((s) => ({ ...s, [id]: r.approvals }));
    } catch (err: any) {
      setFeedback(err.message);
    } finally {
      setHistoryLoading((s) => ({ ...s, [id]: false }));
    }
  };

  const statuses = ['ALL', 'REVIEW', 'AUTO_APPROVED', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'FAILED', 'DRAFT', 'REJECTED'];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Publishing Queue &amp; Approvals</h1>
        <p className="text-sm text-[var(--text-muted)] mt-0.5">
          Hybrid lifecycle pipeline: inspect, edit, approve, schedule, or publish immediately.
        </p>
      </div>

      {(() => {
        const scopedHistory =
          selectedPageId !== 'all' ? history.filter((h) => h.page_id === selectedPageId) : history;
        const publishedInHistory = scopedHistory.filter((h) => h.status === 'PUBLISHED').length;
        const reviewCount = items.filter((i) => i.lifecycle_status === 'REVIEW').length;
        const scheduledCount = items.filter((i) =>
          ['SCHEDULED', 'AUTO_APPROVED', 'APPROVED'].includes(i.lifecycle_status)
        ).length;
        const avgWords =
          items.length > 0
            ? Math.round(items.reduce((sum, i) => sum + Number(i.word_count || 0), 0) / items.length)
            : 0;
        const wordSeries: KpiSeriesPoint[] = items
          .slice(0, 10)
          .reverse()
          .map((i) => ({ label: i.headline, value: Number(i.word_count || 0) }));
        const totalDisplayed = items.length;
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-stretch">
            <KpiCard
              title="Published Posts"
              value={publishedInHistory}
              tone={publishedInHistory > 0 ? 'success' : 'default'}
              visualization={scopedHistory.length > 0 ? 'ring' : 'none'}
              progress={scopedHistory.length > 0 ? { value: publishedInHistory, max: scopedHistory.length } : null}
              comparisonLabel={scopedHistory.length > 0 ? `${scopedHistory.length} publish attempts` : 'No attempts yet'}
              chartColor="teal"
            />
            <KpiCard
              title="Awaiting Review"
              value={reviewCount}
              tone={reviewCount > 0 ? 'warning' : 'default'}
              visualization={totalDisplayed > 0 ? 'progress' : 'none'}
              progress={totalDisplayed > 0 ? { value: reviewCount, max: totalDisplayed, label: 'Of view' } : null}
              comparisonLabel={reviewCount > 0 ? 'Needs operator sign-off' : 'No pending reviews'}
              chartColor={reviewCount > 0 ? 'warning' : 'teal'}
            />
            <KpiCard
              title="Approved & Scheduled"
              value={scheduledCount}
              visualization={totalDisplayed > 0 ? 'progress' : 'none'}
              progress={totalDisplayed > 0 ? { value: scheduledCount, max: totalDisplayed, label: 'Ready' } : null}
              comparisonLabel={`${totalDisplayed} item(s) in view`}
              chartColor="cyan"
            />
            <KpiCard
              title="Avg Post Length"
              value={avgWords}
              unit="words"
              visualization={wordSeries.length >= 2 ? 'bar' : 'none'}
              series={wordSeries}
              comparisonLabel={items.length > 0 ? 'Target 300–400 words' : 'No drafts in view'}
              chartColor="cyan"
            />
          </div>
        );
      })()}

      <div className="segmented-track flex flex-wrap gap-1.5 p-1 rounded-xl">
        {statuses.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatusFilter(s)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              statusFilter === s ? 'segmented-item-active' : 'segmented-item-idle'
            }`}
          >
            {s.replace(/_/g, ' ')}
          </button>
        ))}
      </div>

      {feedback && (
        <div className="px-4 py-3 rounded-xl banner-info text-sm">
          {feedback}
        </div>
      )}

      {items.length === 0 ? (
        <div className="surface-card rounded-2xl p-10 text-center text-sm text-[var(--text-muted)]">
          No posts in this lifecycle stage yet. Generate content in Content Studio.
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const simScore = Number(item.max_similarity_score ?? 0);
            return (
              <div key={item.id} className="surface-card rounded-2xl p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-3">
                  <div className="rounded-xl overflow-hidden border border-[var(--border-default)] bg-[var(--bg-inset)]">
                    {item.media_url ? (
                      <img
                        src={resolveMediaUrl(item.media_url)}
                        alt={item.headline}
                        referrerPolicy="no-referrer"
                        className="w-full h-auto object-cover"
                      />
                    ) : (
                      <div className="h-36 flex items-center justify-center text-xs text-[var(--text-muted)]">No media</div>
                    )}
                  </div>
                </div>

                <div className="lg:col-span-9 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-[var(--text-muted)]">
                      <span className="text-[var(--accent-cyan)] font-medium">{item.page_name}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono text-[var(--text-primary)]">{item.lifecycle_status}</span>
                      {item.risk_classification && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span
                            className={`font-mono ${
                              item.risk_classification === 'HIGH'
                                ? 'text-[var(--status-error-text)]'
                                : item.risk_classification === 'MEDIUM'
                                  ? 'text-[var(--status-warning-text)]'
                                  : 'text-[var(--status-success-text)]'
                            }`}
                          >
                            Risk {item.risk_classification}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true"> · </span>
                      <span className="tabular-nums">{item.word_count} words</span>
                      <span aria-hidden="true"> · </span>
                      <span>Live Meta</span>
                      {item.max_similarity_score !== null && item.max_similarity_score !== undefined && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className={`tabular-nums ${simScore >= 35 ? 'text-[var(--status-warning-text)] font-medium' : 'text-[var(--accent-teal-hover)]'}`}>
                            Similarity {simScore}%
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-xs font-mono text-[var(--text-muted)] tabular-nums">
                      Confidence {item.confidence_score}%
                    </div>
                  </div>

                  <h3 className="text-lg font-semibold text-[var(--text-primary)]">{item.headline}</h3>

                  {item.freshness_warning && (
                    <div className="text-xs text-[var(--status-warning-text)]">
                      Freshness guard: {item.freshness_warning}
                    </div>
                  )}

                  {item.approval_reason && (
                    <div className="text-xs text-[var(--status-warning-text)]">
                      Approval check: {item.approval_reason}
                    </div>
                  )}

                  {(() => {
                    let refs: string[] = [];
                    try {
                      refs = JSON.parse(item.source_references_json || '[]');
                    } catch {
                      refs = [];
                    }
                    if (!Array.isArray(refs) || refs.length === 0) return null;
                    return (
                      <div className="text-xs text-[var(--text-muted)]">
                        Research evidence:{' '}
                        {refs.map((r, idx) => (
                          <a
                            key={idx}
                            href={r}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[var(--accent-cyan)] underline mr-2"
                          >
                            {r}
                          </a>
                        ))}
                      </div>
                    );
                  })()}

                  <div className="text-xs">
                    <button
                      type="button"
                      onClick={() => handleLoadApprovals(item.id)}
                      className="btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[10px] cursor-pointer"
                    >
                      {historyLoading[item.id] ? 'Loading…' : 'Approval history'}
                    </button>
                    {Array.isArray(approvalHistory[item.id]) && approvalHistory[item.id].length > 0 && (
                      <ul className="mt-2 space-y-1 text-[var(--text-muted)]">
                        {approvalHistory[item.id].map((a) => (
                          <li key={a.id} className="text-[11px]">
                            <span className="font-mono text-[var(--text-primary)]">{a.decision}</span>
                            {' · '}
                            {a.reviewer_name || 'unknown'}
                            {' · '}
                            {a.created_at}
                            {a.notes ? ` — ${a.notes}` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                    {Array.isArray(approvalHistory[item.id]) && approvalHistory[item.id].length === 0 && (
                      <span className="ml-2 text-[11px] text-[var(--text-muted)]">No approvals recorded yet.</span>
                    )}
                  </div>

                  {editingId === item.id ? (
                    <div className="space-y-2">
                      <textarea
                        rows={6}
                        value={editBody}
                        onChange={(e) => setEditBody(e.target.value)}
                        className="app-input w-full px-3 py-2 rounded-lg text-sm"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(item.id)}
                          className="btn-primary px-3 py-1.5 rounded text-xs cursor-pointer"
                        >
                          Save Text
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="btn-secondary px-3 py-1.5 rounded text-xs cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-[var(--text-secondary)] whitespace-pre-line line-clamp-5">{item.body_text}</p>
                  )}

                  <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(item.id);
                        setEditBody(item.body_text);
                      }}
                      className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCheckFreshness(item.id)}
                      className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Check Freshness</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCheckDuplicate(item.id)}
                      className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Duplicate Check</span>
                    </button>

                    {item.lifecycle_status !== 'PUBLISHED' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleAction(item.id, 'approve')}
                          className="btn-success inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>

                        <input
                          type="datetime-local"
                          aria-label="Schedule publish date and time"
                          value={scheduleInput[item.id] || ''}
                          onChange={(e) => setScheduleInput({ ...scheduleInput, [item.id]: e.target.value })}
                          className="app-input px-2.5 py-1.5 rounded-lg text-xs"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            if (!scheduleInput[item.id]) return;
                            await api.post(`/api/content/${item.id}/schedule`, {
                              scheduledFor: new Date(scheduleInput[item.id]).toISOString(),
                            });
                            await load();
                          }}
                          className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>Schedule</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleAction(item.id, 'publish-now')}
                          className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Publish Now</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleAction(item.id, 'reject')}
                          className="btn-danger inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {history.length > 0 && (
        <div className="surface-card rounded-2xl p-6">
          <h2 className="text-base font-semibold text-[var(--text-primary)] mb-3">Publishing Audit Log</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)] bg-[var(--bg-inset)]">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Headline</th>
                  <th className="py-2.5 px-3 font-medium">Page</th>
                  <th className="py-2.5 px-3 font-medium">Mode</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Meta Post ID</th>
                  <th className="py-2.5 px-3 font-medium">Published At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {history.map((h) => (
                  <tr key={h.id} className="hover:bg-[var(--bg-hover)]/40">
                    <td className="py-2.5 px-3 text-[var(--text-primary)]">{h.headline}</td>
                    <td className="py-2.5 px-3 text-[var(--text-secondary)]">{h.page_name}</td>
                    <td className="py-2.5 px-3 font-mono text-[var(--accent-cyan)]">{h.publish_mode}</td>
                    <td className="py-2.5 px-3 text-[var(--status-success-text)]">{h.status}</td>
                    <td className="py-2.5 px-3 font-mono text-[var(--text-muted)]">{h.meta_post_id || h.error_message}</td>
                    <td className="py-2.5 px-3 font-mono text-[var(--text-muted)] tabular-nums">{h.published_at || h.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
