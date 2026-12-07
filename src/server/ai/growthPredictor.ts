import { randomUUID } from 'crypto';
import { getDb } from '../db/database.ts';

const MIN_DATA_POINTS = 14;

interface DailyPoint {
  metric_date: string;
  engagement: number;
  impressions: number;
  followers_total: number;
  follower_growth: number;
}

/** Ordinary least-squares slope/intercept over evenly-spaced daily points. */
function linearTrend(points: number[]): { slope: number; intercept: number; r2: number } | null {
  const n = points.length;
  if (n < 3) return null;
  const xs = points.map((_, i) => i);
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = points.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = points[i] - my;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
  }
  if (sxx === 0) return { slope: 0, intercept: my, r2: 0 };
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const r2 = syy === 0 ? 0 : (sxy * sxy) / (sxx * syy);
  return { slope, intercept, r2 };
}

export interface GrowthForecast {
  status: 'OK' | 'INSUFFICIENT_DATA';
  dataPoints: number;
  periodDays: number;
  engagementTrend: { dailyChange: number; forecastNext7: number[]; confidence: 'low' | 'medium' | 'high' } | null;
  followerTrend: { dailyChange: number; forecastNext30: number; confidence: 'low' | 'medium' | 'high' } | null;
  assumptions: string[];
  disclaimer: string;
}

/** Deterministic forecast from page_analytics — never fabricates missing metrics. */
export function buildGrowthForecast(workspaceId: string, pageId: string, horizonDays = 30): GrowthForecast {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT metric_date, COALESCE(engagement,0) AS engagement, COALESCE(impressions,0) AS impressions,
              COALESCE(followers_total,0) AS followers_total, COALESCE(follower_growth,0) AS follower_growth
       FROM page_analytics WHERE workspace_id = ? AND page_id = ?
       ORDER BY metric_date ASC LIMIT 120`
    )
    .all(workspaceId, pageId) as unknown as DailyPoint[];

  const disclaimer =
    'Estimate only — based on a simple linear trend of synced Page Insights. Not a guarantee; actual results depend on content, audience and platform changes.';

  if (rows.length < MIN_DATA_POINTS) {
    return {
      status: 'INSUFFICIENT_DATA',
      dataPoints: rows.length,
      periodDays: rows.length,
      engagementTrend: null,
      followerTrend: null,
      assumptions: [`Need at least ${MIN_DATA_POINTS} days of synced Page Insights; found ${rows.length}. Run "Sync Insights" on the Page first.`],
      disclaimer,
    };
  }

  // Engagement per day (use engagement metric; fall back to impressions if all zero)
  const engSeries = rows.map((r) => (r.engagement > 0 ? r.engagement : r.impressions));
  const engTrend = linearTrend(engSeries);
  const folSeries = rows.map((r) => r.followers_total);
  const folTrend = linearTrend(folSeries);

  const confidenceFor = (r2: number, n: number): 'low' | 'medium' | 'high' =>
    r2 >= 0.6 && n >= 30 ? 'high' : r2 >= 0.3 && n >= 21 ? 'medium' : 'low';

  const horizon = Math.min(Math.max(horizonDays, 7), 30);
  const lastEng = engSeries[engSeries.length - 1];
  const lastFol = folSeries[folSeries.length - 1];

  const forecast: GrowthForecast = {
    status: 'OK',
    dataPoints: rows.length,
    periodDays: rows.length,
    engagementTrend: engTrend
      ? {
          dailyChange: Math.round(engTrend.slope * 100) / 100,
          forecastNext7: Array.from({ length: 7 }, (_, i) =>
            Math.max(0, Math.round((engTrend.intercept + engTrend.slope * (engSeries.length + i)) * 10) / 10)
          ),
          confidence: confidenceFor(engTrend.r2, rows.length),
        }
      : null,
    followerTrend:
      folTrend && lastFol > 0
        ? {
            dailyChange: Math.round(folTrend.slope * 100) / 100,
            forecastNext30: Math.max(0, Math.round((lastFol + folTrend.slope * horizon) * 10) / 10),
            confidence: confidenceFor(folTrend.r2, rows.length),
          }
        : null,
    assumptions: [
      'Linear trend extrapolation — assumes recent trajectory continues.',
      'Engagement uses Page Insights engagement metric; falls back to impressions when engagement is zero.',
      `Based on ${rows.length} daily observations ending ${rows[rows.length - 1].metric_date}.`,
    ],
    disclaimer,
  };

  db.prepare(
    `INSERT INTO growth_forecasts (id, workspace_id, page_id, horizon_days, data_points, forecast_json, status)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    randomUUID(), workspaceId, pageId, horizon,
    rows.length, JSON.stringify(forecast), forecast.status
  );

  return forecast;
}

export function listGrowthForecasts(workspaceId: string, pageId: string, limit = 10) {
  return getDb()
    .prepare(`SELECT * FROM growth_forecasts WHERE workspace_id = ? AND page_id = ? ORDER BY created_at DESC LIMIT ?`)
    .all(workspaceId, pageId, limit);
}
