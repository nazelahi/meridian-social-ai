import { Type } from '@google/genai';
import { getDb } from '../../db/database.ts';
import { getAIProvider } from '../geminiClient.ts';
import { generateId } from '../../security/crypto.ts';

interface StrategyPayload {
  executiveSummary: string;
  bestPerformingTopics: string[];
  underperformingTopics: string[];
  recommendations: Array<{
    area: 'schedule' | 'topics' | 'writing_style' | 'thumbnails' | 'frequency';
    recommendation: string;
    evidence: string;
    proposedValue: string;
  }>;
}

export function runAnalyticsSummary(workspaceId: string, pageId: string) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM page_analytics
       WHERE workspace_id = ? AND page_id = ?
       ORDER BY metric_date DESC LIMIT 30`
    )
    .all(workspaceId, pageId) as Array<Record<string, any>>;

  const totals = rows.reduce(
    (acc, r) => ({
      reach: acc.reach + (r.reach || 0),
      impressions: acc.impressions + (r.impressions || 0),
      engagement: acc.engagement + (r.engagement || 0),
      reactions: acc.reactions + (r.reactions || 0),
      comments: acc.comments + (r.comments_count || 0),
      shares: acc.shares + (r.shares || 0),
      linkClicks: acc.linkClicks + (r.link_clicks || 0),
      followerGrowth: acc.followerGrowth + (r.follower_growth || 0),
    }),
    { reach: 0, impressions: 0, engagement: 0, reactions: 0, comments: 0, shares: 0, linkClicks: 0, followerGrowth: 0 }
  );

  const categoryPerformance = db
    .prepare(
      `SELECT gc.content_category as category, COUNT(*) as postCount, AVG(gc.word_count) as avgWordCount
       FROM generated_content gc
       WHERE gc.workspace_id = ? AND gc.page_id = ? AND gc.lifecycle_status = 'PUBLISHED'
       GROUP BY gc.content_category`
    )
    .all(workspaceId, pageId) as Array<Record<string, unknown>>;

  return {
    daysTracked: rows.length,
    totals,
    engagementRate: totals.reach > 0 ? Number(((totals.engagement / totals.reach) * 100).toFixed(2)) : 0,
    dailySeries: [...rows].reverse(),
    categoryPerformance,
  };
}

export async function runStrategyLearningAgent(params: {
  workspaceId: string;
  userId?: string | null;
  pageId: string;
  model?: string;
}) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(params.pageId, params.workspaceId) as Record<string, any> | undefined;
  if (!page) throw new Error('Page not found');

  const profile = db
    .prepare('SELECT * FROM page_intelligence_profiles WHERE page_id = ?')
    .get(params.pageId) as Record<string, any> | undefined;

  const schedule = db
    .prepare('SELECT * FROM publishing_schedules WHERE page_id = ?')
    .get(params.pageId) as Record<string, any> | undefined;

  const analytics = runAnalyticsSummary(params.workspaceId, params.pageId);

  const publishedPosts = db
    .prepare(
      `SELECT gc.headline, gc.content_category, gc.word_count, gc.tone, pp.published_at
       FROM published_posts pp
       JOIN generated_content gc ON gc.id = pp.content_id
       WHERE pp.workspace_id = ? AND pp.page_id = ?
       ORDER BY pp.published_at DESC LIMIT 20`
    )
    .all(params.workspaceId, params.pageId);

  const leadsSummary = db
    .prepare(
      `SELECT lead_category, COUNT(*) as count
       FROM leads WHERE workspace_id = ? AND page_id = ?
       GROUP BY lead_category`
    )
    .all(params.workspaceId, params.pageId);

  const ai = getAIProvider();
  const res = await ai.generateStructured<StrategyPayload>({
    workspaceId: params.workspaceId,
    userId: params.userId,
    pageId: params.pageId,
    agentName: 'strategy_learning',
    model: params.model,
    systemInstruction: `You are the Strategy & Learning Agent for "${page.page_name}".
Base every recommendation strictly on the provided metrics, published post history, and lead conversions.
Do not invent numbers. Recommend adjustments for schedule, topics, writing style, thumbnails, or frequency without changing permissions or bypassing approvals.`,
    prompt: `Page: ${page.page_name} (${page.category})
Current Profile: ${JSON.stringify(profile)}
Current Schedule: ${JSON.stringify(schedule)}
30-Day Analytics Summary: ${JSON.stringify(analytics.totals)} (Engagement Rate: ${analytics.engagementRate}%)
Recent Published Posts: ${JSON.stringify(publishedPosts)}
Leads Breakdown: ${JSON.stringify(leadsSummary)}

Generate a weekly evidence-based Strategy Report.`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        executiveSummary: { type: Type.STRING },
        bestPerformingTopics: { type: Type.ARRAY, items: { type: Type.STRING } },
        underperformingTopics: { type: Type.ARRAY, items: { type: Type.STRING } },
        recommendations: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              area: { type: Type.STRING },
              recommendation: { type: Type.STRING },
              evidence: { type: Type.STRING },
              proposedValue: { type: Type.STRING },
            },
            required: ['area', 'recommendation', 'evidence', 'proposedValue'],
          },
        },
      },
      required: ['executiveSummary', 'bestPerformingTopics', 'underperformingTopics', 'recommendations'],
    },
  });

  const latestVersionRow = db
    .prepare('SELECT COALESCE(MAX(version), 0) as maxVer FROM ai_strategy_reports WHERE page_id = ?')
    .get(params.pageId) as { maxVer: number };
  const nextVersion = (latestVersionRow?.maxVer ?? 0) + 1;

  const periodEnd = new Date().toISOString().slice(0, 10);
  const periodStart = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const reportId = generateId('str');

  db.prepare(
    `INSERT INTO ai_strategy_reports (
      id, workspace_id, page_id, version, period_start, period_end,
      executive_summary, best_topics_json, poor_topics_json, recommendations_json,
      evidence_snapshot_json, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PROPOSED')`
  ).run(
    reportId,
    params.workspaceId,
    params.pageId,
    nextVersion,
    periodStart,
    periodEnd,
    res.parsed.executiveSummary,
    JSON.stringify(res.parsed.bestPerformingTopics ?? []),
    JSON.stringify(res.parsed.underperformingTopics ?? []),
    JSON.stringify(res.parsed.recommendations ?? []),
    JSON.stringify({
      totals: analytics.totals,
      engagementRate: analytics.engagementRate,
      previousProfile: {
        brandVoice: profile?.brand_voice,
        postingFrequency: profile?.posting_frequency_per_day,
      },
    })
  );

  return {
    id: reportId,
    version: nextVersion,
    ...res.parsed,
  };
}
