import React, { useEffect, useState } from 'react';
import {
  Search,
  Plus,
  Trash2,
  ExternalLink,
  Sparkles,
  Image as ImageIcon,
  Upload,
  Check,
  RefreshCw,
  AlertTriangle,
  Copy,
  Languages,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { resolveMediaUrl } from '../apiBase.ts';
import { PageSummary } from './DashboardAndPages.tsx';
import { NavSection, RepurposeFormat } from '../../shared/types.ts';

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
            className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer"
          >
            <Search className="w-3.5 h-3.5" />
            <span>{running ? 'Researching...' : 'Run Research Now'}</span>
          </button>
          <button
            type="button"
            onClick={() => handleRunResearch(true)}
            disabled={running || !targetPageId}
            className="btn-secondary px-3.5 py-2 rounded-lg text-xs cursor-pointer"
          >
            Queue Background Job
          </button>
        </div>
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
              {sources.map((src) => (
                <tr key={src.id} className="hover:bg-[var(--bg-hover)]/45 transition-colors">
                  <td className="py-3 px-6">
                    <div className="font-medium text-[var(--text-primary)]">{src.name}</div>
                    {src.url && <div className="text-[11px] text-[var(--text-muted)] truncate max-w-xs">{src.url}</div>}
                  </td>
                  <td className="py-3 px-4 text-[var(--text-secondary)]">{src.page_name || 'All Pages'}</td>
                  <td className="py-3 px-4 font-mono text-[var(--accent-cyan)]">{src.source_type}</td>
                  <td className="py-3 px-4 text-[var(--text-secondary)]">{src.credibility_tier}</td>
                  <td className="py-3 px-4 font-mono text-[var(--text-muted)] tabular-nums">
                    {src.last_polled_at || 'Pending'}
                    {testResults[src.id] && (
                      <div className={`text-[10px] ${testResults[src.id].ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {testResults[src.id].ok
                          ? `OK · HTTP ${testResults[src.id].status}`
                          : `Fail · ${testResults[src.id].error || `HTTP ${testResults[src.id].status}`}`}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-6 text-right space-x-2">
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
                      className="text-[var(--text-muted)] hover:text-[var(--accent-cyan)] cursor-pointer disabled:opacity-50"
                      title="Test feed"
                    >
                      {testingId === src.id ? '…' : 'Test'}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${src.name}`}
                      onClick={async () => {
                        if (!window.confirm(`Delete research source "${src.name}"?`)) return;
                        await api.del(`/api/research/sources/${src.id}`);
                        await loadSources();
                      }}
                      className="text-[var(--text-muted)] hover:text-[var(--status-error-text)] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4 inline" />
                    </button>
                  </td>
                </tr>
              ))}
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
            className="w-full px-6 py-4 border-b border-[var(--border-default)] text-sm font-semibold text-[var(--text-primary)] text-left flex items-center justify-between"
          >
            <span>Latest Topic Opportunities ({topics.length} shown)</span>
            <span className="text-[var(--text-muted)]">{showTopics ? '▲' : '▼'}</span>
          </button>
          {showTopics && (
            <div className="divide-y divide-[var(--border-subtle)]">
              {topics.map((t) => (
                <div key={t.id} className="px-6 py-3 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[var(--text-primary)] truncate">{t.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {t.category} · {t.credibility_status}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-mono font-semibold text-[var(--accent-cyan)] tabular-nums">
                      {Math.round(Number(t.composite_trend_score ?? t.composite_relevance_score ?? 0))}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">trend score</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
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
                <div className="space-y-2 flex-1">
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

                <div className="lg:w-64 shrink-0 flex flex-col justify-between gap-4 border-t lg:border-t-0 lg:border-l border-[var(--border-subtle)] pt-4 lg:pt-0 lg:pl-6">
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="text-[var(--text-muted)]">Relevance</div>
                      <div className="text-lg font-semibold font-mono tabular-nums text-[var(--accent-cyan)]">
                        {topic.composite_relevance_score ?? 0}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--text-muted)]">Trend</div>
                      <div className="text-lg font-semibold font-mono tabular-nums text-[var(--accent-teal-hover)]">
                        {topic.composite_trend_score ?? 0}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--text-muted)]">Credibility</div>
                      <div className="font-mono tabular-nums text-[var(--text-primary)]">{topic.source_credibility ?? 0}</div>
                    </div>
                    <div>
                      <div className="text-[var(--text-muted)]">Originality</div>
                      <div className="font-mono tabular-nums text-[var(--text-primary)]">{topic.content_originality ?? 0}</div>
                    </div>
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

export const ContentStudioView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
  initialTopic?: Record<string, any> | null;
  onNavigate: (tab: NavSection) => void;
}> = ({ api, pages, selectedPageId, initialTopic, onNavigate }) => {
  const [pageId, setPageId] = useState(
    initialTopic?.page_id || (selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '')
  );
  const [customBrief, setCustomBrief] = useState('');
  const [wordMin, setWordMin] = useState(300);
  const [wordMax, setWordMax] = useState(400);
  const [language, setLanguage] = useState('English');
  const [tone, setTone] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '1:1' | '4:3' | '3:4'>('16:9');
  const [templateStyle, setTemplateStyle] = useState('tech_horizon');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [draft, setDraft] = useState<any>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [repurposeFormat, setRepurposeFormat] = useState<RepurposeFormat>('short_engagement');
  const [repurposing, setRepurposing] = useState(false);
  const [locLanguage, setLocLanguage] = useState('Spanish');
  const [locRegion, setLocRegion] = useState('LATAM');
  const [localizing, setLocalizing] = useState(false);

  useEffect(() => {
    if (initialTopic?.page_id) setPageId(initialTopic.page_id);
    else if (selectedPageId !== 'all') setPageId(selectedPageId);
    else if (!pageId && pages[0]?.id) setPageId(pages[0].id);
  }, [initialTopic, selectedPageId, pages]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pageId) return;
    setGenerating(true);
    setError(null);
    setSavedBanner(null);
    try {
      const res = await api.post<any>('/api/content/generate', {
        pageId,
        topicId: initialTopic?.id ?? null,
        customBrief: customBrief || undefined,
        wordCountMin: wordMin,
        wordCountMax: wordMax,
        language,
        tone: tone || undefined,
        aspectRatio,
        templateStyle,
      });
      setDraft({
        id: res.content.id,
        headline: res.content.headline,
        bodyText: res.content.bodyText,
        shortCaption: res.content.shortCaption,
        hashtags: res.content.hashtags || [],
        callToAction: res.content.callToAction,
        thumbnailConcept: res.content.thumbnailConcept,
        imagePrompt: res.content.imagePrompt,
        sourceReferences: res.content.sourceReferences || [],
        contentCategory: res.content.contentCategory,
        recommendedPublishTime: res.content.recommendedPublishTime,
        policy: res.policy,
        freshness: res.content.freshness || null,
      });
      setMediaUrl(res.media.mediaUrl);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setGenerating(false);
    }
  };

  const handleRepurpose = async () => {
    if (!draft?.id) return;
    setRepurposing(true);
    setError(null);
    try {
      const res = await api.post<any>(`/api/content/${draft.id}/repurpose`, { format: repurposeFormat });
      setDraft({
        ...draft,
        id: res.id,
        headline: res.headline,
        bodyText: res.bodyText,
        shortCaption: res.shortCaption,
        hashtags: res.hashtags || [],
        callToAction: res.callToAction,
        freshness: res.freshness,
      });
      setSavedBanner(`Repurposed into ${repurposeFormat.replace(/_/g, ' ')} format as a new draft.`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRepurposing(false);
    }
  };

  const handleLocalize = async () => {
    if (!draft?.id) return;
    setLocalizing(true);
    setError(null);
    try {
      const res = await api.post<any>(`/api/content/${draft.id}/localize`, {
        targetLanguage: locLanguage,
        targetRegion: locRegion,
        createCopy: true,
      });
      setDraft({
        ...draft,
        id: res.contentId,
        headline: res.localized.headline,
        bodyText: res.localized.bodyText,
        shortCaption: res.localized.shortCaption,
        callToAction: res.localized.callToAction,
        hashtags: res.localized.hashtags || [],
        freshness: res.freshness,
      });
      setSavedBanner(`Localized copy created in ${locLanguage} (${locRegion}) and queued for review.`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLocalizing(false);
    }
  };

  const wordCount = (draft?.bodyText || '').trim().split(/\s+/).filter(Boolean).length;

  const handleSaveChanges = async () => {
    if (!draft?.id) return;
    setSaving(true);
    try {
      await api.patch(`/api/content/${draft.id}`, {
        headline: draft.headline,
        bodyText: draft.bodyText,
        shortCaption: draft.shortCaption,
        hashtags: draft.hashtags,
        callToAction: draft.callToAction,
        contentCategory: draft.contentCategory,
      });
      setSavedBanner('Draft edits persisted to database.');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerateThumbnail = async () => {
    if (!draft?.id) return;
    const res = await api.post<any>(`/api/content/${draft.id}/thumbnail`, {
      provider: 'brand_template',
      aspectRatio,
      templateStyle,
      promptOverride: draft.imagePrompt,
    });
    setMediaUrl(res.media.mediaUrl);
  };

  const handleUploadAsset = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !draft?.id) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const up = await api.post<{ fileUrl: string }>('/api/media/upload', {
          title: file.name,
          mimeType: file.type,
          base64Data: reader.result,
          pageId,
        });
        await api.post(`/api/content/${draft.id}/thumbnail`, {
          provider: 'user_upload',
          aspectRatio,
          customMediaUrl: up.fileUrl,
        });
        setMediaUrl(up.fileUrl);
      } catch (err: any) {
        setError(err.message);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Content &amp; Thumbnail Studio</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Generate natural 300–400 word Facebook posts, citations, and brand-templated visual thumbnails.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('queue')}
          className="btn-secondary px-4 py-2 rounded-lg text-xs cursor-pointer"
        >
          Open Publishing Queue
        </button>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-xl banner-error text-sm">
          {error}
        </div>
      )}
      {savedBanner && (
        <div className="px-4 py-3 rounded-xl banner-success text-sm flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{savedBanner}</span>
        </div>
      )}

      <form onSubmit={handleGenerate} className="surface-card rounded-2xl p-6 space-y-4">
        {initialTopic && (
          <div className="text-xs text-[var(--accent-cyan)] pb-2 border-b border-[var(--border-subtle)]">
            Selected Research Topic: <span className="font-semibold text-[var(--text-primary)]">{initialTopic.title}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-6 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Target Page</label>
            <select
              value={pageId}
              onChange={(e) => setPageId(e.target.value)}
              className="app-input w-full px-3 py-2 rounded-lg text-sm"
            >
              {pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.page_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Min Words</label>
            <input
              type="number"
              value={wordMin}
              onChange={(e) => setWordMin(Number(e.target.value))}
              className="app-input w-full px-3 py-2 rounded-lg text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Max Words</label>
            <input
              type="number"
              value={wordMax}
              onChange={(e) => setWordMax(Number(e.target.value))}
              className="app-input w-full px-3 py-2 rounded-lg text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Aspect Ratio</label>
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as any)}
              className="app-input w-full px-3 py-2 rounded-lg text-sm"
            >
              <option value="16:9">16:9 Landscape</option>
              <option value="1:1">1:1 Square</option>
              <option value="4:3">4:3 Standard</option>
              <option value="3:4">3:4 Portrait</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Template Backdrop</label>
            <select
              value={templateStyle}
              onChange={(e) => setTemplateStyle(e.target.value)}
              className="app-input w-full px-3 py-2 rounded-lg text-sm"
            >
              <option value="tech_horizon">Tech Horizon</option>
              <option value="editorial_brief">Editorial Brief</option>
              <option value="commerce_studio">Commerce Studio</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Language</label>
            <input
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="app-input w-full px-3 py-2 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Tone Override (optional)</label>
            <input
              value={tone}
              onChange={(e) => setTone(e.target.value)}
              placeholder="Practical, authoritative, clear"
              className="app-input w-full px-3 py-2 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Topic / Angle Brief</label>
            <input
              value={customBrief}
              onChange={(e) => setCustomBrief(e.target.value)}
              placeholder="Leave blank to use selected topic or Page niche"
              className="app-input w-full px-3 py-2 rounded-lg text-sm"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={generating || !pageId}
            className="btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-xs cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>{generating ? 'Generating 300–400 Word Package...' : 'Generate Post & Thumbnail'}</span>
          </button>
        </div>
      </form>

      {draft && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 surface-card rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Editorial Post Editor</h2>
              <span
                className={`text-xs font-mono tabular-nums ${
                  wordCount >= wordMin && wordCount <= wordMax
                    ? 'text-[var(--status-success-text)]'
                    : 'text-[var(--status-warning-text)]'
                }`}
              >
                {wordCount} words (target {wordMin}–{wordMax})
              </span>
            </div>

            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Headline</label>
              <input
                value={draft.headline}
                onChange={(e) => setDraft({ ...draft, headline: e.target.value })}
                className="app-input w-full px-3.5 py-2 rounded-lg text-sm font-medium"
              />
            </div>

            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Facebook Post Copy</label>
              <textarea
                rows={12}
                value={draft.bodyText}
                onChange={(e) => setDraft({ ...draft, bodyText: e.target.value })}
                className="app-input w-full px-3.5 py-2.5 rounded-lg text-sm leading-relaxed"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">Short Alternative Caption</label>
                <input
                  value={draft.shortCaption}
                  onChange={(e) => setDraft({ ...draft, shortCaption: e.target.value })}
                  className="app-input w-full px-3 py-2 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">Call to Action</label>
                <input
                  value={draft.callToAction}
                  onChange={(e) => setDraft({ ...draft, callToAction: e.target.value })}
                  className="app-input w-full px-3 py-2 rounded-lg text-xs"
                />
              </div>
            </div>

            <div className="text-xs text-[var(--text-muted)] pt-2 border-t border-[var(--border-subtle)] space-y-1">
              <div>
                Policy Decision:{' '}
                <span className={draft.policy?.requiresApproval ? 'text-[var(--status-warning-text)]' : 'text-[var(--status-success-text)]'}>
                  {draft.policy?.recommendedLifecycleStatus}
                </span>
                {draft.policy?.reasons?.length > 0 && ` — ${draft.policy.reasons.join(' ')}`}
              </div>
              <div>Recommended Publish Time: {draft.recommendedPublishTime}</div>
              {draft.freshness && (
                <div className="flex items-center gap-1.5">
                  {draft.freshness.isDuplicateRisk && <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-warning-text)] shrink-0" />}
                  <span className={draft.freshness.isDuplicateRisk ? 'text-[var(--status-warning-text)]' : 'text-[var(--status-success-text)]'}>
                    Freshness Check: Max similarity {draft.freshness.maxSimilarityScore}%
                    {draft.freshness.warning ? ` — ${draft.freshness.warning}` : ' (Fresh angle)'}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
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
                  className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{repurposing ? 'Repurposing...' : 'Repurpose'}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleSaveChanges}
                disabled={saving}
                className="btn-primary px-4 py-2 rounded-lg text-xs cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Edits'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs">
              <Languages className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
              <input
                value={locLanguage}
                onChange={(e) => setLocLanguage(e.target.value)}
                placeholder="Language"
                className="app-input w-28 px-2.5 py-1.5 rounded-lg"
              />
              <input
                value={locRegion}
                onChange={(e) => setLocRegion(e.target.value)}
                placeholder="Region"
                className="app-input w-28 px-2.5 py-1.5 rounded-lg"
              />
              <button
                type="button"
                onClick={handleLocalize}
                disabled={localizing}
                className="btn-secondary px-3 py-1.5 rounded-lg cursor-pointer"
              >
                {localizing ? 'Localizing...' : 'Create Localized Variant'}
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 surface-card rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Thumbnail Pipeline</h2>
              <span className="text-xs font-mono text-[var(--accent-cyan)]">{aspectRatio}</span>
            </div>

            <div className="surface-inset rounded-xl overflow-hidden flex items-center justify-center min-h-[220px]">
              {mediaUrl ? (
                <img
                  src={resolveMediaUrl(mediaUrl)}
                  alt={draft.headline}
                  referrerPolicy="no-referrer"
                  className="w-full h-auto object-cover"
                />
              ) : (
                <div className="text-xs text-[var(--text-muted)] flex flex-col items-center gap-2 p-8">
                  <ImageIcon className="w-6 h-6" />
                  <span>No thumbnail generated</span>
                </div>
              )}
            </div>

            <div className="text-xs text-[var(--text-secondary)] space-y-1">
              <div className="text-[var(--text-primary)] font-medium">Thumbnail Concept</div>
              <p>{draft.thumbnailConcept}</p>
            </div>

            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Image Prompt</label>
              <textarea
                rows={2}
                value={draft.imagePrompt}
                onChange={(e) => setDraft({ ...draft, imagePrompt: e.target.value })}
                className="app-input w-full px-3 py-2 rounded-lg text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleRegenerateThumbnail}
                className="btn-accent-subtle inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Regenerate Template</span>
              </button>

              <label className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Brand Image</span>
                <input type="file" accept="image/*" onChange={handleUploadAsset} className="hidden" />
              </label>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
