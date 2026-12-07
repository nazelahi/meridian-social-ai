import { Type } from '@google/genai';
import { getDb } from '../../db/database.ts';
import { getAIProvider } from '../geminiClient.ts';
import { parseJsonSafe } from '../../middleware/security.ts';

export async function runPageUnderstandingAgent(params: {
  workspaceId: string;
  pageId: string;
  userId?: string | null;
  model?: string;
}) {
  const db = getDb();

  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(params.pageId, params.workspaceId) as Record<string, any> | undefined;
  if (!page) throw new Error('Page not found in workspace');

  const profile = db
    .prepare('SELECT * FROM page_intelligence_profiles WHERE page_id = ? AND workspace_id = ?')
    .get(params.pageId, params.workspaceId) as Record<string, any> | undefined;

  const recentPosts = db
    .prepare(
      `SELECT headline, content_category, word_count, created_at
       FROM generated_content
       WHERE page_id = ? AND workspace_id = ? AND lifecycle_status = 'PUBLISHED'
       ORDER BY created_at DESC LIMIT 10`
    )
    .all(params.pageId, params.workspaceId) as Array<Record<string, unknown>>;

  const analytics = db
    .prepare(
      `SELECT metric_date, reach, impressions, engagement, link_clicks
       FROM page_analytics
       WHERE page_id = ? AND workspace_id = ?
       ORDER BY metric_date DESC LIMIT 14`
    )
    .all(params.pageId, params.workspaceId) as Array<Record<string, unknown>>;

  const ai = getAIProvider();
  const res = await ai.generateStructured<{
    niche: string;
    audienceSummary: string;
    brandVoice: string;
    preferredWritingStyle: string;
    successfulPatterns: string[];
    historicalPostsSummary: string;
  }>({
    workspaceId: params.workspaceId,
    userId: params.userId,
    pageId: params.pageId,
    agentName: 'page_understanding',
    model: params.model,
    systemInstruction:
      'You are the Page Understanding Agent. Analyze strictly the single provided Facebook Page data and refine its isolated Page Intelligence Profile. Never reference or blend data from other brands.',
    prompt: `Page Name: ${page.page_name}
Category: ${page.category}
Description: ${page.description}
Current Niche: ${profile?.niche || ''}
Current Audience: ${profile?.audience_summary || ''}
Current Voice: ${profile?.brand_voice || ''}
Categories: ${JSON.stringify(parseJsonSafe(profile?.content_categories_json, []))}
Recent Published Posts: ${JSON.stringify(recentPosts)}
Recent Analytics: ${JSON.stringify(analytics)}

Produce an updated, sharper intelligence profile for this Page.`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        niche: { type: Type.STRING },
        audienceSummary: { type: Type.STRING },
        brandVoice: { type: Type.STRING },
        preferredWritingStyle: { type: Type.STRING },
        successfulPatterns: { type: Type.ARRAY, items: { type: Type.STRING } },
        historicalPostsSummary: { type: Type.STRING },
      },
      required: [
        'niche',
        'audienceSummary',
        'brandVoice',
        'preferredWritingStyle',
        'successfulPatterns',
        'historicalPostsSummary',
      ],
    },
  });

  const out = res.parsed;
  db.prepare(
    `UPDATE page_intelligence_profiles
     SET niche = ?, audience_summary = ?, brand_voice = ?, preferred_writing_style = ?,
         successful_patterns_json = ?, historical_posts_summary = ?, updated_at = datetime('now')
     WHERE page_id = ? AND workspace_id = ?`
  ).run(
    out.niche,
    out.audienceSummary,
    out.brandVoice,
    out.preferredWritingStyle,
    JSON.stringify(out.successfulPatterns ?? []),
    out.historicalPostsSummary,
    params.pageId,
    params.workspaceId
  );

  return out;
}
