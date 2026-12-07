import { getDb } from './database.ts';
import { parseJsonSafe } from '../middleware/security.ts';
import { generateId } from '../security/crypto.ts';

export interface SyncStatusDTO {
  enabled: boolean;
  status: 'IDLE' | 'SYNCING' | 'ONLINE' | 'OFFLINE' | 'ERROR';
  pendingQueueCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
}

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL?.trim() || '';
  const key = process.env.SUPABASE_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  return {
    enabled: Boolean(url && key),
    url: url.replace(/\/$/, '').replace(/\/rest\/v1$/i, ''),
    key,
  };
}

export function getHybridSyncStatus(workspaceId: string): SyncStatusDTO {
  const db = getDb();
  const cfg = getSupabaseConfig();
  const pending = (
    db.prepare("SELECT COUNT(*) as cnt FROM sync_queue WHERE workspace_id = ? AND status = 'PENDING'")
      .get(workspaceId) as { cnt: number }
  )?.cnt || 0;

  const state = db.prepare('SELECT * FROM hybrid_sync_state WHERE workspace_id = ?').get(workspaceId) as Record<string, any> | undefined;

  return {
    enabled: cfg.enabled,
    status: cfg.enabled ? (state?.sync_status || 'ONLINE') : 'OFFLINE',
    pendingQueueCount: pending,
    lastSyncedAt: state?.last_synced_at || null,
    lastError: state?.last_error || null,
  };
}

const SENSITIVE_FIELD_RE = /encrypted|password|secret/i;

export function sanitizeSyncPayload(payload: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!payload || typeof payload !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (SENSITIVE_FIELD_RE.test(key)) continue;
    out[key] = value;
  }
  return out;
}

export function queueLocalChange(params: {
  workspaceId: string;
  tableName: string;
  recordId: string;
  operation: 'INSERT' | 'UPDATE' | 'DELETE';
  payload?: Record<string, unknown>;
}) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(params.tableName)) {
    throw new Error(`Invalid table name for sync: ${params.tableName}`);
  }
  const db = getDb();
  let payload = params.payload;
  if (payload === undefined && params.operation !== 'DELETE') {
    payload = (db.prepare(`SELECT * FROM ${params.tableName} WHERE id = ?`).get(params.recordId) as Record<string, unknown> | undefined) ?? {};
  }
  const id = generateId('synq');
  db.prepare(
    `INSERT INTO sync_queue (id, workspace_id, table_name, record_id, operation, payload_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'PENDING', datetime('now'))`
  ).run(
    id,
    params.workspaceId,
    params.tableName,
    params.recordId,
    params.operation,
    JSON.stringify(sanitizeSyncPayload(payload))
  );

  // Auto-trigger a debounced cloud sync so queued rows reach Supabase without a manual POST.
  triggerCloudSync(params.workspaceId);
}

const syncTimers = new Map<string, NodeJS.Timeout>();
const inFlightSyncs = new Map<string, Promise<{ synced: number; totalPending: number; reason?: string }>>();

export function triggerCloudSync(workspaceId: string, delayMs = 2000): void {
  const existing = syncTimers.get(workspaceId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    syncTimers.delete(workspaceId);
    void processSyncQueue(workspaceId).catch(() => { /* best-effort */ });
  }, delayMs);
  syncTimers.set(workspaceId, timer);
}

export function stopCloudSync(): void {
  for (const t of syncTimers.values()) clearTimeout(t);
  syncTimers.clear();
}

export async function runCloudSyncTick(): Promise<void> {
  const cfg = getSupabaseConfig();
  if (!cfg.enabled) return;
  const db = getDb();
  const workspaces = db.prepare('SELECT id FROM workspaces').all() as Array<{ id: string }>;
  for (const ws of workspaces) {
    const pending = (db.prepare("SELECT COUNT(*) as cnt FROM sync_queue WHERE workspace_id = ? AND status = 'PENDING'").get(ws.id) as { cnt: number })?.cnt || 0;
    if (pending > 0) {
      void processSyncQueue(ws.id).catch(() => { /* best-effort */ });
    }
  }
}

export async function processSyncQueue(workspaceId: string): Promise<{ synced: number; totalPending: number; reason?: string }> {
  const existing = inFlightSyncs.get(workspaceId);
  if (existing) return existing;

  const promise = runSync(workspaceId).finally(() => {
    inFlightSyncs.delete(workspaceId);
  });
  inFlightSyncs.set(workspaceId, promise);
  return promise;
}

async function runSync(workspaceId: string): Promise<{ synced: number; totalPending: number; reason?: string }> {
  const db = getDb();
  const cfg = getSupabaseConfig();
  if (!cfg.enabled) {
    return { synced: 0, totalPending: 0, reason: 'Supabase cloud sync not configured' };
  }

  const pendingItems = db
    .prepare("SELECT * FROM sync_queue WHERE workspace_id = ? AND status = 'PENDING' ORDER BY created_at ASC LIMIT 50")
    .all(workspaceId) as Array<Record<string, any>>;

  if (pendingItems.length === 0) {
    return { synced: 0, totalPending: 0, reason: 'Sync queue empty' };
  }

  let syncedCount = 0;
  for (const item of pendingItems) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(item.table_name)) {
      db.prepare("UPDATE sync_queue SET status = 'FAILED', error_message = ? WHERE id = ?").run('Invalid table name', item.id);
      continue;
    }
    try {
      const payload = parseJsonSafe(item.payload_json, {});
      const endpoint = `${cfg.url}/rest/v1/${item.table_name}`;
      
      const method = item.operation === 'INSERT' ? 'POST' : item.operation === 'UPDATE' ? 'PATCH' : 'DELETE';
      const url = item.operation === 'DELETE' ? `${endpoint}?id=eq.${item.record_id}` : endpoint;

      const resp = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          Prefer: 'return=minimal',
        },
        body: item.operation !== 'DELETE' ? JSON.stringify(payload) : undefined,
      });

      if (!resp.ok && resp.status !== 409) {
        const errText = await resp.text();
        throw new Error(`Supabase sync HTTP ${resp.status}: ${errText}`);
      }

      db.prepare("UPDATE sync_queue SET status = 'COMPLETED', processed_at = datetime('now') WHERE id = ?").run(item.id);
      syncedCount++;
    } catch (err: any) {
      db.prepare("UPDATE sync_queue SET status = 'FAILED', error_message = ? WHERE id = ?").run(err.message, item.id);
    }
  }

  db.prepare(
    `INSERT INTO hybrid_sync_state (workspace_id, sync_status, last_synced_at, updated_at)
     VALUES (?, 'ONLINE', datetime('now'), datetime('now'))
     ON CONFLICT(workspace_id) DO UPDATE SET sync_status = 'ONLINE', last_synced_at = datetime('now'), updated_at = datetime('now')`
  ).run(workspaceId);

  return { synced: syncedCount, totalPending: pendingItems.length };
}
