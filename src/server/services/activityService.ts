import { getDb } from '../db/database.ts';
import { generateId } from '../security/crypto.ts';

export type ActivityEventType =
  | 'POST_PUBLISHED'
  | 'POST_FAILED'
  | 'COMMENT_RECEIVED'
  | 'MESSAGE_RECEIVED'
  | 'AI_ACTION'
  | 'AUTOMATION'
  | 'APPROVAL'
  | 'LEAD'
  | 'ERROR'
  | 'SYNC'
  | 'SYSTEM';

export interface ActivityInput {
  workspaceId: string;
  eventType: ActivityEventType | string;
  source?: string;
  pageId?: string | null;
  relatedRecordId?: string | null;
  title: string;
  description?: string;
  actorName?: string;
  metadata?: Record<string, unknown>;
  status?: 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR' | 'CRITICAL';
  occurredAt?: string;
  /** Stable dedupe key — same event from multiple sources records once. */
  idempotencyKey: string;
}

/**
 * Record a unified activity event. INSERT OR IGNORE on
 * (workspace_id, idempotency_key) prevents duplicates when the same
 * event arrives from webhooks, polling, and local actions.
 */
export function recordActivity(input: ActivityInput): { recorded: boolean; id?: string } {
  const db = getDb();
  const id = generateId('act');
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO activity_events (
        id, workspace_id, event_type, source, page_id, related_record_id,
        title, description, actor_name, metadata_json, status, occurred_at, idempotency_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), ?)`
    )
    .run(
      id,
      input.workspaceId,
      input.eventType,
      input.source || 'system',
      input.pageId || null,
      input.relatedRecordId || null,
      input.title,
      input.description || '',
      input.actorName || '',
      JSON.stringify(input.metadata || {}),
      input.status || 'INFO',
      input.occurredAt || null,
      input.idempotencyKey
    );
  return { recorded: Number(res.changes) > 0, id: Number(res.changes) > 0 ? id : undefined };
}

export function markActivityRead(workspaceId: string, activityId: string): boolean {
  const res = getDb()
    .prepare(
      `UPDATE activity_events SET read_at = datetime('now')
       WHERE id = ? AND workspace_id = ? AND read_at IS NULL`
    )
    .run(activityId, workspaceId);
  return res.changes > 0;
}

export function markAllActivitiesRead(workspaceId: string): number {
  const res = getDb()
    .prepare(
      `UPDATE activity_events SET read_at = datetime('now')
       WHERE workspace_id = ? AND read_at IS NULL AND dismissed_at IS NULL`
    )
    .run(workspaceId);
  return Number(res.changes);
}

export function dismissActivity(workspaceId: string, activityId: string): boolean {
  const res = getDb()
    .prepare(
      `UPDATE activity_events SET dismissed_at = datetime('now'), read_at = COALESCE(read_at, datetime('now'))
       WHERE id = ? AND workspace_id = ?`
    )
    .run(activityId, workspaceId);
  return res.changes > 0;
}
