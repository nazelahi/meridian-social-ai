import React, { useId, useMemo, useState } from 'react';

export interface EngagementSeriesPoint {
  date?: string;
  metric_date?: string;
  reach: number;
  impressions?: number;
  engagement: number;
  linkClicks?: number;
  link_clicks?: number;
}

type ChartMode = 'reach_eng' | 'impressions_clicks' | 'bars';

function formatShortNumber(val: number): string {
  if (!Number.isFinite(val)) return '0';
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
  return Math.round(val).toLocaleString();
}

function formatAxisDate(raw: string): string {
  if (!raw) return '';
  const parts = raw.slice(0, 10).split('-');
  if (parts.length === 3) return `${parts[1]}/${parts[2]}`;
  return raw.slice(5);
}

export const EngagementChart: React.FC<{
  data: EngagementSeriesPoint[];
  height?: number;
  showControls?: boolean;
}> = ({ data, height = 260, showControls = true }) => {
  const gradReachId = useId();
  const gradTealId = useId();
  const [mode, setMode] = useState<ChartMode>('reach_eng');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const normalized = useMemo(
    () =>
      (data || []).map((d) => {
        const reach = Number(d.reach || 0);
        const impressions = Number(d.impressions || 0);
        const engagement = Number(d.engagement || 0);
        const clicks = Number(d.linkClicks ?? d.link_clicks ?? 0);
        const date = d.date || d.metric_date || '';
        const engRate = reach > 0 ? Number(((engagement / reach) * 100).toFixed(2)) : 0;
        return { date, reach, impressions, engagement, clicks, engRate };
      }),
    [data]
  );

  const summary = useMemo(() => {
    const totalReach = normalized.reduce((s, d) => s + d.reach, 0);
    const totalImpressions = normalized.reduce((s, d) => s + d.impressions, 0);
    const totalEngagement = normalized.reduce((s, d) => s + d.engagement, 0);
    const totalClicks = normalized.reduce((s, d) => s + d.clicks, 0);
    const avgEngRate = totalReach > 0 ? ((totalEngagement / totalReach) * 100).toFixed(2) : '0.00';
    let peak = normalized[0];
    for (const pt of normalized) {
      if (!peak || pt.reach + pt.engagement > peak.reach + peak.engagement) peak = pt;
    }
    return { totalReach, totalImpressions, totalEngagement, totalClicks, avgEngRate, peak };
  }, [normalized]);

  if (!normalized || normalized.length === 0) {
    return (
      <div className="h-[240px] flex flex-col items-center justify-center gap-2 text-sm text-[var(--text-muted)] border border-dashed border-[var(--border-default)] rounded-xl bg-[var(--bg-inset)] px-4 text-center">
        <svg viewBox="0 0 120 40" className="w-28 h-10 opacity-40" aria-hidden="true">
          <path
            d="M4 32 L24 22 L44 26 L68 12 L92 18 L116 6"
            fill="none"
            stroke="var(--accent-cyan)"
            strokeWidth="2"
            strokeDasharray="3 3"
          />
        </svg>
        <span>No analytics time-series available yet. Sync Meta Insights to populate this chart.</span>
      </div>
    );
  }

  const width = 820;
  const padL = 52;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const isImpMode = mode === 'impressions_clicks';
  const primaryValues = normalized.map((d) => (isImpMode ? Math.max(d.impressions, d.reach) : d.reach));
  const secondaryValues = normalized.map((d) => (isImpMode ? d.clicks : d.engagement));

  const maxPrimary = Math.max(...primaryValues, 100);
  const maxSecondary = Math.max(...secondaryValues, 10);
  // Keep secondary trend visually balanced on the shared plot height
  const secondaryScale = maxPrimary / Math.max(maxSecondary * 1.9, 1);

  const slotW = plotW / Math.max(normalized.length, 1);
  const xFor = (idx: number) =>
    normalized.length === 1
      ? padL + plotW / 2
      : mode === 'bars'
        ? padL + slotW * idx + slotW / 2
        : padL + (idx / (normalized.length - 1)) * plotW;

  const yForPrimary = (val: number) => padT + plotH - (val / maxPrimary) * plotH;
  const yForSecondary = (val: number) => padT + plotH - ((val * secondaryScale) / maxPrimary) * plotH;

  const primaryPath = normalized
    .map((_, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yForPrimary(primaryValues[i]).toFixed(1)}`)
    .join(' ');

  const areaPath = `${primaryPath} L ${xFor(normalized.length - 1).toFixed(1)} ${padT + plotH} L ${xFor(0).toFixed(1)} ${padT + plotH} Z`;

  const secondaryPath = normalized
    .map((_, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yForSecondary(secondaryValues[i]).toFixed(1)}`)
    .join(' ');

  const secAreaPath = `${secondaryPath} L ${xFor(normalized.length - 1).toFixed(1)} ${padT + plotH} L ${xFor(0).toFixed(1)} ${padT + plotH} Z`;

  const activePoint = hoverIdx !== null ? normalized[hoverIdx] : null;
  const activeX = hoverIdx !== null ? xFor(hoverIdx) : 0;

  return (
    <div className="space-y-4">
      {showControls && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs tabular-nums">
            <div>
              <span className="text-[var(--text-muted)]">Reach </span>
              <span className="font-semibold text-[var(--text-primary)]">{formatShortNumber(summary.totalReach)}</span>
            </div>
            <div>
              <span className="text-[var(--text-muted)]">Impressions </span>
              <span className="font-semibold text-[var(--text-primary)]">{formatShortNumber(summary.totalImpressions)}</span>
            </div>
            <div>
              <span className="text-[var(--text-muted)]">Engagement </span>
              <span className="font-semibold text-[var(--accent-cyan)]">{formatShortNumber(summary.totalEngagement)}</span>
            </div>
            <div>
              <span className="text-[var(--text-muted)]">Eng. Rate </span>
              <span className="font-mono font-semibold text-[var(--accent-teal)]">{summary.avgEngRate}%</span>
            </div>
            {summary.peak && (
              <div className="hidden sm:block">
                <span className="text-[var(--text-muted)]">Peak </span>
                <span className="font-mono text-[var(--text-secondary)]">{formatAxisDate(summary.peak.date)}</span>
              </div>
            )}
          </div>

          <div className="inline-flex items-center p-0.5 rounded-lg segmented-track text-[11px]" role="tablist" aria-label="Chart visualization mode">
            {[
              { id: 'reach_eng' as ChartMode, label: 'Reach & Eng.' },
              { id: 'impressions_clicks' as ChartMode, label: 'Impressions & Clicks' },
              { id: 'bars' as ChartMode, label: 'Daily Bars' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={mode === tab.id}
                onClick={() => setMode(tab.id)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  mode === tab.id ? 'segmented-item-active' : 'segmented-item-idle'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="relative w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[480px] h-auto select-none"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id={gradReachId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent-cyan)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--accent-cyan)" stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id={gradTealId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent-teal)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--accent-teal)" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal Gridlines & Y-Axis Labels */}
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const y = padT + plotH * (1 - frac);
            const val = Math.round(maxPrimary * frac);
            return (
              <g key={frac}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="var(--border-default)"
                  strokeOpacity={frac === 0 ? 0.9 : 0.45}
                  strokeDasharray={frac === 0 ? undefined : '3 3'}
                  strokeWidth="1"
                />
                <text
                  x={padL - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="var(--text-muted)"
                  fontSize="10"
                  style={{ fontFamily: 'JetBrains Mono, monospace' }}
                >
                  {formatShortNumber(val)}
                </text>
              </g>
            );
          })}

          {/* Hover Vertical Band */}
          {hoverIdx !== null && (
            <line
              x1={activeX}
              y1={padT}
              x2={activeX}
              y2={padT + plotH}
              stroke="var(--accent-cyan)"
              strokeOpacity="0.45"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          )}

          {mode === 'bars' ? (
            /* Grouped Daily Bars Mode */
            normalized.map((d, idx) => {
              const cx = xFor(idx);
              const pairW = Math.min(24, Math.max(8, slotW * 0.68));
              const singleW = Math.max(3, (pairW - 2) / 2);
              const h1 = Math.max(2, (primaryValues[idx] / maxPrimary) * plotH);
              const h2 = Math.max(2, ((secondaryValues[idx] * secondaryScale) / maxPrimary) * plotH);
              const isHover = hoverIdx === idx;
              return (
                <g key={idx}>
                  <rect
                    x={cx - pairW / 2}
                    y={padT + plotH - h1}
                    width={singleW}
                    height={h1}
                    rx={2}
                    fill="var(--accent-cyan)"
                    fillOpacity={isHover ? 1 : 0.78}
                  />
                  <rect
                    x={cx - pairW / 2 + singleW + 2}
                    y={padT + plotH - h2}
                    width={singleW}
                    height={h2}
                    rx={2}
                    fill="var(--accent-teal)"
                    fillOpacity={isHover ? 1 : 0.82}
                  />
                </g>
              );
            })
          ) : (
            /* Area + Line Mode (with subtle volume bars behind in Impressions mode) */
            <>
              {isImpMode &&
                normalized.map((d, idx) => {
                  const barW = Math.min(18, Math.max(4, plotW / normalized.length - 6));
                  const barH = Math.max(2, (primaryValues[idx] / maxPrimary) * plotH);
                  return (
                    <rect
                      key={`imp-bar-${idx}`}
                      x={xFor(idx) - barW / 2}
                      y={padT + plotH - barH}
                      width={barW}
                      height={barH}
                      rx={2}
                      fill="var(--accent-cyan)"
                      fillOpacity={hoverIdx === idx ? 0.36 : 0.16}
                    />
                  );
                })}
              {!isImpMode && <path d={areaPath} fill={`url(#${gradReachId})`} />}
              <path d={secAreaPath} fill={`url(#${gradTealId})`} />
              <path
                d={primaryPath}
                fill="none"
                stroke="var(--accent-cyan)"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={secondaryPath}
                fill="none"
                stroke="var(--accent-teal)"
                strokeWidth="2"
                strokeDasharray={isImpMode ? undefined : '5 3'}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          )}

          {/* Data Points & X-Axis Labels + Invisible Hover Hit Zones */}
          {normalized.map((d, idx) => {
            const cx = xFor(idx);
            const showLabel =
              normalized.length <= 8 || idx % Math.ceil(normalized.length / 7) === 0 || idx === normalized.length - 1;
            const isHover = hoverIdx === idx;
            const hitW = normalized.length === 1 ? plotW : plotW / normalized.length;

            return (
              <g key={idx}>
                {mode !== 'bars' && (
                  <>
                    <circle
                      cx={cx}
                      cy={yForPrimary(primaryValues[idx])}
                      r={isHover ? 5 : 3}
                      fill="var(--accent-cyan)"
                      stroke="var(--bg-card)"
                      strokeWidth={isHover ? 2 : 1}
                    />
                    <circle
                      cx={cx}
                      cy={yForSecondary(secondaryValues[idx])}
                      r={isHover ? 4.5 : 2.8}
                      fill="var(--accent-teal)"
                      stroke="var(--bg-card)"
                      strokeWidth={isHover ? 2 : 1}
                    />
                  </>
                )}

                {showLabel && (
                  <text
                    x={cx}
                    y={height - 10}
                    textAnchor="middle"
                    fill={isHover ? 'var(--text-primary)' : 'var(--text-muted)'}
                    fontWeight={isHover ? 600 : 400}
                    fontSize="10"
                    style={{ fontFamily: 'JetBrains Mono, monospace' }}
                  >
                    {formatAxisDate(d.date)}
                  </text>
                )}

                <rect
                  x={Math.max(padL, cx - hitW / 2)}
                  y={padT}
                  width={hitW}
                  height={plotH + padB}
                  fill="transparent"
                  className="cursor-crosshair"
                  onMouseEnter={() => setHoverIdx(idx)}
                />
              </g>
            );
          })}
        </svg>

        {/* Interactive Hover Readout Bar / Floating Tooltip */}
        {activePoint && hoverIdx !== null && (
          <div
            className="mt-2 px-3.5 py-2 rounded-xl bg-[var(--bg-inset)] border border-[var(--border-selected)] flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums"
            role="status"
            aria-live="polite"
          >
            <div className="font-mono font-semibold text-[var(--text-primary)]">{activePoint.date}</div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
              <span className="text-[var(--text-secondary)]">
                Reach <strong className="text-[var(--accent-cyan)] font-mono">{activePoint.reach.toLocaleString()}</strong>
              </span>
              <span className="text-[var(--text-secondary)]">
                Impressions <strong className="text-[var(--text-primary)] font-mono">{activePoint.impressions.toLocaleString()}</strong>
              </span>
              <span className="text-[var(--text-secondary)]">
                Engagement <strong className="text-[var(--accent-teal)] font-mono">{activePoint.engagement.toLocaleString()}</strong>
              </span>
              <span className="text-[var(--text-secondary)]">
                Link Clicks <strong className="text-[var(--text-primary)] font-mono">{activePoint.clicks.toLocaleString()}</strong>
              </span>
              <span className="text-[var(--text-secondary)]">
                Rate <strong className="text-[var(--text-primary)] font-mono">{activePoint.engRate}%</strong>
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-secondary)] px-1">
        <div className="flex items-center gap-6">
          <span className="flex items-center gap-2">
            <span className="w-3 h-1 rounded-full bg-[var(--accent-cyan)] inline-block" />
            {isImpMode ? 'Impressions' : 'Reach'}
          </span>
          <span className="flex items-center gap-2">
            <span
              className={`w-3 h-0.5 inline-block ${
                mode === 'reach_eng' ? 'border-t-2 border-dashed border-[var(--accent-teal)]' : 'h-1 rounded-full bg-[var(--accent-teal)]'
              }`}
            />
            {isImpMode ? 'Link Clicks (scaled)' : 'Engagement (scaled)'}
          </span>
        </div>
        <span className="text-[11px] text-[var(--text-muted)]">Hover points for daily breakdown</span>
      </div>
    </div>
  );
};
