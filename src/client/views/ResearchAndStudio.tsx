import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Plus,
  Trash2,
  ExternalLink,
  Sparkles,
  Check,
  RefreshCw,
  AlertTriangle,
  Copy,
  Languages,
  ShieldCheck,
  Activity,
  CalendarClock,
  PenTool,
  Send,
  Save,
  Wand2,
  Hash,
  Smile,
  Link2,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  X,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { PageSummary } from './DashboardAndPages.tsx';
import {
  AIWritingAssistAction,
  ContentOrigin,
  ContentPageOverrideDTO,
  MediaAttachmentDTO,
  NavSection,
  PostFormat,
  RepurposeFormat,
} from '../../shared/types.ts';
import { KpiCard } from '../components/KpiCard.tsx';
import { KpiSeriesPoint } from '../utils/kpiMetrics.ts';
import { MediaManagerPanel } from '../components/MediaManagerPanel.tsx';
import { FacebookPostPreview } from '../components/FacebookPostPreview.tsx';
import techHorizonThumb from '../../assets/images/template_tech_horizon_1796622166706.jpg';
import editorialBriefThumb from '../../assets/images/template_editorial_brief_1796622167812.jpg';
import commerceStudioThumb from '../../assets/images/template_commerce_studio_1796622167188.jpg';

const TEMPLATE_PRESETS: Array<{ id: string; label: string; subtitle: string; preview: string }> = [
  { id: 'tech_horizon', label: 'Tech Horizon', subtitle: 'Crisp cyan grid & analytical focus', preview: techHorizonThumb },
  { id: 'editorial_brief', label: 'Editorial Brief', subtitle: 'Clean publication headline frame', preview: editorialBriefThumb },
  { id: 'commerce_studio', label: 'Commerce Studio', subtitle: 'High-contrast offer & product framing', preview: commerceStudioThumb },
];

export const ResearchView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
  onTopicsUpdated: () => void;
}> = ({ api, pages, selectedPageId, onTopicsUpdated }) => {
  const [sources, setSources] = useState<Array<Record<string, any>>>([]);
  const [targetPageId, setTargetPageId] = useState<string>(
    selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || ''
  );
  const [newSource, setNewSource] = useState({ name: '', sourceType: 'RSS', url: '', credibilityTier: 'HIGH' });
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [topics, setTopics] = useState<Array<Record<string, any>>>([]);
  const [showTopics, setShowTopics] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; status?: number; error?: string }>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (selectedPageId !== 'all') setTargetPageId(selectedPageId);
    else if (!targetPageId && pages[0]?.id) setTargetPageId(pages[0].id);
  }, [selectedPageId, pages]);

  const loadSources = async () => {
    const res = await api.get<{ sources: Array<Record<string, any>> }>('/api/research/sources');
    setSources(res.sources);
  };

  useEffect(() => {
    void loadSources();
  }, []);

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await api.post('/api/research/sources', {
        ...newSource,
        pageId: targetPageId || null,
      });
      setNewSource({ name: '', sourceType: 'RSS', url: '', credibilityTier: 'HIGH' });
      await loadSources();
      setMsg('Research source added.');
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const handleRunResearch = async (background = false) => {
    if (!targetPageId) return;
    setRunning(true);
    setMsg(null);
    try {
      const res = await api.post<any>('/api/research/run', { pageId: targetPageId, background });
      await loadSources();
      if (background) {
        setMsg('Background research job enqueued. Monitor progress in Automation Center.');
      } else {
        setMsg(`Research completed: ${res.topicsCreated} new scored topic opportunities stored.`);
        onTopicsUpdated();
        const t = await api.get<{ topics: Array<Record<string, any>> }>(`/api/research/topics?pageId=${targetPageId}`);
        setTopics((t.topics || []).slice(0, 8));
        setShowTopics(true);
      }
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setRunning(false);
    }
  };

  const highTierCount = sources.filter((s) => s.credibility_tier === 'HIGH').length;
  const medTierCount = sources.filter((s) => s.credibility_tier === 'MEDIUM').length;
  const lowTierCount = sources.filter((s) => s.credibility_tier === 'LOW').length;
  const polledCount = sources.filter((s) => Boolean(s.last_polled_at)).length;

  const typeCounts = new Map<string, number>();
  for (const s of sources) {
    const t = String(s.source_type || 'RSS');
    typeCounts.set(t, (typeCounts.get(t) ?? 0) + 1);
  }
  const typeSeries: KpiSeriesPoint[] = Array.from(typeCounts.entries()).map(([label, value]) => ({
    label: label.replace(/_/g, ' '),
    value,
  }));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">AI Research Engine</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Configure legitimate RSS feeds, industry publications, and Gemini Search grounding per Page.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Research Target Page"
            value={targetPageId}
            onChange={(e) => setTargetPageId(e.target.value)}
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
            onClick={() => handleRunResearch(false)}
            disabled={running || !targetPageId}
            className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
          >
            <Search className="w-3.5 h-3.5" />
            <span>{running ? 'Researching...' : 'Run Research Now'}</span>
          </button>
          <button
            type="button"
            onClick={() => handleRunResearch(true)}
            disabled={running || !targetPageId}
            className="btn-secondary px-3.5 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
          >
            Queue Background Job
          </button>
        </div>
      </div>

      {/* Research Source Telemetry KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-stretch">
        <KpiCard
          title="Configured Sources"
          value={sources.length}
          visualization={typeSeries.length >= 2 ? 'bar' : 'none'}
          series={typeSeries}
          comparisonLabel={typeSeries.length > 0 ? `${typeSeries.length} source types` : 'No sources yet'}
          chartColor="cyan"
        />
        <KpiCard
          title="High-Credibility Tier"
          value={highTierCount}
          tone={highTierCount > 0 ? 'success' : 'default'}
          visualization={sources.length > 0 ? 'ring' : 'none'}
          progress={sources.length > 0 ? { value: highTierCount, max: sources.length } : null}
          comparisonLabel={
            sources.length > 0
              ? `${Math.round((highTierCount / sources.length) * 100)}% verified tier`
              : 'Add trusted feeds'
          }
          chartColor="teal"
        />
        <KpiCard
          title="Polled Sources"
          value={polledCount}
          visualization={sources.length > 0 ? 'progress' : 'none'}
          progress={sources.length > 0 ? { value: polledCount, max: sources.length, label: 'Polled' } : null}
          comparisonLabel={sources.length > 0 ? `${sources.length - polledCount} pending first poll` : 'Waiting for feeds'}
          chartColor="cyan"
        />
        <KpiCard
          title="Discovered Stories"
          value={topics.length}
          visualization={topics.length >= 2 ? 'bar' : 'none'}
          series={topics.slice(0, 8).map((t) => ({
            label: String(t.title || ''),
            value: Math.round(Number(t.composite_trend_score ?? t.composite_relevance_score ?? 0)),
          }))}
          comparisonLabel={topics.length > 0 ? 'Latest batch scored' : 'Run research to score'}
          chartColor="teal"
        />
      </div>

      {msg && (
        <div className="px-4 py-3 rounded-xl banner-info text-sm">
          {msg}
        </div>
      )}

      <form onSubmit={handleAddSource} className="surface-card rounded-2xl p-6 grid grid-cols-1 md:grid-cols-5 gap-4 items-end">
        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Source Name</label>
          <input
            required
            value={newSource.name}
            onChange={(e) => setNewSource({ ...newSource, name: e.target.value })}
            placeholder="MIT Technology Review"
            className="app-input w-full px-3 py-2 rounded-lg text-sm"
          />
        </div>
        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Source Type</label>
          <select
            value={newSource.sourceType}
            onChange={(e) => setNewSource({ ...newSource, sourceType: e.target.value })}
            className="app-input w-full px-3 py-2 rounded-lg text-sm"
          >
            <option value="RSS">RSS / Atom Feed</option>
            <option value="GOOGLE_SEARCH">Gemini Search Grounding</option>
            <option value="INDUSTRY_PUBLICATION">Industry Publication</option>
            <option value="NEWS_API">News Provider</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Credibility</label>
          <select
            value={newSource.credibilityTier}
            onChange={(e) => setNewSource({ ...newSource, credibilityTier: e.target.value })}
            className="app-input w-full px-3 py-2 rounded-lg text-sm"
          >
            <option value="HIGH">High — verified publications</option>
            <option value="MEDIUM">Medium — industry blogs</option>
            <option value="LOW">Low — aggregators / unverified</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Feed or Endpoint URL (HTTPS)</label>
          <input
            value={newSource.url}
            onChange={(e) => setNewSource({ ...newSource, url: e.target.value })}
            placeholder="https://example.com/feed.xml"
            className="app-input w-full px-3 py-2 rounded-lg text-sm"
          />
        </div>
        <button
          type="submit"
          className="btn-accent-subtle inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add Source</span>
        </button>
      </form>

      {/* Source Credibility & Type Distribution */}
      {sources.length > 0 && (
        <div className="surface-card rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[var(--text-primary)]">Credibility Tier Mix</span>
            <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-[11px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[var(--accent-teal)]" />
                High: {highTierCount}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[var(--accent-cyan)]" />
                Medium: {medTierCount}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[var(--status-warning)]" />
                Low: {lowTierCount}
              </span>
            </div>
          </div>
          <div className="h-2.5 w-full rounded-sm bg-[var(--bg-inset)] overflow-hidden flex gap-0.5">
            {highTierCount > 0 && (
              <div
                style={{ width: `${(highTierCount / sources.length) * 100}%`, backgroundColor: 'var(--accent-teal)' }}
              />
            )}
            {medTierCount > 0 && (
              <div
                style={{ width: `${(medTierCount / sources.length) * 100}%`, backgroundColor: 'var(--accent-cyan)' }}
              />
            )}
            {lowTierCount > 0 && (
              <div
                style={{ width: `${(lowTierCount / sources.length) * 100}%`, backgroundColor: 'var(--status-warning)' }}
              />
            )}
          </div>
        </div>
      )}

      <div className="surface-card rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[var(--border-default)] text-sm font-semibold text-[var(--text-primary)]">
          Configured Research Sources
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)] bg-[var(--bg-inset)]">
              <tr>
                <th className="py-3 px-6 font-medium">Source</th>
                <th className="py-3 px-4 font-medium">Page</th>
                <th className="py-3 px-4 font-medium">Type</th>
                <th className="py-3 px-4 font-medium">Credibility</th>
                <th className="py-3 px-4 font-medium">Last Polled</th>
                <th className="py-3 px-6 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {sources.map((src) => {
                const confirming = confirmDeleteId === src.id;
                return (
                  <tr key={src.id} className="hover:bg-[var(--bg-hover)]/45 transition-colors">
                    <td className="py-3 px-6">
                      <div className="font-medium text-[var(--text-primary)]">{src.name}</div>
                      {src.url && <div className="text-[11px] text-[var(--text-muted)] truncate max-w-xs">{src.url}</div>}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">{src.page_name || 'All Pages'}</td>
                    <td className="py-3 px-4 font-mono text-[var(--accent-cyan)]">{src.source_type}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`font-mono font-medium ${
                          src.credibility_tier === 'HIGH'
                            ? 'text-[var(--status-success-text)]'
                            : src.credibility_tier === 'MEDIUM'
                              ? 'text-[var(--accent-cyan)]'
                              : 'text-[var(--status-warning-text)]'
                        }`}
                      >
                        {src.credibility_tier}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-[var(--text-muted)] tabular-nums">
                      {src.last_polled_at || 'Pending'}
                      {testResults[src.id] && (
                        <div
                          className={`text-[10px] mt-0.5 ${
                            testResults[src.id].ok ? 'text-[var(--status-success-text)]' : 'text-[var(--status-error-text)]'
                          }`}
                        >
                          {testResults[src.id].ok
                            ? `OK · HTTP ${testResults[src.id].status}`
                            : `Fail · ${testResults[src.id].error || `HTTP ${testResults[src.id].status}`}`}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-6 text-right">
                      {confirming ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              await api.del(`/api/research/sources/${src.id}`);
                              setConfirmDeleteId(null);
                              await loadSources();
                            }}
                            className="btn-danger px-2 py-1 rounded text-[11px] font-medium cursor-pointer"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="btn-secondary px-2 py-1 rounded text-[11px] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={testingId === src.id}
                            onClick={async () => {
                              setTestingId(src.id);
                              try {
                                const r = await api.post<any>(`/api/research/sources/${src.id}/test`, {});
                                setTestResults((t) => ({ ...t, [src.id]: r }));
                              } catch (err: any) {
                                setTestResults((t) => ({ ...t, [src.id]: { ok: false, error: err.message } }));
                              } finally {
                                setTestingId(null);
                              }
                            }}
                            className="btn-secondary px-2.5 py-1 rounded text-[11px] cursor-pointer disabled:opacity-50"
                            title="Test feed"
                          >
                            {testingId === src.id ? 'Testing…' : 'Test'}
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${src.name}`}
                            onClick={() => setConfirmDeleteId(src.id)}
                            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--status-error-text)] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4 inline" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {sources.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                    No research sources configured yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showTopics && topics.length > 0 && (
        <div className="surface-card rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowTopics((v) => !v)}
            className="w-full px-6 py-4 border-b border-[var(--border-default)] text-sm font-semibold text-[var(--text-primary)] text-left flex items-center justify-between cursor-pointer"
          >
            <span>Latest Topic Opportunities ({topics.length} shown)</span>
            <span className="text-[var(--text-muted)]">{showTopics ? '▲' : '▼'}</span>
          </button>
          {showTopics && (
            <div className="divide-y divide-[var(--border-subtle)]">
              {topics.map((t) => {
                const score = Math.round(Number(t.composite_trend_score ?? t.composite_relevance_score ?? 0));
                return (
                  <div key={t.id} className="px-6 py-3.5 flex items-center justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-[var(--text-primary)] truncate">{t.title}</div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        {t.category} · {t.credibility_status}
                      </div>
                    </div>
                    <div className="w-32 shrink-0 space-y-1 text-right">
                      <div className="text-xs font-mono font-semibold text-[var(--accent-cyan)] tabular-nums">
                        {score}/100 trend
                      </div>
                      <div className="h-1.5 w-full rounded-sm bg-[var(--bg-inset)] overflow-hidden">
                        <div
                          className="h-full rounded-sm bg-[var(--accent-cyan)]"
                          style={{ width: `${Math.max(4, Math.min(100, score))}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const ScoreGauge: React.FC<{ label: string; value: number; color: string }> = ({ label, value, color }) => {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[var(--text-muted)]">{label}</span>
        <span className="font-mono font-semibold tabular-nums text-[var(--text-primary)]">{clamped}</span>
      </div>
      <div className="h-1.5 w-full rounded-sm bg-[var(--bg-inset)] overflow-hidden">
        <div
          className="h-full rounded-sm transition-all duration-300"
          style={{ width: `${Math.max(4, clamped)}%`, backgroundColor: color }}
        />
      </div>
    </div>
  );
};

export const TrendingNewsView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
  onDraftFromTopic: (topic: Record<string, any>) => void;
  onOpenGrowth?: () => void;
}> = ({ api, pages, selectedPageId, onDraftFromTopic, onOpenGrowth }) => {
  const [topics, setTopics] = useState<Array<Record<string, any>>>([]);
  const [filters, setFilters] = useState({
    pageId: selectedPageId !== 'all' ? selectedPageId : '',
    category: '',
    credibility: '',
    minRelevance: 0,
    minTrend: 0,
  });

  useEffect(() => {
    setFilters((f) => ({ ...f, pageId: selectedPageId !== 'all' ? selectedPageId : '' }));
  }, [selectedPageId]);

  const loadTopics = async () => {
    const q = new URLSearchParams();
    if (filters.pageId) q.set('pageId', filters.pageId);
    if (filters.category) q.set('category', filters.category);
    if (filters.credibility) q.set('credibility', filters.credibility);
    if (filters.minRelevance > 0) q.set('minRelevance', String(filters.minRelevance));
    if (filters.minTrend > 0) q.set('minTrend', String(filters.minTrend));
    const res = await api.get<{ topics: Array<Record<string, any>> }>(`/api/research/topics?${q.toString()}`);
    setTopics(res.topics);
  };

  useEffect(() => {
    void loadTopics();
  }, [filters]);

  const verifiedCount = topics.filter((t) => t.credibility_status === 'VERIFIED_FACT').length;
  const developingCount = topics.filter((t) => t.credibility_status === 'DEVELOPING_STORY').length;
  const unverifiedCount = topics.filter((t) => t.credibility_status === 'UNVERIFIED_CLAIM').length;
  const avgRel =
    topics.length > 0
      ? Math.round(topics.reduce((s, t) => s + Number(t.composite_relevance_score || 0), 0) / topics.length)
      : 0;
  const avgTrend =
    topics.length > 0
      ? Math.round(topics.reduce((s, t) => s + Number(t.composite_trend_score || 0), 0) / topics.length)
      : 0;
  const topScored = [...topics]
    .sort((a, b) => Number(b.composite_trend_score || 0) - Number(a.composite_trend_score || 0))
    .slice(0, 5);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Trending Intelligence</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Scored news and industry opportunities filtered by Page, credibility, relevance, and trend momentum.
          </p>
        </div>
        <button
          type="button"
          onClick={loadTopics}
          className="btn-secondary inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Visual Opportunity Matrix & Credibility Breakdown */}
      {topics.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 surface-card rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--accent-teal)]" />
                <span className="text-sm font-semibold text-[var(--text-primary)]">Credibility Distribution</span>
              </div>
              <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">{topics.length} topics</span>
            </div>
            <div className="h-3 w-full rounded-sm bg-[var(--bg-inset)] overflow-hidden flex gap-0.5">
              {verifiedCount > 0 && (
                <div
                  style={{ width: `${(verifiedCount / topics.length) * 100}%`, backgroundColor: 'var(--accent-teal)' }}
                />
              )}
              {developingCount > 0 && (
                <div
                  style={{ width: `${(developingCount / topics.length) * 100}%`, backgroundColor: 'var(--status-warning)' }}
                />
              )}
              {unverifiedCount > 0 && (
                <div
                  style={{ width: `${(unverifiedCount / topics.length) * 100}%`, backgroundColor: 'var(--status-error)' }}
                />
              )}
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="surface-inset rounded-xl p-2.5">
                <div className="text-[11px] text-[var(--status-success-text)]">Verified</div>
                <div className="text-base font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-0.5">
                  {verifiedCount}
                </div>
              </div>
              <div className="surface-inset rounded-xl p-2.5">
                <div className="text-[11px] text-[var(--status-warning-text)]">Developing</div>
                <div className="text-base font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-0.5">
                  {developingCount}
                </div>
              </div>
              <div className="surface-inset rounded-xl p-2.5">
                <div className="text-[11px] text-[var(--status-error-text)]">Unverified</div>
                <div className="text-base font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-0.5">
                  {unverifiedCount}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-1 border-t border-[var(--border-subtle)] text-xs">
              <ScoreGauge label="Avg Relevance" value={avgRel} color="var(--accent-cyan)" />
              <ScoreGauge label="Avg Trend Momentum" value={avgTrend} color="var(--accent-teal)" />
            </div>
          </div>

          <div className="lg:col-span-7 surface-card rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-[var(--accent-cyan)]" />
                <span className="text-sm font-semibold text-[var(--text-primary)]">Top Trend vs. Relevance Leaders</span>
              </div>
              <span className="text-[11px] text-[var(--text-muted)] font-mono">Cyan = Relevance · Teal = Trend</span>
            </div>
            <div className="space-y-2.5">
              {topScored.map((t) => {
                const rel = Math.max(0, Math.min(100, Number(t.composite_relevance_score ?? 0)));
                const trend = Math.max(0, Math.min(100, Number(t.composite_trend_score ?? 0)));
                return (
                  <div key={t.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-[var(--text-primary)] truncate font-medium">{t.title}</span>
                      <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)] shrink-0">
                        R {rel} · T {trend}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <div className="h-1.5 rounded-sm bg-[var(--bg-inset)] overflow-hidden">
                        <div className="h-full rounded-sm bg-[var(--accent-cyan)]" style={{ width: `${Math.max(4, rel)}%` }} />
                      </div>
                      <div className="h-1.5 rounded-sm bg-[var(--bg-inset)] overflow-hidden">
                        <div className="h-full rounded-sm bg-[var(--accent-teal)]" style={{ width: `${Math.max(4, trend)}%` }} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <div className="surface-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <select
          aria-label="Filter topics by page"
          value={filters.pageId}
          onChange={(e) => setFilters({ ...filters, pageId: e.target.value })}
          className="app-input px-3 py-2 rounded-lg text-xs"
        >
          <option value="">All Pages</option>
          {pages.map((p) => (
            <option key={p.id} value={p.id}>
              {p.page_name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter topics by credibility"
          value={filters.credibility}
          onChange={(e) => setFilters({ ...filters, credibility: e.target.value })}
          className="app-input px-3 py-2 rounded-lg text-xs"
        >
          <option value="">All Credibility Tiers</option>
          <option value="VERIFIED_FACT">Verified Fact</option>
          <option value="DEVELOPING_STORY">Developing Story</option>
          <option value="UNVERIFIED_CLAIM">Unverified Claim</option>
        </select>

        <input
          value={filters.category}
          onChange={(e) => setFilters({ ...filters, category: e.target.value })}
          placeholder="Filter category..."
          className="app-input px-3 py-2 rounded-lg text-xs"
        />

        <div className="surface-inset flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs text-[var(--text-secondary)]">
          <span>Min Relevance:</span>
          <input
            type="number"
            min={0}
            max={100}
            value={filters.minRelevance}
            onChange={(e) => setFilters({ ...filters, minRelevance: Number(e.target.value) })}
            className="w-14 bg-transparent text-right font-mono text-[var(--accent-cyan)] focus:outline-none"
          />
        </div>

        <div className="surface-inset flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs text-[var(--text-secondary)]">
          <span>Min Trend:</span>
          <input
            type="number"
            min={0}
            max={100}
            value={filters.minTrend}
            onChange={(e) => setFilters({ ...filters, minTrend: Number(e.target.value) })}
            className="w-14 bg-transparent text-right font-mono text-[var(--accent-teal-hover)] focus:outline-none"
          />
        </div>
      </div>

      {topics.length === 0 ? (
        <div className="surface-card rounded-2xl p-10 text-center text-sm text-[var(--text-muted)]">
          No trending topics match your filters yet. Run AI Research for a connected Page to discover stories.
        </div>
      ) : (
        <div className="space-y-4">
          {topics.map((topic) => {
            const urls = JSON.parse(topic.source_urls_json || '[]') as string[];
            return (
              <div key={topic.id} className="surface-card rounded-2xl p-6 flex flex-col lg:flex-row justify-between gap-6">
                <div className="space-y-2 flex-1 min-w-0">
                  <div className="text-xs text-[var(--text-muted)]">
                    <span className="text-[var(--accent-cyan)] font-medium">{topic.page_name}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{topic.category}</span>
                    <span aria-hidden="true"> · </span>
                    <span
                      className={
                        topic.credibility_status === 'VERIFIED_FACT'
                          ? 'text-[var(--status-success-text)]'
                          : topic.credibility_status === 'DEVELOPING_STORY'
                            ? 'text-[var(--status-warning-text)]'
                            : 'text-[var(--status-error-text)]'
                      }
                    >
                      {topic.credibility_status.replace(/_/g, ' ')}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">{topic.researched_at?.slice(0, 10)}</span>
                  </div>

                  <h3 className="text-lg font-semibold text-[var(--text-primary)]">{topic.title}</h3>
                  <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{topic.summary}</p>
                  <p className="text-xs text-[var(--accent-teal-hover)]">
                    Suggested angle: {topic.suggested_angle}
                  </p>

                  {urls.length > 0 && (
                    <div className="flex flex-wrap gap-3 pt-1">
                      {urls.slice(0, 3).map((u) => (
                        <a
                          key={u}
                          href={u}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-[var(--accent-cyan)] hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span className="truncate max-w-[220px]">{u}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>

                <div className="lg:w-72 shrink-0 flex flex-col justify-between gap-4 border-t lg:border-t-0 lg:border-l border-[var(--border-subtle)] pt-4 lg:pt-0 lg:pl-6">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                    <ScoreGauge
                      label="Relevance"
                      value={Number(topic.composite_relevance_score ?? 0)}
                      color="var(--accent-cyan)"
                    />
                    <ScoreGauge
                      label="Trend"
                      value={Number(topic.composite_trend_score ?? 0)}
                      color="var(--accent-teal)"
                    />
                    <ScoreGauge
                      label="Credibility"
                      value={Number(topic.source_credibility ?? 0)}
                      color="var(--status-success)"
                    />
                    <ScoreGauge
                      label="Originality"
                      value={Number(topic.content_originality ?? 0)}
                      color="var(--status-info-text)"
                    />
                  </div>

                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => onDraftFromTopic(topic)}
                      className="btn-primary w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Draft in Content Studio</span>
                    </button>
                    {onOpenGrowth && (
                      <button
                        type="button"
                        onClick={onOpenGrowth}
                        className="btn-secondary w-full px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                      >
                        Plan Campaign in Growth Lab
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

type StudioCreationMode = 'ai' | 'custom' | 'scheduled';

const COMMON_TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Sao_Paulo',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Karachi',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
];

const QUICK_EMOJIS = ['🚀', '✨', '💡', '🎯', '🔥', '✅', '👉', '📌', '💬', '📊', '🎉', '🏆', '📅', '💪', '🙌', '❤️'];

const FACEBOOK_CHAR_LIMIT = 63206;

function formatUtcIsoInTimezoneInputs(isoString: string | null | undefined, tz: string): { date: string; time: string } {
  if (!isoString) return { date: '', time: '' };
  try {
    const dt = new Date(isoString);
    if (Number.isNaN(dt.getTime())) return { date: '', time: '' };
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: tz || 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
        .formatToParts(dt)
        .map((p) => [p.type, p.value])
    );
    const hour = parts.hour === '24' ? '00' : parts.hour;
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      time: `${hour}:${parts.minute}`,
    };
  } catch {
    return { date: '', time: '' };
  }
}

export const ContentStudioView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
  initialTopic?: Record<string, any> | null;
  initialMode?: StudioCreationMode;
  editingContentId?: string | null;
  workspaceTimezone?: string;
  onClearEditing?: () => void;
  onNavigate: (tab: NavSection) => void;
}> = ({
  api,
  pages,
  selectedPageId,
  initialTopic,
  initialMode = 'custom',
  editingContentId = null,
  workspaceTimezone = 'UTC',
  onClearEditing,
  onNavigate,
}) => {
  const authorizedPages = useMemo(
    () => pages.filter((p) => p.connection_status !== 'DISCONNECTED' && p.is_enabled !== 0),
    [pages]
  );

  const browserTz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }, []);

  const timezoneOptions = useMemo(() => {
    const set = new Set<string>([workspaceTimezone || 'UTC', browserTz, ...COMMON_TIMEZONES]);
    return Array.from(set).filter(Boolean);
  }, [workspaceTimezone, browserTz]);

  // Mode & Editing State
  const [mode, setMode] = useState<StudioCreationMode>(initialTopic ? 'ai' : initialMode);
  const [scheduledInnerTab, setScheduledInnerTab] = useState<'custom' | 'ai'>('custom');
  const [editingId, setEditingId] = useState<string | null>(editingContentId);
  const [lifecycleStatus, setLifecycleStatus] = useState<string>('DRAFT');
  const [contentOrigin, setContentOrigin] = useState<ContentOrigin>(initialTopic ? 'ai_generated' : 'custom');
  const [loadingExisting, setLoadingExisting] = useState(false);

  // Selected Target Pages & Per-Page Overrides
  const [targetPageIds, setTargetPageIds] = useState<string[]>(() => {
    if (initialTopic?.page_id) return [initialTopic.page_id];
    if (selectedPageId !== 'all') return [selectedPageId];
    return authorizedPages[0]?.id ? [authorizedPages[0].id] : [];
  });
  const [pageOverrides, setPageOverrides] = useState<Record<string, ContentPageOverrideDTO>>({});
  const [showOverrides, setShowOverrides] = useState(false);

  // Unified Post Content Fields
  const [headline, setHeadline] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [shortCaption, setShortCaption] = useState('');
  const [callToAction, setCallToAction] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [hashtags, setHashtags] = useState<string[]>([]);
  const [hashtagInput, setHashtagInput] = useState('');
  const [contentCategory, setContentCategory] = useState('General');
  const [attachments, setAttachments] = useState<MediaAttachmentDTO[]>([]);

  // AI Generation Parameters
  const [customBrief, setCustomBrief] = useState('');
  const [wordMin, setWordMin] = useState(300);
  const [wordMax, setWordMax] = useState(400);
  const [language, setLanguage] = useState('English');
  const [tone, setTone] = useState('');
  const [targetAudience, setTargetAudience] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '1:1' | '4:3' | '3:4'>('16:9');
  const [templateStyle, setTemplateStyle] = useState('tech_horizon');
  const [imagePrompt, setImagePrompt] = useState('');
  const [thumbnailConcept, setThumbnailConcept] = useState('');
  const [policyInfo, setPolicyInfo] = useState<any>(null);
  const [freshnessInfo, setFreshnessInfo] = useState<any>(null);

  // Optional AI Writing Assist (Non-destructive)
  const [showAiAssist, setShowAiAssist] = useState(false);
  const [assistLang, setAssistLang] = useState('Spanish');
  const [assisting, setAssisting] = useState(false);
  const [assistSuggestion, setAssistSuggestion] = useState<{
    action: AIWritingAssistAction;
    headline?: string;
    bodyText: string;
    hashtags?: string[];
    rationale?: string;
  } | null>(null);

  // Scheduling State
  const defaultTz = workspaceTimezone || browserTz || 'UTC';
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleTime, setScheduleTime] = useState('09:00');
  const [scheduleTimezone, setScheduleTimezone] = useState(defaultTz);
  const [showSchedulePanel, setShowSchedulePanel] = useState(initialMode === 'scheduled');

  // Repurpose / Localize for saved AI posts
  const [repurposeFormat, setRepurposeFormat] = useState<RepurposeFormat>('short_engagement');
  const [repurposing, setRepurposing] = useState(false);
  const [locLanguage, setLocLanguage] = useState('Spanish');
  const [locRegion, setLocRegion] = useState('LATAM');
  const [localizing, setLocalizing] = useState(false);

  // Operational & UX Guard States
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [publishResults, setPublishResults] = useState<Array<Record<string, any>> | null>(null);
  const [allowDuplicateConfirm, setAllowDuplicateConfirm] = useState(false);
  const [needsDupConfirmPrompt, setNeedsDupConfirmPrompt] = useState(false);

  // Dirty / Autosave / Unsaved Changes Protection
  const [isDirty, setIsDirty] = useState(false);
  const [lastAutosavedAt, setLastAutosavedAt] = useState<string | null>(null);
  const [confirmDiscardAction, setConfirmDiscardAction] = useState<(() => void) | null>(null);

  const captionRef = useRef<HTMLTextAreaElement>(null);

  const markDirty = () => {
    setIsDirty(true);
    setPublishResults(null);
  };

  // Sync mode prop when parent intentionally switches mode or topic
  useEffect(() => {
    if (initialTopic) {
      setMode('ai');
      if (initialTopic.page_id) setTargetPageIds([initialTopic.page_id]);
      setCustomBrief(initialTopic.suggested_angle || initialTopic.title || '');
    } else if (!editingContentId) {
      setMode(initialMode);
      setShowSchedulePanel(initialMode === 'scheduled');
    }
  }, [initialTopic, initialMode, editingContentId]);

  // Keep target page valid when workspace page filter updates (only when starting fresh)
  useEffect(() => {
    if (editingId) return;
    if (targetPageIds.length === 0) {
      if (selectedPageId !== 'all' && authorizedPages.some((p) => p.id === selectedPageId)) {
        setTargetPageIds([selectedPageId]);
      } else if (authorizedPages[0]?.id) {
        setTargetPageIds([authorizedPages[0].id]);
      }
    }
  }, [authorizedPages, selectedPageId, editingId]);

  // Load an existing post for editing/rescheduling
  useEffect(() => {
    if (!editingContentId) return;
    let cancelled = false;
    setLoadingExisting(true);
    setError(null);
    setBanner(null);

    api
      .get<{ item: Record<string, any> }>(`/api/content/${editingContentId}`)
      .then((res) => {
        if (cancelled) return;
        const item = res.item;
        setEditingId(item.id);
        setLifecycleStatus(item.lifecycle_status || 'DRAFT');
        const origin = (item.content_origin || 'ai_generated') as ContentOrigin;
        setContentOrigin(origin);
        setHeadline(item.headline || '');
        setBodyText(item.body_text || '');
        setShortCaption(item.short_caption || '');
        setCallToAction(item.call_to_action || '');
        setLinkUrl(item.link_url || '');
        setContentCategory(item.content_category || 'General');
        setLanguage(item.language || 'English');
        setTone(item.tone || '');
        setImagePrompt(item.image_prompt || '');
        setThumbnailConcept(item.thumbnail_concept || '');

        let parsedTags: string[] = [];
        try {
          parsedTags = JSON.parse(item.hashtags_json || '[]');
        } catch {
          parsedTags = [];
        }
        setHashtags(Array.isArray(parsedTags) ? parsedTags : []);
        setAttachments(Array.isArray(item.attachments) ? item.attachments : []);
        const tIds =
          Array.isArray(item.target_page_ids) && item.target_page_ids.length > 0
            ? item.target_page_ids
            : [item.page_id];
        setTargetPageIds(tIds);
        setPageOverrides(item.page_overrides || {});

        const tz = item.schedule_timezone || defaultTz;
        setScheduleTimezone(tz);
        if (item.scheduled_for) {
          const formatted = formatUtcIsoInTimezoneInputs(item.scheduled_for, tz);
          setScheduleDate(formatted.date);
          setScheduleTime(formatted.time || '09:00');
          setShowSchedulePanel(true);
          setMode('scheduled');
          setScheduledInnerTab(origin === 'ai_generated' ? 'ai' : 'custom');
        } else {
          setScheduleDate('');
          setMode(origin === 'ai_generated' ? 'ai' : 'custom');
        }

        if (item.last_autosaved_at) {
          setLastAutosavedAt(item.last_autosaved_at);
        }
        setIsDirty(false);
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || 'Could not load post into Content Studio.');
      })
      .finally(() => {
        if (!cancelled) setLoadingExisting(false);
      });

    return () => {
      cancelled = true;
    };
  }, [editingContentId]);

  // Browser tab unload protection when unsaved changes exist
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // Debounced Draft Autosave for persisted non-published items
  useEffect(() => {
    if (!editingId || !isDirty || lifecycleStatus === 'PUBLISHED' || lifecycleStatus === 'PUBLISHING') {
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.patch<{ item: Record<string, any> }>(`/api/content/${editingId}`, {
          headline,
          bodyText,
          shortCaption,
          hashtags,
          callToAction,
          linkUrl,
          contentCategory,
          pageIds: targetPageIds.length > 0 ? targetPageIds : undefined,
          pageOverrides,
          attachments,
          timezone: scheduleTimezone,
          isAutosave: true,
        });
        setLastAutosavedAt(res.item?.last_autosaved_at || new Date().toLocaleTimeString());
        setIsDirty(false);
      } catch {
        // Silent background autosave retry on next edit; explicit save surfaces errors
      }
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [
    editingId,
    isDirty,
    lifecycleStatus,
    headline,
    bodyText,
    shortCaption,
    hashtags,
    callToAction,
    linkUrl,
    contentCategory,
    targetPageIds,
    pageOverrides,
    attachments,
    scheduleTimezone,
  ]);

  const isPublishedReadOnly = lifecycleStatus === 'PUBLISHED' || lifecycleStatus === 'PUBLISHING';
  const primaryPageId = targetPageIds[0] || authorizedPages[0]?.id || '';
  const selectedPageObjects = useMemo(
    () => pages.filter((p) => targetPageIds.includes(p.id)),
    [pages, targetPageIds]
  );

  const postFormat: PostFormat = useMemo(() => {
    if (attachments.some((a) => a.mediaType === 'video')) return 'video';
    if (attachments.length > 1) return 'multi_photo';
    if (attachments.length === 1) return 'photo';
    if (linkUrl.trim()) return 'link';
    return 'text';
  }, [attachments, linkUrl]);

  const wordCount = bodyText.trim().split(/\s+/).filter(Boolean).length;
  const charCount = bodyText.length;

  const toggleTargetPage = (pid: string) => {
    if (isPublishedReadOnly) return;
    setTargetPageIds((prev) => {
      const exists = prev.includes(pid);
      if (exists && prev.length === 1) return prev; // Keep at least one selected
      return exists ? prev.filter((id) => id !== pid) : [...prev, pid];
    });
    markDirty();
  };

  const insertEmojiAtCursor = (emoji: string) => {
    if (isPublishedReadOnly) return;
    const el = captionRef.current;
    if (!el) {
      setBodyText((prev) => `${prev}${emoji}`);
      markDirty();
      return;
    }
    const start = el.selectionStart ?? bodyText.length;
    const end = el.selectionEnd ?? bodyText.length;
    const next = `${bodyText.slice(0, start)}${emoji}${bodyText.slice(end)}`;
    setBodyText(next);
    markDirty();
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const addHashtag = () => {
    const cleaned = hashtagInput.trim().replace(/^#+/, '').replace(/\s+/g, '');
    if (!cleaned) return;
    const formatted = `#${cleaned}`;
    if (!hashtags.some((h) => h.toLowerCase() === formatted.toLowerCase())) {
      setHashtags((prev) => [...prev, formatted]);
      markDirty();
    }
    setHashtagInput('');
  };

  const removeHashtag = (tag: string) => {
    setHashtags((prev) => prev.filter((t) => t !== tag));
    markDirty();
  };

  const resetStudio = () => {
    setEditingId(null);
    setLifecycleStatus('DRAFT');
    setContentOrigin(mode === 'ai' ? 'ai_generated' : 'custom');
    setHeadline('');
    setBodyText('');
    setShortCaption('');
    setCallToAction('');
    setLinkUrl('');
    setHashtags([]);
    setAttachments([]);
    setPageOverrides({});
    setPolicyInfo(null);
    setFreshnessInfo(null);
    setAssistSuggestion(null);
    setPublishResults(null);
    setError(null);
    setBanner(null);
    setNeedsDupConfirmPrompt(false);
    setAllowDuplicateConfirm(false);
    setIsDirty(false);
    setLastAutosavedAt(null);
    onClearEditing?.();
  };

  const guardUnsaved = (action: () => void) => {
    if (!isDirty) {
      action();
      return;
    }
    setConfirmDiscardAction(() => action);
  };

  const applyQuickSchedulePreset = (preset: '1h' | 'tomorrow9' | 'monday10') => {
    const now = new Date();
    let target = new Date(now.getTime() + 60 * 60 * 1000);
    if (preset === 'tomorrow9') {
      target = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const formatted = formatUtcIsoInTimezoneInputs(target.toISOString(), scheduleTimezone);
      setScheduleDate(formatted.date);
      setScheduleTime('09:00');
      setShowSchedulePanel(true);
      markDirty();
      return;
    }
    if (preset === 'monday10') {
      const daysUntilMon = ((8 - now.getDay()) % 7) || 7;
      target = new Date(now.getTime() + daysUntilMon * 24 * 60 * 60 * 1000);
      const formatted = formatUtcIsoInTimezoneInputs(target.toISOString(), scheduleTimezone);
      setScheduleDate(formatted.date);
      setScheduleTime('10:00');
      setShowSchedulePanel(true);
      markDirty();
      return;
    }
    const formatted = formatUtcIsoInTimezoneInputs(target.toISOString(), scheduleTimezone);
    setScheduleDate(formatted.date);
    setScheduleTime(formatted.time);
    setShowSchedulePanel(true);
    markDirty();
  };

  const handleGenerateAI = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!primaryPageId) {
      setError('Select at least one authorized Facebook Page first.');
      return;
    }
    setGenerating(true);
    setError(null);
    setBanner(null);
    try {
      const briefWithAudience = targetAudience.trim()
        ? `${customBrief ? `${customBrief}. ` : ''}Target audience: ${targetAudience.trim()}`
        : customBrief || undefined;
      const res = await api.post<any>('/api/content/generate', {
        pageId: primaryPageId,
        topicId: initialTopic?.id ?? null,
        customBrief: briefWithAudience,
        wordCountMin: wordMin,
        wordCountMax: wordMax,
        language,
        tone: tone || undefined,
        contentCategory: contentCategory !== 'General' ? contentCategory : undefined,
        aspectRatio,
        templateStyle,
      });
      setEditingId(res.content.id);
      setContentOrigin('ai_generated');
      setLifecycleStatus(res.policy?.recommendedLifecycleStatus || 'DRAFT');
      setHeadline(res.content.headline || '');
      setBodyText(res.content.bodyText || '');
      setShortCaption(res.content.shortCaption || '');
      setHashtags(Array.isArray(res.content.hashtags) ? res.content.hashtags : []);
      setCallToAction(res.content.callToAction || '');
      setContentCategory(res.content.contentCategory || 'General');
      setThumbnailConcept(res.content.thumbnailConcept || '');
      setImagePrompt(res.content.imagePrompt || '');
      setPolicyInfo(res.policy || null);
      setFreshnessInfo(res.content.freshness || null);
      if (res.media?.mediaUrl) {
        setAttachments([
          {
            mediaType: 'image',
            mediaUrl: res.media.mediaUrl,
            mimeType: 'image/svg+xml',
            fileSizeBytes: 0,
            sortOrder: 0,
            originalFilename: 'brand-template.svg',
            provider: 'brand_template',
            aspectRatio,
            isSelected: true,
          },
        ]);
      }
      // Sync selected target pages if multi-page selected
      if (targetPageIds.length > 1) {
        await api.patch(`/api/content/${res.content.id}`, {
          pageIds: targetPageIds,
          pageOverrides,
          isAutosave: true,
        });
      }
      setIsDirty(false);
      setBanner('AI post generated into the unified editor. Refine copy, swap media, schedule, or publish.');
    } catch (err: any) {
      setError(err?.message || 'AI content generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleRunWritingAssist = async (action: AIWritingAssistAction) => {
    if (!primaryPageId) {
      setError('Select a Page to run optional AI writing tools.');
      return;
    }
    if (!bodyText.trim() && !headline.trim()) {
      setError('Write a draft caption first so AI writing tools can refine it.');
      return;
    }
    setAssisting(true);
    setError(null);
    try {
      const res = await api.post<{
        headline?: string;
        bodyText: string;
        hashtags?: string[];
        rationale?: string;
      }>('/api/content/assist-writing', {
        pageId: primaryPageId,
        action,
        text: bodyText,
        headline,
        targetLanguage: action === 'translate' ? assistLang : undefined,
      });
      setAssistSuggestion({
        action,
        headline: res.headline,
        bodyText: res.bodyText,
        hashtags: res.hashtags,
        rationale: res.rationale,
      });
    } catch (err: any) {
      setError(err?.message || 'AI writing assistant is unavailable (configure Gemini or Apple Intelligence in Settings).');
    } finally {
      setAssisting(false);
    }
  };

  const applyAssistSuggestion = () => {
    if (!assistSuggestion) return;
    if (assistSuggestion.action === 'hashtags' && assistSuggestion.hashtags?.length) {
      const merged = new Set([...hashtags, ...assistSuggestion.hashtags]);
      setHashtags(Array.from(merged));
    } else {
      if (assistSuggestion.headline) setHeadline(assistSuggestion.headline);
      if (assistSuggestion.bodyText) setBodyText(assistSuggestion.bodyText);
      if (assistSuggestion.hashtags?.length) setHashtags(assistSuggestion.hashtags);
    }
    markDirty();
    setAssistSuggestion(null);
    setBanner('Applied AI writing suggestion to your draft.');
  };

  const persistCurrentPost = async (
    targetAction: 'draft' | 'schedule' | 'submit_approval' | 'publish_now'
  ): Promise<string> => {
    if (targetPageIds.length === 0) {
      throw new Error('Select at least one authorized Facebook Page.');
    }
    const scheduledIsoInput =
      targetAction === 'schedule'
        ? `${scheduleDate}T${scheduleTime || '09:00'}`
        : scheduleDate
          ? `${scheduleDate}T${scheduleTime || '09:00'}`
          : undefined;

    if (targetAction === 'schedule' && !scheduleDate) {
      setShowSchedulePanel(true);
      throw new Error('Choose a scheduled date and time before scheduling.');
    }

    if (!editingId) {
      const res = await api.post<{
        content: Record<string, any>;
        duplicateWarning?: any;
        publishResult?: any;
      }>('/api/content/custom', {
        pageId: primaryPageId,
        pageIds: targetPageIds,
        headline,
        bodyText,
        shortCaption,
        hashtags,
        callToAction,
        linkUrl,
        contentCategory,
        language,
        tone: tone || 'Custom',
        attachments,
        pageOverrides,
        action: targetAction,
        scheduledFor: scheduledIsoInput,
        timezone: scheduleTimezone,
        allowCrossPageDuplicate: allowDuplicateConfirm,
        allowDuplicate: allowDuplicateConfirm,
      });
      setEditingId(res.content.id);
      setContentOrigin((res.content.content_origin || 'custom') as ContentOrigin);
      setLifecycleStatus(res.content.lifecycle_status);
      setIsDirty(false);
      if (res.publishResult?.results) {
        setPublishResults(res.publishResult.results);
      }
      return res.content.id;
    }

    // Update existing post first
    await api.patch(`/api/content/${editingId}`, {
      headline,
      bodyText,
      shortCaption,
      hashtags,
      callToAction,
      linkUrl,
      contentCategory,
      language,
      tone,
      pageIds: targetPageIds,
      pageOverrides,
      attachments,
      timezone: scheduleTimezone,
    });

    if (targetAction === 'schedule') {
      const schedRes = await api.post<any>(`/api/content/${editingId}/schedule`, {
        scheduledFor: scheduledIsoInput,
        timezone: scheduleTimezone,
        allowCrossPageDuplicate: allowDuplicateConfirm,
        allowDuplicate: allowDuplicateConfirm,
      });
      setLifecycleStatus('SCHEDULED');
      setBanner(`Scheduled for ${scheduleDate} ${scheduleTime} (${schedRes.timezone || scheduleTimezone}).`);
    } else if (targetAction === 'submit_approval') {
      await api.post(`/api/content/${editingId}/submit-approval`, {});
      setLifecycleStatus('REVIEW');
      setBanner('Submitted for operator approval.');
    } else if (targetAction === 'publish_now') {
      const pubRes = await api.post<any>(`/api/content/${editingId}/publish-now`, {
        allowCrossPageDuplicate: allowDuplicateConfirm,
        allowDuplicate: allowDuplicateConfirm,
      });
      if (Array.isArray(pubRes.results)) {
        setPublishResults(pubRes.results);
        setLifecycleStatus(pubRes.lifecycleStatus || 'PUBLISHED');
        setBanner(
          `Published to ${pubRes.succeededCount} of ${pubRes.results.length} selected Page(s).`
        );
      } else {
        setPublishResults([
          {
            pageId: primaryPageId,
            pageName: selectedPageObjects[0]?.page_name || 'Facebook Page',
            ok: true,
            metaPostId: pubRes.metaPostId,
            permalinkUrl: pubRes.permalinkUrl,
          },
        ]);
        setLifecycleStatus('PUBLISHED');
        setBanner(`Published to Facebook (${pubRes.metaPostId}).`);
      }
    } else {
      setBanner('Draft saved.');
    }

    setIsDirty(false);
    return editingId;
  };

  const handlePrimaryAction = async (targetAction: 'draft' | 'schedule' | 'submit_approval' | 'publish_now') => {
    setError(null);
    setBanner(null);
    setPublishResults(null);
    const isPub = targetAction === 'publish_now';
    if (isPub) setPublishing(true);
    else setSaving(true);

    try {
      const hadExistingId = Boolean(editingId);
      await persistCurrentPost(targetAction);
      if (!hadExistingId) {
        if (targetAction === 'draft') setBanner('Custom draft saved.');
        else if (targetAction === 'schedule') setBanner(`Post scheduled for ${scheduleDate} ${scheduleTime} (${scheduleTimezone}).`);
        else if (targetAction === 'submit_approval') setBanner('Post submitted for operator approval.');
        else if (targetAction === 'publish_now') setBanner('Post published to selected Facebook Page(s).');
      }
      setNeedsDupConfirmPrompt(false);
    } catch (err: any) {
      const message = err?.message || 'Operation failed.';
      setError(message);
      if (/duplicate|cross-page|too similar|repost/i.test(message)) {
        setNeedsDupConfirmPrompt(true);
      }
    } finally {
      setSaving(false);
      setPublishing(false);
    }
  };

  const handleDuplicateAsDraft = async () => {
    if (!editingId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.post<{ item: Record<string, any> }>(`/api/content/${editingId}/duplicate`, {});
      setEditingId(res.item.id);
      setLifecycleStatus('DRAFT');
      setHeadline(res.item.headline || '');
      setIsDirty(false);
      setBanner('Created an editable draft copy of this post.');
    } catch (err: any) {
      setError(err?.message || 'Failed to duplicate post.');
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerateThumbnail = async () => {
    if (!editingId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.post<any>(`/api/content/${editingId}/thumbnail`, {
        provider: 'brand_template',
        aspectRatio,
        templateStyle,
        promptOverride: imagePrompt,
      });
      if (res.media?.mediaUrl) {
        setAttachments([
          {
            mediaType: 'image',
            mediaUrl: res.media.mediaUrl,
            mimeType: 'image/svg+xml',
            fileSizeBytes: 0,
            sortOrder: 0,
            originalFilename: 'brand-template.svg',
            provider: 'brand_template',
            aspectRatio,
            isSelected: true,
          },
        ]);
        setBanner('Brand template visual regenerated.');
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to regenerate thumbnail.');
    } finally {
      setSaving(false);
    }
  };

  const handleRepurpose = async () => {
    if (!editingId) return;
    setRepurposing(true);
    setError(null);
    try {
      const res = await api.post<any>(`/api/content/${editingId}/repurpose`, { format: repurposeFormat });
      setEditingId(res.id);
      setLifecycleStatus('DRAFT');
      setContentOrigin('repurposed');
      setHeadline(res.headline || '');
      setBodyText(res.bodyText || '');
      setShortCaption(res.shortCaption || '');
      setHashtags(res.hashtags || []);
      setCallToAction(res.callToAction || '');
      setFreshnessInfo(res.freshness || null);
      setIsDirty(false);
      setBanner(`Repurposed into ${repurposeFormat.replace(/_/g, ' ')} format as a new draft.`);
    } catch (err: any) {
      setError(err?.message || 'Failed to repurpose post.');
    } finally {
      setRepurposing(false);
    }
  };

  const handleLocalize = async () => {
    if (!editingId) return;
    setLocalizing(true);
    setError(null);
    try {
      const res = await api.post<any>(`/api/content/${editingId}/localize`, {
        targetLanguage: locLanguage,
        targetRegion: locRegion,
        createCopy: true,
      });
      setEditingId(res.contentId);
      setLifecycleStatus('REVIEW');
      setHeadline(res.localized.headline || '');
      setBodyText(res.localized.bodyText || '');
      setShortCaption(res.localized.shortCaption || '');
      setCallToAction(res.localized.callToAction || '');
      setHashtags(res.localized.hashtags || []);
      setFreshnessInfo(res.freshness || null);
      setIsDirty(false);
      setBanner(`Localized copy created in ${locLanguage} (${locRegion}).`);
    } catch (err: any) {
      setError(err?.message || 'Localization failed.');
    } finally {
      setLocalizing(false);
    }
  };

  const showAiGeneratorPanel =
    !isPublishedReadOnly && (mode === 'ai' || (mode === 'scheduled' && scheduledInnerTab === 'ai'));

  return (
    <div className="space-y-6">
      {/* Studio Header & Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Unified Content Studio</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Create manual Custom Posts or AI-generated campaigns, attach images or video, preview live, and schedule or publish across Facebook Pages.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {editingId && (
            <button
              type="button"
              onClick={() => guardUnsaved(resetStudio)}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Post</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => guardUnsaved(() => onNavigate('calendar'))}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
          >
            <CalendarClock className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
            <span>Calendar</span>
          </button>
          <button
            type="button"
            onClick={() => guardUnsaved(() => onNavigate('queue'))}
            className="btn-secondary px-3.5 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
          >
            Content Library
          </button>
        </div>
      </div>

      {/* Three Clear Content Creation Mode Tabs */}
      <div className="surface-card rounded-2xl p-2 flex flex-wrap items-center justify-between gap-3">
        <div className="segmented-track flex flex-wrap gap-1.5 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => {
              setMode('ai');
              if (!editingId) setContentOrigin('ai_generated');
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              mode === 'ai' ? 'segmented-item-active' : 'segmented-item-idle'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
            <span>AI-Generated Post</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMode('custom');
              if (!editingId) setContentOrigin('custom');
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              mode === 'custom' ? 'segmented-item-active' : 'segmented-item-idle'
            }`}
          >
            <PenTool className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
            <span>Custom Post</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMode('scheduled');
              setShowSchedulePanel(true);
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              mode === 'scheduled' ? 'segmented-item-active' : 'segmented-item-idle'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
            <span>Scheduled Post</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 px-2 text-xs font-mono text-[var(--text-muted)] tabular-nums">
          {editingId && (
            <span className="px-2 py-0.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-inset)] text-[var(--text-primary)]">
              {lifecycleStatus} · {contentOrigin === 'custom' ? 'Custom' : contentOrigin === 'repurposed' ? 'Repurposed' : 'AI'}
            </span>
          )}
          {lastAutosavedAt && !isDirty && (
            <span className="text-[var(--status-success-text)]">Autosaved</span>
          )}
          {isDirty && (
            <span className="text-[var(--status-warning-text)]">Unsaved changes</span>
          )}
        </div>
      </div>

      {/* Unsaved-Change Guard Banner */}
      {confirmDiscardAction && (
        <div className="px-4 py-3 rounded-xl banner-warning flex flex-wrap items-center justify-between gap-3 text-xs">
          <span>You have unsaved changes in the editor. Save your draft or discard changes?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const act = confirmDiscardAction;
                setConfirmDiscardAction(null);
                await handlePrimaryAction('draft');
                act();
              }}
              className="btn-primary px-3 py-1.5 rounded-lg text-xs cursor-pointer"
            >
              Save Draft &amp; Continue
            </button>
            <button
              type="button"
              onClick={() => {
                const act = confirmDiscardAction;
                setConfirmDiscardAction(null);
                setIsDirty(false);
                act();
              }}
              className="btn-danger px-3 py-1.5 rounded-lg text-xs cursor-pointer"
            >
              Discard Changes
            </button>
            <button
              type="button"
              onClick={() => setConfirmDiscardAction(null)}
              className="btn-secondary px-3 py-1.5 rounded-lg text-xs cursor-pointer"
            >
              Keep Editing
            </button>
          </div>
        </div>
      )}

      {isPublishedReadOnly && (
        <div className="px-4 py-3 rounded-xl banner-info flex flex-wrap items-center justify-between gap-3 text-xs">
          <span>
            This post is already published to Facebook and locked from in-place editing to preserve audit history.
          </span>
          <button
            type="button"
            onClick={handleDuplicateAsDraft}
            className="btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Duplicate as Editable Draft</span>
          </button>
        </div>
      )}

      {error && (
        <div className="px-4 py-3 rounded-xl banner-error text-xs sm:text-sm space-y-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          {needsDupConfirmPrompt && (
            <label className="flex items-center gap-2 pt-1 text-xs cursor-pointer text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={allowDuplicateConfirm}
                onChange={(e) => setAllowDuplicateConfirm(e.target.checked)}
              />
              <span>Confirm intentional cross-Page or similar repost publishing</span>
            </label>
          )}
        </div>
      )}

      {banner && (
        <div className="px-4 py-3 rounded-xl banner-success text-xs sm:text-sm flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{banner}</span>
        </div>
      )}

      {publishResults && (
        <div className="surface-card rounded-2xl p-4 space-y-2">
          <div className="text-xs font-semibold text-[var(--text-primary)]">Per-Page Publishing Results</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {publishResults.map((res, idx) => (
              <div key={res.pageId || idx} className="surface-inset rounded-xl p-3 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)] truncate">{res.pageName}</div>
                  {res.ok ? (
                    <div className="text-[11px] text-[var(--status-success-text)] font-mono truncate">
                      Published · {res.metaPostId}
                    </div>
                  ) : (
                    <div className="text-[11px] text-[var(--status-error-text)] truncate">{res.error}</div>
                  )}
                </div>
                {res.permalinkUrl && (
                  <a
                    href={res.permalinkUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] shrink-0"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>View</span>
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {loadingExisting ? (
        <div className="surface-card rounded-2xl p-10 text-center text-sm text-[var(--text-muted)]">
          Loading post into Content Studio...
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* LEFT / MAIN UNIFIED EDITOR COLUMN (7 cols) */}
          <div className="xl:col-span-7 space-y-6">
            {/* 1. Target Facebook Page Multi-Selector + Per-Page Customization */}
            <div className="surface-card rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--text-primary)]">Target Facebook Pages</h2>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Select one or multiple authorized Pages. Disconnected Pages are locked for safety.
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-[var(--accent-cyan)]">
                  {targetPageIds.length} selected
                </span>
              </div>

              {pages.length === 0 ? (
                <div className="surface-inset rounded-xl p-4 text-xs text-[var(--text-muted)] flex items-center justify-between gap-3">
                  <span>No Facebook Pages connected yet.</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('integrations')}
                    className="btn-primary px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                  >
                    Connect Meta OAuth
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {pages.map((pg) => {
                    const authorized = pg.connection_status !== 'DISCONNECTED' && pg.is_enabled !== 0;
                    const selected = targetPageIds.includes(pg.id);
                    return (
                      <button
                        key={pg.id}
                        type="button"
                        disabled={!authorized || isPublishedReadOnly}
                        onClick={() => toggleTargetPage(pg.id)}
                        className={`flex items-center justify-between gap-2.5 p-2.5 rounded-xl border text-left transition-colors ${
                          !authorized
                            ? 'bg-[var(--bg-disabled)] border-[var(--border-subtle)] opacity-55 cursor-not-allowed'
                            : selected
                              ? 'bg-[var(--bg-selected)] border-[var(--border-selected)] shadow-[var(--glow-active)] cursor-pointer'
                              : 'surface-inset hover:border-[var(--border-strong)] cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {pg.picture_url ? (
                            <img
                              src={pg.picture_url}
                              alt=""
                              className="w-8 h-8 rounded-full object-cover border border-[var(--border-default)] shrink-0"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-center text-[11px] font-semibold text-[var(--accent-cyan)] shrink-0">
                              {pg.page_name.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                              {pg.page_name}
                            </div>
                            <div className="text-[10px] text-[var(--text-muted)] truncate">
                              {authorized ? pg.category || 'Connected Page' : 'Disconnected / Disabled'}
                            </div>
                          </div>
                        </div>
                        <div
                          className={`w-4 h-4 rounded-sm border flex items-center justify-center shrink-0 ${
                            selected
                              ? 'bg-[var(--accent-cyan)] border-[var(--accent-cyan)] text-[var(--text-on-accent)]'
                              : 'border-[var(--border-strong)]'
                          }`}
                        >
                          {selected && <Check className="w-3 h-3" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {targetPageIds.length > 1 && !isPublishedReadOnly && (
                <div className="pt-2 border-t border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => setShowOverrides((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent-cyan)] hover:underline cursor-pointer"
                  >
                    {showOverrides ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    <span>Customize captions per Page ({targetPageIds.length} Pages)</span>
                  </button>

                  {showOverrides && (
                    <div className="mt-3 space-y-3">
                      {selectedPageObjects.map((pg) => {
                        const ov = pageOverrides[pg.id] || {};
                        return (
                          <div key={pg.id} className="surface-inset rounded-xl p-3 space-y-2 text-xs">
                            <div className="font-semibold text-[var(--text-primary)]">{pg.page_name} Override</div>
                            <input
                              value={ov.headline ?? ''}
                              onChange={(e) => {
                                setPageOverrides((prev) => ({
                                  ...prev,
                                  [pg.id]: { ...prev[pg.id], headline: e.target.value },
                                }));
                                markDirty();
                              }}
                              placeholder="Optional Page-specific headline (defaults to shared headline)"
                              className="app-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                            />
                            <textarea
                              rows={2}
                              value={ov.bodyText ?? ''}
                              onChange={(e) => {
                                setPageOverrides((prev) => ({
                                  ...prev,
                                  [pg.id]: { ...prev[pg.id], bodyText: e.target.value },
                                }));
                                markDirty();
                              }}
                              placeholder="Optional Page-specific caption override"
                              className="app-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                            />
                            <input
                              type="url"
                              value={ov.linkUrl ?? ''}
                              onChange={(e) => {
                                setPageOverrides((prev) => ({
                                  ...prev,
                                  [pg.id]: { ...prev[pg.id], linkUrl: e.target.value },
                                }));
                                markDirty();
                              }}
                              placeholder="Optional Page-specific link URL (https://...)"
                              className="app-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 2. Scheduled Post Sub-Mode Toggle (Choose Manual vs AI fill while keeping one unified editor) */}
            {mode === 'scheduled' && !isPublishedReadOnly && (
              <div className="surface-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-[var(--text-secondary)]">
                  Compose your scheduled post manually or generate an AI starting draft:
                </div>
                <div className="segmented-track flex gap-1 p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setScheduledInnerTab('custom')}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      scheduledInnerTab === 'custom' ? 'segmented-item-active' : 'segmented-item-idle'
                    }`}
                  >
                    Manual Composer
                  </button>
                  <button
                    type="button"
                    onClick={() => setScheduledInnerTab('ai')}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      scheduledInnerTab === 'ai' ? 'segmented-item-active' : 'segmented-item-idle'
                    }`}
                  >
                    Generate with AI
                  </button>
                </div>
              </div>
            )}

            {/* 3. AI Content Generation Controls (AI Mode or Scheduled->AI) */}
            {showAiGeneratorPanel && (
              <form onSubmit={handleGenerateAI} className="surface-card rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">AI Post Generator</h2>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Connected to Brand Brain &amp; Page memory. Output populates the shared editor below.
                    </p>
                  </div>
                  {initialTopic && (
                    <span className="text-[11px] font-medium text-[var(--accent-cyan)] truncate max-w-[240px]">
                      Topic: {initialTopic.title}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-[var(--text-secondary)] mb-1">Topic / Angle Brief</label>
                    <input
                      value={customBrief}
                      onChange={(e) => setCustomBrief(e.target.value)}
                      placeholder="Enter topic or leave blank for Page niche"
                      className="app-input w-full px-3 py-2 rounded-lg text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1">Content Category</label>
                    <input
                      value={contentCategory}
                      onChange={(e) => setContentCategory(e.target.value)}
                      placeholder="Educational, Product, News"
                      className="app-input w-full px-3 py-2 rounded-lg text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1">Language</label>
                    <input
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      className="app-input w-full px-3 py-2 rounded-lg text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1">Tone</label>
                    <input
                      value={tone}
                      onChange={(e) => setTone(e.target.value)}
                      placeholder="Practical, warm, crisp"
                      className="app-input w-full px-3 py-2 rounded-lg text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1">Target Audience</label>
                    <input
                      value={targetAudience}
                      onChange={(e) => setTargetAudience(e.target.value)}
                      placeholder="e.g. B2B founders"
                      className="app-input w-full px-3 py-2 rounded-lg text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1">Min Words</label>
                    <input
                      type="number"
                      value={wordMin}
                      onChange={(e) => setWordMin(Number(e.target.value))}
                      className="app-input w-full px-3 py-2 rounded-lg text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1">Max Words</label>
                    <input
                      type="number"
                      value={wordMax}
                      onChange={(e) => setWordMax(Number(e.target.value))}
                      className="app-input w-full px-3 py-2 rounded-lg text-xs tabular-nums"
                    />
                  </div>
                </div>

                {/* Visual Template Backdrop */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {TEMPLATE_PRESETS.map((tpl) => {
                    const selected = templateStyle === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => setTemplateStyle(tpl.id)}
                        className={`flex items-center gap-2.5 p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]'
                            : 'surface-inset hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <img
                          src={tpl.preview}
                          alt={tpl.label}
                          className="w-12 h-9 rounded-md object-cover border border-[var(--border-default)] shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--text-primary)]">{tpl.label}</div>
                          <div className="text-[10px] text-[var(--text-muted)] truncate">{tpl.subtitle}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <select
                    aria-label="Template aspect ratio"
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value as any)}
                    className="app-input px-3 py-1.5 rounded-lg text-xs"
                  >
                    <option value="16:9">16:9 Landscape</option>
                    <option value="1:1">1:1 Square</option>
                    <option value="4:3">4:3 Standard</option>
                    <option value="3:4">3:4 Portrait</option>
                  </select>

                  <button
                    type="submit"
                    disabled={generating || targetPageIds.length === 0}
                    className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{generating ? 'Generating Post...' : editingId && contentOrigin === 'ai_generated' ? 'Regenerate AI Post' : 'Generate AI Post'}</span>
                  </button>
                </div>
              </form>
            )}

            {/* 4. SHARED UNIFIED CAPTION & MEDIA EDITOR */}
            <div className="surface-card rounded-2xl p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">Post Composer</h2>
                <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-[var(--text-muted)]">
                  <span>{wordCount} words</span>
                  <span
                    className={
                      charCount > FACEBOOK_CHAR_LIMIT
                        ? 'text-[var(--status-error-text)]'
                        : charCount > 477
                          ? 'text-[var(--accent-cyan)]'
                          : 'text-[var(--text-muted)]'
                    }
                  >
                    {charCount.toLocaleString()} / {FACEBOOK_CHAR_LIMIT.toLocaleString()} chars
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Headline (optional)</label>
                  <input
                    disabled={isPublishedReadOnly}
                    value={headline}
                    onChange={(e) => {
                      setHeadline(e.target.value);
                      markDirty();
                    }}
                    placeholder="Optional attention-grabbing opening line or title"
                    className="app-input w-full px-3 py-2 rounded-lg text-sm font-medium"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Category</label>
                  <input
                    disabled={isPublishedReadOnly}
                    value={contentCategory}
                    onChange={(e) => {
                      setContentCategory(e.target.value);
                      markDirty();
                    }}
                    placeholder="Announcement, Product, Tips"
                    className="app-input w-full px-3 py-2 rounded-lg text-sm"
                  />
                </div>
              </div>

              {/* Caption + Quick Emoji Toolbar */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs text-[var(--text-secondary)]">Post Caption</label>
                  {!isPublishedReadOnly && (
                    <button
                      type="button"
                      onClick={() => setShowAiAssist((v) => !v)}
                      className="btn-accent-subtle inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer"
                    >
                      <Wand2 className="w-3 h-3" />
                      <span>{showAiAssist ? 'Hide AI Writing Tools' : 'Optional AI Writing Tools'}</span>
                    </button>
                  )}
                </div>

                <textarea
                  ref={captionRef}
                  rows={8}
                  disabled={isPublishedReadOnly}
                  value={bodyText}
                  onChange={(e) => {
                    setBodyText(e.target.value);
                    markDirty();
                  }}
                  placeholder="Write your Facebook post caption manually, add links, hashtags, or attach images and videos below..."
                  className="app-input w-full px-3.5 py-2.5 rounded-lg text-sm leading-relaxed"
                />

                {!isPublishedReadOnly && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] mr-1">
                      <Smile className="w-3.5 h-3.5" />
                      <span>Emojis:</span>
                    </span>
                    {QUICK_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => insertEmojiAtCursor(em)}
                        className="px-1.5 py-0.5 rounded-md bg-[var(--bg-inset)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-sm cursor-pointer"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Optional Non-Destructive AI Writing Tools */}
              {showAiAssist && !isPublishedReadOnly && (
                <div className="surface-inset rounded-xl p-3.5 space-y-3 border border-[var(--border-selected)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[var(--text-primary)]">
                      Optional AI Writing Assistant (Preview Before Applying)
                    </div>
                    <span className="text-[11px] text-[var(--text-muted)]">Never overwrites your text automatically</span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['improve', 'Improve writing'],
                        ['grammar', 'Fix grammar'],
                        ['rewrite', 'Rewrite caption'],
                        ['hashtags', 'Generate hashtags'],
                        ['shorten', 'Shorten caption'],
                        ['expand', 'Expand caption'],
                      ] as Array<[AIWritingAssistAction, string]>
                    ).map(([act, label]) => (
                      <button
                        key={act}
                        type="button"
                        disabled={assisting}
                        onClick={() => void handleRunWritingAssist(act)}
                        className="btn-secondary px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer"
                      >
                        {label}
                      </button>
                    ))}

                    <div className="inline-flex items-center gap-1">
                      <input
                        value={assistLang}
                        onChange={(e) => setAssistLang(e.target.value)}
                        aria-label="Target translation language"
                        className="app-input w-24 px-2 py-1 rounded-md text-[11px]"
                      />
                      <button
                        type="button"
                        disabled={assisting}
                        onClick={() => void handleRunWritingAssist('translate')}
                        className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer"
                      >
                        <Languages className="w-3 h-3 text-[var(--accent-teal)]" />
                        <span>Translate</span>
                      </button>
                    </div>
                  </div>

                  {assisting && (
                    <div className="text-xs text-[var(--accent-cyan)]">Generating writing suggestion...</div>
                  )}

                  {assistSuggestion && (
                    <div className="rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] p-3 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--accent-cyan)]">
                          Suggested Revision ({assistSuggestion.action})
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={applyAssistSuggestion}
                            className="btn-primary px-2.5 py-1 rounded-md text-[11px] cursor-pointer"
                          >
                            Apply Suggestion
                          </button>
                          <button
                            type="button"
                            onClick={() => setAssistSuggestion(null)}
                            className="btn-secondary px-2 py-1 rounded-md text-[11px] cursor-pointer"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                      {assistSuggestion.rationale && (
                        <div className="text-[11px] text-[var(--text-muted)]">{assistSuggestion.rationale}</div>
                      )}
                      {assistSuggestion.action === 'hashtags' && assistSuggestion.hashtags ? (
                        <div className="font-mono text-[var(--accent-teal)]">
                          {assistSuggestion.hashtags.join(' ')}
                        </div>
                      ) : (
                        <p className="whitespace-pre-wrap text-[var(--text-secondary)] leading-relaxed">
                          {assistSuggestion.bodyText}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Link URL, CTA, & Hashtag Chips */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1 inline-flex items-center gap-1">
                    <Link2 className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                    <span>Link URL (optional)</span>
                  </label>
                  <input
                    type="url"
                    disabled={isPublishedReadOnly}
                    value={linkUrl}
                    onChange={(e) => {
                      setLinkUrl(e.target.value);
                      markDirty();
                    }}
                    placeholder="https://example.com/article"
                    className="app-input w-full px-3 py-2 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">Call to Action (optional)</label>
                  <input
                    disabled={isPublishedReadOnly}
                    value={callToAction}
                    onChange={(e) => {
                      setCallToAction(e.target.value);
                      markDirty();
                    }}
                    placeholder="Learn more on our site"
                    className="app-input w-full px-3 py-2 rounded-lg text-xs"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs text-[var(--text-secondary)] inline-flex items-center gap-1">
                  <Hash className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
                  <span>Hashtags</span>
                </label>
                {!isPublishedReadOnly && (
                  <div className="flex gap-2">
                    <input
                      value={hashtagInput}
                      onChange={(e) => setHashtagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',') {
                          e.preventDefault();
                          addHashtag();
                        }
                      }}
                      placeholder="Type hashtag and press Enter (e.g. Marketing)"
                      className="app-input flex-1 px-3 py-1.5 rounded-lg text-xs"
                    />
                    <button
                      type="button"
                      onClick={addHashtag}
                      className="btn-secondary px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                )}
                {hashtags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {hashtags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-default)] text-xs text-[var(--accent-cyan)] font-mono"
                      >
                        <span>{tag.startsWith('#') ? tag : `#${tag}`}</span>
                        {!isPublishedReadOnly && (
                          <button
                            type="button"
                            onClick={() => removeHashtag(tag)}
                            aria-label={`Remove ${tag}`}
                            className="text-[var(--text-muted)] hover:text-[var(--status-error-text)] cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Media Manager (Images, Multi-photo, Video) */}
              <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
                <MediaManagerPanel
                  api={api}
                  pageId={primaryPageId}
                  attachments={attachments}
                  onChange={(next) => {
                    setAttachments(next);
                    markDirty();
                  }}
                  disabled={isPublishedReadOnly}
                />

                {contentOrigin === 'ai_generated' && editingId && !isPublishedReadOnly && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-[var(--text-muted)] truncate max-w-md">
                      {thumbnailConcept || 'AI brand template available'}
                    </span>
                    <button
                      type="button"
                      onClick={handleRegenerateThumbnail}
                      disabled={saving}
                      className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Regenerate Brand Template</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Saved AI Repurpose & Localize Quick Actions */}
              {editingId && contentOrigin !== 'custom' && !isPublishedReadOnly && (
                <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Repurpose format"
                      value={repurposeFormat}
                      onChange={(e) => setRepurposeFormat(e.target.value as RepurposeFormat)}
                      className="app-input px-2.5 py-1.5 rounded-lg text-xs"
                    >
                      <option value="educational">Educational Breakdown</option>
                      <option value="short_engagement">Short Engagement Post</option>
                      <option value="story">Story / Narrative</option>
                      <option value="promotional">Promotional Post</option>
                      <option value="faq">FAQ Format</option>
                      <option value="myth_vs_fact">Myth vs. Fact</option>
                      <option value="question">Community Question</option>
                      <option value="multi_post_series">Multi-Post Series Part 1</option>
                    </select>
                    <button
                      type="button"
                      onClick={handleRepurpose}
                      disabled={repurposing}
                      className="btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{repurposing ? 'Repurposing...' : 'Repurpose'}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={locLanguage}
                      onChange={(e) => setLocLanguage(e.target.value)}
                      className="app-input w-24 px-2 py-1.5 rounded-lg text-xs"
                    />
                    <input
                      value={locRegion}
                      onChange={(e) => setLocRegion(e.target.value)}
                      className="app-input w-20 px-2 py-1.5 rounded-lg text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleLocalize}
                      disabled={localizing}
                      className="btn-secondary px-2.5 py-1.5 rounded-lg text-xs cursor-pointer"
                    >
                      {localizing ? 'Localizing...' : 'Localize Variant'}
                    </button>
                  </div>
                </div>
              )}

              {(policyInfo || freshnessInfo) && (
                <div className="surface-inset rounded-xl p-3 text-xs text-[var(--text-muted)] space-y-1">
                  {policyInfo && (
                    <div>
                      Policy Recommendation:{' '}
                      <span className="font-medium text-[var(--text-primary)]">
                        {policyInfo.recommendedLifecycleStatus}
                      </span>
                      {policyInfo.reasons?.length > 0 && ` — ${policyInfo.reasons.join(' ')}`}
                    </div>
                  )}
                  {freshnessInfo && (
                    <div className="flex items-center justify-between gap-2">
                      <span>Freshness Check: {freshnessInfo.warning || 'Fresh angle'}</span>
                      <span className="font-mono tabular-nums text-[var(--text-primary)]">
                        {freshnessInfo.maxSimilarityScore}% overlap
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 5. Scheduling & Primary Publishing Actions */}
            {!isPublishedReadOnly && (
              <div className="surface-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="w-4 h-4 text-[var(--accent-cyan)]" />
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">Schedule &amp; Publishing Controls</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowSchedulePanel((v) => !v)}
                    className="text-xs font-medium text-[var(--accent-cyan)] hover:underline cursor-pointer"
                  >
                    {showSchedulePanel ? 'Hide Schedule Picker' : 'Pick Date & Time'}
                  </button>
                </div>

                {showSchedulePanel && (
                  <div className="surface-inset rounded-xl p-4 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs text-[var(--text-secondary)] mb-1">Date</label>
                        <input
                          type="date"
                          value={scheduleDate}
                          onChange={(e) => {
                            setScheduleDate(e.target.value);
                            markDirty();
                          }}
                          className="app-input w-full px-3 py-2 rounded-lg text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-[var(--text-secondary)] mb-1">Time</label>
                        <input
                          type="time"
                          value={scheduleTime}
                          onChange={(e) => {
                            setScheduleTime(e.target.value);
                            markDirty();
                          }}
                          className="app-input w-full px-3 py-2 rounded-lg text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-[var(--text-secondary)] mb-1">Timezone</label>
                        <select
                          aria-label="Schedule timezone"
                          value={scheduleTimezone}
                          onChange={(e) => {
                            setScheduleTimezone(e.target.value);
                            markDirty();
                          }}
                          className="app-input w-full px-3 py-2 rounded-lg text-xs"
                        >
                          {timezoneOptions.map((tz) => (
                            <option key={tz} value={tz}>
                              {tz}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="text-[var(--text-muted)]">Quick presets:</span>
                      <button
                        type="button"
                        onClick={() => applyQuickSchedulePreset('1h')}
                        className="btn-secondary px-2 py-1 rounded-md cursor-pointer"
                      >
                        In 1 hour
                      </button>
                      <button
                        type="button"
                        onClick={() => applyQuickSchedulePreset('tomorrow9')}
                        className="btn-secondary px-2 py-1 rounded-md cursor-pointer"
                      >
                        Tomorrow 09:00
                      </button>
                      <button
                        type="button"
                        onClick={() => applyQuickSchedulePreset('monday10')}
                        className="btn-secondary px-2 py-1 rounded-md cursor-pointer"
                      >
                        Next Monday 10:00
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={saving || publishing}
                      onClick={() => void handlePrimaryAction('draft')}
                      className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{saving ? 'Saving...' : 'Save Draft'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={saving || publishing}
                      onClick={() => void handlePrimaryAction('submit_approval')}
                      className="btn-accent-subtle inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Submit for Approval</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => guardUnsaved(resetStudio)}
                      className="btn-secondary px-3 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer text-[var(--text-muted)]"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={saving || publishing}
                      onClick={() => {
                        if (!showSchedulePanel || !scheduleDate) {
                          setShowSchedulePanel(true);
                          if (!scheduleDate) {
                            setError('Select a date and time above to schedule this post.');
                            return;
                          }
                        }
                        void handlePrimaryAction('schedule');
                      }}
                      className="btn-teal inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                    >
                      <CalendarClock className="w-3.5 h-3.5" />
                      <span>{editingId && lifecycleStatus === 'SCHEDULED' ? 'Update Schedule' : 'Schedule'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={saving || publishing}
                      onClick={() => void handlePrimaryAction('publish_now')}
                      className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {publishing
                          ? 'Publishing...'
                          : targetPageIds.length > 1
                            ? `Publish Now (${targetPageIds.length} Pages)`
                            : 'Publish Now'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN: LIVE FACEBOOK POST PREVIEW (5 cols) */}
          <div className="xl:col-span-5 xl:sticky xl:top-20 surface-card rounded-2xl p-5 space-y-4">
            <FacebookPostPreview
              selectedPages={selectedPageObjects}
              headline={headline}
              bodyText={bodyText}
              hashtags={hashtags}
              callToAction={callToAction}
              linkUrl={linkUrl}
              attachments={attachments}
              pageOverrides={pageOverrides}
              postFormat={postFormat}
              scheduledLabel={
                scheduleDate ? `${scheduleDate} ${scheduleTime || '09:00'} (${scheduleTimezone})` : null
              }
            />

            <div className="pt-3 border-t border-[var(--border-subtle)] grid grid-cols-2 gap-2.5 text-xs">
              <div className="surface-inset rounded-xl p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Target Pages</div>
                <div className="font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-0.5">
                  {targetPageIds.length} authorized
                </div>
              </div>
              <div className="surface-inset rounded-xl p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Attachments</div>
                <div className="font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-0.5">
                  {attachments.length > 0
                    ? `${attachments.length} ${attachments[0]?.mediaType === 'video' ? 'video' : 'image(s)'}`
                    : linkUrl
                      ? 'Link card'
                      : 'Text only'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
