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
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { EngagementChart } from '../components/EngagementChart.tsx';
import { KpiCard } from '../components/KpiCard.tsx';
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

const sparklinePoints = (series: KpiSeriesPoint[], w = 56, h = 20): string => {
  const values = series.map((p) => Number(p.value) || 0);
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const range = Math.max(max - min, 1);
  return values
    .map((v, i) => `${((i / Math.max(values.length - 1, 1)) * w).toFixed(1)},${(h - 2 - ((v - min) / range) * (h - 4)).toFixed(1)}`)
    .join(' ');
};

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
    engagementSeries: Array<{ date: string; reach: number; impressions?: number; engagement: number; linkClicks: number }>;
    recentApprovals: Array<Record<string, any>>;
    escalatedConversations: Array<Record<string, any>>;
    topPosts?: Array<Record<string, any>>;
    upcomingSchedule?: Array<Record<string, any>>;
    actionItems?: { pendingComments: number; newLeads: number; failedJobsToday: number; expiringTokens: number };
    insights?: Array<{ type: string; text: string; severity: 'info' | 'warning' | 'critical' }>;
    generatedAt?: string;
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

  useAutoRefresh(load, 60_000);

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


  const attentionItems: Array<{ label: string; count: number; target: NavSection; severity: 'critical' | 'warning' | 'info' }> = (
    [
      { label: 'posts awaiting approval', count: k.awaitingApproval ?? 0, target: 'queue', severity: 'warning' },
      { label: 'escalated conversations', count: data?.escalatedConversations?.length ?? 0, target: 'inbox', severity: 'critical' },
      { label: 'publishing failures', count: k.publishingFailures ?? 0, target: 'queue', severity: 'critical' },
      { label: 'new leads', count: k.newLeads ?? 0, target: 'leads', severity: 'info' },
    ] as Array<{ label: string; count: number; target: NavSection; severity: 'critical' | 'warning' | 'info' }>
  ).filter((i) => i.count > 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Executive Command</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Real-time operational metrics across all authorized Facebook Pages.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('studio')}
            className="btn-primary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Post</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('research')}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer"
          >
            <Search className="w-3.5 h-3.5" />
            <span>Research</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('queue')}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer"
          >
            <span>Review Queue</span>
          </button>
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

      {attentionItems.length > 0 && (
        <button
          type="button"
          onClick={() => onNavigate(attentionItems[0].target)}
          className={`w-full text-left px-4 py-3 rounded-xl border text-sm flex flex-wrap items-center gap-x-4 gap-y-1 cursor-pointer transition-colors ${
            attentionItems.some((i) => i.severity === 'critical')
              ? 'banner-error border-[var(--status-error-border)]'
              : 'banner-warning border-[var(--status-warning-border)]'
          }`}
        >
          <span className="font-semibold">⚠ {attentionItems.reduce((s, i) => s + i.count, 0)} items need attention</span>
          <span className="text-[var(--text-secondary)]">
            {attentionItems.map((i) => `${i.count} ${i.label}`).join(' · ')} — click to review
          </span>
        </button>
      )}

      {pages.length === 0 && (
        <div className="surface-elevated rounded-2xl p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">No Facebook Pages Connected Yet</h2>
            <p className="text-sm text-[var(--text-secondary)] mt-1">
              Connect live Facebook Pages via official Meta OAuth in Integration Center to begin research, content generation, and publishing.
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
          </div>
        </div>
      )}

      {/* Essential stats strip — compact cards with sparklines + progress */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            label: 'Published Today',
            value: k.postsPublishedToday ?? 0,
            target: 'queue' as NavSection,
            series: trends.publishedDaily,
            progress: dailyPostTarget > 0 ? { value: k.postsPublishedToday ?? 0, max: dailyPostTarget, label: `${k.postsPublishedToday ?? 0}/${dailyPostTarget} goal` } : null,
          },
          {
            label: 'Awaiting Approval',
            value: k.awaitingApproval ?? 0,
            target: 'queue' as NavSection,
            series: undefined,
            warn: (k.awaitingApproval ?? 0) > 0,
            progress: totalPipeline > 0 ? { value: k.awaitingApproval ?? 0, max: totalPipeline, label: 'pipeline share' } : null,
          },
          {
            label: 'Scheduled',
            value: k.scheduledPosts ?? 0,
            target: 'calendar' as NavSection,
            series: undefined,
            progress: weeklyPostTarget > 0 ? { value: k.scheduledPosts ?? 0, max: weeklyPostTarget, label: '7d coverage' } : null,
          },
          {
            label: 'Engagement',
            value: Number(k.overallEngagement ?? 0).toLocaleString(),
            target: 'analytics' as NavSection,
            series: engSeries,
            progress: null,
          },
        ].map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => onNavigate(s.target)}
            className="surface-card rounded-xl px-4 py-3 text-left cursor-pointer hover:border-[var(--accent-cyan)]/40 transition-colors"
          >
            <div className="flex items-center justify-between">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">{s.label}</div>
              {s.series && s.series.length >= 2 && (
                <svg width="56" height="20" className="shrink-0 opacity-80">
                  <polyline
                    fill="none"
                    stroke="var(--accent-cyan)"
                    strokeWidth="1.5"
                    points={sparklinePoints(s.series)}
                  />
                </svg>
              )}
            </div>
            <div className={`text-xl font-semibold tabular-nums mt-1 ${(s as any).warn ? 'text-[var(--status-warning-text)]' : 'text-[var(--text-primary)]'}`}>
              {s.value}
            </div>
            {s.progress && (
              <div className="mt-2">
                <div className="h-1 rounded-full bg-[var(--bg-inset)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--accent-cyan)] transition-all"
                    style={{ width: `${Math.min(100, (s.progress.value / Math.max(s.progress.max, 1)) * 100)}%` }}
                  />
                </div>
                <div className="text-[10px] text-[var(--text-muted)] mt-1 tabular-nums">{s.progress.label}</div>
              </div>
            )}
          </button>
        ))}
      </div>

      {/* AI Marketing Director + Action Center */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 surface-card rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[var(--accent-cyan)]" />
                AI Marketing Director
              </h3>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                Insights from live workspace data{data?.generatedAt ? ` · updated ${new Date(data.generatedAt).toLocaleTimeString()}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('director')}
              className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer"
            >
              Open Director
            </button>
          </div>
          {(data?.insights ?? []).length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-4">No insights yet — connect a Page and generate content to see recommendations.</p>
          ) : (
            <ul className="space-y-2">
              {(data?.insights ?? []).map((ins, i) => (
                <li key={i} className="flex items-start gap-2.5 text-xs">
                  <span className={`mt-1 w-1.5 h-1.5 rounded-full shrink-0 ${
                    ins.severity === 'critical' ? 'bg-[var(--status-error)]' : ins.severity === 'warning' ? 'bg-[var(--status-warning)]' : 'bg-[var(--accent-cyan)]'
                  }`} />
                  <span className="text-[var(--text-secondary)] leading-relaxed">{ins.text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="lg:col-span-5 surface-card rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Action Center</h3>
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {attentionItems.reduce((s, i) => s + i.count, 0)} open
            </span>
          </div>
          <div className="space-y-1.5">
            {[
              { label: 'Posts awaiting approval', count: data?.actionItems ? k.awaitingApproval ?? 0 : 0, target: 'queue' as NavSection },
              { label: 'Comments awaiting reply', count: data?.actionItems?.pendingComments ?? 0, target: 'inbox' as NavSection },
              { label: 'Escalated conversations', count: data?.escalatedConversations?.length ?? 0, target: 'inbox' as NavSection },
              { label: 'New leads', count: data?.actionItems?.newLeads ?? 0, target: 'leads' as NavSection },
              { label: 'Failed jobs today', count: data?.actionItems?.failedJobsToday ?? 0, target: 'automation' as NavSection },
              { label: 'Expiring tokens (7d)', count: data?.actionItems?.expiringTokens ?? 0, target: 'integrations' as NavSection },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => onNavigate(item.target)}
                className="w-full flex items-center justify-between px-3 py-2 rounded-lg hover:bg-[var(--bg-hover)]/60 transition-colors text-left cursor-pointer"
              >
                <span className="text-xs text-[var(--text-secondary)]">{item.label}</span>
                <span className={`text-xs font-semibold tabular-nums ${item.count > 0 ? 'text-[var(--status-warning-text)]' : 'text-[var(--text-muted)]'}`}>
                  {item.count}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Performance Overview */}
      <div className="surface-card rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Performance Overview</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">Reach, impressions and engagement — last 14 days</p>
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

      {/* Content Calendar Preview + Top Performing Content */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 surface-card rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Content Calendar Preview</h3>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer"
            >
              Full Calendar
            </button>
          </div>
          {(data?.upcomingSchedule ?? []).length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-4">No upcoming scheduled posts in the next 7 days.</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {(data?.upcomingSchedule ?? []).map((s) => (
                <div key={s.id} className="py-2.5">
                  <div className="text-xs font-medium text-[var(--text-primary)] line-clamp-1">{s.headline || 'Untitled post'}</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                    {s.page_name} · {new Date(s.scheduled_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                    {s.requires_approval ? ' · needs approval' : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 surface-card rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Top Performing Content</h3>
            <button
              type="button"
              onClick={() => onNavigate('studio')}
              className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer"
            >
              Content Studio
            </button>
          </div>
          {(data?.topPosts ?? []).length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-4">No published posts with performance data yet.</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {(data?.topPosts ?? []).map((p, i) => {
                const engagement = Number(p.likes || 0) + Number(p.comments || 0) + Number(p.shares || 0);
                const hasMetrics = engagement > 0;
                return (
                  <div key={p.id} className="py-2.5 flex items-start gap-3">
                    <span className="text-xs font-bold text-[var(--text-muted)] tabular-nums w-4 pt-0.5">{i + 1}</span>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-medium text-[var(--text-primary)] line-clamp-1">{p.headline || 'Untitled post'}</div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        {p.page_name} · {p.content_category || 'post'}
                        {hasMetrics && (
                          <span className="text-[var(--accent-teal)]"> · {engagement} engagements</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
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
                      {pg.category} · Live Meta ·{' '}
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
              <div className="rounded-xl border border-[var(--color-accent)]/30 bg-[var(--color-accent)]/5 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    Detected Brand Profile ({brandProposal.confidence} confidence, {brandProposal.sampleSize} posts)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleBrandApply()}
                    disabled={brandBusy}
                    className="text-[11px] px-2.5 py-1 rounded-lg bg-[var(--color-accent)] text-white font-medium disabled:opacity-50"
                  >
                    Apply to Profile
                  </button>
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] space-y-1">
                  {brandProposal.writingStyle && <div><span className="text-[var(--text-muted)]">Style:</span> {brandProposal.writingStyle}</div>}
                  {brandProposal.tone && <div><span className="text-[var(--text-muted)]">Tone:</span> {brandProposal.tone}</div>}
                  {brandProposal.captionStructure && <div><span className="text-[var(--text-muted)]">Structure:</span> {brandProposal.captionStructure}</div>}
                  {Array.isArray(brandProposal.vocabulary) && brandProposal.vocabulary.length > 0 && (
                    <div><span className="text-[var(--text-muted)]">Vocabulary:</span> {brandProposal.vocabulary.slice(0, 12).join(', ')}</div>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => void handleBrandAnalyze()}
                disabled={brandBusy}
                className="text-xs px-3 py-2 rounded-lg border border-[var(--border-color)] hover:border-[var(--color-accent)]/40 disabled:opacity-50"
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
