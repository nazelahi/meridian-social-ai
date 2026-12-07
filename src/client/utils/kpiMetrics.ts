export interface KpiSeriesPoint {
  label?: string;
  value: number;
}

/**
 * Computes an honest period-over-period percentage change from real chronological data.
 * Returns null if fewer than 2 points exist or if the baseline period is 0.
 */
export function computeSeriesChangePct(series: KpiSeriesPoint[] | undefined | null): number | null {
  if (!series || series.length < 2) return null;

  if (series.length >= 4) {
    const mid = Math.floor(series.length / 2);
    const priorSlice = series.slice(0, mid);
    const recentSlice = series.slice(mid);
    const priorSum = priorSlice.reduce((acc, p) => acc + Number(p.value || 0), 0);
    const recentSum = recentSlice.reduce((acc, p) => acc + Number(p.value || 0), 0);
    const priorAvg = priorSum / priorSlice.length;
    const recentAvg = recentSum / recentSlice.length;
    if (priorAvg <= 0) return null;
    return Number((((recentAvg - priorAvg) / priorAvg) * 100).toFixed(1));
  }

  const prev = Number(series[series.length - 2]?.value ?? 0);
  const curr = Number(series[series.length - 1]?.value ?? 0);
  if (prev <= 0) return null;
  return Number((((curr - prev) / prev) * 100).toFixed(1));
}

export function computeRatioPct(value: number, max: number): number | null {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((value / max) * 100)));
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 100_000) return `${(value / 1_000).toFixed(0)}K`;
  return value.toLocaleString();
}
