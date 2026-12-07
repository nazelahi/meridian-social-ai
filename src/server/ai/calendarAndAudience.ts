import { randomUUID } from 'crypto';
import { Type } from '@google/genai';
import { getDb } from '../db/database';
import { getAIProvider } from './geminiClient.ts';

const CALENDAR_CATEGORIES = [
  'educational', 'promotional', 'informational', 'engagement',
  'community', 'seasonal', 'product', 'storytelling', 'brand_awareness',
];

interface CalendarEntryPlan {
  dayOffset: number;
  category: string;
  topic: string;
  objective: string;
  hook: string;
}

/** Generate a 7-day content calendar for a page using the routed AI provider. */
export async function generateWeeklyCalendar(
  workspaceId: string,
  pageId: string,
  weekStart: string // YYYY-MM-DD
): Promise<number> {
  const db = getDb();
  const page = db.prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?').get(pageId, workspaceId) as
    | { page_name: string; niche: string; category: string; posting_frequency_per_day?: number }
    | undefined;
  if (!page) throw new Error('Page not found');

  const profile = db
    .prepare('SELECT * FROM page_intelligence_profiles WHERE page_id = ? AND workspace_id = ?')
    .get(pageId, workspaceId) as Record<string, unknown> | undefined;

  const opportunities = db
    .prepare(
      `SELECT title, evidence_summary AS description FROM business_opportunities
       WHERE workspace_id = ? AND page_id = ? ORDER BY confidence_score DESC LIMIT 8`
    )
    .all(workspaceId, pageId) as Array<{ title: string; description: string }>;

  const result = await getAIProvider().generateStructured<{ entries: CalendarEntryPlan[]}>({
    workspaceId,
    agentName: 'content_generation',
    systemInstruction:
      'You are an AI Content Calendar Director. Output ONLY valid JSON. ' +
      'Distribute categories across the week — never repeat the same category on consecutive days. ' +
      'Ground every topic in the provided brand profile and opportunities. No fabricated metrics or events.',
    prompt: `Create a 7-day Facebook content calendar for "${page.page_name}" starting ${weekStart}.
Niche: ${page.niche || page.category}
Brand voice: ${profile?.brand_voice || 'professional'}
Audience: ${profile?.audience_summary || 'general followers'}
Topics to avoid: ${(profile?.topics_to_avoid_json as string) || '[]'}
Top opportunities: ${JSON.stringify(opportunities)}

Return JSON: {"entries":[{"dayOffset":0,"category":"educational","topic":"...","objective":"awareness","hook":"opening line"}]} — exactly 7 entries, dayOffset 0-6.`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        entries: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              dayOffset: { type: Type.NUMBER },
              category: { type: Type.STRING },
              topic: { type: Type.STRING },
              objective: { type: Type.STRING },
              hook: { type: Type.STRING },
            },
            required: ['dayOffset', 'category', 'topic'],
          },
        },
      },
      required: ['entries'],
    },
    timeoutMs: 120_000,
  });

  const entries = Array.isArray(result.parsed?.entries) ? result.parsed.entries : [];
  const insert = db.prepare(
    `INSERT INTO content_calendar_entries (id, workspace_id, page_id, entry_date, category, topic, objective, hook, status, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PLANNED', 'AI')`
  );
  db.exec('BEGIN');
  try {
    // Clear existing AI-planned entries for this week before regenerating
    db.prepare(
      `DELETE FROM content_calendar_entries WHERE page_id = ? AND entry_date >= ? AND entry_date <= date(?, '+6 days') AND source = 'AI'`
    ).run(pageId, weekStart, weekStart);
    for (const e of entries.slice(0, 7)) {
      const day = Number(e.dayOffset);
      if (!Number.isFinite(day) || day < 0 || day > 6) continue;
      const category = CALENDAR_CATEGORIES.includes(String(e.category)) ? String(e.category) : 'educational';
      const date = new Date(Date.parse(`${weekStart}T00:00:00Z`) + day * 86_400_000).toISOString().slice(0, 10);
      insert.run(randomUUID(), workspaceId, pageId, date, category, String(e.topic || ''), String(e.objective || ''), String(e.hook || ''));
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return entries.length;
}

/** Build a deterministic audience snapshot from real DB data — no fabricated metrics. */
export function buildAudienceSnapshot(workspaceId: string, pageId: string): string {
  const db = getDb();
  const periodEnd = new Date().toISOString().slice(0, 10);
  const periodStart = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);

  const comments = db
    .prepare(
      `SELECT sentiment, intent, COUNT(*) AS n FROM comments
       WHERE workspace_id = ? AND page_id = ? AND received_at >= ? GROUP BY sentiment, intent`
    )
    .all(workspaceId, pageId, periodStart) as Array<{ sentiment: string; intent: string; n: number }>;

  const leads = db
    .prepare(
      `SELECT priority, COUNT(*) AS n FROM leads
       WHERE workspace_id = ? AND page_id = ? AND created_at >= ? GROUP BY priority`
    )
    .all(workspaceId, pageId, periodStart) as Array<{ priority: string; n: number }>;

  const posts = db
    .prepare(
      `SELECT COUNT(*) AS n FROM published_posts WHERE workspace_id = ? AND page_id = ? AND created_at >= ?`
    )
    .get(workspaceId, pageId, periodStart) as { n: number };

  const unanswered = db
    .prepare(
      `SELECT COUNT(*) AS n FROM comments c
       WHERE c.workspace_id = ? AND c.page_id = ? AND c.received_at >= ? AND c.needs_reply = 1`
    )
    .get(workspaceId, pageId, periodStart) as { n: number };

  const metrics = {
    periodDays: 30,
    commentsTotal: comments.reduce((s, r) => s + r.n, 0),
    leadsTotal: leads.reduce((s, r) => s + r.n, 0),
    postsPublished: posts?.n || 0,
    avgEngagementPerPost: null, // per-post engagement is not stored locally; only Page Insights aggregates exist
    unansweredComments: unanswered?.n || 0,
  };

  const segments = [
    { name: 'question_askers', count: comments.filter((c) => /question|inquiry/i.test(c.intent || '')).reduce((s, c) => s + c.n, 0), basis: 'comment intent classification' },
    { name: 'product_interested', count: leads.filter((l) => /HIGH|MEDIUM/i.test(l.priority || '')).reduce((s, l) => s + l.n, 0), basis: 'lead classification' },
    { name: 'positive_feedback', count: comments.filter((c) => /positive/i.test(c.sentiment || '')).reduce((s, c) => s + c.n, 0), basis: 'sentiment classification' },
    { name: 'negative_feedback', count: comments.filter((c) => /negative/i.test(c.sentiment || '')).reduce((s, c) => s + c.n, 0), basis: 'sentiment classification' },
  ].filter((s) => s.count > 0);

  const insights: string[] = [];
  if ((metrics.unansweredComments || 0) > 10) insights.push(`${metrics.unansweredComments} comments still need replies — prioritize inbox.`);
  if ((metrics.leadsTotal || 0) > 0) insights.push(`${metrics.leadsTotal} leads detected in the last 30 days.`);
  if ((metrics.avgEngagementPerPost || 0) === 0 && metrics.postsPublished > 0) insights.push('Engagement metrics unavailable — Meta insights may need additional permissions.');

  const id = randomUUID();
  db.prepare(
    `INSERT INTO audience_snapshots (id, workspace_id, page_id, period_start, period_end, metrics_json, segments_json, insights_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, workspaceId, pageId, periodStart, periodEnd, JSON.stringify(metrics), JSON.stringify(segments), JSON.stringify(insights));
  return id;
}
