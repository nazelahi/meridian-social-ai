import crypto from 'node:crypto';
import { getDb } from '../db/database.ts';
import { aiOrchestrator } from '../ai/orchestrator.ts';
import { checkConnectionsExpiry, publishPostToMeta, syncPageMessengerFallback } from '../meta/metaClient.ts';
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
      return publishPostToMeta({
        workspaceId: job.workspace_id,
        pageId: job.page_id,
        contentId: String(payload.contentId),
      });
    }

    case 'COMMENT_PROCESSING': {
      if (!job.page_id || !payload.commentId) throw new Error('page_id and commentId required');
      return aiOrchestrator.processIncomingComment(job.workspace_id, job.page_id, String(payload.commentId), triggeredByUserId);
    }

    case 'WEBHOOK_PROCESSING': {
      const event = db
        .prepare('SELECT * FROM webhook_events WHERE id = ?')
        .get(payload.webhookEventId) as Record<string, any> | undefined;
      if (!event) return { skipped: true, reason: 'Webhook event not found' };

      const parsed = parseJsonSafe<{ entry?: Array<Record<string, any>> }>(event.payload_json, {});
      let commentsQueued = 0;
      let messagesQueued = 0;

      for (const entry of parsed.entry ?? []) {
        // Messenger Platform events (entry.messaging) — DM text messages
        for (const msg of entry.messaging ?? []) {
          if (msg?.message?.is_echo || !msg?.message?.text || !msg?.sender?.id) continue;
          const page = db
            .prepare('SELECT id, workspace_id, meta_page_id FROM facebook_pages WHERE meta_page_id = ? LIMIT 1')
            .get(entry.id) as { id: string; workspace_id: string; meta_page_id: string } | undefined;
          if (!page) continue;

          const threadKey = `dm_${msg.recipient?.id ?? page.meta_page_id}_${msg.sender.id}`;
          const convId = generateId('cnv');
          db.prepare(
            `INSERT INTO conversations (id, workspace_id, page_id, meta_thread_id, participant_name, participant_meta_id, last_message_at)
             VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
             ON CONFLICT(page_id, meta_thread_id) DO UPDATE SET last_message_at = datetime('now')`
          ).run(convId, page.workspace_id, page.id, threadKey, 'Messenger User', msg.sender.id);

          const convRow = db
            .prepare('SELECT id FROM conversations WHERE page_id = ? AND meta_thread_id = ?')
            .get(page.id, threadKey) as { id: string };

          const commentId = generateId('cmt');
          const ins = db
            .prepare(
              `INSERT OR IGNORE INTO comments (
                id, workspace_id, page_id, conversation_id, meta_comment_id,
                author_name, author_meta_id, message, channel, needs_reply, received_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DM', 1, ?)`
            )
            .run(
              commentId,
              page.workspace_id,
              page.id,
              convRow.id,
              `dm_${msg.message.mid}`,
              'Messenger User',
              msg.sender.id,
              String(msg.message.text),
              new Date(msg.timestamp || Date.now()).toISOString()
            );

          if (ins.changes > 0) {
            const row = db
              .prepare('SELECT id FROM comments WHERE page_id = ? AND meta_comment_id = ?')
              .get(page.id, `dm_${msg.message.mid}`) as { id: string } | undefined;
            if (row) {
              enqueueJob({
                workspaceId: page.workspace_id,
                pageId: page.id,
                jobType: 'COMMENT_PROCESSING',
                payload: { commentId: row.id },
                idempotencyKey: `cmt_proc_${row.id}`,
              });
              messagesQueued += 1;
            }
          }
        }

        for (const change of entry.changes ?? []) {
          if (change.field === 'feed' && change.value?.item === 'comment' && change.value?.comment_id) {
            const page = db
              .prepare('SELECT id, workspace_id FROM facebook_pages WHERE meta_page_id = ? LIMIT 1')
              .get(entry.id) as { id: string; workspace_id: string } | undefined;
            if (!page) continue;

            const threadId = String(change.value.parent_id || change.value.post_id || change.value.comment_id);
            const convId = generateId('cnv');
            db.prepare(
              `INSERT INTO conversations (id, workspace_id, page_id, meta_thread_id, participant_name)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(page_id, meta_thread_id) DO UPDATE SET last_message_at = datetime('now')`
            ).run(convId, page.workspace_id, page.id, threadId, change.value.from?.name || 'Facebook User');

            const convRow = db
              .prepare('SELECT id FROM conversations WHERE page_id = ? AND meta_thread_id = ?')
              .get(page.id, threadId) as { id: string };


            const commentId = generateId('cmt');
            db.prepare(
              `INSERT OR IGNORE INTO comments (
                id, workspace_id, page_id, conversation_id, meta_comment_id,
                author_name, author_meta_id, message
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              commentId,
              page.workspace_id,
              page.id,
              convRow.id,
              String(change.value.comment_id),
              change.value.from?.name || 'Facebook User',
              change.value.from?.id || null,
              String(change.value.message || '')
            );

            const inserted = db
              .prepare('SELECT id FROM comments WHERE page_id = ? AND meta_comment_id = ?')
              .get(page.id, String(change.value.comment_id)) as { id: string } | undefined;

            if (inserted) {
              enqueueJob({
                workspaceId: page.workspace_id,
                pageId: page.id,
                jobType: 'COMMENT_PROCESSING',
                payload: { commentId: inserted.id },
                idempotencyKey: `cmt_proc_${inserted.id}`,
              });
              commentsQueued += 1;
            }
          }
        }
      }

      db.prepare("UPDATE webhook_events SET status = 'PROCESSED', processed_at = datetime('now') WHERE id = ?").run(
        event.id
      );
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
       WHERE (lifecycle_status = 'AUTO_APPROVED')
          OR (lifecycle_status = 'SCHEDULED' AND scheduled_for IS NOT NULL AND scheduled_for <= ?)`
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

export function startBackgroundWorker(): void {
  if (pollTimer) return;
  isShuttingDown = false;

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
