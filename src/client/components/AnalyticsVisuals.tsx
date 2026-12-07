import React, { useMemo, useState } from 'react';
import {
  ExternalLink,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { PageSummary } from '../views/DashboardAndPages.tsx';

function formatCompact(val: number): string {
  if (!Number.isFinite(val)) return '0';
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (Math.abs(val) >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
  return Math.round(val).toLocaleString();
}

function formatAxisDate(raw: string): string {
  if (!raw) return '';
  const parts = raw.slice(0, 10).split('-');
  if (parts.length === 3) return `${parts[1]}/${parts[2]}`;
  return raw.slice(5);
}

const PageBadgeAvatar: React.FC<{ name: string; pictureUrl?: string | null; size?: 'sm' | 'md' }> = ({
  name,
  pictureUrl,
  size = 'sm',
}) => {
  const [failed, setFailed] = useState(false);
  const dim = size === 'md' ? 'w-9 h-9 text-xs' : 'w-7 h-7 text-[10px]';
  const initials = (name || 'FB')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  if (pictureUrl && !failed) {
    return (
      <img
        src={pictureUrl}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${dim} rounded-lg object-cover border border-[var(--border-default)] shrink-0`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${dim} rounded-lg bg-[var(--bg-selected)] border border-[var(--border-selected)] text-[var(--accent-cyan)] font-semibold flex items-center justify-center shrink-0`}
    >
      {initials || 'FB'}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 1. Engagement Mix & Reach-to-Click Conversion Funnel                       */
/* -------------------------------------------------------------------------- */

export const EngagementMixBreakdown: React.FC<{
  totals: Record<string, number>;
  engagementRate: number;
  ctrPct: number;
}> = ({ totals, engagementRate, ctrPct }) => {
  const reactions = Number(totals?.reactions || 0);
  const comments = Number(totals?.comments || 0);
  const shares = Number(totals?.shares || 0);
  const linkClicks = Number(totals?.linkClicks || 0);
  const reach = Number(totals?.reach || 0);
  const impressions = Number(totals?.impressions || 0);
  const engagement = Number(totals?.engagement || 0);

  const mixItems = [
    { key: 'reactions', label: 'Reactions', value: reactions, color: 'var(--accent-cyan)' },
    { key: 'comments', label: 'Comments', value: comments, color: 'var(--accent-teal)' },
    { key: 'shares', label: 'Shares', value: shares, color: '#6366F1' },
    { key: 'clicks', label: 'Link Clicks', value: linkClicks, color: '#F59E0B' },
  ];

  const mixTotal = Math.max(
    mixItems.reduce((s, m) => s + m.value, 0),
    1
  );

  const reachPerImp = impressions > 0 ? Math.min(100, (reach / impressions) * 100) : 0;
  const engPerReach = reach > 0 ? Math.min(100, (engagement / reach) * 100) : 0;
  const clicksPerEng = engagement > 0 ? Math.min(100, (linkClicks / engagement) * 100) : 0;

  const funnelSteps = [
    {
      label: 'Impressions',
      value: impressions,
      pctOfTop: 100,
      conversionNote: impressions > 0 ? 'Total delivery' : 'No impressions tracked',
      color: '#6366F1',
    },
    {
      label: 'Unique Reach',
      value: reach,
      pctOfTop: impressions > 0 ? Math.max(4, reachPerImp) : reach > 0 ? 100 : 0,
      conversionNote: impressions > 0 ? `${reachPerImp.toFixed(1)}% of impressions` : 'Reach tracked',
      color: 'var(--accent-cyan)',
    },
    {
      label: 'Total Engagement',
      value: engagement,
      pctOfTop: impressions > 0 ? Math.max(3, (engagement / Math.max(impressions, 1)) * 100) : reach > 0 ? Math.max(4, engPerReach) : 0,
      conversionNote: `${engagementRate.toFixed(2)}% eng. rate`,
      color: 'var(--accent-teal)',
    },
    {
      label: 'Link Clicks',
      value: linkClicks,
      pctOfTop: impressions > 0 ? Math.max(2, (linkClicks / Math.max(impressions, 1)) * 100) : 0,
      conversionNote: `${ctrPct.toFixed(2)}% CTR · ${clicksPerEng.toFixed(1)}% of eng.`,
      color: '#F59E0B',
    },
  ];

  return (
    <div className="surface-card rounded-2xl p-6 space-y-5 h-full flex flex-col justify-between">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Interaction Mix &amp; Conversion Funnel</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Composition of interactions and delivery-to-click efficiency
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
            {mixItems.reduce((s, m) => s + m.value, 0).toLocaleString()} interactions
          </span>
        </div>

        {/* Stacked mix bar */}
        <div className="space-y-2">
          <div className="h-3 w-full rounded-md bg-[var(--bg-inset)] border border-[var(--border-subtle)] overflow-hidden flex">
            {mixItems.map((item) => {
              if (item.value <= 0) return null;
              const pct = (item.value / mixTotal) * 100;
              return (
                <div
                  key={item.key}
                  style={{ width: `${Math.max(pct, 2)}%`, backgroundColor: item.color }}
                  title={`${item.label}: ${item.value.toLocaleString()} (${pct.toFixed(1)}%)`}
                  className="h-full transition-all duration-300"
                />
              );
            })}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {mixItems.map((item) => {
              const share = mixItems.reduce((s, m) => s + m.value, 0) > 0 ? (item.value / mixTotal) * 100 : 0;
              return (
                <div key={item.key} className="surface-inset rounded-xl p-2.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] text-[var(--text-muted)] truncate">{item.label}</span>
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-sm shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                  </div>
                  <div className="mt-1 flex items-baseline justify-between gap-1">
                    <span className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                      {formatCompact(item.value)}
                    </span>
                    <span className="text-[10px] font-mono tabular-nums text-[var(--text-muted)]">
                      {share.toFixed(1)}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Funnel bars */}
      <div className="space-y-2.5 pt-3 border-t border-[var(--border-subtle)]">
        <div className="text-xs font-medium text-[var(--text-secondary)]">Delivery-to-Click Funnel</div>
        <div className="space-y-2">
          {funnelSteps.map((step) => (
            <div key={step.label} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[var(--text-primary)] font-medium">{step.label}</span>
                <div className="flex items-center gap-2 text-[11px] tabular-nums">
                  <span className="text-[var(--text-muted)]">{step.conversionNote}</span>
                  <span className="font-mono font-semibold text-[var(--text-primary)]">
                    {step.value.toLocaleString()}
                  </span>
                </div>
              </div>
              <div className="h-2 w-full rounded-sm bg-[var(--bg-inset)] overflow-hidden">
                <div
                  className="h-full rounded-sm transition-all duration-300"
                  style={{ width: `${Math.min(100, step.pctOfTop)}%`, backgroundColor: step.color }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. Daily Interaction Breakdown & Follower Delta Chart                      */
/* -------------------------------------------------------------------------- */

type DailyMode = 'interactions' | 'followers';

export const DailyInteractionAndFollowerChart: React.FC<{
  dailySeries: Array<Record<string, any>>;
}> = ({ dailySeries }) => {
  const [mode, setMode] = useState<DailyMode>('interactions');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const normalized = useMemo(
    () =>
      (dailySeries || []).map((d) => ({
        date: String(d.metric_date || ''),
        reactions: Number(d.reactions || 0),
        comments: Number(d.comments_count || 0),
        shares: Number(d.shares || 0),
        clicks: Number(d.link_clicks || 0),
        followerGrowth: Number(d.follower_growth || 0),
      })),
    [dailySeries]
  );

  const activePoint =
    hoverIdx !== null && normalized[hoverIdx] ? normalized[hoverIdx] : normalized[normalized.length - 1];

  const maxStacked = useMemo(
    () =>
      Math.max(
        ...normalized.map((d) => d.reactions + d.comments + d.shares + d.clicks),
        10
      ),
    [normalized]
  );

  const maxAbsFollower = useMemo(
    () => Math.max(...normalized.map((d) => Math.abs(d.followerGrowth)), 5),
    [normalized]
  );

  const width = 620;
  const height = 210;
  const padL = 42;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const slotW = plotW / Math.max(normalized.length, 1);
  const barW = Math.min(22, Math.max(6, slotW * 0.62));

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4 h-full flex flex-col justify-between">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            {mode === 'interactions' ? 'Daily Interaction Composition' : 'Daily Net Follower Velocity'}
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            {mode === 'interactions'
              ? 'Stacked reactions, comments, shares, and link clicks per tracked day'
              : 'Net daily follower additions and churn across synced insights'}
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => setMode('interactions')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
              mode === 'interactions'
                ? 'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-default)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Interactions
          </button>
          <button
            type="button"
            onClick={() => setMode('followers')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
              mode === 'followers'
                ? 'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-default)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Follower Delta
          </button>
        </div>
      </div>

      {normalized.length === 0 ? (
        <div className="h-[210px] flex items-center justify-center text-xs text-[var(--text-muted)] surface-inset rounded-xl px-4 text-center">
          No daily interaction telemetry recorded yet. Sync Page Insights to inspect daily breakdowns.
        </div>
      ) : (
        <div className="space-y-3">
          {/* Interactive readout strip */}
          {activePoint && (
            <div className="surface-inset rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
              <span className="font-mono text-[var(--text-secondary)]">
                {activePoint.date || 'Latest day'}
              </span>
              {mode === 'interactions' ? (
                <div className="flex flex-wrap items-center gap-3 text-[var(--text-secondary)]">
                  <span>
                    Reactions <strong className="font-mono text-[var(--accent-cyan)]">{activePoint.reactions.toLocaleString()}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Comments <strong className="font-mono text-[var(--accent-teal)]">{activePoint.comments.toLocaleString()}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Shares <strong className="font-mono text-[#818CF8]">{activePoint.shares.toLocaleString()}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Clicks <strong className="font-mono text-[#F59E0B]">{activePoint.clicks.toLocaleString()}</strong>
                  </span>
                </div>
              ) : (
                <span
                  className={`font-mono font-semibold ${
                    activePoint.followerGrowth >= 0 ? 'text-[var(--status-success-text)]' : 'text-[var(--status-error-text)]'
                  }`}
                >
                  {activePoint.followerGrowth >= 0 ? '+' : ''}
                  {activePoint.followerGrowth.toLocaleString()} net followers
                </span>
              )}
            </div>
          )}

          <div className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="w-full min-w-[440px] h-[210px]"
              role="img"
              aria-label={mode === 'interactions' ? 'Daily interactions stacked chart' : 'Daily follower velocity chart'}
              onMouseLeave={() => setHoverIdx(null)}
            >
              {mode === 'interactions' ? (
                <>
                  {[0, 0.5, 1].map((t) => {
                    const y = padT + plotH * (1 - t);
                    const val = Math.round(maxStacked * t);
                    return (
                      <g key={t}>
                        <line
                          x1={padL}
                          x2={width - padR}
                          y1={y}
                          y2={y}
                          stroke="var(--border-subtle)"
                          strokeDasharray={t === 0 ? undefined : '3 3'}
                        />
                        <text
                          x={padL - 6}
                          y={y + 3}
                          textAnchor="end"
                          fill="var(--text-muted)"
                          fontSize="10"
                          className="font-mono tabular-nums"
                        >
                          {formatCompact(val)}
                        </text>
                      </g>
                    );
                  })}

                  {normalized.map((d, i) => {
                    const cx = padL + slotW * i + slotW / 2;
                    const x = cx - barW / 2;
                    const parts = [
                      { val: d.reactions, color: 'var(--accent-cyan)' },
                      { val: d.comments, color: 'var(--accent-teal)' },
                      { val: d.shares, color: '#6366F1' },
                      { val: d.clicks, color: '#F59E0B' },
                    ];
                    let currentBottom = padT + plotH;
                    const isHovered = hoverIdx === i;

                    return (
                      <g
                        key={d.date + i}
                        onMouseEnter={() => setHoverIdx(i)}
                        className="cursor-pointer"
                      >
                        {isHovered && (
                          <rect
                            x={padL + slotW * i}
                            y={padT}
                            width={slotW}
                            height={plotH}
                            fill="var(--bg-hover)"
                            opacity={0.45}
                            rx={3}
                          />
                        )}
                        {parts.map((p, idx) => {
                          if (p.val <= 0) return null;
                          const segH = Math.max(2, (p.val / maxStacked) * plotH);
                          const segY = currentBottom - segH;
                          currentBottom = segY;
                          return (
                            <rect
                              key={idx}
                              x={x}
                              y={segY}
                              width={barW}
                              height={segH}
                              fill={p.color}
                              opacity={hoverIdx === null || isHovered ? 0.92 : 0.45}
                              rx={1.5}
                            />
                          );
                        })}
                        {(i === 0 || i === normalized.length - 1 || i % Math.max(1, Math.floor(normalized.length / 5)) === 0) && (
                          <text
                            x={cx}
                            y={height - 8}
                            textAnchor="middle"
                            fill="var(--text-muted)"
                            fontSize="10"
                            className="font-mono"
                          >
                            {formatAxisDate(d.date)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </>
              ) : (
                <>
                  {/* Zero baseline */}
                  {(() => {
                    const zeroY = padT + plotH / 2;
                    return (
                      <>
                        <line x1={padL} x2={width - padR} y1={padT} y2={padT} stroke="var(--border-subtle)" strokeDasharray="3 3" />
                        <line x1={padL} x2={width - padR} y1={zeroY} y2={zeroY} stroke="var(--border-default)" />
                        <line x1={padL} x2={width - padR} y1={padT + plotH} y2={padT + plotH} stroke="var(--border-subtle)" strokeDasharray="3 3" />
                        <text x={padL - 6} y={padT + 4} textAnchor="end" fill="var(--text-muted)" fontSize="10" className="font-mono">
                          +{formatCompact(maxAbsFollower)}
                        </text>
                        <text x={padL - 6} y={zeroY + 3} textAnchor="end" fill="var(--text-muted)" fontSize="10" className="font-mono">
                          0
                        </text>
                        <text x={padL - 6} y={padT + plotH + 3} textAnchor="end" fill="var(--text-muted)" fontSize="10" className="font-mono">
                          -{formatCompact(maxAbsFollower)}
                        </text>
                        {normalized.map((d, i) => {
                          const cx = padL + slotW * i + slotW / 2;
                          const x = cx - barW / 2;
                          const magH = Math.max(d.followerGrowth === 0 ? 2 : 3, (Math.abs(d.followerGrowth) / maxAbsFollower) * (plotH / 2 - 4));
                          const isPos = d.followerGrowth >= 0;
                          const y = isPos ? zeroY - magH : zeroY;
                          const isHovered = hoverIdx === i;

                          return (
                            <g key={d.date + i} onMouseEnter={() => setHoverIdx(i)} className="cursor-pointer">
                              {isHovered && (
                                <rect x={padL + slotW * i} y={padT} width={slotW} height={plotH} fill="var(--bg-hover)" opacity={0.45} rx={3} />
                              )}
                              <rect
                                x={x}
                                y={y}
                                width={barW}
                                height={magH}
                                rx={2}
                                fill={d.followerGrowth === 0 ? 'var(--border-default)' : isPos ? 'var(--accent-teal)' : '#F43F5E'}
                                opacity={hoverIdx === null || isHovered ? 0.92 : 0.45}
                              />
                              {(i === 0 || i === normalized.length - 1 || i % Math.max(1, Math.floor(normalized.length / 5)) === 0) && (
                                <text
                                  x={cx}
                                  y={height - 8}
                                  textAnchor="middle"
                                  fill="var(--text-muted)"
                                  fontSize="10"
                                  className="font-mono"
                                >
                                  {formatAxisDate(d.date)}
                                </text>
                              )}
                            </g>
                          );
                        })}
                      </>
                    );
                  })()}
                </>
              )}
            </svg>
          </div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. Content Category Volume & Portfolio Analytics Comparison Matrix         */
/* -------------------------------------------------------------------------- */

export const CategoryAndPortfolioVisuals: React.FC<{
  categoryPerformance: Array<Record<string, any>>;
  portfolioPages: Array<Record<string, any>>;
  pages: PageSummary[];
  selectedPageId: string;
}> = ({ categoryPerformance, portfolioPages, pages, selectedPageId }) => {
  type PortfolioMetric = 'engagementRate' | 'total_reach' | 'total_engagement' | 'total_clicks' | 'net_follower_growth';
  const [metric, setMetric] = useState<PortfolioMetric>('engagementRate');

  const pagePictures = useMemo(() => {
    const map = new Map<string, string | null | undefined>();
    for (const p of pages) map.set(p.id, p.picture_url);
    return map;
  }, [pages]);

  const sortedCategories = useMemo(
    () =>
      [...(categoryPerformance || [])].sort(
        (a, b) => Number(b.postCount || 0) - Number(a.postCount || 0)
      ),
    [categoryPerformance]
  );

  const maxCatPosts = Math.max(...sortedCategories.map((c) => Number(c.postCount || 0)), 1);

  const sortedPortfolio = useMemo(() => {
    const rows = [...(portfolioPages || [])];
    rows.sort((a, b) => Number(b[metric] || 0) - Number(a[metric] || 0));
    return rows;
  }, [portfolioPages, metric]);

  const maxMetricVal = Math.max(
    ...sortedPortfolio.map((p) => Math.abs(Number(p[metric] || 0))),
    1
  );

  const metricTabs: Array<{ id: PortfolioMetric; label: string }> = [
    { id: 'engagementRate', label: 'Eng. Rate %' },
    { id: 'total_reach', label: 'Reach' },
    { id: 'total_engagement', label: 'Engagement' },
    { id: 'total_clicks', label: 'Clicks' },
    { id: 'net_follower_growth', label: 'Follower Net' },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
      {/* Category Output & Depth (4 cols) */}
      <div className="lg:col-span-5 surface-card rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Content Category Breakdown</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Post volume and average word depth by category
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
            {sortedCategories.length} categories
          </span>
        </div>

        {sortedCategories.length === 0 ? (
          <div className="surface-inset rounded-xl py-8 px-4 text-center text-xs text-[var(--text-muted)]">
            No generated or published category records tracked in this scope yet.
          </div>
        ) : (
          <div className="space-y-3">
            {sortedCategories.map((cat) => {
              const count = Number(cat.postCount || 0);
              const words = Math.round(Number(cat.avgWordCount || 0));
              const pct = Math.max(6, (count / maxCatPosts) * 100);
              return (
                <div key={String(cat.category)} className="surface-inset rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--text-primary)] capitalize truncate">
                      {String(cat.category || 'Uncategorized').replace(/_/g, ' ')}
                    </span>
                    <div className="flex items-center gap-2 font-mono tabular-nums shrink-0 text-[11px]">
                      <span className="text-[var(--text-muted)]">{words} avg words</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[var(--accent-cyan)]">{count} posts</span>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                    <div
                      className="h-full rounded-sm bg-[var(--accent-cyan)] transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Cross-Page Performance Comparison Matrix (7 cols) */}
      <div className="lg:col-span-7 surface-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Cross-Page Performance Matrix</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Compare reach, engagement rate, clicks, and follower delta across connected Pages
            </p>
          </div>
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)]">
            {metricTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setMetric(t.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  metric === t.id
                    ? 'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-default)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {sortedPortfolio.length === 0 ? (
          <div className="surface-inset rounded-xl py-8 px-4 text-center text-xs text-[var(--text-muted)]">
            No Pages available for comparison. Connect or seed a Facebook Page to view benchmarks.
          </div>
        ) : (
          <div className="space-y-2.5">
            {sortedPortfolio.map((row) => {
              const val = Number(row[metric] || 0);
              const pct = Math.max(val !== 0 ? 4 : 0, (Math.abs(val) / maxMetricVal) * 100);
              const isSelected = selectedPageId !== 'all' && row.id === selectedPageId;
              const formatted =
                metric === 'engagementRate'
                  ? `${val.toFixed(2)}%`
                  : metric === 'net_follower_growth' && val > 0
                    ? `+${val.toLocaleString()}`
                    : val.toLocaleString();

              return (
                <div
                  key={row.id}
                  className={`rounded-xl p-3 border transition-colors space-y-2 ${
                    isSelected
                      ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]'
                      : 'surface-inset'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <PageBadgeAvatar name={row.page_name} pictureUrl={pagePictures.get(row.id)} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--text-primary)] truncate">{row.page_name}</div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {row.category || 'Page'} · {Number(row.followers_count || 0).toLocaleString()} followers ·{' '}
                          {Number(row.published_posts || 0)} posts
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-mono tabular-nums shrink-0">
                      <span className="text-[var(--text-muted)] text-[11px]">
                        Health {Number(row.health_score || 0)}%
                      </span>
                      <span className="font-semibold text-[var(--accent-cyan)]">{formatted}</span>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                    <div
                      className="h-full rounded-sm transition-all duration-300"
                      style={{
                        width: `${pct}%`,
                        backgroundColor:
                          val < 0 ? '#F43F5E' : isSelected ? 'var(--accent-cyan)' : 'var(--accent-teal)',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. Root Cause Diagnostics Visual Panel                                     */
/* -------------------------------------------------------------------------- */

export const RootCauseDiagnosticsPanel: React.FC<{
  pages: PageSummary[];
  diagPageId: string;
  setDiagPageId: (id: string) => void;
  diagnosis: any;
  diagnosing: boolean;
  diagError: string | null;
  onRunDiagnosis: () => void;
}> = ({ pages, diagPageId, setDiagPageId, diagnosis, diagnosing, diagError, onRunDiagnosis }) => {
  const selectedPage = pages.find((p) => p.id === diagPageId);
  const explanations: Array<Record<string, any>> = diagnosis?.possibleExplanations ?? [];
  const facts: string[] = diagnosis?.observedFacts ?? [];

  const confidenceCounts = useMemo(() => {
    const counts = { high: 0, medium: 0, low: 0 };
    for (const ex of explanations) {
      const c = String(ex.confidence || '').toLowerCase();
      if (c === 'high') counts.high += 1;
      else if (c === 'medium') counts.medium += 1;
      else counts.low += 1;
    }
    return counts;
  }, [explanations]);

  return (
    <div className="surface-card rounded-2xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {selectedPage ? (
            <PageBadgeAvatar name={selectedPage.page_name} pictureUrl={selectedPage.picture_url} size="md" />
          ) : (
            <div className="size-9 rounded-lg bg-[var(--accent-cyan)]/10 border border-[var(--accent-cyan)]/20 flex items-center justify-center shrink-0">
              <Sparkles className="size-4 text-[var(--accent-cyan)]" />
            </div>
          )}
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Root Cause Diagnostics</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Separates verified 14-day telemetry facts from confidence-scored explanations
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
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
            onClick={onRunDiagnosis}
            disabled={diagnosing || !diagPageId}
            className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer whitespace-nowrap shrink-0"
          >
            {diagnosing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            <span>{diagnosing ? 'Diagnosing...' : 'Run Root Cause Diagnostics'}</span>
          </button>
        </div>
      </div>

      {diagError && <div className="px-4 py-3 rounded-xl banner-error text-xs">{diagError}</div>}

      {!diagnosis ? (
        <div className="surface-inset rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              Ready to diagnose {selectedPage?.page_name || 'selected Page'}
            </div>
            <p className="text-xs text-[var(--text-muted)] max-w-2xl">
              Audits 14-day reach and engagement swings, recent post similarity scores, and comment sentiment mix to log
              accountable recommendations below.
            </p>
          </div>
          <div className="flex items-center gap-4 text-[11px] font-mono text-[var(--text-muted)] shrink-0">
            <span>14d Telemetry</span>
            <span aria-hidden="true">·</span>
            <span>Similarity Index</span>
            <span aria-hidden="true">·</span>
            <span>Sentiment Mix</span>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="surface-inset rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 max-w-3xl">
              <div className="text-[11px] font-mono text-[var(--accent-cyan)]">
                Diagnostic Headline · {selectedPage?.page_name || 'Selected Page'}
              </div>
              <div className="text-sm font-semibold text-[var(--text-primary)]">{diagnosis.headlineDiagnosis}</div>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-[var(--text-muted)] shrink-0">
              <span>{facts.length} facts</span>
              <span aria-hidden="true">·</span>
              <span className="text-[var(--status-success-text)]">{confidenceCounts.high} high</span>
              <span aria-hidden="true">·</span>
              <span className="text-[var(--status-warning-text)]">{confidenceCounts.medium} med</span>
              <span aria-hidden="true">·</span>
              <span>{confidenceCounts.low} low</span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs items-stretch">
            <div className="surface-inset p-4 rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--status-success-text)]">Observed Telemetry Facts</span>
                <span className="text-[11px] font-mono text-[var(--text-muted)]">{facts.length} verified</span>
              </div>
              <div className="space-y-2">
                {facts.map((f, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-2.5 pb-2 border-b border-[var(--border-subtle)] last:border-0 last:pb-0"
                  >
                    <span className="font-mono text-[11px] text-[var(--accent-teal)] shrink-0 mt-0.5">
                      {String(idx + 1).padStart(2, '0')}.
                    </span>
                    <span className="text-[var(--text-secondary)] leading-relaxed">{f}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="surface-inset p-4 rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--status-warning-text)]">Possible Explanations &amp; Confidence</span>
                <span className="text-[11px] font-mono text-[var(--text-muted)]">{explanations.length} hypotheses</span>
              </div>
              <div className="space-y-3">
                {explanations.map((ex, idx) => {
                  const conf = String(ex.confidence || 'low').toLowerCase();
                  const bars = conf === 'high' ? 3 : conf === 'medium' ? 2 : 1;
                  const barColor =
                    conf === 'high'
                      ? 'var(--accent-teal)'
                      : conf === 'medium'
                        ? '#F59E0B'
                        : 'var(--text-muted)';
                  const textColor =
                    conf === 'high'
                      ? 'text-[var(--status-success-text)]'
                      : conf === 'medium'
                        ? 'text-[var(--status-warning-text)]'
                        : 'text-[var(--text-muted)]';

                  return (
                    <div
                      key={idx}
                      className="pb-3 border-b border-[var(--border-subtle)] last:border-0 last:pb-0 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="text-[var(--text-primary)] font-medium leading-snug">{ex.hypothesis}</div>
                        <div className="flex items-center gap-1.5 shrink-0" title={`Confidence: ${conf}`}>
                          <div className="flex items-center gap-0.5">
                            {[1, 2, 3].map((level) => (
                              <span
                                key={level}
                                className="w-2.5 h-1.5 rounded-xs"
                                style={{
                                  backgroundColor: level <= bars ? barColor : 'var(--bg-card)',
                                }}
                              />
                            ))}
                          </div>
                          <span className={`font-mono text-[10px] capitalize ${textColor}`}>{conf}</span>
                        </div>
                      </div>
                      <div className="text-[var(--text-muted)] leading-relaxed">Evidence: {ex.evidence}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 5. Recommendation Outcome Accountability Tracker                           */
/* -------------------------------------------------------------------------- */

type RecFilter = 'ALL' | 'PENDING' | 'ACCEPTED' | 'EXECUTED' | 'REJECTED';

export const RecommendationOutcomeTracker: React.FC<{
  recommendations: Array<Record<string, any>>;
  onUpdate: (recId: string, patch: Record<string, string>) => Promise<void>;
}> = ({ recommendations, onUpdate }) => {
  const [filter, setFilter] = useState<RecFilter>('ALL');

  const counts = useMemo(() => {
    let pending = 0;
    let accepted = 0;
    let executed = 0;
    let rejected = 0;
    for (const r of recommendations) {
      if (r.execution_status === 'EXECUTED') executed += 1;
      if (r.user_decision === 'PENDING') pending += 1;
      else if (r.user_decision === 'ACCEPTED') accepted += 1;
      else if (r.user_decision === 'REJECTED') rejected += 1;
    }
    return { total: recommendations.length, pending, accepted, executed, rejected };
  }, [recommendations]);

  const filtered = useMemo(() => {
    if (filter === 'ALL') return recommendations;
    if (filter === 'EXECUTED') return recommendations.filter((r) => r.execution_status === 'EXECUTED');
    return recommendations.filter((r) => r.user_decision === filter);
  }, [recommendations, filter]);

  const tabs: Array<{ id: RecFilter; label: string; count: number }> = [
    { id: 'ALL', label: 'All', count: counts.total },
    { id: 'PENDING', label: 'Pending', count: counts.pending },
    { id: 'ACCEPTED', label: 'Accepted', count: counts.accepted },
    { id: 'EXECUTED', label: 'Executed', count: counts.executed },
    { id: 'REJECTED', label: 'Rejected', count: counts.rejected },
  ];

  const totalBar = Math.max(counts.total, 1);

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Recommendation Outcome Tracking</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Track acceptance, execution, and accountability across diagnostic and strategy recommendations
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)]">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors tabular-nums ${
                filter === t.id
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-default)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.label} ({t.count})
            </button>
          ))}
        </div>
      </div>

      {recommendations.length > 0 && (
        <div className="space-y-1.5">
          <div className="h-2 w-full rounded-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] overflow-hidden flex">
            {counts.executed > 0 && (
              <div
                style={{ width: `${(counts.executed / totalBar) * 100}%`, backgroundColor: 'var(--accent-teal)' }}
                title={`Executed: ${counts.executed}`}
              />
            )}
            {counts.accepted - counts.executed > 0 && (
              <div
                style={{
                  width: `${((counts.accepted - counts.executed) / totalBar) * 100}%`,
                  backgroundColor: 'var(--accent-cyan)',
                }}
                title={`Accepted awaiting execution: ${counts.accepted - counts.executed}`}
              />
            )}
            {counts.pending > 0 && (
              <div
                style={{ width: `${(counts.pending / totalBar) * 100}%`, backgroundColor: '#F59E0B' }}
                title={`Pending decision: ${counts.pending}`}
              />
            )}
            {counts.rejected > 0 && (
              <div
                style={{ width: `${(counts.rejected / totalBar) * 100}%`, backgroundColor: '#F43F5E' }}
                title={`Rejected: ${counts.rejected}`}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--text-muted)] tabular-nums">
            <span>Executed: <strong className="font-mono text-[var(--status-success-text)]">{counts.executed}</strong></span>
            <span aria-hidden="true">·</span>
            <span>Accepted: <strong className="font-mono text-[var(--accent-cyan)]">{counts.accepted}</strong></span>
            <span aria-hidden="true">·</span>
            <span>Pending: <strong className="font-mono text-[var(--status-warning-text)]">{counts.pending}</strong></span>
            <span aria-hidden="true">·</span>
            <span>Rejected: <strong className="font-mono text-[var(--status-error-text)]">{counts.rejected}</strong></span>
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="surface-inset rounded-xl py-8 px-4 text-center text-xs text-[var(--text-muted)]">
          {recommendations.length === 0
            ? 'No tracked recommendations yet. Run Root Cause Diagnostics above to generate accountable recommendations.'
            : `No recommendations matching "${filter.toLowerCase()}".`}
        </div>
      ) : (
        <div className="space-y-2.5 text-xs">
          {filtered.map((rec) => (
            <div
              key={rec.id}
              className="surface-inset p-4 rounded-xl flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-1 max-w-2xl min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  <span className="text-[var(--accent-cyan)] font-medium">{rec.page_name || 'Workspace'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{rec.source_type}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Decision: <span className="text-[var(--text-primary)] font-mono">{rec.user_decision}</span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Status: <span className="text-[var(--accent-teal)] font-mono">{rec.execution_status}</span>
                  </span>
                </div>
                <div className="text-sm font-medium text-[var(--text-primary)]">{rec.recommendation_text}</div>
                <div className="text-[var(--text-secondary)]">{rec.supporting_evidence}</div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {rec.user_decision === 'PENDING' && (
                  <>
                    <button
                      type="button"
                      onClick={() => void onUpdate(rec.id, { userDecision: 'ACCEPTED' })}
                      className="btn-success px-3 py-1.5 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => void onUpdate(rec.id, { userDecision: 'REJECTED' })}
                      className="btn-danger px-3 py-1.5 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      Reject
                    </button>
                  </>
                )}
                {rec.execution_status !== 'EXECUTED' && rec.user_decision !== 'REJECTED' && (
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdate(rec.id, { userDecision: 'ACCEPTED', executionStatus: 'EXECUTED' })
                    }
                    className="btn-accent-subtle px-3 py-1.5 rounded-lg cursor-pointer whitespace-nowrap"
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
  );
};

/* -------------------------------------------------------------------------- */
/* 6. Audience Intelligence Visual Panel                                      */
/* -------------------------------------------------------------------------- */

export const AudienceIntelligenceVisual: React.FC<{
  pages: PageSummary[];
  pageId: string;
  setPageId: (id: string) => void;
  snapshots: Array<Record<string, any>>;
  busy: boolean;
  error: string | null;
  onAnalyze: () => Promise<void>;
}> = ({ pages, pageId, setPageId, snapshots, busy, error, onAnalyze }) => {
  const latest = snapshots[0];
  const metrics = latest ? JSON.parse(latest.metrics_json || '{}') : null;
  const segments: Array<{ name: string; count: number }> = latest ? JSON.parse(latest.segments_json || '[]') : [];
  const insights: string[] = latest ? JSON.parse(latest.insights_json || '[]') : [];

  const commentsTotal = Number(metrics?.commentsTotal || 0);
  const unanswered = Number(metrics?.unansweredComments || 0);
  const answered = Math.max(0, commentsTotal - unanswered);
  const answerRate = commentsTotal > 0 ? Math.round((answered / commentsTotal) * 100) : 100;
  const maxSegCount = Math.max(...segments.map((s) => Number(s.count || 0)), 1);

  return (
    <div className="surface-card rounded-2xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="size-9 rounded-lg bg-[var(--accent-teal)]/10 border border-[var(--accent-teal)]/20 flex items-center justify-center shrink-0">
            <Users className="size-4 text-[var(--accent-teal)]" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Audience Intelligence</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              30-day behavioral snapshot derived from real comments, leads, and post engagement
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label="Audience Page Filter"
            value={pageId}
            onChange={(e) => setPageId(e.target.value)}
            className="app-input px-3 py-1.5 rounded-lg text-xs"
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.page_name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void onAnalyze()}
            disabled={busy || !pageId}
            className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            <span>{busy ? 'Analyzing…' : 'Analyze Now'}</span>
          </button>
        </div>
      </div>

      {error && <div className="banner-error text-xs px-3 py-2 rounded-lg">{error}</div>}

      {!latest && !error && (
        <div className="surface-inset rounded-xl py-8 px-4 text-center text-xs text-[var(--text-muted)]">
          No snapshot yet — snapshots are generated weekly for autopilot pages, or click Analyze Now.
        </div>
      )}

      {latest && metrics && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[var(--text-muted)]">
            <span>
              Snapshot window: {latest.period_start} → {latest.period_end}
            </span>
            {metrics.avgEngagementPerPost != null && (
              <span>
                Avg engagement/post:{' '}
                <strong className="text-[var(--text-primary)]">{metrics.avgEngagementPerPost}</strong>
              </span>
            )}
          </div>

          {/* 4-column metric grid + Comment Response Bar */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 items-stretch">
            {[
              { label: 'Comments', val: metrics.commentsTotal ?? 0, accent: 'text-[var(--text-primary)]' },
              { label: 'Leads', val: metrics.leadsTotal ?? 0, accent: 'text-[var(--accent-cyan)]' },
              { label: 'Posts Published', val: metrics.postsPublished ?? 0, accent: 'text-[var(--accent-teal)]' },
              { label: 'Unanswered', val: metrics.unansweredComments ?? 0, accent: unanswered > 0 ? 'text-[var(--status-warning-text)]' : 'text-[var(--text-primary)]' },
            ].map((item) => (
              <div key={item.label} className="surface-inset rounded-xl p-3.5 flex flex-col justify-between">
                <div className="text-[11px] text-[var(--text-muted)]">{item.label}</div>
                <div className={`text-xl font-semibold tabular-nums mt-1 ${item.accent}`}>
                  {Number(item.val).toLocaleString()}
                </div>
              </div>
            ))}

            <div className="col-span-2 lg:col-span-1 surface-inset rounded-xl p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>Reply Coverage</span>
                <span className="font-mono tabular-nums text-[var(--text-primary)]">{answerRate}%</span>
              </div>
              <div className="h-2 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden mt-2">
                <div
                  className="h-full rounded-sm bg-[var(--accent-teal)] transition-all duration-300"
                  style={{ width: `${answerRate}%` }}
                />
              </div>
            </div>
          </div>

          {/* Visual Segment Bars + Insights */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            <div className="surface-inset rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[var(--text-secondary)]">Detected Audience Segments</h3>
                <span className="text-[11px] font-mono text-[var(--text-muted)]">{segments.length} segments</span>
              </div>
              {segments.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-3">No distinct segments detected in this period.</div>
              ) : (
                <div className="space-y-2.5">
                  {segments.map((s) => {
                    const count = Number(s.count || 0);
                    const pct = Math.max(6, (count / maxSegCount) * 100);
                    return (
                      <div key={s.name} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[var(--text-primary)] capitalize">
                            {String(s.name || '').replace(/_/g, ' ')}
                          </span>
                          <span className="font-mono tabular-nums text-[var(--accent-cyan)]">{count}</span>
                        </div>
                        <div className="h-1.5 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                          <div
                            className="h-full rounded-sm bg-[var(--accent-cyan)]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="surface-inset rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[var(--text-secondary)]">Key Behavioral Insights</h3>
                <span className="text-[11px] font-mono text-[var(--text-muted)]">{insights.length} notes</span>
              </div>
              {insights.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-3">No insights extracted for this snapshot.</div>
              ) : (
                <div className="space-y-2">
                  {insights.map((ins, i) => (
                    <div key={i} className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)]">
                      <span className="font-mono text-[11px] text-[var(--accent-teal)] shrink-0">
                        {String(i + 1).padStart(2, '0')}.
                      </span>
                      <span className="leading-relaxed">{ins}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 7. Social Listening Visual Panel                                           */
/* -------------------------------------------------------------------------- */

type SentimentFilter = 'all' | 'positive' | 'neutral' | 'negative';

export const SocialListeningVisual: React.FC<{
  pages: PageSummary[];
  pageId: string;
  setPageId: (id: string) => void;
  keywords: Array<Record<string, any>>;
  hits: Array<Record<string, any>>;
  newKw: string;
  setNewKw: (kw: string) => void;
  busy: boolean;
  error: string | null;
  onAddKeyword: () => Promise<void>;
  onRemoveKeyword: (id: string) => Promise<void>;
  onScan: () => Promise<void>;
}> = ({
  pages,
  pageId,
  setPageId,
  keywords,
  hits,
  newKw,
  setNewKw,
  busy,
  error,
  onAddKeyword,
  onRemoveKeyword,
  onScan,
}) => {
  const [sentimentFilter, setSentimentFilter] = useState<SentimentFilter>('all');
  const [kwFilter, setKwFilter] = useState<string>('all');

  const sentimentCounts = useMemo(() => {
    let positive = 0;
    let neutral = 0;
    let negative = 0;
    for (const h of hits) {
      if (h.sentiment === 'positive') positive += 1;
      else if (h.sentiment === 'negative') negative += 1;
      else neutral += 1;
    }
    return { total: hits.length, positive, neutral, negative };
  }, [hits]);

  const filteredHits = useMemo(() => {
    return hits.filter((h) => {
      if (sentimentFilter !== 'all' && h.sentiment !== sentimentFilter) return false;
      if (kwFilter !== 'all' && h.keyword !== kwFilter) return false;
      return true;
    });
  }, [hits, sentimentFilter, kwFilter]);

  const totalBar = Math.max(sentimentCounts.total, 1);

  return (
    <div className="surface-card rounded-2xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="size-9 rounded-lg bg-[var(--accent-cyan)]/10 border border-[var(--accent-cyan)]/20 flex items-center justify-center shrink-0">
            <Search className="size-4 text-[var(--accent-cyan)]" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Social Listening &amp; Sentiment</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Scans configured RSS research feeds for tracked brand, product, and topic keywords
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label="Listening Page Filter"
            value={pageId}
            onChange={(e) => {
              setPageId(e.target.value);
              setKwFilter('all');
            }}
            className="app-input px-3 py-1.5 rounded-lg text-xs"
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.page_name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void onScan()}
            disabled={busy || !pageId}
            className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer whitespace-nowrap"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            <span>{busy ? 'Scanning…' : 'Scan Now'}</span>
          </button>
        </div>
      </div>

      {/* Keyword Input + Interactive Keyword Filter Tiles */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <input
            value={newKw}
            onChange={(e) => setNewKw(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void onAddKeyword();
            }}
            placeholder="Add keyword (brand, product, topic…)"
            className="app-input flex-1 px-3 py-2 rounded-lg text-xs"
          />
          <button
            type="button"
            onClick={() => void onAddKeyword()}
            className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Keyword</span>
          </button>
        </div>

        {keywords.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setKwFilter('all')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border cursor-pointer transition-colors ${
                kwFilter === 'all'
                  ? 'bg-[var(--bg-selected)] border-[var(--border-selected)] text-[var(--accent-cyan)]'
                  : 'bg-[var(--bg-inset)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              All Keywords ({keywords.length})
            </button>
            {keywords.map((k) => {
              const active = kwFilter === k.keyword;
              return (
                <div
                  key={k.id}
                  className={`inline-flex items-center gap-1 rounded-lg border text-[11px] transition-colors ${
                    active
                      ? 'bg-[var(--bg-selected)] border-[var(--border-selected)] text-[var(--accent-cyan)]'
                      : 'bg-[var(--bg-inset)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setKwFilter(active ? 'all' : k.keyword)}
                    className="pl-2.5 py-1 cursor-pointer hover:text-[var(--text-primary)]"
                  >
                    {k.keyword}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove keyword ${k.keyword}`}
                    onClick={() => void onRemoveKeyword(k.id)}
                    className="pr-2 py-1 text-[var(--text-muted)] hover:text-[var(--status-error-text)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {error && <div className="banner-error text-xs px-3 py-2 rounded-lg">{error}</div>}

      {/* Sentiment Distribution Bar & Filter Tabs */}
      {hits.length > 0 && (
        <div className="surface-inset rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-medium text-[var(--text-secondary)]">
              Mention Sentiment Mix ({sentimentCounts.total} hits)
            </div>
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-subtle)]">
              {(
                [
                  { id: 'all', label: 'All', count: sentimentCounts.total },
                  { id: 'positive', label: 'Positive', count: sentimentCounts.positive },
                  { id: 'neutral', label: 'Neutral', count: sentimentCounts.neutral },
                  { id: 'negative', label: 'Negative', count: sentimentCounts.negative },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSentimentFilter(tab.id)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer tabular-nums transition-colors ${
                    sentimentFilter === tab.id
                      ? 'bg-[var(--bg-selected)] text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              ))}
            </div>
          </div>

          <div className="h-2 w-full rounded-full bg-[var(--bg-card)] overflow-hidden flex">
            {sentimentCounts.positive > 0 && (
              <div
                style={{ width: `${(sentimentCounts.positive / totalBar) * 100}%`, backgroundColor: 'var(--accent-teal)' }}
                title={`Positive: ${sentimentCounts.positive}`}
              />
            )}
            {sentimentCounts.neutral > 0 && (
              <div
                style={{ width: `${(sentimentCounts.neutral / totalBar) * 100}%`, backgroundColor: '#6366F1' }}
                title={`Neutral: ${sentimentCounts.neutral}`}
              />
            )}
            {sentimentCounts.negative > 0 && (
              <div
                style={{ width: `${(sentimentCounts.negative / totalBar) * 100}%`, backgroundColor: '#F43F5E' }}
                title={`Negative: ${sentimentCounts.negative}`}
              />
            )}
          </div>
        </div>
      )}

      {/* Hits Feed */}
      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
        {filteredHits.length === 0 && !error && (
          <div className="surface-inset rounded-xl py-8 px-4 text-center text-xs text-[var(--text-muted)]">
            {hits.length === 0
              ? 'No mentions found yet — add keywords and run a scan.'
              : 'No mentions match the active keyword or sentiment filter.'}
          </div>
        )}
        {filteredHits.map((h) => {
          const isNeg = h.sentiment === 'negative';
          const isPos = h.sentiment === 'positive';
          return (
            <a
              key={h.id}
              href={h.link}
              target="_blank"
              rel="noreferrer"
              className="surface-inset rounded-xl px-4 py-3 text-xs block hover:border-[var(--border-selected)] transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <span className="font-medium text-[var(--text-primary)] line-clamp-1">{h.title}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`inline-flex items-center gap-1 font-mono text-[11px] capitalize ${
                      isNeg
                        ? 'text-[var(--status-error-text)]'
                        : isPos
                          ? 'text-[var(--status-success-text)]'
                          : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {isNeg ? (
                      <TrendingDown className="w-3 h-3" />
                    ) : isPos ? (
                      <TrendingUp className="w-3 h-3" />
                    ) : (
                      <Minus className="w-3 h-3" />
                    )}
                    <span>{h.sentiment}</span>
                  </span>
                  <ExternalLink className="w-3 h-3 text-[var(--text-muted)]" />
                </div>
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-1 flex flex-wrap items-center gap-1.5">
                <span>{h.source_name}</span>
                <span aria-hidden="true">·</span>
                <span>
                  matched <strong className="text-[var(--text-secondary)]">"{h.keyword}"</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{String(h.created_at || '').slice(0, 10)}</span>
              </div>
            </a>
          );
        })}
      </div>
    </div>
  );
};
