import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-phase-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');

import { initDatabase, getDb, closeDatabase } from '../src/server/db/database.ts';
import { bootstrapFirstAdmin } from '../src/server/middleware/auth.ts';
import { provisionWorkspacePages } from '../src/server/db/workspaceSeeder.ts';
import { enqueueJob } from '../src/server/jobs/jobQueue.ts';
import { jaccardSimilarity, tokenSet, findSimilarPosts } from '../src/server/ai/contentSimilarity.ts';
import { buildGrowthForecast } from '../src/server/ai/growthPredictor.ts';
import {
  addListeningKeyword,
  removeListeningKeyword,
  listListeningKeywords,
} from '../src/server/ai/socialListening.ts';
import { buildAudienceSnapshot } from '../src/server/ai/calendarAndAudience.ts';
import { verifyBackup } from '../src/server/services/backupService.ts';
import { setAIProvider, AIProvider } from '../src/server/ai/geminiClient.ts';
import { generateDailyBriefing, listBriefings } from '../src/server/ai/dailyBriefing.ts';

class StubAI implements AIProvider {
  async generateStructured<T>() {
    return {
      text: '{}',
      parsed: {
        summary: 'Quiet day — one post published, no new leads.',
        highlights: ['1 post published'],
        recommendedActions: ['Review pending approvals'],
        warnings: [],
      } as unknown as T,
      modelUsed: 'stub',
      groundingSources: [],
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    };
  }
}

test('Phase B-F: similarity engine, job dedup, growth, listening, audience, briefing, backup', async () => {
  initDatabase();
  setAIProvider(new StubAI());
  const boot = bootstrapFirstAdmin({
    email: 'p@b.com',
    fullName: 'P',
    password: 'Password123!',
    workspaceName: 'Phase WS',
  });
  const ws = boot.workspace.id;
  provisionWorkspacePages(ws, boot.user.id);
  const db = getDb();
  const page = db.prepare('SELECT * FROM facebook_pages WHERE workspace_id = ? LIMIT 1').get(ws) as any;
  assert.ok(page);

  // --- Content similarity ---
  const a = tokenSet('CamLive launches streaming gear for creators');
  const b = tokenSet('CamLive launches streaming gear for creators today');
  assert.ok(jaccardSimilarity(a, b) > 0.5);
  const c = tokenSet('completely unrelated tax advice article');
  assert.ok(jaccardSimilarity(a, c) < 0.2);

  // Seed a published post for findSimilarPosts
  db.prepare(
    `INSERT INTO generated_content (id, workspace_id, page_id, headline, body_text, lifecycle_status)
     VALUES ('gc1', ?, ?, 'CamLive streaming gear launch', 'Details about the new streaming equipment for creators', 'PUBLISHED')`
  ).run(ws, page.id);
  db.prepare(
    `INSERT INTO published_posts (id, workspace_id, page_id, content_id, publish_mode, status, idempotency_key, published_at)
     VALUES ('pp1', ?, ?, 'gc1', 'LIVE_META', 'PUBLISHED', 'idem1', datetime('now'))`
  ).run(ws, page.id);
  const similar = findSimilarPosts(ws, page.id, 'CamLive streaming gear launch for creators');
  assert.ok(similar.length > 0);
  assert.ok(similar[0].similarity > 0.3);

  // --- Job idempotency: dedup + terminal-failure retry ---
  const j1 = enqueueJob({ workspaceId: ws, jobType: 'PROACTIVE_SCAN', idempotencyKey: 'test_key_1' });
  const j2 = enqueueJob({ workspaceId: ws, jobType: 'PROACTIVE_SCAN', idempotencyKey: 'test_key_1' });
  assert.equal(j2.deduplicated, true);
  assert.equal(j1.id, j2.id);
  db.prepare(`UPDATE background_jobs SET status = 'FAILED' WHERE id = ?`).run(j1.id);
  const j3 = enqueueJob({ workspaceId: ws, jobType: 'PROACTIVE_SCAN', idempotencyKey: 'test_key_1' });
  assert.equal(j3.id, j1.id);
  const row = db.prepare(`SELECT status, attempts FROM background_jobs WHERE id = ?`).get(j1.id) as any;
  assert.equal(row.status, 'PENDING');
  assert.equal(row.attempts, 0);

  // --- Growth predictor: honest insufficient-data path ---
  const fc = buildGrowthForecast(ws, page.id);
  assert.equal(fc.status, 'INSUFFICIENT_DATA');
  assert.ok(fc.dataPoints < 14);

  // --- Social listening keywords ---
  const kwId = addListeningKeyword(ws, page.id, 'CamLive');
  assert.ok(kwId);
  const kws = listListeningKeywords(ws, page.id);
  assert.equal(kws.length, 1);
  assert.equal((kws[0] as any).keyword, 'CamLive');
  // duplicate keyword is idempotent
  addListeningKeyword(ws, page.id, 'CamLive');
  assert.equal(listListeningKeywords(ws, page.id).length, 1);
  assert.ok(removeListeningKeyword(ws, kwId));
  assert.equal(listListeningKeywords(ws, page.id).length, 0);

  // --- Audience snapshot (deterministic, empty-data safe) ---
  const snapId = buildAudienceSnapshot(ws, page.id);
  assert.ok(snapId);
  const snap = db.prepare(`SELECT * FROM audience_snapshots WHERE id = ?`).get(snapId) as any;
  assert.ok(snap);
  assert.equal(JSON.parse(snap.metrics_json).periodDays, 30);

  // --- Daily briefing with stub AI ---
  const briefRes = await generateDailyBriefing(ws, page.id);
  assert.ok(briefRes.id);
  const brief = listBriefings(ws, page.id);
  assert.ok(brief.length >= 1);
  assert.ok(String((brief[0] as any).summary_text).includes('Quiet day'));

  // --- Backup integrity check on a real sqlite file ---
  const bakPath = path.join(tempDir, 'verify_me.db');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  fs.copyFileSync(process.env.DB_PATH!, bakPath);
  const v = verifyBackup(bakPath);
  assert.equal(v.ok, true);
  const vBad = verifyBackup(path.join(tempDir, 'nonexistent.db'));
  assert.equal(vBad.ok, false);

  closeDatabase();
});
