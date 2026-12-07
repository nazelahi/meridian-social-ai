import fs from 'node:fs';
import { getDb } from '../db/database.ts';
import {
  ContentOrigin,
  ContentPageOverrideDTO,
  ContentPageTargetDTO,
  META_MEDIA_LIMITS,
  MediaAttachmentDTO,
  PostFormat,
  PostLifecycleStatus,
} from '../../shared/types.ts';
import { generateId, validateExternalUrl } from '../security/crypto.ts';
import { logAuditEvent, parseJsonSafe } from '../middleware/security.ts';
import { deleteStoredMediaIfUnreferenced, resolveMediaPath } from '../mediaStore.ts';
import { countWords } from '../ai/agents/contentAgent.ts';
import { checkAndIndexContentFreshness } from '../ai/stage2/knowledgeAndFreshness.ts';
import { checkDuplicateContent, DuplicateCheckResult } from './duplicateDetection.ts';
import { recordLearningFeedback } from '../ai/stage2/learningAndAnalytics.ts';
import { recordActivity } from './activityService.ts';

const ALLOWED_MEDIA_PROVIDERS = new Set([
  'brand_template',
  'gemini_image',
  'external_provider',
  'user_upload',
  'stock_licensed',
]);

export function validateIanaTimezone(timezone?: string | null): string {
  const tz = String(timezone || 'UTC').trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    throw new Error(`Invalid timezone "${tz}". Please choose a valid IANA timezone (e.g. America/Los_Angeles or UTC).`);
  }
}

function zonedLocalToUtcIso(localStr: string, timeZone: string): string {
  const match = localStr
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) {
    throw new Error('Invalid scheduled date/time format.');
  }
  const [, y, m, d, hh, mm, ss = '0'] = match;
  const utcGuess = Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss));
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const toAsUtc = (ms: number) => {
    const parts = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
    const h24 = parts.hour === '24' ? 0 : Number(parts.hour);
    return Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      h24,
      Number(parts.minute),
      Number(parts.second)
    );
  };

  const firstDiff = toAsUtc(utcGuess) - utcGuess;
  const approxUtc = utcGuess - firstDiff;
  const secondDiff = toAsUtc(approxUtc) - approxUtc;
  const exact = new Date(utcGuess - secondDiff);
  if (Number.isNaN(exact.getTime())) {
    throw new Error('Could not resolve scheduled date/time in selected timezone.');
  }
  return exact.toISOString();
}

export function normalizeScheduleTimestamp(input: string, timezone?: string | null): {
  utcIso: string;
  timezone: string;
} {
  const tz = validateIanaTimezone(timezone);
  const trimmed = String(input || '').trim();
  if (!trimmed) {
    throw new Error('Scheduled date and time are required.');
  }

  // If the string already contains an explicit offset (Z or +HH:MM / -HH:MM), parse directly.
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const dt = new Date(trimmed);
    if (Number.isNaN(dt.getTime())) {
      throw new Error('Invalid scheduled ISO timestamp.');
    }
    return { utcIso: dt.toISOString(), timezone: tz };
  }

  // Otherwise interpret naive YYYY-MM-DDTHH:mm in the provided IANA timezone
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    return { utcIso: zonedLocalToUtcIso(trimmed, tz), timezone: tz };
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Invalid scheduled date/time.');
  }
  return { utcIso: parsed.toISOString(), timezone: tz };
}

export function derivePostFormat(params: {
  attachments?: MediaAttachmentDTO[];
  linkUrl?: string | null;
}): PostFormat {
  const atts = params.attachments ?? [];
  if (atts.some((a) => a.mediaType === 'video')) return 'video';
  if (atts.length > 1) return 'multi_photo';
  if (atts.length === 1) return 'photo';
  if (params.linkUrl && params.linkUrl.trim().length > 0) return 'link';
  return 'text';
}

export function validateMediaAttachments(attachments: MediaAttachmentDTO[]): MediaAttachmentDTO[] {
  if (!Array.isArray(attachments)) {
    throw new Error('attachments must be an array.');
  }
  if (attachments.length === 0) return [];

  const hasVideo = attachments.some((a) => a.mediaType === 'video');
  const hasImage = attachments.some((a) => a.mediaType !== 'video');
  if (hasVideo && hasImage) {
    throw new Error('Cannot combine videos and images in the same Facebook post.');
  }

  if (hasVideo && attachments.length > 1) {
    throw new Error('Only one video attachment is supported per Facebook post.');
  }

  if (!hasVideo && attachments.length > META_MEDIA_LIMITS.maxMultiPhotoCount) {
    throw new Error(`Multi-photo posts support up to ${META_MEDIA_LIMITS.maxMultiPhotoCount} images.`);
  }

  return attachments.map((att, index) => {
    const mediaType = att.mediaType === 'video' ? 'video' : 'image';
    const mediaUrl = String(att.mediaUrl || '').trim();
    if (!mediaUrl) {
      throw new Error(`Attachment #${index + 1} is missing mediaUrl.`);
    }

    if (mediaUrl.startsWith('/api/media/')) {
      const resolved = resolveMediaPath(mediaUrl);
      if (!resolved || !fs.existsSync(resolved)) {
        throw new Error(`Uploaded media file "${mediaUrl}" was not found.`);
      }
    } else {
      if (!/^https:\/\//i.test(mediaUrl)) {
        throw new Error('External media URLs must use HTTPS.');
      }
      validateExternalUrl(mediaUrl);
    }

    const mimeType = String(att.mimeType || (mediaType === 'video' ? 'video/mp4' : 'image/jpeg'))
      .toLowerCase()
      .split(';')[0]
      .trim();

    if (mediaType === 'video') {
      if (!(META_MEDIA_LIMITS.allowedVideoMimes as readonly string[]).includes(mimeType)) {
        throw new Error(`Unsupported video MIME type "${mimeType}".`);
      }
      if (att.fileSizeBytes && att.fileSizeBytes > META_MEDIA_LIMITS.maxVideoBytes) {
        throw new Error('Video attachment exceeds the 100 MB limit.');
      }
    } else {
      if (!(META_MEDIA_LIMITS.allowedImageMimes as readonly string[]).includes(mimeType)) {
        throw new Error(`Unsupported image MIME type "${mimeType}".`);
      }
      if (att.fileSizeBytes && att.fileSizeBytes > META_MEDIA_LIMITS.maxImageBytes) {
        throw new Error('Image attachment exceeds the 10 MB Meta limit.');
      }
    }

    return {
      id: att.id,
      mediaType,
      mediaUrl,
      mimeType,
      fileSizeBytes: Math.max(0, Number(att.fileSizeBytes || 0)),
      sortOrder: index,
      originalFilename: att.originalFilename ? String(att.originalFilename).slice(0, 180) : '',
      provider: att.provider && ALLOWED_MEDIA_PROVIDERS.has(att.provider) ? att.provider : 'user_upload',
      aspectRatio: att.aspectRatio || '16:9',
      isSelected: true,
    };
  });
}

export function assertTargetPagesAuthorized(workspaceId: string, pageIds: string[]): Array<Record<string, any>> {
  const uniqueIds = Array.from(new Set(pageIds.map((id) => String(id || '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('At least one authorized Facebook Page must be selected.');
  }

  const db = getDb();
  const placeholders = uniqueIds.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT * FROM facebook_pages WHERE workspace_id = ? AND id IN (${placeholders})`)
    .all(workspaceId, ...uniqueIds) as Array<Record<string, any>>;

  if (rows.length !== uniqueIds.length) {
    throw new Error('One or more selected Facebook Pages were not found in this workspace.');
  }

  for (const page of rows) {
    if (page.is_enabled === 0) {
      throw new Error(`Page "${page.page_name}" is disabled in workspace settings.`);
    }
    if (page.connection_status === 'DISCONNECTED') {
      throw new Error(`Page "${page.page_name}" is disconnected. Reconnect it before publishing or scheduling.`);
    }
  }

  // Return in caller's requested order
  const byId = new Map(rows.map((r) => [r.id, r]));
  return uniqueIds.map((id) => byId.get(id)!);
}

function hydrateContentRows(workspaceId: string, rows: Array<Record<string, any>>): Array<Record<string, any>> {
  if (rows.length === 0) return [];
  const db = getDb();
  const contentIds = rows.map((r) => String(r.id));
  const placeholders = contentIds.map(() => '?').join(',');

  const mediaRows = db
    .prepare(
      `SELECT id, content_id, provider, aspect_ratio, media_url, media_type, mime_type,
              file_size_bytes, sort_order, original_filename, is_selected
       FROM generated_media
       WHERE workspace_id = ? AND content_id IN (${placeholders}) AND is_selected = 1
       ORDER BY sort_order ASC, created_at ASC`
    )
    .all(workspaceId, ...contentIds) as Array<Record<string, any>>;

  const targetRows = db
    .prepare(
      `SELECT cpt.*, fp.page_name, fp.picture_url
       FROM content_page_targets cpt
       JOIN facebook_pages fp ON fp.id = cpt.page_id
       WHERE cpt.workspace_id = ? AND cpt.content_id IN (${placeholders})
       ORDER BY cpt.rowid ASC`
    )
    .all(workspaceId, ...contentIds) as Array<Record<string, any>>;

  const pubRows = db
    .prepare(
      `SELECT pp.*, fp.page_name
       FROM published_posts pp
       JOIN facebook_pages fp ON fp.id = pp.page_id
       WHERE pp.workspace_id = ? AND pp.content_id IN (${placeholders})
       ORDER BY pp.created_at DESC`
    )
    .all(workspaceId, ...contentIds) as Array<Record<string, any>>;

  const mediaByContent = new Map<string, MediaAttachmentDTO[]>();
  for (const m of mediaRows) {
    const cid = String(m.content_id);
    if (!mediaByContent.has(cid)) mediaByContent.set(cid, []);
    mediaByContent.get(cid)!.push({
      id: m.id,
      contentId: cid,
      mediaType: m.media_type === 'video' ? 'video' : 'image',
      mediaUrl: m.media_url,
      mimeType: m.mime_type || (m.media_type === 'video' ? 'video/mp4' : 'image/jpeg'),
      fileSizeBytes: Number(m.file_size_bytes || 0),
      sortOrder: Number(m.sort_order || 0),
      originalFilename: m.original_filename || '',
      provider: m.provider || 'user_upload',
      aspectRatio: m.aspect_ratio || '16:9',
      isSelected: Boolean(m.is_selected),
    });
  }

  const targetsByContent = new Map<string, ContentPageTargetDTO[]>();
  for (const t of targetRows) {
    const cid = String(t.content_id);
    if (!targetsByContent.has(cid)) targetsByContent.set(cid, []);
    targetsByContent.get(cid)!.push({
      id: t.id,
      contentId: cid,
      pageId: t.page_id,
      pageName: t.page_name,
      pictureUrl: t.picture_url || null,
      customHeadline: t.custom_headline ?? null,
      customBodyText: t.custom_body_text ?? null,
      customHashtags: t.custom_hashtags_json ? parseJsonSafe<string[]>(t.custom_hashtags_json, []) : null,
      customCallToAction: t.custom_call_to_action ?? null,
      customLinkUrl: t.custom_link_url ?? null,
      status: t.status,
      metaPostId: t.meta_post_id ?? null,
      permalinkUrl: t.permalink_url ?? null,
      errorMessage: t.error_message ?? null,
      publishedAt: t.published_at ?? null,
    });
  }

  const pubsByContent = new Map<string, Array<Record<string, any>>>();
  for (const p of pubRows) {
    const cid = String(p.content_id);
    if (!pubsByContent.has(cid)) pubsByContent.set(cid, []);
    pubsByContent.get(cid)!.push(p);
  }

  return rows.map((r) => {
    const cid = String(r.id);
    const attachments = mediaByContent.get(cid) ?? [];
    const targets = targetsByContent.get(cid) ?? [];
    const pubs = pubsByContent.get(cid) ?? [];
    const primaryMedia = attachments[0];
    const parsedTargetIds = parseJsonSafe<string[]>(r.target_page_ids_json, []);
    const targetPageIds =
      targets.length > 0
        ? targets.map((t) => t.pageId)
        : parsedTargetIds.length > 0
          ? parsedTargetIds
          : [r.page_id];

    const permalink =
      r.published_permalink_url ||
      targets.find((t) => t.permalinkUrl)?.permalinkUrl ||
      pubs.find((p) => p.permalink_url)?.permalink_url ||
      '';

    return {
      ...r,
      content_origin: (r.content_origin || 'ai_generated') as ContentOrigin,
      post_format: (r.post_format || derivePostFormat({ attachments, linkUrl: r.link_url })) as PostFormat,
      link_url: r.link_url || '',
      schedule_timezone: r.schedule_timezone || 'UTC',
      is_paused: Boolean(r.is_paused),
      published_permalink_url: permalink,
      media_url: r.media_url ?? primaryMedia?.mediaUrl ?? null,
      media_aspect_ratio: r.media_aspect_ratio ?? primaryMedia?.aspectRatio ?? '16:9',
      media_provider: r.media_provider ?? primaryMedia?.provider ?? null,
      target_page_ids: targetPageIds,
      page_overrides: parseJsonSafe<Record<string, ContentPageOverrideDTO>>(r.page_overrides_json, {}),
      attachments,
      pageTargets: targets,
      publishedPosts: pubs,
    };
  });
}

export function listUnifiedContent(filters: {
  workspaceId: string;
  origin?: string | null;
  status?: string | null;
  pageId?: string | null;
  fromDate?: string | null;
  toDate?: string | null;
  mediaType?: string | null;
  search?: string | null;
  sort?: string | null;
  limit?: number;
}) {
  const db = getDb();
  let sql = `
    SELECT gc.*, fp.page_name, fp.picture_url as page_picture_url,
           cfi.max_similarity_score, cfi.freshness_warning,
           (SELECT gm.media_url FROM generated_media gm WHERE gm.content_id = gc.id AND gm.is_selected = 1 ORDER BY gm.sort_order ASC, gm.created_at DESC LIMIT 1) as media_url,
           (SELECT gm.aspect_ratio FROM generated_media gm WHERE gm.content_id = gc.id AND gm.is_selected = 1 ORDER BY gm.sort_order ASC, gm.created_at DESC LIMIT 1) as media_aspect_ratio,
           (SELECT gm.provider FROM generated_media gm WHERE gm.content_id = gc.id AND gm.is_selected = 1 ORDER BY gm.sort_order ASC, gm.created_at DESC LIMIT 1) as media_provider
    FROM generated_content gc
    JOIN facebook_pages fp ON fp.id = gc.page_id
    LEFT JOIN content_freshness_index cfi ON cfi.content_id = gc.id
    WHERE gc.workspace_id = ?
  `;
  const args: Array<string | number> = [filters.workspaceId];

  if (filters.origin && filters.origin !== 'ALL') {
    sql += ' AND COALESCE(gc.content_origin, \'ai_generated\') = ?';
    args.push(filters.origin);
  }

  if (filters.status && filters.status !== 'ALL') {
    if (filters.status === 'AWAITING_APPROVAL') {
      sql += " AND gc.lifecycle_status = 'REVIEW'";
    } else {
      sql += ' AND gc.lifecycle_status = ?';
      args.push(filters.status);
    }
  }

  if (filters.pageId && filters.pageId !== 'ALL') {
    sql +=
      ' AND (gc.page_id = ? OR EXISTS (SELECT 1 FROM content_page_targets cpt WHERE cpt.content_id = gc.id AND cpt.page_id = ?))';
    args.push(filters.pageId, filters.pageId);
  }

  if (filters.mediaType && filters.mediaType !== 'ALL') {
    sql += ' AND COALESCE(gc.post_format, \'text\') = ?';
    args.push(filters.mediaType);
  }

  if (filters.fromDate) {
    sql += ' AND COALESCE(gc.scheduled_for, gc.created_at) >= ?';
    args.push(filters.fromDate);
  }

  if (filters.toDate) {
    sql += ' AND COALESCE(gc.scheduled_for, gc.created_at) <= ?';
    args.push(`${filters.toDate.slice(0, 10)}T23:59:59.999Z`);
  }

  if (filters.search && filters.search.trim().length > 0) {
    const q = `%${filters.search.trim()}%`;
    sql +=
      ' AND (gc.headline LIKE ? OR gc.body_text LIKE ? OR gc.short_caption LIKE ? OR gc.hashtags_json LIKE ? OR fp.page_name LIKE ?)';
    args.push(q, q, q, q, q);
  }

  switch (filters.sort) {
    case 'oldest':
      sql += ' ORDER BY gc.created_at ASC';
      break;
    case 'scheduled_asc':
      sql += ' ORDER BY CASE WHEN gc.scheduled_for IS NULL THEN 1 ELSE 0 END, gc.scheduled_for ASC, gc.created_at DESC';
      break;
    case 'scheduled_desc':
      sql += ' ORDER BY CASE WHEN gc.scheduled_for IS NULL THEN 1 ELSE 0 END, gc.scheduled_for DESC, gc.created_at DESC';
      break;
    default:
      sql += ' ORDER BY gc.created_at DESC';
      break;
  }

  const limit = Math.min(250, Math.max(1, Number(filters.limit || 120)));
  sql += ' LIMIT ?';
  args.push(limit);

  const rows = db.prepare(sql).all(...args) as Array<Record<string, any>>;
  return hydrateContentRows(filters.workspaceId, rows);
}

export function getUnifiedContentById(workspaceId: string, contentId: string) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT gc.*, fp.page_name, fp.picture_url as page_picture_url,
              cfi.max_similarity_score, cfi.freshness_warning
       FROM generated_content gc
       JOIN facebook_pages fp ON fp.id = gc.page_id
       LEFT JOIN content_freshness_index cfi ON cfi.content_id = gc.id
       WHERE gc.id = ? AND gc.workspace_id = ?`
    )
    .get(contentId, workspaceId) as Record<string, any> | undefined;

  if (!row) return null;
  return hydrateContentRows(workspaceId, [row])[0] ?? null;
}

function syncMediaRowsForContent(params: {
  workspaceId: string;
  pageId: string;
  contentId: string;
  attachments: MediaAttachmentDTO[];
}) {
  const db = getDb();
  const existingRows = db
    .prepare('SELECT id, media_url FROM generated_media WHERE content_id = ? AND workspace_id = ?')
    .all(params.contentId, params.workspaceId) as Array<{ id: string; media_url: string }>;

  db.prepare('DELETE FROM generated_media WHERE content_id = ? AND workspace_id = ?').run(
    params.contentId,
    params.workspaceId
  );

  const nextUrls = new Set(params.attachments.map((a) => a.mediaUrl));
  for (const old of existingRows) {
    if (!nextUrls.has(old.media_url)) {
      deleteStoredMediaIfUnreferenced(old.media_url, (url) => {
        const ref = db
          .prepare('SELECT 1 FROM generated_media WHERE media_url = ? LIMIT 1')
          .get(url);
        const brandRef = db
          .prepare('SELECT 1 FROM brand_assets WHERE file_url = ? LIMIT 1')
          .get(url);
        return Boolean(ref || brandRef);
      });
    }
  }

  for (let i = 0; i < params.attachments.length; i++) {
    const att = params.attachments[i];
    const mediaId = generateId('med');
    db.prepare(
      `INSERT INTO generated_media (
        id, workspace_id, page_id, content_id, provider, aspect_ratio,
        media_url, media_type, mime_type, file_size_bytes, sort_order, original_filename,
        prompt_used, metadata_json, is_selected
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '{}', 1)`
    ).run(
      mediaId,
      params.workspaceId,
      params.pageId,
      params.contentId,
      att.provider || 'user_upload',
      att.aspectRatio || '16:9',
      att.mediaUrl,
      att.mediaType,
      att.mimeType,
      att.fileSizeBytes || 0,
      i,
      att.originalFilename || ''
    );
  }
}

function syncPageTargetsForContent(params: {
  workspaceId: string;
  contentId: string;
  pageIds: string[];
  pageOverrides?: Record<string, ContentPageOverrideDTO>;
  targetStatus: ContentPageTargetDTO['status'];
}) {
  const db = getDb();
  const existingTargets = db
    .prepare('SELECT * FROM content_page_targets WHERE content_id = ? AND workspace_id = ?')
    .all(params.contentId, params.workspaceId) as Array<Record<string, any>>;

  const existingByPage = new Map(existingTargets.map((t) => [String(t.page_id), t]));
  const desiredSet = new Set(params.pageIds);

  // Remove dropped pages (unless already published)
  for (const old of existingTargets) {
    if (!desiredSet.has(String(old.page_id)) && old.status !== 'PUBLISHED') {
      db.prepare('DELETE FROM content_page_targets WHERE id = ?').run(old.id);
    }
  }

  for (const pid of params.pageIds) {
    const existing = existingByPage.get(pid);
    const ov = params.pageOverrides?.[pid];
    if (existing) {
      if (existing.status === 'PUBLISHED') continue;
      db.prepare(
        `UPDATE content_page_targets
         SET custom_headline = ?,
             custom_body_text = ?,
             custom_hashtags_json = ?,
             custom_call_to_action = ?,
             custom_link_url = ?,
             status = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        ov?.headline !== undefined ? ov.headline : existing.custom_headline,
        ov?.bodyText !== undefined ? ov.bodyText : existing.custom_body_text,
        ov?.hashtags !== undefined ? JSON.stringify(ov.hashtags) : existing.custom_hashtags_json,
        ov?.callToAction !== undefined ? ov.callToAction : existing.custom_call_to_action,
        ov?.linkUrl !== undefined ? ov.linkUrl : existing.custom_link_url,
        params.targetStatus,
        existing.id
      );
    } else {
      db.prepare(
        `INSERT INTO content_page_targets (
          id, workspace_id, content_id, page_id,
          custom_headline, custom_body_text, custom_hashtags_json, custom_call_to_action, custom_link_url,
          status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        generateId('cpt'),
        params.workspaceId,
        params.contentId,
        pid,
        ov?.headline ?? null,
        ov?.bodyText ?? null,
        ov?.hashtags ? JSON.stringify(ov.hashtags) : null,
        ov?.callToAction ?? null,
        ov?.linkUrl ?? null,
        params.targetStatus
      );
    }
  }
}

export function runDuplicateGuardForTargets(params: {
  workspaceId: string;
  pageIds: string[];
  contentId?: string | null;
  text: string;
  mediaUrl?: string | null;
  scheduledFor?: string | null;
  allowCrossPageDuplicate?: boolean;
  allowDuplicate?: boolean;
}): { blockedReason: string | null; warning: DuplicateCheckResult | null } {
  let latestWarning: DuplicateCheckResult | null = null;
  for (const pid of params.pageIds) {
    const dup = checkDuplicateContent({
      workspaceId: params.workspaceId,
      pageId: pid,
      contentId: params.contentId,
      text: params.text,
      mediaUrl: params.mediaUrl,
      scheduledFor: params.scheduledFor,
      contentType: 'post',
    });

    if (params.allowDuplicate) {
      if (dup.status !== 'UNIQUE') latestWarning = dup;
      continue;
    }

    if (dup.status === 'EXACT_DUPLICATE' || dup.status === 'SCHEDULED_DUPLICATE') {
      return { blockedReason: dup.reason, warning: dup };
    }
    if (dup.status === 'HIGHLY_SIMILAR' && dup.matchedPageId === pid) {
      return { blockedReason: dup.reason, warning: dup };
    }
    if (dup.status === 'CROSS_PAGE_DUPLICATE' && !params.allowCrossPageDuplicate) {
      return {
        blockedReason: `${dup.reason} Enable cross-Page confirmation to proceed.`,
        warning: dup,
      };
    }
    if (dup.status !== 'UNIQUE') {
      latestWarning = dup;
    }
  }
  return { blockedReason: null, warning: latestWarning };
}

export function createCustomPost(params: {
  workspaceId: string;
  userId?: string | null;
  pageId?: string | null;
  pageIds?: string[];
  headline?: string;
  bodyText?: string;
  shortCaption?: string;
  hashtags?: string[];
  callToAction?: string;
  linkUrl?: string;
  contentCategory?: string;
  language?: string;
  tone?: string;
  attachments?: MediaAttachmentDTO[];
  pageOverrides?: Record<string, ContentPageOverrideDTO>;
  action?: 'draft' | 'schedule' | 'submit_approval' | 'ready';
  scheduledFor?: string | null;
  timezone?: string | null;
  allowCrossPageDuplicate?: boolean;
  allowDuplicate?: boolean;
}) {
  const db = getDb();
  const requestedPageIds =
    params.pageIds && params.pageIds.length > 0
      ? params.pageIds
      : params.pageId
        ? [params.pageId]
        : [];

  const authorizedPages = assertTargetPagesAuthorized(params.workspaceId, requestedPageIds);
  const targetPageIds = authorizedPages.map((p) => String(p.id));
  const primaryPageId = targetPageIds[0];

  const headline = String(params.headline ?? '').trim();
  const bodyText = String(params.bodyText ?? '').trim();
  const shortCaption = String(params.shortCaption ?? bodyText.slice(0, 160)).trim();
  const hashtags = Array.isArray(params.hashtags)
    ? params.hashtags.map((h) => String(h).trim()).filter(Boolean).map((h) => (h.startsWith('#') ? h : `#${h}`))
    : [];
  const callToAction = String(params.callToAction ?? '').trim();
  const linkUrl = String(params.linkUrl ?? '').trim();
  if (linkUrl) {
    validateExternalUrl(linkUrl);
  }

  // Validate per-page override link URLs if supplied
  const pageOverrides = params.pageOverrides ?? {};
  for (const ov of Object.values(pageOverrides)) {
    if (ov?.linkUrl && ov.linkUrl.trim()) {
      validateExternalUrl(ov.linkUrl.trim());
    }
  }

  const attachments = validateMediaAttachments(params.attachments ?? []);
  const action = params.action ?? 'draft';

  if (action !== 'draft' && !headline && !bodyText && attachments.length === 0 && !linkUrl) {
    throw new Error('Add caption text, a link, or at least one media attachment before scheduling or submitting.');
  }

  let normalizedScheduleIso: string | null = null;
  let scheduleTimezone = validateIanaTimezone(params.timezone || 'UTC');

  if (action === 'schedule') {
    if (!params.scheduledFor) {
      throw new Error('Scheduled date and time are required when scheduling a post.');
    }
    const norm = normalizeScheduleTimestamp(params.scheduledFor, scheduleTimezone);
    normalizedScheduleIso = norm.utcIso;
    scheduleTimezone = norm.timezone;
  } else if (params.scheduledFor) {
    const norm = normalizeScheduleTimestamp(params.scheduledFor, scheduleTimezone);
    normalizedScheduleIso = norm.utcIso;
    scheduleTimezone = norm.timezone;
  }

  const combinedText = `${headline} ${bodyText} ${hashtags.join(' ')}`.trim();
  let dupWarning: DuplicateCheckResult | null = null;
  if (action === 'schedule' || action === 'ready') {
    const guard = runDuplicateGuardForTargets({
      workspaceId: params.workspaceId,
      pageIds: targetPageIds,
      text: combinedText,
      mediaUrl: attachments[0]?.mediaUrl ?? null,
      scheduledFor: normalizedScheduleIso,
      allowCrossPageDuplicate: params.allowCrossPageDuplicate,
      allowDuplicate: params.allowDuplicate,
    });
    if (guard.blockedReason) {
      throw new Error(`Content blocked: ${guard.blockedReason}`);
    }
    dupWarning = guard.warning;
  }

  const postFormat = derivePostFormat({ attachments, linkUrl });
  const lifecycleStatus: PostLifecycleStatus =
    action === 'schedule'
      ? 'SCHEDULED'
      : action === 'submit_approval'
        ? 'REVIEW'
        : action === 'ready'
          ? 'APPROVED'
          : 'DRAFT';
  const targetStatus: ContentPageTargetDTO['status'] =
    lifecycleStatus === 'SCHEDULED' ? 'SCHEDULED' : 'PENDING';

  const contentId = generateId('cnt');
  const idempotencyKey = generateId('pubidem');
  const wordCount = countWords(bodyText || headline);
  const requiresApproval = lifecycleStatus === 'REVIEW' ? 1 : 0;

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO generated_content (
        id, workspace_id, page_id, topic_id, headline, body_text, word_count,
        short_caption, hashtags_json, call_to_action, link_url,
        content_category, recommended_publish_time, scheduled_for, schedule_timezone,
        language, tone, confidence_score, sensitivity_flags_json,
        requires_approval, approval_reason, lifecycle_status, idempotency_key,
        content_origin, post_format, target_page_ids_json, page_overrides_json,
        last_autosaved_at
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 100, '[]', ?, ?, ?, ?, 'custom', ?, ?, ?, datetime('now'))`
    ).run(
      contentId,
      params.workspaceId,
      primaryPageId,
      headline,
      bodyText,
      wordCount,
      shortCaption,
      JSON.stringify(hashtags),
      callToAction,
      linkUrl,
      String(params.contentCategory || 'Custom'),
      normalizedScheduleIso || '',
      normalizedScheduleIso,
      scheduleTimezone,
      String(params.language || 'English'),
      String(params.tone || 'Custom'),
      requiresApproval,
      requiresApproval ? 'Submitted for operator approval' : '',
      lifecycleStatus,
      idempotencyKey,
      postFormat,
      JSON.stringify(targetPageIds),
      JSON.stringify(pageOverrides)
    );

    syncMediaRowsForContent({
      workspaceId: params.workspaceId,
      pageId: primaryPageId,
      contentId,
      attachments,
    });

    syncPageTargetsForContent({
      workspaceId: params.workspaceId,
      contentId,
      pageIds: targetPageIds,
      pageOverrides,
      targetStatus,
    });

    if (lifecycleStatus === 'REVIEW') {
      db.prepare(
        `INSERT INTO content_approvals (id, workspace_id, content_id, reviewer_user_id, decision, action_type, notes)
         VALUES (?, ?, ?, ?, 'EDITED', 'SUBMITTED_FOR_APPROVAL', 'Custom post submitted for approval')`
      ).run(generateId('apr'), params.workspaceId, contentId, params.userId ?? null);
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  checkAndIndexContentFreshness({
    workspaceId: params.workspaceId,
    pageId: primaryPageId,
    contentId,
    headline,
    bodyText,
    hashtags,
  });

  logAuditEvent({
    workspaceId: params.workspaceId,
    actorUserId: params.userId ?? null,
    pageId: primaryPageId,
    action: 'CUSTOM_POST_CREATED',
    resourceType: 'generated_content',
    resourceId: contentId,
    details: { postFormat, lifecycleStatus, targetPageCount: targetPageIds.length },
  });

  recordActivity({
    workspaceId: params.workspaceId,
    eventType: lifecycleStatus === 'REVIEW' ? 'APPROVAL' : 'AUTOMATION',
    source: 'studio',
    pageId: primaryPageId,
    relatedRecordId: contentId,
    title:
      lifecycleStatus === 'SCHEDULED'
        ? 'Custom post scheduled'
        : lifecycleStatus === 'REVIEW'
          ? 'Custom post submitted for approval'
          : 'Custom draft saved',
    description: headline || bodyText.slice(0, 120) || `${postFormat} post`,
    status: 'INFO',
    idempotencyKey: `custom_create_${contentId}`,
  });

  return {
    content: getUnifiedContentById(params.workspaceId, contentId)!,
    duplicateWarning: dupWarning,
  };
}

export function updateUnifiedContent(params: {
  workspaceId: string;
  userId?: string | null;
  contentId: string;
  headline?: string;
  bodyText?: string;
  shortCaption?: string;
  hashtags?: string[];
  callToAction?: string;
  linkUrl?: string;
  contentCategory?: string;
  language?: string;
  tone?: string;
  scheduledFor?: string | null;
  timezone?: string | null;
  pageIds?: string[];
  pageOverrides?: Record<string, ContentPageOverrideDTO>;
  attachments?: MediaAttachmentDTO[];
  isAutosave?: boolean;
}) {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
    .get(params.contentId, params.workspaceId) as Record<string, any> | undefined;

  if (!existing) {
    throw new Error('Content item not found.');
  }

  if (existing.lifecycle_status === 'PUBLISHED' || existing.lifecycle_status === 'PUBLISHING') {
    throw new Error('Published posts cannot be edited in place. Use Duplicate to create an editable draft.');
  }

  const nextHeadline = params.headline !== undefined ? String(params.headline).trim() : String(existing.headline || '');
  const nextBody = params.bodyText !== undefined ? String(params.bodyText) : String(existing.body_text || '');
  const nextShortCaption =
    params.shortCaption !== undefined ? String(params.shortCaption).trim() : String(existing.short_caption || '');
  const nextHashtags =
    params.hashtags !== undefined
      ? params.hashtags
          .map((h) => String(h).trim())
          .filter(Boolean)
          .map((h) => (h.startsWith('#') ? h : `#${h}`))
      : parseJsonSafe<string[]>(existing.hashtags_json, []);
  const nextCta =
    params.callToAction !== undefined ? String(params.callToAction).trim() : String(existing.call_to_action || '');
  const nextLinkUrl =
    params.linkUrl !== undefined ? String(params.linkUrl).trim() : String(existing.link_url || '');

  if (nextLinkUrl) {
    validateExternalUrl(nextLinkUrl);
  }

  const nextPageOverrides =
    params.pageOverrides !== undefined
      ? params.pageOverrides
      : parseJsonSafe<Record<string, ContentPageOverrideDTO>>(existing.page_overrides_json, {});

  for (const ov of Object.values(nextPageOverrides)) {
    if (ov?.linkUrl && ov.linkUrl.trim()) {
      validateExternalUrl(ov.linkUrl.trim());
    }
  }

  let nextTargetPageIds = parseJsonSafe<string[]>(existing.target_page_ids_json, []);
  if (nextTargetPageIds.length === 0) nextTargetPageIds = [existing.page_id];

  let nextPrimaryPageId = existing.page_id;
  if (params.pageIds !== undefined) {
    const authPages = assertTargetPagesAuthorized(params.workspaceId, params.pageIds);
    nextTargetPageIds = authPages.map((p) => String(p.id));
    nextPrimaryPageId = nextTargetPageIds[0];
  }

  let nextAttachments: MediaAttachmentDTO[] | null = null;
  if (params.attachments !== undefined) {
    nextAttachments = validateMediaAttachments(params.attachments);
  } else {
    const curAtts = db
      .prepare(
        `SELECT id, media_type, media_url, mime_type, file_size_bytes, sort_order, original_filename, provider, aspect_ratio
         FROM generated_media WHERE content_id = ? AND is_selected = 1 ORDER BY sort_order ASC, created_at ASC`
      )
      .all(existing.id) as Array<Record<string, any>>;
    nextAttachments = curAtts.map((m, idx) => ({
      id: m.id,
      mediaType: m.media_type === 'video' ? 'video' : 'image',
      mediaUrl: m.media_url,
      mimeType: m.mime_type || 'image/jpeg',
      fileSizeBytes: Number(m.file_size_bytes || 0),
      sortOrder: idx,
      originalFilename: m.original_filename || '',
      provider: m.provider || 'user_upload',
      aspectRatio: m.aspect_ratio || '16:9',
      isSelected: true,
    }));
  }

  const nextTimezone =
    params.timezone !== undefined
      ? validateIanaTimezone(params.timezone)
      : existing.schedule_timezone || 'UTC';

  let nextScheduledFor = existing.scheduled_for as string | null;
  if (params.scheduledFor !== undefined) {
    if (params.scheduledFor === null || params.scheduledFor === '') {
      nextScheduledFor = null;
    } else {
      nextScheduledFor = normalizeScheduleTimestamp(params.scheduledFor, nextTimezone).utcIso;
    }
  }

  const nextFormat = derivePostFormat({ attachments: nextAttachments, linkUrl: nextLinkUrl });
  const wordCount = countWords(nextBody || nextHeadline);

  db.exec('BEGIN;');
  try {
    db.prepare(
      `UPDATE generated_content SET
        page_id = ?,
        headline = ?,
        body_text = ?,
        word_count = ?,
        short_caption = ?,
        hashtags_json = ?,
        call_to_action = ?,
        link_url = ?,
        content_category = COALESCE(?, content_category),
        language = COALESCE(?, language),
        tone = COALESCE(?, tone),
        scheduled_for = ?,
        schedule_timezone = ?,
        post_format = ?,
        target_page_ids_json = ?,
        page_overrides_json = ?,
        last_autosaved_at = CASE WHEN ? = 1 THEN datetime('now') ELSE last_autosaved_at END,
        updated_at = datetime('now')
       WHERE id = ? AND workspace_id = ?`
    ).run(
      nextPrimaryPageId,
      nextHeadline,
      nextBody,
      wordCount,
      nextShortCaption,
      JSON.stringify(nextHashtags),
      nextCta,
      nextLinkUrl,
      params.contentCategory ?? null,
      params.language ?? null,
      params.tone ?? null,
      nextScheduledFor,
      nextTimezone,
      nextFormat,
      JSON.stringify(nextTargetPageIds),
      JSON.stringify(nextPageOverrides),
      params.isAutosave ? 1 : 0,
      existing.id,
      params.workspaceId
    );

    if (params.attachments !== undefined) {
      syncMediaRowsForContent({
        workspaceId: params.workspaceId,
        pageId: nextPrimaryPageId,
        contentId: existing.id,
        attachments: nextAttachments,
      });
    }

    syncPageTargetsForContent({
      workspaceId: params.workspaceId,
      contentId: existing.id,
      pageIds: nextTargetPageIds,
      pageOverrides: nextPageOverrides,
      targetStatus: existing.lifecycle_status === 'SCHEDULED' ? 'SCHEDULED' : 'PENDING',
    });

    if (!params.isAutosave) {
      db.prepare(
        `INSERT INTO content_approvals (id, workspace_id, content_id, reviewer_user_id, decision, action_type, notes)
         VALUES (?, ?, ?, ?, 'EDITED', 'STUDIO_EDIT', 'Edited in Content Studio')`
      ).run(generateId('apr'), params.workspaceId, existing.id, params.userId ?? null);
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  checkAndIndexContentFreshness({
    workspaceId: params.workspaceId,
    pageId: nextPrimaryPageId,
    contentId: existing.id,
    headline: nextHeadline,
    bodyText: nextBody,
    hashtags: nextHashtags,
  });

  if (!params.isAutosave && params.bodyText !== undefined && nextBody !== existing.body_text) {
    try {
      recordLearningFeedback({
        workspaceId: params.workspaceId,
        pageId: nextPrimaryPageId,
        feedbackType: 'POST_EDIT',
        referenceId: existing.id,
        actorUserId: params.userId ?? null,
        originalExcerpt: String(existing.body_text || '').slice(0, 220),
        correctedExcerpt: nextBody.slice(0, 220),
        extractedPreference: `Operator refined ${existing.content_category} post phrasing (${wordCount} words).`,
      });
    } catch {
      // ignore learning feedback failures on custom posts
    }
  }

  return getUnifiedContentById(params.workspaceId, existing.id)!;
}

export function duplicateContentAsDraft(params: {
  workspaceId: string;
  userId?: string | null;
  contentId: string;
}) {
  const db = getDb();
  const original = getUnifiedContentById(params.workspaceId, params.contentId);
  if (!original) {
    throw new Error('Content item not found.');
  }

  const newId = generateId('cnt');
  const nextHeadline = original.headline ? `${original.headline} (Copy)` : '';

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO generated_content (
        id, workspace_id, page_id, topic_id, headline, body_text, word_count,
        short_caption, hashtags_json, call_to_action, link_url,
        thumbnail_concept, image_prompt, source_references_json,
        content_category, recommended_publish_time, scheduled_for, schedule_timezone,
        language, tone, confidence_score, sensitivity_flags_json,
        requires_approval, approval_reason, lifecycle_status, idempotency_key,
        content_origin, post_format, target_page_ids_json, page_overrides_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', NULL, ?, ?, ?, ?, ?, 0, '', 'DRAFT', ?, ?, ?, ?, ?)`
    ).run(
      newId,
      params.workspaceId,
      original.page_id,
      original.topic_id ?? null,
      nextHeadline,
      original.body_text || '',
      original.word_count || 0,
      original.short_caption || '',
      original.hashtags_json || '[]',
      original.call_to_action || '',
      original.link_url || '',
      original.thumbnail_concept || '',
      original.image_prompt || '',
      original.source_references_json || '[]',
      original.content_category || 'General',
      original.schedule_timezone || 'UTC',
      original.language || 'English',
      original.tone || 'Informative',
      original.confidence_score ?? 90,
      original.sensitivity_flags_json || '[]',
      generateId('pubidem'),
      original.content_origin || 'ai_generated',
      original.post_format || 'text',
      JSON.stringify(original.target_page_ids || [original.page_id]),
      JSON.stringify(original.page_overrides || {})
    );

    syncMediaRowsForContent({
      workspaceId: params.workspaceId,
      pageId: original.page_id,
      contentId: newId,
      attachments: original.attachments || [],
    });

    syncPageTargetsForContent({
      workspaceId: params.workspaceId,
      contentId: newId,
      pageIds: original.target_page_ids || [original.page_id],
      pageOverrides: original.page_overrides || {},
      targetStatus: 'PENDING',
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAuditEvent({
    workspaceId: params.workspaceId,
    actorUserId: params.userId ?? null,
    pageId: original.page_id,
    action: 'CONTENT_DUPLICATED',
    resourceType: 'generated_content',
    resourceId: newId,
    details: { sourceContentId: original.id },
  });

  return getUnifiedContentById(params.workspaceId, newId)!;
}

export function deleteDraftContent(params: {
  workspaceId: string;
  userId?: string | null;
  contentId: string;
}) {
  const db = getDb();
  const existing = db
    .prepare('SELECT id, page_id, lifecycle_status FROM generated_content WHERE id = ? AND workspace_id = ?')
    .get(params.contentId, params.workspaceId) as { id: string; page_id: string; lifecycle_status: string } | undefined;

  if (!existing) {
    throw new Error('Content item not found.');
  }

  const deletable = new Set(['DRAFT', 'CANCELLED', 'FAILED', 'REJECTED', 'REVIEW']);
  if (!deletable.has(existing.lifecycle_status)) {
    throw new Error(
      `Cannot delete content in "${existing.lifecycle_status}" status. Cancel scheduled posts first; published posts cannot be deleted.`
    );
  }

  const mediaRows = db
    .prepare('SELECT media_url FROM generated_media WHERE content_id = ? AND workspace_id = ?')
    .all(existing.id, params.workspaceId) as Array<{ media_url: string }>;

  db.prepare('DELETE FROM generated_content WHERE id = ? AND workspace_id = ?').run(
    existing.id,
    params.workspaceId
  );

  for (const m of mediaRows) {
    deleteStoredMediaIfUnreferenced(m.media_url, (url) => {
      const ref = db.prepare('SELECT 1 FROM generated_media WHERE media_url = ? LIMIT 1').get(url);
      const brandRef = db.prepare('SELECT 1 FROM brand_assets WHERE file_url = ? LIMIT 1').get(url);
      return Boolean(ref || brandRef);
    });
  }

  logAuditEvent({
    workspaceId: params.workspaceId,
    actorUserId: params.userId ?? null,
    pageId: existing.page_id,
    action: 'CONTENT_DELETED',
    resourceType: 'generated_content',
    resourceId: existing.id,
    details: { previousStatus: existing.lifecycle_status },
  });

  return { deleted: true, id: existing.id };
}

export function submitForApproval(params: {
  workspaceId: string;
  userId?: string | null;
  contentId: string;
  notes?: string;
}) {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
    .get(params.contentId, params.workspaceId) as Record<string, any> | undefined;
  if (!existing) throw new Error('Content item not found.');
  if (existing.lifecycle_status === 'PUBLISHED' || existing.lifecycle_status === 'PUBLISHING') {
    throw new Error('Published posts cannot be submitted for approval.');
  }

  db.prepare(
    `UPDATE generated_content
     SET lifecycle_status = 'REVIEW', requires_approval = 1, approval_reason = ?, updated_at = datetime('now')
     WHERE id = ? AND workspace_id = ?`
  ).run(params.notes || 'Submitted for review', existing.id, params.workspaceId);

  db.prepare(
    `INSERT INTO content_approvals (id, workspace_id, content_id, reviewer_user_id, decision, action_type, notes)
     VALUES (?, ?, ?, ?, 'EDITED', 'SUBMITTED_FOR_APPROVAL', ?)`
  ).run(
    generateId('apr'),
    params.workspaceId,
    existing.id,
    params.userId ?? null,
    String(params.notes || 'Submitted for approval')
  );

  return getUnifiedContentById(params.workspaceId, existing.id)!;
}

export function requestContentEdits(params: {
  workspaceId: string;
  userId?: string | null;
  contentId: string;
  notes: string;
}) {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
    .get(params.contentId, params.workspaceId) as Record<string, any> | undefined;
  if (!existing) throw new Error('Content item not found.');
  if (existing.lifecycle_status === 'PUBLISHED' || existing.lifecycle_status === 'PUBLISHING') {
    throw new Error('Published posts cannot be sent back for edits.');
  }

  const editNotes = String(params.notes || '').trim();
  if (!editNotes) {
    throw new Error('Please provide edit instructions when requesting edits.');
  }

  db.prepare(
    `UPDATE generated_content
     SET lifecycle_status = 'DRAFT', requires_approval = 1, edit_notes = ?, approval_reason = ?, updated_at = datetime('now')
     WHERE id = ? AND workspace_id = ?`
  ).run(editNotes, `Edits requested: ${editNotes}`, existing.id, params.workspaceId);

  db.prepare(
    `INSERT INTO content_approvals (id, workspace_id, content_id, reviewer_user_id, decision, action_type, notes)
     VALUES (?, ?, ?, ?, 'EDITED', 'REQUEST_EDITS', ?)`
  ).run(generateId('apr'), params.workspaceId, existing.id, params.userId ?? null, editNotes);

  return getUnifiedContentById(params.workspaceId, existing.id)!;
}

export function scheduleUnifiedContent(params: {
  workspaceId: string;
  userId?: string | null;
  contentId: string;
  scheduledFor: string;
  timezone?: string | null;
  allowCrossPageDuplicate?: boolean;
  allowDuplicate?: boolean;
}) {
  const db = getDb();
  const content = getUnifiedContentById(params.workspaceId, params.contentId);
  if (!content) throw new Error('Content item not found.');
  if (content.lifecycle_status === 'PUBLISHED' || content.lifecycle_status === 'PUBLISHING') {
    throw new Error('Published posts cannot be rescheduled.');
  }

  const norm = normalizeScheduleTimestamp(params.scheduledFor, params.timezone || content.schedule_timezone);
  const targetPageIds: string[] = content.target_page_ids?.length
    ? content.target_page_ids
    : [content.page_id];

  assertTargetPagesAuthorized(params.workspaceId, targetPageIds);

  const combinedText = `${content.headline || ''} ${content.body_text || ''} ${parseJsonSafe<string[]>(content.hashtags_json, []).join(' ')}`;
  const guard = runDuplicateGuardForTargets({
    workspaceId: params.workspaceId,
    pageIds: targetPageIds,
    contentId: content.id,
    text: combinedText,
    mediaUrl: content.attachments?.[0]?.mediaUrl ?? content.media_url ?? null,
    scheduledFor: norm.utcIso,
    allowCrossPageDuplicate: params.allowCrossPageDuplicate,
    allowDuplicate: params.allowDuplicate,
  });

  if (guard.blockedReason) {
    throw new Error(`Content blocked: ${guard.blockedReason}`);
  }

  db.exec('BEGIN;');
  try {
    db.prepare(
      `UPDATE generated_content
       SET lifecycle_status = 'SCHEDULED',
           scheduled_for = ?,
           schedule_timezone = ?,
           is_paused = 0,
           requires_approval = 0,
           updated_at = datetime('now')
       WHERE id = ? AND workspace_id = ?`
    ).run(norm.utcIso, norm.timezone, content.id, params.workspaceId);

    db.prepare(
      `UPDATE content_page_targets
       SET status = 'SCHEDULED', updated_at = datetime('now')
       WHERE content_id = ? AND workspace_id = ? AND status != 'PUBLISHED'`
    ).run(content.id, params.workspaceId);

    // If a queued job already exists from an earlier schedule, sync its pause/run_after state
    db.prepare(
      `UPDATE background_jobs
       SET status = 'CANCELLED', is_paused = 0, updated_at = datetime('now')
       WHERE idempotency_key = ? AND workspace_id = ? AND status IN ('PENDING', 'RETRY_PENDING')`
    ).run(`sched_pub_${content.id}`, params.workspaceId);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAuditEvent({
    workspaceId: params.workspaceId,
    actorUserId: params.userId ?? null,
    pageId: content.page_id,
    action: 'CONTENT_SCHEDULED',
    resourceType: 'generated_content',
    resourceId: content.id,
    details: { scheduledFor: norm.utcIso, timezone: norm.timezone, targetPages: targetPageIds.length },
  });

  return {
    status: 'SCHEDULED' as const,
    scheduledFor: norm.utcIso,
    timezone: norm.timezone,
    content: getUnifiedContentById(params.workspaceId, content.id)!,
    duplicateWarning: guard.warning,
  };
}

export function pauseScheduledContent(params: {
  workspaceId: string;
  userId?: string | null;
  contentId: string;
}) {
  const db = getDb();
  const content = db
    .prepare('SELECT id, page_id, lifecycle_status FROM generated_content WHERE id = ? AND workspace_id = ?')
    .get(params.contentId, params.workspaceId) as { id: string; page_id: string; lifecycle_status: string } | undefined;

  if (!content) throw new Error('Content item not found.');
  if (!['SCHEDULED', 'APPROVED', 'AUTO_APPROVED', 'RETRY_PENDING'].includes(content.lifecycle_status)) {
    throw new Error(`Only scheduled or queued posts can be paused (current status: ${content.lifecycle_status}).`);
  }

  db.prepare("UPDATE generated_content SET is_paused = 1, updated_at = datetime('now') WHERE id = ?").run(content.id);
  db.prepare(
    `UPDATE background_jobs SET is_paused = 1, updated_at = datetime('now')
     WHERE idempotency_key = ? AND workspace_id = ? AND status IN ('PENDING', 'RETRY_PENDING')`
  ).run(`sched_pub_${content.id}`, params.workspaceId);

  logAuditEvent({
    workspaceId: params.workspaceId,
    actorUserId: params.userId ?? null,
    pageId: content.page_id,
    action: 'CONTENT_PAUSED',
    resourceType: 'generated_content',
    resourceId: content.id,
  });

  return getUnifiedContentById(params.workspaceId, content.id)!;
}

export function resumeScheduledContent(params: {
  workspaceId: string;
  userId?: string | null;
  contentId: string;
}) {
  const db = getDb();
  const content = db
    .prepare('SELECT id, page_id, lifecycle_status FROM generated_content WHERE id = ? AND workspace_id = ?')
    .get(params.contentId, params.workspaceId) as { id: string; page_id: string; lifecycle_status: string } | undefined;

  if (!content) throw new Error('Content item not found.');

  db.prepare("UPDATE generated_content SET is_paused = 0, updated_at = datetime('now') WHERE id = ?").run(content.id);
  db.prepare(
    `UPDATE background_jobs SET is_paused = 0, updated_at = datetime('now')
     WHERE idempotency_key = ? AND workspace_id = ? AND status IN ('PENDING', 'RETRY_PENDING')`
  ).run(`sched_pub_${content.id}`, params.workspaceId);

  logAuditEvent({
    workspaceId: params.workspaceId,
    actorUserId: params.userId ?? null,
    pageId: content.page_id,
    action: 'CONTENT_RESUMED',
    resourceType: 'generated_content',
    resourceId: content.id,
  });

  return getUnifiedContentById(params.workspaceId, content.id)!;
}

export function cancelUnifiedContent(params: {
  workspaceId: string;
  userId?: string | null;
  contentId: string;
}) {
  const db = getDb();
  const content = db
    .prepare('SELECT id, page_id, lifecycle_status FROM generated_content WHERE id = ? AND workspace_id = ?')
    .get(params.contentId, params.workspaceId) as { id: string; page_id: string; lifecycle_status: string } | undefined;

  if (!content) throw new Error('Content item not found.');
  if (content.lifecycle_status === 'PUBLISHED') {
    throw new Error('Already-published posts cannot be cancelled.');
  }

  db.exec('BEGIN;');
  try {
    db.prepare(
      "UPDATE generated_content SET lifecycle_status = 'CANCELLED', is_paused = 0, updated_at = datetime('now') WHERE id = ? AND workspace_id = ?"
    ).run(content.id, params.workspaceId);

    db.prepare(
      "UPDATE content_page_targets SET status = 'CANCELLED', updated_at = datetime('now') WHERE content_id = ? AND workspace_id = ? AND status != 'PUBLISHED'"
    ).run(content.id, params.workspaceId);

    db.prepare(
      "UPDATE background_jobs SET status = 'CANCELLED', is_paused = 0, updated_at = datetime('now') WHERE idempotency_key = ? AND workspace_id = ? AND status IN ('PENDING', 'RETRY_PENDING')"
    ).run(`sched_pub_${content.id}`, params.workspaceId);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return getUnifiedContentById(params.workspaceId, content.id)!;
}
