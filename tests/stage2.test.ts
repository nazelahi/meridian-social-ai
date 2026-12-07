import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import http from 'node:http';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-stage2-test-'));
process.env.DB_PATH = path.join(tempDir, 'stage2-test.db');
process.env.META_APP_SECRET = 'stage2_meta_secret_123';
process.env.META_WEBHOOK_VERIFY_TOKEN = 'stage2_verify_token';
process.env.SANDBOX_MODE = 'true';

import { initDatabase, getDb, closeDatabase } from '../src/server/db/database.ts';
import { setAIProvider, AIProvider, AIRequestOptions, GeminiAIProvider } from '../src/server/ai/geminiClient.ts';
import { bootstrapFirstAdmin } from '../src/server/middleware/auth.ts';
import { provisionSandboxWorkspaceData } from '../src/server/db/workspaceSeeder.ts';
import {
  createPageKnowledgeItem,
  ingestKnowledgeDocumentText,
  listPageKnowledge,
  updatePageKnowledgeItem,
  checkAndIndexContentFreshness,
} from '../src/server/ai/stage2/knowledgeAndFreshness.ts';
import { runCommunityManagementAgent } from '../src/server/ai/agents/communityAgent.ts';
import { runLeadIntelligenceAgent } from '../src/server/ai/agents/leadAgent.ts';
import {
  scanProactiveAlerts,
  extractAudienceQuestionsForPage,
  detectBusinessOpportunities,
} from '../src/server/ai/stage2/proactiveAndOpportunities.ts';
import {
  createAICampaignPlan,
  createContentExperiment,
  transitionExperimentStatus,
  repurposeContentItem,
  generateStrategicContentCalendar,
} from '../src/server/ai/stage2/campaignsCompetitorsExperiments.ts';
import {
  recordLearningFeedback,
  getPageLearningProfile,
  analyzeAnalyticsRootCause,
} from '../src/server/ai/stage2/learningAndAnalytics.ts';
import { askMarketingDirector, executeDirectorAction } from '../src/server/ai/stage2/marketingDirector.ts';
import { runAutomationWorkflow } from '../src/server/jobs/workflowEngine.ts';
import { createApiRouter } from '../src/server/routes/api.ts';
import { handleMetaWebhookEvent } from '../src/server/meta/webhookHandler.ts';

class Stage2MockAIProvider implements AIProvider {
  async generateStructured<T>(options: AIRequestOptions) {
    if (options.agentName === 'community_management' && options.prompt.includes('Comments:')) {
      return {
        text: '{}',
        parsed: {
          themes: [
            {
              questionText: 'What are your pricing tiers and onboarding timeline?',
              questionType: 'PRODUCT_INQUIRY',
              frequencyEstimate: 4,
              suggestedPostAngle: 'Publish a transparent onboarding + tier breakdown post.',
            },
          ],
        } as unknown as T,
        modelUsed: 'mock-gemini',
        groundingSources: [],
        usage: { promptTokens: 40, completionTokens: 60, totalTokens: 100, latencyMs: 10 },
      };
    }
    if (options.agentName === 'community_management') {
      const missingFact = options.prompt.includes('Saturday warranty inspection fee');
      return {
        text: '{}',
        parsed: {
          intent: 'product_question',
          sentiment: 'neutral',
          language: 'English',
          topic: 'Store Policy',
          needsReply: !missingFact,
          isBuyingIntent: false,
          isSpam: false,
          requiresHumanEscalation: missingFact,
          escalationCategory: missingFact ? 'missing_verified_fact' : null,
          missingKnowledgeFact: missingFact ? 'Saturday warranty inspection fee' : null,
          suggestedReply: missingFact ? '' : 'We offer complimentary onboarding within 48 hours.',
          conversationSummaryUpdate: 'Asked about support/warranty terms.',
        } as unknown as T,
        modelUsed: 'mock-gemini',
        groundingSources: [],
        usage: { promptTokens: 50, completionTokens: 60, totalTokens: 110, latencyMs: 12 },
      };
    }
    if (options.agentName === 'lead_intelligence') {
      return {
        text: '{}',
        parsed: {
          isValidLead: true,
          leadCategory: 'Price inquiry',
          priority: 'high',
          leadScore: 88,
          customerInterest: 'Wants enterprise quote for 12 seats.',
          followUpNote: 'Send Enterprise PDF.',
          suggestedFollowUpMessage: 'Hi! Here is our 12-seat Enterprise quote and onboarding calendar link.',
        } as unknown as T,
        modelUsed: 'mock-gemini',
        groundingSources: [],
        usage: { promptTokens: 45, completionTokens: 55, totalTokens: 100, latencyMs: 9 },
      };
    }
    if (options.agentName === 'repurposing') {
      return {
        text: '{}',
        parsed: {
          headline: 'Quick Poll: Biggest Bottleneck in Edge Deployments?',
          bodyText: 'Many teams cut p99 latency in half by moving auth and routing closer to users. Which bottleneck slows your releases most today—cold starts, database roundtrips, or preview builds?',
          shortCaption: 'Tell us your #1 edge bottleneck.',
          callToAction: 'Vote A, B, or C in the comments!',
          hashtags: ['#Engineering', '#EdgeCompute'],
        } as unknown as T,
        modelUsed: 'mock-gemini',
        groundingSources: [],
        usage: { promptTokens: 40, completionTokens: 70, totalTokens: 110, latencyMs: 11 },
      };
    }
    if (options.agentName === 'strategy_learning') {
      return {
        text: '{}',
        parsed: {
          strategySummary: 'Balanced 7-day cadence rotating Educational, Community Question, and Case Proof pillars.',
          slots: [
            {
              dayOffset: 1,
              hourLocal: 10,
              pillar: 'Education',
              format: 'educational',
              headlineIdea: 'Zero-Downtime Migrations Checklist',
              brief: 'Cover blue/green schema verification steps.',
              goal: 'Save & share benchmark',
            },
            {
              dayOffset: 2,
              hourLocal: 14,
              pillar: 'Community Question',
              format: 'question',
              headlineIdea: 'How Often Do You Run Schema Audits?',
              brief: 'Invite engineering leads to share release cadence.',
              goal: 'Boost comment depth',
            },
            {
              dayOffset: 3,
              hourLocal: 11,
              pillar: 'Case Proof',
              format: 'story',
              headlineIdea: 'Cutting Cold Starts by 42%',
              brief: 'Walk through real production telemetry improvements.',
              goal: 'Inbound demo requests',
            },
          ],
        } as unknown as T,
        modelUsed: 'mock-gemini',
        groundingSources: [],
        usage: { promptTokens: 60, completionTokens: 120, totalTokens: 180, latencyMs: 14 },
      };
    }
    if (options.agentName === 'campaign_planner') {
      return {
        text: '{}',
        parsed: {
          name: 'Q1 Cloud Efficiency Sprint',
          objective: 'Lead Generation',
          targetAudience: 'VP Engineering & Platform Leads',
          keyThemes: ['p99 Latency', 'Observability', 'Cost Control'],
          schedulePlan: [{ dayOffset: 1, angle: 'Benchmark breakdown', format: 'educational', bestWindow: '09:30' }],
          creativeConcepts: [{ title: 'Latency Card', visualHook: 'Before vs After ms bar', headlineIdea: '42% Faster APIs' }],
          ctaStrategy: 'Comment BENCHMARK for checklist',
          leadCapturePlan: 'Auto-classify pricing/benchmark DMs into Lead Center.',
          successMetrics: ['Engagement rate >= 4.5%', '10+ qualified leads'],
        } as unknown as T,
        modelUsed: 'mock-gemini',
        groundingSources: [],
        usage: { promptTokens: 70, completionTokens: 110, totalTokens: 180, latencyMs: 13 },
      };
    }
    if (options.agentName === 'marketing_director') {
      return {
        text: '{}',
        parsed: {
          answer: 'Based on your workspace telemetry, your strongest Page leads in total engagement while your secondary Page has an empty calendar queue.',
          evidence: ['Snapshot shows active analytics telemetry and queue state across connected Pages.'],
          uncertaintyNote: 'Period-over-period comparisons reflect available seeded daily snapshots only.',
          recommendedActions: [
            {
              actionType: 'SCAN_ALERTS',
              label: 'Run Workspace Alert Scan',
              pageId: '',
              briefOrGoal: 'Refresh proactive alerts',
            },
          ],
        } as unknown as T,
        modelUsed: 'mock-gemini',
        groundingSources: [],
        usage: { promptTokens: 90, completionTokens: 90, totalTokens: 180, latencyMs: 15 },
      };
    }
    if (options.agentName === 'root_cause_analytics') {
      return {
        text: '{}',
        parsed: {
          headlineDiagnosis: 'Engagement dip aligns with low posting cadence and topic repetition.',
          observedFacts: ['Telemetry shows 14 daily metric rows on file.'],
          possibleExplanations: [
            {
              hypothesis: 'Insufficient fresh question hooks in recent posts',
              confidence: 'medium',
              evidence: 'Recent posts leaned heavily on link-outs without interactive CTAs.',
            },
          ],
          recommendations: [
            {
              recommendation: 'Introduce 2 interactive poll/question posts this week.',
              expectedImpactNote: 'Directional improvement in comment-to-reach ratio.',
            },
          ],
        } as unknown as T,
        modelUsed: 'mock-gemini',
        groundingSources: [],
        usage: { promptTokens: 80, completionTokens: 85, totalTokens: 165, latencyMs: 14 },
      };
    }
    if (options.agentName === 'analytics') {
      return {
        text: '{}',
        parsed: {
          opportunities: [
            {
              opportunityType: 'PRODUCT_BUNDLE',
              title: 'Launch Team Onboarding Audit Offer',
              evidenceSummary: 'Multiple inbound price inquiries requested multi-seat onboarding.',
              suggestedOfferOrPost: 'Publish a dedicated 12-seat pilot offer post.',
              confidenceScore: 84,
            },
          ],
        } as unknown as T,
        modelUsed: 'mock-gemini',
        groundingSources: [],
        usage: { promptTokens: 50, completionTokens: 60, totalTokens: 110, latencyMs: 12 },
      };
    }
    if (options.agentName === 'content_generation') {
      const words = Array.from({ length: 315 }, () => 'cloudscale').join(' ');
      return {
        text: '{}',
        parsed: {
          headline: 'How Platform Teams Cut Latency With Edge Routing',
          bodyText: words,
          shortCaption: 'Edge routing blueprint.',
          hashtags: ['#Platform', '#Edge'],
          callToAction: 'Which region handles most of your traffic?',
          thumbnailConcept: 'Dark slate card',
          imagePrompt: 'Minimalist dark cyber mesh',
          sourceReferences: ['https://example.com'],
          contentCategory: 'Architecture',
          recommendedPublishTime: '2026-12-08T10:00:00Z',
          confidenceScore: 90,
          sensitivityFlags: [],
        } as unknown as T,
        modelUsed: 'mock-gemini',
        groundingSources: [],
        usage: { promptTokens: 100, completionTokens: 320, totalTokens: 420, latencyMs: 18 },
      };
    }
    return {
      text: '{}',
      parsed: {} as T,
      modelUsed: 'mock-gemini',
      groundingSources: [],
      usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20, latencyMs: 5 },
    };
  }
}

initDatabase();
setAIProvider(new Stage2MockAIProvider());

test('Stage 2.1: Migration v2 creates all 17 Stage 2 tables and additive columns', () => {
  const db = getDb();
  const tables = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
      (r) => r.name
    )
  );
  const stage2Tables = [
    'director_threads',
    'director_messages',
    'proactive_notifications',
    'page_knowledge_items',
    'content_freshness_index',
    'audience_questions',
    'campaigns',
    'campaign_recommendations',
    'competitors',
    'competitor_reports',
    'content_experiments',
    'learning_feedback',
    'recommendation_tracking',
    'business_opportunities',
    'automation_workflows',
    'automation_runs',
    'ai_budgets',
  ];
  for (const t of stage2Tables) {
    assert.equal(tables.has(t), true, `Missing Stage 2 table: ${t}`);
  }

  const leadCols = (db.prepare('PRAGMA table_info(leads)').all() as Array<{ name: string }>).map((c) => c.name);
  assert.equal(leadCols.includes('lead_score'), true);
  assert.equal(leadCols.includes('attribution_type'), true);
});

test('Stage 2.2: Page-isolated Knowledge Center & Missing-Fact Escalation', async () => {
  const boot = bootstrapFirstAdmin({
    email: 's2owner@meridian.ai',
    fullName: 'Stage2 Owner',
    password: 'StrongPassword123!',
    workspaceName: 'Stage2 Ops',
  });
  provisionSandboxWorkspaceData(boot.workspace.id, boot.user.id);

  const db = getDb();
  const pages = db.prepare('SELECT * FROM facebook_pages WHERE workspace_id = ?').all(boot.workspace.id) as Array<any>;
  const pageA = pages[0];
  const pageB = pages[1];

  const kb1 = createPageKnowledgeItem({
    workspaceId: boot.workspace.id,
    pageId: pageA.id,
    userId: boot.user.id,
    category: 'pricing',
    title: 'Team Seat Pricing',
    content: 'Standard Team plan is $99/month for up to 10 seats.',
    expiresAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
  });
  assert.equal(kb1.version, 1);

  const upd = updatePageKnowledgeItem({
    workspaceId: boot.workspace.id,
    itemId: kb1.id,
    content: 'Standard Team plan is $109/month for up to 12 seats.',
  });
  assert.equal(upd.version, 2);

  const ingested = ingestKnowledgeDocumentText({
    workspaceId: boot.workspace.id,
    pageId: pageA.id,
    documentTitle: 'Ops Handbook',
    rawText: 'Support Hours\nOpen Monday through Friday 8am-6pm PST.\n\nDelivery Policy\nSame-day digital provisioning upon invoice approval.',
  });
  assert.equal(ingested.chunksCreated >= 2, true);

  // Strict Page isolation check: Page B must NOT inherit Page A's knowledge
  const pageAKnowledge = listPageKnowledge(boot.workspace.id, pageA.id);
  const pageBKnowledge = listPageKnowledge(boot.workspace.id, pageB.id);
  assert.ok(pageAKnowledge.length >= 3);
  assert.equal(pageBKnowledge.length, 0);

  // Community agent must escalate when verified fact is missing
  const convId = 'cnv_kb_esc';
  db.prepare('INSERT INTO conversations (id, workspace_id, page_id, meta_thread_id, participant_name) VALUES (?, ?, ?, ?, ?)').run(
    convId,
    boot.workspace.id,
    pageA.id,
    'th_kb_1',
    'Taylor'
  );
  db.prepare('INSERT INTO comments (id, workspace_id, page_id, conversation_id, meta_comment_id, author_name, message) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'cmt_kb_missing',
    boot.workspace.id,
    pageA.id,
    convId,
    'mc_kb_1',
    'Taylor',
    'What is your Saturday warranty inspection fee?'
  );
  const esc = await runCommunityManagementAgent({
    workspaceId: boot.workspace.id,
    pageId: pageA.id,
    commentId: 'cmt_kb_missing',
  });
  assert.equal(esc.status, 'ESCALATED');
});

test('Stage 2.3: Content Freshness Similarity Index, 8-Format Repurposing & Strategic Calendar', async () => {
  const db = getDb();
  const ws = db.prepare('SELECT id FROM workspaces LIMIT 1').get() as { id: string };
  const page = db.prepare('SELECT id FROM facebook_pages WHERE workspace_id = ? LIMIT 1').get(ws.id) as { id: string };

  const body = 'Edge routing dramatically slashes p99 API latency across global clusters while keeping state safe and resilient for enterprise engineering teams.';
  db.prepare(
    `INSERT INTO generated_content (id, workspace_id, page_id, headline, body_text, word_count, idempotency_key)
     VALUES ('cnt_orig', ?, ?, 'Edge Routing Latency Guide', ?, 22, 'idem_orig')`
  ).run(ws.id, page.id, body);
  db.prepare(
    `INSERT INTO generated_content (id, workspace_id, page_id, headline, body_text, word_count, idempotency_key)
     VALUES ('cnt_dupe', ?, ?, 'Edge Routing Latency Guide', ?, 22, 'idem_dupe')`
  ).run(ws.id, page.id, body);

  const freshness = checkAndIndexContentFreshness({
    workspaceId: ws.id,
    pageId: page.id,
    contentId: 'cnt_dupe',
    headline: 'Edge Routing Latency Guide',
    bodyText: body,
  });
  assert.equal(freshness.isDuplicateRisk, true);
  assert.ok(freshness.maxSimilarityScore >= 55);

  const repurposed = await repurposeContentItem({
    workspaceId: ws.id,
    contentId: 'cnt_orig',
    format: 'question',
  });
  assert.equal(repurposed.format, 'question');
  assert.ok(repurposed.id);

  const calendar = await generateStrategicContentCalendar({
    workspaceId: ws.id,
    pageId: page.id,
    days: 3,
    createDraftSlots: true,
  });
  assert.equal(calendar.createdSlots.length, 3);
});

test('Stage 2.4: Proactive Alerts, Audience Questions, Opportunities, Lead Attribution & Experiment Overlap Guard', async () => {
  const db = getDb();
  const ws = db.prepare('SELECT id FROM workspaces LIMIT 1').get() as { id: string };
  const page = db.prepare('SELECT id FROM facebook_pages WHERE workspace_id = ? LIMIT 1').get(ws.id) as { id: string };

  // Seed published post + linked comment for direct lead attribution test
  db.prepare("UPDATE generated_content SET lifecycle_status = 'PUBLISHED' WHERE id = 'cnt_orig'").run();
  db.prepare(
    `INSERT INTO published_posts (id, workspace_id, page_id, content_id, publish_mode, idempotency_key, status, published_at)
     VALUES ('pub_attr_1', ?, ?, 'cnt_orig', 'SANDBOX', 'idem_pub_attr_1', 'PUBLISHED', datetime('now'))`
  ).run(ws.id, page.id);
  db.prepare(
    `INSERT INTO conversations (id, workspace_id, page_id, meta_thread_id, participant_name)
     VALUES ('cnv_attr_1', ?, ?, 'th_attr_1', 'Marcus Vance')`
  ).run(ws.id, page.id);
  db.prepare(
    `INSERT INTO comments (id, workspace_id, page_id, conversation_id, published_post_id, meta_comment_id, author_name, message)
     VALUES ('cmt_attr_1', ?, ?, 'cnv_attr_1', 'pub_attr_1', 'mc_attr_1', 'Marcus Vance', 'Need pricing for 12 seats today!')`
  ).run(ws.id, page.id);

  const leadRes = await runLeadIntelligenceAgent({
    workspaceId: ws.id,
    pageId: page.id,
    conversationId: 'cnv_attr_1',
    commentId: 'cmt_attr_1',
    authorName: 'Marcus Vance',
    sourceChannel: 'COMMENT',
    message: 'Need pricing for 12 seats today!',
  });
  assert.ok(leadRes);
  assert.equal(leadRes.updated, false);
  assert.equal(leadRes.leadScore, 88);

  const savedLead = db.prepare('SELECT attribution_type, attributed_content_id FROM leads WHERE id = ?').get(leadRes.id) as any;
  assert.equal(savedLead.attribution_type, 'DIRECT');
  assert.equal(savedLead.attributed_content_id, 'cnt_orig');

  const scan1 = scanProactiveAlerts(ws.id);
  assert.ok(scan1.createdCount >= 1);
  // Deduplication check: scanning again immediately should update/dedupe without duplicating
  const scan2 = scanProactiveAlerts(ws.id);
  assert.equal(scan2.createdCount, 0);

  const qRes = await extractAudienceQuestionsForPage(ws.id, page.id);
  assert.equal(qRes.extracted, 1);

  const opps = await detectBusinessOpportunities(ws.id, page.id);
  assert.equal(opps.length, 1);

  // Campaign planner
  const cmp = await createAICampaignPlan({ workspaceId: ws.id, pageId: page.id, goal: 'Q1 Growth' });
  assert.equal(cmp.status, 'DRAFT');

  // Experiment overlap guard: only one RUNNING experiment allowed per Page
  const exp1 = createContentExperiment({
    workspaceId: ws.id,
    pageId: page.id,
    title: 'Hook Test 1',
    hypothesis: 'Questions drive more comments',
    variableTested: 'Hook',
    targetMetric: 'Comment Rate',
    variantA: { label: 'Stat Hook' },
    variantB: { label: 'Question Hook' },
    startImmediately: true,
  });
  assert.equal(exp1.status, 'RUNNING');

  assert.throws(() =>
    createContentExperiment({
      workspaceId: ws.id,
      pageId: page.id,
      title: 'Conflicting Test 2',
      hypothesis: 'Short vs Long',
      variableTested: 'Length',
      targetMetric: 'Reach',
      variantA: { label: 'Short' },
      variantB: { label: 'Long' },
      startImmediately: true,
    })
  );

  // Sample-size honesty check when completing with low observations
  const completed = transitionExperimentStatus({
    workspaceId: ws.id,
    experimentId: exp1.id,
    nextStatus: 'COMPLETED',
    sampleA: 40,
    sampleB: 45,
    metricRateA: 4.1,
    metricRateB: 5.2,
  });
  assert.equal(completed.winner, null);
  assert.ok(completed.confidenceNote?.includes('Insufficient sample size'));
});

test('Stage 2.5: AI Director 2.0 RBAC, Learning Provenance, Root Cause Analytics, Workflow Loop Guard, AI Budget & Webhook Replay', async () => {
  const db = getDb();
  const ws = db.prepare('SELECT id FROM workspaces LIMIT 1').get() as { id: string };
  const owner = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string };
  const page = db.prepare('SELECT id FROM facebook_pages WHERE workspace_id = ? LIMIT 1').get(ws.id) as { id: string };

  const ask = await askMarketingDirector({
    workspaceId: ws.id,
    userId: owner.id,
    scopePageId: page.id,
    userMessage: 'Analyze my Page performance and recommend next actions.',
  });
  assert.ok(ask.threadId);
  assert.ok(ask.assistantMessage.evidence.length >= 1);

  // Viewer cannot execute Director actions
  await assert.rejects(() =>
    executeDirectorAction({
      workspaceId: ws.id,
      userId: owner.id,
      userRole: 'viewer',
      messageId: ask.assistantMessage.id,
      actionType: 'SCAN_ALERTS',
    })
  );

  // Editor executes successfully
  const execRes = await executeDirectorAction({
    workspaceId: ws.id,
    userId: owner.id,
    userRole: 'editor',
    messageId: ask.assistantMessage.id,
    actionType: 'SCAN_ALERTS',
  });
  assert.equal(execRes.executed, true);

  // Learning feedback provenance
  recordLearningFeedback({
    workspaceId: ws.id,
    pageId: page.id,
    feedbackType: 'POST_EDIT',
    actorUserId: owner.id,
    extractedPreference: 'Prefer concise metric-first opening paragraphs.',
  });
  const profile = getPageLearningProfile(ws.id, page.id);
  assert.ok(profile.learnedPatterns.some((p) => p.includes('metric-first')));

  // Root cause diagnostics persists tracked recommendations
  const rca = await analyzeAnalyticsRootCause(ws.id, page.id);
  assert.equal(rca.trackedRecommendationIds.length, 1);

  // Workflow dry-run & loop-prevention guard
  db.prepare(
    `INSERT INTO automation_workflows (id, workspace_id, page_id, name, trigger_type, conditions_json, requires_approval, action_type)
     VALUES ('wf_test_1', ?, ?, 'Alert Guard', 'SCHEDULED_TICK', '[]', 0, 'SCAN_ALERTS')`
  ).run(ws.id, page.id);

  const dry = await runAutomationWorkflow({ workspaceId: ws.id, workflowId: 'wf_test_1', dryRun: true });
  assert.equal(dry.status, 'DRY_RUN_MATCHED');

  const blocked = await runAutomationWorkflow({ workspaceId: ws.id, workflowId: 'wf_test_1', chainDepth: 3 });
  assert.equal(blocked.status, 'BLOCKED_LOOP_GUARD');

  // AI Token Budget hard cap enforcement on GeminiAIProvider
  db.prepare(
    `INSERT INTO ai_budgets (workspace_id, daily_token_limit, monthly_token_limit, per_page_daily_token_limit, enforce_hard_cap)
     VALUES (?, 500, 5000, 500, 1)
     ON CONFLICT(workspace_id) DO UPDATE SET daily_token_limit = 500, enforce_hard_cap = 1`
  ).run(ws.id);
  db.prepare(
    `INSERT INTO ai_usage_records (id, workspace_id, page_id, agent_name, model_name, total_tokens, status)
     VALUES ('aiu_cap_hit', ?, ?, 'research_intelligence', 'gemini-4-hydrogen', 600, 'SUCCESS')`
  ).run(ws.id, page.id);

  const realProvider = new GeminiAIProvider();
  await assert.rejects(
    () =>
      realProvider.generateStructured({
        workspaceId: ws.id,
        pageId: page.id,
        agentName: 'research_intelligence',
        systemInstruction: 'sys',
        prompt: 'test',
      }),
    /daily AI token budget reached/i
  );

  // Webhook Replay Protection via HTTP endpoint
  const app = express();
  app.use(
    express.json({
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.post('/api/webhooks/meta', handleMetaWebhookEvent);
  app.use('/api', createApiRouter());

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const payloadStr = JSON.stringify({ object: 'page', entry: [{ id: 'unknown_page_replay_test', time: 1733500000 }] });
    const sig = 'sha256=' + crypto.createHmac('sha256', 'stage2_meta_secret_123').update(payloadStr).digest('hex');

    const wh1 = await fetch(`${baseUrl}/api/webhooks/meta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig },
      body: payloadStr,
    });
    const d1 = (await wh1.json()) as any;
    assert.equal(wh1.status, 200);
    assert.equal(Boolean(d1.deduplicatedReplay), false);

    const wh2 = await fetch(`${baseUrl}/api/webhooks/meta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig },
      body: payloadStr,
    });
    const d2 = (await wh2.json()) as any;
    assert.equal(wh2.status, 200);
    assert.equal(d2.deduplicatedReplay, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDatabase();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
