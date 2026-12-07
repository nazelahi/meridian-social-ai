import React from 'react';

interface SeriesPoint {
  date?: string;
  metric_date?: string;
  reach: number;
  engagement: number;
  linkClicks?: number;
  link_clicks?: number;
}

export const EngagementChart: React.FC<{ data: SeriesPoint[]; height?: number }> = ({
  data,
  height = 220,
}) => {
  if (!data || data.length === 0) {
    return (
      <div className="h-[220px] flex items-center justify-center text-sm text-[var(--text-muted)] border border-dashed border-[var(--border-default)] rounded-xl bg-[var(--bg-inset)] px-4 text-center">
        No analytics time-series available yet. Sync Meta Insights to populate this chart.
      </div>
    );
  }

  const width = 760;
  const padL = 48;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxReach = Math.max(...data.map((d) => d.reach || 0), 100);
  const maxEng = Math.max(...data.map((d) => d.engagement || 0), 10);

  const xFor = (idx: number) =>
    data.length === 1 ? padL + plotW / 2 : padL + (idx / (data.length - 1)) * plotW;

  const yReach = (val: number) => padT + plotH - (val / maxReach) * plotH;
  const yEng = (val: number) => padT + plotH - (val / maxReach) * plotH;

  const reachPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yReach(d.reach || 0).toFixed(1)}`)
    .join(' ');

  const areaPath = `${reachPath} L ${xFor(data.length - 1).toFixed(1)} ${padT + plotH} L ${xFor(0).toFixed(
    1
  )} ${padT + plotH} Z`;

  // Scale engagement by ratio so both trends remain visually legible
  const engScale = maxReach / Math.max(maxEng * 2.2, 1);
  const engPath = data
    .map(
      (d, i) =>
        `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yEng((d.engagement || 0) * engScale).toFixed(1)}`
    )
    .join(' ');

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[460px] h-auto">
        <defs>
          <linearGradient id="reachFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#45D9E0" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#45D9E0" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const y = padT + plotH * (1 - frac);
          const val = Math.round(maxReach * frac);
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#304750" strokeOpacity="0.7" strokeWidth="1" />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                fill="#94B0B7"
                fontSize="10"
                style={{ fontFamily: 'JetBrains Mono, monospace' }}
              >
                {val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}
              </text>
            </g>
          );
        })}

        <path d={areaPath} fill="url(#reachFill)" />
        <path d={reachPath} fill="none" stroke="#45D9E0" strokeWidth="2.2" strokeLinecap="round" />
        <path d={engPath} fill="none" stroke="#20B8AD" strokeWidth="2" strokeDasharray="4 3" strokeLinecap="round" />

        {data.map((d, idx) => {
          const label = (d.date || d.metric_date || '').slice(5);
          const showLabel = data.length <= 8 || idx % Math.ceil(data.length / 7) === 0 || idx === data.length - 1;
          return (
            <g key={idx}>
              <circle cx={xFor(idx)} cy={yReach(d.reach || 0)} r="3.2" fill="#45D9E0" />
              <circle cx={xFor(idx)} cy={yEng((d.engagement || 0) * engScale)} r="3" fill="#20B8AD" />
              {showLabel && (
                <text
                  x={xFor(idx)}
                  y={height - 10}
                  textAnchor="middle"
                  fill="#94B0B7"
                  fontSize="10"
                  style={{ fontFamily: 'JetBrains Mono, monospace' }}
                >
                  {label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="flex items-center gap-6 text-xs text-[var(--text-secondary)] mt-2 pl-2">
        <span className="flex items-center gap-2">
          <span className="w-3 h-0.5 bg-[#45D9E0] inline-block" /> Reach (actual)
        </span>
        <span className="flex items-center gap-2">
          <span className="w-3 h-0.5 inline-block border-t-2 border-dashed border-[#20B8AD]" /> Engagement trend
        </span>
      </div>
    </div>
  );
};
