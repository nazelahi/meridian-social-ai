import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  Clock,
  ExternalLink,
  Heart,
  KeyRound,
  MessageCircle,
  MessageSquare,
  Share2,
  ShieldAlert,
  Target,
} from 'lucide-react';
import { KpiSeriesPoint } from '../utils/kpiMetrics.ts';
import { NavSection } from '../../shared/types.ts';

export interface DashboardPageItem {
  id: string;
  page_name: string;
  category: string;
  picture_url?: string | null;
  followers_count: number;
  connection_status: string;
  health_score: number;
  emergency_paused: number;
  autopilot_enabled?: number;
  auto_publish_enabled: number;
  posting_frequency_per_day?: number;
}

function formatCompact(val: number): string {
  if (!Number.isFinite(val)) return '0';
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
  return val.toLocaleString();
}

const PageAvatar: React.FC<{ name: string; pictureUrl?: string | null; size?: 'sm' | 'md' }> = ({
  name,
  pictureUrl,
  size = 'sm',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const dim = size === 'md' ? 'w-9 h-9 text-xs' : 'w-7 h-7 text-[10px]';
  const initials = (name || 'FB')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  if (pictureUrl && !imgFailed) {
    return (
      <img
        src={pictureUrl}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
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
/* 1. Visual Content Pipeline Flow                                            */
/* -------------------------------------------------------------------------- */

export const PipelineFlowVisual: React.FC<{
  trendingTopics: number;
  awaitingApproval: number;
  scheduledPosts: number;
  publishedToday: number;
  failures: number;
  dailyTarget: number;
  onNavigate: (tab: NavSection) => void;
}> = ({ trendingTopics, awaitingApproval, scheduledPosts, publishedToday, failures, dailyTarget, onNavigate }) => {
  const stages: Array<{
    key: string;
    label: string;
    value: number;
    target: NavSection;
    color: string;
    sub: string;
  }> = [
    { key: 'topics', label: 'Topics', value: trendingTopics, target: 'trending', color: '#6366F1', sub: 'Discovered' },
    { key: 'review', label: 'Approval', value: awaitingApproval, target: 'queue', color: '#F59E0B', sub: 'In review' },
    { key: 'scheduled', label: 'Scheduled', value: scheduledPosts, target: 'calendar', color: 'var(--accent-teal)', sub: 'Queued' },
    {
      key: 'published',
      label: 'Published',
      value: publishedToday,
      target: 'queue',
      color: 'var(--accent-cyan)',
      sub: dailyTarget > 0 ? `of ${dailyTarget} today` : 'Today',
    },
    { key: 'failed', label: 'Failed', value: failures, target: 'queue', color: '#F43F5E', sub: 'Attention' },
  ];

  const totalFlow = Math.max(
    stages.reduce((s, st) => s + st.value, 0),
    1
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--text-secondary)]">Content Pipeline Distribution</span>
        <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
          {stages.reduce((s, st) => s + st.value, 0).toLocaleString()} total items
        </span>
      </div>

      {/* Multi-segment proportional bar */}
      <div className="h-2.5 w-full rounded-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] overflow-hidden flex">
        {stages.map((st) => {
          if (st.value <= 0) return null;
          const pct = Math.max(4, (st.value / totalFlow) * 100);
          return (
            <div
              key={st.key}
              title={`${st.label}: ${st.value}`}
              style={{ width: `${pct}%`, backgroundColor: st.color }}
              className="h-full transition-all duration-300 first:rounded-l-full last:rounded-r-full"
            />
          );
        })}
      </div>

      {/* Interactive stage tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {stages.map((st) => {
          const share = Math.round((st.value / totalFlow) * 100);
          return (
            <button
              key={st.key}
              type="button"
              onClick={() => onNavigate(st.target)}
              className="surface-inset rounded-xl p-2.5 text-left hover:border-[var(--border-selected)] hover:bg-[var(--bg-hover)]/60 transition-colors cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-medium text-[var(--text-muted)] truncate">{st.label}</span>
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-sm shrink-0"
                  style={{ backgroundColor: st.color }}
                />
              </div>
              <div className="text-lg font-semibold tabular-nums text-[var(--text-primary)] mt-1 leading-none">
                {st.value.toLocaleString()}
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--text-muted)] tabular-nums">
                <span className="truncate">{st.sub}</span>
                <span className="font-mono">{share}%</span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. Interactive 14-Day Activity Pulse Column Chart                          */
/* -------------------------------------------------------------------------- */

type ActivitySeriesKey = 'published' | 'comments' | 'aiReplies' | 'leads' | 'topics';

export const DailyActivityChart: React.FC<{
  trends: {
    publishedDaily?: KpiSeriesPoint[];
    topicsDaily?: KpiSeriesPoint[];
    commentsDaily?: KpiSeriesPoint[];
    aiRepliesDaily?: KpiSeriesPoint[];
    leadsDaily?: KpiSeriesPoint[];
  };
}> = ({ trends }) => {
  const [activeKey, setActiveKey] = useState<ActivitySeriesKey>('published');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const tabs: Array<{
    key: ActivitySeriesKey;
    label: string;
    series: KpiSeriesPoint[];
    color: string;
  }> = [
    { key: 'published', label: 'Published', series: trends.publishedDaily ?? [], color: 'var(--accent-cyan)' },
    { key: 'comments', label: 'Comments', series: trends.commentsDaily ?? [], color: 'var(--accent-teal)' },
    { key: 'aiReplies', label: 'AI Replies', series: trends.aiRepliesDaily ?? [], color: '#38BDF8' },
    { key: 'leads', label: 'Leads', series: trends.leadsDaily ?? [], color: '#10B981' },
    { key: 'topics', label: 'Topics', series: trends.topicsDaily ?? [], color: '#818CF8' },
  ];

  const current = tabs.find((t) => t.key === activeKey) || tabs[0];
  const series = current.series.slice(-14);
  const total = series.reduce((s, p) => s + Number(p.value || 0), 0);
  const maxVal = Math.max(...series.map((p) => Number(p.value || 0)), 1);

  const width = 540;
  const height = 148;
  const padL = 30;
  const padR = 10;
  const padT = 14;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const activePoint = hoverIdx !== null && series[hoverIdx] ? series[hoverIdx] : null;

  return (
    <div className="space-y-3 pt-4 border-t border-[var(--border-subtle)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-xs">
          <span className="font-medium text-[var(--text-secondary)]">14-Day Activity Pulse</span>
          <span className="font-mono tabular-nums text-[var(--text-muted)]">
            {total.toLocaleString()} total
          </span>
        </div>

        <div className="inline-flex flex-wrap items-center p-0.5 rounded-lg segmented-track text-[11px]" role="tablist" aria-label="Activity metric">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeKey === tab.key}
              onClick={() => {
                setActiveKey(tab.key);
                setHoverIdx(null);
              }}
              className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeKey === tab.key ? 'segmented-item-active' : 'segmented-item-idle'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {series.length === 0 ? (
        <div className="h-[132px] rounded-xl border border-dashed border-[var(--border-default)] bg-[var(--bg-inset)] flex items-center justify-center text-xs text-[var(--text-muted)] px-4 text-center">
          No {current.label.toLowerCase()} activity recorded in the last 14 days.
        </div>
      ) : (
        <div className="relative">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto select-none"
            onMouseLeave={() => setHoverIdx(null)}
          >
            {[0, 0.5, 1].map((frac) => {
              const y = padT + plotH * (1 - frac);
              const tick = Math.round(maxVal * frac);
              return (
                <g key={frac}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={width - padR}
                    y2={y}
                    stroke="var(--border-subtle)"
                    strokeDasharray={frac === 0 ? undefined : '2 3'}
                    strokeWidth="1"
                  />
                  <text
                    x={padL - 6}
                    y={y + 3}
                    textAnchor="end"
                    fill="var(--text-muted)"
                    fontSize="9.5"
                    style={{ fontFamily: 'JetBrains Mono, monospace' }}
                  >
                    {tick}
                  </text>
                </g>
              );
            })}

            {series.map((pt, idx) => {
              const slotW = plotW / series.length;
              const barW = Math.min(24, Math.max(6, slotW * 0.58));
              const val = Math.max(0, Number(pt.value || 0));
              const barH = val === 0 ? 2 : Math.max(4, (val / maxVal) * plotH);
              const x = padL + slotW * idx + (slotW - barW) / 2;
              const y = padT + plotH - barH;
              const isHover = hoverIdx === idx;
              const showLabel = series.length <= 7 || idx % 2 === 0 || idx === series.length - 1;
              const dateLabel = (pt.label || '').slice(5);

              return (
                <g key={idx} onMouseEnter={() => setHoverIdx(idx)} className="cursor-pointer">
                  <rect
                    x={padL + slotW * idx}
                    y={padT}
                    width={slotW}
                    height={plotH + padB}
                    fill="transparent"
                  />
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={barH}
                    rx={3}
                    fill={current.color}
                    fillOpacity={val === 0 ? 0.2 : isHover ? 1 : 0.78}
                  />
                  {isHover && val > 0 && (
                    <text
                      x={x + barW / 2}
                      y={Math.max(10, y - 4)}
                      textAnchor="middle"
                      fill="var(--text-primary)"
                      fontSize="9.5"
                      fontWeight="600"
                      style={{ fontFamily: 'JetBrains Mono, monospace' }}
                    >
                      {val}
                    </text>
                  )}
                  {showLabel && (
                    <text
                      x={padL + slotW * idx + slotW / 2}
                      y={height - 6}
                      textAnchor="middle"
                      fill={isHover ? 'var(--text-primary)' : 'var(--text-muted)'}
                      fontSize="9"
                      style={{ fontFamily: 'JetBrains Mono, monospace' }}
                    >
                      {dateLabel}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {activePoint && (
            <div className="mt-1 flex items-center justify-between text-[11px] px-2 text-[var(--text-secondary)] tabular-nums">
              <span className="font-mono text-[var(--text-muted)]">{activePoint.label}</span>
              <span>
                {current.label}: <strong className="font-mono text-[var(--text-primary)]">{Number(activePoint.value || 0).toLocaleString()}</strong>
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. Portfolio Health Radial Gauge + Page Footprint                          */
/* -------------------------------------------------------------------------- */

export const PortfolioHealthGauge: React.FC<{
  pages: DashboardPageItem[];
  onNavigate: (tab: NavSection) => void;
}> = ({ pages, onNavigate }) => {
  const activePages = pages.filter((p) => !p.emergency_paused && p.connection_status !== 'DISCONNECTED');
  const pausedPages = pages.filter((p) => p.emergency_paused);
  const autopilotCount = pages.filter((p) => Boolean(p.autopilot_enabled)).length;
  const avgHealth =
    pages.length > 0
      ? Math.round(pages.reduce((s, p) => s + Number(p.health_score || 0), 0) / pages.length)
      : 0;
  const totalFollowers = Math.max(
    pages.reduce((s, p) => s + Number(p.followers_count || 0), 0),
    1
  );

  const size = 104;
  const r = 40;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - Math.max(0, Math.min(100, avgHealth)) / 100);
  const gaugeColor =
    avgHealth >= 80 ? 'var(--accent-teal)' : avgHealth >= 50 ? 'var(--status-warning)' : 'var(--status-error)';

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <div className="relative w-[104px] h-[104px] shrink-0 flex items-center justify-center">
          <svg viewBox={`0 0 ${size} ${size}`} className="w-[104px] h-[104px] -rotate-90" aria-hidden="true">
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke="var(--bg-inset)"
              strokeWidth="9"
            />
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={pages.length > 0 ? gaugeColor : 'var(--border-default)'}
              strokeWidth="9"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={pages.length > 0 ? dashOffset : circumference}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-xl font-bold font-mono tabular-nums text-[var(--text-primary)] leading-none">
              {pages.length > 0 ? `${avgHealth}%` : '—'}
            </span>
            <span className="text-[10px] text-[var(--text-muted)] mt-1">Health</span>
          </div>
        </div>

        <div className="flex-1 min-w-0 grid grid-cols-2 gap-2 text-xs">
          <div className="surface-inset rounded-lg px-2.5 py-2">
            <div className="text-[10px] text-[var(--text-muted)]">Active Pages</div>
            <div className="text-sm font-semibold tabular-nums text-[var(--status-success-text)] mt-0.5">
              {activePages.length}/{pages.length}
            </div>
          </div>
          <div className="surface-inset rounded-lg px-2.5 py-2">
            <div className="text-[10px] text-[var(--text-muted)]">Autopilot On</div>
            <div className="text-sm font-semibold tabular-nums text-[var(--accent-cyan)] mt-0.5">
              {autopilotCount}/{pages.length}
            </div>
          </div>
          <div className="surface-inset rounded-lg px-2.5 py-2">
            <div className="text-[10px] text-[var(--text-muted)]">Audience</div>
            <div className="text-sm font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
              {pages.length > 0 ? formatCompact(totalFollowers) : '0'}
            </div>
          </div>
          <div className="surface-inset rounded-lg px-2.5 py-2">
            <div className="text-[10px] text-[var(--text-muted)]">Paused</div>
            <div className={`text-sm font-semibold tabular-nums mt-0.5 ${pausedPages.length > 0 ? 'text-[var(--status-warning-text)]' : 'text-[var(--text-muted)]'}`}>
              {pausedPages.length}
            </div>
          </div>
        </div>
      </div>

      {pages.length > 0 && (
        <div className="space-y-2">
          {pages.slice(0, 4).map((pg) => {
            const sharePct = Math.round((Number(pg.followers_count || 0) / totalFollowers) * 100);
            return (
              <button
                key={pg.id}
                type="button"
                onClick={() => onNavigate('pages')}
                className="w-full text-left flex items-center gap-2.5 py-1 rounded-lg hover:bg-[var(--bg-hover)]/45 px-1.5 transition-colors cursor-pointer"
              >
                <PageAvatar name={pg.page_name} pictureUrl={pg.picture_url} size="sm" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--text-primary)] truncate">{pg.page_name}</span>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)] shrink-0">
                      {formatCompact(pg.followers_count)} · {pg.health_score}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[var(--bg-inset)] mt-1 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(4, sharePct)}%`,
                        backgroundColor: pg.emergency_paused ? 'var(--status-warning)' : 'var(--accent-cyan)',
                      }}
                    />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. Visual Operations Action Matrix                                         */
/* -------------------------------------------------------------------------- */

export const ActionCenterVisualGrid: React.FC<{
  awaitingApproval: number;
  pendingComments: number;
  escalatedCount: number;
  newLeads: number;
  failedJobsToday: number;
  expiringTokens: number;
  onNavigate: (tab: NavSection) => void;
}> = ({
  awaitingApproval,
  pendingComments,
  escalatedCount,
  newLeads,
  failedJobsToday,
  expiringTokens,
  onNavigate,
}) => {
  const tiles: Array<{
    label: string;
    count: number;
    target: NavSection;
    icon: React.ComponentType<{ className?: string }>;
    severity: 'critical' | 'warning' | 'info' | 'clear';
  }> = [
    {
      label: 'Awaiting Approval',
      count: awaitingApproval,
      target: 'queue',
      icon: Clock,
      severity: awaitingApproval > 0 ? 'warning' : 'clear',
    },
    {
      label: 'Pending Comments',
      count: pendingComments,
      target: 'inbox',
      icon: MessageSquare,
      severity: pendingComments > 0 ? 'info' : 'clear',
    },
    {
      label: 'Escalated DMs',
      count: escalatedCount,
      target: 'inbox',
      icon: ShieldAlert,
      severity: escalatedCount > 0 ? 'critical' : 'clear',
    },
    {
      label: 'New Leads',
      count: newLeads,
      target: 'leads',
      icon: Target,
      severity: newLeads > 0 ? 'info' : 'clear',
    },
    {
      label: 'Failed Jobs',
      count: failedJobsToday,
      target: 'automation',
      icon: AlertTriangle,
      severity: failedJobsToday > 0 ? 'critical' : 'clear',
    },
    {
      label: 'Expiring Tokens',
      count: expiringTokens,
      target: 'integrations',
      icon: KeyRound,
      severity: expiringTokens > 0 ? 'critical' : 'clear',
    },
  ];

  const totalOpen = tiles.reduce((s, t) => s + t.count, 0);
  const maxCount = Math.max(...tiles.map((t) => t.count), 1);

  return (
    <div className="surface-card rounded-2xl p-5 flex flex-col justify-between gap-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Action Center</h3>
          <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Live operational queues requiring review</p>
        </div>
        <span className="text-xs font-mono tabular-nums text-[var(--text-secondary)]">
          {totalOpen} open
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {tiles.map((t) => {
          const Icon = t.icon;
          const fillPct = t.count > 0 ? Math.max(14, Math.min(100, Math.round((t.count / maxCount) * 100))) : 0;
          const colorClass =
            t.severity === 'critical'
              ? 'text-[var(--status-error-text)]'
              : t.severity === 'warning'
                ? 'text-[var(--status-warning-text)]'
                : t.severity === 'info'
                  ? 'text-[var(--accent-cyan)]'
                  : 'text-[var(--text-muted)]';
          const barColor =
            t.severity === 'critical'
              ? 'var(--status-error)'
              : t.severity === 'warning'
                ? 'var(--status-warning)'
                : 'var(--accent-cyan)';

          return (
            <button
              key={t.label}
              type="button"
              onClick={() => onNavigate(t.target)}
              className="surface-inset rounded-xl p-3 text-left hover:border-[var(--border-selected)] hover:bg-[var(--bg-hover)]/60 transition-colors cursor-pointer flex flex-col justify-between gap-2 group"
            >
              <div className="flex items-center justify-between gap-1.5">
                <Icon className={`w-3.5 h-3.5 shrink-0 ${colorClass}`} />
                <ArrowUpRight className="w-3 h-3 text-[var(--text-muted)] opacity-0 group-hover:opacity-100 transition-opacity" />
              </div>
              <div>
                <div className={`text-lg font-bold font-mono tabular-nums leading-none ${t.count > 0 ? colorClass : 'text-[var(--text-primary)]'}`}>
                  {t.count}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-1 truncate">{t.label}</div>
              </div>
              <div className="h-1 w-full rounded-full bg-[var(--bg-card)] overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${fillPct}%`, backgroundColor: barColor }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 5. Visual 7-Day Content Calendar Timeline                                  */
/* -------------------------------------------------------------------------- */

export const ContentCalendarTimeline: React.FC<{
  upcomingSchedule: Array<Record<string, any>>;
  onNavigate: (tab: NavSection) => void;
}> = ({ upcomingSchedule, onNavigate }) => {
  return (
    <div className="surface-card rounded-2xl p-5 flex flex-col justify-between gap-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Upcoming Publishing Timeline</h3>
          <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Chronological release schedule across Pages</p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('calendar')}
          className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer whitespace-nowrap shrink-0"
        >
          Full Calendar
        </button>
      </div>

      {upcomingSchedule.length === 0 ? (
        <div className="flex-1 min-h-[160px] rounded-xl border border-dashed border-[var(--border-default)] bg-[var(--bg-inset)] flex flex-col items-center justify-center gap-2 px-4 py-6 text-center">
          <Calendar className="w-5 h-5 text-[var(--text-muted)]" />
          <p className="text-xs text-[var(--text-muted)]">No upcoming scheduled posts in the next 7 days.</p>
          <button
            type="button"
            onClick={() => onNavigate('studio')}
            className="btn-accent-subtle px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
          >
            Schedule in Content Studio
          </button>
        </div>
      ) : (
        <div className="relative pl-4 space-y-3">
          <div
            aria-hidden="true"
            className="absolute left-[19px] top-2 bottom-2 w-px bg-[var(--border-default)]"
          />
          {upcomingSchedule.slice(0, 5).map((item) => {
            const dt = new Date(item.scheduled_at);
            const dateStr = dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
            const timeStr = dt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
            const needsApproval = Boolean(item.requires_approval || item.lifecycle_status === 'REVIEW');

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate('calendar')}
                className="relative w-full text-left pl-6 pr-3 py-2 rounded-xl hover:bg-[var(--bg-hover)]/50 transition-colors cursor-pointer flex items-center justify-between gap-3"
              >
                <span
                  aria-hidden="true"
                  className="absolute left-[1px] top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full border-2 border-[var(--bg-card)]"
                  style={{ backgroundColor: needsApproval ? 'var(--status-warning)' : 'var(--accent-cyan)' }}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                    {item.headline || 'Untitled post'}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
                    {item.page_name} · {item.content_category || 'Scheduled'}
                    {needsApproval ? ' · Needs approval' : ''}
                  </div>
                </div>
                <div className="text-right shrink-0 font-mono tabular-nums">
                  <div className="text-[11px] font-semibold text-[var(--text-primary)]">{dateStr}</div>
                  <div className="text-[10px] text-[var(--text-muted)]">{timeStr}</div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 6. Top Performing Content with Stacked Engagement Bars                     */
/* -------------------------------------------------------------------------- */

export const TopPostsVisualList: React.FC<{
  topPosts: Array<Record<string, any>>;
  onNavigate: (tab: NavSection) => void;
}> = ({ topPosts, onNavigate }) => {
  const maxEngagement = Math.max(
    ...topPosts.map((p) => Number(p.likes || 0) + Number(p.comments || 0) + Number(p.shares || 0)),
    1
  );

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Top Performing Content</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Engagement composition across reactions, comments, and shares
          </p>
        </div>
        <div className="flex items-center gap-4">
          <div className="hidden sm:flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2 rounded-xs bg-[var(--accent-cyan)]" /> Likes
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2 rounded-xs bg-[var(--accent-teal)]" /> Comments
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2 rounded-xs bg-[#818CF8]" /> Shares
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('studio')}
            className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer whitespace-nowrap shrink-0"
          >
            Content Studio
          </button>
        </div>
      </div>

      {topPosts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-default)] bg-[var(--bg-inset)] py-8 px-4 text-center text-xs text-[var(--text-muted)]">
          No published posts with performance data yet. Publish a post or sync Meta Insights to see rankings.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {topPosts.map((p, idx) => {
            const likes = Number(p.likes || 0);
            const comments = Number(p.comments || 0);
            const shares = Number(p.shares || 0);
            const total = likes + comments + shares;
            const barWidthPct = total > 0 ? Math.max(8, (total / maxEngagement) * 100) : 0;
            const likesPct = total > 0 ? (likes / total) * 100 : 0;
            const commentsPct = total > 0 ? (comments / total) * 100 : 0;
            const sharesPct = total > 0 ? (shares / total) * 100 : 0;

            return (
              <div
                key={p.id}
                className="surface-inset rounded-xl p-3.5 flex flex-col justify-between gap-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="w-5 h-5 rounded-md bg-[var(--bg-card)] border border-[var(--border-subtle)] text-[11px] font-mono font-bold text-[var(--accent-cyan)] flex items-center justify-center shrink-0 tabular-nums">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text-primary)] line-clamp-1">
                        {p.headline || 'Untitled post'}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
                        {p.page_name} · {p.content_category || 'post'}
                      </div>
                    </div>
                  </div>
                  {p.permalink_url ? (
                    <a
                      href={p.permalink_url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="View published post on Facebook"
                      className="text-[var(--text-muted)] hover:text-[var(--accent-cyan)] shrink-0 p-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <div className="h-2 w-full rounded-full bg-[var(--bg-card)] overflow-hidden">
                    {total > 0 && (
                      <div className="h-full flex rounded-full overflow-hidden" style={{ width: `${barWidthPct}%` }}>
                        {likes > 0 && <div style={{ width: `${likesPct}%`, backgroundColor: 'var(--accent-cyan)' }} />}
                        {comments > 0 && <div style={{ width: `${commentsPct}%`, backgroundColor: 'var(--accent-teal)' }} />}
                        {shares > 0 && <div style={{ width: `${sharesPct}%`, backgroundColor: '#818CF8' }} />}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <Heart className="w-3 h-3 text-[var(--accent-cyan)]" /> {likes.toLocaleString()}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MessageCircle className="w-3 h-3 text-[var(--accent-teal)]" /> {comments.toLocaleString()}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Share2 className="w-3 h-3 text-[#818CF8]" /> {shares.toLocaleString()}
                      </span>
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">{total.toLocaleString()} total</span>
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

/* -------------------------------------------------------------------------- */
/* 7. Cross-Page Portfolio Visual Comparison                                  */
/* -------------------------------------------------------------------------- */

type PortfolioMetricKey = 'total_engagement' | 'total_reach' | 'followers_count' | 'engagementRate' | 'published_posts' | 'total_leads';

export const PortfolioComparisonVisual: React.FC<{
  portfolio: Array<Record<string, any>>;
  pages: DashboardPageItem[];
  onNavigate: (tab: NavSection) => void;
}> = ({ portfolio, pages, onNavigate }) => {
  const [metric, setMetric] = useState<PortfolioMetricKey>('total_engagement');

  const metricOptions: Array<{ key: PortfolioMetricKey; label: string; unit?: string }> = [
    { key: 'total_engagement', label: 'Engagement' },
    { key: 'total_reach', label: 'Reach' },
    { key: 'followers_count', label: 'Followers' },
    { key: 'engagementRate', label: 'Eng. Rate', unit: '%' },
    { key: 'published_posts', label: 'Published' },
    { key: 'total_leads', label: 'Leads' },
  ];

  const activeOption = metricOptions.find((m) => m.key === metric) || metricOptions[0];

  const pageMap = useMemo(() => {
    const map = new Map<string, DashboardPageItem>();
    for (const p of pages) map.set(p.id, p);
    return map;
  }, [pages]);

  const sorted = useMemo(
    () =>
      [...portfolio].sort((a, b) => Number(b[metric] || 0) - Number(a[metric] || 0)),
    [portfolio, metric]
  );

  const maxMetricVal = Math.max(...sorted.map((r) => Number(r[metric] || 0)), 1);

  if (portfolio.length === 0) return null;

  return (
    <div className="surface-card rounded-2xl overflow-hidden">
      <div className="px-6 py-4 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Cross-Page Portfolio Comparison</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Visual ranking and full telemetry across all connected Facebook Pages
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex flex-wrap items-center p-0.5 rounded-lg segmented-track text-[11px]" role="tablist" aria-label="Portfolio comparison metric">
            {metricOptions.map((opt) => (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={metric === opt.key}
                onClick={() => setMetric(opt.key)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  metric === opt.key ? 'segmented-item-active' : 'segmented-item-idle'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onNavigate('director')}
            className="text-xs font-medium text-[var(--accent-cyan)] hover:text-[var(--accent-cyan-hover)] cursor-pointer whitespace-nowrap shrink-0"
          >
            Ask AI Director
          </button>
        </div>
      </div>

      {/* Horizontal Comparative Bar Chart */}
      <div className="px-6 py-5 border-b border-[var(--border-subtle)] space-y-3 bg-[var(--bg-inset)]/35">
        {sorted.map((row, idx) => {
          const val = Number(row[metric] || 0);
          const pct = val > 0 ? Math.max(3, (val / maxMetricVal) * 100) : 0;
          const pageMeta = pageMap.get(row.id);

          return (
            <div key={row.id} className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 sm:gap-4">
              <div className="sm:col-span-4 flex items-center gap-2.5 min-w-0">
                <span className="text-[11px] font-mono text-[var(--text-muted)] w-4 tabular-nums shrink-0">
                  {idx + 1}
                </span>
                <PageAvatar name={row.page_name} pictureUrl={pageMeta?.picture_url} size="sm" />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--text-primary)] truncate">{row.page_name}</div>
                  <div className="text-[10px] text-[var(--text-muted)] truncate">{row.category}</div>
                </div>
              </div>

              <div className="sm:col-span-6 flex items-center gap-3">
                <div className="flex-1 h-3 rounded-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${pct}%`,
                      background:
                        idx === 0
                          ? 'linear-gradient(90deg, var(--accent-teal), var(--accent-cyan))'
                          : 'var(--accent-teal)',
                      opacity: idx === 0 ? 1 : 0.72,
                    }}
                  />
                </div>
              </div>

              <div className="sm:col-span-2 text-right font-mono text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                {val.toLocaleString()}
                {activeOption.unit || ''}
              </div>
            </div>
          );
        })}
      </div>

      {/* Detailed Tabular Telemetry */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)] bg-[var(--bg-inset)]">
            <tr>
              <th className="py-3 px-6 font-medium">Page</th>
              <th className="py-3 px-4 font-medium text-right">Followers</th>
              <th className="py-3 px-4 font-medium text-right">Reach</th>
              <th className="py-3 px-4 font-medium text-right">Engagement</th>
              <th className="py-3 px-4 font-medium text-right">Eng. Rate</th>
              <th className="py-3 px-4 font-medium text-right">Published</th>
              <th className="py-3 px-4 font-medium text-right">Leads</th>
              <th className="py-3 px-6 font-medium text-right">Unanswered</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)] tabular-nums">
            {portfolio.map((row) => (
              <tr key={row.id} className="hover:bg-[var(--bg-hover)]/45 transition-colors">
                <td className="py-3 px-6 font-medium text-[var(--text-primary)]">
                  {row.page_name} · <span className="text-[var(--text-muted)] font-normal">{row.category}</span>
                </td>
                <td className="py-3 px-4 text-right text-[var(--text-secondary)]">
                  {Number(row.followers_count || 0).toLocaleString()}
                </td>
                <td className="py-3 px-4 text-right text-[var(--text-secondary)]">
                  {Number(row.total_reach || 0).toLocaleString()}
                </td>
                <td className="py-3 px-4 text-right text-[var(--accent-cyan)] font-medium">
                  {Number(row.total_engagement || 0).toLocaleString()}
                </td>
                <td className="py-3 px-4 text-right font-mono text-[var(--accent-teal-hover)]">
                  {row.engagementRate}%
                </td>
                <td className="py-3 px-4 text-right text-[var(--text-secondary)]">{row.published_posts}</td>
                <td className="py-3 px-4 text-right text-[var(--text-secondary)]">{row.total_leads}</td>
                <td
                  className={`py-3 px-6 text-right font-mono ${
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
  );
};
