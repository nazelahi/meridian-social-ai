import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Plus,
  RefreshCw,
  Trash2,
  PauseCircle,
  PlayCircle,
  Globe,
  Shield,
  ArrowUpRight,
  BookOpen,
  Search,
  Sparkles,
  PenTool,
  Calendar,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { EngagementChart } from '../components/EngagementChart.tsx';
import { KpiCard } from '../components/KpiCard.tsx';
import {
  ActionCenterVisualGrid,
  ContentCalendarTimeline,
  DailyActivityChart,
  PipelineFlowVisual,
  PortfolioComparisonVisual,
  PortfolioHealthGauge,
  TopPostsVisualList,
} from '../components/DashboardVisuals.tsx';
import { computeSeriesChangePct, KpiSeriesPoint } from '../utils/kpiMetrics.ts';
import { useAutoRefresh } from '../useAutoRefresh.ts';
import { KnowledgeCategory, NavSection } from '../../shared/types.ts';

export interface PageSummary {
  id: string;
  meta_page_id: string;
  page_name: string;
  category: string;
  description: string;
  picture_url?: string | null;
  followers_count: number;
  connection_status: string;
  health_score: number;
  is_enabled?: number;
  auto_publish_enabled: number;
  auto_reply_enabled: number;
  autopilot_enabled?: number;
  autopilot_capabilities_json?: string;
  engagement_comment_mode?: string;
  engagement_messenger_mode?: string;
  research_enabled: number;
  lead_capture_enabled: number;
  emergency_paused: number;
  niche?: string;
  preferred_language?: string;
  brand_voice?: string;
  posting_frequency_per_day?: number;
}

export const DashboardView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId?: string;
  onNavigate: (tab: NavSection) => void;
  onOpenStudio?: (opts: { mode?: 'ai' | 'custom' | 'scheduled'; contentId?: string }) => void;
  onRefreshPages: () => Promise<void>;
}> = ({ api, pages, selectedPageId = 'all', onNavigate, onOpenStudio }) => {
  const [data, setData] = useState<{
    kpis: Record<string, number>;
    kpiTrends?: {
      publishedDaily?: KpiSeriesPoint[];
      topicsDaily?: KpiSeriesPoint[];
      commentsDaily?: KpiSeriesPoint[];
      aiRepliesDaily?: KpiSeriesPoint[];
      leadsDaily?: KpiSeriesPoint[];
    };
    engagementSeries: Array<{ date: string; reach: number; impressions?: number; engagement: number; linkClicks: number }>;
    recentApprovals: Array<Record<string, any>>;
    escalatedConversations: Array<Record<string, any>>;
    topPosts?: Array<Record<string, any>>;
    upcomingSchedule?: Array<Record<string, any>>;
    publishingActivity?: {
      customPostsCount: number;
      aiPostsCount: number;
      draftsCount: number;
      scheduledCount: number;
      failedCount: number;
      recentPosts: Array<Record<string, any>>;
    };
    actionItems?: { pendingComments: number; newLeads: number; failedJobsToday: number; expiringTokens: number };
    insights?: Array<{ type: string; text: string; severity: 'info' | 'warning' | 'critical' }>;
    generatedAt?: string;
  } | null>(null);
  const [portfolio, setPortfolio] = useState<Array<Record<string, any>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, portRes] = await Promise.all([
        api.get<typeof data>('/api/dashboard/overview'),
        api.get<{ pages: Array<Record<string, any>> }>('/api/analytics/portfolio-comparison'),
      ]);
      setData(res);
      setPortfolio(portRes.pages);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useAutoRefresh(load, 60_000);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <KpiCard key={i} title="" value={0} loading />
          ))}
        </div>
        <div className="h-72 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-64 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] animate-pulse" />
          <div className="lg:col-span-5 h-64 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] animate-pulse" />
        </div>
      </div>
    );
  }

  const k = data?.kpis ?? {};
  const trends = data?.kpiTrends ?? {};
  const reachSeries: KpiSeriesPoint[] = (data?.engagementSeries ?? []).map((d) => ({
    label: d.date,
    value: Number(d.reach || 0),
  }));
  const engSeries: KpiSeriesPoint[] = (data?.engagementSeries ?? []).map((d) => ({
    label: d.date,
    value: Number(d.engagement || 0),
  }));

  const scopedPages =
    selectedPageId !== 'all' ? pages.filter((p) => p.id === selectedPageId) : pages;
  const activePagesList = pages.filter((p) => !p.emergency_paused && p.connection_status !== 'DISCONNECTED');
  const dailyPostTarget = activePagesList.reduce(
    (sum, p) => sum + Number(p.posting_frequency_per_day ?? 1),
    0
  );

  const overallReach = Number(k.overallReach ?? 0);
  const overallEng = Number(k.overallEngagement ?? 0);
  const engRatePct = overallReach > 0 ? Number(((overallEng / overallReach) * 100).toFixed(2)) : 0;
  const publishTargetPct =
    dailyPostTarget > 0
      ? Math.min(100, Math.round(((k.postsPublishedToday ?? 0) / dailyPostTarget) * 100))
      : (k.postsPublishedToday ?? 0) > 0
        ? 100
        : 0;

  const attentionItems: Array<{ label: string; count: number; target: NavSection; severity: 'critical' | 'warning' | 'info' }> = (
    [
      { label: 'posts awaiting approval', count: k.awaitingApproval ?? 0, target: 'queue', severity: 'warning' },
      { label: 'escalated conversations', count: data?.escalatedConversations?.length ?? 0, target: 'inbox', severity: 'critical' },
      { label: 'publishing failures', count: k.publishingFailures ?? 0, target: 'queue', severity: 'critical' },
      { label: 'new leads', count: k.newLeads ?? 0, target: 'leads', severity: 'info' },
    ] as Array<{ label: string; count: number; target: NavSection; severity: 'critical' | 'warning' | 'info' }>
  ).filter((i) => i.count > 0);

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Executive Command</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Visual telemetry, pipeline flow, and live AI operations across your connected Pages.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => (onOpenStudio ? onOpenStudio({ mode: 'custom' }) : onNavigate('studio'))}
            className="btn-teal inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <PenTool className="w-3.5 h-3.5" />
            <span>Create Custom Post</span>
          </button>
          <button
            type="button"
            onClick={() => (onOpenStudio ? onOpenStudio({ mode: 'ai' }) : onNavigate('studio'))}
            className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Generate AI Post</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('calendar')}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            <Calendar className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
            <span>Open Content Calendar</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('queue')}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Queue</span>
          </button>
          <button
            type="button"
            onClick={load}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-xl banner-error text-sm">
          {error}
        </div>
      )}

      {attentionItems.length > 0 && (
        <button
          type="button"
          onClick={() => onNavigate(attentionItems[0].target)}
          className={`w-full text-left px-4 py-3 rounded-xl border text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2 cursor-pointer transition-colors ${
            attentionItems.some((i) => i.severity === 'critical')
              ? 'banner-error border-[var(--status-error-border)]'
              : 'banner-warning border-[var(--status-warning-border)]'
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {attentionItems.reduce((s, i) => s + i.count, 0)} items need attention
            </span>
            <span className="text-[var(--text-secondary)]">
              {attentionItems.map((i) => `${i.count} ${i.label}`).join(' · ')}
            </span>
          </div>
          <span className="inline-flex items-center gap-1 font-medium underline underline-offset-2 shrink-0">
            Review <ArrowUpRight className="w-3.5 h-3.5" />
          </span>
        </button>
      )}

      {pages.length === 0 && (
        <div className="surface-elevated rounded-2xl p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">No Facebook Pages Connected Yet</h2>
            <p className="text-sm text-[var(--text-secondary)] mt-1">
              Connect live Facebook Pages via official Meta OAuth in Integration Center to populate charts, research, and publishing pipelines.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('integrations')}
              className="btn-primary px-4 py-2 rounded-lg text-xs cursor-pointer whitespace-nowrap"
            >
              Connect Meta OAuth
            </button>
          </div>
        </div>
      )}

      {/* Row 1: 4 Graphical KPI Telemetry Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
        <KpiCard
          title="Total Reach"
          value={overallReach}
          visualization={reachSeries.length >= 2 ? 'sparkline' : 'none'}
          series={reachSeries}
          changePct={computeSeriesChangePct(reachSeries)}
          comparisonLabel={reachSeries.length >= 2 ? `${reachSeries.length}d reach trend` : 'Sync Insights'}
          chartColor="cyan"
          onClick={() => onNavigate('analytics')}
        />
        <KpiCard
          title="Overall Engagement"
          value={overallEng}
          visualization={engSeries.length >= 2 ? 'sparkline' : 'none'}
          series={engSeries}
          changePct={computeSeriesChangePct(engSeries)}
          comparisonLabel={engRatePct > 0 ? `${engRatePct}% avg eng. rate` : 'All interactions'}
          chartColor="teal"
          onClick={() => onNavigate('analytics')}
        />
        <KpiCard
          title="Published Today"
          value={k.postsPublishedToday ?? 0}
          unit={dailyPostTarget > 0 ? `/ ${dailyPostTarget} goal` : undefined}
          visualization="ring"
          progress={{
            value: k.postsPublishedToday ?? 0,
            max: dailyPostTarget > 0 ? dailyPostTarget : 1,
            label: `${publishTargetPct}%`,
          }}
          tone={(k.awaitingApproval ?? 0) > 0 ? 'warning' : 'success'}
          chartColor={(k.awaitingApproval ?? 0) > 0 ? 'warning' : 'teal'}
          comparisonLabel={`${k.scheduledPosts ?? 0} scheduled · ${k.awaitingApproval ?? 0} review`}
          onClick={() => onNavigate('queue')}
        />
        <KpiCard
          title="Leads & AI Replies"
          value={k.totalLeads ?? 0}
          unit="leads"
          visualization={
            (trends.leadsDaily?.length ?? 0) >= 2 || (trends.aiRepliesDaily?.length ?? 0) >= 2 ? 'bar' : 'none'
          }
          series={(trends.leadsDaily?.length ?? 0) >= 2 ? trends.leadsDaily : trends.aiRepliesDaily}
          changePct={computeSeriesChangePct(trends.leadsDaily)}
          comparisonLabel={`${k.newLeads ?? 0} new · ${k.aiReplies ?? 0} AI replies`}
          chartColor="cyan"
          onClick={() => onNavigate('leads')}
        />
      </div>

      {/* Row 2: Interactive Multi-Series Performance Chart */}
      <div className="surface-card rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Performance Overview</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Reach, impressions, engagement, and link clicks — last 14 days
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('analytics')}
            className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer whitespace-nowrap shrink-0"
          >
            Full Analytics
          </button>
        </div>
        <EngagementChart data={data?.engagementSeries ?? []} />
      </div>

      {/* Row 3: Content Pipeline + 14-Day Activity Pulse (7 cols) | Portfolio Health & AI Director (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 surface-card rounded-2xl p-6 flex flex-col justify-between gap-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Pipeline &amp; Activity Telemetry</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                End-to-end content flow and 14-day output velocity
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('studio')}
              className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer whitespace-nowrap shrink-0"
            >
              Open Studio
            </button>
          </div>

          <PipelineFlowVisual
            trendingTopics={k.trendingTopics ?? 0}
            awaitingApproval={k.awaitingApproval ?? 0}
            scheduledPosts={k.scheduledPosts ?? 0}
            publishedToday={k.postsPublishedToday ?? 0}
            failures={k.publishingFailures ?? 0}
            dailyTarget={dailyPostTarget}
            onNavigate={onNavigate}
          />

          <DailyActivityChart trends={trends} />
        </div>

        <div className="lg:col-span-5 surface-card rounded-2xl p-6 flex flex-col justify-between gap-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Portfolio Health &amp; AI Director</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                {data?.generatedAt ? `Updated ${new Date(data.generatedAt).toLocaleTimeString()}` : 'Live workspace diagnostics'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('director')}
              className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer whitespace-nowrap shrink-0"
            >
              Open Director
            </button>
          </div>

          <PortfolioHealthGauge pages={scopedPages.length > 0 ? scopedPages : pages} onNavigate={onNavigate} />

          <div className="pt-4 border-t border-[var(--border-subtle)] space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent-cyan)] shrink-0" />
              <span>Director Signals</span>
            </div>
            {(data?.insights ?? []).length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No insights yet — connect a Page and generate content to see recommendations.
              </p>
            ) : (
              <ul className="space-y-2">
                {(data?.insights ?? []).slice(0, 4).map((ins, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs">
                    {ins.severity === 'critical' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-error-text)] shrink-0 mt-0.5" />
                    ) : ins.severity === 'warning' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-warning-text)] shrink-0 mt-0.5" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent-cyan)] shrink-0 mt-0.5" />
                    )}
                    <span className="text-[var(--text-secondary)] leading-relaxed">{ins.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Row 4: Action Matrix (5 cols) | Content Calendar Timeline (7 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-5 flex [&>*]:w-full">
          <ActionCenterVisualGrid
            awaitingApproval={k.awaitingApproval ?? 0}
            pendingComments={data?.actionItems?.pendingComments ?? 0}
            escalatedCount={data?.escalatedConversations?.length ?? 0}
            newLeads={data?.actionItems?.newLeads ?? 0}
            failedJobsToday={data?.actionItems?.failedJobsToday ?? 0}
            expiringTokens={data?.actionItems?.expiringTokens ?? 0}
            onNavigate={onNavigate}
          />
        </div>

        <div className="lg:col-span-7 flex [&>*]:w-full">
          <ContentCalendarTimeline
            upcomingSchedule={data?.upcomingSchedule ?? []}
            onNavigate={onNavigate}
          />
        </div>
      </div>

      {/* Compact Publishing Activity Summary */}
      {data?.publishingActivity && (
        <div className="surface-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Publishing Activity</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Unified Custom &amp; AI content inventory across drafts, scheduled posts, and recent runs.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
              <span className="text-[var(--accent-teal)]">
                Custom: {data.publishingActivity.customPostsCount}
              </span>
              <span className="text-[var(--accent-cyan)]">
                AI: {data.publishingActivity.aiPostsCount}
              </span>
              <span className="text-[var(--text-secondary)]">
                Drafts: {data.publishingActivity.draftsCount}
              </span>
              <span className="text-[var(--text-primary)]">
                Scheduled: {data.publishingActivity.scheduledCount}
              </span>
              {data.publishingActivity.failedCount > 0 && (
                <span className="text-[var(--status-error-text)]">
                  Failed: {data.publishingActivity.failedCount}
                </span>
              )}
              <button
                type="button"
                onClick={() => onNavigate('queue')}
                className="font-sans font-medium text-[var(--accent-cyan)] hover:underline cursor-pointer"
              >
                Open Library
              </button>
            </div>
          </div>

          {data.publishingActivity.recentPosts.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {data.publishingActivity.recentPosts.slice(0, 6).map((rp) => (
                <button
                  key={rp.id}
                  type="button"
                  onClick={() =>
                    onOpenStudio ? onOpenStudio({ contentId: rp.id }) : onNavigate('queue')
                  }
                  className="surface-inset rounded-xl p-3 text-left hover:border-[var(--border-selected)] transition-colors cursor-pointer space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                    <span className={rp.content_origin === 'custom' ? 'text-[var(--accent-teal)]' : 'text-[var(--accent-cyan)]'}>
                      {rp.content_origin === 'custom' ? 'Custom' : 'AI'} · {String(rp.post_format || 'text').replace(/_/g, ' ')}
                    </span>
                    <span className="text-[var(--text-muted)]">{rp.lifecycle_status}</span>
                  </div>
                  <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                    {rp.headline || '(Custom Post)'}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">{rp.page_name}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Row 5: Top Performing Content (with Stacked Engagement Composition Bars) */}
      <TopPostsVisualList topPosts={data?.topPosts ?? []} onNavigate={onNavigate} />

      {/* Row 6: Cross-Page Portfolio Comparison Chart + Telemetry Table */}
      <PortfolioComparisonVisual portfolio={portfolio} pages={pages} onNavigate={onNavigate} />
    </div>
  );
};

export const PagesView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
  onSelectPage: (id: string) => void;
  onRefreshPages: () => Promise<void>;
  onNavigate?: (nav: NavSection) => void;
}> = ({ api, pages, selectedPageId, onSelectPage, onRefreshPages, onNavigate }) => {
  const [detail, setDetail] = useState<any>(null);
  const [pagePortfolio, setPagePortfolio] = useState<Array<Record<string, any>>>([]);
  const [pageAnalytics, setPageAnalytics] = useState<any>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newPage, setNewPage] = useState({ pageName: '', category: 'Technology & Media', niche: '', brandVoice: '' });
  const [saving, setSaving] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [brandProposal, setBrandProposal] = useState<Record<string, any> | null>(null);
  const [brandBusy, setBrandBusy] = useState(false);

  const [profileForm, setProfileForm] = useState({
    niche: '',
    audienceSummary: '',
    preferredLanguage: 'English',
    preferredRegion: 'Global',
    culturalNotes: '',
    preferredWritingStyle: '',
    brandVoice: '',
    contentCategories: '',
    topicsToAvoid: '',
    businessDescription: '',
    productsServices: '',
    brandPersonality: '',
    forbiddenPhrases: '',
    preferredHashtags: '',
    competitorRefs: '',
    postingFrequencyPerDay: 2,
    targetWordCountMin: 300,
    targetWordCountMax: 400,
    templateStyle: 'tech_horizon',
    defaultAspectRatio: '16:9',
    timezone: 'America/Los_Angeles',
  });

  // Page Knowledge Center & Learning Profile state
  const [knowledgeItems, setKnowledgeItems] = useState<Array<Record<string, any>>>([]);
  const [kbForm, setKbForm] = useState({
    category: 'product' as KnowledgeCategory,
    title: '',
    content: '',
    expiresAt: '',
  });
  const [docIngestText, setDocIngestText] = useState('');
  const [learningData, setLearningData] = useState<{ learnedPatterns: string[]; feedbackHistory: any[] }>({
    learnedPatterns: [],
    feedbackHistory: [],
  });
  const [confirmDisconnectId, setConfirmDisconnectId] = useState<string | null>(null);

  const activeId = selectedPageId !== 'all' ? selectedPageId : pages[0]?.id;

  useEffect(() => {
    if (pages.length === 0) {
      setPagePortfolio([]);
      setPageAnalytics(null);
      return;
    }
    let cancelled = false;
    setStatsLoading(true);
    const q = selectedPageId !== 'all' ? `?pageId=${selectedPageId}` : '';
    Promise.all([
      api.get<{ pages: Array<Record<string, any>> }>('/api/analytics/portfolio-comparison'),
      api.get<any>(`/api/analytics${q}`),
    ])
      .then(([portRes, anRes]) => {
        if (cancelled) return;
        setPagePortfolio(portRes.pages || []);
        setPageAnalytics(anRes);
      })
      .catch(() => {
        if (!cancelled) {
          setPagePortfolio([]);
          setPageAnalytics(null);
        }
      })
      .finally(() => {
        if (!cancelled) setStatsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPageId, pages]);

  const loadDetail = async (id: string) => {
    try {
      const [res, kbRes, learnRes] = await Promise.all([
        api.get<any>(`/api/pages/${id}`),
        api.get<{ items: Array<Record<string, any>> }>(`/api/pages/${id}/knowledge`),
        api.get<{ learnedPatterns: string[]; feedbackHistory: any[] }>(`/api/pages/${id}/learning`),
      ]);
      setDetail(res);
      setBrandProposal(res.profile?.auto_profile_json ? JSON.parse(res.profile.auto_profile_json) : null);
      setKnowledgeItems(kbRes.items);
      setLearningData({
        learnedPatterns: learnRes.learnedPatterns || [],
        feedbackHistory: learnRes.feedbackHistory || [],
      });
      const p = res.profile ?? {};
      const b = res.brand ?? {};
      const s = res.schedule ?? {};
      setProfileForm({
        niche: p.niche || '',
        audienceSummary: p.audience_summary || '',
        preferredLanguage: p.preferred_language || 'English',
        preferredRegion: p.preferred_region || 'Global',
        culturalNotes: p.cultural_notes || '',
        preferredWritingStyle: p.preferred_writing_style || '',
        brandVoice: p.brand_voice || '',
        contentCategories: JSON.parse(p.content_categories_json || '[]').join(', '),
        topicsToAvoid: JSON.parse(p.topics_to_avoid_json || '[]').join(', '),
        businessDescription: p.business_description || '',
        productsServices: JSON.parse(p.products_services_json || '[]').join(', '),
        brandPersonality: p.brand_personality || '',
        forbiddenPhrases: JSON.parse(p.forbidden_phrases_json || '[]').join(', '),
        preferredHashtags: JSON.parse(p.preferred_hashtags_json || '[]').join(', '),
        competitorRefs: JSON.parse(p.competitor_refs_json || '[]').join(', '),
        postingFrequencyPerDay: p.posting_frequency_per_day ?? 2,
        targetWordCountMin: p.target_word_count_min ?? 300,
        targetWordCountMax: p.target_word_count_max ?? 400,
        templateStyle: b.template_style || 'tech_horizon',
        defaultAspectRatio: b.default_aspect_ratio || '16:9',
        timezone: s.timezone || 'America/Los_Angeles',
      });
    } catch {
      setDetail(null);
    }
  };

  useEffect(() => {
    if (activeId) void loadDetail(activeId);
    else setDetail(null);
  }, [activeId]);

  const handleToggle = async (page: PageSummary, field: string, value: boolean) => {
    await api.patch(`/api/pages/${page.id}`, { [field]: value });
    await onRefreshPages();
    if (activeId === page.id) await loadDetail(page.id);
  };

  const handleBrandAnalyze = async () => {
    if (!activeId) return;
    setBrandBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.post<{ proposal: Record<string, any> }>(`/api/pages/${activeId}/brand-profile/analyze`, {});
      setBrandProposal(res.proposal);
      setStatusMsg(`Brand profile detected from ${res.proposal.sampleSize} posts (${res.proposal.confidence} confidence) — review below, then Apply if correct.`);
    } catch (err: any) {
      setStatusMsg(err.message);
    } finally {
      setBrandBusy(false);
    }
  };

  const handleBrandApply = async () => {
    if (!activeId) return;
    setBrandBusy(true);
    try {
      const res = await api.post<{ applied: string[] }>(`/api/pages/${activeId}/brand-profile/apply`, {});
      setStatusMsg(`Applied detected profile: ${res.applied.join(', ')}.`);
      await loadDetail(activeId);
    } catch (err: any) {
      setStatusMsg(err.message);
    } finally {
      setBrandBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await api.patch(`/api/pages/${activeId}/intelligence`, {
        ...profileForm,
        contentCategories: profileForm.contentCategories.split(',').map((s) => s.trim()).filter(Boolean),
        topicsToAvoid: profileForm.topicsToAvoid.split(',').map((s) => s.trim()).filter(Boolean),
        businessDescription: profileForm.businessDescription,
        productsServices: profileForm.productsServices.split(',').map((s) => s.trim()).filter(Boolean),
        brandPersonality: profileForm.brandPersonality,
        forbiddenPhrases: profileForm.forbiddenPhrases.split(',').map((s) => s.trim()).filter(Boolean),
        preferredHashtags: profileForm.preferredHashtags.split(',').map((s) => s.trim()).filter(Boolean),
        competitorRefs: profileForm.competitorRefs.split(',').map((s) => s.trim()).filter(Boolean),
      });
      await onRefreshPages();
      await loadDetail(activeId);
      setStatusMsg('Isolated Page Intelligence Profile saved.');
    } finally {
      setSaving(false);
    }
  };

  const handleAnalyze = async () => {
    if (!activeId) return;
    setAnalyzing(true);
    setStatusMsg(null);
    try {
      await api.post(`/api/pages/${activeId}/analyze`);
      await loadDetail(activeId);
      setStatusMsg('Gemini Page Understanding Agent updated this Page profile.');
    } catch (err: any) {
      setStatusMsg(err.message);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleDisconnect = async (id: string) => {
    await api.del(`/api/pages/${id}`);
    await onRefreshPages();
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">My Facebook Pages</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Unlimited authorized Pages with strictly isolated intelligence profiles, permissions, and automation controls.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('integrations')}
              className="btn-accent-subtle inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Connect with Facebook</span>
            </button>
          )}
        </div>
      </div>


      {pages.length > 0 && (() => {
        const scopedPages =
          selectedPageId !== 'all' ? pages.filter((p) => p.id === selectedPageId) : pages;
        const scopedPortfolio =
          selectedPageId !== 'all'
            ? pagePortfolio.filter((r) => r.id === selectedPageId)
            : pagePortfolio;
        const totalFollowers = scopedPages.reduce((sum, p) => sum + Number(p.followers_count || 0), 0);
        const avgHealth =
          scopedPages.length > 0
            ? Math.round(scopedPages.reduce((sum, p) => sum + Number(p.health_score || 0), 0) / scopedPages.length)
            : 0;
        const activeScoped = scopedPages.filter(
          (p) => !p.emergency_paused && p.connection_status !== 'DISCONNECTED'
        ).length;
        const totalPublished = scopedPortfolio.reduce((sum, r) => sum + Number(r.published_posts || 0), 0);
        const totalReach = scopedPortfolio.reduce((sum, r) => sum + Number(r.total_reach || 0), 0);
        const totalEng = scopedPortfolio.reduce((sum, r) => sum + Number(r.total_engagement || 0), 0);
        const scopedEngRate = totalReach > 0 ? Number(((totalEng / totalReach) * 100).toFixed(2)) : 0;

        const dailySeries: Array<Record<string, any>> = pageAnalytics?.dailySeries ?? [];
        const followerTrend: KpiSeriesPoint[] =
          selectedPageId !== 'all'
            ? dailySeries.map((d) => ({ label: d.metric_date, value: Number(d.followers_total || 0) }))
            : scopedPages.map((p) => ({ label: p.page_name, value: Number(p.followers_count || 0) }));
        const engRateSeries: KpiSeriesPoint[] = dailySeries.map((d) => ({
          label: d.metric_date,
          value: Number(d.reach || 0) > 0 ? Number(((Number(d.engagement || 0) / Number(d.reach || 1)) * 100).toFixed(2)) : 0,
        }));
        const postsBarSeries: KpiSeriesPoint[] = scopedPortfolio.map((r) => ({
          label: r.page_name,
          value: Number(r.published_posts || 0),
        }));
        const followerGrowthNet = Number(pageAnalytics?.totals?.followerGrowth ?? 0);

        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 items-stretch">
            <KpiCard
              loading={statsLoading && pagePortfolio.length === 0}
              title={selectedPageId !== 'all' ? 'Page Followers' : 'Total Page Followers'}
              value={totalFollowers}
              visualization={
                selectedPageId !== 'all'
                  ? followerTrend.length >= 2
                    ? 'sparkline'
                    : 'none'
                  : followerTrend.length >= 2
                    ? 'bar'
                    : 'none'
              }
              series={followerTrend}
              comparisonLabel={
                followerGrowthNet !== 0
                  ? `${followerGrowthNet > 0 ? '+' : ''}${followerGrowthNet.toLocaleString()} net growth`
                  : `${scopedPages.length} Page(s)`
              }
              chartColor="cyan"
            />
            <KpiCard
              loading={statsLoading && pagePortfolio.length === 0}
              title="Page Health Score"
              value={avgHealth}
              unit="%"
              tone={avgHealth >= 80 ? 'success' : avgHealth >= 50 ? 'warning' : 'danger'}
              visualization="ring"
              progress={{ value: avgHealth, max: 100 }}
              comparisonLabel={`${activeScoped}/${scopedPages.length} active`}
              chartColor={avgHealth >= 80 ? 'teal' : avgHealth >= 50 ? 'warning' : 'danger'}
            />
            <KpiCard
              loading={statsLoading && pagePortfolio.length === 0}
              title="Published Posts"
              value={totalPublished}
              visualization={scopedPortfolio.length >= 2 ? 'bar' : 'none'}
              series={postsBarSeries}
              comparisonLabel={
                scopedPortfolio.length >= 2 ? 'Across connected Pages' : 'Confirmed Meta posts'
              }
              chartColor="teal"
            />
            <KpiCard
              loading={statsLoading && pagePortfolio.length === 0}
              title="Page Engagement Rate"
              value={scopedEngRate}
              unit="%"
              visualization="sparkline"
              series={engRateSeries}
              changePct={computeSeriesChangePct(engRateSeries)}
              comparisonLabel={
                engRateSeries.length >= 2 ? `${engRateSeries.length}d rate trend` : `${totalEng.toLocaleString()} engagements`
              }
              chartColor="cyan"
            />
          </div>
        );
      })()}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {pages.map((pg) => {
          const isSelected = pg.id === activeId;
          const isConfirming = confirmDisconnectId === pg.id;
          const healthScore = Math.max(0, Math.min(100, Number(pg.health_score || 0)));
          const portRow = pagePortfolio.find((r) => r.id === pg.id);
          return (
            <div
              key={pg.id}
              onClick={() => onSelectPage(pg.id)}
              className={`rounded-2xl p-5 cursor-pointer transition-colors border flex flex-col justify-between gap-4 ${
                isSelected
                  ? 'bg-[var(--bg-selected)] border-[var(--border-selected)] shadow-[var(--glow-active)]'
                  : 'surface-card hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {pg.picture_url ? (
                      <img
                        src={pg.picture_url}
                        alt={pg.page_name}
                        referrerPolicy="no-referrer"
                        className="w-10 h-10 rounded-xl object-cover border border-[var(--border-default)] shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-xl bg-[var(--bg-inset)] border border-[var(--border-default)] flex items-center justify-center text-xs font-semibold font-mono text-[var(--accent-cyan)] shrink-0">
                        {pg.page_name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-[var(--text-primary)] truncate">{pg.page_name}</h3>
                      <div className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
                        {pg.category} ·{' '}
                        <span className="tabular-nums font-mono">{pg.followers_count.toLocaleString()}</span> followers
                      </div>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-mono tabular-nums shrink-0 ${
                      pg.emergency_paused ? 'text-[var(--status-warning-text)]' : 'text-[var(--status-success-text)]'
                    }`}
                  >
                    {pg.emergency_paused ? 'PAUSED' : pg.connection_status}
                  </span>
                </div>

                {/* Health & Output Micro Telemetry */}
                <div className="surface-inset rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[var(--text-muted)]">Page Health</span>
                    <span className="font-mono tabular-nums font-semibold text-[var(--accent-teal-hover)]">
                      {healthScore}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                    <div
                      className="h-full rounded-sm transition-all duration-300"
                      style={{
                        width: `${Math.max(4, healthScore)}%`,
                        backgroundColor:
                          healthScore >= 80
                            ? 'var(--accent-teal)'
                            : healthScore >= 50
                              ? 'var(--status-warning)'
                              : 'var(--status-error)',
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] pt-0.5 tabular-nums font-mono">
                    <span>{Number(portRow?.published_posts || 0)} published</span>
                    <span>{Number(portRow?.total_reach || 0).toLocaleString()} reach</span>
                  </div>
                </div>
              </div>

              <div
                className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleToggle(pg, 'autopilotEnabled', !(pg.autopilot_enabled ?? 0))}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                      pg.autopilot_enabled
                        ? 'btn-accent-subtle'
                        : 'btn-secondary text-[var(--text-muted)]'
                    }`}
                  >
                    Autopilot: {pg.autopilot_enabled ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggle(pg, 'autoPublishEnabled', !pg.auto_publish_enabled)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                      pg.auto_publish_enabled
                        ? 'btn-accent-subtle'
                        : 'btn-secondary text-[var(--text-muted)]'
                    }`}
                  >
                    Auto-Publish: {pg.auto_publish_enabled ? 'On' : 'Off'}
                  </button>
                </div>

                {isConfirming ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDisconnectId(null);
                        void handleDisconnect(pg.id);
                      }}
                      className="btn-danger px-2 py-1 rounded text-[11px] font-medium cursor-pointer"
                    >
                      Disconnect
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDisconnectId(null)}
                      className="btn-secondary px-2 py-1 rounded text-[11px] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggle(pg, 'emergencyPaused', !pg.emergency_paused)}
                      title={pg.emergency_paused ? 'Resume Page' : 'Pause Page'}
                      aria-label={pg.emergency_paused ? 'Resume Page' : 'Pause Page'}
                      className="btn-secondary p-1.5 rounded cursor-pointer"
                    >
                      {pg.emergency_paused ? <PlayCircle className="w-3.5 h-3.5" /> : <PauseCircle className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDisconnectId(pg.id)}
                      title="Disconnect Page"
                      aria-label="Disconnect Page"
                      className="btn-secondary p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--status-error-text)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {detail?.page && (() => {
        const profileSignals = [
          profileForm.niche,
          profileForm.audienceSummary,
          profileForm.brandVoice,
          profileForm.preferredWritingStyle,
          profileForm.contentCategories,
          profileForm.businessDescription,
          profileForm.productsServices,
          profileForm.brandPersonality,
        ];
        const filledCount = profileSignals.filter((v) => String(v || '').trim().length > 0).length;
        const completenessPct = Math.round((filledCount / profileSignals.length) * 100);
        const perms = detail.permissions ?? [];
        const grantedCount = perms.filter((p: any) => p.status === 'GRANTED').length;
        const grantPct = perms.length > 0 ? Math.round((grantedCount / perms.length) * 100) : 0;

        const kbCounts = new Map<string, number>();
        for (const item of knowledgeItems) {
          const cat = String(item.category || 'other');
          kbCounts.set(cat, (kbCounts.get(cat) ?? 0) + 1);
        }
        const topKbCats = Array.from(kbCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);

        const fbCounts = new Map<string, number>();
        for (const f of learningData.feedbackHistory) {
          const t = String(f.feedback_type || 'FEEDBACK');
          fbCounts.set(t, (fbCounts.get(t) ?? 0) + 1);
        }
        const topFbTypes = Array.from(fbCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);

        return (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleSaveProfile} className="lg:col-span-8 surface-card rounded-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                  Isolated Intelligence Profile: {detail.page.page_name}
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  AI agents read strictly from this profile—zero cross-Page data bleed.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAnalyze}
                disabled={analyzing}
                className="btn-accent-subtle inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${analyzing ? 'animate-spin' : ''}`} />
                <span>{analyzing ? 'Analyzing...' : 'Refresh with Page Agent'}</span>
              </button>
            </div>

            {/* Visual Profile Readiness Bar */}
            <div className="surface-inset rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)] font-medium">
                  Brand &amp; Audience Signal Completeness
                </span>
                <span className="font-mono tabular-nums text-[var(--accent-cyan)] font-semibold">
                  {filledCount}/{profileSignals.length} fields ({completenessPct}%)
                </span>
              </div>
              <div className="h-2 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                <div
                  className="h-full rounded-sm transition-all duration-300"
                  style={{
                    width: `${Math.max(4, completenessPct)}%`,
                    backgroundColor: completenessPct >= 75 ? 'var(--accent-teal)' : 'var(--accent-cyan)',
                  }}
                />
              </div>
            </div>

            {statusMsg && (
              <div className="px-4 py-2.5 rounded-lg banner-info text-xs">
                {statusMsg}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">Niche &amp; Focus</label>
                <input
                  value={profileForm.niche}
                  onChange={(e) => setProfileForm({ ...profileForm, niche: e.target.value })}
                  className="app-input w-full px-3 py-2 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">Preferred Language</label>
                <input
                  value={profileForm.preferredLanguage}
                  onChange={(e) => setProfileForm({ ...profileForm, preferredLanguage: e.target.value })}
                  className="app-input w-full px-3 py-2 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">Target Region / Locale</label>
                <input
                  value={profileForm.preferredRegion}
                  onChange={(e) => setProfileForm({ ...profileForm, preferredRegion: e.target.value })}
                  placeholder="North America, UK, UAE, LATAM..."
                  className="app-input w-full px-3 py-2 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">Regional Cultural Guidance</label>
                <input
                  value={profileForm.culturalNotes}
                  onChange={(e) => setProfileForm({ ...profileForm, culturalNotes: e.target.value })}
                  placeholder="Currency, local idioms, compliance disclaimers"
                  className="app-input w-full px-3 py-2 rounded-lg text-sm"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs text-[var(--text-secondary)] mb-1">Target Audience</label>
                <input
                  value={profileForm.audienceSummary}
                  onChange={(e) => setProfileForm({ ...profileForm, audienceSummary: e.target.value })}
                  className="app-input w-full px-3 py-2 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">Brand Voice</label>
                <input
                  value={profileForm.brandVoice}
                  onChange={(e) => setProfileForm({ ...profileForm, brandVoice: e.target.value })}
                  className="app-input w-full px-3 py-2 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">Writing Style</label>
                <input
                  value={profileForm.preferredWritingStyle}
                  onChange={(e) => setProfileForm({ ...profileForm, preferredWritingStyle: e.target.value })}
                  className="app-input w-full px-3 py-2 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">Content Categories (comma separated)</label>
                <input
                  value={profileForm.contentCategories}
                  onChange={(e) => setProfileForm({ ...profileForm, contentCategories: e.target.value })}
                  className="app-input w-full px-3 py-2 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">Topics to Avoid (comma separated)</label>
                <input
                  value={profileForm.topicsToAvoid}
                  onChange={(e) => setProfileForm({ ...profileForm, topicsToAvoid: e.target.value })}
                  className="app-input w-full px-3 py-2 rounded-lg text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Business Description</label>
                  <input
                    value={profileForm.businessDescription}
                    onChange={(e) => setProfileForm({ ...profileForm, businessDescription: e.target.value })}
                    className="app-input w-full px-3 py-2 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Brand Personality</label>
                  <input
                    value={profileForm.brandPersonality}
                    onChange={(e) => setProfileForm({ ...profileForm, brandPersonality: e.target.value })}
                    className="app-input w-full px-3 py-2 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Products &amp; Services (comma separated)</label>
                  <input
                    value={profileForm.productsServices}
                    onChange={(e) => setProfileForm({ ...profileForm, productsServices: e.target.value })}
                    className="app-input w-full px-3 py-2 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Preferred Hashtags (comma separated)</label>
                  <input
                    value={profileForm.preferredHashtags}
                    onChange={(e) => setProfileForm({ ...profileForm, preferredHashtags: e.target.value })}
                    className="app-input w-full px-3 py-2 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Forbidden Phrases (comma separated — hard block)</label>
                  <input
                    value={profileForm.forbiddenPhrases}
                    onChange={(e) => setProfileForm({ ...profileForm, forbiddenPhrases: e.target.value })}
                    className="app-input w-full px-3 py-2 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Competitor References (comma separated)</label>
                  <input
                    value={profileForm.competitorRefs}
                    onChange={(e) => setProfileForm({ ...profileForm, competitorRefs: e.target.value })}
                    className="app-input w-full px-3 py-2 rounded-lg text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Posts/Day</label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={profileForm.postingFrequencyPerDay}
                    onChange={(e) => setProfileForm({ ...profileForm, postingFrequencyPerDay: Number(e.target.value) })}
                    className="app-input w-full px-3 py-2 rounded-lg text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Min Words</label>
                  <input
                    type="number"
                    min={100}
                    max={600}
                    value={profileForm.targetWordCountMin}
                    onChange={(e) => setProfileForm({ ...profileForm, targetWordCountMin: Number(e.target.value) })}
                    className="app-input w-full px-3 py-2 rounded-lg text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Max Words</label>
                  <input
                    type="number"
                    min={150}
                    max={800}
                    value={profileForm.targetWordCountMax}
                    onChange={(e) => setProfileForm({ ...profileForm, targetWordCountMax: Number(e.target.value) })}
                    className="app-input w-full px-3 py-2 rounded-lg text-sm tabular-nums"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Thumbnail Style</label>
                  <select
                    value={profileForm.templateStyle}
                    onChange={(e) => setProfileForm({ ...profileForm, templateStyle: e.target.value })}
                    className="app-input w-full px-3 py-2 rounded-lg text-sm"
                  >
                    <option value="tech_horizon">Tech Horizon</option>
                    <option value="editorial_brief">Editorial Brief</option>
                    <option value="commerce_studio">Commerce Studio</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Timezone</label>
                  <input
                    value={profileForm.timezone}
                    onChange={(e) => setProfileForm({ ...profileForm, timezone: e.target.value })}
                    className="app-input w-full px-3 py-2 rounded-lg text-sm"
                  />
                </div>
              </div>
            </div>

            {brandProposal && (
              <div className="surface-inset rounded-xl border border-[var(--border-selected)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    Detected Brand Profile ({brandProposal.confidence} confidence, {brandProposal.sampleSize} posts)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleBrandApply()}
                    disabled={brandBusy}
                    className="btn-primary text-[11px] px-3 py-1.5 rounded-lg font-medium disabled:opacity-50 cursor-pointer"
                  >
                    Apply to Profile
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-[var(--text-secondary)]">
                  {brandProposal.writingStyle && (
                    <div className="bg-[var(--bg-card)] rounded-lg px-2.5 py-1.5">
                      <span className="text-[var(--text-muted)]">Style:</span> {brandProposal.writingStyle}
                    </div>
                  )}
                  {brandProposal.tone && (
                    <div className="bg-[var(--bg-card)] rounded-lg px-2.5 py-1.5">
                      <span className="text-[var(--text-muted)]">Tone:</span> {brandProposal.tone}
                    </div>
                  )}
                  {brandProposal.captionStructure && (
                    <div className="sm:col-span-2 bg-[var(--bg-card)] rounded-lg px-2.5 py-1.5">
                      <span className="text-[var(--text-muted)]">Structure:</span> {brandProposal.captionStructure}
                    </div>
                  )}
                  {Array.isArray(brandProposal.vocabulary) && brandProposal.vocabulary.length > 0 && (
                    <div className="sm:col-span-2 bg-[var(--bg-card)] rounded-lg px-2.5 py-1.5">
                      <span className="text-[var(--text-muted)]">Vocabulary:</span> {brandProposal.vocabulary.slice(0, 12).join(', ')}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => void handleBrandAnalyze()}
                disabled={brandBusy}
                className="btn-secondary text-xs px-3.5 py-2 rounded-lg font-medium disabled:opacity-50 cursor-pointer"
              >
                {brandBusy ? 'Analyzing…' : 'Detect Brand Voice from Posts'}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="btn-primary px-5 py-2 rounded-lg text-xs cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Page Profile'}
              </button>
            </div>
          </form>

          <div className="lg:col-span-4 surface-card rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <Shield className="w-4 h-4 text-[var(--accent-cyan)]" />
                <span>Meta Permission Diagnostics</span>
              </div>
              <span className="text-xs font-mono tabular-nums text-[var(--accent-teal-hover)]">
                {grantedCount}/{perms.length}
              </span>
            </div>

            {perms.length > 0 && (
              <div className="surface-inset rounded-xl p-3 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--text-muted)]">Granted Scope Coverage</span>
                  <span className="font-mono tabular-nums font-medium text-[var(--text-primary)]">{grantPct}%</span>
                </div>
                <div className="h-1.5 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                  <div
                    className="h-full rounded-sm transition-all duration-300"
                    style={{
                      width: `${Math.max(4, grantPct)}%`,
                      backgroundColor: grantPct === 100 ? 'var(--accent-teal)' : 'var(--status-warning)',
                    }}
                  />
                </div>
              </div>
            )}

            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {perms.map((perm: any) => (
                <div key={perm.scope} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-[var(--text-primary)]">{perm.scope}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {perm.requires_business_verification ? 'Requires Business Verification' : perm.requires_app_review ? 'Requires App Review' : 'Standard'}
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 font-medium shrink-0 ${
                      perm.status === 'GRANTED' ? 'text-[var(--status-success-text)]' : 'text-[var(--status-warning-text)]'
                    }`}
                  >
                    {perm.status === 'GRANTED' ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5" />
                    )}
                    {perm.status}
                  </span>
                </div>
              ))}
            </div>
            <div className="pt-2 text-xs text-[var(--text-muted)] flex items-center gap-2">
              <Globe className="w-3.5 h-3.5 text-[var(--accent-teal)] shrink-0" />
              <span>Meta ID: <span className="font-mono text-[var(--text-secondary)]">{detail.page.meta_page_id}</span></span>
            </div>
          </div>

          {/* Stage 2: Strictly Page-Isolated Knowledge Center */}
          <div className="lg:col-span-7 surface-card rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[var(--accent-cyan)]" />
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Page Knowledge Center ({detail.page.page_name})
                </h2>
              </div>
              <span className="text-xs font-mono text-[var(--text-muted)] tabular-nums">{knowledgeItems.length} verified entries</span>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Facts stored here are strictly isolated to this Page and used by Content &amp; Community AI. Missing facts trigger safe human escalation.
            </p>
            {topKbCats.length > 0 && (
              <div className="surface-inset rounded-xl p-3 space-y-2">
                <div className="flex h-2 w-full rounded-sm overflow-hidden gap-0.5">
                  {topKbCats.map(([cat, count], idx) => (
                    <div
                      key={cat}
                      style={{
                        width: `${(count / Math.max(1, knowledgeItems.length)) * 100}%`,
                        backgroundColor:
                          idx === 0
                            ? 'var(--accent-cyan)'
                            : idx === 1
                              ? 'var(--accent-teal)'
                              : idx === 2
                                ? 'var(--status-info-text)'
                                : 'var(--text-muted)',
                      }}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                  {topKbCats.map(([cat, count]) => (
                    <span key={cat} className="font-mono tabular-nums">
                      {cat.replace(/_/g, ' ')}: {count}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!activeId || !kbForm.title.trim() || !kbForm.content.trim()) return;
                await api.post(`/api/pages/${activeId}/knowledge`, {
                  ...kbForm,
                  expiresAt: kbForm.expiresAt || null,
                });
                setKbForm({ category: 'product', title: '', content: '', expiresAt: '' });
                await loadDetail(activeId);
              }}
              className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
            >
              <div className="md:col-span-3">
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Category</label>
                <select
                  value={kbForm.category}
                  onChange={(e) => setKbForm({ ...kbForm, category: e.target.value as KnowledgeCategory })}
                  className="app-input w-full px-2.5 py-2 rounded-lg text-xs"
                >
                  <option value="product">Product</option>
                  <option value="service">Service</option>
                  <option value="pricing">Pricing</option>
                  <option value="hours">Hours</option>
                  <option value="delivery">Delivery</option>
                  <option value="policy">Policy</option>
                  <option value="faq">FAQ</option>
                  <option value="promotion">Promotion</option>
                  <option value="brand_guideline">Brand Guideline</option>
                  <option value="contact">Contact</option>
                </select>
              </div>
              <div className="md:col-span-4">
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Fact Title</label>
                <input
                  required
                  value={kbForm.title}
                  onChange={(e) => setKbForm({ ...kbForm, title: e.target.value })}
                  placeholder="Pro Tier Pricing"
                  className="app-input w-full px-2.5 py-2 rounded-lg text-xs"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Expires On (optional)</label>
                <input
                  type="date"
                  value={kbForm.expiresAt}
                  onChange={(e) => setKbForm({ ...kbForm, expiresAt: e.target.value })}
                  className="app-input w-full px-2.5 py-2 rounded-lg text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <button type="submit" className="btn-primary w-full px-3 py-2 rounded-lg text-xs cursor-pointer">
                  Add Fact
                </button>
              </div>
              <div className="md:col-span-12">
                <input
                  required
                  value={kbForm.content}
                  onChange={(e) => setKbForm({ ...kbForm, content: e.target.value })}
                  placeholder="Exact verified detail (e.g. $49/month per seat, 14-day trial included, ships within 24 hours)"
                  className="app-input w-full px-3 py-2 rounded-lg text-xs"
                />
              </div>
            </form>

            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
              <div className="text-[11px] text-[var(--text-secondary)]">Quick Document / FAQ Bulk Ingestion</div>
              <div className="flex gap-2">
                <textarea
                  rows={2}
                  value={docIngestText}
                  onChange={(e) => setDocIngestText(e.target.value)}
                  placeholder="Paste pricing sheets, store hours, or FAQ paragraphs separated by blank lines..."
                  className="app-input flex-1 px-3 py-2 rounded-lg text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!activeId || !docIngestText.trim()) return;
                    await api.post(`/api/pages/${activeId}/knowledge/ingest`, {
                      documentTitle: `${detail.page.page_name} Document`,
                      rawText: docIngestText,
                    });
                    setDocIngestText('');
                    await loadDetail(activeId);
                  }}
                  className="btn-accent-subtle px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer shrink-0"
                >
                  Ingest Text
                </button>
              </div>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto pt-2">
              {knowledgeItems.map((k) => (
                <div key={k.id} className="surface-inset p-3 rounded-xl text-xs flex justify-between gap-3">
                  <div>
                    <div className="text-[var(--text-primary)] font-medium">
                      <span className="font-mono uppercase text-[var(--accent-cyan)]">{k.category}</span> · {k.title} ·{' '}
                      <span className="font-mono text-[var(--text-muted)]">v{k.version}</span>
                      {k.isExpired && <span className="text-[var(--status-error-text)] ml-2">Expired</span>}
                      {!k.isExpired && k.isExpiringSoon && <span className="text-[var(--status-warning-text)] ml-2">Expiring soon</span>}
                    </div>
                    <div className="text-[var(--text-secondary)] mt-0.5">{k.content}</div>
                  </div>
                  <button
                    type="button"
                    aria-label="Delete knowledge entry"
                    onClick={async () => {
                      await api.del(`/api/knowledge/${k.id}`);
                      if (activeId) await loadDetail(activeId);
                    }}
                    className="text-[var(--text-muted)] hover:text-[var(--status-error-text)] cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {knowledgeItems.length === 0 && (
                <p className="text-xs text-[var(--text-muted)] py-2">No verified facts saved for this Page yet.</p>
              )}
            </div>
          </div>

          {/* Stage 2: Inspectable Self-Improving Learning Profile */}
          <div className="lg:col-span-5 surface-card rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <Sparkles className="w-4 h-4 text-[var(--accent-teal)]" />
                <span>Inspectable Page Learning &amp; Feedback Provenance</span>
              </div>
              <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                {learningData.learnedPatterns.length} rules
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Preferences learned automatically from operator edits, approvals, rejections, and human reply corrections.
            </p>
            {topFbTypes.length > 0 && (
              <div className="surface-inset rounded-xl p-3 space-y-2">
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">Feedback Signal Mix</div>
                <div className="space-y-1.5">
                  {topFbTypes.map(([fbType, count]) => (
                    <div key={fbType} className="flex items-center gap-2 text-[11px]">
                      <span className="font-mono text-[var(--text-muted)] w-28 truncate">{fbType}</span>
                      <div className="flex-1 h-1.5 rounded-sm bg-[var(--bg-card)] overflow-hidden">
                        <div
                          className="h-full rounded-sm bg-[var(--accent-teal)]"
                          style={{ width: `${(count / Math.max(1, learningData.feedbackHistory.length)) * 100}%` }}
                        />
                      </div>
                      <span className="font-mono tabular-nums text-[var(--text-primary)] w-6 text-right">{count}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {learningData.learnedPatterns.map((pat, i) => (
                <div key={i} className="text-xs text-[var(--status-info-text)] py-1.5 border-b border-[var(--border-subtle)]">
                  {pat}
                </div>
              ))}
              {learningData.learnedPatterns.length === 0 && (
                <p className="text-xs text-[var(--text-muted)]">No operator feedback patterns captured yet.</p>
              )}
            </div>
            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2 max-h-48 overflow-y-auto">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">Recent Feedback Provenance</div>
              {learningData.feedbackHistory.map((f: any) => (
                <div key={f.id} className="text-[11px] text-[var(--text-secondary)] py-1 border-b border-[var(--border-subtle)]/70">
                  <span className="font-mono text-[var(--accent-teal-hover)]">{f.feedback_type}</span> · {f.extracted_preference}
                </div>
              ))}
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
};
