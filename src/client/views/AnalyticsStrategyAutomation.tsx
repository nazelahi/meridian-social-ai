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
  HardDrive,
  CheckCircle2,
  AlertTriangle,
  Sliders,
  ShieldCheck,
  Cpu,
  Clock,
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
import {
  JobThroughputVisual,
  KillSwitchVisualPanel,
  AutopilotVisualControl,
  WorkflowPipelineBuilder,
  WorkflowFormState,
} from '../components/AutomationVisuals.tsx';
import {
  EngagementMixBreakdown,
  DailyInteractionAndFollowerChart,
  CategoryAndPortfolioVisuals,
  RootCauseDiagnosticsPanel,
  RecommendationOutcomeTracker,
  AudienceIntelligenceVisual,
  SocialListeningVisual,
} from '../components/AnalyticsVisuals.tsx';
import {
  ThemePreviewSelector,
  AgentTelemetryVisual,
  AuditTrailVisual,
} from '../components/SettingsVisuals.tsx';
import { computeSeriesChangePct, KpiSeriesPoint } from '../utils/kpiMetrics.ts';

export const AnalyticsView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
}> = ({ api, pages, selectedPageId }) => {
  const [data, setData] = useState<any>(null);
  const [portfolioPages, setPortfolioPages] = useState<Array<Record<string, any>>>([]);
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
      const [anRes, recRes, portRes] = await Promise.all([
        api.get<any>(`/api/analytics${q}`),
        api.get<{ recommendations: Array<Record<string, any>> }>(`/api/analytics/recommendations${q}`),
        api.get<{ pages: Array<Record<string, any>> }>('/api/analytics/portfolio-comparison').catch(() => ({ pages: [] })),
      ]);
      setData(anRes);
      setRecommendations(recRes.recommendations);
      setPortfolioPages(portRes.pages || []);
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
  const ctrPct =
    Number(t.impressions || 0) > 0 ? Number(((Number(t.linkClicks || 0) / Number(t.impressions || 1)) * 100).toFixed(2)) : 0;
  const daysTracked = Number(data?.daysTracked ?? 0);
  const periodLabel = daily.length >= 2 ? `${daily.length}d period` : 'Tracked total';

  const primaryKpis: Array<React.ComponentProps<typeof KpiCard>> = [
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
      title: 'Engagement Rate',
      value: data?.engagementRate ?? 0,
      unit: '%',
      visualization: 'sparkline',
      series: engRateSeries,
      changePct: computeSeriesChangePct(engRateSeries),
      comparisonLabel: `${Number(t.engagement ?? 0).toLocaleString()} total interactions`,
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
  ];

  const secondaryKpis: Array<React.ComponentProps<typeof KpiCard>> = [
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
      title: 'Total Engagement',
      value: t.engagement ?? 0,
      visualization: 'sparkline',
      series: engagementSeries,
      changePct: computeSeriesChangePct(engagementSeries),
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
      comparisonLabel: `${Number(t.linkClicks ?? 0).toLocaleString()} link clicks`,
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
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-balance text-[var(--text-primary)]">
            Performance Analytics &amp; Diagnostics
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Meta Page Insights visual telemetry, delivery funnel, Root Cause Diagnostics, and recommendation tracking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadAnalytics()}
            disabled={loading}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <select
            aria-label="Header Diagnostics Page"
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
            className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer whitespace-nowrap"
          >
            {diagnosing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            <span>{diagnosing ? 'Diagnosing...' : 'Run Root Cause Diagnostics'}</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
        {primaryKpis.map((s) => (
          <KpiCard key={s.title} {...s} loading={loading && !data} />
        ))}
      </div>

      {/* Primary Trend Viewport */}
      <div className="surface-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">30-Day Reach, Impressions &amp; Engagement Trend</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Hover any day to inspect exact reach, impressions, clicks, and engagement rate
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
            {daysTracked} days synced
          </span>
        </div>
        <EngagementChart data={data?.dailySeries ?? []} height={280} />
      </div>

      {/* Secondary Audience & Efficiency Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
        {secondaryKpis.map((s) => (
          <KpiCard key={s.title} {...s} loading={loading && !data} />
        ))}
      </div>

      {/* Interaction Mix Funnel + Daily Stacked Interactions / Follower Velocity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-5">
          <EngagementMixBreakdown
            totals={t}
            engagementRate={Number(data?.engagementRate ?? 0)}
            ctrPct={ctrPct}
          />
        </div>
        <div className="lg:col-span-7">
          <DailyInteractionAndFollowerChart dailySeries={daily} />
        </div>
      </div>

      {/* Category Breakdown & Cross-Page Performance Matrix */}
      <CategoryAndPortfolioVisuals
        categoryPerformance={data?.categoryPerformance ?? []}
        portfolioPages={portfolioPages}
        pages={pages}
        selectedPageId={selectedPageId}
      />

      {/* Root Cause Diagnostics Visual Panel */}
      <RootCauseDiagnosticsPanel
        pages={pages}
        diagPageId={diagPageId}
        setDiagPageId={setDiagPageId}
        diagnosis={diagnosis}
        diagnosing={diagnosing}
        diagError={diagError}
        onRunDiagnosis={handleRunDiagnosis}
      />

      {/* Recommendation Outcome Accountability */}
      <RecommendationOutcomeTracker
        recommendations={recommendations}
        onUpdate={handleRecUpdate}
      />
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

  const appliedCount = reports.filter((r) => r.status === 'APPLIED').length;
  const proposedCount = reports.filter((r) => r.status === 'PROPOSED').length;
  const totalRecs = reports.reduce((sum, r) => {
    try {
      return sum + (JSON.parse(r.recommendations_json || '[]') as Array<any>).length;
    } catch {
      return sum;
    }
  }, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">AI Strategy &amp; Learning</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Evidence-based weekly strategy reports with explicit operator approval and version rollback.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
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
            className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{generating ? 'Synthesizing...' : 'Generate Weekly Report'}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 items-stretch">
        <KpiCard
          title="Strategy Briefs"
          value={reports.length}
          visualization={reports.length >= 2 ? 'bar' : 'none'}
          series={reports
            .slice(0, 8)
            .reverse()
            .map((r) => ({
              label: `v${r.version}`,
              value: (() => {
                try {
                  return (JSON.parse(r.recommendations_json || '[]') as Array<any>).length;
                } catch {
                  return 0;
                }
              })(),
            }))}
          comparisonLabel={reports.length > 0 ? 'Versioned weekly briefs' : 'No reports yet'}
          chartColor="cyan"
        />
        <KpiCard
          title="Applied Versions"
          value={appliedCount}
          tone={appliedCount > 0 ? 'success' : 'default'}
          visualization={reports.length > 0 ? 'ring' : 'none'}
          progress={reports.length > 0 ? { value: appliedCount, max: reports.length } : null}
          comparisonLabel={`${proposedCount} awaiting sign-off`}
          chartColor="teal"
        />
        <KpiCard
          title="Total Recommendations"
          value={totalRecs}
          visualization={reports.length > 0 ? 'progress' : 'none'}
          progress={reports.length > 0 ? { value: appliedCount, max: reports.length, label: 'Applied' } : null}
          comparisonLabel={reports.length > 0 ? `Across ${reports.length} report(s)` : 'Generate weekly report'}
          chartColor="cyan"
        />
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
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
                  <div>
                    <div className="text-xs text-[var(--text-muted)]">
                      <span className="text-[var(--accent-cyan)] font-medium">{rep.page_name}</span> · Version{' '}
                      <span className="font-mono text-[var(--text-primary)]">v{rep.version}</span> · {rep.period_start} to {rep.period_end}
                    </div>
                    <h3 className="text-base font-semibold text-[var(--text-primary)] mt-1">Weekly Strategy Brief</h3>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`text-xs font-mono font-medium ${
                        rep.status === 'APPLIED'
                          ? 'text-[var(--status-success-text)]'
                          : rep.status === 'PROPOSED'
                            ? 'text-[var(--accent-cyan)]'
                            : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {rep.status}
                    </span>
                    {rep.status === 'PROPOSED' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.post(`/api/strategy/reports/${rep.id}/apply`);
                          await load();
                        }}
                        className="btn-success inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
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
                        className="btn-warning inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Rollback
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{rep.executive_summary}</p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                  {recs.map((r, i) => (
                    <div key={i} className="surface-inset p-4 rounded-xl text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[var(--accent-cyan)] uppercase font-medium">{r.area}</span>
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">#{i + 1}</span>
                      </div>
                      <div className="text-[var(--text-primary)] font-medium leading-snug">{r.recommendation}</div>
                      <div className="text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)]">
                        Evidence: {r.evidence}
                      </div>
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
  const [health, setHealth] = useState<{ stuck: any[]; failures: any[]; byType: any[]; nextRun: any[] } | null>(null);
  const [wfData, setWfData] = useState<{ workflows: Array<any>; runs: Array<any> }>({ workflows: [], runs: [] });
  const [pageCaps, setPageCaps] = useState<PageSummary[]>(pages);
  const [jobPageId, setJobPageId] = useState(pages[0]?.id || '');
  const [jobType, setJobType] = useState('TREND_DISCOVERY');
  const [jobFilter, setJobFilter] = useState<'ALL' | 'QUEUED' | 'COMPLETED' | 'FAILED' | 'CANCELLED'>('ALL');
  const [tickBusy, setTickBusy] = useState(false);
  const [wfForm, setWfForm] = useState<WorkflowFormState>({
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

  const setEngagementMode = async (
    page: PageSummary,
    field: 'engagementCommentMode' | 'engagementMessengerMode',
    value: string
  ) => {
    await api.patch(`/api/pages/${page.id}`, { [field]: value });
    await refreshPageCaps();
  };

  const load = async () => {
    const [res, wfRes, healthRes] = await Promise.all([
      api.get<any>('/api/automation/overview'),
      api.get<{ workflows: Array<any>; runs: Array<any> }>('/api/workflows'),
      api.get<any>('/api/automation/health').catch(() => null),
    ]);
    setData(res);
    setWfData(wfRes);
    if (healthRes) setHealth(healthRes);
  };

  useEffect(() => {
    void load();
  }, []);

  const c = data?.controls ?? {};
  const jobs: Array<any> = data?.jobs ?? [];

  const toggleControl = async (field: string, value: boolean) => {
    await api.patch('/api/automation/controls', { [field]: value });
    await load();
  };

  const updateRateLimit = async (limit: number) => {
    await api.patch('/api/automation/controls', { maxRepliesPerPagePerHour: limit });
    await load();
  };

  const queuedCount = jobs.filter((j) => j.status === 'PENDING' || j.status === 'RETRY_PENDING' || j.status === 'RUNNING').length;
  const completedCount = jobs.filter((j) => j.status === 'COMPLETED').length;
  const failedCount = jobs.filter((j) => j.status === 'FAILED' || j.status === 'DEAD_LETTER').length;
  const cancelledCount = jobs.filter((j) => j.status === 'CANCELLED').length;
  const activeWorkflows = wfData.workflows.filter((w) => w.is_active !== 0).length;
  const autopilotPagesCount = pageCaps.filter((p) => p.autopilot_enabled).length;
  const activeSubsystems = [
    Boolean(c.research_enabled),
    Boolean(c.auto_publish_enabled),
    Boolean(c.auto_reply_enabled),
    Boolean(c.lead_processing_enabled),
  ].filter(Boolean).length;

  const filteredJobs = jobs.filter((j) => {
    if (jobFilter === 'ALL') return true;
    if (jobFilter === 'QUEUED') return j.status === 'PENDING' || j.status === 'RETRY_PENDING' || j.status === 'RUNNING';
    if (jobFilter === 'COMPLETED') return j.status === 'COMPLETED';
    if (jobFilter === 'FAILED') return j.status === 'FAILED' || j.status === 'DEAD_LETTER';
    return j.status === 'CANCELLED';
  });

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="size-10 rounded-xl bg-[var(--accent-cyan)]/10 border border-[var(--accent-cyan)]/20 flex items-center justify-center shrink-0">
            <Bot className="size-5 text-[var(--accent-cyan)]" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-[var(--text-primary)] text-balance">Automation Center</h1>
            <p className="text-sm text-[var(--text-muted)] mt-0.5 text-pretty">
              Visual worker telemetry, subsystem guardrails, per-Page autopilot, and workflow pipelines.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={tickBusy}
            onClick={async () => {
              setTickBusy(true);
              try {
                await api.post('/api/automation/jobs/run-tick');
                await load();
              } finally {
                setTickBusy(false);
              }
            }}
            className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            <Play className={`size-3.5 text-[var(--accent-cyan)] ${tickBusy ? 'animate-pulse' : ''}`} />
            <span>{tickBusy ? 'Running Tick…' : 'Run Worker Tick'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (
                c.emergency_shutdown &&
                !window.confirm('Resume ALL automation? Queued publishing, replies, and research jobs will start executing immediately.')
              ) {
                return;
              }
              void toggleControl('emergencyShutdown', !c.emergency_shutdown);
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0 ${
              c.emergency_shutdown
                ? 'btn-teal'
                : 'bg-[#E11D48] text-[#FFF1F2] hover:bg-[#F43F5E]'
            }`}
          >
            <ShieldAlert className="size-4" />
            <span>{c.emergency_shutdown ? 'Resume All Automation' : 'Emergency Stop All'}</span>
          </button>
        </div>
      </div>

      {Boolean(c.emergency_shutdown) && (
        <div className="px-4 py-3 rounded-xl banner-error flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span className="font-semibold">Emergency Shutdown Active</span>
            <span className="text-[var(--text-secondary)]">
              All autonomous publishing, research, reply, and workflow execution is paused workspace-wide.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void toggleControl('emergencyShutdown', false)}
            className="btn-teal px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer"
          >
            Resume Now
          </button>
        </div>
      )}

      {/* Row 1: 4 Visual KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
        <KpiCard
          title="Job Completion Rate"
          value={jobs.length > 0 ? Math.round((completedCount / jobs.length) * 100) : 100}
          unit="%"
          tone={failedCount > 0 ? 'warning' : 'success'}
          visualization="ring"
          progress={{
            value: jobs.length > 0 ? completedCount : 1,
            max: jobs.length > 0 ? jobs.length : 1,
            label: jobs.length > 0 ? `${Math.round((completedCount / jobs.length) * 100)}%` : '100%',
          }}
          comparisonLabel={`${completedCount} completed · ${queuedCount} queued`}
          chartColor={failedCount > 0 ? 'warning' : 'teal'}
        />
        <KpiCard
          title="Active Subsystems"
          value={c.emergency_shutdown ? 0 : activeSubsystems}
          unit="/ 4"
          tone={c.emergency_shutdown ? 'danger' : activeSubsystems === 4 ? 'success' : 'warning'}
          visualization="progress"
          progress={{ value: c.emergency_shutdown ? 0 : activeSubsystems, max: 4, label: 'Online' }}
          comparisonLabel={c.emergency_shutdown ? 'Emergency stop active' : 'Global kill switches'}
          chartColor={c.emergency_shutdown ? 'danger' : 'cyan'}
        />
        <KpiCard
          title="Pages on Autopilot"
          value={autopilotPagesCount}
          unit={pageCaps.length > 0 ? `/ ${pageCaps.length}` : undefined}
          visualization="ring"
          progress={{
            value: autopilotPagesCount,
            max: Math.max(pageCaps.length, 1),
            label: pageCaps.length > 0 ? `${Math.round((autopilotPagesCount / pageCaps.length) * 100)}%` : '0%',
          }}
          comparisonLabel={`${pageCaps.length} connected Page(s)`}
          chartColor="cyan"
        />
        <KpiCard
          title="Workflow Runs"
          value={wfData.runs.length}
          tone={failedCount > 0 ? 'warning' : 'default'}
          visualization={wfData.workflows.length > 0 ? 'progress' : 'none'}
          progress={
            wfData.workflows.length > 0
              ? { value: activeWorkflows, max: wfData.workflows.length, label: 'Active' }
              : null
          }
          comparisonLabel={`${activeWorkflows} active rule(s)`}
          chartColor="teal"
        />
      </div>

      {/* Row 2: Worker Throughput Chart (7 cols) + Global Kill Switches & Guardrail Dial (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 flex [&>*]:w-full">
          <JobThroughputVisual
            jobs={jobs}
            nextRun={health?.nextRun ?? []}
            stuckCount={health?.stuck?.length ?? 0}
          />
        </div>
        <div className="lg:col-span-5 flex [&>*]:w-full">
          <KillSwitchVisualPanel
            controls={c}
            onToggleControl={toggleControl}
            onUpdateRateLimit={updateRateLimit}
          />
        </div>
      </div>

      {/* Row 3: Per-Page Autopilot Control Center (Visual Cards + Compact Matrix) */}
      <AutopilotVisualControl
        pages={pageCaps}
        onToggleMaster={togglePageMaster}
        onToggleCapability={toggleCapability}
        onSetEngagementMode={setEngagementMode}
      />

      {/* Row 4: Visual Workflow Pipeline Builder */}
      <WorkflowPipelineBuilder
        api={api}
        pages={pages}
        workflows={wfData.workflows}
        runs={wfData.runs}
        wfForm={wfForm}
        setWfForm={setWfForm}
        wfMsg={wfMsg}
        setWfMsg={setWfMsg}
        onRefresh={load}
      />

      {/* Row 5: Interactive Background Job Queue */}
      <div className="surface-card rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)] text-balance">Background Job Queue</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 text-pretty">
              Persistent jobs processed by the local &amp; cloud worker
            </p>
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
              className="btn-primary px-3 py-1.5 rounded-lg text-xs cursor-pointer whitespace-nowrap"
            >
              Enqueue Job
            </button>
          </div>
        </div>

        {/* Queue Status Filter Bar */}
        <div className="px-6 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)]/40 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex flex-wrap items-center p-0.5 rounded-lg segmented-track text-[11px]" role="tablist" aria-label="Job queue status filter">
            {[
              { id: 'ALL' as const, label: `All (${jobs.length})` },
              { id: 'QUEUED' as const, label: `Queued (${queuedCount})` },
              { id: 'COMPLETED' as const, label: `Completed (${completedCount})` },
              { id: 'FAILED' as const, label: `Failed (${failedCount})` },
              { id: 'CANCELLED' as const, label: `Cancelled (${cancelledCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={jobFilter === tab.id}
                onClick={() => setJobFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  jobFilter === tab.id ? 'segmented-item-active' : 'segmented-item-idle'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void load()}
            className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Refresh</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)] bg-[var(--bg-inset)]">
              <tr>
                <th className="py-3 px-6 font-medium">Job Type</th>
                <th className="py-3 px-4 font-medium">Page</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Attempts</th>
                <th className="py-3 px-4 font-medium text-right">Updated</th>
                <th className="py-3 px-6 text-right font-medium">Control</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] tabular-nums">
              {filteredJobs.map((j: any) => {
                const statusColor =
                  j.status === 'COMPLETED'
                    ? 'text-[var(--status-success-text)]'
                    : j.status === 'FAILED' || j.status === 'DEAD_LETTER'
                      ? 'text-[var(--status-error-text)]'
                      : j.status === 'RUNNING'
                        ? 'text-[var(--accent-cyan)]'
                        : 'text-[var(--status-warning-text)]';
                return (
                  <tr key={j.id} className="hover:bg-[var(--bg-hover)]/40">
                    <td className="py-3 px-6">
                      <div className="font-mono text-[var(--accent-cyan)]">{j.job_type}</div>
                      {j.last_error && (
                        <div className="text-[11px] text-[var(--status-error-text)] truncate max-w-[280px] mt-0.5">
                          {j.last_error}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">{j.page_name || 'Workspace'}</td>
                    <td className={`py-3 px-4 font-mono text-[11px] font-semibold ${statusColor}`}>
                      {j.status}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-[var(--text-muted)]">
                      {j.attempts}/{j.max_attempts}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-[var(--text-muted)]">{j.updated_at}</td>
                    <td className="py-3 px-6 text-right space-x-2">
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
              {filteredJobs.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                    No jobs match the selected filter.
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
  const connections: Array<Record<string, any>> = status?.connections ?? [];
  const liveAccounts = connections.filter((c) => c.status !== 'DISCONNECTED').length;
  const connectedPagesTotal = connections.reduce((sum, c) => sum + Number(c.connectedPagesCount || 0), 0);
  const permSpecs: Array<Record<string, any>> = cfg.permissionSpecs ?? [];
  const unavailableCount = (status?.scopeCoverage?.unavailableFeatures ?? []).filter(
    (f: any) => f.featureId !== 'business_portfolio'
  ).length;
  const signedWebhooks = webhooks.filter((w) => Boolean(w.signature_valid)).length;
  const webhookHealthPct = webhooks.length > 0 ? Math.round((signedWebhooks / webhooks.length) * 100) : 100;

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
          className="btn-secondary inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[var(--accent-cyan)] ${checkingTokens ? 'animate-spin' : ''}`} />
          <span>Verify Token Health</span>
        </button>
      </div>

      {/* Integration Readiness Telemetry */}
      {status && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-stretch">
          <KpiCard
            title="Live Facebook Accounts"
            value={liveAccounts}
            tone={liveAccounts > 0 ? 'success' : 'default'}
            comparisonLabel={cfg.configured ? 'Platform OAuth active' : 'Awaiting server secrets'}
            chartColor="teal"
          />
          <KpiCard
            title="Authorized Pages"
            value={connectedPagesTotal}
            comparisonLabel={connectedPagesTotal > 0 ? 'Synced via Meta Graph' : 'Connect Page below'}
            chartColor="cyan"
          />
          <KpiCard
            title="Core Scope Readiness"
            value={unavailableCount === 0 ? 100 : Math.max(0, 100 - unavailableCount * 20)}
            unit="%"
            tone={unavailableCount === 0 ? 'success' : 'warning'}
            visualization="ring"
            progress={{ value: unavailableCount === 0 ? 100 : Math.max(0, 100 - unavailableCount * 20), max: 100 }}
            comparisonLabel={`${permSpecs.length} permission specs`}
            chartColor={unavailableCount === 0 ? 'teal' : 'warning'}
          />
          <KpiCard
            title="Webhook Signature Health"
            value={webhooks.length > 0 ? webhookHealthPct : 0}
            unit={webhooks.length > 0 ? '%' : undefined}
            empty={webhooks.length === 0}
            emptyMessage="No deliveries yet"
            visualization={webhooks.length > 0 ? 'progress' : 'none'}
            progress={webhooks.length > 0 ? { value: signedWebhooks, max: webhooks.length, label: 'HMAC valid' } : null}
            comparisonLabel={webhooks.length > 0 ? `${webhooks.length} recent events` : 'Real-time endpoint idle'}
            chartColor="cyan"
          />
        </div>
      )}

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
            {permSpecs.map((spec: any) => (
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
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Recent Meta Webhook Deliveries</h2>
            <span className="text-xs font-mono tabular-nums text-[var(--accent-teal-hover)]">
              {signedWebhooks}/{webhooks.length} HMAC-SHA256 verified
            </span>
          </div>
          <div className="divide-y divide-[var(--border-subtle)] text-xs">
            {webhooks.slice(0, 8).map((w) => (
              <div key={w.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-[var(--accent-cyan)]">{w.event_object}</span>
                  <span className={w.signature_valid ? 'text-[var(--status-success-text)]' : 'text-[var(--status-warning-text)]'}>
                    {w.signature_valid ? 'Signed (HMAC-SHA256)' : 'Unsigned'}
                  </span>
                </div>
                <div className="text-[var(--text-muted)] font-mono tabular-nums">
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
  const [notifPrefs, setNotifPrefs] = useState<Record<string, boolean>>({
    notifyNewComment: true,
    notifyNewMessenger: true,
    notifyHumanHandoff: true,
    notifyReplyFailure: true,
    notifyWebhookError: true,
    notifyApprovalNeeded: true,
    notifyPublishFailure: true,
    notifyEscalation: true,
    notifyHighIntentLead: true,
    notifyTokenExpiry: true,
    notifyWeeklyStrategy: true,
  });

  const load = async () => {
    const [res, bRes] = await Promise.all([
      api.get<SettingsOverview>('/api/settings/overview'),
      api.get<any>('/api/settings/ai-budgets'),
    ]);
    setOverview(res);
    setBudgetInfo(bRes);
    if (res?.notifications) {
      const n = res.notifications as Record<string, any>;
      setNotifPrefs({
        notifyNewComment: n.notify_new_comment !== 0,
        notifyNewMessenger: n.notify_new_messenger !== 0,
        notifyHumanHandoff: n.notify_human_handoff !== 0,
        notifyReplyFailure: n.notify_reply_failure !== 0,
        notifyWebhookError: n.notify_webhook_error !== 0,
        notifyApprovalNeeded: n.notify_approval_needed !== 0,
        notifyPublishFailure: n.notify_publish_failure !== 0,
        notifyEscalation: n.notify_escalation !== 0,
        notifyHighIntentLead: n.notify_high_intent_lead !== 0,
        notifyTokenExpiry: n.notify_token_expiry !== 0,
        notifyWeeklyStrategy: n.notify_weekly_strategy !== 0,
      });
    }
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

  const handleToggleNotifPref = async (key: string) => {
    const nextVal = !notifPrefs[key];
    setNotifPrefs((prev) => ({ ...prev, [key]: nextVal }));
    try {
      await api.patch('/api/settings/notifications', { [key]: nextVal });
      setMsg('Notification preference updated.');
    } catch (err: any) {
      setNotifPrefs((prev) => ({ ...prev, [key]: !nextVal }));
      setMsg(err.message || 'Failed to update notification preference.');
    }
  };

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

  let localClockPreview = '';
  try {
    localClockPreview = new Intl.DateTimeFormat('en-US', {
      timeZone: wsForm.timezone || 'UTC',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date());
  } catch {
    localClockPreview = 'Invalid IANA timezone';
  }

  const tabs: Array<{
    key: 'general' | 'ai' | 'budgets' | 'security';
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { key: 'general', label: 'General & Team', icon: Sliders },
    { key: 'ai', label: 'AI Providers', icon: Cpu },
    { key: 'budgets', label: 'Budgets & Usage', icon: TrendingUp },
    { key: 'security', label: 'Security & Audit', icon: ShieldCheck },
  ];

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-balance text-[var(--text-primary)]">
            Workspace Settings &amp; Governance
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Appearance, workspace defaults, AI provider routing, token caps, and security audit visibility.
          </p>
        </div>
        <a
          href={resolveApiUrl('/api/settings/backup')}
          className="btn-secondary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs whitespace-nowrap"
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

      {/* Governance Summary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
        <KpiCard
          title="Workspace Members"
          value={(overview?.members ?? []).length}
          comparisonLabel={`${(overview?.auditLogs ?? []).length} recent audit events`}
          chartColor="cyan"
        />
        <KpiCard
          title="Daily Token Runway"
          value={todayTokens}
          tone={dailyPct >= 90 ? 'danger' : 'default'}
          visualization="progress"
          progress={{ value: todayTokens, max: dailyLimit, label: 'Daily cap' }}
          comparisonLabel={`${dailyPct}% of ${dailyLimit.toLocaleString()}`}
          chartColor={dailyPct >= 90 ? 'danger' : 'cyan'}
        />
        <KpiCard
          title="Monthly Token Runway"
          value={monthTokens}
          tone={monthlyPct >= 90 ? 'danger' : 'default'}
          visualization="progress"
          progress={{ value: monthTokens, max: monthlyLimit, label: 'Monthly cap' }}
          comparisonLabel={`${monthlyPct}% of ${monthlyLimit.toLocaleString()}`}
          chartColor={monthlyPct >= 90 ? 'danger' : 'teal'}
        />
        <KpiCard
          title="AI Agent Executions"
          value={totalAgentCalls}
          visualization={agentCallsSeries.length >= 2 ? 'bar' : 'none'}
          series={agentCallsSeries}
          comparisonLabel={totalAgentCalls > 0 ? `${avgLatencyMs}ms avg latency` : 'No calls logged'}
          chartColor="teal"
        />
      </div>

      {msg && <div className="px-4 py-2.5 rounded-xl banner-info text-xs">{msg}</div>}

      {/* Segmented Navigation Bar */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[var(--bg-inset)] border border-[var(--border-subtle)]">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                active
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-default)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-[var(--accent-cyan)]' : ''}`} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'general' && (
        <div className="space-y-6">
          {/* Visual Theme Selector */}
          <div className="surface-card rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">Appearance &amp; Theme</h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Choose a workspace visual theme or sync automatically with your operating system
                </p>
              </div>
              <ThemeSwitcher />
            </div>
            <ThemePreviewSelector />
          </div>

          {/* Workspace Profile + Team Roster Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <form onSubmit={handleSaveWorkspace} className="lg:col-span-7 surface-card rounded-2xl p-6 space-y-4 flex flex-col justify-between">
              <div className="space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">Workspace Configuration</h2>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    Default workspace identity, scheduling timezone, and fallback model routing
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1">Workspace Name</label>
                    <input
                      value={wsForm.name}
                      onChange={(e) => setWsForm({ ...wsForm, name: e.target.value })}
                      className="app-input w-full px-3 py-2 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1">Default Timezone (IANA)</label>
                    <input
                      value={wsForm.timezone}
                      onChange={(e) => setWsForm({ ...wsForm, timezone: e.target.value })}
                      className="app-input w-full px-3 py-2 rounded-lg text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 surface-inset rounded-xl px-3.5 py-2.5 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
                    <Clock className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                    <span>Workspace local clock:</span>
                    <strong className="font-mono text-[var(--text-primary)]">{localClockPreview}</strong>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {['America/Los_Angeles', 'America/New_York', 'Europe/London', 'UTC'].map((tz) => (
                      <button
                        key={tz}
                        type="button"
                        onClick={() => setWsForm({ ...wsForm, timezone: tz })}
                        className={`px-2 py-0.5 rounded text-[10px] font-mono cursor-pointer border ${
                          wsForm.timezone === tz
                            ? 'bg-[var(--bg-selected)] border-[var(--border-selected)] text-[var(--accent-cyan)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {tz.split('/').pop()}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="text-xs">
                  <label className="block text-[var(--text-secondary)] mb-1">Fallback Workspace Model</label>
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
              </div>

              <div className="pt-2 flex items-center justify-end">
                <button type="submit" className="btn-primary px-4 py-2 rounded-lg text-xs cursor-pointer whitespace-nowrap">
                  Save Workspace Settings
                </button>
              </div>
            </form>

            <div className="lg:col-span-5 surface-card rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">Team Members</h2>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">Active workspace operators &amp; roles</p>
                </div>
                <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                  {(overview?.members ?? []).length} total
                </span>
              </div>

              <div className="space-y-2.5 text-xs">
                {(overview?.members ?? []).map((m) => {
                  const initials = (m.fullName || m.email || 'U')
                    .split(/[\s@]+/)
                    .slice(0, 2)
                    .map((s) => s[0]?.toUpperCase() || '')
                    .join('');
                  return (
                    <div
                      key={m.id}
                      className="surface-inset rounded-xl p-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-[var(--bg-selected)] border border-[var(--border-selected)] text-[var(--accent-cyan)] font-semibold text-[11px] flex items-center justify-center shrink-0">
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[var(--text-primary)] font-medium truncate">{m.fullName || m.email}</p>
                          <p className="text-[11px] text-[var(--text-muted)] truncate">
                            {m.email} · joined {String(m.created_at || '').slice(0, 10)}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-[var(--accent-cyan)] capitalize shrink-0">
                        {m.role}
                      </span>
                    </div>
                  );
                })}
                {(overview?.members ?? []).length === 0 && (
                  <div className="surface-inset rounded-xl py-8 px-4 text-center text-[var(--text-muted)]">
                    No members found.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Engagement & Alert Notification Preferences */}
          <div className="surface-card rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Engagement &amp; Alert Notification Preferences
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Control which real-time inbox, reply-failure, lead, and publishing alerts trigger proactive notifications
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {(
                [
                  ['notifyNewComment', 'New Page Comment', 'Alert when a visitor comments on a Page post'],
                  ['notifyNewMessenger', 'New Messenger Message', 'Alert when a customer sends a Messenger DM'],
                  ['notifyHumanHandoff', 'Human Handoff Needed', 'Alert when AI escalates or requests human review'],
                  ['notifyReplyFailure', 'Reply Delivery Failure', 'Alert when Meta rejects a manual or AI reply'],
                  ['notifyWebhookError', 'Webhook & Sync Errors', 'Alert if Meta webhook or sync polling encounters errors'],
                  ['notifyHighIntentLead', 'High-Intent Lead Signal', 'Alert when buying intent or lead capture occurs'],
                  ['notifyApprovalNeeded', 'Publishing Approval Needed', 'Alert when new AI posts enter the review queue'],
                  ['notifyPublishFailure', 'Publishing Failure', 'Alert when scheduled or manual post dispatch fails'],
                  ['notifyTokenExpiry', 'Meta Token Expiry', 'Alert before Page or User OAuth tokens expire'],
                ] as Array<[string, string, string]>
              ).map(([prefKey, prefLabel, prefDesc]) => {
                const enabled = Boolean(notifPrefs[prefKey]);
                return (
                  <label
                    key={prefKey}
                    className="surface-inset rounded-xl p-3 flex items-start justify-between gap-3 cursor-pointer hover:border-[var(--border-strong)]"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--text-primary)]">{prefLabel}</div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{prefDesc}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={() => void handleToggleNotifPref(prefKey)}
                      className="mt-0.5 rounded border-[var(--border-default)] shrink-0"
                    />
                  </label>
                );
              })}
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
          <form onSubmit={handleSaveBudget} className="surface-card rounded-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">AI Token &amp; Cost Budgets</h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Monitor daily/monthly workspace consumption and enforce hard caps across Gemini agents.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-[var(--text-secondary)]">
                  Enforce Hard Cap ({budgetForm.enforceHardCap ? 'Blocking enabled' : 'Soft alert only'})
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={budgetForm.enforceHardCap}
                  aria-label="Enforce Hard Cap"
                  onClick={() => setBudgetForm({ ...budgetForm, enforceHardCap: !budgetForm.enforceHardCap })}
                  className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                    budgetForm.enforceHardCap ? 'bg-[#F43F5E]' : 'bg-[var(--bg-hover)] border border-[var(--border-default)]'
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white shadow-sm transition-transform ${
                      budgetForm.enforceHardCap ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>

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

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end text-xs pt-2 border-t border-[var(--border-subtle)]">
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Daily Workspace Token Limit</label>
                <input
                  type="number"
                  min={1000}
                  value={budgetForm.dailyTokenLimit}
                  onChange={(e) => setBudgetForm({ ...budgetForm, dailyTokenLimit: e.target.value })}
                  className="app-input w-full px-3 py-2 rounded-lg tabular-nums font-mono"
                />
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Monthly Workspace Token Limit</label>
                <input
                  type="number"
                  min={10000}
                  value={budgetForm.monthlyTokenLimit}
                  onChange={(e) => setBudgetForm({ ...budgetForm, monthlyTokenLimit: e.target.value })}
                  className="app-input w-full px-3 py-2 rounded-lg tabular-nums font-mono"
                />
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Per-Page Daily Token Cap</label>
                <input
                  type="number"
                  min={500}
                  value={budgetForm.perPageDailyTokenLimit}
                  onChange={(e) => setBudgetForm({ ...budgetForm, perPageDailyTokenLimit: e.target.value })}
                  className="app-input w-full px-3 py-2 rounded-lg tabular-nums font-mono"
                />
              </div>
              <button type="submit" className="btn-primary px-4 py-2 rounded-lg cursor-pointer whitespace-nowrap">
                Save Budget Rules
              </button>
            </div>
          </form>

          <AgentTelemetryVisual aiUsage={aiUsageRows} />
        </div>
      )}

      {activeTab === 'security' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          <AgentTelemetryVisual aiUsage={aiUsageRows} />
          <AuditTrailVisual auditLogs={overview?.auditLogs ?? []} />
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

  return (
    <AudienceIntelligenceVisual
      pages={pages}
      pageId={pageId}
      setPageId={setPageId}
      snapshots={snapshots}
      busy={busy}
      error={error}
      onAnalyze={analyze}
    />
  );
};

export const BackupManagerCard: React.FC<{ api: ApiClient }> = ({ api }) => {
  const [backups, setBackups] = useState<Array<Record<string, any>>>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await api.get<{ backups: Array<Record<string, any>> }>('/api/settings/backups');
      setBackups(res.backups || []);
    } catch {
      setBackups([]);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const act = async (_id: string | null, fn: () => Promise<any>, label: string) => {
    setBusy(label);
    setMsg(null);
    try {
      const res = await fn();
      setMsg(res?.detail || (res?.ok === false ? res?.detail || 'Failed' : `${label} complete.`));
      setConfirmRestoreId(null);
      await load();
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setBusy(null);
    }
  };

  const totalKb = Math.round(backups.reduce((s, b) => s + Number(b.file_size || 0), 0) / 1024);
  const verifiedCount = backups.filter((b) => b.integrity_ok === 1).length;
  const maxKb = Math.max(...backups.map((b) => Number(b.file_size || 0) / 1024), 1);

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="size-9 rounded-lg bg-[var(--accent-cyan)]/10 border border-[var(--accent-cyan)]/20 flex items-center justify-center shrink-0">
            <HardDrive className="size-4 text-[var(--accent-cyan)]" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Backup &amp; Local Snapshots</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Local SQLite snapshots in <code className="font-mono">data/backups</code> — auto-created daily, retains last 14
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
            {backups.length} snapshots · {totalKb.toLocaleString()} KB · {verifiedCount} verified
          </span>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void act(null, () => api.post('/api/settings/backups', {}), 'Creating backup')}
            className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer whitespace-nowrap"
          >
            {busy === 'Creating backup' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            <span>Backup Now</span>
          </button>
        </div>
      </div>

      {msg && <div className="banner-info text-xs px-4 py-2.5 rounded-xl">{msg}</div>}

      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
        {backups.length === 0 && (
          <div className="surface-inset rounded-xl py-8 px-4 text-center text-xs text-[var(--text-muted)]">
            No backups yet. Click Backup Now to create your first verified SQLite snapshot.
          </div>
        )}
        {backups.map((b) => {
          const kb = Math.round(Number(b.file_size || 0) / 1024);
          const pct = Math.max(4, (kb / maxKb) * 100);
          const isConfirming = confirmRestoreId === b.id;
          return (
            <div key={b.id} className="surface-inset rounded-xl p-3.5 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="font-mono font-medium text-[var(--text-primary)] truncate">
                    {b.file_path?.split('/').pop()}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap items-center gap-1.5 tabular-nums">
                    <span className="font-mono">{kb.toLocaleString()} KB</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{b.created_at}</span>
                    {b.integrity_ok === 1 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-[var(--status-success-text)]">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Verified</span>
                        </span>
                      </>
                    )}
                    {b.integrity_ok === 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-[var(--status-error-text)]">
                          <AlertTriangle className="w-3 h-3" />
                          <span>Check failed</span>
                        </span>
                      </>
                    )}
                    {b.status !== 'OK' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[var(--status-warning-text)]">{b.status}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void act(b.id, () => api.post(`/api/settings/backups/${b.id}/verify`, {}), 'Verifying')}
                    className="btn-secondary px-2.5 py-1.5 rounded-lg text-[11px] cursor-pointer whitespace-nowrap"
                  >
                    Verify
                  </button>
                  {!isConfirming ? (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => setConfirmRestoreId(b.id)}
                      className="btn-danger px-2.5 py-1.5 rounded-lg text-[11px] cursor-pointer whitespace-nowrap"
                    >
                      Restore
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void act(b.id, () => api.post(`/api/settings/backups/${b.id}/restore`, {}), 'Restoring')}
                        className="btn-danger px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Confirm Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreId(null)}
                        className="btn-secondary px-2.5 py-1.5 rounded-lg text-[11px] cursor-pointer whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </>
                  )}
                </div>
              </div>
              <div className="h-1 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                <div
                  className="h-full rounded-sm bg-[var(--accent-cyan)]/70"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Worker Diagnostics &amp; Recovery</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Stuck jobs, failure diagnostics, and upcoming scheduled runs across the local &amp; cloud worker
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs">
          {health && (
            <span
              className={`font-mono font-semibold tabular-nums ${
                problemCount > 0 ? 'text-[var(--status-warning-text)]' : 'text-[var(--status-success-text)]'
              }`}
            >
              {problemCount === 0 ? 'Nominal' : `${problemCount} issue(s)`}
            </span>
          )}
          <button
            type="button"
            onClick={() => void load()}
            className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer"
          >
            Refresh
          </button>
        </div>
      </div>

      {error && <div className="banner-error text-xs px-3 py-2 rounded-lg">{error}</div>}
      {!health && !error && <p className="text-xs text-[var(--text-muted)]">Loading diagnostics…</p>}

      {health && (
        <div className="space-y-4">
          {problemCount === 0 ? (
            <div className="surface-inset rounded-xl px-4 py-3 text-xs text-[var(--status-success-text)] flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>All worker queues are healthy — zero stuck or failed jobs.</span>
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {health.stuck.map((j) => (
                <div key={j.id} className="surface-inset rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-[var(--status-warning-text)]">{j.job_type}</span>
                    <span className="text-[var(--text-muted)]">
                      {' '}· Stuck RUNNING since {j.updated_at} · Attempt {j.attempts}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void retry(j.id)}
                    className="btn-secondary px-2.5 py-1 rounded-lg text-[11px] shrink-0 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ))}
              {health.failures.map((j) => (
                <div key={j.id} className="surface-inset rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate">
                      <span className="font-mono font-semibold text-[var(--status-error-text)]">{j.job_type}</span>
                      <span className="text-[var(--text-muted)] tabular-nums">
                        {' '}· {j.status} · {j.attempts}/{j.max_attempts} · {j.updated_at}
                      </span>
                    </div>
                    {j.last_error && (
                      <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">{j.last_error}</div>
                    )}
                  </div>
                  {j.status !== 'DEAD_LETTER' && (
                    <button
                      type="button"
                      onClick={() => void retry(j.id)}
                      className="btn-secondary px-2.5 py-1 rounded-lg text-[11px] shrink-0 cursor-pointer"
                    >
                      Retry
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {health.nextRun.length > 0 && (
            <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
              <span className="text-[var(--text-muted)] font-medium">Upcoming Queue Runs:</span>
              {health.nextRun.map((r: any) => (
                <span key={r.job_type} className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                  <span className="text-[var(--accent-cyan)]">{r.job_type}</span> · {String(r.next_run || '').slice(0, 16)}
                </span>
              ))}
            </div>
          )}
        </div>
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

  const next7: number[] = Array.isArray(fc?.engagementTrend?.forecastNext7)
    ? fc.engagementTrend.forecastNext7.map((n: any) => Number(n || 0))
    : [];
  const maxNext7 = Math.max(1, ...next7);

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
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
            className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <TrendingUp className="w-3.5 h-3.5" />}
            <span>{busy ? 'Forecasting…' : 'Run Forecast'}</span>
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
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {fc.engagementTrend && (
                  <div className="lg:col-span-7 surface-inset rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs text-[var(--text-muted)]">7-Day Engagement Projection</div>
                        <div className="text-lg font-semibold text-[var(--text-primary)] font-mono tabular-nums">
                          {fc.engagementTrend.dailyChange >= 0 ? '+' : ''}
                          {fc.engagementTrend.dailyChange}/day
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-[var(--accent-cyan)]">
                        Confidence: {fc.engagementTrend.confidence}
                      </span>
                    </div>

                    {next7.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-7 gap-2 items-end h-16">
                          {next7.map((val, idx) => {
                            const h = Math.max(12, Math.round((val / maxNext7) * 100));
                            return (
                              <div key={idx} className="flex flex-col items-center gap-1 h-full justify-end">
                                <span className="text-[10px] font-mono tabular-nums text-[var(--text-secondary)]">
                                  {Math.round(val)}
                                </span>
                                <div className="w-full flex-1 flex items-end bg-[var(--bg-card)] rounded-sm overflow-hidden px-1 pb-0.5">
                                  <div
                                    className="w-full rounded-t-xs bg-[var(--accent-cyan)]"
                                    style={{ height: `${h}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <div className="grid grid-cols-7 gap-2 text-center text-[10px] font-mono text-[var(--text-muted)]">
                          {next7.map((_, idx) => (
                            <span key={idx}>D+{idx + 1}</span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {fc.followerTrend && (
                  <div className="lg:col-span-5 surface-inset rounded-xl p-4 flex flex-col justify-between gap-3">
                    <div>
                      <div className="text-xs text-[var(--text-muted)] mb-1">Projected Followers (30d)</div>
                      <div className="text-2xl font-semibold text-[var(--text-primary)] font-mono tabular-nums">
                        ~{Math.round(fc.followerTrend.forecastNext30).toLocaleString()}
                      </div>
                    </div>
                    <div className="space-y-1.5 text-xs">
                      <div className="flex justify-between">
                        <span className="text-[var(--text-muted)]">Daily Velocity</span>
                        <span className="font-mono tabular-nums text-[var(--accent-teal-hover)]">
                          {fc.followerTrend.dailyChange >= 0 ? '+' : ''}
                          {fc.followerTrend.dailyChange}/day
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[var(--text-muted)]">Model Confidence</span>
                        <span className="font-mono text-[var(--text-primary)]">{fc.followerTrend.confidence}</span>
                      </div>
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
    <SocialListeningVisual
      pages={pages}
      pageId={pageId}
      setPageId={setPageId}
      keywords={keywords}
      hits={hits}
      newKw={newKw}
      setNewKw={setNewKw}
      busy={busy}
      error={error}
      onAddKeyword={addKeyword}
      onRemoveKeyword={removeKeyword}
      onScan={scan}
    />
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
    <div className="surface-card rounded-2xl p-6 space-y-5">
      <div>
        <h2 className="text-base font-semibold text-[var(--text-primary)]">macOS Background &amp; Startup</h2>
        <p className="text-xs text-[var(--text-muted)] mt-0.5">
          Native menu bar app — close the window to keep automation running; quit explicitly from the tray.
        </p>
      </div>
      {msg && <div className="banner-info text-xs px-4 py-2.5 rounded-xl">{msg}</div>}

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3 surface-inset rounded-xl px-4 py-3.5">
          <div>
            <div className="text-xs font-semibold text-[var(--text-primary)]">Launch at Login</div>
            <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
              {loginEnabled === null ? 'Checking registration…' : loginEnabled ? 'Registered — starts at every login' : 'Not registered'}
              {' '}· managed by macOS Login Items
            </div>
          </div>
          <button
            type="button"
            onClick={() => void toggleLogin()}
            disabled={busy === 'login' || loginEnabled === null}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              loginEnabled ? 'btn-success' : 'btn-secondary'
            }`}
          >
            {loginEnabled ? 'Enabled' : 'Enable'}
          </button>
        </div>

        {rows.map((r) => {
          const active = Boolean(cfg?.[r.key]);
          return (
            <div key={r.key} className="flex items-center justify-between gap-4 surface-inset rounded-xl px-4 py-3.5">
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">{r.label}</div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{r.desc}</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={active}
                aria-label={r.label}
                disabled={!cfg || busy === r.key}
                onClick={() => void saveSetting(r.key, !active)}
                className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                  active ? 'bg-[var(--accent-teal)]' : 'bg-[var(--bg-hover)] border border-[var(--border-default)]'
                }`}
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-white shadow-sm transition-transform ${
                    active ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          );
        })}

        {cfg?.nativeNotifications && (
          <div className="surface-inset rounded-xl px-4 py-3.5 space-y-2.5">
            <div className="text-xs font-semibold text-[var(--text-primary)]">Quiet Hours</div>
            <div className="text-[11px] text-[var(--text-muted)]">
              Native notifications are silenced during this window (in-app toasts still appear).
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="time"
                value={cfg.quietHoursStart || ''}
                onChange={(e) => setCfg({ ...cfg, quietHoursStart: e.target.value || null })}
                className="app-input px-2.5 py-1.5 rounded-lg text-xs font-mono"
                aria-label="Quiet hours start"
              />
              <span className="text-[11px] text-[var(--text-muted)]">to</span>
              <input
                type="time"
                value={cfg.quietHoursEnd || ''}
                onChange={(e) => setCfg({ ...cfg, quietHoursEnd: e.target.value || null })}
                className="app-input px-2.5 py-1.5 rounded-lg text-xs font-mono"
                aria-label="Quiet hours end"
              />
              <button
                type="button"
                onClick={() => void saveQuietHours()}
                disabled={busy === 'quiet'}
                className="btn-primary px-3.5 py-1.5 rounded-lg text-xs cursor-pointer whitespace-nowrap"
              >
                Save Quiet Hours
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
