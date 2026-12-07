import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/database.ts';
import { generateId } from '../security/crypto.ts';
import { parseJsonSafe } from '../middleware/security.ts';

export type DuplicateStatus =
  | 'UNIQUE'
  | 'EXACT_DUPLICATE'
  | 'HIGHLY_SIMILAR'
  | 'POSSIBLY_SIMILAR'
  | 'MEDIA_DUPLICATE'
  | 'CROSS_PAGE_DUPLICATE'
  | 'SCHEDULED_DUPLICATE';

export interface DuplicateMatch {
  contentId: string;
  pageId: string | null;
  pageTitle?: string | null;
  headline?: string | null;
  contentType?: string | null;
  originalDate?: string | null;
  externalPostId?: string | null;
  similarityScore: number;
  detectionType: string;
}

export interface DuplicateCheckResult {
  contentId: string | null;
  status: DuplicateStatus;
  similarityScore: number;
  matchedContentId: string | null;
  matchedPageId: string | null;
  matchedPageName: string | null;
  originalDate: string | null;
  contentType: string | null;
  reason: string;
  recommendedAction: string;
  matches: DuplicateMatch[];
  checkedAt: string;
  // Capability honesty flags
  methodsUsed: string[];
}

const STOP_WORDS = new Set(
  'the a an and or but of to in on for with at by from as is are was were be been it its this that these those you your we our they their he she his her i me my not no do does did have has had will would can could should about into over after before between under again further then once here there when where why how all any both each few more most other some such only own same so than too very just also'.split(' ')
);

export function normalizeTextForDuplicate(text: string): string {
  let t = String(text || '');
  // Unicode normalization (NFC) for consistent comparison
  try { t = t.normalize('NFC'); } catch { /* keep */ }
  // URL normalization: strip tracking params, lowercase host
  t = t.replace(/https?:\/\/[^\s]+/g, (url) => {
    try {
      const u = new URL(url);
      // drop common tracking params
      for (const p of ['utm_source','utm_medium','utm_campaign','utm_term','utm_content','fbclid','gclid']) {
        u.searchParams.delete(p);
      }
      return `${u.protocol}//${u.host.toLowerCase()}${u.pathname}${u.search}`;
    } catch {
      return url.toLowerCase();
    }
  });
  // Case normalization (lowercase) - appropriate for captions
  t = t.toLowerCase();
  // Whitespace normalization
  t = t.replace(/\s+/g, ' ').trim();
  // Hashtag normalization: #Foo -> #foo (already lowercased), collapse spaces inside
  t = t.replace(/#(\w+)/g, (_, w) => `#${w}`);
  // Punctuation normalization: collapse repeated punctuation
  t = t.replace(/[!?.]{2,}/g, (m) => m[0]);
  // Remove zero-width / control chars
  t = t.replace(/[\u200B-\u200D\uFEFF]/g, '');
  return t;
}

export function computeTextHash(text: string): string {
  return createHash('sha256').update(normalizeTextForDuplicate(text), 'utf8').digest('hex');
}

function tokenize(text: string): Set<string> {
  const norm = normalizeTextForDuplicate(text);
  return new Set(
    norm
      .replace(/[^a-z0-9#\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2 && !STOP_WORDS.has(t))
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

function shingles(tokens: string[], k = 3): Set<string> {
  const set = new Set<string>();
  if (tokens.length < k) { for (const t of tokens) set.add(t); return set; }
  for (let i = 0; i <= tokens.length - k; i++) set.add(tokens.slice(i, i + k).join(' '));
  return set;
}

export function computeImageFileHash(filePath: string): string | null {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const buf = fs.readFileSync(filePath);
    return createHash('sha256').update(buf).digest('hex');
  } catch {
    return null;
  }
}

export interface DuplicateCheckParams {
  workspaceId: string;
  pageId: string;
  contentId?: string | null;
  text: string;
  mediaUrl?: string | null;
  mediaFilePath?: string | null;
  scheduledFor?: string | null;
  contentType?: string | null;
  crossPage?: boolean;
  // thresholds (percent)
  exactThreshold?: number; // default 95
  highThreshold?: number; // default 80
  possibleThreshold?: number; // default 55
}

export function checkDuplicateContent(params: DuplicateCheckParams): DuplicateCheckResult {
  const db = getDb();
  const methodsUsed: string[] = ['exact_text_hash', 'token_shingle_similarity'];
  const now = new Date().toISOString();

  const text = params.text || '';
  const normalizedHash = computeTextHash(text);
  const candTokens = tokenize(text);
  const candShingles = shingles(Array.from(candTokens));

  let resolvedMediaPath = params.mediaFilePath ?? null;
  if (!resolvedMediaPath && params.mediaUrl && params.mediaUrl.startsWith('/api/media/')) {
    const fname = path.basename(params.mediaUrl.slice('/api/media/'.length));
    if (fname) {
      resolvedMediaPath = path.join(path.resolve(process.cwd(), 'data', 'media'), fname);
    }
  }
  const candidateMediaHash = resolvedMediaPath ? computeImageFileHash(resolvedMediaPath) : null;
  if (candidateMediaHash) methodsUsed.push('image_file_hash');

  // Gather candidate content across workspace (drafts, scheduled, published)
  const rows = db
    .prepare(
      `SELECT gc.id, gc.page_id, gc.headline, gc.body_text, gc.hashtags_json, gc.content_category, gc.lifecycle_status, gc.scheduled_for, gc.created_at,
              fp.page_name
       FROM generated_content gc
       LEFT JOIN facebook_pages fp ON fp.id = gc.page_id
       WHERE gc.workspace_id = ? AND (? IS NULL OR gc.id != ?)
       ORDER BY gc.created_at DESC LIMIT 200`
    )
    .all(params.workspaceId, params.contentId ?? null, params.contentId ?? null) as Array<Record<string, any>>;

  // media rows for exact media hash
  let mediaMatches: Array<Record<string, any>> = [];
  if (candidateMediaHash) {
    mediaMatches = db
      .prepare(
        `SELECT gm.content_id, gm.media_url, gc.page_id, gc.headline, gc.created_at, fp.page_name
         FROM generated_media gm
         JOIN generated_content gc ON gc.id = gm.content_id
         LEFT JOIN facebook_pages fp ON fp.id = gc.page_id
         WHERE gm.workspace_id = ? AND gm.is_selected = 1`
      )
      .all(params.workspaceId) as Array<Record<string, any>>;
  }

  const matches: DuplicateMatch[] = [];
  let bestScore = 0;
  let bestMatch: Record<string, any> | null = null;
  let bestType = 'text_similarity';
  let mediaDup = false;
  let scheduledDup = false;
  let crossPage = false;

  const highThreshold = params.highThreshold ?? 80;
  const possibleThreshold = params.possibleThreshold ?? 55;

  for (const r of rows) {
    const candText = `${r.headline || ''} ${r.body_text || ''} ${parseJsonSafe<string[]>(r.hashtags_json, []).join(' ')}`;
    const rHash = computeTextHash(candText);
    // exact hash match
    const exact = rHash === normalizedHash && text.trim().length > 0;
    let score = 0;
    if (exact) {
      score = 100;
    } else {
      const rTokens = tokenize(candText);
      const tokSim = jaccard(candTokens, rTokens);
      const shingSim = jaccard(candShingles, shingles(Array.from(rTokens)));
      score = Math.round((tokSim * 0.55 + shingSim * 0.45) * 100);
    }

    const samePage = r.page_id === params.pageId;
    const isScheduled = r.lifecycle_status === 'SCHEDULED' || r.lifecycle_status === 'PUBLISHING';

    if (score >= possibleThreshold || exact) {
      matches.push({
        contentId: r.id,
        pageId: r.page_id,
        pageTitle: r.page_name,
        headline: r.headline,
        contentType: r.content_category || 'post',
        originalDate: r.published_at || r.scheduled_for || r.created_at,
        similarityScore: score,
        detectionType: exact ? 'exact_text' : 'semantic_similarity',
      });
      if (score > bestScore) {
        bestScore = score;
        bestMatch = r;
        bestType = exact ? 'exact_text' : 'semantic_similarity';
      }
      if (!samePage && r.page_id !== params.pageId) crossPage = true;
      if (isScheduled && params.scheduledFor) scheduledDup = true;
    }
  }

  // Media exact hash match
  if (candidateMediaHash) {
    for (const m of mediaMatches) {
      // compute hash of media file if local
      let mHash: string | null = null;
      const url = m.media_url as string;
      if (url && url.startsWith('/api/media/')) {
        // resolve via mediaStore path convention
        const fname = url.replace('/api/media/', '');
        const mediaDir = path.resolve(process.cwd(), 'data', 'media');
        const full = path.join(mediaDir, fname);
        mHash = computeImageFileHash(full);
      }
      if (mHash && mHash === candidateMediaHash && m.content_id !== params.contentId) {
        mediaDup = true;
        matches.push({
          contentId: m.content_id,
          pageId: m.page_id,
          pageTitle: m.page_name,
          headline: m.headline,
          contentType: 'media',
          originalDate: m.created_at,
          similarityScore: 100,
          detectionType: 'media_exact_hash',
        });
        if (100 > bestScore) { bestScore = 100; bestMatch = m; bestType = 'media_exact_hash'; }
      }
    }
  }

  // Scheduled duplicate: same normalized text already scheduled
  // Re-check scheduled duplicates using full text hash
  const scheduledFull = db
    .prepare(
      `SELECT gc.id, gc.page_id, gc.headline, gc.body_text, gc.hashtags_json, gc.scheduled_for, fp.page_name
       FROM generated_content gc LEFT JOIN facebook_pages fp ON fp.id = gc.page_id
       WHERE gc.workspace_id = ? AND gc.lifecycle_status IN ('SCHEDULED','PUBLISHING') AND (? IS NULL OR gc.id != ?)`
    )
    .all(params.workspaceId, params.contentId ?? null, params.contentId ?? null) as Array<Record<string, any>>;
  for (const s of scheduledFull) {
    const sText = `${s.headline || ''} ${s.body_text || ''} ${parseJsonSafe<string[]>(s.hashtags_json, []).join(' ')}`;
    if (computeTextHash(sText) === normalizedHash && text.trim().length > 0) {
      scheduledDup = true;
      // ensure in matches
      if (!matches.find((m) => m.contentId === s.id)) {
        matches.push({
          contentId: s.id,
          pageId: s.page_id,
          pageTitle: s.page_name,
          headline: s.headline,
          contentType: 'scheduled_post',
          originalDate: s.scheduled_for,
          similarityScore: 100,
          detectionType: 'scheduled_duplicate',
        });
      }
    }
  }

  // Determine status
  let status: DuplicateStatus = 'UNIQUE';
  const exactDup = bestScore >= 98 && bestType === 'exact_text';
  const samePage = bestMatch ? bestMatch.page_id === params.pageId : true;

  if (scheduledDup) status = 'SCHEDULED_DUPLICATE';
  else if (mediaDup && !exactDup) status = 'MEDIA_DUPLICATE';
  else if (exactDup) status = samePage ? 'EXACT_DUPLICATE' : 'CROSS_PAGE_DUPLICATE';
  else if (bestScore >= highThreshold) status = samePage ? 'HIGHLY_SIMILAR' : 'CROSS_PAGE_DUPLICATE';
  else if (bestScore >= possibleThreshold) status = 'POSSIBLY_SIMILAR';
  else if (crossPage && matches.length > 0 && bestScore >= possibleThreshold) status = 'CROSS_PAGE_DUPLICATE';

  // Cross-page override: if best match on different page and score high
  if (bestMatch && bestMatch.page_id !== params.pageId && bestScore >= highThreshold && status !== 'SCHEDULED_DUPLICATE' && status !== 'MEDIA_DUPLICATE') {
    status = 'CROSS_PAGE_DUPLICATE';
  }

  let reason = '';
  let recommendedAction = '';
  switch (status) {
    case 'UNIQUE':
      reason = 'No duplicate or highly similar content detected.';
      recommendedAction = 'Safe to proceed.';
      break;
    case 'EXACT_DUPLICATE':
      reason = 'Identical caption detected on the same Page.';
      recommendedAction = 'Block publishing. Edit content or confirm intentional repost.';
      break;
    case 'HIGHLY_SIMILAR':
      reason = `Highly similar content (${bestScore}% overlap) on the same Page.`;
      recommendedAction = 'Review before publishing. Revise hook/angle or confirm repost.';
      break;
    case 'POSSIBLY_SIMILAR':
      reason = `Possible similarity (${bestScore}% overlap) detected.`;
      recommendedAction = 'Show warning; consider editing.';
      break;
    case 'MEDIA_DUPLICATE':
      reason = 'The same media file is reused in another post.';
      recommendedAction = 'Warn; replace media or confirm reuse.';
      break;
    case 'CROSS_PAGE_DUPLICATE':
      reason = `Content closely matches a post on another Page (${bestScore}% overlap).`;
      recommendedAction = 'Warn and allow explicit confirmation for cross-posting.';
      break;
    case 'SCHEDULED_DUPLICATE':
      reason = 'An identical post is already scheduled.';
      recommendedAction = 'Block; cancel or reschedule the duplicate.';
      break;
  }

  const matched = bestMatch;
  const result: DuplicateCheckResult = {
    contentId: params.contentId ?? null,
    status,
    similarityScore: bestScore,
    matchedContentId: matched ? matched.id : null,
    matchedPageId: matched ? matched.page_id : null,
    matchedPageName: matched ? (matched.page_name ?? null) : null,
    originalDate: matched ? (matched.published_at || matched.scheduled_for || matched.created_at || null) : null,
    contentType: matched ? (matched.content_category || 'post') : (params.contentType ?? null),
    reason,
    recommendedAction,
    matches,
    checkedAt: now,
    methodsUsed,
  };

  // Persist fingerprint + result
  try {
    if (params.contentId) {
      db.prepare(
        `INSERT INTO content_fingerprints (id, content_id, page_id, normalized_text_hash, semantic_fingerprint, image_fingerprint, video_fingerprint, content_type, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(content_id) DO UPDATE SET
           normalized_text_hash = excluded.normalized_text_hash,
           semantic_fingerprint = excluded.semantic_fingerprint,
           image_fingerprint = excluded.image_fingerprint,
           content_type = excluded.content_type`
      ).run(
        generateId('cfp'),
        params.contentId,
        params.pageId,
        normalizedHash,
        JSON.stringify(Array.from(candTokens).slice(0, 60)),
        candidateMediaHash,
        null,
        params.contentType ?? 'post'
      );
    }
  } catch (e) {
    // table may not exist yet; ignore
  }

  try {
    db.prepare(
      `INSERT INTO duplicate_check_results (id, content_id, matched_content_id, matched_page_id, detection_type, similarity_score, decision, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    ).run(
      generateId('dcr'),
      params.contentId ?? 'adhoc',
      result.matchedContentId,
      result.matchedPageId,
      bestType,
      result.similarityScore,
      result.status
    );
  } catch (e) {
    // ignore
  }

  return result;
}

// Idempotency helper for publishing
export function checkPublishingIdempotency(jobId: string, key: string): { exists: boolean; status: string | null; externalPostId: string | null } {
  const db = getDb();
  try {
    const row = db
      .prepare('SELECT status, external_post_id FROM publishing_idempotency WHERE publishing_job_id = ? OR idempotency_key = ?')
      .get(jobId, key) as { status?: string; external_post_id?: string } | undefined;
    if (row) return { exists: true, status: row.status ?? null, externalPostId: row.external_post_id ?? null };
  } catch { /* table may not exist */ }
  return { exists: false, status: null, externalPostId: null };
}

export function recordPublishingIdempotency(params: { jobId: string; key: string; status: string; externalPostId?: string | null }) {
  const db = getDb();
  try {
    db.prepare(
      `INSERT INTO publishing_idempotency (id, publishing_job_id, idempotency_key, status, external_post_id, last_attempt_at, created_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))
       ON CONFLICT(idempotency_key) DO UPDATE SET status = excluded.status, external_post_id = COALESCE(excluded.external_post_id, external_post_id), last_attempt_at = datetime('now')`
    ).run(generateId('pidem'), params.jobId, params.key, params.status, params.externalPostId ?? null);
  } catch { /* ignore */ }
}
