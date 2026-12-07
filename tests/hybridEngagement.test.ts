import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolated test DB & env BEFORE importing server modules
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-hybrid-eng-'));
process.env.DB_PATH = path.join(tempDir, 'hybrid.db');
process.env.MEDIA_DIR = path.join(tempDir, 'media');
process.env.META_APP_SECRET = 'hybrid_test_secret_456';
process.env.META_WEBHOOK_VERIFY_TOKEN = 'hybrid_verify_456';

import { initDatabase, getDb, closeDatabase } from '../src/server/db/database.ts';
import { encryptSecret, generateId } from '../src/server/security/crypto.ts';
import { setAIProvider, AIProvider, AIRequestOptions } from '../src/server/ai/geminiClient.ts';
import { bootstrapFirstAdmin } from '../src/server/middleware/auth.ts';
import { provisionWorkspacePages } from '../src/server/db/workspaceSeeder.ts';
import { createPageKnowledgeItem } from '../src/server/ai/stage2/knowledgeAndFreshness.ts';
import { validateAndSaveMessengerAttachment } from '../src/server/mediaStore.ts';
import { runCommunityManagementAgent } from '../src/server/ai/agents/communityAgent.ts';
import { enqueueJob, claimNextJob } from '../src/server/jobs/jobQueue.ts';
import { runWorkerTick } from '../src/server/jobs/worker.ts';
import {
  syncPageCommentsFallback,
  syncPageMessengerFallback,
} from '../src/server/meta/metaClient.ts';
import {
  emitEngagementAlert,
  isWorkspaceInQuietHours,
  listEngagementConversations,
  markCommentHandledLocally,
  pauseConversationAI,
  resumeConversationAI,
  retryFailedEngagementMessage,
  runManualAIAssist,
  sendManualEngagementReply,
  setConversationHandlingMode,
  takeOverConversation,
  upsertLeadFromConversation,
} from '../src/server/services/engagementService.ts';
import { createApiRouter } from '../src/server/routes/api.ts';

class HybridMockAIProvider implements AIProvider {
  public failAll = false;
  public delayMs = 0;
  public onBeforeReturn?: () => void;

  async generateStructured<T>(options: AIRequestOptions) {
    if (this.delayMs > 0) {
      await new Promise((r) => setTimeout(r, this.delayMs));
    }
    if (this.onBeforeReturn) {
      this.onBeforeReturn();
    }
    if (this.failAll) {
      throw new Error('AI provider unavailable (simulated outage)');
    }
    if (options.agentName === 'community_management') {
      if (options.prompt.includes('Requested Action:')) {
        const isSummarize = options.prompt.includes('Requested Action: summarize');
        return {
          text: '{}',
          parsed: {
            outputText: isSummarize
              ? '• Customer asked about delivery speed and verified $49 starter pricing.\n• Operator verified details.'
              : 'Thanks for asking! Standard shipping takes 2 business days and our starter tier is $49/mo.',
            intent: 'pricing_inquiry',
            sentiment: 'positive',
            isPotentialLead: true,
            needsAttentionReason: '',
            missingFactsWarning: '',
          } as unknown as T,
          modelUsed: 'mock-gemini',
          groundingSources: [],
          usage: { promptTokens: 40, completionTokens: 35, totalTokens: 75, latencyMs: 10 },
        };
      }
      return {
        text: '{}',
        parsed: {
          intent: 'pricing_inquiry',
          sentiment: 'positive',
          language: 'English',
          topic: 'Pricing',
          needsReply: true,
          isBuyingIntent: true,
          isSpam: false,
          requiresHumanEscalation: false,
          escalationCategory: null,
          suggestedReply: 'Our starter plan is $49/month with 2-day onboarding!',
          conversationSummaryUpdate: 'Customer asked about starter plan pricing.',
        } as unknown as T,
        modelUsed: 'mock-gemini',
        groundingSources: [],
        usage: { promptTokens: 50, completionTokens: 45, totalTokens: 95, latencyMs: 12 },
      };
    }
    if (options.agentName === 'lead_intelligence') {
      return {
        text: '{}',
        parsed: {
          isValidLead: true,
          leadCategory: 'Price inquiry',
          priority: 'high',
          customerInterest: 'Starter plan pricing inquiry',
          followUpNote: 'Follow up with onboarding link',
        } as unknown as T,
        modelUsed: 'mock-gemini',
        groundingSources: [],
        usage: { promptTokens: 30, completionTokens: 25, totalTokens: 55, latencyMs: 8 },
      };
    }
    return {
      text: '{}',
      parsed: {} as unknown as T,
      modelUsed: 'mock-gemini',
      groundingSources: [],
      usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20, latencyMs: 5 },
    };
  }
}

function connectPageWithScopes(
  workspaceId: string,
  pageId: string,
  metaPageId: string,
  scopes: Record<string, 'GRANTED' | 'DECLINED'>
) {
  const db = getDb();
  const enc = encryptSecret(`page_token_${metaPageId}`);
  db.prepare(
    `UPDATE facebook_pages
     SET meta_page_id = ?, encrypted_page_token = ?, connection_status = 'CONNECTED',
         is_enabled = 1, autopilot_enabled = 1, auto_reply_enabled = 1,
         engagement_comment_mode = 'AUTOMATIC', engagement_messenger_mode = 'AUTOMATIC'
     WHERE id = ? AND workspace_id = ?`
  ).run(metaPageId, enc, pageId, workspaceId);

  for (const [scope, status] of Object.entries(scopes)) {
    db.prepare(
      `INSERT INTO page_permissions (id, page_id, scope, status, checked_at)
       VALUES (?, ?, ?, ?, datetime('now'))
       ON CONFLICT(page_id, scope) DO UPDATE SET status = excluded.status`
    ).run(generateId('perm'), pageId, scope, status);
  }
}

test('Hybrid Customer Engagement Center: comments, Messenger, AI assist, takeover concurrency, CRM, and alerts', async (t) => {
  initDatabase();
  const db = getDb();
  const mockAi = new HybridMockAIProvider();
  setAIProvider(mockAi);

  const boot = await bootstrapFirstAdmin({
    email: 'operator@meridian.test',
    password: 'StrongPassword#2026',
    fullName: 'Maya Lin',
    workspaceName: 'Hybrid Ops Studio',
  });
  const wsId = boot.workspace.id;
  const userId = boot.user.id;
  provisionWorkspacePages(wsId, userId);
  const dbPages = db.prepare('SELECT id FROM facebook_pages WHERE workspace_id = ?').all(wsId) as Array<{ id: string }>;
  const pageA = dbPages[0];
  const pageB = dbPages[1];

  connectPageWithScopes(wsId, pageA.id, 'meta_page_a', {
    pages_read_engagement: 'GRANTED',
    pages_read_user_content: 'GRANTED',
    pages_manage_engagement: 'GRANTED',
    pages_messaging: 'GRANTED',
  });
  connectPageWithScopes(wsId, pageB.id, 'meta_page_b', {
    pages_read_engagement: 'GRANTED',
    pages_read_user_content: 'GRANTED',
    pages_manage_engagement: 'GRANTED',
    pages_messaging: 'GRANTED',
  });

  // Seed verified Brand Brain fact strictly on Page A
  createPageKnowledgeItem({
    workspaceId: wsId,
    pageId: pageA.id,
    category: 'pricing',
    title: 'Starter Tier Pricing',
    content: 'Starter plan is $49/month with 2-day shipping included.',
    isVerified: true,
    userId,
  });

  const processTestComment = async (pPageId: string, authorName: string, message: string, metaThreadId: string) => {
    const cmtId = generateId('cmt');
    const convId = generateId('conv');
    let existingConv = db.prepare('SELECT id FROM conversations WHERE page_id = ? AND meta_thread_id = ?').get(pPageId, metaThreadId) as { id: string } | undefined;
    if (!existingConv) {
      db.prepare(`
        INSERT INTO conversations (id, workspace_id, page_id, channel_type, meta_thread_id, participant_name, last_message_at)
        VALUES (?, ?, ?, 'COMMENT', ?, ?, datetime('now'))
      `).run(convId, wsId, pPageId, metaThreadId, authorName);
      existingConv = { id: convId };
    }
    db.prepare(`
      INSERT INTO comments (id, workspace_id, page_id, conversation_id, meta_comment_id, author_name, message, reply_status, received_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', datetime('now'))
    `).run(cmtId, wsId, pPageId, existingConv.id, `meta_${cmtId}`, authorName, message);

    const res = await runCommunityManagementAgent({
      workspaceId: wsId,
      userId,
      pageId: pPageId,
      commentId: cmtId,
    });
    return { ...res, conversationId: existingConv.id };
  };

  // Spin up Express router to verify HTTP endpoints & permission responses
  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // Intercept global fetch for Meta Graph API calls
  const origFetch = globalThis.fetch;
  let failNextMessengerSend = false;
  let windowExpiredOnNextSend = false;
  let lastMessengerFormDataKeys: string[] = [];
  const metaCalls: Array<{ url: string; method: string; body?: string }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();

    // Forward local Express test server calls untouched
    if (url.startsWith(baseUrl)) {
      return origFetch(input, init);
    }

    metaCalls.push({
      url,
      method,
      body: typeof init?.body === 'string' ? init.body : undefined,
    });

    // 1. Comment Graph sync
    if (url.includes('/meta_page_a/posts') && method === 'GET') {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'post_a_1',
              message: 'Launching our new spring studio kit!',
              permalink_url: 'https://facebook.com/meta_page_a/posts/1',
              full_picture: 'https://cdn.example.com/kit.jpg',
              comments: {
                data: [
                  {
                    id: 'cmt_meta_101',
                    from: { id: 'usr_101', name: 'Elena Rostova', picture: { data: { url: 'https://cdn.example.com/u101.jpg' } } },
                    message: 'How fast is shipping and what does the starter tier cost?',
                    created_time: '2026-12-07T10:00:00Z',
                    permalink_url: 'https://facebook.com/meta_page_a/posts/1?comment_id=101',
                    is_hidden: false,
                    comments: {
                      data: [
                        {
                          id: 'cmt_meta_102_page_echo',
                          from: { id: 'meta_page_a', name: 'Page A' },
                          message: 'Hi Elena, checking our stock now!',
                          created_time: '2026-12-07T10:01:00Z',
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    // 2. Messenger Graph sync
    if (url.includes('/meta_page_a/conversations') && method === 'GET') {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 't_mid_900',
              participants: {
                data: [
                  { id: 'meta_page_a', name: 'Page A' },
                  { id: 'psid_alex_77', name: 'Alex Rivera', picture: { data: { url: 'https://cdn.example.com/alex.jpg' } } },
                ],
              },
              messages: {
                data: [
                  {
                    id: 'm_dm_1',
                    message: 'Hi! Can I pay via invoice for 10 kits?',
                    from: { id: 'psid_alex_77', name: 'Alex Rivera' },
                    created_time: '2026-12-07T11:00:00Z',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    // 3. Comment manual/AI reply POST /{id}/comments
    if (url.includes('/comments') && method === 'POST') {
      return new Response(
        JSON.stringify({
          id: `meta_rep_${Date.now()}`,
          permalink_url: 'https://facebook.com/meta_page_a/posts/1?comment_id=reply_1',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    // 4. Comment hide/unhide POST /{comment_id}
    if (url.includes('/cmt_meta_101') && method === 'POST') {
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    // 5. Comment delete DELETE /{comment_id}
    if (url.includes('/cmt_meta_101') && method === 'DELETE') {
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    // 6. Messenger Send API POST /{page_id}/messages
    if (url.includes('/messages') && method === 'POST') {
      if (init?.body && typeof init.body === 'object') {
        try {
          const k = Array.from((init.body as any).keys ? (init.body as any).keys() : []) as string[];
          if (k.length > 0) {
            lastMessengerFormDataKeys = k;
          }
        } catch {
          // keep previous
        }
      }
      if (windowExpiredOnNextSend) {
        windowExpiredOnNextSend = false;
        return new Response(
          JSON.stringify({
            error: {
              message: 'This message is sent outside of allowed window.',
              code: 10,
              error_subcode: 2018278,
            },
          }),
          { status: 400, headers: { 'content-type': 'application/json' } }
        );
      }
      if (failNextMessengerSend) {
        failNextMessengerSend = false;
        return new Response(
          JSON.stringify({ error: { message: 'Temporary Meta rate limit', code: 613 } }),
          { status: 429, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          recipient_id: 'psid_alex_77',
          message_id: `mid.meta_sent_${Date.now()}`,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  }) as typeof fetch;

  t.after(async () => {
    globalThis.fetch = origFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDatabase();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // ------------------------------------------------------------------
  // 1. Manual Comments: Graph sync, manual reply, hide/unhide, delete, local handled
  // ------------------------------------------------------------------
  const syncCmtRes = await syncPageCommentsFallback(wsId, pageA.id);
  assert.equal(syncCmtRes.syncedComments, 1);

  const listAfterSync = listEngagementConversations({ workspaceId: wsId, pageId: pageA.id });
  assert.equal(listAfterSync.conversations.length, 1);
  const cmtConv = listAfterSync.conversations[0];
  assert.equal(cmtConv.channel_type, 'COMMENT');
  assert.equal((cmtConv as any).related_post_message, 'Launching our new spring studio kit!');
  assert.equal((cmtConv as any).related_post_permalink_url, 'https://facebook.com/meta_page_a/posts/1');
  assert.equal(cmtConv.unread_count, 1);
  // External Page reply captured in timeline
  assert.ok(cmtConv.timeline.some((m) => m.senderType === 'EXTERNAL_PAGE' && m.messageText.includes('checking our stock')));

  const targetCommentId = (cmtConv.messages[0] as any).id as string;

  // Send manual reply via HTTP route
  const repResp = await fetch(`${baseUrl}/api/community/conversations/${(cmtConv as any).id}/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${boot.token}` },
    body: JSON.stringify({
      commentId: targetCommentId,
      replyText: 'Starter is $49/mo and ships within 2 business days!',
    }),
  });
  assert.equal(repResp.status, 200);
  const repJson = await repResp.json();
  assert.equal(repJson.deliveryStatus, 'SENT');
  assert.equal(repJson.conversation.ownership_state, 'HUMAN_MANAGED');
  assert.equal(repJson.conversation.ai_paused, true);

  // Mark handled locally
  const handledConv = markCommentHandledLocally({
    workspaceId: wsId,
    commentId: targetCommentId,
    userId,
    handled: true,
  });
  assert.equal(handledConv.timeline[0].handledLocally, true);

  // Hide + Unhide + Delete via HTTP endpoints
  const hideRes = await fetch(`${baseUrl}/api/community/comments/${targetCommentId}/hide`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${boot.token}` },
    body: JSON.stringify({ hidden: true }),
  });
  assert.equal(hideRes.status, 200);
  const hideJson = await hideRes.json();
  assert.equal(hideJson.conversation.timeline[0].isHidden, true);

  // Missing permission blocks moderation instead of faking success
  getDb()
    .prepare("UPDATE page_permissions SET status = 'DECLINED' WHERE page_id = ? AND scope = 'pages_manage_engagement'")
    .run(pageA.id);
  const blockedHideRes = await fetch(`${baseUrl}/api/community/comments/${targetCommentId}/hide`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${boot.token}` },
    body: JSON.stringify({ hidden: false }),
  });
  assert.equal(blockedHideRes.status, 400);
  // Restore scope
  getDb()
    .prepare("UPDATE page_permissions SET status = 'GRANTED' WHERE page_id = ? AND scope = 'pages_manage_engagement'")
    .run(pageA.id);

  const delRes = await fetch(`${baseUrl}/api/community/comments/${targetCommentId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${boot.token}` },
    body: JSON.stringify({}),
  });
  assert.equal(delRes.status, 200);
  const delJson = await delRes.json();
  assert.equal(delJson.conversation.timeline[0].isDeleted, true);

  // ------------------------------------------------------------------
  // 2. Manual Messenger + Attachments + Failure/Retry + Delivery/Read Webhooks
  // ------------------------------------------------------------------
  const dmSync = await syncPageMessengerFallback(wsId, pageA.id);
  assert.equal(dmSync.syncedMessages, 1);

  const dmList = listEngagementConversations({ workspaceId: wsId, pageId: pageA.id, filter: 'messenger' });
  assert.equal(dmList.conversations.length, 1);
  const dmConv = dmList.conversations[0];
  assert.equal(dmConv.channel_type, 'MESSENGER');
  assert.equal((dmConv as any).participant_name, 'Alex Rivera');

  // Upload a valid Messenger PNG attachment locally
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]);
  const savedMedia = validateAndSaveMessengerAttachment({
    mimeType: 'image/png',
    originalFilename: 'pricing-sheet.png',
    buffer: pngBytes,
  });
  assert.equal(savedMedia.attachmentType, 'image');

  // Test 24h window failure -> MUST store FAILED and NOT fake SENT
  windowExpiredOnNextSend = true;
  await assert.rejects(
    () =>
      sendManualEngagementReply({
        workspaceId: wsId,
        userId,
        conversationId: (dmConv as any).id,
        replyText: 'Here is your custom invoice!',
        attachments: [
          {
            type: 'image',
            url: savedMedia.fileUrl,
            mimeType: savedMedia.mimeType,
            filename: (savedMedia as any).originalFilename || 'pricing-sheet.png',
            sizeBytes: savedMedia.fileSizeBytes,
          },
        ],
      }),
    /24-hour/i
  );

  const afterFail = listEngagementConversations({ workspaceId: wsId, pageId: pageA.id, filter: 'needs_attention' });
  const failedMsg = afterFail.conversations[0].timeline.find((m) => m.deliveryStatus === 'FAILED');
  assert.ok(failedMsg, 'Failed Messenger reply must remain persisted with FAILED status');

  // Retry failed Messenger message -> succeeds with multipart FormData upload
  const retryRes = await retryFailedEngagementMessage({
    workspaceId: wsId,
    userId,
    messageId: failedMsg!.id,
  });
  assert.equal(retryRes.ok, true);
  assert.ok(retryRes.metaMessageId);
  assert.ok(lastMessengerFormDataKeys.includes('filedata'));

  const retriedItem = retryRes.conversation.timeline.find((m: any) => m.id === failedMsg!.id);
  assert.ok(retriedItem);
  assert.equal(retriedItem!.deliveryStatus, 'SENT');

  // Delivery & Read webhooks update status truthfully ONLY when webhooks arrive
  const sentAtEpoch = Date.now() + 5000;
  const webhookJobId = enqueueJob({
    workspaceId: wsId,
    jobType: 'WEBHOOK_PROCESSING',
    payload: {
      object: 'page',
      entry: [
        {
          id: 'meta_page_a',
          messaging: [
            {
              sender: { id: 'psid_alex_77' },
              recipient: { id: 'meta_page_a' },
              delivery: { mids: [retryRes.metaMessageId], watermark: sentAtEpoch },
            },
            {
              sender: { id: 'psid_alex_77' },
              recipient: { id: 'meta_page_a' },
              read: { watermark: sentAtEpoch },
            },
          ],
        },
      ],
    },
  });
  assert.ok(webhookJobId);
  await runWorkerTick();

  const updatedRow = db
    .prepare('SELECT delivery_status, delivered_at, read_at FROM engagement_messages WHERE id = ?')
    .get(failedMsg!.id) as { delivery_status: string; delivered_at: string | null; read_at: string | null };
  assert.equal(updatedRow.delivery_status, 'READ');
  assert.ok(updatedRow.delivered_at);
  assert.ok(updatedRow.read_at);

  // ------------------------------------------------------------------
  // 3. AI Assist in Manual Mode + Manual Independence When AI Is Down
  // ------------------------------------------------------------------
  const draftAssist = await runManualAIAssist({
    workspaceId: wsId,
    userId,
    conversationId: (dmConv as any).id,
    action: 'generate_reply',
    draftText: '',
  });
  assert.ok(draftAssist.outputText.includes('$49/mo'));
  // Ensure AI Assist NEVER auto-sent anything
  const dmAfterAssist = listEngagementConversations({ workspaceId: wsId, filter: 'messenger' }).conversations[0];
  assert.equal(
    dmAfterAssist.timeline.filter((m) => m.senderType === 'AI').length,
    0,
    'AI Assist in manual mode must never auto-send replies'
  );

  // Simulate total AI outage — manual reply must STILL succeed
  mockAi.failAll = true;
  const manualDuringOutage = await sendManualEngagementReply({
    workspaceId: wsId,
    userId,
    conversationId: (dmConv as any).id,
    replyText: 'Sending manual confirmation while AI is offline.',
  });
  assert.equal(manualDuringOutage.deliveryStatus, 'SENT');
  mockAi.failAll = false;

  // ------------------------------------------------------------------
  // 4. Hybrid Autopilot Isolation + Takeover Job Cancellation + Mid-Flight Guard
  // ------------------------------------------------------------------
  // Create two separate comment conversations on Page A: Thread 1 (Takeover) & Thread 2 (Remains AI Managed)
  const conv1 = await processTestComment(pageA.id, 'Jordan', 'How much is starter?', 'thread_iso_1');
  const conv2 = await processTestComment(pageA.id, 'Taylor', 'What is the shipping speed?', 'thread_iso_2');
  assert.equal(conv1.status, 'REPLIED');
  assert.equal(conv2.status, 'REPLIED');

  // Enqueue a pending AI job for Thread 1 and take over Thread 1
  const cmtT1Pending = generateId('cmt');
  db.prepare(
    `INSERT INTO comments (id, workspace_id, page_id, conversation_id, meta_comment_id, author_name, message, reply_status)
     VALUES (?, ?, ?, ?, ?, 'Jordan', 'Follow up question?', 'PENDING')`
  ).run(cmtT1Pending, wsId, pageA.id, conv1.conversationId, 'cmt_t1_pending');
  const pendingJobRes = enqueueJob({
    workspaceId: wsId,
    jobType: 'COMMENT_PROCESSING',
    payload: { workspaceId: wsId, pageId: pageA.id, commentId: cmtT1Pending },
  });
  const pendingJobId = pendingJobRes.id;

  takeOverConversation({ workspaceId: wsId, conversationId: conv1.conversationId, userId });

  const jobRow = db.prepare('SELECT status FROM background_jobs WHERE id = ?').get(pendingJobId) as { status: string };
  assert.equal(jobRow.status, 'CANCELLED', 'Queued AI job for taken-over conversation must be cancelled');

  // Thread 1 now blocks subsequent AI autopilot replies
  const blockedAi = await processTestComment(pageA.id, 'Jordan', 'Are you still there?', 'thread_iso_1');
  assert.equal(blockedAi.status, 'PAUSED_HUMAN_MANAGED');

  // Thread 2 on the SAME Page continues auto-replying normally!
  const siblingAi = await processTestComment(pageA.id, 'Taylor', 'Thanks, also do you offer priority onboarding?', 'thread_iso_2');
  assert.equal(siblingAi.status, 'REPLIED');

  // Mid-flight race condition: human takes over Thread 2 while AI inference is in-flight
  mockAi.onBeforeReturn = () => {
    pauseConversationAI({ workspaceId: wsId, conversationId: conv2.conversationId, userId });
  };
  const abortedMidFlight = await processTestComment(pageA.id, 'Taylor', 'Checking again?', 'thread_iso_2');
  mockAi.onBeforeReturn = undefined;
  assert.equal(abortedMidFlight.status, 'ABORTED_HUMAN_TAKEOVER');

  // Resume AI on Thread 1 and verify AI resumes
  resumeConversationAI({ workspaceId: wsId, conversationId: conv1.conversationId, userId });
  const resumedAi = await processTestComment(pageA.id, 'Jordan', 'Can I upgrade anytime?', 'thread_iso_1');
  assert.equal(resumedAi.status, 'REPLIED');

  // Manual handling mode blocks AI even before human replies
  setConversationHandlingMode({
    workspaceId: wsId,
    conversationId: conv1.conversationId,
    userId,
    handlingMode: 'MANUAL',
  });
  const manualBlocked = await processTestComment(pageA.id, 'Jordan', 'Another question in manual mode', 'thread_iso_1');
  assert.equal(manualBlocked.status, 'PAUSED_HUMAN_MANAGED');

  // ------------------------------------------------------------------
  // 5. Multi-Page Isolation + Lead CRM Dedup + Notification Preferences / Quiet Hours
  // ------------------------------------------------------------------
  await processTestComment(pageB.id, 'Samira PageB', 'Page B question only', 'thread_pageb_1');
  const pageBList = listEngagementConversations({ workspaceId: wsId, pageId: pageB.id });
  assert.equal(pageBList.conversations.length, 1);
  assert.equal((pageBList.conversations[0] as any).participant_name, 'Samira PageB');
  const pageAList = listEngagementConversations({ workspaceId: wsId, pageId: pageA.id });
  assert.ok(!pageAList.conversations.some((c) => (c as any).participant_name === 'Samira PageB'));

  // Lead CRM deduplication
  const lead1 = upsertLeadFromConversation({
    workspaceId: wsId,
    userId,
    conversationId: (dmConv as any).id,
    leadName: 'Alex Rivera',
    leadCategory: 'Price inquiry',
    priority: 'high',
    followUpNotes: 'Requested 10-kit invoice',
  });
  assert.equal(lead1.created, true);
  const lead2 = upsertLeadFromConversation({
    workspaceId: wsId,
    userId,
    conversationId: (dmConv as any).id,
    leadName: 'Alex Rivera',
    leadCategory: 'High intent',
    priority: 'urgent',
    followUpNotes: 'Confirmed budget',
  });
  assert.equal(lead2.created, false);
  const leadCount = db
    .prepare('SELECT COUNT(*) as c FROM leads WHERE workspace_id = ? AND conversation_id = ?')
    .get(wsId, (dmConv as any).id) as { c: number };
  assert.equal(leadCount.c, 1);

  // Notification preferences & Quiet hours suppression
  db.prepare('UPDATE notification_preferences SET notify_new_messenger = 0 WHERE workspace_id = ?').run(wsId);
  const prefSuppressed = emitEngagementAlert({
    workspaceId: wsId,
    pageId: pageA.id,
    alertType: 'NEW_MESSENGER',
    severity: 'medium',
    title: 'New DM',
    whatHappened: 'Alex messaged',
    whyItMatters: 'Response needed',
    recommendedAction: 'Reply in inbox',
    dedupeKey: 'test_pref_suppress_dm',
  });
  assert.equal(prefSuppressed.preferenceDisabled, true);

  // Set quiet hours covering all day (00:00 -> 23:59) to deterministically test suppression
  db.prepare("UPDATE workspaces SET quiet_hours_start = '00:00', quiet_hours_end = '23:59' WHERE id = ?").run(wsId);
  assert.equal(isWorkspaceInQuietHours(wsId, new Date('2026-12-07T12:00:00')), true);
  const quietSuppressed = emitEngagementAlert({
    workspaceId: wsId,
    pageId: pageA.id,
    alertType: 'NEW_COMMENT',
    severity: 'medium',
    title: 'Quiet comment',
    whatHappened: 'Comment arrived during quiet hours',
    whyItMatters: 'Check later',
    recommendedAction: 'Review tomorrow',
    dedupeKey: 'test_quiet_suppress_cmt',
  });
  assert.equal(quietSuppressed.quietHoursSuppressed, true);
});
