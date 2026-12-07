import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { getDb, backupDatabase } from '../db/database.ts';

export const BACKUP_DIR = path.resolve(process.cwd(), 'data', 'backups');
const MAX_BACKUPS = 14;

export function ensureBackupDir(): void {
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

export interface BackupRecord {
  id: string;
  file_path: string;
  file_size: number;
  status: string;
  integrity_ok: number | null;
  created_at: string;
}

export function createBackup(workspaceId: string): BackupRecord {
  ensureBackupDir();
  const fileName = `meridian_${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  const filePath = path.join(BACKUP_DIR, fileName);
  backupDatabase(filePath);
  const size = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  const id = randomUUID();
  getDb()
    .prepare(
      `INSERT INTO backup_records (id, workspace_id, file_path, file_size, status) VALUES (?, ?, ?, ?, 'OK')`
    )
    .run(id, workspaceId, filePath, size);
  pruneOldBackups(workspaceId);
  return { id, file_path: filePath, file_size: size, status: 'OK', integrity_ok: null, created_at: new Date().toISOString() };
}

export function listBackups(workspaceId: string): BackupRecord[] {
  return getDb()
    .prepare(`SELECT * FROM backup_records WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50`)
    .all(workspaceId) as unknown as BackupRecord[];
}

/** Open the backup copy and run SQLite integrity_check — never touches the live DB. */
export function verifyBackup(filePath: string): { ok: boolean; detail: string } {
  if (!fs.existsSync(filePath)) return { ok: false, detail: 'Backup file missing' };
  let db: DatabaseSync | null = null;
  try {
    // Not readOnly: WAL-mode DBs can't be opened read-only without -shm/-wal
    // sidecars. integrity_check itself performs no writes.
    db = new DatabaseSync(filePath);
    const rows = db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
    const detail = rows.map((r) => r.integrity_check).join('; ');
    return { ok: detail === 'ok', detail };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Unreadable backup' };
  } finally {
    db?.close();
  }
}

/**
 * Restore: safety-copy the current DB first, then replace the live file.
 * Caller should restart the app afterwards — the open handle keeps the old inode.
 */
export function restoreBackup(workspaceId: string, backupId: string): { ok: boolean; detail: string } {
  const db = getDb();
  const record = db
    .prepare(`SELECT * FROM backup_records WHERE id = ? AND workspace_id = ?`)
    .get(backupId, workspaceId) as BackupRecord | undefined;
  if (!record) return { ok: false, detail: 'Backup not found' };
  if (!fs.existsSync(record.file_path)) return { ok: false, detail: 'Backup file missing' };

  const check = verifyBackup(record.file_path);
  if (!check.ok) return { ok: false, detail: `Backup failed integrity check: ${check.detail}` };

  const livePath = path.resolve(process.cwd(), 'data', 'meridian.db');
  const safetyPath = path.join(BACKUP_DIR, `pre_restore_${Date.now()}.db`);
  try {
    fs.copyFileSync(livePath, safetyPath);
    fs.copyFileSync(record.file_path, livePath);
    db.prepare(
      `INSERT INTO backup_records (id, workspace_id, file_path, file_size, status) VALUES (?, ?, ?, ?, 'PRE_RESTORE_SAFETY')`
    ).run(randomUUID(), workspaceId, safetyPath, fs.statSync(safetyPath).size);
    return { ok: true, detail: `Restored. Safety copy saved at ${path.basename(safetyPath)}. Restart the app to load restored data.` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Restore failed' };
  }
}

function pruneOldBackups(workspaceId: string): void {
  const rows = getDb()
    .prepare(`SELECT id, file_path FROM backup_records WHERE workspace_id = ? ORDER BY created_at DESC`)
    .all(workspaceId) as Array<{ id: string; file_path: string }>;
  for (const row of rows.slice(MAX_BACKUPS)) {
    try {
      if (fs.existsSync(row.file_path)) fs.unlinkSync(row.file_path);
    } catch { /* best effort */ }
    getDb().prepare(`DELETE FROM backup_records WHERE id = ?`).run(row.id);
  }
}

/** Daily auto-backup — call from scheduler tick; internally once-per-day via caller keying. */
export function maybeAutoBackup(workspaceId: string): boolean {
  const last = getDb()
    .prepare(`SELECT created_at FROM backup_records WHERE workspace_id = ? AND status = 'OK' ORDER BY created_at DESC LIMIT 1`)
    .get(workspaceId) as { created_at: string } | undefined;
  if (last) {
    const ageMs = Date.now() - new Date(last.created_at.replace(' ', 'T') + 'Z').getTime();
    if (ageMs < 20 * 60 * 60 * 1000) return false; // ~daily
  }
  createBackup(workspaceId);
  return true;
}
