import crypto from 'node:crypto';
import { getDb } from '../db/database.ts';
import { aiOrchestrator } from '../ai/orchestrator.ts';
import { checkConnectionsExpiry, publishPostToMeta } from '../meta/metaClient.ts';
import { runCloudSyncTick, stopCloudSync, queueLocalChange } from '../db/supabaseSync.ts';
import { claimNextJob, completeJob, enqueueJob, failJob } from './jobQueue.ts';
import { generateId } from '../security/crypto.ts';
import { parseJsonSafe } from '../middleware/security.ts';
import { scanProactiveAlerts } from '../ai/stage2/proactiveAndOpportunities.ts';
import { runAutomationWorkflow } from './workflowEngine.ts';

const WORKER_ID = `wrk_${crypto.randomBytes(4).toString('hex')}`;
let pollTimer: NodeJS.Timeout | null = null;
let scheduleTimer: NodeJS.Timeout | null = null;
let cloudSyncTimer: NodeJS.Timeout | null = null;
let isShuttingDown = false;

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
      return { skipped: true, reason: 'Autopilot disabled for page' };
    }
    const caps = parseJsonSafe<Record<string, boolean>>(pageRow?.autopilot_capabilities_json ?? '{}', {});
    const capabilityMap: Record<string, string> = {
      TREND_DISCOVERY: 'trendResearch',
      PAGE_RESEARCH_UPDATE: 'trendResearch',
      DAILY_CONTENT_GENERATION: 'contentGeneration',
      THUMBNAIL_GENERATION: 'imageGeneration',
      PUBLISHING_SCHEDULER: 'publishing',
      COMMENT_PROCESSING: 'commentManagement',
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

      for (const entry of parsed.entry ?? []) {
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

            queueLocalChange({ workspaceId: page.workspace_id, tableName: 'conversations', recordId: convRow.id, operation: 'INSERT' });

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
              queueLocalChange({ workspaceId: page.workspace_id, tableName: 'comments', recordId: inserted.id, operation: 'INSERT' });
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
      return { commentsQueued };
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

  // 1. Enqueue due scheduled posts safely with idempotency keys
  const duePosts = db
    .prepare(
      `SELECT id, workspace_id, page_id FROM generated_content
       WHERE lifecycle_status IN ('SCHEDULED', 'AUTO_APPROVED')
         AND scheduled_for IS NOT NULL
         AND scheduled_for <= ?`
    )
    .all(nowIso) as Array<{ id: string; workspace_id: string; page_id: string }>;

  for (const post of duePosts) {
    enqueueJob({
      workspaceId: post.workspace_id,
      pageId: post.page_id,
      jobType: 'PUBLISHING_SCHEDULER',
      payload: { contentId: post.id },
      idempotencyKey: `sched_pub_${post.id}`,
    });
  }

  // 2. Daily token expiry check & hourly proactive alert scan per workspace
  const today = nowIso.slice(0, 10);
  const hourBucket = nowIso.slice(0, 13);
  const workspaces = db.prepare('SELECT id FROM workspaces').all() as Array<{ id: string }>;
  for (const ws of workspaces) {
    enqueueJob({
      workspaceId: ws.id,
      jobType: 'TOKEN_EXPIRY_CHECK',
      idempotencyKey: `tok_chk_${ws.id}_${today}`,
    });
    enqueueJob({
      workspaceId: ws.id,
      jobType: 'PROACTIVE_SCAN',
      idempotencyKey: `pro_scan_${ws.id}_${hourBucket}`,
    });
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

  // Cloud sync: push queued rows to Supabase periodically (also triggered per-mutation).
  cloudSyncTimer = setInterval(() => {
    void runCloudSyncTick();
  }, 15_000);

  // Run initial scheduler sweep after boot
  setTimeout(() => {
    if (!isShuttingDown) runSchedulerTick();
  }, 2000);
  setTimeout(() => {
    if (!isShuttingDown) void runCloudSyncTick();
  }, 5000);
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
  if (cloudSyncTimer) {
    clearInterval(cloudSyncTimer);
    cloudSyncTimer = null;
  }
  stopCloudSync();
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
