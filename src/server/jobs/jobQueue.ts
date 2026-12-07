import { getDb } from '../db/database.ts';
import { generateId } from '../security/crypto.ts';
import { JobStatus, JobType } from '../../shared/types.ts';

export interface EnqueueJobParams {
  workspaceId: string;
  pageId?: string | null;
  jobType: JobType;
  payload?: Record<string, unknown>;
  idempotencyKey?: string;
  runAfterIso?: string;
  maxAttempts?: number;
}

export function enqueueJob(params: EnqueueJobParams): { id: string; deduplicated: boolean } {
  const db = getDb();

  if (params.idempotencyKey) {
    const existing = db
      .prepare(
        `SELECT id FROM background_jobs
         WHERE idempotency_key = ? AND status IN ('PENDING', 'RUNNING', 'RETRY_PENDING', 'COMPLETED')`
      )
      .get(params.idempotencyKey) as { id: string } | undefined;
    if (existing) {
      return { id: existing.id, deduplicated: true };
    }
  }

  const jobId = generateId('job');
  db.prepare(
    `INSERT INTO background_jobs (
      id, workspace_id, page_id, job_type, payload_json, idempotency_key,
      status, max_attempts, run_after
    ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
  ).run(
    jobId,
    params.workspaceId,
    params.pageId ?? null,
    params.jobType,
    JSON.stringify(params.payload ?? {}),
    params.idempotencyKey ?? null,
    params.maxAttempts ?? 3,
    params.runAfterIso ?? new Date().toISOString().replace('T', ' ').slice(0, 19)
  );

  return { id: jobId, deduplicated: false };
}

export function claimNextJob(workerId: string): Record<string, any> | null {
  const db = getDb();
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const lockUntil = new Date(Date.now() + 120_000).toISOString().replace('T', ' ').slice(0, 19);

  db.exec('BEGIN IMMEDIATE;');
  try {
    // Recover stale locks from crashed workers before claiming
    db.prepare(
      `UPDATE background_jobs
       SET status = 'RETRY_PENDING', locked_by = NULL, locked_until = NULL, updated_at = datetime('now')
       WHERE status = 'RUNNING' AND locked_until IS NOT NULL AND locked_until < ?`
    ).run(nowStr);

    // Pick next runnable job whose Page does not already have another RUNNING job (per-Page isolation)
    const candidate = db
      .prepare(
        `SELECT bj.* FROM background_jobs bj
         WHERE bj.status IN ('PENDING', 'RETRY_PENDING')
           AND bj.run_after <= ?
           AND (
             bj.page_id IS NULL
             OR NOT EXISTS (
               SELECT 1 FROM background_jobs running
               WHERE running.page_id = bj.page_id AND running.status = 'RUNNING'
             )
           )
         ORDER BY bj.created_at ASC
         LIMIT 1`
      )
      .get(nowStr) as Record<string, any> | undefined;

    if (!candidate) {
      db.exec('COMMIT;');
      return null;
    }

    db.prepare(
      `UPDATE background_jobs
       SET status = 'RUNNING', attempts = attempts + 1, locked_by = ?, locked_until = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(workerId, lockUntil, candidate.id);

    const claimed = db.prepare('SELECT * FROM background_jobs WHERE id = ?').get(candidate.id) as Record<string, any>;
    db.exec('COMMIT;');
    return claimed;
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function completeJob(jobId: string, result?: unknown): void {
  const db = getDb();
  db.prepare(
    `UPDATE background_jobs
     SET status = 'COMPLETED', locked_by = NULL, locked_until = NULL, result_json = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(JSON.stringify(result ?? {}), jobId);
}

export function failJob(jobId: string, errorMessage: string): JobStatus {
  const db = getDb();
  const job = db.prepare('SELECT attempts, max_attempts FROM background_jobs WHERE id = ?').get(jobId) as
    | { attempts: number; max_attempts: number }
    | undefined;
  if (!job) return 'FAILED';

  const shouldDeadLetter = job.attempts >= job.max_attempts;
  const nextStatus: JobStatus = shouldDeadLetter ? 'DEAD_LETTER' : 'RETRY_PENDING';
  const backoffSeconds = Math.min(600, 15 * Math.pow(2, job.attempts));
  const nextRunAfter = new Date(Date.now() + backoffSeconds * 1000).toISOString().replace('T', ' ').slice(0, 19);

  db.prepare(
    `UPDATE background_jobs
     SET status = ?, locked_by = NULL, locked_until = NULL, last_error = ?, run_after = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(nextStatus, errorMessage.slice(0, 500), nextRunAfter, jobId);

  return nextStatus;
}

export function cancelJob(workspaceId: string, jobId: string): boolean {
  const db = getDb();
  const res = db
    .prepare(
      `UPDATE background_jobs
       SET status = 'CANCELLED', locked_by = NULL, locked_until = NULL, updated_at = datetime('now')
       WHERE id = ? AND workspace_id = ? AND status IN ('PENDING', 'RETRY_PENDING')`
    )
    .run(jobId, workspaceId);
  return res.changes > 0;
}

export function retryJob(workspaceId: string, jobId: string): boolean {
  const db = getDb();
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const res = db
    .prepare(
      `UPDATE background_jobs
       SET status = 'PENDING', attempts = 0, run_after = ?, last_error = NULL, updated_at = datetime('now')
       WHERE id = ? AND workspace_id = ? AND status IN ('FAILED', 'DEAD_LETTER', 'CANCELLED')`
    )
    .run(nowStr, jobId, workspaceId);
  return res.changes > 0;
}
