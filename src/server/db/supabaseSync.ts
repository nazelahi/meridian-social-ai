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
    url: url.replace(/\/$/, ''),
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

export function queueLocalChange(params: {
  workspaceId: string;
  tableName: string;
  recordId: string;
  operation: 'INSERT' | 'UPDATE' | 'DELETE';
  payload: Record<string, unknown>;
}) {
  const db = getDb();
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
    JSON.stringify(params.payload)
  );
}

export async function processSyncQueue(workspaceId: string) {
  const db = getDb();
  const cfg = getSupabaseConfig();
  if (!cfg.enabled) {
    return { synced: 0, reason: 'Supabase cloud sync not configured' };
  }

  const pendingItems = db
    .prepare("SELECT * FROM sync_queue WHERE workspace_id = ? AND status = 'PENDING' ORDER BY created_at ASC LIMIT 50")
    .all(workspaceId) as Array<Record<string, any>>;

  if (pendingItems.length === 0) {
    return { synced: 0, reason: 'Sync queue empty' };
  }

  let syncedCount = 0;
  for (const item of pendingItems) {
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
