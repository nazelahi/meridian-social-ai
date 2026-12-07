import crypto from 'node:crypto';
import { getDb } from '../db/database.ts';
import { aiOrchestrator } from '../ai/orchestrator.ts';
import { checkConnectionsExpiry, publishPostToMeta, publishPostToTargetPages, syncPageMessengerFallback } from '../meta/metaClient.ts';
import { claimNextJob, completeJob, enqueueJob, failJob } from './jobQueue.ts';
import { checkDuplicateContent } from '../services/duplicateDetection.ts';
import { generateWeeklyCalendar, buildAudienceSnapshot } from '../ai/calendarAndAudience.ts';
import { maybeAutoBackup } from '../services/backupService.ts';
import { generateCompetitorIntelligenceReport } from '../ai/stage2/campaignsCompetitorsExperiments.ts';
import { generateDailyBriefing } from '../ai/dailyBriefing.ts';
import { runSocialListeningScan } from '../ai/socialListening.ts';
import { analyzeBrandProfile } from '../ai/brandBrain.ts';
import { generateId } from '../security/crypto.ts';
import { parseJsonSafe } from '../middleware/security.ts';
import { scanProactiveAlerts } from '../ai/stage2/proactiveAndOpportunities.ts';
import { runAutomationWorkflow } from './workflowEngine.ts';

const WORKER_ID = `wrk_${crypto.randomBytes(4).toString('hex')}`;
let pollTimer: NodeJS.Timeout | null = null;
let scheduleTimer: NodeJS.Timeout | null = null;
let isShuttingDown = false;
let lastRetentionAt = 0;

export async function processSingleJob(job: Record<string, any>): Promise<unknown> {
  const payload = parseJsonSafe<Record<string, any>>(job.payload_json, {});
  const db = getDb();

  // Check workspace kill switches
  const controls = db
    .prepare('SELECT * FROM system_controls WHERE workspace_id = ?')
    .get(job.workspace_id) as Record<string, any> | undefined;

  if (controls?.emergency_shutdown && job.job_type !== 'TOKEN_EXPIRY_CHECK') {
    return { skipped: true, reason: 'Emergency shutdown active' };
  }

  const triggeredByUserId = payload.triggeredBy ? String(payload.triggeredBy) : null;

  // Per-page autopilot gating
  if (job.page_id) {
    const pageRow = db
      .prepare('SELECT autopilot_enabled, emergency_paused, autopilot_capabilities_json FROM facebook_pages WHERE id = ?')
      .get(job.page_id) as { autopilot_enabled: number; emergency_paused: number; autopilot_capabilities_json: string } | undefined;
    if (pageRow?.emergency_paused && job.job_type !== 'TOKEN_EXPIRY_CHECK') {
      return { skipped: true, reason: 'Page paused' };
    }
    if (pageRow && pageRow.autopilot_enabled === 0 && job.job_type !== 'TOKEN_EXPIRY_CHECK') {
      // PUBLISHING_SCHEDULER also handles user-scheduled posts — those are not
      // autonomous, so only block autopilot-generated AUTO_APPROVED content.
      let bypassAutopilotGate = false;
      if (job.job_type === 'PUBLISHING_SCHEDULER' && payload.contentId) {
        const lc = db
          .prepare('SELECT lifecycle_status FROM generated_content WHERE id = ?')
          .get(String(payload.contentId)) as { lifecycle_status?: string } | undefined;
        bypassAutopilotGate = lc?.lifecycle_status !== 'AUTO_APPROVED';
      }
      if (!bypassAutopilotGate) {
        return { skipped: true, reason: 'Autopilot disabled for page' };
      }
    }
    const caps = parseJsonSafe<Record<string, boolean>>(pageRow?.autopilot_capabilities_json ?? '{}', {});
    const capabilityMap: Record<string, string> = {
      TREND_DISCOVERY: 'trendResearch',
      PAGE_RESEARCH_UPDATE: 'trendResearch',
      DAILY_CONTENT_GENERATION: 'contentGeneration',
      THUMBNAIL_GENERATION: 'imageGeneration',
      PUBLISHING_SCHEDULER: 'publishing',
      COMMENT_PROCESSING: 'commentManagement',
      MESSENGER_SYNC: 'commentManagement',
      LEAD_EXTRACTION: 'leadDetection',
      ANALYTICS_SYNC: 'performanceAnalysis',
      WEEKLY_STRATEGY_REPORT: 'performanceAnalysis',
    };
    const cap = capabilityMap[job.job_type];
    if (cap && caps[cap] === false) {
      return { skipped: true, reason: `Capability ${cap} disabled for page` };
    }
  }

  switch (job.job_type) {
    case 'TREND_DISCOVERY':
    case 'PAGE_RESEARCH_UPDATE': {
      if (!controls?.research_enabled) return { skipped: true, reason: 'Research paused' };
      if (!job.page_id) throw new Error('page_id required for research job');
      return aiOrchestrator.researchPageTopics(job.workspace_id, job.page_id, triggeredByUserId);
    }

    case 'DAILY_CONTENT_GENERATION': {
      if (!job.page_id) throw new Error('page_id required for content generation');
      const topTopic = db
        .prepare(
          `SELECT rt.id FROM research_topics rt
           JOIN topic_scores ts ON ts.topic_id = rt.id
           WHERE rt.workspace_id = ? AND rt.page_id = ? AND rt.status = 'DISCOVERED'
           ORDER BY ts.composite_relevance_score DESC, ts.composite_trend_score DESC
           LIMIT 1`
        )
        .get(job.workspace_id, job.page_id) as { id: string } | undefined;

      return aiOrchestrator.generatePostPackage({
        workspaceId: job.workspace_id,
        userId: triggeredByUserId,
        pageId: job.page_id,
        topicId: topTopic?.id ?? null,
      });
    }

    case 'THUMBNAIL_GENERATION': {
      if (!job.page_id || !payload.contentId) throw new Error('page_id and contentId required');
      return aiOrchestrator.regenerateThumbnail({
        workspaceId: job.workspace_id,
        pageId: job.page_id,
        contentId: String(payload.contentId),
      });
    }

    case 'PUBLISHING_SCHEDULER': {
      if (!job.page_id || !payload.contentId) throw new Error('page_id and contentId required');
      const contentId = String(payload.contentId);
      const targetCount = (
        db
          .prepare('SELECT COUNT(*) as c FROM content_page_targets WHERE content_id = ? AND workspace_id = ?')
          .get(contentId, job.workspace_id) as { c: number }
      ).c;
      if (targetCount > 1) {
        return publishPostToTargetPages({
          workspaceId: job.workspace_id,
          contentId,
          actorUserId: triggeredByUserId,
        });
      }
      return publishPostToMeta({
        workspaceId: job.workspace_id,
        pageId: job.page_id,
        contentId,
      });
    }

    case 'COMMENT_PROCESSING': {
      if (!job.page_id || !payload.commentId) throw new Error('page_id and commentId required');
      return aiOrchestrator.processIncomingComment(job.workspace_id, job.page_id, String(payload.commentId), triggeredByUserId);
    }

    case 'WEBHOOK_PROCESSING': {
      let parsed: { entry?: Array<Record<string, any>> } = {};
      if (payload.webhookEventId) {
        const event = db
          .prepare('SELECT * FROM webhook_events WHERE id = ?')
          .get(String(payload.webhookEventId)) as Record<string, any> | undefined;
        if (!event) return { skipped: true, reason: 'Webhook event not found' };
        parsed = parseJsonSafe<{ entry?: Array<Record<string, any>> }>(event.payload_json, {});
      } else if (payload.entry && Array.isArray(payload.entry)) {
        parsed = payload as { entry?: Array<Record<string, any>> };
      } else {
        return { skipped: true, reason: 'No webhook event ID or entry payload' };
      }
      let commentsQueued = 0;
      let messagesQueued = 0;

      for (const entry of parsed.entry ?? []) {
        const page = db
          .prepare('SELECT id, workspace_id, meta_page_id, page_name FROM facebook_pages WHERE meta_page_id = ? LIMIT 1')
          .get(entry.id) as { id: string; workspace_id: string; meta_page_id: string; page_name: string } | undefined;
        if (!page) continue;

        // Messenger Platform events (entry.messaging)
        for (const msg of entry.messaging ?? []) {
          // 1. Real Meta Delivery Receipts
          if (msg?.delivery?.mids && Array.isArray(msg.delivery.mids)) {
            const deliveredAt = new Date(msg.delivery.watermark || msg.timestamp || Date.now()).toISOString();
            for (const mid of msg.delivery.mids) {
              db.prepare(
                `UPDATE engagement_messages
                 SET delivery_status = CASE WHEN delivery_status = 'READ' THEN 'READ' ELSE 'DELIVERED' END,
                     delivered_at = COALESCE(delivered_at, ?),
                     updated_at = datetime('now')
                 WHERE page_id = ? AND meta_message_id = ?`
              ).run(deliveredAt, page.id, String(mid));
            }
            continue;
          }

          // 2. Real Meta Read Receipts
          if (msg?.read?.watermark && msg?.sender?.id) {
            const readAt = new Date(msg.read.watermark).toISOString();
            const conv = db
              .prepare('SELECT id FROM conversations WHERE page_id = ? AND participant_meta_id = ? LIMIT 1')
              .get(page.id, String(msg.sender.id)) as { id: string } | undefined;
            if (conv) {
              db.prepare(
                `UPDATE engagement_messages
                 SET delivery_status = 'READ',
                     delivered_at = COALESCE(delivered_at, ?),
                     read_at = COALESCE(read_at, ?),
                     updated_at = datetime('now')
                 WHERE conversation_id = ? AND channel = 'MESSENGER' AND delivery_status IN ('SENT', 'DELIVERED')
                   AND COALESCE(sent_at, created_at) <= ?`
              ).run(readAt, readAt, conv.id, readAt);
            }
            continue;
          }

          // 3. Page Echo (reply sent outside Meridian from Facebook Page Inbox)
          if (msg?.message?.is_echo && msg?.recipient?.id) {
            const threadKey = `dm_${page.meta_page_id}_${msg.recipient.id}`;
            const convRow = db
              .prepare('SELECT id FROM conversations WHERE page_id = ? AND meta_thread_id = ?')
              .get(page.id, threadKey) as { id: string } | undefined;
            if (convRow && msg.message?.mid) {
              const existing = db
                .prepare('SELECT id FROM engagement_messages WHERE page_id = ? AND meta_message_id = ?')
                .get(page.id, String(msg.message.mid));
              if (!existing) {
                const echoTime = new Date(msg.timestamp || Date.now()).toISOString();
                db.prepare(
                  `INSERT OR IGNORE INTO engagement_messages (
                    id, workspace_id, page_id, conversation_id, channel, sender_type, sender_name,
                    message_text, delivery_status, meta_message_id, idempotency_key, sent_at, created_at, updated_at
                  ) VALUES (?, ?, ?, ?, 'MESSENGER', 'EXTERNAL_PAGE', ?, ?, 'SENT', ?, ?, ?, ?, ?)`
                ).run(
                  generateId('ems'),
                  page.workspace_id,
                  page.id,
                  convRow.id,
                  page.page_name,
                  String(msg.message.text || '[Attachment]'),
                  String(msg.message.mid),
                  `echo_${page.id}_${msg.message.mid}`,
                  echoTime,
                  echoTime,
                  echoTime
                );
              }
            }
            continue;
          }

          // 4. Customer Incoming Messenger Message (text and/or attachments)
          if (!msg?.sender?.id || (!msg?.message?.text && !Array.isArray(msg?.message?.attachments))) continue;
          const rawAtts = Array.isArray(msg.message?.attachments)
            ? msg.message.attachments
                .map((a: any) => {
                  const u = a?.payload?.url;
                  if (!u) return null;
                  const t = a.type === 'image' || a.type === 'video' || a.type === 'audio' ? a.type : 'file';
                  return { type: t, url: String(u), mimeType: 'application/octet-stream' };
                })
                .filter(Boolean)
            : [];

          const threadKey = `dm_${msg.recipient?.id ?? page.meta_page_id}_${msg.sender.id}`;
          const convId = generateId('cnv');
          const msgTime = new Date(msg.timestamp || Date.now()).toISOString();
          db.prepare(
            `INSERT INTO conversations (
              id, workspace_id, page_id, meta_thread_id, participant_name, participant_meta_id,
              channel_type, last_message_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'MESSENGER', ?)
            ON CONFLICT(page_id, meta_thread_id) DO UPDATE SET
              channel_type = 'MESSENGER',
              last_message_at = excluded.last_message_at`
          ).run(convId, page.workspace_id, page.id, threadKey, 'Messenger User', String(msg.sender.id), msgTime);

          const convRow = db
            .prepare('SELECT id, ai_paused, handling_mode FROM conversations WHERE page_id = ? AND meta_thread_id = ?')
            .get(page.id, threadKey) as { id: string; ai_paused: number; handling_mode: string };

          const commentId = generateId('cmt');
          const textBody = String(msg.message?.text || `[${rawAtts[0]?.type || 'attachment'}]`);
          const ins = db
            .prepare(
              `INSERT OR IGNORE INTO comments (
                id, workspace_id, page_id, conversation_id, meta_comment_id,
                author_name, author_meta_id, message, attachments_json, channel, needs_reply, received_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'DM', 1, ?)`
            )
            .run(
              commentId,
              page.workspace_id,
              page.id,
              convRow.id,
              `dm_${msg.message.mid}`,
              'Messenger User',
              String(msg.sender.id),
              textBody,
              JSON.stringify(rawAtts),
              msgTime
            );

          if (ins.changes > 0) {
            db.prepare('UPDATE conversations SET unread_count = unread_count + 1 WHERE id = ?').run(convRow.id);
            const row = db
              .prepare('SELECT id FROM comments WHERE page_id = ? AND meta_comment_id = ?')
              .get(page.id, `dm_${msg.message.mid}`) as { id: string } | undefined;
            if (row) {
              if (!convRow.ai_paused && convRow.handling_mode !== 'MANUAL') {
                enqueueJob({
                  workspaceId: page.workspace_id,
                  pageId: page.id,
                  jobType: 'COMMENT_PROCESSING',
                  payload: { commentId: row.id },
                  idempotencyKey: `cmt_proc_${row.id}`,
                });
              }
              messagesQueued += 1;
            }
          }
        }

        // Feed Comment Webhook Events (entry.changes)
        for (const change of entry.changes ?? []) {
          if (change.field === 'feed' && change.value?.item === 'comment' && change.value?.comment_id) {
            const val = change.value;
            const metaCommentId = String(val.comment_id);
            const verb = String(val.verb || 'add').toLowerCase();

            if (verb === 'hide' || verb === 'unhide') {
              db.prepare('UPDATE comments SET is_hidden = ? WHERE page_id = ? AND meta_comment_id = ?').run(
                verb === 'hide' ? 1 : 0,
                page.id,
                metaCommentId
              );
              continue;
            }
            if (verb === 'remove' || verb === 'delete') {
              db.prepare('UPDATE comments SET is_deleted = 1 WHERE page_id = ? AND meta_comment_id = ?').run(
                page.id,
                metaCommentId
              );
              continue;
            }

            const threadId = String(val.post_id || val.parent_id || metaCommentId);
            const fromPage = Boolean(val.from?.id && String(val.from.id) === String(page.meta_page_id));
            const convId = generateId('cnv');
            db.prepare(
              `INSERT INTO conversations (
                id, workspace_id, page_id, meta_thread_id, participant_name, channel_type, related_post_meta_id
              ) VALUES (?, ?, ?, ?, ?, 'COMMENT', ?)
              ON CONFLICT(page_id, meta_thread_id) DO UPDATE SET
                channel_type = 'COMMENT',
                last_message_at = datetime('now')`
            ).run(
              convId,
              page.workspace_id,
              page.id,
              threadId,
              fromPage ? 'Facebook User' : val.from?.name || 'Facebook User',
              val.post_id ? String(val.post_id) : null
            );

            const convRow = db
              .prepare('SELECT id, ai_paused, handling_mode FROM conversations WHERE page_id = ? AND meta_thread_id = ?')
              .get(page.id, threadId) as { id: string; ai_paused: number; handling_mode: string };

            if (fromPage) {
              db.prepare(
                `INSERT OR IGNORE INTO engagement_messages (
                  id, workspace_id, page_id, conversation_id, channel, sender_type, sender_name,
                  message_text, delivery_status, meta_message_id, idempotency_key, sent_at, created_at, updated_at
                ) VALUES (?, ?, ?, ?, 'COMMENT', 'EXTERNAL_PAGE', ?, ?, 'SENT', ?, ?, datetime('now'), datetime('now'), datetime('now'))`
              ).run(
                generateId('ems'),
                page.workspace_id,
                page.id,
                convRow.id,
                page.page_name,
                String(val.message || ''),
                metaCommentId,
                `ext_whk_${page.id}_${metaCommentId}`
              );
              continue;
            }

            const commentId = generateId('cmt');
            const ins = db
              .prepare(
                `INSERT OR IGNORE INTO comments (
                  id, workspace_id, page_id, conversation_id, meta_comment_id, parent_meta_comment_id,
                  author_name, author_meta_id, message, post_meta_id, permalink_url, channel
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMMENT')`
              )
              .run(
                commentId,
                page.workspace_id,
                page.id,
                convRow.id,
                metaCommentId,
                val.parent_id && String(val.parent_id) !== String(val.post_id) ? String(val.parent_id) : null,
                val.from?.name || 'Facebook User',
                val.from?.id || null,
                String(val.message || ''),
                val.post_id ? String(val.post_id) : null,
                val.permalink_url ? String(val.permalink_url) : null
              );

            const inserted = db
              .prepare('SELECT id FROM comments WHERE page_id = ? AND meta_comment_id = ?')
              .get(page.id, metaCommentId) as { id: string } | undefined;

            if (ins.changes > 0) {
              db.prepare('UPDATE conversations SET unread_count = unread_count + 1 WHERE id = ?').run(convRow.id);
            }

            if (inserted && ins.changes > 0) {
              if (!convRow.ai_paused && convRow.handling_mode !== 'MANUAL') {
                enqueueJob({
                  workspaceId: page.workspace_id,
                  pageId: page.id,
                  jobType: 'COMMENT_PROCESSING',
                  payload: { commentId: inserted.id },
                  idempotencyKey: `cmt_proc_${inserted.id}`,
                });
              }
              commentsQueued += 1;
            }
          }
        }
      }

      if (payload.webhookEventId) {
        db.prepare("UPDATE webhook_events SET status = 'PROCESSED', processed_at = datetime('now') WHERE id = ?").run(
          String(payload.webhookEventId)
        );
      }
      return { commentsQueued, messagesQueued };
    }

    case 'MESSENGER_SYNC': {
      if (!job.page_id) throw new Error('page_id required');
      return syncPageMessengerFallback(job.workspace_id, job.page_id);
    }

    case 'LEAD_EXTRACTION': {
      if (!job.page_id) throw new Error('page_id required');
      return aiOrchestrator.classifyLead({
        workspaceId: job.workspace_id,
        userId: triggeredByUserId,
        pageId: job.page_id,
        authorName: String(payload.authorName || 'Facebook User'),
        message: String(payload.message || ''),
        sourceChannel: (payload.sourceChannel as 'COMMENT' | 'MESSAGE' | 'LEAD_AD' | 'MANUAL') || 'MANUAL',
      });
    }

    case 'ANALYTICS_SYNC': {
      if (!job.page_id) throw new Error('page_id required');
      return aiOrchestrator.getAnalytics(job.workspace_id, job.page_id);
    }

    case 'WEEKLY_STRATEGY_REPORT': {
      if (!job.page_id) throw new Error('page_id required');
      return aiOrchestrator.generateWeeklyStrategy(job.workspace_id, job.page_id, triggeredByUserId);
    }

    case 'TOKEN_EXPIRY_CHECK': {
      return checkConnectionsExpiry(job.workspace_id);
    }

    case 'PROACTIVE_SCAN': {
      return scanProactiveAlerts(job.workspace_id);
    }

    case 'WEEKLY_CALENDAR_GENERATION': {
      if (!job.page_id) throw new Error('page_id required');
      const weekStart = String(payload.weekStart || new Date().toISOString().slice(0, 10));
      const count = await generateWeeklyCalendar(job.workspace_id, job.page_id, weekStart);
      return { entries: count };
    }

    case 'AUDIENCE_ANALYSIS': {
      if (!job.page_id) throw new Error('page_id required');
      return { snapshotId: buildAudienceSnapshot(job.workspace_id, job.page_id) };
    }

    case 'COMPETITOR_ANALYSIS': {
      if (!job.page_id) throw new Error('page_id required');
      // Skip silently when the page has no registered competitors — avoids
      // failed-job noise for pages that don't use the feature.
      const count = getDb()
        .prepare('SELECT COUNT(*) AS n FROM competitors WHERE workspace_id = ? AND page_id = ?')
        .get(job.workspace_id, job.page_id) as { n: number };
      if (!count.n) return { skipped: true, reason: 'no competitors registered' };
      await generateCompetitorIntelligenceReport(job.workspace_id, job.page_id, triggeredByUserId);
      return { analyzed: count.n };
    }

    case 'DAILY_BRIEFING': {
      const result = await generateDailyBriefing(job.workspace_id, job.page_id || null);
      return result;
    }

    case 'SOCIAL_LISTENING_SCAN': {
      if (!job.page_id) throw new Error('page_id required');
      return runSocialListeningScan(job.workspace_id, job.page_id);
    }

    case 'BRAND_PROFILE_ANALYSIS': {
      if (!job.page_id) throw new Error('page_id required');
      try {
        const proposal = await analyzeBrandProfile(job.workspace_id, job.page_id);
        return { confidence: proposal.confidence, sampleSize: proposal.sampleSize };
      } catch (err) {
        // Not enough published posts yet — not a failure worth retrying weekly
        return { skipped: true, reason: err instanceof Error ? err.message : 'analysis unavailable' };
      }
    }

    case 'WORKFLOW_EXECUTION': {
      if (!payload.workflowId) throw new Error('workflowId required');
      return runAutomationWorkflow({
        workspaceId: job.workspace_id,
        userId: triggeredByUserId,
        workflowId: String(payload.workflowId),
        dryRun: Boolean(payload.dryRun),
        chainDepth: Number(payload.chainDepth || 0),
        triggerPayload: payload,
      });
    }

    default:
      throw new Error(`Unsupported job type: ${job.job_type}`);
  }
}

export async function runWorkerTick(): Promise<boolean> {
  if (isShuttingDown) return false;
  const job = claimNextJob(WORKER_ID);
  if (!job) return false;

  try {
    const result = await processSingleJob(job);
    completeJob(job.id, result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Background job failed';
    console.error(`[Worker ${WORKER_ID}] Job ${job.id} (${job.job_type}) failed: ${msg}`);
    failJob(job.id, msg);
  }
  return true;
}

export function runSchedulerTick(): void {
  if (isShuttingDown) return;
  const db = getDb();
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  // 1. Enqueue due scheduled posts safely with idempotency keys.
  //    AUTO_APPROVED posts with no schedule publish ASAP; SCHEDULED posts
  //    wait for their scheduled_for time.
  const duePosts = db
    .prepare(
      `SELECT id, workspace_id, page_id, headline, body_text, hashtags_json, scheduled_for FROM generated_content
       WHERE COALESCE(is_paused, 0) = 0
         AND (
           (lifecycle_status = 'AUTO_APPROVED')
           OR (lifecycle_status = 'SCHEDULED' AND scheduled_for IS NOT NULL AND scheduled_for <= ?)
         )`
    )
    .all(nowIso) as Array<{ id: string; workspace_id: string; page_id: string; headline: string; body_text: string; hashtags_json: string; scheduled_for: string | null }>;

  for (const post of duePosts) {
    // Duplicate guard at queue-add time: skip enqueueing duplicate/scheduled-duplicate posts
    try {
      const dup = checkDuplicateContent({
        workspaceId: post.workspace_id,
        pageId: post.page_id,
        contentId: post.id,
        text: `${post.headline || ''} ${post.body_text || ''} ${parseJsonSafe<string[]>(post.hashtags_json, []).join(' ')}`,
        scheduledFor: post.scheduled_for ?? null,
        contentType: 'post',
      });
      if (dup.status === 'EXACT_DUPLICATE' || dup.status === 'SCHEDULED_DUPLICATE') {
        console.warn(`[Scheduler] Skipping duplicate post ${post.id}: ${dup.reason}`);
        continue;
      }
      if (dup.status === 'HIGHLY_SIMILAR') {
        // highly similar same-page posts require review; do not auto-queue
        console.warn(`[Scheduler] Skipping highly-similar post ${post.id}: ${dup.reason}`);
        continue;
      }
    } catch {
      // ignore guard errors; proceed to enqueue
    }
    enqueueJob({
      workspaceId: post.workspace_id,
      pageId: post.page_id,
      jobType: 'PUBLISHING_SCHEDULER',
      payload: { contentId: post.id },
      idempotencyKey: `sched_pub_${post.id}`,
    });
  }

  // 2. Daily autopilot loop — once per day per autopilot-enabled page:
  //    refresh research topics, then generate the next content package.
  //    Idempotency keys make each enqueue fire exactly once per day.
  const autopilotPages = db
    .prepare(
      `SELECT id, workspace_id FROM facebook_pages
       WHERE autopilot_enabled = 1 AND is_enabled = 1 AND emergency_paused = 0`
    )
    .all() as Array<{ id: string; workspace_id: string }>;
  for (const page of autopilotPages) {
    enqueueJob({
      workspaceId: page.workspace_id,
      pageId: page.id,
      jobType: 'PAGE_RESEARCH_UPDATE',
      payload: {},
      idempotencyKey: `daily_research_${page.id}_${today}`,
    });
    enqueueJob({
      workspaceId: page.workspace_id,
      pageId: page.id,
      jobType: 'DAILY_CONTENT_GENERATION',
      payload: {},
      idempotencyKey: `daily_content_${page.id}_${today}`,
    });
    // Hourly Messenger DM sync so the unified inbox stays fresh
    enqueueJob({
      workspaceId: page.workspace_id,
      pageId: page.id,
      jobType: 'MESSENGER_SYNC',
      payload: {},
      idempotencyKey: `msg_sync_${page.id}_${nowIso.slice(0, 13)}`,
    });
    // Weekly content calendar + audience snapshot (Monday-anchored week key)
    const weekStart = new Date(Date.now() - ((new Date().getDay() + 6) % 7) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    enqueueJob({
      workspaceId: page.workspace_id,
      pageId: page.id,
      jobType: 'WEEKLY_CALENDAR_GENERATION',
      payload: { weekStart },
      idempotencyKey: `cal_week_${page.id}_${weekStart}`,
    });
    enqueueJob({
      workspaceId: page.workspace_id,
      pageId: page.id,
      jobType: 'AUDIENCE_ANALYSIS',
      payload: {},
      idempotencyKey: `aud_week_${page.id}_${weekStart}`,
    });
    enqueueJob({
      workspaceId: page.workspace_id,
      pageId: page.id,
      jobType: 'COMPETITOR_ANALYSIS',
      payload: {},
      idempotencyKey: `comp_week_${page.id}_${weekStart}`,
    });
    enqueueJob({
      workspaceId: page.workspace_id,
      pageId: page.id,
      jobType: 'SOCIAL_LISTENING_SCAN',
      payload: {},
      idempotencyKey: `listen_week_${page.id}_${weekStart}`,
    });
    enqueueJob({
      workspaceId: page.workspace_id,
      pageId: page.id,
      jobType: 'BRAND_PROFILE_ANALYSIS',
      payload: {},
      idempotencyKey: `brand_week_${page.id}_${weekStart}`,
    });
  }

  // 3. Daily token expiry check & hourly proactive alert scan per workspace
  const hourBucket = nowIso.slice(0, 13);

  // 4. Daily retention sweep — keep ai_usage_records bounded (90 days)
  if (Date.now() - lastRetentionAt > 24 * 60 * 60 * 1000) {
    lastRetentionAt = Date.now();
    try {
      db.prepare("DELETE FROM ai_usage_records WHERE created_at < datetime('now', '-90 days')").run();
    } catch {
      // retention is best-effort
    }
  }
  const workspaces = db.prepare('SELECT id FROM workspaces').all() as Array<{ id: string }>;
  for (const ws of workspaces) {
    enqueueJob({
      workspaceId: ws.id,
      jobType: 'TOKEN_EXPIRY_CHECK',
      idempotencyKey: `tok_chk_${ws.id}_${today}`,
    });
    enqueueJob({
      workspaceId: ws.id,
      jobType: 'DAILY_BRIEFING',
      payload: {},
      idempotencyKey: `briefing_${ws.id}_${today}`,
    });
    enqueueJob({
      workspaceId: ws.id,
      jobType: 'PROACTIVE_SCAN',
      idempotencyKey: `pro_scan_${ws.id}_${hourBucket}`,
    });
    try {
      maybeAutoBackup(ws.id);
    } catch {
      // backup is best-effort; never block the scheduler
    }
  }
}

export function recoverInterruptedPublishingJobs(): number {
  const db = getDb();
  const res = db
    .prepare(
      `UPDATE generated_content
       SET lifecycle_status = 'RETRY_PENDING', updated_at = datetime('now')
       WHERE lifecycle_status = 'PUBLISHING'
         AND NOT EXISTS (
           SELECT 1 FROM published_posts pp
           WHERE pp.content_id = generated_content.id AND pp.status = 'PUBLISHED'
         )
         AND NOT EXISTS (
           SELECT 1 FROM background_jobs bj
           WHERE bj.idempotency_key = ('sched_pub_' || generated_content.id)
             AND bj.status = 'RUNNING'
         )`
    )
    .run();

  db.prepare(
    `UPDATE content_page_targets
     SET status = 'PENDING', updated_at = datetime('now')
     WHERE status = 'PUBLISHING'
       AND NOT EXISTS (
         SELECT 1 FROM published_posts pp
         WHERE pp.content_id = content_page_targets.content_id
           AND pp.page_id = content_page_targets.page_id
           AND pp.status = 'PUBLISHED'
       )`
  ).run();

  return Number(res.changes);
}

export function startBackgroundWorker(): void {
  if (pollTimer) return;
  isShuttingDown = false;

  try {
    recoverInterruptedPublishingJobs();
  } catch {
    // non-fatal during startup
  }

  pollTimer = setInterval(() => {
    void runWorkerTick();
  }, 4000);

  scheduleTimer = setInterval(() => {
    runSchedulerTick();
  }, 30_000);

  // Run initial scheduler sweep after boot
  setTimeout(() => {
    if (!isShuttingDown) runSchedulerTick();
  }, 2000);
}

export function stopBackgroundWorker(): void {
  isShuttingDown = true;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (scheduleTimer) {
    clearInterval(scheduleTimer);
    scheduleTimer = null;
  }
  // Release any active locks held by this worker instance
  try {
    const db = getDb();
    db.prepare(
      `UPDATE background_jobs
       SET status = 'RETRY_PENDING', locked_by = NULL, locked_until = NULL
       WHERE locked_by = ? AND status = 'RUNNING'`
    ).run(WORKER_ID);
  } catch {
    // ignore during teardown
  }
}
