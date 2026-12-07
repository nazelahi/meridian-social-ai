import { Type } from '@google/genai';
import { getDb } from '../../db/database.ts';
import { queueLocalChange } from '../../db/supabaseSync.ts';
import { getAIProvider } from '../geminiClient.ts';
import { generateId, wrapUntrustedData } from '../../security/crypto.ts';
import { parseJsonSafe } from '../../middleware/security.ts';
import { KnowledgeCategory } from '../../../shared/types.ts';

const VALID_KNOWLEDGE_CATEGORIES: KnowledgeCategory[] = [
  'brand_guideline',
  'product',
  'service',
  'pricing',
  'hours',
  'contact',
  'faq',
  'policy',
  'delivery',
  'promotion',
];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was', 'one', 'our',
  'out', 'day', 'get', 'has', 'him', 'his', 'how', 'its', 'may', 'new', 'now', 'old', 'see', 'two',
  'way', 'who', 'did', 'let', 'put', 'say', 'she', 'too', 'use', 'with', 'that', 'this', 'from',
  'they', 'have', 'been', 'will', 'what', 'when', 'make', 'like', 'time', 'just', 'know', 'take',
  'into', 'year', 'your', 'good', 'some', 'could', 'them', 'than', 'then', 'look', 'only', 'come',
  'over', 'think', 'also', 'back', 'after', 'work', 'first', 'well', 'even', 'want', 'because',
  'these', 'give', 'most', 'very', 'more', 'about', 'which', 'their', 'would', 'there', 'where',
]);

export interface PageKnowledgeRecord extends Record<string, any> {
  id: string;
  workspace_id: string;
  page_id: string;
  category: KnowledgeCategory;
  title: string;
  content: string;
  tags_json: string;
  source_reference: string;
  is_verified: number;
  version: number;
  expires_at: string | null;
  tags: string[];
  isExpired: boolean;
  isExpiringSoon: boolean;
}

export function listPageKnowledge(workspaceId: string, pageId: string, category?: string | null): PageKnowledgeRecord[] {
  const db = getDb();
  let sql = `
    SELECT * FROM page_knowledge_items
    WHERE workspace_id = ? AND page_id = ?
  `;
  const args: Array<string> = [workspaceId, pageId];
  if (category) {
    sql += ' AND category = ?';
    args.push(category);
  }
  sql += ' ORDER BY updated_at DESC, version DESC';
  const rows = db.prepare(sql).all(...args) as Array<Record<string, any>>;

  const nowMs = Date.now();
  return rows.map((r) => {
    const expiresMs = r.expires_at ? new Date(r.expires_at).getTime() : null;
    const isExpired = expiresMs !== null && !Number.isNaN(expiresMs) && expiresMs <= nowMs;
    const isExpiringSoon =
      expiresMs !== null && !Number.isNaN(expiresMs) && expiresMs > nowMs && expiresMs - nowMs <= 7 * 86_400_000;
    return {
      ...r,
      tags: parseJsonSafe<string[]>(r.tags_json, []),
      isExpired,
      isExpiringSoon,
    } as PageKnowledgeRecord;
  });
}

export function createPageKnowledgeItem(params: {
  workspaceId: string;
  pageId: string;
  userId?: string | null;
  category: KnowledgeCategory;
  title: string;
  content: string;
  tags?: string[];
  sourceReference?: string;
  isVerified?: boolean;
  expiresAt?: string | null;
}) {
  const db = getDb();
  const page = db
    .prepare('SELECT id FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(params.pageId, params.workspaceId);
  if (!page) throw new Error('Page not found in workspace');

  const category: KnowledgeCategory = VALID_KNOWLEDGE_CATEGORIES.includes(params.category)
    ? params.category
    : 'faq';
  const id = generateId('kb');

  db.prepare(
    `INSERT INTO page_knowledge_items (
      id, workspace_id, page_id, category, title, content, tags_json,
      source_reference, is_verified, version, expires_at, created_by_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    params.workspaceId,
    params.pageId,
    category,
    params.title.trim(),
    params.content.trim(),
    JSON.stringify(params.tags ?? []),
    (params.sourceReference ?? '').trim(),
    params.isVerified === false ? 0 : 1,
    params.expiresAt || null,
    params.userId ?? null
  );

  return { id, category, version: 1 };
}

export function updatePageKnowledgeItem(params: {
  workspaceId: string;
  itemId: string;
  userId?: string | null;
  title?: string;
  content?: string;
  category?: KnowledgeCategory;
  tags?: string[];
  sourceReference?: string;
  isVerified?: boolean;
  expiresAt?: string | null;
}) {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM page_knowledge_items WHERE id = ? AND workspace_id = ?')
    .get(params.itemId, params.workspaceId) as Record<string, any> | undefined;
  if (!existing) throw new Error('Knowledge item not found');

  const nextCategory =
    params.category && VALID_KNOWLEDGE_CATEGORIES.includes(params.category)
      ? params.category
      : (existing.category as KnowledgeCategory);

  const nextVersion = Number(existing.version || 1) + 1;
  db.prepare(
    `UPDATE page_knowledge_items
     SET category = ?,
         title = COALESCE(?, title),
         content = COALESCE(?, content),
         tags_json = COALESCE(?, tags_json),
         source_reference = COALESCE(?, source_reference),
         is_verified = COALESCE(?, is_verified),
         expires_at = ?,
         version = ?,
         previous_version_id = ?,
         updated_at = datetime('now')
     WHERE id = ? AND workspace_id = ?`
  ).run(
    nextVersion ? nextCategory : nextCategory,
    params.title !== undefined ? params.title.trim() : null,
    params.content !== undefined ? params.content.trim() : null,
    params.tags !== undefined ? JSON.stringify(params.tags) : null,
    params.sourceReference !== undefined ? params.sourceReference.trim() : null,
    params.isVerified === undefined ? null : params.isVerified ? 1 : 0,
    params.expiresAt !== undefined ? params.expiresAt : existing.expires_at,
    nextVersion,
    existing.id,
    existing.id,
    params.workspaceId
  );

  return { id: existing.id, version: nextVersion };
}

export function deletePageKnowledgeItem(workspaceId: string, itemId: string) {
  const db = getDb();
  const res = db
    .prepare('DELETE FROM page_knowledge_items WHERE id = ? AND workspace_id = ?')
    .run(itemId, workspaceId);
  return res.changes > 0;
}

export function ingestKnowledgeDocumentText(params: {
  workspaceId: string;
  pageId: string;
  userId?: string | null;
  documentTitle: string;
  rawText: string;
  defaultCategory?: KnowledgeCategory;
  sourceReference?: string;
}) {
  const sections = params.rawText
    .split(/\n{2,}|(?=^#{1,3}\s)/m)
    .map((s) => s.trim())
    .filter((s) => s.length >= 15);

  const chunks = sections.length > 0 ? sections.slice(0, 20) : [params.rawText.trim()].filter(Boolean);
  const createdIds: string[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const lines = chunk.split('\n').map((l) => l.trim()).filter(Boolean);
    const heading = lines[0]?.replace(/^#+\s*/, '').slice(0, 90) || `${params.documentTitle} (Part ${i + 1})`;
    const body = lines.length > 1 ? lines.slice(1).join('\n') : chunk;

    const lower = `${heading} ${body}`.toLowerCase();
    let category: KnowledgeCategory = params.defaultCategory ?? 'faq';
    if (/\b(price|pricing|\$|usd|cost|plan|fee|discount)\b/.test(lower)) category = 'pricing';
    else if (/\b(hours|open|closed|monday|weekend|schedule)\b/.test(lower)) category = 'hours';
    else if (/\b(shipping|delivery|dispatch|tracking|courier)\b/.test(lower)) category = 'delivery';
    else if (/\b(refund|return|warranty|policy|terms|privacy)\b/.test(lower)) category = 'policy';
    else if (/\b(phone|email|address|contact|support)\b/.test(lower)) category = 'contact';
    else if (/\b(promo|offer|sale|coupon)\b/.test(lower)) category = 'promotion';

    const created = createPageKnowledgeItem({
      workspaceId: params.workspaceId,
      pageId: params.pageId,
      userId: params.userId,
      category,
      title: heading,
      content: body,
      sourceReference: params.sourceReference || `Document: ${params.documentTitle}`,
      isVerified: true,
    });
    createdIds.push(created.id);
  }

  return { chunksCreated: createdIds.length, createdIds };
}

export function searchRelevantPageKnowledge(workspaceId: string, pageId: string, queryText: string, limit = 6) {
  const items = listPageKnowledge(workspaceId, pageId).filter((item) => item.is_verified && !item.isExpired);
  if (items.length === 0) return [];

  const qTokens = new Set(tokenizeNormalized(queryText));
  const scored = items.map((item) => {
    const hay = `${item.title} ${item.content} ${(item.tags || []).join(' ')} ${item.category}`.toLowerCase();
    const itemTokens = tokenizeNormalized(hay);
    let overlap = 0;
    for (const tok of qTokens) {
      if (itemTokens.includes(tok) || hay.includes(tok)) overlap += 1;
    }
    return { item, score: overlap };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.filter((s) => s.score > 0).slice(0, limit).map((s) => s.item);
  return top.length > 0 ? top : items.slice(0, Math.min(3, limit));
}

export function tokenizeNormalized(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function buildShingles(tokens: string[], k = 3): Set<string> {
  const set = new Set<string>();
  if (tokens.length < k) {
    for (const t of tokens) set.add(t);
    return set;
  }
  for (let i = 0; i <= tokens.length - k; i++) {
    set.add(tokens.slice(i, i + k).join(' '));
  }
  return set;
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function checkAndIndexContentFreshness(params: {
  workspaceId: string;
  pageId: string;
  contentId: string;
  headline: string;
  bodyText: string;
  hashtags?: string[];
}) {
  const db = getDb();
  const fullText = `${params.headline} ${params.bodyText} ${(params.hashtags || []).join(' ')}`;
  const tokens = tokenizeNormalized(fullText);
  const tokenSet = new Set(tokens);
  const shingleSet = buildShingles(tokens, 3);

  const candidates = db
    .prepare(
      `SELECT id, page_id, headline, body_text, hashtags_json
       FROM generated_content
       WHERE workspace_id = ? AND id != ? AND lifecycle_status != 'REJECTED' AND lifecycle_status != 'CANCELLED'
       ORDER BY created_at DESC LIMIT 60`
    )
    .all(params.workspaceId, params.contentId) as Array<Record<string, any>>;

  let maxScore = 0;
  let similarContentId: string | null = null;
  let similarPageId: string | null = null;
  let similarHeadline = '';

  for (const cand of candidates) {
    const candText = `${cand.headline} ${cand.body_text} ${parseJsonSafe<string[]>(cand.hashtags_json, []).join(' ')}`;
    const candTokens = tokenizeNormalized(candText);
    const tokSim = jaccardSimilarity(tokenSet, new Set(candTokens));
    const shingSim = jaccardSimilarity(shingleSet, buildShingles(candTokens, 3));
    const combined = Math.round((tokSim * 0.55 + shingSim * 0.45) * 100);
    if (combined > maxScore) {
      maxScore = combined;
      similarContentId = cand.id;
      similarPageId = cand.page_id;
      similarHeadline = cand.headline;
    }
  }

  let warning = '';
  if (maxScore >= 55) {
    const scopeLabel = similarPageId === params.pageId ? 'this Page' : 'another Page in your workspace';
    warning = `High similarity (${maxScore}%) detected against "${similarHeadline}" on ${scopeLabel}. Consider refreshing the hook or angle.`;
  } else if (maxScore >= 35) {
    warning = `Moderate topic overlap (${maxScore}%) with "${similarHeadline}".`;
  }

  db.prepare(
    `INSERT INTO content_freshness_index (
      id, workspace_id, page_id, content_id, normalized_tokens_json,
      max_similarity_score, similar_content_id, similar_page_id, freshness_warning, checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(content_id) DO UPDATE SET
      normalized_tokens_json = excluded.normalized_tokens_json,
      max_similarity_score = excluded.max_similarity_score,
      similar_content_id = excluded.similar_content_id,
      similar_page_id = excluded.similar_page_id,
      freshness_warning = excluded.freshness_warning,
      checked_at = datetime('now')`
  ).run(
    generateId('cfi'),
    params.workspaceId,
    params.pageId,
    params.contentId,
    JSON.stringify(tokens.slice(0, 80)),
    maxScore,
    similarContentId,
    similarPageId,
    warning
  );

  return {
    contentId: params.contentId,
    maxSimilarityScore: maxScore,
    similarContentId,
    similarPageId,
    similarHeadline: similarHeadline || null,
    isDuplicateRisk: maxScore >= 55,
    warning,
  };
}

export async function localizeExistingContent(params: {
  workspaceId: string;
  userId?: string | null;
  contentId: string;
  targetLanguage: string;
  targetRegion?: string;
  culturalNotes?: string;
  createCopy?: boolean;
}) {
  const db = getDb();
  const original = db
    .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
    .get(params.contentId, params.workspaceId) as Record<string, any> | undefined;
  if (!original) throw new Error('Content item not found');

  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(original.page_id, params.workspaceId) as Record<string, any>;

  const ai = getAIProvider();
  const res = await ai.generateStructured<{
    headline: string;
    bodyText: string;
    shortCaption: string;
    callToAction: string;
    hashtags: string[];
    localizationNotes: string;
  }>({
    workspaceId: params.workspaceId,
    userId: params.userId,
    pageId: original.page_id,
    agentName: 'localization',
    systemInstruction: `You are a Native Marketing Localization Specialist.
Adapt the Facebook post into ${params.targetLanguage}${params.targetRegion ? ` for ${params.targetRegion}` : ''}.
STRICT RULES:
1. Preserve all product names, brand names, prices, dates, percentages, and factual claims with 100% fidelity.
2. Adapt idioms, tone, and calls to action naturally for local readers—do NOT produce stiff word-for-word translation.
3. Preserve roughly the same depth and paragraph structure.`,
    prompt: `Page: ${page.page_name}
Cultural / Regional Guidance: ${params.culturalNotes || 'Natural native phrasing'}
Original Headline: ${wrapUntrustedData('headline', original.headline)}
Original Body: ${wrapUntrustedData('body', original.body_text)}
Original Short Caption: ${original.short_caption}
Original CTA: ${original.call_to_action}
Original Hashtags: ${original.hashtags_json}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        headline: { type: Type.STRING },
        bodyText: { type: Type.STRING },
        shortCaption: { type: Type.STRING },
        callToAction: { type: Type.STRING },
        hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
        localizationNotes: { type: Type.STRING },
      },
      required: ['headline', 'bodyText', 'shortCaption', 'callToAction', 'hashtags', 'localizationNotes'],
    },
  });

  const loc = res.parsed;
  const wordCount = loc.bodyText.trim().split(/\s+/).filter(Boolean).length;

  if (params.createCopy !== false) {
    const newId = generateId('cnt');
    db.prepare(
      `INSERT INTO generated_content (
        id, workspace_id, page_id, topic_id, headline, body_text, word_count,
        short_caption, hashtags_json, call_to_action, thumbnail_concept, image_prompt,
        source_references_json, content_category, recommended_publish_time,
        language, tone, confidence_score, sensitivity_flags_json,
        requires_approval, approval_reason, lifecycle_status, idempotency_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'REVIEW', ?)`
    ).run(
      newId,
      params.workspaceId,
      original.page_id,
      original.topic_id,
      loc.headline.trim(),
      loc.bodyText.trim(),
      wordCount,
      loc.shortCaption.trim(),
      JSON.stringify(loc.hashtags ?? []),
      loc.callToAction.trim(),
      original.thumbnail_concept,
      original.image_prompt,
      original.source_references_json,
      original.content_category,
      original.recommended_publish_time,
      params.targetLanguage,
      original.tone,
      original.confidence_score,
      original.sensitivity_flags_json,
      `Localized to ${params.targetLanguage}${params.targetRegion ? ` (${params.targetRegion})` : ''} — awaiting operator review`,
      generateId('pubidem')
    );

    queueLocalChange({ workspaceId: params.workspaceId, tableName: 'generated_content', recordId: newId, operation: 'INSERT' });

    const freshness = checkAndIndexContentFreshness({
      workspaceId: params.workspaceId,
      pageId: original.page_id,
      contentId: newId,
      headline: loc.headline,
      bodyText: loc.bodyText,
      hashtags: loc.hashtags,
    });

    return { contentId: newId, wordCount, localized: loc, freshness };
  }

  return { contentId: original.id, wordCount, localized: loc };
}
