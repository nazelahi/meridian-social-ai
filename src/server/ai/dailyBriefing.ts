import { randomUUID } from 'crypto';
import { Type } from '@google/genai';
import { getDb } from '../db/database.ts';
import { getAIProvider } from './geminiClient.ts';

function yesterdayRange(): { start: string; end: string } {
  const end = new Date();
  const start = new Date(end.getTime() - 24 * 60 * 60 * 1000);
  const fmt = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');
  return { start: fmt(start), end: fmt(end) };
}

/** Build a daily marketing briefing from real DB data + one AI summary call. */
export async function generateDailyBriefing(
  workspaceId: string,
  pageId?: string | null
): Promise<{ id: string; date: string }> {
  const db = getDb();
  const { start, end } = yesterdayRange();
  const dateKey = end.slice(0, 10);

  const pageFilter = pageId ? 'AND page_id = ?' : '';
  const pageFilterPP = pageId ? 'AND pp.page_id = ?' : '';
  const pageFilterGC = pageId ? 'AND gc.page_id = ?' : '';
  const params = pageId ? [workspaceId, pageId] : [workspaceId];

  const published = db
    .prepare(
      `SELECT pp.id, fp.page_name, c.headline, pp.published_at
       FROM published_posts pp
       JOIN facebook_pages fp ON fp.id = pp.page_id
       LEFT JOIN generated_content c ON c.id = pp.content_id
       WHERE pp.workspace_id = ? ${pageFilterPP} AND pp.published_at >= ? AND pp.published_at <= ?
       ORDER BY pp.published_at DESC LIMIT 10`
    )
    .all(...params, start, end) as Array<Record<string, unknown>>;

  const comments = db
    .prepare(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN needs_reply = 1 THEN 1 ELSE 0 END) AS unanswered
       FROM comments WHERE workspace_id = ? ${pageFilter} AND received_at >= ? AND received_at <= ?`
    )
    .get(...params, start, end) as { n: number; unanswered: number | null };

  const leads = db
    .prepare(
      `SELECT COUNT(*) AS n FROM leads WHERE workspace_id = ? ${pageFilter} AND created_at >= ? AND created_at <= ?`
    )
    .get(...params, start, end) as { n: number };

  const pendingApprovals = db
    .prepare(
      `SELECT COUNT(*) AS n FROM generated_content gc
       JOIN facebook_pages fp ON fp.id = gc.page_id
       WHERE gc.workspace_id = ? ${pageFilterGC} AND gc.lifecycle_status = 'REVIEW'`
    )
    .get(...params) as { n: number };

  const scheduled = db
    .prepare(
      `SELECT COUNT(*) AS n FROM generated_content gc
       WHERE gc.workspace_id = ? ${pageFilterGC} AND gc.lifecycle_status = 'SCHEDULED'`
    )
    .get(...params) as { n: number };

  const anomalies = db
    .prepare(
      `SELECT title, severity FROM proactive_notifications
       WHERE workspace_id = ? ${pageFilter} AND created_at >= ? ORDER BY created_at DESC LIMIT 5`
    )
    .all(...params, start) as Array<{ title: string; severity: string }>;

  const data = {
    period: `${start} → ${end}`,
    publishedPosts: published,
    comments: { total: comments?.n || 0, unanswered: comments?.unanswered || 0 },
    newLeads: leads?.n || 0,
    pendingApprovals: pendingApprovals?.n || 0,
    scheduledPosts: scheduled?.n || 0,
    alerts: anomalies,
  };

  const ai = getAIProvider();
  const result = await ai.generateStructured<{
    summary: string;
    highlights: string[];
    recommendedActions: string[];
    warnings: string[];
  }>({
    workspaceId,
    agentName: 'marketing_director',
    systemInstruction:
      'You are a daily marketing briefing writer. Use ONLY the provided data — never invent metrics, posts, or events. ' +
      'Clearly separate observed facts from recommendations. Be concise.',
    prompt: `Write a daily marketing briefing from this real data:\n${JSON.stringify(data, null, 2)}\n\nReturn JSON: {"summary":"2-3 sentence overview","highlights":["key facts"],"recommendedActions":["today's priorities"],"warnings":["risks/blocks, empty if none"]}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
        recommendedActions: { type: Type.ARRAY, items: { type: Type.STRING } },
        warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['summary', 'highlights', 'recommendedActions', 'warnings'],
    },
    timeoutMs: 90_000,
  });

  const parsed = result.parsed || { summary: '', highlights: [], recommendedActions: [], warnings: [] };
  const id = randomUUID();
  db.prepare(
    `INSERT INTO daily_briefings (id, workspace_id, page_id, briefing_date, summary_text, payload_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, page_id, briefing_date) DO UPDATE SET summary_text = excluded.summary_text, payload_json = excluded.payload_json`
  ).run(id, workspaceId, pageId || null, dateKey, String(parsed.summary || ''), JSON.stringify({ ...parsed, data }));

  return { id, date: dateKey };
}

export function listBriefings(workspaceId: string, pageId?: string | null, limit = 14) {
  const db = getDb();
  if (pageId) {
    return db
      .prepare(`SELECT * FROM daily_briefings WHERE workspace_id = ? AND (page_id = ? OR page_id IS NULL) ORDER BY briefing_date DESC LIMIT ?`)
      .all(workspaceId, pageId, limit);
  }
  return db
    .prepare(`SELECT * FROM daily_briefings WHERE workspace_id = ? AND page_id IS NULL ORDER BY briefing_date DESC LIMIT ?`)
    .all(workspaceId, limit);
}
