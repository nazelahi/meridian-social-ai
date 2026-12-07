import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-dup-test-'));
process.env.DB_PATH = path.join(tempDir, 'dup-test.db');
process.env.META_APP_SECRET = 'dup_meta_secret_123';
process.env.META_WEBHOOK_VERIFY_TOKEN = 'dup_verify_token';

import { initDatabase, getDb, closeDatabase } from '../src/server/db/database.ts';
import { bootstrapFirstAdmin } from '../src/server/middleware/auth.ts';
import { provisionWorkspacePages } from '../src/server/db/workspaceSeeder.ts';
import { checkDuplicateContent } from '../src/server/services/duplicateDetection.ts';
import { publishPostToMeta } from '../src/server/meta/metaClient.ts';

initDatabase();

const boot = bootstrapFirstAdmin({
  email: 'dupowner@meridian.ai',
  fullName: 'Dup Owner',
  password: 'StrongPassword123!',
  workspaceName: 'Dup Ops',
});
provisionWorkspacePages(boot.workspace.id, boot.user.id);

const db = getDb();
const pages = db.prepare('SELECT * FROM facebook_pages WHERE workspace_id = ?').all(boot.workspace.id) as Array<any>;
const pageA = pages[0];
const pageB = pages[1];

function insertContent(id: string, pageId: string, text: string, status = 'DRAFT', scheduledFor: string | null = null) {
  db.prepare(
    `INSERT INTO generated_content (id, workspace_id, page_id, headline, body_text, word_count, lifecycle_status, scheduled_for, idempotency_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, boot.workspace.id, pageId, text, '', 5, status, scheduledFor, `idem_${id}`);
}

test('duplicate detection: exact duplicate on same page', () => {
  const text = 'Exact duplicate caption for testing';
  insertContent('dup_exact_1', pageA.id, text);
  insertContent('dup_exact_2', pageA.id, text);
  const res = checkDuplicateContent({
    workspaceId: boot.workspace.id,
    pageId: pageA.id,
    contentId: 'dup_exact_2',
    text,
  });
  assert.equal(res.status, 'EXACT_DUPLICATE');
  assert.equal(res.similarityScore, 100);
  assert.ok(res.matches.length >= 1);
});

test('duplicate detection: cross-page duplicate', () => {
  const text = 'Cross page duplicate caption for testing';
  insertContent('dup_cross_1', pageB.id, text);
  insertContent('dup_cross_2', pageA.id, text);
  const res = checkDuplicateContent({
    workspaceId: boot.workspace.id,
    pageId: pageA.id,
    contentId: 'dup_cross_2',
    text,
  });
  assert.equal(res.status, 'CROSS_PAGE_DUPLICATE');
});

test('duplicate detection: scheduled duplicate', () => {
  const text = 'Scheduled duplicate caption for testing';
  const future = new Date(Date.now() + 86_400_000).toISOString();
  insertContent('dup_sched_1', pageA.id, text, 'SCHEDULED', future);
  insertContent('dup_sched_2', pageA.id, text, 'DRAFT');
  const res = checkDuplicateContent({
    workspaceId: boot.workspace.id,
    pageId: pageA.id,
    contentId: 'dup_sched_2',
    text,
    scheduledFor: future,
  });
  assert.equal(res.status, 'SCHEDULED_DUPLICATE');
});

test('duplicate detection: media exact-hash duplicate', () => {
  const mediaDir = path.resolve(process.cwd(), 'data', 'media');
  fs.mkdirSync(mediaDir, { recursive: true });
  const mediaFile = path.join(mediaDir, 'dup_media_test.png');
  fs.writeFileSync(mediaFile, Buffer.from('identical-media-bytes'));

  insertContent('dup_media_1', pageA.id, 'Original media post');
  db.prepare(
    `INSERT INTO generated_media (id, workspace_id, page_id, content_id, provider, media_url, is_selected)
     VALUES (?, ?, ?, ?, 'user_upload', ?, 1)`
  ).run('gm1', boot.workspace.id, pageA.id, 'dup_media_1', '/api/media/dup_media_test.png');

  insertContent('dup_media_2', pageA.id, 'Different caption but same media');
  const res = checkDuplicateContent({
    workspaceId: boot.workspace.id,
    pageId: pageA.id,
    contentId: 'dup_media_2',
    text: 'Different caption but same media',
    mediaFilePath: mediaFile,
  });
  assert.equal(res.status, 'MEDIA_DUPLICATE');
});

test('publishing: intentional repost confirmation bypasses duplicate block', async () => {
  // make global fetch fail so we can distinguish duplicate guard from network
  const originalFetch = global.fetch;
  global.fetch = (async () => {
    throw new Error('network disabled for test');
  }) as any;

  try {
    const text = 'Intentional repost confirmation caption';
    insertContent('dup_repost_1', pageA.id, text);
    insertContent('dup_repost_2', pageA.id, text);
    db.prepare("UPDATE generated_content SET lifecycle_status = 'APPROVED' WHERE id = 'dup_repost_2'").run();

    // Without confirmation: blocked as duplicate
    await assert.rejects(
      () => publishPostToMeta({ workspaceId: boot.workspace.id, pageId: pageA.id, contentId: 'dup_repost_2' }),
      /blocked|duplicate/i
    );

    // With confirmation: passes duplicate guard, then fails later (network)
    await assert.rejects(
      () => publishPostToMeta({ workspaceId: boot.workspace.id, pageId: pageA.id, contentId: 'dup_repost_2', allowCrossPageDuplicate: true }),
      /network failure|Meta API unavailable/i
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('cleanup', () => {
  try { fs.rmSync(path.resolve(process.cwd(), 'data', 'media', 'dup_media_test.png')); } catch {}
  closeDatabase();
  fs.rmSync(tempDir, { recursive: true, force: true });
});