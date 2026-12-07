import React, { useEffect, useState } from 'react';
import {
  Sparkles,
  RotateCcw,
  Check,
  ShieldAlert,
  Play,
  XCircle,
  RefreshCw,
  ExternalLink,
  Download,
  Copy,
  Loader2,
  TrendingUp,
  Search,
  Bot,
  Send,
  MessageSquare,
  Users,
  GitBranch,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { resolveApiUrl } from '../apiBase.ts';
import { PageSummary } from './DashboardAndPages.tsx';
import { EngagementChart } from '../components/EngagementChart.tsx';
import { GeminiProviderSettingsCard } from '../components/GeminiProviderSettingsCard.tsx';
import { AppleIntelligenceSettingsCard } from '../components/AppleIntelligenceSettingsCard.tsx';
import { FacebookConnectionsPanel } from '../components/FacebookConnectionsPanel.tsx';
import { ThemeSwitcher } from '../components/ThemeSwitcher.tsx';
import { KpiCard } from '../components/KpiCard.tsx';
import { computeSeriesChangePct, KpiSeriesPoint } from '../utils/kpiMetrics.ts';

export const AnalyticsView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
}> = ({ api, pages, selectedPageId }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [diagPageId, setDiagPageId] = useState(selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '');
  const [diagnosis, setDiagnosis] = useState<any>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [recommendations, setRecommendations] = useState<Array<Record<string, any>>>([]);
  const [diagError, setDiagError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedPageId !== 'all') setDiagPageId(selectedPageId);
    else if (!diagPageId && pages[0]?.id) setDiagPageId(pages[0].id);
  }, [selectedPageId, pages]);

  const loadAnalytics = async () => {
    setLoading(true);
    try {
      const q = selectedPageId !== 'all' ? `?pageId=${selectedPageId}` : '';
      const [anRes, recRes] = await Promise.all([
        api.get<any>(`/api/analytics${q}`),
        api.get<{ recommendations: Array<Record<string, any>> }>(`/api/analytics/recommendations${q}`),
      ]);
      setData(anRes);
      setRecommendations(recRes.recommendations);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAnalytics();
  }, [selectedPageId]);

  const handleRunDiagnosis = async () => {
    if (!diagPageId) return;
    setDiagnosing(true);
    setDiagError(null);
    try {
      const res = await api.post<any>('/api/analytics/root-cause', { pageId: diagPageId });
      setDiagnosis(res);
      await loadAnalytics();
    } catch (err: any) {
      setDiagError(err.message);
    } finally {
      setDiagnosing(false);
    }
  };

  const handleRecUpdate = async (recId: string, patch: Record<string, string>) => {
    await api.patch(`/api/analytics/recommendations/${recId}`, patch);
    await loadAnalytics();
  };

  const t = data?.totals ?? {};
  const daily: Array<Record<string, any>> = data?.dailySeries ?? [];
  const toSeries = (key: string): KpiSeriesPoint[] =>
    daily.map((d) => ({ label: d.metric_date, value: Number(d[key] || 0) }));

  const reachSeries = toSeries('reach');
  const impressionsSeries = toSeries('impressions');
  const engagementSeries = toSeries('engagement');
  const engRateSeries: KpiSeriesPoint[] = daily.map((d) => ({
    label: d.metric_date,
    value: Number(d.reach || 0) > 0 ? Number(((Number(d.engagement || 0) / Number(d.reach || 1)) * 100).toFixed(2)) : 0,
  }));
  const reactionsSeries = toSeries('reactions');
  const commentsSeries = toSeries('comments_count');
  const sharesSeries = toSeries('shares');
  const clicksSeries = toSeries('link_clicks');
  const followerGrowthSeries = toSeries('follower_growth');
  const ctrSeries: KpiSeriesPoint[] = daily.map((d) => ({
    label: d.metric_date,
    value:
      Number(d.impressions || 0) > 0
        ? Number(((Number(d.link_clicks || 0) / Number(d.impressions || 1)) * 100).toFixed(2))
        : 0,
  }));

  const scopedPages = selectedPageId !== 'all' ? pages.filter((p) => p.id === selectedPageId) : pages;
  const totalAudience = scopedPages.reduce((sum, p) => sum + Number(p.followers_count || 0), 0);
  const audienceSeries: KpiSeriesPoint[] =
    selectedPageId !== 'all'
      ? toSeries('followers_total')
      : scopedPages.map((p) => ({ label: p.page_name, value: Number(p.followers_count || 0) }));
  const ctrPct = Number(t.impressions || 0) > 0 ? Number(((Number(t.linkClicks || 0) / Number(t.impressions || 1)) * 100).toFixed(2)) : 0;
  const daysTracked = Number(data?.daysTracked ?? 0);
  const periodLabel = daily.length >= 2 ? `${daily.length}d period` : 'Tracked total';

  const engagementStats: Array<React.ComponentProps<typeof KpiCard>> = [
    {
      title: 'Total Reach',
      value: t.reach ?? 0,
      visualization: 'sparkline',
      series: reachSeries,
      changePct: computeSeriesChangePct(reachSeries),
      comparisonLabel: periodLabel,
      chartColor: 'cyan',
    },
    {
      title: 'Impressions',
      value: t.impressions ?? 0,
      visualization: 'sparkline',
      series: impressionsSeries,
      changePct: computeSeriesChangePct(impressionsSeries),
      comparisonLabel: periodLabel,
      chartColor: 'teal',
    },
    {
      title: 'Engagement',
      value: t.engagement ?? 0,
      visualization: 'sparkline',
      series: engagementSeries,
      changePct: computeSeriesChangePct(engagementSeries),
      comparisonLabel: periodLabel,
      chartColor: 'cyan',
    },
    {
      title: 'Engagement Rate',
      value: data?.engagementRate ?? 0,
      unit: '%',
      visualization: 'sparkline',
      series: engRateSeries,
      changePct: computeSeriesChangePct(engRateSeries),
      comparisonLabel: daily.length >= 2 ? 'Recent vs prior' : 'Engagement / Reach',
      chartColor: 'teal',
    },
    {
      title: 'Reactions',
      value: t.reactions ?? 0,
      visualization: 'bar',
      series: reactionsSeries,
      changePct: computeSeriesChangePct(reactionsSeries),
      comparisonLabel: periodLabel,
      chartColor: 'cyan',
    },
    {
      title: 'Comments',
      value: t.comments ?? 0,
      visualization: 'bar',
      series: commentsSeries,
      changePct: computeSeriesChangePct(commentsSeries),
      comparisonLabel: periodLabel,
      chartColor: 'teal',
    },
    {
      title: 'Shares',
      value: t.shares ?? 0,
      visualization: 'bar',
      series: sharesSeries,
      changePct: computeSeriesChangePct(sharesSeries),
      comparisonLabel: periodLabel,
      chartColor: 'cyan',
    },
    {
      title: 'Link Clicks',
      value: t.linkClicks ?? 0,
      visualization: 'sparkline',
      series: clicksSeries,
      changePct: computeSeriesChangePct(clicksSeries),
      comparisonLabel: periodLabel,
      chartColor: 'teal',
    },
  ];

  const audienceStats: Array<React.ComponentProps<typeof KpiCard>> = [
    {
      title: 'Total Audience',
      value: totalAudience,
      visualization:
        selectedPageId !== 'all'
          ? audienceSeries.length >= 2
            ? 'sparkline'
            : 'none'
          : audienceSeries.length >= 2
            ? 'bar'
            : 'none',
      series: audienceSeries,
      comparisonLabel: `${scopedPages.length} Page(s)`,
      chartColor: 'cyan',
    },
    {
      title: 'Net Follower Growth',
      value: t.followerGrowth ?? 0,
      visualization: 'bar',
      series: followerGrowthSeries,
      changePct: computeSeriesChangePct(followerGrowthSeries),
      comparisonLabel: periodLabel,
      chartColor: 'teal',
    },
    {
      title: 'Click-Through Rate',
      value: ctrPct,
      unit: '%',
      visualization: 'sparkline',
      series: ctrSeries,
      changePct: computeSeriesChangePct(ctrSeries),
      comparisonLabel: Number(t.impressions || 0) > 0 ? 'Clicks / Impressions' : 'No impressions yet',
      chartColor: 'cyan',
    },
    {
      title: 'Insights Coverage',
      value: daysTracked,
      unit: 'days',
      visualization: 'ring',
      progress: { value: daysTracked, max: 30 },
      comparisonLabel: 'of 30-day window',
      chartColor: 'teal',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Performance Analytics &amp; Diagnostics</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Meta Page Insights synchronization, Root Cause Analytics, and recommendation outcome accountability.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <select
            aria-label="Analytics Diagnostics Page"
            value={diagPageId}
            onChange={(e) => setDiagPageId(e.target.value)}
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
            onClick={handleRunDiagnosis}
            disabled={diagnosing || !diagPageId}
            className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{diagnosing ? 'Diagnosing...' : 'Run Root Cause Diagnostics'}</span>
          </button>
        </div>
      </div>

      {diagError && (
        <div className="px-4 py-3 rounded-xl banner-error text-xs">
          {diagError}
        </div>
      )}

      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-stretch">
          {engagementStats.map((s) => (
            <KpiCard key={s.title} {...s} loading={loading && !data} />
          ))}
        </div>

        <div className="pt-1">
          <div className="text-xs font-medium text-[var(--text-muted)] mb-2.5">Audience Analytics</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-stretch">
            {audienceStats.map((s) => (
              <KpiCard key={s.title} {...s} loading={loading && !data} />
            ))}
          </div>
        </div>
      </div>

      <div className="surface-card rounded-2xl p-6">
        <h2 className="text-base font-semibold text-[var(--text-primary)] mb-4">30-Day Reach &amp; Engagement Trend</h2>
        <EngagementChart data={data?.dailySeries ?? []} height={260} />
      </div>

      {diagnosis && (
        <div className="surface-card rounded-2xl p-6 space-y-4">
          <div>
            <div className="text-xs font-mono text-[var(--accent-cyan)] uppercase">Root Cause Diagnostics</div>
            <h2 className="text-base font-semibold text-[var(--text-primary)] mt-1">{diagnosis.headlineDiagnosis}</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="surface-inset p-4 rounded-xl space-y-2">
              <div className="font-semibold text-[var(--status-success-text)]">Observed Telemetry Facts</div>
              <ul className="space-y-1.5 text-[var(--text-secondary)] list-disc pl-4">
                {(diagnosis.observedFacts ?? []).map((f: string, idx: number) => (
                  <li key={idx}>{f}</li>
                ))}
              </ul>
            </div>

            <div className="surface-inset p-4 rounded-xl space-y-2">
              <div className="font-semibold text-[var(--status-warning-text)]">Possible Explanations &amp; Confidence</div>
              <div className="space-y-2">
                {(diagnosis.possibleExplanations ?? []).map((ex: any, idx: number) => (
                  <div key={idx} className="pb-2 border-b border-[var(--border-subtle)] last:border-0 last:pb-0">
                    <div className="text-[var(--text-primary)] font-medium">
                      {ex.hypothesis} <span className="font-mono text-[var(--accent-cyan)]">({ex.confidence})</span>
                    </div>
                    <div className="text-[var(--text-muted)] mt-0.5">Evidence: {ex.evidence}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="surface-card rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">Recommendation Outcome Tracking</h2>
        {recommendations.length === 0 ? (
          <div className="text-xs text-[var(--text-muted)]">
            No tracked recommendations yet. Run Root Cause Diagnostics to generate accountable recommendations.
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            {recommendations.map((rec) => (
              <div
                key={rec.id}
                className="surface-inset p-4 rounded-xl flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-1 max-w-2xl">
                  <div className="text-[var(--text-muted)]">
                    <span className="text-[var(--accent-cyan)] font-medium">{rec.page_name || 'Workspace'}</span> ·{' '}
                    <span className="font-mono">{rec.source_type}</span> · Decision:{' '}
                    <span className="text-[var(--text-primary)] font-mono">{rec.user_decision}</span> · Status:{' '}
                    <span className="text-[var(--accent-teal-hover)] font-mono">{rec.execution_status}</span>
                  </div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">{rec.recommendation_text}</div>
                  <div className="text-[var(--text-secondary)]">{rec.supporting_evidence}</div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {rec.user_decision === 'PENDING' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleRecUpdate(rec.id, { userDecision: 'ACCEPTED' })}
                        className="btn-success px-3 py-1.5 rounded-lg cursor-pointer"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRecUpdate(rec.id, { userDecision: 'REJECTED' })}
                        className="btn-danger px-3 py-1.5 rounded-lg cursor-pointer"
                      >
                        Reject
                      </button>
                    </>
                  )}
                  {rec.execution_status !== 'EXECUTED' && rec.user_decision !== 'REJECTED' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleRecUpdate(rec.id, { userDecision: 'ACCEPTED', executionStatus: 'EXECUTED' })
                      }
                      className="btn-accent-subtle px-3 py-1.5 rounded-lg cursor-pointer"
                    >
                      Mark Executed
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const StrategyView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
}> = ({ api, pages, selectedPageId }) => {
  const [reports, setReports] = useState<Array<Record<string, any>>>([]);
  const [pageId, setPageId] = useState(selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '');
  const [generating, setGenerating] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (selectedPageId !== 'all') setPageId(selectedPageId);
    else if (!pageId && pages[0]?.id) setPageId(pages[0].id);
  }, [selectedPageId, pages]);

  const load = async () => {
    const q = selectedPageId !== 'all' ? `?pageId=${selectedPageId}` : '';
    const res = await api.get<{ reports: Array<Record<string, any>> }>(`/api/strategy/reports${q}`);
    setReports(res.reports);
  };

  useEffect(() => {
    void load();
  }, [selectedPageId]);

  const handleGenerate = async () => {
    if (!pageId) return;
    setGenerating(true);
    setMsg(null);
    try {
      await api.post('/api/strategy/generate', { pageId });
      await load();
      setMsg('New versioned weekly strategy report generated from actual Page analytics.');
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">AI Strategy &amp; Learning</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Evidence-based weekly strategy reports with explicit operator approval and version rollback.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <select
            aria-label="Strategy Target Page"
            value={pageId}
            onChange={(e) => setPageId(e.target.value)}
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
            onClick={handleGenerate}
            disabled={generating || !pageId}
            className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{generating ? 'Synthesizing...' : 'Generate Weekly Report'}</span>
          </button>
        </div>
      </div>

      {msg && (
        <div className="px-4 py-3 rounded-xl banner-info text-xs">
          {msg}
        </div>
      )}

      {reports.length === 0 ? (
        <div className="surface-card rounded-2xl p-10 text-center text-sm text-[var(--text-muted)]">
          No weekly strategy reports generated yet.
        </div>
      ) : (
        <div className="space-y-4">
          {reports.map((rep) => {
            const recs = JSON.parse(rep.recommendations_json || '[]') as Array<any>;
            return (
              <div key={rep.id} className="surface-card rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs text-[var(--text-muted)]">
                      <span className="text-[var(--accent-cyan)] font-medium">{rep.page_name}</span> · Version{' '}
                      <span className="font-mono">v{rep.version}</span> · {rep.period_start} to {rep.period_end}
                    </div>
                    <h3 className="text-base font-semibold text-[var(--text-primary)] mt-1">Weekly Strategy Brief</h3>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono text-[var(--accent-teal-hover)]">{rep.status}</span>
                    {rep.status === 'PROPOSED' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.post(`/api/strategy/reports/${rep.id}/apply`);
                          await load();
                        }}
                        className="btn-success inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" /> Apply
                      </button>
                    )}
                    {rep.status === 'APPLIED' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.post(`/api/strategy/reports/${rep.id}/rollback`);
                          await load();
                        }}
                        className="btn-warning inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Rollback
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-sm text-[var(--text-secondary)]">{rep.executive_summary}</p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  {recs.map((r, i) => (
                    <div key={i} className="surface-inset p-4 rounded-xl text-xs space-y-1">
                      <div className="font-mono text-[var(--accent-cyan)] uppercase">{r.area}</div>
                      <div className="text-[var(--text-primary)] font-medium">{r.recommendation}</div>
                      <div className="text-[var(--text-muted)]">Evidence: {r.evidence}</div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const AutomationView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
}> = ({ api, pages }) => {
  const [data, setData] = useState<any>(null);
  const [wfData, setWfData] = useState<{ workflows: Array<any>; runs: Array<any> }>({ workflows: [], runs: [] });
  const [overview, setOverview] = useState<any>(null);
  const [pageCaps, setPageCaps] = useState<PageSummary[]>(pages);
  const [jobPageId, setJobPageId] = useState(pages[0]?.id || '');
  const [jobType, setJobType] = useState('TREND_DISCOVERY');
  const [wfForm, setWfForm] = useState({
    pageId: pages[0]?.id || '',
    name: '',
    triggerType: 'SCHEDULED_TICK',
    condField: 'unanswered_comments',
    condValue: '1',
    aiAnalysisPrompt: '',
    requiresApproval: true,
    actionType: 'SCAN_ALERTS',
    maxExecutionsPerDay: '10',
  });
  const [wfMsg, setWfMsg] = useState<string | null>(null);

  useEffect(() => {
    setPageCaps(pages);
  }, [pages]);

  const refreshPageCaps = async () => {
    try {
      const res = await api.get<{ pages: PageSummary[] }>('/api/pages');
      setPageCaps(res.pages);
    } catch {
      /* keep existing */
    }
  };

  const togglePageMaster = async (page: PageSummary, value: boolean) => {
    await api.patch(`/api/pages/${page.id}`, { autopilotEnabled: value });
    await refreshPageCaps();
  };

  const toggleCapability = async (page: PageSummary, cap: string, value: boolean) => {
    let caps: Record<string, boolean> = {};
    try {
      caps = JSON.parse(page.autopilot_capabilities_json || '{}');
    } catch {
      caps = {};
    }
    await api.patch(`/api/pages/${page.id}`, { autopilotCapabilities: { ...caps, [cap]: value } });
    await refreshPageCaps();
  };

  const setEngagementMode = async (page: any, field: 'engagementCommentMode' | 'engagementMessengerMode', value: string) => {
    await api.patch(`/api/pages/${page.id}`, { [field]: value });
    await refreshPageCaps();
  };

  const capsOf = (page: PageSummary): Record<string, boolean> => {
    try {
      return JSON.parse(page.autopilot_capabilities_json || '{}');
    } catch {
      return {};
    }
  };

  const load = async () => {
    const [res, wfRes, ovRes] = await Promise.all([
      api.get<any>('/api/automation/overview'),
      api.get<{ workflows: Array<any>; runs: Array<any> }>('/api/workflows'),
      api.get<any>('/api/dashboard/overview').catch(() => null),
    ]);
    setData(res);
    setWfData(wfRes);
    setOverview(ovRes);
  };

  useEffect(() => {
    void load();
  }, []);

  const c = data?.controls ?? {};

  // Single source of truth for the per-Page capability columns.
  const CAPABILITIES = [
    ['analysis', 'Analysis'],
    ['trendResearch', 'Trend'],
    ['contentGeneration', 'Content'],
    ['imageGeneration', 'Image'],
    ['qualityCheck', 'Quality'],
    ['scheduling', 'Schedule'],
    ['publishing', 'Publish'],
    ['commentManagement', 'Comments'],
    ['leadDetection', 'Leads'],
    ['performanceAnalysis', 'Perf'],
  ] as const;

  const toggleControl = async (field: string, value: boolean) => {
    await api.patch('/api/automation/controls', { [field]: value });
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="size-10 rounded-xl bg-[var(--accent-cyan)]/10 border border-[var(--accent-cyan)]/20 flex items-center justify-center">
            <Bot className="size-5 text-[var(--accent-cyan)]" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-[var(--text-primary)] text-balance">Automation Center</h1>
            <p className="text-sm text-[var(--text-muted)] mt-0.5 text-pretty">
              Kill switches, per-Page autopilot, job queue and workflow automation.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            if (c.emergency_shutdown && !window.confirm('Resume ALL automation? Queued publishing, replies, and research jobs will start executing immediately.')) return;
            void toggleControl('emergencyShutdown', !c.emergency_shutdown);
          }}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg font-semibold text-xs cursor-pointer ${
            c.emergency_shutdown
              ? 'btn-teal'
              : 'bg-[#E11D48] text-[#FFF1F2] hover:bg-[#F43F5E]'
          }`}
        >
          <ShieldAlert className="size-4" />
          <span>{c.emergency_shutdown ? 'Resume All Automation' : 'Emergency Stop All Automation'}</span>
        </button>
      </div>

      {(() => {
        const jobs: Array<any> = data?.jobs ?? [];
        const queuedCount = jobs.filter((j) => j.status === 'PENDING' || j.status === 'RETRY_PENDING' || j.status === 'RUNNING').length;
        const completedCount = jobs.filter((j) => j.status === 'COMPLETED').length;
        const failedCount = jobs.filter((j) => j.status === 'FAILED' || j.status === 'DEAD_LETTER').length;
        const activeWorkflows = wfData.workflows.filter((w) => w.is_active !== 0).length;
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-stretch">
            <KpiCard
              title="Queued & Active Jobs"
              value={queuedCount}
              visualization={jobs.length > 0 ? 'progress' : 'none'}
              progress={jobs.length > 0 ? { value: queuedCount, max: jobs.length, label: 'In queue' } : null}
              comparisonLabel={`${jobs.length} recent jobs`}
              chartColor="cyan"
            />
            <KpiCard
              title="Completed Jobs"
              value={completedCount}
              tone={completedCount > 0 ? 'success' : 'default'}
              visualization={jobs.length > 0 ? 'ring' : 'none'}
              progress={jobs.length > 0 ? { value: completedCount, max: jobs.length } : null}
              comparisonLabel={jobs.length > 0 ? 'Completion rate' : 'No jobs run yet'}
              chartColor="teal"
            />
            <KpiCard
              title="Failed / Dead Letter"
              value={failedCount}
              tone={failedCount > 0 ? 'danger' : 'default'}
              visualization={jobs.length > 0 ? 'progress' : 'none'}
              progress={jobs.length > 0 ? { value: failedCount, max: jobs.length, label: 'Failure rate' } : null}
              comparisonLabel={failedCount > 0 ? 'Needs retry/review' : 'Zero job failures'}
              chartColor={failedCount > 0 ? 'danger' : 'teal'}
            />
            <KpiCard
              title="Active Workflows"
              value={activeWorkflows}
              visualization={wfData.workflows.length > 0 ? 'progress' : 'none'}
              progress={
                wfData.workflows.length > 0
                  ? { value: activeWorkflows, max: wfData.workflows.length, label: 'Enabled' }
                  : null
              }
              comparisonLabel={`${wfData.runs.length} recorded run(s)`}
              chartColor="cyan"
            />
          </div>
        );
      })()}

      {/* Global kill switches */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] text-balance">Global Kill Switches</h2>
          <span className="text-[11px] text-[var(--text-muted)]">Pauses job types workspace-wide</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: 'Continuous Research', field: 'researchEnabled', val: Boolean(c.research_enabled), icon: Search },
            { label: 'Automatic Publishing', field: 'autoPublishEnabled', val: Boolean(c.auto_publish_enabled), icon: Send },
            { label: 'Autonomous Replies', field: 'autoReplyEnabled', val: Boolean(c.auto_reply_enabled), icon: MessageSquare },
            { label: 'Lead Extraction', field: 'leadProcessingEnabled', val: Boolean(c.lead_processing_enabled), icon: Users },
          ].map((sw) => {
            const Icon = sw.icon;
            return (
              <div
                key={sw.field}
                className={`surface-card rounded-xl p-4 flex items-center gap-3 transition-colors ${
                  sw.val ? 'border-[var(--status-success-border)]/60' : 'border-[var(--status-warning-border)]/60'
                }`}
              >
                <div className={`size-9 rounded-lg flex items-center justify-center shrink-0 ${
                  sw.val ? 'bg-[var(--status-success)]/10 text-[var(--status-success-text)]' : 'bg-[var(--status-warning)]/10 text-[var(--status-warning-text)]'
                }`}>
                  <Icon className="size-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium text-[var(--text-primary)] truncate">{sw.label}</div>
                  <div className={`text-[11px] font-semibold mt-0.5 ${sw.val ? 'text-[var(--status-success-text)]' : 'text-[var(--status-warning-text)]'}`}>
                    {sw.val ? '● Running' : '○ Paused'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleControl(sw.field, !sw.val)}
                  className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer ${sw.val ? 'bg-[var(--accent-cyan)]' : 'bg-[var(--bg-inset)] border border-[var(--border-default)]'}`}
                  aria-label={`Toggle ${sw.label}`}
                >
                  <span className={`absolute top-0.5 size-4 rounded-full bg-white transition-all ${sw.val ? 'left-[18px]' : 'left-0.5'}`} />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Autopilot Control Center (per-Page) */}
      <div className="surface-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)] text-balance">Autopilot Control Center</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 text-pretty">
              Per-Page automation status and capability toggles. Changes are enforced by the cloud worker.
            </p>
          </div>
        </div>

        {(() => {
          const k = overview?.kpis ?? {};
          const autoActive = pageCaps.filter((p) => p.autopilot_enabled).length;
          const cards = [
            { title: 'Connected Pages', value: pageCaps.length, color: 'cyan' as const },
            { title: 'Automation Active', value: autoActive, color: 'teal' as const },
            { title: 'Posts Published', value: k.postsPublishedToday ?? 0, color: 'teal' as const },
            { title: 'Awaiting Approval', value: k.awaitingApproval ?? 0, color: 'warning' as const },
            { title: 'Failed Jobs', value: k.publishingFailures ?? 0, color: 'danger' as const },
            { title: 'Comments Replied', value: k.aiReplies ?? 0, color: 'cyan' as const },
            { title: 'New Leads', value: k.newLeads ?? 0, color: 'cyan' as const },
          ];
          return (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              {cards.map((c) => (
                <KpiCard key={c.title} title={c.title} value={c.value} chartColor={c.color} visualization="none" />
              ))}
            </div>
          );
        })()}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[900px]">
            <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)] bg-[var(--bg-inset)]">
              <tr>
                <th className="py-2.5 px-3 font-medium">Page</th>
                <th className="py-2.5 px-3 font-medium">Master</th>
                {CAPABILITIES.map(([key, label]) => (
                  <th key={key} className="py-2.5 px-2 font-medium text-center">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {pageCaps.map((p) => {
                const caps = capsOf(p);
                return (
                  <tr key={p.id} className="hover:bg-[var(--bg-hover)]/40">
                    <td className="py-2.5 px-3 text-[var(--text-primary)] font-medium">
                      <div>{p.page_name}</div>
                      <div className="flex items-center gap-1.5 mt-1">
                        <select
                          aria-label={`${p.page_name} comment automation mode`}
                          value={p.engagement_comment_mode || 'HYBRID'}
                          onChange={(e) => setEngagementMode(p, 'engagementCommentMode', e.target.value)}
                          className="app-input px-1.5 py-0.5 rounded text-[10px]"
                        >
                          <option value="MANUAL">Comments: Manual</option>
                          <option value="HYBRID">Comments: Hybrid</option>
                          <option value="AUTOMATIC">Comments: Auto</option>
                        </select>
                        <select
                          aria-label={`${p.page_name} messenger automation mode`}
                          value={p.engagement_messenger_mode || 'HYBRID'}
                          onChange={(e) => setEngagementMode(p, 'engagementMessengerMode', e.target.value)}
                          className="app-input px-1.5 py-0.5 rounded text-[10px]"
                        >
                          <option value="MANUAL">DMs: Manual</option>
                          <option value="HYBRID">DMs: Hybrid</option>
                          <option value="AUTOMATIC">DMs: Auto</option>
                        </select>
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => togglePageMaster(p, !p.autopilot_enabled)}
                        className={`px-2 py-1 rounded text-[10px] font-medium cursor-pointer ${
                          p.autopilot_enabled ? 'btn-accent-subtle' : 'btn-secondary text-[var(--text-muted)]'
                        }`}
                      >
                        {p.autopilot_enabled ? 'ON' : 'OFF'}
                      </button>
                    </td>
                    {CAPABILITIES.map(([cap]) => (
                      <td key={cap} className="py-2.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => toggleCapability(p, cap, !(caps[cap] ?? true))}
                          className={`size-6 rounded text-[10px] font-bold cursor-pointer ${
                            (caps[cap] ?? true) ? 'btn-accent-subtle' : 'btn-secondary text-[var(--text-muted)]'
                          }`}
                        >
                          {(caps[cap] ?? true) ? '✓' : '·'}
                        </button>
                      </td>
                    ))}
                  </tr>
                );
              })}
              {pageCaps.length === 0 && (
                <tr>
                  <td colSpan={12} className="py-6 text-center text-[var(--text-muted)]">
                    No Pages connected yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Job Queue */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)] text-balance">Background Job Queue</h2>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5 text-pretty">Persistent jobs processed by the local worker</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Job Page"
              value={jobPageId}
              onChange={(e) => setJobPageId(e.target.value)}
              className="app-input px-3 py-1.5 rounded-lg text-xs"
            >
              {pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.page_name}
                </option>
              ))}
            </select>
            <select
              aria-label="Job Type"
              value={jobType}
              onChange={(e) => setJobType(e.target.value)}
              className="app-input px-3 py-1.5 rounded-lg text-xs"
            >
              <option value="TREND_DISCOVERY">TREND_DISCOVERY</option>
              <option value="DAILY_CONTENT_GENERATION">DAILY_CONTENT_GENERATION</option>
              <option value="WEEKLY_STRATEGY_REPORT">WEEKLY_STRATEGY_REPORT</option>
              <option value="TOKEN_EXPIRY_CHECK">TOKEN_EXPIRY_CHECK</option>
            </select>
            <button
              type="button"
              onClick={async () => {
                await api.post('/api/automation/jobs/enqueue', { pageId: jobPageId || null, jobType });
                await load();
              }}
              className="btn-primary px-3 py-1.5 rounded-lg text-xs cursor-pointer"
            >
              Enqueue Job
            </button>
            <button
              type="button"
              onClick={async () => {
                await api.post('/api/automation/jobs/run-tick');
                await load();
              }}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
            >
              <Play className="size-3.5 text-[var(--accent-cyan)]" />
              <span>Run Tick</span>
            </button>
          </div>
        </div>
      </div>

      <div className="surface-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)] bg-[var(--bg-inset)]">
              <tr>
                <th className="py-3 px-5 font-medium">Job Type</th>
                <th className="py-3 px-4 font-medium">Page</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Attempts</th>
                <th className="py-3 px-4 font-medium">Updated</th>
                <th className="py-3 px-5 text-right font-medium">Control</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {(data?.jobs ?? []).map((j: any) => {
                const statusStyle =
                  j.status === 'COMPLETED' ? 'text-[var(--status-success-text)] bg-[var(--status-success)]/10'
                  : j.status === 'FAILED' || j.status === 'DEAD_LETTER' ? 'text-[var(--status-error-text)] bg-[var(--status-error)]/10'
                  : j.status === 'RUNNING' ? 'text-[var(--accent-cyan)] bg-[var(--accent-cyan)]/10'
                  : 'text-[var(--status-warning-text)] bg-[var(--status-warning)]/10';
                return (
                <tr key={j.id} className="hover:bg-[var(--bg-hover)]/40">
                  <td className="py-3 px-5 font-mono text-[var(--accent-cyan)]">{j.job_type}</td>
                  <td className="py-3 px-4 text-[var(--text-secondary)]">{j.page_name || 'Workspace'}</td>
                  <td className="py-3 px-4">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${statusStyle}`}>{j.status}</span>
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-[var(--text-muted)]">
                    {j.attempts}/{j.max_attempts}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-[var(--text-muted)]">{j.updated_at}</td>
                  <td className="py-3 px-5 text-right space-x-2">
                    {(j.status === 'PENDING' || j.status === 'RETRY_PENDING') && (
                      <button
                        type="button"
                        aria-label="Cancel job"
                        onClick={async () => {
                          await api.post(`/api/automation/jobs/${j.id}/cancel`);
                          await load();
                        }}
                        className="text-[var(--text-muted)] hover:text-[var(--status-error-text)] cursor-pointer"
                      >
                        <XCircle className="size-4 inline" />
                      </button>
                    )}
                    {(j.status === 'FAILED' || j.status === 'DEAD_LETTER' || j.status === 'CANCELLED') && (
                      <button
                        type="button"
                        aria-label="Retry job"
                        onClick={async () => {
                          await api.post(`/api/automation/jobs/${j.id}/retry`);
                          await load();
                        }}
                        className="text-[var(--text-muted)] hover:text-[var(--accent-cyan)] cursor-pointer"
                      >
                        <RefreshCw className="size-4 inline" />
                      </button>
                    )}
                  </td>
                </tr>
                );
              })}
              {(data?.jobs ?? []).length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                    Job queue is idle.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Visual Workflow Builder */}
      <div className="surface-card rounded-2xl p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="size-9 rounded-lg bg-[var(--accent-teal)]/10 border border-[var(--accent-teal)]/20 flex items-center justify-center">
            <GitBranch className="size-4 text-[var(--accent-teal)]" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)] text-balance">Workflow Automation Builder</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 text-pretty">
              Trigger → Condition → AI Analysis → Approval Gate → Action (includes Dry-Run simulator, daily cap, and loop guard).
            </p>
          </div>
        </div>

        {wfMsg && (
          <div className="px-4 py-2.5 rounded-xl banner-info text-xs">
            {wfMsg}
          </div>
        )}

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setWfMsg(null);
            try {
              await api.post('/api/workflows', {
                pageId: wfForm.pageId || null,
                name: wfForm.name || 'Smart Guardrail Workflow',
                triggerType: wfForm.triggerType,
                conditions: [
                  { field: wfForm.condField, operator: 'gte', value: Number(wfForm.condValue || 0) },
                ],
                aiAnalysisPrompt: wfForm.aiAnalysisPrompt,
                requiresApproval: wfForm.requiresApproval,
                actionType: wfForm.actionType,
                maxExecutionsPerDay: Number(wfForm.maxExecutionsPerDay || 10),
              });
              setWfForm({ ...wfForm, name: '', aiAnalysisPrompt: '' });
              setWfMsg('Workflow saved with safety gates and daily execution cap.');
              await load();
            } catch (err: any) {
              setWfMsg(err.message);
            }
          }}
          className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end text-xs"
        >
          <div className="md:col-span-2">
            <label className="block text-[var(--text-secondary)] mb-1">1. Workflow Name &amp; Page</label>
            <div className="flex gap-2">
              <input
                required
                value={wfForm.name}
                onChange={(e) => setWfForm({ ...wfForm, name: e.target.value })}
                placeholder="e.g. Auto-Draft on Queue Low"
                className="app-input flex-1 px-3 py-2 rounded-lg"
              />
              <select
                aria-label="Workflow Target Page"
                value={wfForm.pageId}
                onChange={(e) => setWfForm({ ...wfForm, pageId: e.target.value })}
                className="app-input px-2.5 py-2 rounded-lg max-w-[140px]"
              >
                <option value="">All Pages</option>
                {pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.page_name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[var(--text-secondary)] mb-1">2. Condition (≥)</label>
            <div className="flex gap-1.5">
              <select
                aria-label="Workflow condition field"
                value={wfForm.condField}
                onChange={(e) => setWfForm({ ...wfForm, condField: e.target.value })}
                className="app-input flex-1 px-2 py-2 rounded-lg"
              >
                <option value="unanswered_comments">Unanswered Comments</option>
                <option value="open_leads">Open Leads</option>
                <option value="pending_drafts">Pending Drafts</option>
              </select>
              <input
                type="number"
                min={0}
                value={wfForm.condValue}
                onChange={(e) => setWfForm({ ...wfForm, condValue: e.target.value })}
                className="app-input w-14 px-2 py-2 rounded-lg tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-[var(--text-secondary)] mb-1">3. AI Analysis Brief</label>
            <input
              value={wfForm.aiAnalysisPrompt}
              onChange={(e) => setWfForm({ ...wfForm, aiAnalysisPrompt: e.target.value })}
              placeholder="Topic focus if triggered..."
              className="app-input w-full px-3 py-2 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-[var(--text-secondary)] mb-1">4. Action &amp; Approval</label>
            <select
              aria-label="Workflow action type"
              value={wfForm.actionType}
              onChange={(e) => setWfForm({ ...wfForm, actionType: e.target.value })}
              className="app-input w-full px-3 py-2 rounded-lg"
            >
              <option value="SCAN_ALERTS">SCAN_ALERTS</option>
              <option value="RUN_RESEARCH">RUN_RESEARCH</option>
              <option value="GENERATE_DRAFT">GENERATE_DRAFT</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={wfForm.requiresApproval}
                onChange={(e) => setWfForm({ ...wfForm, requiresApproval: e.target.checked })}
                className="accent-[#45D9E0]"
              />
              <span>Approval</span>
            </label>
            <button
              type="submit"
              className="btn-primary px-3.5 py-2 rounded-lg cursor-pointer"
            >
              Create
            </button>
          </div>
        </form>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
          <div className="space-y-2.5 text-xs">
            <div className="font-semibold text-[var(--text-secondary)]">Configured Workflows ({wfData.workflows.length})</div>
            {wfData.workflows.map((wf) => (
              <div
                key={wf.id}
                className="surface-inset p-3.5 rounded-xl flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <div className="font-medium text-[var(--text-primary)]">{wf.name}</div>
                  <div className="text-[var(--text-muted)] mt-0.5">
                    {wf.page_name || 'All Pages'} · {wf.trigger_type} → {wf.action_type} · Cap {wf.max_executions_per_day}/day
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await api.post<any>(`/api/workflows/${wf.id}/run`, { dryRun: true });
                      setWfMsg(`Dry Run (${res.status}): ${res.actionPreview || res.details}`);
                      await load();
                    }}
                    className="btn-accent-subtle px-2.5 py-1.5 rounded-lg cursor-pointer"
                  >
                    Dry Run
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await api.post<any>(`/api/workflows/${wf.id}/run`, { dryRun: false });
                        setWfMsg(`Workflow Run (${res.status}): ${res.actionResult || res.details}`);
                        await load();
                      } catch (err: any) {
                        setWfMsg(err.message);
                      }
                    }}
                    className="btn-success px-2.5 py-1.5 rounded-lg cursor-pointer"
                  >
                    Execute
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="font-semibold text-[var(--text-secondary)]">Recent Workflow Executions ({wfData.runs.length})</div>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {wfData.runs.map((r) => (
                <div key={r.id} className="surface-inset p-3 rounded-xl">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium text-[var(--text-primary)]">{r.workflow_name}</span>
                    <span className="font-mono text-[var(--accent-cyan)]">{r.status}</span>
                  </div>
                  <div className="text-[var(--text-muted)] mt-0.5">
                    {r.is_dry_run ? 'DRY RUN · ' : ''}
                    {r.action_taken}
                  </div>
                </div>
              ))}
              {wfData.runs.length === 0 && (
                <div className="text-[var(--text-muted)] py-4">No workflow runs recorded yet.</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const IntegrationsView: React.FC<{
  api: ApiClient;
  onRefreshPages: () => Promise<void>;
}> = ({ api, onRefreshPages }) => {
  const [status, setStatus] = useState<any>(null);
  const [checkingTokens, setCheckingTokens] = useState(false);

  const load = async () => {
    const res = await api.get<any>('/api/integrations/meta/status');
    setStatus(res);
  };

  useEffect(() => {
    void load();
  }, []);

  const cfg = status?.config ?? {};
  const webhooks: Array<Record<string, any>> = status?.webhooks ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Facebook &amp; Meta Integrations</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            One-click official Meta OAuth, multi-Page selection, token health, and permission diagnostics.
          </p>
        </div>
        <button
          type="button"
          disabled={checkingTokens}
          onClick={async () => {
            setCheckingTokens(true);
            try {
              await api.post('/api/integrations/meta/check-tokens');
              await load();
            } finally {
              setCheckingTokens(false);
            }
          }}
          className="btn-secondary inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[var(--accent-cyan)] ${checkingTokens ? 'animate-spin' : ''}`} />
          <span>Verify Token Health</span>
        </button>
      </div>

      <FacebookConnectionsPanel
        api={api}
        statusData={status}
        onReloadStatus={load}
        onRefreshPages={onRefreshPages}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="surface-card rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Platform Meta Endpoint Reference</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Configured centrally via server environment secrets—no App ID or Secret entry required from users.
            </p>
          </div>
          <div className="space-y-2.5 text-xs">
            <div className="flex justify-between">
              <span className="text-[var(--text-muted)]">Platform Meta App</span>
              <span
                className={
                  cfg.configured
                    ? 'text-[var(--status-success-text)] font-medium'
                    : 'text-[var(--status-warning-text)] font-medium'
                }
              >
                {cfg.configured ? 'Configured (Live OAuth Ready)' : 'Awaiting Server Secrets'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-muted)]">Graph API Version</span>
              <span className="font-mono text-[var(--text-primary)]">{cfg.graphApiVersion || 'v21.0'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-muted)]">Webhook Verify Token</span>
              <span className={cfg.webhookVerifyTokenConfigured ? 'text-[var(--status-success-text)]' : 'text-[var(--text-muted)]'}>
                {cfg.webhookVerifyTokenConfigured ? 'Configured' : 'Not Set'}
              </span>
            </div>
            <div className="pt-2">
              <div className="text-[var(--text-muted)] mb-1">OAuth Redirect URI (Meta App Valid OAuth Redirect URIs)</div>
              <div className="surface-inset flex items-center justify-between px-3 py-2 rounded-lg font-mono text-[11px] text-[var(--accent-cyan)]">
                <span className="truncate">{cfg.oauthCallbackUrl}</span>
                <button
                  type="button"
                  aria-label="Copy OAuth Callback URL"
                  onClick={() => navigator.clipboard.writeText(cfg.oauthCallbackUrl || '')}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] ml-2 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div>
              <div className="text-[var(--text-muted)] mb-1">Webhook Callback URL</div>
              <div className="surface-inset flex items-center justify-between px-3 py-2 rounded-lg font-mono text-[11px] text-[var(--accent-teal-hover)]">
                <span className="truncate">{cfg.webhookCallbackUrl}</span>
                <button
                  type="button"
                  aria-label="Copy Webhook Callback URL"
                  onClick={() => navigator.clipboard.writeText(cfg.webhookCallbackUrl || '')}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] ml-2 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="surface-card rounded-2xl p-6 space-y-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Permission-to-Feature Matrix</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Minimum scopes requested via Meta OAuth and App Review / Business Verification requirements.
            </p>
          </div>
          <div className="divide-y divide-[var(--border-subtle)] text-xs max-h-[320px] overflow-y-auto pr-1">
            {(cfg.permissionSpecs ?? []).map((spec: any) => (
              <div key={spec.scope} className="py-2.5 flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[var(--accent-cyan)]">{spec.scope}</span>
                    {spec.optionalForBusinessWorkflows && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--bg-inset)] text-[var(--text-muted)]">
                        Optional
                      </span>
                    )}
                  </div>
                  <div className="text-[var(--text-muted)] mt-0.5">{spec.purpose}</div>
                  <div className="text-[11px] text-[var(--accent-teal-hover)] mt-0.5">Enables: {spec.enabledForFeature}</div>
                </div>
                <div className="text-right shrink-0 text-[11px] text-[var(--text-secondary)]">
                  {spec.requiresBusinessVerification
                    ? 'App Review + Business Verification'
                    : spec.requiresAppReview
                      ? 'Meta App Review'
                      : 'Standard'}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {webhooks.length > 0 && (
        <div className="surface-card rounded-2xl p-6 space-y-3">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Recent Meta Webhook Deliveries</h2>
          <div className="divide-y divide-[var(--border-subtle)] text-xs">
            {webhooks.slice(0, 8).map((w) => (
              <div key={w.id} className="py-2 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-[var(--accent-cyan)]">{w.event_object}</span>
                  <span className={w.signature_valid ? 'text-[var(--status-success-text)]' : 'text-[var(--status-warning-text)]'}>
                    {w.signature_valid ? 'Signed (HMAC-SHA256)' : 'Unsigned'}
                  </span>
                </div>
                <div className="text-[var(--text-muted)] font-mono">
                  {w.status} · {w.received_at}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

interface SettingsOverview {
  members: Array<{ id: string; email: string; fullName: string; role: string; created_at: string }>;
  notifications: Record<string, unknown> | null;
  auditLogs: Array<{ id: string; action: string; created_at: string }>;
  aiUsage: Array<{
    agent_name: string;
    model_name: string;
    calls: number;
    totalTokens: number;
    avgLatencyMs: number;
  }>;
}

export const SettingsView: React.FC<{
  api: ApiClient;
  workspace: any;
  onRefreshWorkspace: () => Promise<void>;
}> = ({ api, workspace, onRefreshWorkspace }) => {
  const [overview, setOverview] = useState<SettingsOverview | null>(null);
  const [budgetInfo, setBudgetInfo] = useState<any>(null);
  const [budgetForm, setBudgetForm] = useState({
    dailyTokenLimit: '150000',
    monthlyTokenLimit: '3000000',
    perPageDailyTokenLimit: '50000',
    enforceHardCap: false,
  });
  const [wsForm, setWsForm] = useState({
    name: workspace?.name || '',
    timezone: workspace?.timezone || 'America/Los_Angeles',
    geminiModel: workspace?.geminiModel || 'gemini-4-hydrogen',
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'general' | 'ai' | 'budgets' | 'security'>('general');

  const load = async () => {
    const [res, bRes] = await Promise.all([
      api.get<SettingsOverview>('/api/settings/overview'),
      api.get<any>('/api/settings/ai-budgets'),
    ]);
    setOverview(res);
    setBudgetInfo(bRes);
    if (bRes?.budget) {
      setBudgetForm({
        dailyTokenLimit: String(bRes.budget.daily_token_limit ?? 150000),
        monthlyTokenLimit: String(bRes.budget.monthly_token_limit ?? 3000000),
        perPageDailyTokenLimit: String(bRes.budget.per_page_daily_token_limit ?? 50000),
        enforceHardCap: Boolean(bRes.budget.enforce_hard_cap),
      });
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.patch('/api/settings/workspace', wsForm);
    await onRefreshWorkspace();
    setMsg('Workspace settings updated.');
  };

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.patch('/api/settings/ai-budgets', {
      dailyTokenLimit: Number(budgetForm.dailyTokenLimit),
      monthlyTokenLimit: Number(budgetForm.monthlyTokenLimit),
      perPageDailyTokenLimit: Number(budgetForm.perPageDailyTokenLimit),
      enforceHardCap: budgetForm.enforceHardCap,
    });
    await load();
    setMsg('AI token & cost budget thresholds saved.');
  };

  const todayTokens = Number(budgetInfo?.usage?.todayTokens ?? 0);
  const monthTokens = Number(budgetInfo?.usage?.monthTokens ?? 0);
  const dailyLimit = Math.max(1000, Number(budgetForm.dailyTokenLimit || 150000));
  const monthlyLimit = Math.max(10000, Number(budgetForm.monthlyTokenLimit || 3000000));
  const dailyPct = Math.min(100, Math.round((todayTokens / dailyLimit) * 100));
  const monthlyPct = Math.min(100, Math.round((monthTokens / monthlyLimit) * 100));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Workspace Settings &amp; Governance</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Workspace profile, AI providers, token budgets, and security audit logs.
          </p>
        </div>
        <a
          href={resolveApiUrl('/api/settings/backup')}
          className="btn-secondary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs"
          onClick={async (e) => {
            e.preventDefault();
            const raw = await api.get<string>('/api/settings/backup');
            const blob = new Blob([raw], { type: 'application/octet-stream' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'meridian-backup.db';
            a.click();
            URL.revokeObjectURL(url);
          }}
        >
          <Download className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
          <span>Download DB Backup</span>
        </a>
      </div>

      {msg && (
        <div className="px-4 py-2.5 rounded-xl banner-info text-xs">
          {msg}
        </div>
      )}

      {/* Section tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[var(--border-subtle)] pb-2">
        {(
          [
            ['general', 'General'],
            ['ai', 'AI Providers'],
            ['budgets', 'Budgets & Usage'],
            ['security', 'Security & Data'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === key
                ? 'bg-[var(--color-accent)]/15 text-[var(--color-accent)] border border-[var(--color-accent)]/30'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'general' && (
        <div className="space-y-6">
          <div className="surface-card rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Appearance &amp; Theme</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Choose between the default Cyan + Teal dark theme, Facebook-inspired Light theme, or System preference.
              </p>
            </div>
            <ThemeSwitcher />
          </div>

          <form onSubmit={handleSaveWorkspace} className="surface-card rounded-2xl p-6 grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Workspace Name</label>
              <input
                value={wsForm.name}
                onChange={(e) => setWsForm({ ...wsForm, name: e.target.value })}
                className="app-input w-full px-3 py-2 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Default Timezone</label>
              <input
                value={wsForm.timezone}
                onChange={(e) => setWsForm({ ...wsForm, timezone: e.target.value })}
                className="app-input w-full px-3 py-2 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Fallback Workspace Model</label>
              <select
                value={wsForm.geminiModel}
                onChange={(e) => setWsForm({ ...wsForm, geminiModel: e.target.value })}
                className="app-input w-full px-3 py-2 rounded-lg text-sm"
              >
                <option value="gemini-4-hydrogen">gemini-4-hydrogen (Balanced)</option>
                <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Fast)</option>
                <option value="gemini-4-neon">gemini-4-neon (Advanced Reasoning)</option>
                <option value="gemini-4-argon">gemini-4-argon (Deep Strategy)</option>
                <option value="gemini-4-carbon">gemini-4-carbon (Executive Analytical)</option>
              </select>
            </div>
            <div className="flex items-center justify-between gap-3">
              <button
                type="submit"
                className="btn-primary px-4 py-2 rounded-lg text-xs cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>

          <div className="surface-card rounded-2xl p-6">
            <h2 className="text-base font-semibold text-[var(--text-primary)] mb-3">Team Members</h2>
            <div className="space-y-2 text-xs">
              {(overview?.members ?? []).map((m) => (
                <div key={m.id} className="flex items-center justify-between py-2 border-b border-[var(--border-subtle)] gap-3">
                  <div className="min-w-0">
                    <p className="text-[var(--text-primary)] font-medium truncate">{m.fullName || m.email}</p>
                    <p className="text-[var(--text-muted)] truncate">{m.email}</p>
                  </div>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded-full border border-[var(--border-color)] text-[var(--text-muted)] uppercase shrink-0">
                    {m.role}
                  </span>
                </div>
              ))}
              {(overview?.members ?? []).length === 0 && (
                <p className="text-[var(--text-muted)] py-4">No members found.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'ai' && (
        <div className="space-y-6">
          <AppleIntelligenceSettingsCard api={api} onChanged={onRefreshWorkspace} />
          <GeminiProviderSettingsCard api={api} onStatusChanged={onRefreshWorkspace} />
        </div>
      )}

      {activeTab === 'budgets' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveBudget} className="surface-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">AI Token &amp; Cost Budgets</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Monitor daily/monthly workspace consumption and enforce hard caps across Gemini agents.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={budgetForm.enforceHardCap}
              onChange={(e) => setBudgetForm({ ...budgetForm, enforceHardCap: e.target.checked })}
              className="accent-[#45D9E0]"
            />
            <span>Enforce Hard Cap (block AI calls when exceeded)</span>
          </label>
        </div>

        {(() => {
          const aiUsageRows: SettingsOverview['aiUsage'] = overview?.aiUsage ?? [];
          const totalAgentCalls = aiUsageRows.reduce((s, r) => s + Number(r.calls || 0), 0);
          const avgLatencyMs =
            totalAgentCalls > 0
              ? Math.round(
                  aiUsageRows.reduce((s, r) => s + Number(r.avgLatencyMs || 0) * Number(r.calls || 0), 0) /
                    totalAgentCalls
                )
              : 0;
          const agentCallsSeries: KpiSeriesPoint[] = aiUsageRows.map((u) => ({
            label: u.agent_name,
            value: Number(u.calls || 0),
          }));

          return (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 items-stretch">
              <KpiCard
                title="Today's Token Usage"
                value={todayTokens}
                tone={dailyPct >= 90 ? 'danger' : 'default'}
                visualization="progress"
                progress={{ value: todayTokens, max: dailyLimit, label: 'Daily cap' }}
                comparisonLabel={`Limit ${dailyLimit.toLocaleString()}`}
                chartColor={dailyPct >= 90 ? 'danger' : 'cyan'}
              />
              <KpiCard
                title="Monthly Token Usage"
                value={monthTokens}
                tone={monthlyPct >= 90 ? 'danger' : 'default'}
                visualization="progress"
                progress={{ value: monthTokens, max: monthlyLimit, label: 'Monthly cap' }}
                comparisonLabel={`Limit ${monthlyLimit.toLocaleString()}`}
                chartColor={monthlyPct >= 90 ? 'danger' : 'teal'}
              />
              <KpiCard
                title="Agent Executions"
                value={totalAgentCalls}
                visualization={agentCallsSeries.length >= 2 ? 'bar' : 'none'}
                series={agentCallsSeries}
                comparisonLabel={`${aiUsageRows.length} active agent(s)`}
                chartColor="cyan"
              />
              <KpiCard
                title="Avg AI Latency"
                value={avgLatencyMs}
                unit="ms"
                visualization={agentCallsSeries.length >= 2 ? 'bar' : 'none'}
                series={aiUsageRows.map((u) => ({ label: u.agent_name, value: Number(u.avgLatencyMs || 0) }))}
                comparisonLabel={totalAgentCalls > 0 ? 'Weighted mean' : 'No calls recorded'}
                chartColor="teal"
              />
            </div>
          );
        })()}

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end text-xs">
          <div>
            <label className="block text-[var(--text-secondary)] mb-1">Daily Workspace Token Limit</label>
            <input
              type="number"
              min={1000}
              value={budgetForm.dailyTokenLimit}
              onChange={(e) => setBudgetForm({ ...budgetForm, dailyTokenLimit: e.target.value })}
              className="app-input w-full px-3 py-2 rounded-lg tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[var(--text-secondary)] mb-1">Monthly Workspace Token Limit</label>
            <input
              type="number"
              min={10000}
              value={budgetForm.monthlyTokenLimit}
              onChange={(e) => setBudgetForm({ ...budgetForm, monthlyTokenLimit: e.target.value })}
              className="app-input w-full px-3 py-2 rounded-lg tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[var(--text-secondary)] mb-1">Per-Page Daily Token Cap</label>
            <input
              type="number"
              min={500}
              value={budgetForm.perPageDailyTokenLimit}
              onChange={(e) => setBudgetForm({ ...budgetForm, perPageDailyTokenLimit: e.target.value })}
              className="app-input w-full px-3 py-2 rounded-lg tabular-nums"
            />
          </div>
          <button
            type="submit"
            className="btn-primary px-4 py-2 rounded-lg cursor-pointer"
          >
            Save Budget Rules
          </button>
        </div>
          </form>
        </div>
      )}

      {activeTab === 'security' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="surface-card rounded-2xl p-6">
          <h2 className="text-base font-semibold text-[var(--text-primary)] mb-3">AI Usage &amp; Token Tracking</h2>
          <div className="space-y-2 text-xs">
            {(overview?.aiUsage ?? []).map((u, i: number) => (
              <div key={i} className="flex justify-between py-2 border-b border-[var(--border-subtle)] gap-3">
                <span className="text-[var(--text-primary)] font-mono">{u.agent_name}</span>
                <span className="flex items-center gap-2 text-[var(--text-muted)] tabular-nums">
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                      u.model_name === 'apple-foundation'
                        ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10'
                        : 'text-[var(--accent-cyan)] border-[var(--border-selected)] bg-[var(--bg-selected)]'
                    }`}
                  >
                    {u.model_name === 'apple-foundation' ? 'ON-DEVICE' : 'GEMINI'}
                  </span>
                  {u.calls} calls · {u.totalTokens} tokens · {u.avgLatencyMs}ms
                </span>
              </div>
            ))}
            {(overview?.aiUsage ?? []).length === 0 && (
              <p className="text-[var(--text-muted)] py-4">No AI agent executions logged yet.</p>
            )}
          </div>
        </div>

        <div className="surface-card rounded-2xl p-6">
          <h2 className="text-base font-semibold text-[var(--text-primary)] mb-3">Security Audit Trail</h2>
          <div className="space-y-2 text-xs max-h-72 overflow-y-auto">
            {(overview?.auditLogs ?? []).map((a) => (
              <div key={a.id} className="flex justify-between py-2 border-b border-[var(--border-subtle)] gap-3">
                <span className="font-mono text-[var(--accent-cyan)]">{a.action}</span>
                <span className="text-[var(--text-muted)] font-mono tabular-nums shrink-0">{a.created_at}</span>
              </div>
            ))}
          </div>
        </div>
        </div>
      )}
    </div>
  );
};

export const AudienceIntelligenceCard: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
}> = ({ api, pages, selectedPageId }) => {
  const [pageId, setPageId] = useState(selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '');
  const [snapshots, setSnapshots] = useState<Array<Record<string, any>>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedPageId !== 'all') setPageId(selectedPageId);
    else if (!pageId && pages[0]?.id) setPageId(pages[0].id);
  }, [selectedPageId, pages]);

  const load = async () => {
    if (!pageId) return;
    try {
      const res = await api.get<{ snapshots: Array<Record<string, any>> }>(`/api/pages/${pageId}/audience`);
      setSnapshots(res.snapshots || []);
      setError(null);
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    void load();
  }, [pageId]);

  const analyze = async () => {
    if (!pageId) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/pages/${pageId}/audience/analyze`, {});
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const latest = snapshots[0];
  const metrics = latest ? JSON.parse(latest.metrics_json || '{}') : null;
  const segments = latest ? JSON.parse(latest.segments_json || '[]') : [];
  const insights = latest ? JSON.parse(latest.insights_json || '[]') : [];

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Audience Intelligence</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            30-day snapshot built from real comments, leads and post engagement — no estimated metrics.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Audience Page Filter"
            value={pageId}
            onChange={(e) => setPageId(e.target.value)}
            className="app-input px-3 py-1.5 rounded-lg text-xs"
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>{p.page_name}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void analyze()}
            disabled={busy || !pageId}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-medium hover:border-[var(--color-accent)]/40 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            {busy ? 'Analyzing…' : 'Analyze Now'}
          </button>
        </div>
      </div>

      {error && <div className="banner-error text-xs px-3 py-2 rounded-lg">{error}</div>}

      {!latest && !error && (
        <p className="text-xs text-[var(--text-muted)]">
          No snapshot yet — snapshots are generated weekly for autopilot pages, or click Analyze Now.
        </p>
      )}

      {latest && metrics && (
        <>
          <div className="text-[11px] text-[var(--text-muted)] font-mono">
            {latest.period_start} → {latest.period_end}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              ['Comments', metrics.commentsTotal],
              ['Leads', metrics.leadsTotal],
              ['Posts', metrics.postsPublished],
              ['Unanswered', metrics.unansweredComments],
            ].map(([label, val]) => (
              <div key={label as string} className="surface-inset rounded-lg p-3">
                <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">{val ?? 0}</div>
                <div className="text-[11px] text-[var(--text-muted)]">{label}</div>
              </div>
            ))}
          </div>
          {metrics.avgEngagementPerPost != null && (
            <p className="text-xs text-[var(--text-muted)]">
              Avg engagement per post (likes+comments+shares): <span className="text-[var(--text-primary)] font-medium">{metrics.avgEngagementPerPost}</span>
            </p>
          )}
          {segments.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-[var(--text-secondary)] mb-2">Detected Segments</h3>
              <div className="flex flex-wrap gap-2">
                {segments.map((s: any) => (
                  <span key={s.name} className="text-[11px] px-2.5 py-1 rounded-full border border-[var(--border-color)] text-[var(--text-secondary)]">
                    {s.name.replace(/_/g, ' ')} · {s.count}
                  </span>
                ))}
              </div>
            </div>
          )}
          {insights.length > 0 && (
            <div className="space-y-1">
              {insights.map((ins: string, i: number) => (
                <p key={i} className="text-xs text-[var(--text-secondary)] flex items-start gap-1.5">
                  <span className="text-[var(--color-accent)]">•</span> {ins}
                </p>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export const BackupManagerCard: React.FC<{ api: ApiClient }> = ({ api }) => {
  const [backups, setBackups] = useState<Array<Record<string, any>>>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await api.get<{ backups: Array<Record<string, any>> }>('/api/settings/backups');
      setBackups(res.backups || []);
    } catch { setBackups([]); }
  };
  useEffect(() => { void load(); }, []);

  const act = async (id: string | null, fn: () => Promise<any>, label: string) => {
    setBusy(label);
    setMsg(null);
    try {
      const res = await fn();
      setMsg(res?.detail || res?.ok === false ? (res?.detail || 'Failed') : `${label} complete.`);
      await load();
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Backup &amp; Data</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Local SQLite backups in <code>data/backups</code> — auto-created daily, keeps last 14.
          </p>
        </div>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void act(null, () => api.post('/api/settings/backups', {}), 'Creating backup')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-xs font-medium hover:opacity-90 disabled:opacity-50"
        >
          {busy === 'Creating backup' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
          Backup Now
        </button>
      </div>
      {msg && <div className="banner-info text-xs px-3 py-2 rounded-lg">{msg}</div>}
      <div className="space-y-2 max-h-64 overflow-y-auto">
        {backups.length === 0 && <p className="text-xs text-[var(--text-muted)]">No backups yet.</p>}
        {backups.map((b) => (
          <div key={b.id} className="flex items-center justify-between gap-3 surface-inset rounded-lg px-3 py-2 text-xs">
            <div className="min-w-0">
              <div className="font-mono text-[var(--text-primary)] truncate">{b.file_path?.split('/').pop()}</div>
              <div className="text-[var(--text-muted)]">
                {(b.file_size / 1024).toFixed(0)} KB · {b.created_at}
                {b.integrity_ok === 1 && ' · ✓ verified'}
                {b.integrity_ok === 0 && ' · ✗ failed check'}
                {b.status !== 'OK' && ` · ${b.status}`}
              </div>
            </div>
            <div className="flex gap-1.5 shrink-0">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void act(b.id, () => api.post(`/api/settings/backups/${b.id}/verify`, {}), 'Verifying')}
                className="px-2 py-1 rounded border border-[var(--border-color)] text-[10px] hover:border-[var(--color-accent)]/40"
              >Verify</button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  if (window.confirm('Restore this backup? A safety copy of the current DB will be saved first. The app should be restarted afterwards.')) {
                    void act(b.id, () => api.post(`/api/settings/backups/${b.id}/restore`, {}), 'Restoring');
                  }
                }}
                className="px-2 py-1 rounded border border-amber-500/40 text-amber-400 text-[10px] hover:bg-amber-500/10"
              >Restore</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export const DailyBriefingCard: React.FC<{ api: ApiClient; pages: PageSummary[]; selectedPageId: string }> = ({
  api,
  pages,
  selectedPageId,
}) => {
  const [briefings, setBriefings] = useState<Array<Record<string, any>>>([]);
  const [pageId, setPageId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = async () => {
    try {
      const q = pageId ? `?pageId=${pageId}` : '';
      const res = await api.get<{ briefings: Array<Record<string, any>> }>(`/api/briefings${q}`);
      setBriefings(res.briefings || []);
      setError(null);
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    void load();
  }, [pageId]);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/briefings/generate', pageId ? { pageId } : {});
      await load();
      // Best-effort OS notification — works in browsers; silently skipped in
      // Tauri webview until the notification plugin is added.
      try {
        if (typeof Notification !== 'undefined') {
          if (Notification.permission === 'default') await Notification.requestPermission();
          if (Notification.permission === 'granted') {
            const latest = briefings[0];
            new Notification('Meridian Daily Briefing', {
              body: latest?.summary_text?.slice(0, 140) || 'Your daily marketing briefing is ready.',
            });
          }
        }
      } catch { /* notifications are best-effort */ }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const latest = briefings[0];
  const payload = latest ? JSON.parse(latest.payload_json || '{}') : null;

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Daily AI Briefing</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Yesterday's performance, leads, approvals and recommended actions — generated daily.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Briefing Page Filter"
            value={pageId}
            onChange={(e) => setPageId(e.target.value)}
            className="app-input px-3 py-1.5 rounded-lg text-xs"
          >
            <option value="">All Pages</option>
            {pages.map((p) => (
              <option key={p.id} value={p.id}>{p.page_name}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void generate()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-xs font-medium hover:opacity-90 disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {busy ? 'Generating…' : 'Generate'}
          </button>
        </div>
      </div>

      {error && <div className="banner-error text-xs px-3 py-2 rounded-lg">{error}</div>}

      {!latest && !error && (
        <p className="text-xs text-[var(--text-muted)]">
          No briefings yet — one is generated automatically each day, or click Generate.
        </p>
      )}

      {latest && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono text-[var(--text-muted)]">{latest.briefing_date}</span>
            {briefings.length > 1 && (
              <button type="button" onClick={() => setOpenId(openId === latest.id ? null : latest.id)} className="text-[11px] text-[var(--color-accent)]">
                {openId === latest.id ? 'Hide history' : `History (${briefings.length})`}
              </button>
            )}
          </div>
          <p className="text-sm text-[var(--text-primary)]">{latest.summary_text}</p>
          {payload?.highlights?.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-[var(--text-secondary)] mb-1">Highlights</h3>
              <ul className="space-y-1">
                {payload.highlights.map((h: string, i: number) => (
                  <li key={i} className="text-xs text-[var(--text-secondary)] flex gap-1.5"><span className="text-[var(--color-accent)]">•</span>{h}</li>
                ))}
              </ul>
            </div>
          )}
          {payload?.recommendedActions?.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-[var(--text-secondary)] mb-1">Recommended today</h3>
              <ul className="space-y-1">
                {payload.recommendedActions.map((a: string, i: number) => (
                  <li key={i} className="text-xs text-[var(--text-secondary)] flex gap-1.5"><span className="text-emerald-400">→</span>{a}</li>
                ))}
              </ul>
            </div>
          )}
          {payload?.warnings?.length > 0 && (
            <div className="banner-error text-xs px-3 py-2 rounded-lg">
              {payload.warnings.map((w: string, i: number) => <div key={i}>⚠ {w}</div>)}
            </div>
          )}
          {openId === latest.id && (
            <div className="space-y-1 pt-2 border-t border-[var(--border-subtle)]">
              {briefings.slice(1).map((b) => (
                <div key={b.id} className="text-xs text-[var(--text-muted)] flex justify-between">
                  <span>{b.briefing_date}</span><span className="truncate ml-3">{b.summary_text?.slice(0, 80)}…</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const AutomationHealthCard: React.FC<{ api: ApiClient }> = ({ api }) => {
  const [health, setHealth] = useState<{ stuck: any[]; failures: any[]; byType: any[]; nextRun: any[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await api.get<any>('/api/automation/health');
      setHealth(res);
      setError(null);
    } catch (err: any) {
      setError(err.message);
    }
  };
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 60_000);
    return () => clearInterval(t);
  }, []);

  const retry = async (jobId: string) => {
    try {
      await api.post(`/api/automation/jobs/${jobId}/retry`, {});
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const problemCount = (health?.stuck?.length || 0) + (health?.failures?.length || 0);

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Automation Health</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Stuck jobs, failures and upcoming runs — local worker only runs while this app is open.
          </p>
        </div>
        <button type="button" onClick={() => void load()} className="text-xs text-[var(--color-accent)]">Refresh</button>
      </div>
      {error && <div className="banner-error text-xs px-3 py-2 rounded-lg">{error}</div>}
      {!health && !error && <p className="text-xs text-[var(--text-muted)]">Loading…</p>}
      {health && (
        <>
          {problemCount === 0 ? (
            <p className="text-xs text-emerald-400 flex items-center gap-1.5"><Check className="w-3.5 h-3.5" /> No stuck or failed jobs.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {health.stuck.map((j) => (
                <div key={j.id} className="surface-inset rounded-lg px-3 py-2 text-xs flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-amber-400">{j.job_type}</span>
                    <span className="text-[var(--text-muted)]"> — stuck RUNNING since {j.updated_at} (attempt {j.attempts})</span>
                  </div>
                  <button type="button" onClick={() => void retry(j.id)} className="px-2 py-1 rounded border border-[var(--border-color)] text-[10px] hover:border-[var(--color-accent)]/40 shrink-0">Retry</button>
                </div>
              ))}
              {health.failures.map((j) => (
                <div key={j.id} className="surface-inset rounded-lg px-3 py-2 text-xs flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-red-400">{j.job_type}</span>
                    <span className="text-[var(--text-muted)]"> — {j.status} ({j.attempts}/{j.max_attempts}) · {j.updated_at}</span>
                    {j.last_error && <div className="text-[var(--text-muted)] truncate mt-0.5">{j.last_error}</div>}
                  </div>
                  {j.status !== 'DEAD_LETTER' && (
                    <button type="button" onClick={() => void retry(j.id)} className="px-2 py-1 rounded border border-[var(--border-color)] text-[10px] hover:border-[var(--color-accent)]/40 shrink-0">Retry</button>
                  )}
                </div>
              ))}
            </div>
          )}
          {health.nextRun.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-[var(--text-secondary)] mb-1">Upcoming</h3>
              <div className="flex flex-wrap gap-1.5">
                {health.nextRun.map((r: any) => (
                  <span key={r.job_type} className="text-[10px] px-2 py-0.5 rounded-full border border-[var(--border-color)] text-[var(--text-muted)] font-mono">
                    {r.job_type} @ {String(r.next_run || '').slice(0, 16)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export const GrowthForecastCard: React.FC<{ api: ApiClient; pages: PageSummary[]; selectedPageId: string }> = ({
  api,
  pages,
  selectedPageId,
}) => {
  const [pageId, setPageId] = useState(selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '');
  const [forecasts, setForecasts] = useState<Array<Record<string, any>>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedPageId !== 'all') setPageId(selectedPageId);
    else if (!pageId && pages[0]?.id) setPageId(pages[0].id);
  }, [selectedPageId, pages]);

  const load = async () => {
    if (!pageId) return;
    try {
      const res = await api.get<{ forecasts: Array<Record<string, any>> }>(`/api/pages/${pageId}/growth-forecast`);
      setForecasts(res.forecasts || []);
      setError(null);
    } catch (err: any) {
      setError(err.message);
    }
  };
  useEffect(() => {
    void load();
  }, [pageId]);

  const run = async () => {
    if (!pageId) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/pages/${pageId}/growth-forecast`, { horizonDays: 30 });
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const latest = forecasts[0];
  const fc = latest ? JSON.parse(latest.forecast_json || '{}') : null;

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Growth Predictor</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Linear trend forecast from synced Page Insights — estimates only, never guarantees.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Forecast Page Filter"
            value={pageId}
            onChange={(e) => setPageId(e.target.value)}
            className="app-input px-3 py-1.5 rounded-lg text-xs"
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>{p.page_name}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void run()}
            disabled={busy || !pageId}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-medium hover:border-[var(--color-accent)]/40 disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <TrendingUp className="w-3.5 h-3.5" />}
            {busy ? 'Forecasting…' : 'Run Forecast'}
          </button>
        </div>
      </div>

      {error && <div className="banner-error text-xs px-3 py-2 rounded-lg">{error}</div>}

      {!latest && !error && (
        <p className="text-xs text-[var(--text-muted)]">
          No forecast yet — requires 14+ days of Page Insights. Sync insights on the Page first, then Run Forecast.
        </p>
      )}

      {fc && (
        <>
          {fc.status === 'INSUFFICIENT_DATA' ? (
            <div className="banner-info text-xs px-3 py-2 rounded-lg">
              Insufficient data — {fc.dataPoints} day(s) of Page Insights found, need {14}. {fc.assumptions?.[0]}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {fc.engagementTrend && (
                  <div className="surface-inset rounded-lg p-3">
                    <div className="text-xs text-[var(--text-muted)] mb-1">Engagement trend</div>
                    <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                      {fc.engagementTrend.dailyChange >= 0 ? '+' : ''}{fc.engagementTrend.dailyChange}/day
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Next 7d forecast: {fc.engagementTrend.forecastNext7.join(' → ')} · confidence: {fc.engagementTrend.confidence}
                    </div>
                  </div>
                )}
                {fc.followerTrend && (
                  <div className="surface-inset rounded-lg p-3">
                    <div className="text-xs text-[var(--text-muted)] mb-1">Followers (30d)</div>
                    <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                      ~{Math.round(fc.followerTrend.forecastNext30).toLocaleString()}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {fc.followerTrend.dailyChange >= 0 ? '+' : ''}{fc.followerTrend.dailyChange}/day · confidence: {fc.followerTrend.confidence}
                    </div>
                  </div>
                )}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] space-y-0.5">
                {fc.assumptions?.map((a: string, i: number) => <div key={i}>• {a}</div>)}
                <div className="italic pt-1">{fc.disclaimer}</div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

export const SocialListeningCard: React.FC<{ api: ApiClient; pages: PageSummary[]; selectedPageId: string }> = ({
  api,
  pages,
  selectedPageId,
}) => {
  const [pageId, setPageId] = useState(selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '');
  const [keywords, setKeywords] = useState<Array<Record<string, any>>>([]);
  const [hits, setHits] = useState<Array<Record<string, any>>>([]);
  const [newKw, setNewKw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedPageId !== 'all') setPageId(selectedPageId);
    else if (!pageId && pages[0]?.id) setPageId(pages[0].id);
  }, [selectedPageId, pages]);

  const load = async () => {
    if (!pageId) return;
    try {
      const res = await api.get<{ keywords: any[]; hits: any[] }>(`/api/pages/${pageId}/listening`);
      setKeywords(res.keywords || []);
      setHits(res.hits || []);
      setError(null);
    } catch (err: any) {
      setError(err.message);
    }
  };
  useEffect(() => {
    void load();
  }, [pageId]);

  const addKeyword = async () => {
    if (!pageId || !newKw.trim()) return;
    try {
      await api.post(`/api/pages/${pageId}/listening/keywords`, { keyword: newKw.trim() });
      setNewKw('');
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const removeKeyword = async (id: string) => {
    try {
      await api.del(`/api/listening/keywords/${id}`);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const scan = async () => {
    if (!pageId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ hits: number; scanned: number }>(`/api/pages/${pageId}/listening/scan`, {});
      setError(null);
      await load();
      if (res.scanned === 0) setError('No active RSS research sources configured for this Page.');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Social Listening</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Monitors your configured RSS research sources for brand keywords — weekly scan, not continuous internet monitoring.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Listening Page Filter"
            value={pageId}
            onChange={(e) => setPageId(e.target.value)}
            className="app-input px-3 py-1.5 rounded-lg text-xs"
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>{p.page_name}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void scan()}
            disabled={busy || !pageId}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-medium hover:border-[var(--color-accent)]/40 disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            {busy ? 'Scanning…' : 'Scan Now'}
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <input
          value={newKw}
          onChange={(e) => setNewKw(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void addKeyword(); }}
          placeholder="Add keyword (brand, product, topic…)"
          className="app-input flex-1 px-3 py-1.5 rounded-lg text-xs"
        />
        <button type="button" onClick={() => void addKeyword()} className="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-xs font-medium">Add</button>
      </div>
      {keywords.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {keywords.map((k) => (
            <span key={k.id} className="text-[11px] px-2 py-1 rounded-full border border-[var(--border-color)] text-[var(--text-secondary)] flex items-center gap-1">
              {k.keyword}
              <button type="button" onClick={() => void removeKeyword(k.id)} className="text-[var(--text-muted)] hover:text-red-400">×</button>
            </span>
          ))}
        </div>
      )}

      {error && <div className="banner-error text-xs px-3 py-2 rounded-lg">{error}</div>}

      <div className="space-y-2 max-h-72 overflow-y-auto">
        {hits.length === 0 && !error && (
          <p className="text-xs text-[var(--text-muted)]">No mentions found yet — add keywords and run a scan.</p>
        )}
        {hits.map((h) => (
          <a key={h.id} href={h.link} target="_blank" rel="noreferrer" className="surface-inset rounded-lg px-3 py-2 text-xs block hover:border-[var(--color-accent)]/40">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--text-primary)] line-clamp-1">{h.title}</span>
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full shrink-0 ${
                h.sentiment === 'negative' ? 'bg-red-500/15 text-red-400' :
                h.sentiment === 'positive' ? 'bg-emerald-500/15 text-emerald-400' :
                'bg-gray-500/15 text-gray-400'
              }`}>{h.sentiment}</span>
            </div>
            <div className="text-[var(--text-muted)] mt-0.5">
              {h.source_name} · matched "{h.keyword}" · {String(h.created_at || '').slice(0, 10)}
            </div>
          </a>
        ))}
      </div>
    </div>
  );
};

export const MacOSBackgroundCard: React.FC<{ api: ApiClient }> = ({ api }) => {
  const [cfg, setCfg] = useState<{
    startInBackground: boolean;
    nativeNotifications: boolean;
    quietHoursStart: string | null;
    quietHoursEnd: string | null;
  } | null>(null);
  const [loginEnabled, setLoginEnabled] = useState<boolean | null>(null);
  const [isDesktop, setIsDesktop] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const { getPlatformInfo } = await import('../adapters/platformAdapter.ts');
        const info = getPlatformInfo();
        if (!mounted) return;
        setIsDesktop(info.isDesktop);
        if (!info.isDesktop) return;
        const [loginState, cfgRes] = await Promise.all([
          import('@tauri-apps/plugin-autostart').then((m) => m.isEnabled()),
          api.get<{
            startInBackground: boolean;
            nativeNotifications: boolean;
            quietHoursStart: string | null;
            quietHoursEnd: string | null;
          }>('/api/settings/macos'),
        ]);
        if (!mounted) return;
        setLoginEnabled(loginState);
        setCfg(cfgRes);
      } catch {
        if (mounted) setIsDesktop(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  const toggleLogin = async () => {
    setBusy('login');
    setMsg(null);
    try {
      const m = await import('@tauri-apps/plugin-autostart');
      if (loginEnabled) await m.disable();
      else await m.enable();
      setLoginEnabled(!loginEnabled);
      setMsg(loginEnabled ? 'Launch at Login disabled.' : 'Launch at Login enabled — the app will start hidden at next login.');
    } catch (err: any) {
      setMsg(err.message || 'Failed to change login item — check System Settings → General → Login Items.');
    } finally {
      setBusy(null);
    }
  };

  const saveSetting = async (key: 'startInBackground' | 'nativeNotifications', value: boolean) => {
    setBusy(key);
    setMsg(null);
    try {
      await api.patch('/api/settings/macos', { [key]: value });
      setCfg((c) => (c ? { ...c, [key]: value } : c));
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setBusy(null);
    }
  };

  const saveQuietHours = async () => {
    if (!cfg) return;
    setBusy('quiet');
    setMsg(null);
    try {
      await api.patch('/api/settings/macos', {
        quietHoursStart: cfg.quietHoursStart || '',
        quietHoursEnd: cfg.quietHoursEnd || '',
      });
      setMsg('Quiet hours saved.');
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setBusy(null);
    }
  };

  if (!isDesktop) return null;

  const rows: Array<{ key: 'startInBackground' | 'nativeNotifications'; label: string; desc: string }> = [
    {
      key: 'startInBackground',
      label: 'Start in Background',
      desc: 'Launch hidden to the menu bar at login — the dashboard stays closed while automation runs.',
    },
    {
      key: 'nativeNotifications',
      label: 'macOS Notifications',
      desc: 'Native alerts for publishing results, failures, briefings and automation events.',
    },
  ];

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div>
        <h2 className="text-base font-semibold text-[var(--text-primary)]">macOS Background &amp; Startup</h2>
        <p className="text-xs text-[var(--text-muted)] mt-0.5">
          Native menu bar app — close the window to keep automation running; quit explicitly from the tray.
        </p>
      </div>
      {msg && <div className="banner-info text-xs px-3 py-2 rounded-lg">{msg}</div>}

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3 surface-inset rounded-lg px-4 py-3">
          <div>
            <div className="text-sm font-medium text-[var(--text-primary)]">Launch at Login</div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {loginEnabled === null ? 'Checking registration…' : loginEnabled ? 'Registered — starts at every login' : 'Not registered'}
              {' '}· managed by macOS Login Items
            </div>
          </div>
          <button
            type="button"
            onClick={() => void toggleLogin()}
            disabled={busy === 'login' || loginEnabled === null}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${loginEnabled ? 'bg-emerald-600/80 text-white' : 'border border-[var(--border-color)]'} disabled:opacity-50`}
          >
            {loginEnabled ? 'Enabled' : 'Enable'}
          </button>
        </div>

        {rows.map((r) => (
          <label key={r.key} className="flex items-start justify-between gap-3 surface-inset rounded-lg px-4 py-3 cursor-pointer">
            <div>
              <div className="text-sm font-medium text-[var(--text-primary)]">{r.label}</div>
              <div className="text-[11px] text-[var(--text-muted)]">{r.desc}</div>
            </div>
            <input
              type="checkbox"
              checked={Boolean(cfg?.[r.key])}
              disabled={!cfg || busy === r.key}
              onChange={(e) => void saveSetting(r.key, e.target.checked)}
              className="mt-1 accent-[var(--color-accent)]"
            />
          </label>
        ))}
        {cfg?.nativeNotifications && (
          <div className="surface-inset rounded-lg px-4 py-3 space-y-2">
            <div className="text-sm font-medium text-[var(--text-primary)]">Quiet Hours</div>
            <div className="text-[11px] text-[var(--text-muted)]">
              Native notifications are silenced during this window (in-app toasts still appear).
            </div>
            <div className="flex items-center gap-2">
              <input
                type="time"
                value={cfg.quietHoursStart || ''}
                onChange={(e) => setCfg({ ...cfg, quietHoursStart: e.target.value || null })}
                className="app-input px-2 py-1 rounded text-xs"
                aria-label="Quiet hours start"
              />
              <span className="text-[11px] text-[var(--text-muted)]">to</span>
              <input
                type="time"
                value={cfg.quietHoursEnd || ''}
                onChange={(e) => setCfg({ ...cfg, quietHoursEnd: e.target.value || null })}
                className="app-input px-2 py-1 rounded text-xs"
                aria-label="Quiet hours end"
              />
              <button
                type="button"
                onClick={() => void saveQuietHours()}
                disabled={busy === 'quiet'}
                className="btn-primary px-3 py-1 rounded-lg text-xs disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </div>
        )}
      </div>

      <p className="text-[11px] text-[var(--text-muted)]">
        Note: the menu bar icon appears while the app runs. Closing the window hides it — use the tray's Quit to fully exit.
        Automation only runs while the app (or its login item) is active; a sleeping or shut-down Mac pauses all jobs.
      </p>
    </div>
  );
};
