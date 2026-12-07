import React, { useId } from 'react';
import {
  ArrowUpRight,
  TrendingUp,
  TrendingDown,
  Minus,
  AlertCircle,
  Eye,
  Activity,
  Users,
  Flag,
  MessageSquare,
  MessageCircle,
  Target,
  Send,
  Clock,
  Calendar,
  AlertTriangle,
  MousePointerClick,
  Coins,
  Zap,
  Sparkles,
  Cpu,
  FlaskConical,
  Percent,
  ShieldCheck,
  BarChart2,
  Share2,
  Heart,
  Rocket,
  Phone,
} from 'lucide-react';
import { KpiSeriesPoint } from '../utils/kpiMetrics.ts';

export type KpiVisualizationType = 'sparkline' | 'bar' | 'ring' | 'progress' | 'none';
export type KpiTrendDirection = 'up' | 'down' | 'neutral';
export type KpiTone = 'default' | 'accent' | 'success' | 'warning' | 'danger';

export interface KpiCardProps {
  title: string;
  value: number | string | null | undefined;
  icon?: React.ComponentType<{ className?: string }>;
  unit?: string;
  changePct?: number | null;
  comparisonLabel?: string;
  trendDirection?: KpiTrendDirection;
  invertTrendColor?: boolean;
  tone?: KpiTone;
  visualization?: KpiVisualizationType;
  series?: KpiSeriesPoint[];
  progress?: {
    value: number;
    max?: number;
    label?: string;
  } | null;
  loading?: boolean;
  empty?: boolean;
  emptyMessage?: string;
  error?: string | null;
  footer?: React.ReactNode;
  onClick?: () => void;
  chartColor?: 'cyan' | 'teal' | 'warning' | 'danger';
  className?: string;
}

const CHART_PALETTE: Record<'cyan' | 'teal' | 'warning' | 'danger', { stroke: string; muted: string }> = {
  cyan: { stroke: '#45D9E0', muted: 'rgba(69, 217, 224, 0.35)' },
  teal: { stroke: '#20B8AD', muted: 'rgba(32, 184, 173, 0.35)' },
  warning: { stroke: '#FCD34D', muted: 'rgba(252, 211, 77, 0.35)' },
  danger: { stroke: '#FDA4AF', muted: 'rgba(253, 164, 175, 0.35)' },
};

const MiniSparkline: React.FC<{
  series: KpiSeriesPoint[];
  colorKey: 'cyan' | 'teal' | 'warning' | 'danger';
}> = ({ series, colorKey }) => {
  const gradId = useId();
  const points = series.slice(-14);
  if (points.length < 2) return null;

  const width = 84;
  const height = 42;
  const padX = 3;
  const padY = 5;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const vals = points.map((p) => Number(p.value || 0));
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min;

  const coords = vals.map((v, idx) => {
    const x = padX + (idx / (vals.length - 1)) * innerW;
    const norm = span === 0 ? 0.5 : (v - min) / span;
    const y = padY + (1 - norm) * innerH;
    return { x, y };
  });

  const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${height} L ${coords[0].x.toFixed(1)} ${height} Z`;
  const last = coords[coords.length - 1];
  const palette = CHART_PALETTE[colorKey];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-[68px] sm:w-[76px] h-[40px] shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={palette.stroke} stopOpacity={0.28} />
          <stop offset="100%" stopColor={palette.stroke} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={palette.stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={last.x} cy={last.y} r="2.5" fill={palette.stroke} />
    </svg>
  );
};

const MiniBarChart: React.FC<{
  series: KpiSeriesPoint[];
  colorKey: 'cyan' | 'teal' | 'warning' | 'danger';
}> = ({ series, colorKey }) => {
  const points = series.slice(-10);
  if (points.length === 0) return null;

  const vals = points.map((p) => Math.max(0, Number(p.value || 0)));
  const max = Math.max(...vals);
  if (max <= 0) return null;

  const width = 84;
  const height = 42;
  const gap = 2.5;
  const count = vals.length;
  const barW = Math.max(3, (width - gap * (count - 1)) / count);
  const palette = CHART_PALETTE[colorKey];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-[68px] sm:w-[76px] h-[40px] shrink-0"
      aria-hidden="true"
    >
      {vals.map((v, idx) => {
        const barH = Math.max(3, (v / max) * (height - 4));
        const x = idx * (barW + gap);
        const y = height - barH;
        const isLast = idx === count - 1;
        return (
          <rect
            key={idx}
            x={x}
            y={y}
            width={barW}
            height={barH}
            rx={1.5}
            fill={isLast ? palette.stroke : palette.muted}
          />
        );
      })}
    </svg>
  );
};

const MiniProgressRing: React.FC<{
  pct: number;
  label?: string;
  colorKey: 'cyan' | 'teal' | 'warning' | 'danger';
}> = ({ pct, label, colorKey }) => {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const size = 50;
  const r = 19;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  const palette = CHART_PALETTE[colorKey];

  return (
    <div className="relative w-[50px] h-[50px] shrink-0 flex items-center justify-center">
      <svg viewBox={`0 0 ${size} ${size}`} className="w-[50px] h-[50px] -rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--bg-inset)"
          strokeWidth="4.5"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={palette.stroke}
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="absolute text-[10px] font-mono font-semibold tabular-nums text-[var(--text-primary)]">
        {label ?? `${clamped}%`}
      </span>
    </div>
  );
};

const MiniProgressBar: React.FC<{
  pct: number;
  label?: string;
  colorKey: 'cyan' | 'teal' | 'warning' | 'danger';
}> = ({ pct, label, colorKey }) => {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const palette = CHART_PALETTE[colorKey];

  return (
    <div className="w-[68px] sm:w-[78px] shrink-0 space-y-1.5">
      <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
        <span className="text-[var(--text-secondary)] truncate">{label ?? 'Progress'}</span>
        <span className="text-[var(--text-primary)] font-semibold">{clamped}%</span>
      </div>
      <div className="h-2 w-full rounded-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{ width: `${clamped}%`, backgroundColor: palette.stroke }}
        />
      </div>
    </div>
  );
};

export function resolveCardIcon(
  title: string,
  explicitIcon?: React.ComponentType<{ className?: string }>
): React.ComponentType<{ className?: string }> {
  if (explicitIcon) return explicitIcon;
  const has = (...keywords: string[]) =>
    keywords.some((kw) => new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\w*\\b`, 'i').test(title));

  // Order matters: more specific / status-oriented concepts first.
  if (has('fail', 'error', 'incident', 'escalation', 'dead')) return AlertTriangle;
  if (has('approval', 'pending', 'review', 'awaiting')) return Clock;
  if (has('schedule', 'calendar', 'queue')) return Calendar;
  if (has('trending', 'topic', 'trend', 'momentum', 'news')) return TrendingUp;
  if (has('lead', 'prospect', 'pipeline', 'opportunity', 'qualified', 'intent')) return Target;
  if (has('health', 'score', 'security', 'verified')) return ShieldCheck;
  if (has('reach', 'impression', 'view')) return Eye;
  if (has('engagement', 'velocity', 'interaction')) return Activity;
  if (has('follower', 'audience', 'fan')) return Users;
  if (has('page', 'channel', 'account')) return Flag;
  if (has('incoming', 'comment', 'thread', 'inbox')) return MessageSquare;
  if (has('reply', 'replies', 'response')) return MessageCircle;
  if (has('share', 'shared')) return Share2;
  if (has('reaction', 'reactions')) return Heart;
  if (has('publish', 'sent', 'broadcast', 'post')) return Send;
  if (has('click', 'traffic', 'visit')) return MousePointerClick;
  if (has('token', 'cost', 'usd', 'budget', 'usage', 'quota', 'spend')) return Coins;
  if (has('latency', 'speed', 'duration', 'fast')) return Zap;
  if (has('model', 'ai', 'intelligence', 'director', 'strategy', 'campaign')) return Sparkles;
  if (has('call', 'calls')) return Coins;
  if (has('automation', 'rule', 'workflow', 'trigger', 'execution', 'job')) return Cpu;
  if (has('experiment', 'lab', 'variant', 'test')) return FlaskConical;
  if (has('conversion', 'rate', 'pct', 'ratio', 'share')) return Percent;
  if (has('insight', 'coverage')) return Eye;
  return BarChart2;
}

export const KpiCard: React.FC<KpiCardProps> = ({
  title,
  value,
  icon,
  unit,
  changePct,
  comparisonLabel,
  trendDirection,
  invertTrendColor = false,
  tone = 'default',
  visualization = 'none',
  series,
  progress,
  loading = false,
  empty = false,
  emptyMessage = 'No data yet',
  error = null,
  footer,
  onClick,
  chartColor,
  className = '',
}) => {
  if (loading) {
    return (
      <div
        className={`surface-card rounded-xl px-3.5 py-3 min-h-[106px] flex items-center justify-between gap-2.5 animate-pulse ${className}`}
      >
        <div className="flex-1 space-y-2.5">
          <div className="flex items-center gap-2">
            <div className="w-5 h-5 rounded-md bg-[var(--bg-elevated)]" />
            <div className="h-3 w-20 rounded bg-[var(--bg-elevated)]" />
          </div>
          <div className="h-6 w-20 rounded bg-[var(--bg-elevated)]" />
          <div className="h-2.5 w-28 rounded bg-[var(--bg-inset)]" />
        </div>
        <div className="w-[68px] h-[40px] rounded-lg bg-[var(--bg-inset)] shrink-0" />
      </div>
    );
  }

  const effectiveChartColor: 'cyan' | 'teal' | 'warning' | 'danger' =
    chartColor ??
    (tone === 'danger' ? 'danger' : tone === 'warning' ? 'warning' : tone === 'success' ? 'teal' : 'cyan');

  const CardIcon = resolveCardIcon(title, icon);

  const iconStyle = (() => {
    if (tone === 'danger' || effectiveChartColor === 'danger') {
      return {
        bg: 'bg-[var(--status-error-bg)]',
        border: 'border-[var(--status-error-border)]',
        text: 'text-[var(--status-error-text)]',
      };
    }
    if (tone === 'warning' || effectiveChartColor === 'warning') {
      return {
        bg: 'bg-[var(--status-warning-bg)]',
        border: 'border-[var(--status-warning-border)]',
        text: 'text-[var(--status-warning-text)]',
      };
    }
    if (tone === 'success' || effectiveChartColor === 'teal') {
      return {
        bg: 'bg-[rgba(32,184,173,0.14)]',
        border: 'border-[rgba(32,184,173,0.30)]',
        text: 'text-[var(--accent-teal)]',
      };
    }
    return {
      bg: 'bg-[var(--bg-selected)]',
      border: 'border-[var(--border-selected)]',
      text: 'text-[var(--accent-cyan)]',
    };
  })();

  const resolvedDirection: KpiTrendDirection | null =
    trendDirection ??
    (changePct !== null && changePct !== undefined
      ? changePct > 0
        ? 'up'
        : changePct < 0
          ? 'down'
          : 'neutral'
      : null);

  const trendColorClass = (() => {
    if (!resolvedDirection || resolvedDirection === 'neutral') return 'text-[var(--text-muted)]';
    const isPositiveOutcome = invertTrendColor ? resolvedDirection === 'down' : resolvedDirection === 'up';
    return isPositiveOutcome ? 'text-[var(--status-success-text)]' : 'text-[var(--status-error-text)]';
  })();

  const valueColorClass =
    tone === 'danger'
      ? 'text-[var(--status-error-text)]'
      : tone === 'warning'
        ? 'text-[var(--status-warning-text)]'
        : tone === 'success'
          ? 'text-[var(--status-success-text)]'
          : tone === 'accent'
            ? 'text-[var(--accent-cyan)]'
            : 'text-[var(--text-primary)]';

  const progressPct = (() => {
    if (!progress) return null;
    if (progress.max !== undefined) {
      if (progress.max <= 0) return null;
      return Math.max(0, Math.min(100, (progress.value / progress.max) * 100));
    }
    return Math.max(0, Math.min(100, progress.value));
  })();

  const renderGraphic = () => {
    if (error || empty) return null;
    if (visualization === 'sparkline' && series && series.length >= 2) {
      return <MiniSparkline series={series} colorKey={effectiveChartColor} />;
    }
    if (visualization === 'bar' && series && series.some((s) => Number(s.value || 0) > 0)) {
      return <MiniBarChart series={series} colorKey={effectiveChartColor} />;
    }
    if (visualization === 'ring' && progressPct !== null) {
      return <MiniProgressRing pct={progressPct} label={progress?.label} colorKey={effectiveChartColor} />;
    }
    if (visualization === 'progress' && progressPct !== null) {
      return <MiniProgressBar pct={progressPct} label={progress?.label} colorKey={effectiveChartColor} />;
    }
    return null;
  };

  const graphic = renderGraphic();

  const formattedValue = (() => {
    if (value === null || value === undefined) return '—';
    if (typeof value === 'number') return value.toLocaleString();
    return value;
  })();

  const content = (
    <div className="flex items-center justify-between gap-2.5 h-full w-full">
      <div className="min-w-0 flex-1 flex flex-col justify-between self-stretch gap-1.5">
        <div className="flex items-center justify-between gap-1.5 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${iconStyle.bg} border ${iconStyle.border}`}>
              <CardIcon className={`w-3 h-3 ${iconStyle.text}`} />
            </div>
            <span className="text-xs font-medium text-[var(--text-muted)] truncate">{title}</span>
          </div>
          {onClick && (
            <ArrowUpRight className="w-3.5 h-3.5 shrink-0 opacity-0 group-hover:opacity-100 text-[var(--accent-cyan)] transition-opacity" />
          )}
        </div>

        {error ? (
          <div className="flex items-center gap-1.5 text-xs text-[var(--status-error-text)]">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{error}</span>
          </div>
        ) : empty ? (
          <div className="text-xs text-[var(--text-muted)]">{emptyMessage}</div>
        ) : (
          <div className={`text-xl font-semibold leading-none tracking-tight tabular-nums ${valueColorClass}`}>
            <span>{formattedValue}</span>
            {unit && <span className="text-xs font-normal text-[var(--text-muted)] ml-1">{unit}</span>}
          </div>
        )}

        <div className="min-h-[16px] flex items-center gap-1.5 text-[11px] leading-tight min-w-0">
          {changePct !== null && changePct !== undefined && (
            <span className={`inline-flex items-center gap-0.5 font-mono font-medium tabular-nums shrink-0 ${trendColorClass}`}>
              {resolvedDirection === 'up' ? (
                <TrendingUp className="w-3 h-3" />
              ) : resolvedDirection === 'down' ? (
                <TrendingDown className="w-3 h-3" />
              ) : (
                <Minus className="w-3 h-3" />
              )}
              <span>{changePct > 0 ? `+${changePct}%` : `${changePct}%`}</span>
            </span>
          )}
          {comparisonLabel && <span className="text-[var(--text-muted)] truncate">{comparisonLabel}</span>}
          {!comparisonLabel && footer && <span className="text-[var(--text-muted)] truncate">{footer}</span>}
        </div>
        {comparisonLabel && footer && (
          <div className="text-[10px] text-[var(--text-muted)] truncate">{footer}</div>
        )}
      </div>

      {graphic && <div className="shrink-0 flex items-center justify-end">{graphic}</div>}
    </div>
  );

  const baseClass = `surface-card rounded-xl px-3.5 py-3 min-h-[106px] text-left w-full h-full ${className}`;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${baseClass} hover:border-[var(--border-selected)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer group`}
      >
        {content}
      </button>
    );
  }

  return <div className={baseClass}>{content}</div>;
};
