import { Type } from '@google/genai';
import { getDb } from '../../db/database.ts';
import { getAIProvider } from '../geminiClient.ts';
import { generateId } from '../../security/crypto.ts';
import { parseJsonSafe } from '../../middleware/security.ts';

// ---- 1. INSPECTABLE LEARNING FEEDBACK PROVENANCE ----
// Records operator edits, approvals, rejections, and reply corrections cleanly.
// Never claims weights were retrained; updates inspectable Page preference memory safely.
export function recordLearningFeedback(params: {
  workspaceId: string;
  pageId: string;
  feedbackType: 'POST_EDIT' | 'POST_APPROVAL' | 'POST_REJECTION' | 'REPLY_CORRECTION' | 'CAMPAIGN_OUTCOME';
  referenceId?: string | null;
  actorUserId?: string | null;
  originalExcerpt?: string;
  correctedExcerpt?: string;
  extractedPreference: string;
  applyPatternToProfile?: boolean;
}) {
  const db = getDb();
  const id = generateId('lfb');

  db.prepare(
    `INSERT INTO learning_feedback (
      id, workspace_id, page_id, feedback_type, reference_id, actor_user_id,
      original_excerpt, corrected_excerpt, extracted_preference, applied_to_profile
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.workspaceId,
    params.pageId,
    params.feedbackType,
    params.referenceId ?? null,
    params.actorUserId ?? null,
    (params.originalExcerpt ?? '').slice(0, 400),
    (params.correctedExcerpt ?? '').slice(0, 400),
    params.extractedPreference.trim(),
    params.applyPatternToProfile !== false ? 1 : 0
  );

  // Safely append concise rule to page_intelligence_profiles.successful_patterns_json
  // without overriding sensitive approval/compliance rules.
  if (params.applyPatternToProfile !== false) {
    const profile = db
      .prepare('SELECT successful_patterns_json FROM page_intelligence_profiles WHERE page_id = ?')
      .get(params.pageId) as { successful_patterns_json: string } | undefined;

    if (profile) {
      const patterns = parseJsonSafe<string[]>(profile.successful_patterns_json, []);
      const pref = `[${params.feedbackType}] ${params.extractedPreference.trim()}`;
      const next = [pref, ...patterns.filter((p) => p !== pref)].slice(0, 15);
      db.prepare("UPDATE page_intelligence_profiles SET successful_patterns_json = ?, updated_at = datetime('now') WHERE page_id = ?").run(
        JSON.stringify(next),
        params.pageId
      );
    }
  }

  return { id, recorded: true };
}

export function getPageLearningProfile(workspaceId: string, pageId: string) {
  const db = getDb();
  const profile = db
    .prepare('SELECT * FROM page_intelligence_profiles WHERE workspace_id = ? AND page_id = ?')
    .get(workspaceId, pageId) as Record<string, any> | undefined;
  const feedback = db
    .prepare(
      `SELECT lf.*, u.full_name as actor_name
       FROM learning_feedback lf
       LEFT JOIN users u ON u.id = lf.actor_user_id
       WHERE lf.workspace_id = ? AND lf.page_id = ?
       ORDER BY lf.created_at DESC LIMIT 30`
    )
    .all(workspaceId, pageId);
  return {
    profile,
    learnedPatterns: parseJsonSafe<string[]>(profile?.successful_patterns_json, []),
    feedbackHistory: feedback,
  };
}

// ---- 2. ROOT CAUSE ANALYTICS & RECOMMENDATION OUTCOME TRACKING ----
export async function analyzeAnalyticsRootCause(
  workspaceId: string,
  pageId: string,
  userId?: string | null
) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(pageId, workspaceId) as Record<string, any> | undefined;
  if (!page) throw new Error('Page not found');

  const daily = db
    .prepare('SELECT * FROM page_analytics WHERE page_id = ? ORDER BY metric_date DESC LIMIT 14')
    .all(pageId) as Array<Record<string, any>>;

  const recentPosts = db
    .prepare(
      `SELECT gc.id, gc.headline, gc.content_category, gc.word_count, gc.lifecycle_status, gc.created_at,
              cfi.max_similarity_score
       FROM generated_content gc
       LEFT JOIN content_freshness_index cfi ON cfi.content_id = gc.id
       WHERE gc.page_id = ?
       ORDER BY gc.created_at DESC LIMIT 12`
    )
    .all(pageId) as Array<Record<string, any>>;

  const commentStats = db
    .prepare(
      `SELECT sentiment, COUNT(*) as cnt
       FROM comments WHERE page_id = ?
       GROUP BY sentiment`
    )
    .all(pageId);

  const ai = getAIProvider();
  const res = await ai.generateStructured<{
    headlineDiagnosis: string;
    observedFacts: string[];
    possibleExplanations: Array<{ hypothesis: string; confidence: 'high' | 'medium' | 'low'; evidence: string }>;
    recommendations: Array<{ recommendation: string; expectedImpactNote: string }>;
  }>({
    workspaceId,
    userId,
    pageId,
    agentName: 'root_cause_analytics',
    systemInstruction: `You are a Principal Social Media Analytics Diagnostician for "${page.page_name}".
STRICT EPISTEMIC RULES:
1. Clearly separate Observed Facts (numbers present in the telemetry) from Possible Explanations (hypotheses about Meta algorithm, topic mix, timing, repetition, or sentiment).
2. State confidence level honestly; if sample history is sparse, note that explicitly.`,
    prompt: `14-Day Telemetry (${daily.length} rows): ${JSON.stringify(daily)}
Recent Content & Similarity: ${JSON.stringify(recentPosts)}
Comment Sentiment Mix: ${JSON.stringify(commentStats)}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        headlineDiagnosis: { type: Type.STRING },
        observedFacts: { type: Type.ARRAY, items: { type: Type.STRING } },
        possibleExplanations: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              hypothesis: { type: Type.STRING },
              confidence: { type: Type.STRING },
              evidence: { type: Type.STRING },
            },
            required: ['hypothesis', 'confidence', 'evidence'],
          },
        },
        recommendations: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              recommendation: { type: Type.STRING },
              expectedImpactNote: { type: Type.STRING },
            },
            required: ['recommendation', 'expectedImpactNote'],
          },
        },
      },
      required: ['headlineDiagnosis', 'observedFacts', 'possibleExplanations', 'recommendations'],
    },
  });

  // Persist recommendations into recommendation_tracking for long-term accountability
  const baselineMetric = daily.length > 0 ? Number(daily[0].engagement || 0) : 0;
  const trackedIds: string[] = [];
  for (const rec of res.parsed.recommendations || []) {
    const id = generateId('rec');
    db.prepare(
      `INSERT INTO recommendation_tracking (
        id, workspace_id, page_id, source_type, recommendation_text, supporting_evidence, baseline_metric
      ) VALUES (?, ?, ?, 'ROOT_CAUSE_ANALYSIS', ?, ?, ?)`
    ).run(id, workspaceId, pageId, rec.recommendation, rec.expectedImpactNote, baselineMetric);
    trackedIds.push(id);
  }

  return { ...res.parsed, trackedRecommendationIds: trackedIds };
}

export function listRecommendationTracking(workspaceId: string, pageId?: string | null) {
  const db = getDb();
  let sql = `
    SELECT rt.*, fp.page_name
    FROM recommendation_tracking rt
    LEFT JOIN facebook_pages fp ON fp.id = rt.page_id
    WHERE rt.workspace_id = ?
  `;
  const args: string[] = [workspaceId];
  if (pageId) {
    sql += ' AND rt.page_id = ?';
    args.push(pageId);
  }
  sql += ' ORDER BY rt.created_at DESC LIMIT 50';
  return db.prepare(sql).all(...args);
}
