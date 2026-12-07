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
  Sparkles,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { EngagementChart } from '../components/EngagementChart.tsx';
import { KpiCard } from '../components/KpiCard.tsx';
import { computeSeriesChangePct, KpiSeriesPoint } from '../utils/kpiMetrics.ts';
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
  is_sandbox: number;
  is_enabled?: number;
  auto_publish_enabled: number;
  auto_reply_enabled: number;
  autopilot_enabled?: number;
  autopilot_capabilities_json?: string;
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
  onNavigate: (tab: NavSection) => void;
  onRefreshPages: () => Promise<void>;
}> = ({ api, pages, onNavigate, onRefreshPages }) => {
  const [data, setData] = useState<{
    kpis: Record<string, number>;
    kpiTrends?: {
      publishedDaily?: KpiSeriesPoint[];
      topicsDaily?: KpiSeriesPoint[];
      commentsDaily?: KpiSeriesPoint[];
      aiRepliesDaily?: KpiSeriesPoint[];
      leadsDaily?: KpiSeriesPoint[];
    };
    engagementSeries: Array<{ date: string; reach: number; engagement: number; linkClicks: number }>;
    recentApprovals: Array<Record<string, any>>;
    escalatedConversations: Array<Record<string, any>>;
  } | null>(null);
  const [portfolio, setPortfolio] = useState<Array<Record<string, any>>>([]);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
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

  const handleLoadSandbox = async () => {
    setSeeding(true);
    try {
      await api.post('/api/workspace/sandbox-seed');
      await onRefreshPages();
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSeeding(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5">
          {Array.from({ length: 10 }).map((_, i) => (
            <KpiCard key={i} title="" value={0} loading />
          ))}
        </div>
        <div className="h-64 rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] animate-pulse" />
      </div>
    );
  }

  const k = data?.kpis ?? {};
  const trends = data?.kpiTrends ?? {};
  const engSeries: KpiSeriesPoint[] = (data?.engagementSeries ?? []).map((d) => ({
    label: d.date,
    value: Number(d.engagement || 0),
  }));
  const activePagesList = pages.filter((p) => !p.emergency_paused && p.connection_status !== 'DISCONNECTED');
  const dailyPostTarget = activePagesList.reduce(
    (sum, p) => sum + Number(p.posting_frequency_per_day ?? 1),
    0
  );
  const weeklyPostTarget = dailyPostTarget * 7;
  const totalPipeline = (k.awaitingApproval ?? 0) + (k.scheduledPosts ?? 0) + (k.postsPublishedToday ?? 0);
  const totalPublishAttempts = k.totalPublishAttempts ?? 0;
  const totalLeadsCount = k.totalLeads ?? 0;
  const hasLeadsHistory = (trends.leadsDaily?.length ?? 0) >= 2;
  const hasPublishedHistory = (trends.publishedDaily?.length ?? 0) >= 2;

  const metricCards: Array<React.ComponentProps<typeof KpiCard> & { target: NavSection }> = [
    {
      title: 'Connected Pages',
      value: k.connectedPages ?? 0,
      target: 'pages',
      visualization: pages.length > 0 ? 'ring' : 'none',
      progress: pages.length > 0 ? { value: activePagesList.length, max: pages.length } : null,
      comparisonLabel: pages.length > 0 ? `${activePagesList.length}/${pages.length} active` : 'No pages yet',
      chartColor: 'teal',
    },
    {
      title: 'Published Today',
      value: k.postsPublishedToday ?? 0,
      target: 'queue',
      visualization: dailyPostTarget > 0 ? 'ring' : hasPublishedHistory ? 'bar' : 'none',
      progress: dailyPostTarget > 0 ? { value: k.postsPublishedToday ?? 0, max: dailyPostTarget } : null,
      series: trends.publishedDaily,
      comparisonLabel: dailyPostTarget > 0 ? `Goal ${dailyPostTarget}/day` : 'Daily output',
      chartColor: 'cyan',
    },
    {
      title: 'Awaiting Approval',
      value: k.awaitingApproval ?? 0,
      target: 'queue',
      tone: (k.awaitingApproval ?? 0) > 0 ? 'warning' : 'default',
      visualization: totalPipeline > 0 ? 'progress' : 'none',
      progress: totalPipeline > 0 ? { value: k.awaitingApproval ?? 0, max: totalPipeline, label: 'Review share' } : null,
      comparisonLabel: totalPipeline > 0 ? `${totalPipeline} in pipeline` : 'Queue clear',
      chartColor: (k.awaitingApproval ?? 0) > 0 ? 'warning' : 'teal',
    },
    {
      title: 'Scheduled Posts',
      value: k.scheduledPosts ?? 0,
      target: 'calendar',
      visualization: weeklyPostTarget > 0 ? 'progress' : 'none',
      progress: weeklyPostTarget > 0 ? { value: k.scheduledPosts ?? 0, max: weeklyPostTarget, label: '7d coverage' } : null,
      comparisonLabel: weeklyPostTarget > 0 ? `Goal ${weeklyPostTarget}/7d` : 'Queued schedule',
      chartColor: 'teal',
    },
    {
      title: 'Trending Topics',
      value: k.trendingTopics ?? 0,
      target: 'trending',
      visualization: 'bar',
      series: trends.topicsDaily,
      changePct: computeSeriesChangePct(trends.topicsDaily),
      comparisonLabel: (trends.topicsDaily?.length ?? 0) >= 2 ? 'Recent vs prior' : 'Tracked topics',
      chartColor: 'cyan',
    },
    {
      title: 'Incoming Comments',
      value: k.incomingComments ?? 0,
      target: 'inbox',
      visualization: 'bar',
      series: trends.commentsDaily,
      changePct: computeSeriesChangePct(trends.commentsDaily),
      comparisonLabel: (trends.commentsDaily?.length ?? 0) >= 2 ? 'Recent vs prior' : 'Captured threads',
      chartColor: 'teal',
    },
    {
      title: 'AI Replies Sent',
      value: k.aiReplies ?? 0,
      target: 'inbox',
      visualization: (k.incomingComments ?? 0) > 0 ? 'ring' : (trends.aiRepliesDaily?.length ?? 0) >= 2 ? 'sparkline' : 'none',
      progress: (k.incomingComments ?? 0) > 0 ? { value: k.aiReplies ?? 0, max: k.incomingComments ?? 0 } : null,
      series: trends.aiRepliesDaily,
      comparisonLabel: (k.incomingComments ?? 0) > 0 ? 'Comment coverage' : 'Autonomous replies',
      chartColor: 'teal',
    },
    {
      title: 'New Leads',
      value: k.newLeads ?? 0,
      target: 'leads',
      visualization: hasLeadsHistory ? 'bar' : totalLeadsCount > 0 ? 'progress' : 'none',
      series: trends.leadsDaily,
      progress: totalLeadsCount > 0 ? { value: k.newLeads ?? 0, max: totalLeadsCount, label: 'New share' } : null,
      changePct: computeSeriesChangePct(trends.leadsDaily),
      comparisonLabel: totalLeadsCount > 0 ? `${totalLeadsCount} total leads` : 'Lead pipeline',
      chartColor: 'cyan',
    },
    {
      title: 'Publishing Failures',
      value: k.publishingFailures ?? 0,
      target: 'queue',
      tone: (k.publishingFailures ?? 0) > 0 ? 'danger' : 'success',
      visualization: totalPublishAttempts > 0 ? 'progress' : 'none',
      progress:
        totalPublishAttempts > 0
          ? { value: k.publishingFailures ?? 0, max: totalPublishAttempts, label: 'Fail rate' }
          : null,
      comparisonLabel: totalPublishAttempts > 0 ? `${totalPublishAttempts} attempts` : 'No attempts yet',
      chartColor: (k.publishingFailures ?? 0) > 0 ? 'danger' : 'teal',
    },
    {
      title: 'Overall Engagement',
      value: k.overallEngagement ?? 0,
      target: 'analytics',
      visualization: 'sparkline',
      series: engSeries,
      changePct: computeSeriesChangePct(engSeries),
      comparisonLabel: engSeries.length >= 2 ? `${engSeries.length}d trend` : 'Total interactions',
      chartColor: 'cyan',
    },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Executive Command</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Real-time operational metrics across all authorized Facebook Pages.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {pages.length === 0 && (
            <button
              type="button"
              onClick={handleLoadSandbox}
              disabled={seeding}
              className="btn-accent-subtle px-4 py-2 rounded-lg text-xs font-medium cursor-pointer"
            >
              {seeding ? 'Provisioning Sandbox...' : 'Load Sandbox Pages for Testing'}
            </button>
          )}
          <button
            type="button"
            onClick={load}
            className="btn-secondary inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer"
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

      {pages.length === 0 && (
        <div className="surface-elevated rounded-2xl p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">No Facebook Pages Connected Yet</h2>
            <p className="text-sm text-[var(--text-secondary)] mt-1">
              Connect live Facebook Pages via official Meta OAuth in Integration Center, or provision isolated Sandbox Pages to test research, content generation, and replies safely.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('integrations')}
              className="btn-primary px-4 py-2 rounded-lg text-xs cursor-pointer"
            >
              Connect Meta OAuth
            </button>
            <button
              type="button"
              onClick={handleLoadSandbox}
              disabled={seeding}
              className="btn-secondary px-4 py-2 rounded-lg text-xs font-medium cursor-pointer"
            >
              {seeding ? 'Setting up...' : 'Use Sandbox Pages'}
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5 items-stretch">
        {metricCards.map((m) => (
          <KpiCard
            key={m.title}
            title={m.title}
            value={m.value}
            tone={m.tone}
            visualization={m.visualization}
            series={m.series}
            progress={m.progress}
            changePct={m.changePct}
            comparisonLabel={m.comparisonLabel}
            chartColor={m.chartColor}
            onClick={() => onNavigate(m.target)}
          />
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 surface-card rounded-2xl p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Reach &amp; Engagement Velocity</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">Aggregated performance across connected Pages</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer"
            >
              Full Analytics
            </button>
          </div>
          <EngagementChart data={data?.engagementSeries ?? []} />
        </div>

        <div className="lg:col-span-4 space-y-6">
          <div className="surface-card rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Approval Queue</h3>
              <button
                type="button"
                onClick={() => onNavigate('queue')}
                className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer"
              >
                Review All
              </button>
            </div>
            {(data?.recentApprovals ?? []).length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-4">No posts waiting for manual approval.</p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {data?.recentApprovals.map((item) => (
                  <div key={item.id} className="py-2.5">
                    <div className="text-xs font-medium text-[var(--text-primary)] line-clamp-1">{item.headline}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                      {item.page_name} · {item.word_count} words
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="surface-card rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Safety Escalations</h3>
              <button
                type="button"
                onClick={() => onNavigate('inbox')}
                className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer"
              >
                Open Inbox
              </button>
            </div>
            {(data?.escalatedConversations ?? []).length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-4">No escalated conversations requiring human review.</p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {data?.escalatedConversations.map((c) => (
                  <div key={c.id} className="py-2.5">
                    <div className="text-xs font-medium text-[var(--status-warning-text)]">{c.participant_name}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {c.page_name} · {c.escalation_reason || 'Flagged by safety policy'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {portfolio.length > 0 && (
        <div className="surface-card rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[var(--border-default)] flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Cross-Page Portfolio Performance</h2>
              <p className="text-xs text-[var(--text-muted)]">Side-by-side comparison across all workspace Facebook Pages</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('director')}
              className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer whitespace-nowrap"
            >
              Ask AI Director to Compare
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)] bg-[var(--bg-inset)]">
                <tr>
                  <th className="py-3 px-6 font-medium">Page</th>
                  <th className="py-3 px-4 font-medium">Followers</th>
                  <th className="py-3 px-4 font-medium">Reach</th>
                  <th className="py-3 px-4 font-medium">Engagement</th>
                  <th className="py-3 px-4 font-medium">Eng. Rate</th>
                  <th className="py-3 px-4 font-medium">Published</th>
                  <th className="py-3 px-4 font-medium">Leads</th>
                  <th className="py-3 px-6 font-medium">Unanswered</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] tabular-nums">
                {portfolio.map((row) => (
                  <tr key={row.id} className="hover:bg-[var(--bg-hover)]/45 transition-colors">
                    <td className="py-3 px-6 font-medium text-[var(--text-primary)]">
                      {row.page_name} · <span className="text-[var(--text-muted)] font-normal">{row.category}</span>
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">{Number(row.followers_count || 0).toLocaleString()}</td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">{Number(row.total_reach || 0).toLocaleString()}</td>
                    <td className="py-3 px-4 text-[var(--accent-cyan)] font-medium">{Number(row.total_engagement || 0).toLocaleString()}</td>
                    <td className="py-3 px-4 font-mono text-[var(--accent-teal-hover)]">{row.engagementRate}%</td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">{row.published_posts}</td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">{row.total_leads}</td>
                    <td
                      className={`py-3 px-6 font-mono ${
                        row.unanswered_comments > 0 ? 'text-[var(--status-warning-text)]' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {row.unanswered_comments}
                    </td>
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

  const handleAddSandboxPage = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.post('/api/pages/sandbox', newPage);
    setNewPage({ pageName: '', category: 'Technology & Media', niche: '', brandVoice: '' });
    setShowAddModal(false);
    await onRefreshPages();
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
          <button
            type="button"
            onClick={() => setShowAddModal(!showAddModal)}
            className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Sandbox Page</span>
          </button>
        </div>
      </div>

      {showAddModal && (
        <form onSubmit={handleAddSandboxPage} className="surface-elevated rounded-2xl p-6 grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Page Name</label>
            <input
              required
              value={newPage.pageName}
              onChange={(e) => setNewPage({ ...newPage, pageName: e.target.value })}
              placeholder="Northstar Robotics Brief"
              className="app-input w-full px-3 py-2 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Category</label>
            <input
              value={newPage.category}
              onChange={(e) => setNewPage({ ...newPage, category: e.target.value })}
              className="app-input w-full px-3 py-2 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Niche</label>
            <input
              value={newPage.niche}
              onChange={(e) => setNewPage({ ...newPage, niche: e.target.value })}
              placeholder="Industrial automation & AI"
              className="app-input w-full px-3 py-2 rounded-lg text-sm"
            />
          </div>
          <button
            type="submit"
            className="btn-primary px-4 py-2 rounded-lg text-xs cursor-pointer"
          >
            Create Isolated Page
          </button>
        </form>
      )}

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
          return (
            <div
              key={pg.id}
              onClick={() => onSelectPage(pg.id)}
              className={`rounded-2xl p-5 cursor-pointer transition-colors border ${
                isSelected
                  ? 'bg-[var(--bg-selected)] border-[var(--border-selected)] shadow-[var(--glow-active)]'
                  : 'surface-card hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {pg.picture_url ? (
                    <img
                      src={pg.picture_url}
                      alt={pg.page_name}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-xl object-cover border border-[var(--border-default)] shrink-0"
                    />
                  ) : null}
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-[var(--text-primary)] truncate">{pg.page_name}</h3>
                    <div className="text-xs text-[var(--text-muted)] mt-1">
                      {pg.category} · {pg.is_sandbox ? 'Sandbox Mode' : 'Live Meta'} ·{' '}
                      <span className="tabular-nums">{pg.followers_count.toLocaleString()} followers</span>
                    </div>
                  </div>
                </div>
                <span className="text-xs font-mono tabular-nums text-[var(--accent-teal-hover)] shrink-0">Health {pg.health_score}%</span>
              </div>

              <div className="mt-4 pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className={pg.emergency_paused ? 'text-[var(--status-warning-text)]' : 'text-[var(--status-success-text)]'}>
                  {pg.emergency_paused ? 'Paused' : pg.connection_status}
                </span>
                <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => handleToggle(pg, 'autopilotEnabled', !(pg.autopilot_enabled ?? 0))}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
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
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                      pg.auto_publish_enabled
                        ? 'btn-accent-subtle'
                        : 'btn-secondary text-[var(--text-muted)]'
                    }`}
                  >
                    Auto-Publish: {pg.auto_publish_enabled ? 'On' : 'Off'}
                  </button>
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
                    onClick={() => handleDisconnect(pg.id)}
                    title="Disconnect Page"
                    aria-label="Disconnect Page"
                    className="btn-secondary p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--status-error-text)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {detail?.page && (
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
                className="btn-accent-subtle inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${analyzing ? 'animate-spin' : ''}`} />
                <span>{analyzing ? 'Analyzing...' : 'Refresh with Page Agent'}</span>
              </button>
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
              <div className="grid grid-cols-3 gap-3">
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
              <div className="grid grid-cols-2 gap-3">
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

            <div className="flex justify-end">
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
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <Shield className="w-4 h-4 text-[var(--accent-cyan)]" />
              <span>Meta Permission Diagnostics</span>
            </div>
            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {(detail.permissions ?? []).map((perm: any) => (
                <div key={perm.scope} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-[var(--text-primary)]">{perm.scope}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {perm.requires_business_verification ? 'Requires Business Verification' : perm.requires_app_review ? 'Requires App Review' : 'Standard'}
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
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
              <span className="text-xs text-[var(--text-muted)] tabular-nums">{knowledgeItems.length} verified entries</span>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Facts stored here are strictly isolated to this Page and used by Content &amp; Community AI. Missing facts trigger safe human escalation.
            </p>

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
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <Sparkles className="w-4 h-4 text-[var(--accent-teal)]" />
              <span>Inspectable Page Learning &amp; Feedback Provenance</span>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Preferences learned automatically from operator edits, approvals, rejections, and human reply corrections.
            </p>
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
      )}
    </div>
  );
};
