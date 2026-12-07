import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

// Isolated temp SQLite database before importing server modules
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-unified-'));
process.env.DB_PATH = path.join(tempDir, 'unified-test.db');
process.env.META_APP_SECRET = 'test_meta_app_secret_unified';

import { initDatabase, getDb, closeDatabase } from '../src/server/db/database.ts';
import { bootstrapFirstAdmin } from '../src/server/middleware/auth.ts';
import { provisionWorkspacePages } from '../src/server/db/workspaceSeeder.ts';
import { setAIProvider, AIProvider, AIRequestOptions } from '../src/server/ai/geminiClient.ts';
import {
  createCustomPost,
  updateUnifiedContent,
  duplicateContentAsDraft,
  deleteDraftContent,
  scheduleUnifiedContent,
  pauseScheduledContent,
  resumeScheduledContent,
  cancelUnifiedContent,
  submitForApproval,
  requestContentEdits,
  normalizeScheduleTimestamp,
  validateMediaAttachments,
  listUnifiedContent,
} from '../src/server/services/contentService.ts';
import {
  validateAndSaveUploadedMedia,
  resolveMediaPath,
  deleteStoredMediaIfUnreferenced,
} from '../src/server/mediaStore.ts';
import { runWritingAssistAgent } from '../src/server/ai/agents/contentAgent.ts';
import { publishPostToMeta, publishPostToTargetPages } from '../src/server/meta/metaClient.ts';
import {
  runSchedulerTick,
  runWorkerTick,
  recoverInterruptedPublishingJobs,
} from '../src/server/jobs/worker.ts';
import { createApiRouter } from '../src/server/routes/api.ts';
import { generateId } from '../src/server/security/crypto.ts';

class ThrowingAIProvider implements AIProvider {
  async generateStructured<T>(_options: AIRequestOptions): Promise<any> {
    throw new Error('AI should never be invoked during manual custom post creation');
  }
}

class MockAssistAIProvider implements AIProvider {
  async generateStructured<T>(options: AIRequestOptions) {
    return {
      text: '{}',
      parsed: {
        suggestedHeadline: 'Clearer Headline Ready for Review',
        suggestedText: 'Concise, readable Facebook caption with a natural closing question.',
        suggestedHashtags: ['#SocialStrategy', '#SmallBusiness', '#Growth'],
        explanation: `Applied ${options.agentName} refinement without overwriting saved draft.`,
      } as unknown as T,
      modelUsed: 'mock-gemini',
      groundingSources: [],
      usage: { promptTokens: 40, completionTokens: 45, totalTokens: 85, latencyMs: 10 },
    };
  }
}

initDatabase();
const boot = bootstrapFirstAdmin({
  email: 'unified@meridian.ai',
  fullName: 'Unified Operator',
  password: 'UnifiedPassword123!',
  workspaceName: 'Unified Studio HQ',
});
provisionWorkspacePages(boot.workspace.id, boot.user.id);

const createdMediaUrls: string[] = [];

function trackTempMedia(fileUrl: string) {
  createdMediaUrls.push(fileUrl);
  return fileUrl;
}

function getWorkspacePages() {
  const db = getDb();
  return db
    .prepare('SELECT * FROM facebook_pages WHERE workspace_id = ? ORDER BY created_at ASC')
    .all(boot.workspace.id) as Array<Record<string, any>>;
}

test('1. Custom Post Lifecycle Works Completely Without AI (Text, Link, Draft Autosave, Duplicate, Delete)', () => {
  setAIProvider(new ThrowingAIProvider());
  const pages = getWorkspacePages();
  assert.ok(pages.length >= 2);
  const pageA = pages[0];

  // Text-only custom draft
  const draftRes = createCustomPost({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    pageIds: [pageA.id],
    headline: 'Behind the Scenes at Our Workshop',
    bodyText: 'We just shipped a fresh batch of custom studio equipment this morning.',
    hashtags: ['Workshop', '#Craftsmanship'],
    callToAction: 'Tell us what you are building this week!',
    action: 'draft',
  });
  assert.equal(draftRes.content.content_origin, 'custom');
  assert.equal(draftRes.content.post_format, 'text');
  assert.equal(draftRes.content.lifecycle_status, 'DRAFT');

  // Link post validation: blocks localhost/SSRF
  assert.throws(() =>
    createCustomPost({
      workspaceId: boot.workspace.id,
      userId: boot.user.id,
      pageIds: [pageA.id],
      bodyText: 'Internal test',
      linkUrl: 'http://127.0.0.1:8080/secret',
      action: 'draft',
    })
  );

  // Valid HTTPS link post
  const linkPost = createCustomPost({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    pageIds: [pageA.id],
    headline: '2026 Engineering Benchmarks',
    bodyText: 'Read our complete breakdown on edge compute latencies.',
    linkUrl: 'https://example.com/benchmarks',
    action: 'draft',
  });
  assert.equal(linkPost.content.post_format, 'link');
  assert.equal(linkPost.content.link_url, 'https://example.com/benchmarks');

  // Autosave updates draft timestamp without creating extra approval log spam
  const db = getDb();
  const aprBefore = (
    db.prepare('SELECT COUNT(*) as c FROM content_approvals WHERE content_id = ?').get(draftRes.content.id) as { c: number }
  ).c;
  const autosaved = updateUnifiedContent({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    contentId: draftRes.content.id,
    bodyText: 'Updated manual caption via autosave with zero AI involvement.',
    isAutosave: true,
  });
  assert.equal(autosaved.body_text, 'Updated manual caption via autosave with zero AI involvement.');
  assert.ok(autosaved.last_autosaved_at);
  const aprAfter = (
    db.prepare('SELECT COUNT(*) as c FROM content_approvals WHERE content_id = ?').get(draftRes.content.id) as { c: number }
  ).c;
  assert.equal(aprAfter, aprBefore);

  // Duplicate creates editable draft copy
  const copy = duplicateContentAsDraft({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    contentId: draftRes.content.id,
  });
  assert.notEqual(copy.id, draftRes.content.id);
  assert.equal(copy.lifecycle_status, 'DRAFT');
  assert.equal(copy.content_origin, 'custom');
  assert.ok(String(copy.headline).includes('(Copy)'));

  // Delete draft removes it cleanly
  const del = deleteDraftContent({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    contentId: copy.id,
  });
  assert.equal(del.deleted, true);
});

test('2. Media Upload Validation, Multi-Photo Ordering, Video Exclusivity, and Cleanup', () => {
  // Reject unsupported MIME type
  assert.throws(
    () =>
      validateAndSaveUploadedMedia({
        buffer: Buffer.from('MZ90'),
        mimeType: 'application/x-msdownload',
        originalFilename: 'payload.exe',
      }),
    /Unsupported media format/
  );

  // Reject empty buffer
  assert.throws(
    () =>
      validateAndSaveUploadedMedia({
        buffer: Buffer.alloc(0),
        mimeType: 'image/png',
        originalFilename: 'empty.png',
      }),
    /cannot be empty/
  );

  // Reject oversized image (>10 MB)
  assert.throws(
    () =>
      validateAndSaveUploadedMedia({
        buffer: Buffer.alloc(10 * 1024 * 1024 + 5),
        mimeType: 'image/jpeg',
        originalFilename: 'huge.jpg',
      }),
    /exceeds/
  );

  // Save valid PNGs & MP4
  const img1 = validateAndSaveUploadedMedia({
    buffer: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
    mimeType: 'image/png',
    originalFilename: 'photo-1.png',
  });
  trackTempMedia(img1.fileUrl);

  const img2 = validateAndSaveUploadedMedia({
    buffer: Buffer.from('89504e470d0a1a0a0000000d49484453', 'hex'),
    mimeType: 'image/png',
    originalFilename: 'photo-2.png',
  });
  trackTempMedia(img2.fileUrl);

  const vid1 = validateAndSaveUploadedMedia({
    buffer: Buffer.from('00000018667479706d703432', 'hex'),
    mimeType: 'video/mp4',
    originalFilename: 'reel.mp4',
  });
  trackTempMedia(vid1.fileUrl);

  assert.ok(resolveMediaPath(img1.fileUrl));
  assert.equal(vid1.mediaType, 'video');

  // Block mixing video + image in same post
  assert.throws(
    () =>
      validateMediaAttachments([
        {
          mediaType: 'image',
          mediaUrl: img1.fileUrl,
          mimeType: img1.mimeType,
          fileSizeBytes: img1.fileSizeBytes,
          sortOrder: 0,
        },
        {
          mediaType: 'video',
          mediaUrl: vid1.fileUrl,
          mimeType: vid1.mimeType,
          fileSizeBytes: vid1.fileSizeBytes,
          sortOrder: 1,
        },
      ]),
    /Cannot combine videos and images/
  );

  // Block > 10 images
  assert.throws(
    () =>
      validateMediaAttachments(
        Array.from({ length: 11 }, (_, idx) => ({
          mediaType: 'image' as const,
          mediaUrl: img1.fileUrl,
          mimeType: 'image/png',
          fileSizeBytes: img1.fileSizeBytes,
          sortOrder: idx,
        }))
      ),
    /up to 10 images/
  );

  // Create multi-photo custom post and verify preserved order
  const pages = getWorkspacePages();
  const multiPost = createCustomPost({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    pageIds: [pages[0].id],
    bodyText: 'Two curated launch photos in order.',
    attachments: [
      {
        mediaType: 'image',
        mediaUrl: img1.fileUrl,
        mimeType: img1.mimeType,
        fileSizeBytes: img1.fileSizeBytes,
        sortOrder: 0,
        originalFilename: 'photo-1.png',
      },
      {
        mediaType: 'image',
        mediaUrl: img2.fileUrl,
        mimeType: img2.mimeType,
        fileSizeBytes: img2.fileSizeBytes,
        sortOrder: 1,
        originalFilename: 'photo-2.png',
      },
    ],
    action: 'draft',
  });
  assert.equal(multiPost.content.post_format, 'multi_photo');
  assert.equal(multiPost.content.attachments.length, 2);
  assert.equal(multiPost.content.attachments[0].mediaUrl, img1.fileUrl);
  assert.equal(multiPost.content.attachments[1].mediaUrl, img2.fileUrl);

  // Reorder images in updateUnifiedContent
  const reordered = updateUnifiedContent({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    contentId: multiPost.content.id,
    attachments: [
      {
        mediaType: 'image',
        mediaUrl: img2.fileUrl,
        mimeType: img2.mimeType,
        fileSizeBytes: img2.fileSizeBytes,
        sortOrder: 0,
        originalFilename: 'photo-2.png',
      },
      {
        mediaType: 'image',
        mediaUrl: img1.fileUrl,
        mimeType: img1.mimeType,
        fileSizeBytes: img1.fileSizeBytes,
        sortOrder: 1,
        originalFilename: 'photo-1.png',
      },
    ],
  });
  assert.equal(reordered.attachments[0].mediaUrl, img2.fileUrl);
  assert.equal(reordered.attachments[1].mediaUrl, img1.fileUrl);
});

test('3. Multi-Page Authorization, Timezone Scheduling, Pause/Resume/Cancel, & Worker Recovery', async () => {
  const db = getDb();
  const pages = getWorkspacePages();
  const pageA = pages[0];
  const pageB = pages[1];

  // Timezone conversion checks (EST winter vs EDT summer + invalid timezone)
  const est = normalizeScheduleTimestamp('2026-12-20T09:00', 'America/New_York');
  assert.equal(est.utcIso, '2026-12-20T14:00:00.000Z');
  assert.equal(est.timezone, 'America/New_York');

  const edt = normalizeScheduleTimestamp('2026-07-15T09:00', 'America/New_York');
  assert.equal(edt.utcIso, '2026-07-15T13:00:00.000Z');

  assert.throws(() => normalizeScheduleTimestamp('2026-12-20T09:00', 'Mars/Olympus_Mons'), /Invalid timezone/);

  // Create disconnected temporary page and verify authorization blocks targeting it
  const badPageId = generateId('fbpg');
  db.prepare(
    `INSERT INTO facebook_pages (id, workspace_id, meta_page_id, page_name, encrypted_page_token, connection_status, is_enabled)
     VALUES (?, ?, ?, 'Disconnected Page', '', 'DISCONNECTED', 1)`
  ).run(badPageId, boot.workspace.id, '99999999');

  assert.throws(
    () =>
      createCustomPost({
        workspaceId: boot.workspace.id,
        userId: boot.user.id,
        pageIds: [badPageId],
        bodyText: 'Should reject disconnected Page',
        action: 'draft',
      }),
    /disconnected/i
  );

  // Multi-page post with per-Page override + scheduled immediately in past so worker can evaluate pause/resume
  const pastDueNaive = '2026-01-10T08:30';
  const multiSched = createCustomPost({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    pageIds: [pageA.id, pageB.id],
    headline: 'Q1 Community Update Across Brands',
    bodyText: 'Sharing our latest roadmap milestones with our followers.',
    pageOverrides: {
      [pageB.id]: {
        bodyText: 'Page B tailored roadmap update for our hardware community.',
      },
    },
    action: 'schedule',
    scheduledFor: pastDueNaive,
    timezone: 'America/New_York',
  });
  assert.equal(multiSched.content.lifecycle_status, 'SCHEDULED');
  assert.equal(multiSched.content.pageTargets.length, 2);
  assert.equal(multiSched.content.scheduled_for, '2026-01-10T13:30:00.000Z');

  // Pause scheduled post and verify runSchedulerTick does NOT enqueue a PUBLISHING_SCHEDULER job for it
  const paused = pauseScheduledContent({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    contentId: multiSched.content.id,
  });
  assert.equal(paused.is_paused, true);

  runSchedulerTick();
  const jobWhilePaused = db
    .prepare('SELECT * FROM background_jobs WHERE idempotency_key = ?')
    .get(`sched_pub_${multiSched.content.id}`);
  assert.equal(jobWhilePaused, undefined);

  // Resume, then cancel scheduled post
  const resumed = resumeScheduledContent({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    contentId: multiSched.content.id,
  });
  assert.equal(resumed.is_paused, false);

  const cancelled = cancelUnifiedContent({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    contentId: multiSched.content.id,
  });
  assert.equal(cancelled.lifecycle_status, 'CANCELLED');

  // Worker recovery resets stale PUBLISHING content & targets cleanly
  const stalePost = createCustomPost({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    pageIds: [pageA.id],
    bodyText: 'Post left in PUBLISHING during server restart',
    action: 'draft',
  });
  db.prepare("UPDATE generated_content SET lifecycle_status = 'PUBLISHING' WHERE id = ?").run(stalePost.content.id);
  db.prepare("UPDATE content_page_targets SET status = 'PUBLISHING' WHERE content_id = ?").run(stalePost.content.id);

  const recoveredCount = recoverInterruptedPublishingJobs();
  assert.ok(recoveredCount >= 1);
  const afterRecovery = db
    .prepare('SELECT lifecycle_status FROM generated_content WHERE id = ?')
    .get(stalePost.content.id) as { lifecycle_status: string };
  assert.equal(afterRecovery.lifecycle_status, 'RETRY_PENDING');

  // Verify runSchedulerTick + runWorkerTick executes a due scheduled post cleanly
  const dueCustom = createCustomPost({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    pageIds: [pageA.id],
    headline: 'Due Worker Custom Scheduled Post',
    bodyText: 'Should be picked up by scheduler and worker tick.',
    action: 'schedule',
    scheduledFor: '2026-01-05T10:00',
    timezone: 'UTC',
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ id: 'worker_sched_post_99' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  ) as any;
  try {
    runSchedulerTick();
    // Drain any queued jobs so the scheduled publishing job runs
    for (let i = 0; i < 15; i++) {
      const worked = await runWorkerTick();
      if (!worked) break;
    }
    const publishedCheck = db
      .prepare('SELECT lifecycle_status, published_permalink_url FROM generated_content WHERE id = ?')
      .get(dueCustom.content.id) as { lifecycle_status: string; published_permalink_url: string };
    assert.equal(publishedCheck.lifecycle_status, 'PUBLISHED');
    assert.ok(publishedCheck.published_permalink_url.includes('worker_sched_post_99'));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('4. Approval Workflow & Optional Non-Destructive AI Writing Assist', async () => {
  setAIProvider(new MockAssistAIProvider());
  const pages = getWorkspacePages();
  const pageA = pages[0];

  const draft = createCustomPost({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    pageIds: [pageA.id],
    headline: 'Initial Manual Headline',
    bodyText: 'Raw operator draft before any assist.',
    action: 'submit_approval',
  });
  assert.equal(draft.content.lifecycle_status, 'REVIEW');

  // Writing assist must return suggestion without mutating the saved DB record
  const suggestion = await runWritingAssistAgent({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    pageId: pageA.id,
    action: 'improve',
    text: draft.content.body_text,
    headline: draft.content.headline,
  });
  assert.equal(suggestion.suggestedHeadline, 'Clearer Headline Ready for Review');
  const untouched = listUnifiedContent({ workspaceId: boot.workspace.id, search: 'Initial Manual Headline' });
  assert.equal(untouched[0].body_text, 'Raw operator draft before any assist.');

  // Request edits transitions REVIEW -> DRAFT with edit_notes
  const sentBack = requestContentEdits({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    contentId: draft.content.id,
    notes: 'Add customer launch date before approving.',
  });
  assert.equal(sentBack.lifecycle_status, 'DRAFT');
  assert.equal(sentBack.edit_notes, 'Add customer launch date before approving.');

  // Resubmit & schedule
  submitForApproval({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    contentId: draft.content.id,
    notes: 'Added requested launch details.',
  });
  const sched = scheduleUnifiedContent({
    workspaceId: boot.workspace.id,
    userId: boot.user.id,
    contentId: draft.content.id,
    scheduledFor: '2026-12-28T10:00',
    timezone: 'UTC',
  });
  assert.equal(sched.status, 'SCHEDULED');
});

test('5. Meta Graph API Publishing: Single Photo, Multi-Photo, Video, Multi-Page Partial Failure, & Immutability', async () => {
  const pages = getWorkspacePages();
  const pageA = pages[0];
  const pageB = pages[1];
  const calls: Array<{ url: string; method?: string; bodyStr?: string }> = [];

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    const bodyStr = typeof init?.body === 'string' ? init.body : '';
    calls.push({ url, method: init?.method, bodyStr });

    // Simulate failure on pageB
    if (url.includes(`/${pageB.meta_page_id}/`)) {
      return new Response(
        JSON.stringify({ error: { message: 'Temporary Meta rate limit', code: 4 } }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/photos')) {
      return new Response(JSON.stringify({ id: `photo_${calls.length}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/videos')) {
      return new Response(JSON.stringify({ id: `video_${calls.length}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ id: `feed_${calls.length}` }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as any;

  try {
    const p1 = validateAndSaveUploadedMedia({
      buffer: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
      mimeType: 'image/png',
      originalFilename: 'p1.png',
    });
    trackTempMedia(p1.fileUrl);

    const p2 = validateAndSaveUploadedMedia({
      buffer: Buffer.from('89504e470d0a1a0a0000000d49484454', 'hex'),
      mimeType: 'image/png',
      originalFilename: 'p2.png',
    });
    trackTempMedia(p2.fileUrl);

    const vid = validateAndSaveUploadedMedia({
      buffer: Buffer.from('00000018667479706d703432', 'hex'),
      mimeType: 'video/mp4',
      originalFilename: 'clip.mp4',
    });
    trackTempMedia(vid.fileUrl);

    // A) Multi-photo upload + attached_media /feed post + Multi-Page partial failure
    const multiPagePost = createCustomPost({
      workspaceId: boot.workspace.id,
      userId: boot.user.id,
      pageIds: [pageA.id, pageB.id],
      headline: 'Multi-Photo Launch Showcase',
      bodyText: 'Check out our two custom product shots.',
      attachments: [
        { mediaType: 'image', mediaUrl: p1.fileUrl, mimeType: 'image/png', fileSizeBytes: p1.fileSizeBytes, sortOrder: 0 },
        { mediaType: 'image', mediaUrl: p2.fileUrl, mimeType: 'image/png', fileSizeBytes: p2.fileSizeBytes, sortOrder: 1 },
      ],
      action: 'ready',
    });

    const fanout = await publishPostToTargetPages({
      workspaceId: boot.workspace.id,
      contentId: multiPagePost.content.id,
      actorUserId: boot.user.id,
    });
    assert.equal(fanout.totalTargets, 2);
    assert.equal(fanout.succeededCount, 1);
    assert.equal(fanout.failedCount, 1);
    assert.equal(fanout.partialFailure, true);
    assert.equal(fanout.lifecycleStatus, 'PUBLISHED');

    const pageAFeedCall = calls.find((c) => c.url.includes(`/${pageA.meta_page_id}/feed`));
    assert.ok(pageAFeedCall, 'Expected multi-photo /feed publish call');
    assert.ok(pageAFeedCall.bodyStr?.includes('attached_media='), 'Expected attached_media payload');

    // Published post immutability check
    assert.throws(
      () =>
        updateUnifiedContent({
          workspaceId: boot.workspace.id,
          userId: boot.user.id,
          contentId: multiPagePost.content.id,
          bodyText: 'Should fail on published post',
        }),
      /Published posts cannot be edited/
    );
    assert.throws(
      () =>
        deleteDraftContent({
          workspaceId: boot.workspace.id,
          userId: boot.user.id,
          contentId: multiPagePost.content.id,
        }),
      /published posts cannot be deleted/i
    );

    // B) Video upload uses graph-video.facebook.com endpoint
    const videoPost = createCustomPost({
      workspaceId: boot.workspace.id,
      userId: boot.user.id,
      pageIds: [pageA.id],
      headline: 'Short Product Demo Video',
      bodyText: 'See our new editor workflow in 30 seconds.',
      attachments: [
        { mediaType: 'video', mediaUrl: vid.fileUrl, mimeType: 'video/mp4', fileSizeBytes: vid.fileSizeBytes, sortOrder: 0 },
      ],
      action: 'ready',
    });
    const vidPub = await publishPostToMeta({
      workspaceId: boot.workspace.id,
      pageId: pageA.id,
      contentId: videoPost.content.id,
    });
    assert.equal(vidPub.alreadyPublished, false);
    assert.ok(calls.some((c) => c.url.startsWith('https://graph-video.facebook.com/')));

    // C) Duplicate block prevents publishing identical content twice without confirmation
    const dupAttempt = createCustomPost({
      workspaceId: boot.workspace.id,
      userId: boot.user.id,
      pageIds: [pageA.id],
      headline: 'Short Product Demo Video',
      bodyText: 'See our new editor workflow in 30 seconds.',
      action: 'draft',
    });
    getDb().prepare("UPDATE generated_content SET lifecycle_status = 'APPROVED' WHERE id = ?").run(dupAttempt.content.id);
    await assert.rejects(
      () =>
        publishPostToMeta({
          workspaceId: boot.workspace.id,
          pageId: pageA.id,
          contentId: dupAttempt.content.id,
        }),
      /blocked|similar|duplicate/i
    );

    // Explicit allowDuplicate overrides duplicate guard cleanly
    const overrideRes = await publishPostToMeta({
      workspaceId: boot.workspace.id,
      pageId: pageA.id,
      contentId: dupAttempt.content.id,
      allowDuplicate: true,
    });
    assert.equal(overrideRes.alreadyPublished, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('6. HTTP API Integration: Binary Upload, Custom Post Endpoints, Pause/Resume, Filtering, & Overview Activity', async () => {
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use(
    '/api/media/upload-binary',
    express.raw({
      limit: '105mb',
      type: ['image/*', 'video/*', 'application/octet-stream'],
    })
  );
  app.use('/api', createApiRouter());

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'unified@meridian.ai', password: 'UnifiedPassword123!' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = (await loginRes.json()) as { token: string };
    const authHeaders = { Authorization: `Bearer ${token}` };

    const pages = getWorkspacePages();

    // Binary image upload
    const pngBytes = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de', 'hex');
    const uploadRes = await fetch(`${baseUrl}/api/media/upload-binary`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/octet-stream',
        'x-media-mime': 'image/png',
        'x-media-filename': encodeURIComponent('banner.png'),
        'x-page-id': pages[0].id,
      },
      body: pngBytes,
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as { fileUrl: string; mediaType: string };
    trackTempMedia(uploaded.fileUrl);
    assert.equal(uploaded.mediaType, 'image');

    // Create & schedule custom post via HTTP
    const createRes = await fetch(`${baseUrl}/api/content/custom`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pageIds: [pages[0].id],
        headline: 'HTTP Custom Scheduled Launch',
        bodyText: 'Scheduled directly from the unified endpoint.',
        attachments: [
          {
            mediaType: 'image',
            mediaUrl: uploaded.fileUrl,
            mimeType: 'image/png',
            fileSizeBytes: pngBytes.length,
            sortOrder: 0,
            originalFilename: 'banner.png',
          },
        ],
        action: 'schedule',
        scheduledFor: '2027-01-15T14:00',
        timezone: 'America/Los_Angeles',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdPayload = (await createRes.json()) as { content: { id: string; lifecycle_status: string } };
    assert.equal(createdPayload.content.lifecycle_status, 'SCHEDULED');

    // Pause & resume endpoints
    const pauseRes = await fetch(`${baseUrl}/api/content/${createdPayload.content.id}/pause`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(pauseRes.status, 200);
    const pauseJson = (await pauseRes.json()) as { isPaused: boolean };
    assert.equal(pauseJson.isPaused, true);

    const resumeRes = await fetch(`${baseUrl}/api/content/${createdPayload.content.id}/resume`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(resumeRes.status, 200);
    const resumeJson = (await resumeRes.json()) as { isPaused: boolean };
    assert.equal(resumeJson.isPaused, false);

    // Filter custom scheduled photo posts via GET /api/content
    const listRes = await fetch(
      `${baseUrl}/api/content?origin=custom&status=SCHEDULED&mediaType=photo&search=HTTP`,
      { headers: authHeaders }
    );
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as { items: Array<{ id: string }> };
    assert.ok(listJson.items.some((item) => item.id === createdPayload.content.id));

    // Dashboard overview exposes publishingActivity summary
    const dashRes = await fetch(`${baseUrl}/api/dashboard/overview`, { headers: authHeaders });
    assert.equal(dashRes.status, 200);
    const dashJson = (await dashRes.json()) as {
      publishingActivity: { draftsCount: number; scheduledCount: number; customPostsCount: number; recentPosts: Array<unknown> };
    };
    assert.ok(dashJson.publishingActivity);
    assert.ok(dashJson.publishingActivity.scheduledCount >= 1);
    assert.ok(dashJson.publishingActivity.customPostsCount >= 1);
    assert.ok(Array.isArray(dashJson.publishingActivity.recentPosts));

    // Cancel and delete scheduled post
    const cancelRes = await fetch(`${baseUrl}/api/content/${createdPayload.content.id}/cancel`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(cancelRes.status, 200);

    const delRes = await fetch(`${baseUrl}/api/content/${createdPayload.content.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const url of createdMediaUrls) {
      deleteStoredMediaIfUnreferenced(url, () => false);
    }
    closeDatabase();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
