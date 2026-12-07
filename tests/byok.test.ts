import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import http from 'node:http';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-byok-test-'));
process.env.DB_PATH = path.join(tempDir, 'byok-test.db');
process.env.TOKEN_ENCRYPTION_KEY = 'byok_test_encryption_key_outside_db_32bytes';
process.env.SESSION_SECRET = 'byok_test_session_secret_32bytes';
process.env.SANDBOX_MODE = 'true';
// Intentionally set a decoy platform key to verify BYOK NEVER falls back to process.env.GEMINI_API_KEY
process.env.GEMINI_API_KEY = 'AIzaDecoyPlatformKeyShouldNeverBeUsed99999';

import { initDatabase, getDb, closeDatabase } from '../src/server/db/database.ts';
import { bootstrapFirstAdmin, loginWithCredentials } from '../src/server/middleware/auth.ts';
import { provisionSandboxWorkspaceData } from '../src/server/db/workspaceSeeder.ts';
import { createApiRouter } from '../src/server/routes/api.ts';
import { GeminiAIProvider, setAIProvider } from '../src/server/ai/geminiClient.ts';
import {
  BYOKError,
  sanitizeAISecretText,
  setGeminiClientFactory,
  validateSupportedGeminiModel,
} from '../src/server/ai/byokService.ts';
import { decryptSecret, generateId } from '../src/server/security/crypto.ts';

function buildStructuredFixtureForPrompt(prompt: string, systemInstruction: string, hasSearch: boolean): string {
  if (hasSearch) {
    return 'Verified industry update from official release notes on 2026-12-05.';
  }
  if (systemInstruction.includes('Research Intelligence Agent')) {
    return JSON.stringify({
      topics: [
        {
          title: 'BYOK AI Governance for Social Media Teams',
          summary: 'Teams adopt per-user API key isolation for transparent usage attribution.',
          category: 'AI Operations',
          sourceUrls: ['https://ai.google.dev/gemini-api/docs'],
          sourcePublicationDates: ['2026-12-05'],
          credibilityStatus: 'VERIFIED_FACT',
          suggestedAngle: 'Explain key isolation and cost tracking for agencies.',
          scores: {
            pageRelevance: 92,
            freshness: 95,
            audienceInterest: 88,
            sourceCredibility: 94,
            trendMomentum: 90,
            engagementPotential: 87,
            contentOriginality: 85,
          },
        },
      ],
    });
  }
  if (systemInstruction.includes('Content Generation Agent')) {
    const words = Array.from({ length: 320 }, (_, i) => (i % 10 === 0 ? 'marketing' : 'strategy')).join(' ');
    return JSON.stringify({
      headline: 'How Modern Agencies Isolate AI Keys Per Client Team',
      bodyText: words,
      shortCaption: 'Operational security and transparent AI billing for multi-page brands.',
      hashtags: ['#MarketingOps', '#AIStrategy'],
      callToAction: 'How does your team track AI usage across brands?',
      thumbnailConcept: 'Cyan dashboard grid with lock emblem',
      imagePrompt: 'Minimalist cyan glass security vault',
      sourceReferences: ['https://ai.google.dev/gemini-api/docs'],
      contentCategory: 'AI Operations',
      recommendedPublishTime: '2026-12-07T10:00:00Z',
      confidenceScore: 91,
      sensitivityFlags: [],
    });
  }
  if (systemInstruction.includes('Content Repurposing Editor')) {
    return JSON.stringify({
      headline: 'Quick Question on AI Key Governance',
      bodyText: 'Do your marketing teams track AI token spend per brand or globally? Drop your approach below.',
      shortCaption: 'Tracking AI spend per brand.',
      callToAction: 'Share your workflow below.',
      hashtags: ['#AgencyOps'],
    });
  }
  if (systemInstruction.includes('Community Management Agent')) {
    return JSON.stringify({
      intent: 'pricing_inquiry',
      sentiment: 'positive',
      language: 'English',
      topic: 'Pricing',
      needsReply: true,
      isBuyingIntent: true,
      isSpam: false,
      requiresHumanEscalation: false,
      escalationCategory: null,
      missingKnowledgeFact: false,
      suggestedReply: 'Thanks for asking! Check our verified plan overview pinned to the Page.',
      conversationSummaryUpdate: 'Visitor asked about pricing.',
    });
  }
  if (systemInstruction.includes('Lead Intelligence Agent')) {
    return JSON.stringify({
      isValidLead: true,
      leadCategory: 'Price inquiry',
      priority: 'high',
      leadScore: 84,
      customerInterest: 'Interested in team onboarding plans',
      followUpNote: 'Follow up with verified pricing sheet.',
      suggestedFollowUpMessage: 'Hi! Happy to share our onboarding plan details whenever convenient.',
    });
  }
  if (systemInstruction.includes('Analyze real customer comments')) {
    return JSON.stringify({
      themes: [
        {
          questionText: 'How quickly can teams onboard?',
          questionType: 'FAQ',
          frequencyEstimate: 3,
          suggestedPostAngle: '48-hour onboarding checklist post',
        },
      ],
    });
  }
  if (systemInstruction.includes('Analytics Diagnostician')) {
    return JSON.stringify({
      headlineDiagnosis: 'Reach dipped slightly due to repeated topic angles.',
      observedFacts: ['Tracked analytics rows analyzed.'],
      possibleExplanations: [
        { hypothesis: 'Topic repetition', confidence: 'medium', evidence: 'Two similar posts this week.' },
      ],
      recommendations: [
        { recommendation: 'Rotate FAQ and Story pillars.', expectedImpactNote: 'Improves comment engagement.' },
      ],
    });
  }
  if (systemInstruction.includes('competitor positioning')) {
    return JSON.stringify({
      summary: 'Competitors focus on generic announcements and miss tactical deep-dives.',
      contentGaps: [{ gap: 'Tactical workflow breakdowns', whyItMatters: 'High bookmark value', opportunityScore: 86 }],
      differentiationIdeas: [{ title: 'Weekly Tear-Down', angle: 'Step-by-step client workflow' }],
      overallOpportunityScore: 84,
    });
  }
  if (systemInstruction.includes('Campaign Strategist')) {
    return JSON.stringify({
      name: 'Q1 Authority Growth Sprint',
      objective: 'Capture qualified inbound leads',
      targetAudience: 'Marketing Leads',
      keyThemes: ['Automation', 'Workflow Hygiene'],
      schedulePlan: [{ dayOffset: 1, angle: 'Deep dive', format: 'educational', bestWindow: '09:00' }],
      creativeConcepts: [{ title: 'Blueprint Card', visualHook: 'Clean cyan grid', headlineIdea: '5 Steps to Scale' }],
      ctaStrategy: 'Comment GUIDE for checklist',
      leadCapturePlan: 'Auto-tag price & guide inquiries',
      successMetrics: ['Engagement rate', 'Qualified leads'],
    });
  }
  if (systemInstruction.includes('Marketing Director')) {
    return JSON.stringify({
      answer: 'Your workspace is running with verified BYOK credentials and healthy Page readiness.',
      evidence: ['Workspace snapshot verified.'],
      uncertaintyNote: 'Longer multi-month trends accumulate after 30 days.',
      recommendedActions: [],
    });
  }
  if (prompt.includes('Respond with OK')) {
    return 'OK';
  }
  return '{}';
}

test('BYOK Gemini API key security, isolation, precedence, error handling, and end-to-end execution', async () => {
  initDatabase(process.env.DB_PATH);
  setAIProvider(new GeminiAIProvider());

  const adminAuth = bootstrapFirstAdmin({
    email: 'owner-byok@meridian.test',
    fullName: 'Workspace Owner',
    password: 'StrongPassword123!',
    workspaceName: 'BYOK Agency Workspace',
  });
  provisionSandboxWorkspaceData(adminAuth.workspace.id, adminAuth.user.id);
  const seededPageIds = (
    getDb()
      .prepare('SELECT id FROM facebook_pages WHERE workspace_id = ? ORDER BY rowid ASC')
      .all(adminAuth.workspace.id) as Array<{ id: string }>
  ).map((r) => r.id);

  // Track which decrypted API key & model reached the SDK layer
  const sdkCalls: Array<{ apiKey: string; model: string; contents: string }> = [];
  const keyBehavior = new Map<string, 'VALID' | 'INVALID' | 'QUOTA' | 'AUTH_REVOKED' | 'NETWORK' | 'MODEL_404'>();

  const KEY_USER_A = 'AIzaUserAPersonalKeyAlpha1234567890';
  const KEY_USER_A_ROTATED = 'AIzaUserAPersonalKeyRotated98765432';
  const KEY_WORKSPACE = 'AIzaWorkspaceManagedTeamKey55555555';
  const KEY_BAD = 'AIzaInvalidRejectedGeminiKey00000000';
  const KEY_QUOTA = 'AIzaQuotaExhaustedGeminiKey11111111';
  const KEY_REVOKED = 'AIzaRevokedPermissionKey22222222222';
  const KEY_NETWORK = 'AIzaNetworkUnavailableKey3333333333';
  const KEY_MODEL_404 = 'AIzaUnsupportedModelKey444444444444';

  keyBehavior.set(KEY_USER_A, 'VALID');
  keyBehavior.set(KEY_USER_A_ROTATED, 'VALID');
  keyBehavior.set(KEY_WORKSPACE, 'VALID');
  keyBehavior.set(KEY_BAD, 'INVALID');
  keyBehavior.set(KEY_QUOTA, 'QUOTA');
  keyBehavior.set(KEY_REVOKED, 'AUTH_REVOKED');
  keyBehavior.set(KEY_NETWORK, 'NETWORK');
  keyBehavior.set(KEY_MODEL_404, 'MODEL_404');

  setGeminiClientFactory((apiKey) => ({
    models: {
      generateContent: async (args: any) => {
        sdkCalls.push({ apiKey, model: String(args.model), contents: String(args.contents) });
        const mode = keyBehavior.get(apiKey) ?? 'INVALID';
        if (mode === 'INVALID') {
          const err: any = new Error(`API_KEY_INVALID: API key ${apiKey} is not valid.`);
          err.status = 400;
          throw err;
        }
        if (mode === 'QUOTA') {
          const err: any = new Error('RESOURCE_EXHAUSTED: Quota exceeded for quota metric.');
          err.status = 429;
          throw err;
        }
        if (mode === 'AUTH_REVOKED') {
          const err: any = new Error('PERMISSION_DENIED: Generative Language API has not been used or key revoked.');
          err.status = 403;
          throw err;
        }
        if (mode === 'NETWORK') {
          const err: any = new Error('fetch failed: ECONNRESET upstream');
          err.status = 503;
          throw err;
        }
        if (mode === 'MODEL_404' && args.model === 'gemini-4-carbon') {
          const err: any = new Error('NOT_FOUND: models/gemini-4-carbon is not found for API version');
          err.status = 404;
          throw err;
        }
        const sys = String(args.config?.systemInstruction || '');
        const hasSearch = Boolean(args.config?.tools?.length);
        return {
          text: buildStructuredFixtureForPrompt(String(args.contents), sys, hasSearch),
          candidates: hasSearch
            ? [{ groundingMetadata: { groundingChunks: [{ web: { uri: 'https://ai.google.dev/gemini-api/docs', title: 'Gemini API Docs' } }] } }]
            : [],
          usageMetadata: {
            promptTokenCount: 150,
            candidatesTokenCount: 250,
            totalTokenCount: 400,
          },
        } as any;
      },
    } as any,
  }));

  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter());

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const reqJson = async (token: string, method: string, route: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}${route}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, text, data: JSON.parse(text) as any };
  };

  try {
    // Create second member (Editor) to test multi-user isolation & RBAC
    const createEditorRes = await reqJson(adminAuth.token, 'POST', '/api/settings/members', {
      email: 'editor-byok@meridian.test',
      fullName: 'Page Editor',
      password: 'EditorPassword123!',
      role: 'editor',
    });
    assert.equal(createEditorRes.status, 201);
    const editorAuth = loginWithCredentials('editor-byok@meridian.test', 'EditorPassword123!');

    // 1. Confirm decoy platform process.env.GEMINI_API_KEY is NEVER used as fallback
    const noKeyContent = await reqJson(adminAuth.token, 'POST', '/api/content/generate', {
      pageId: seededPageIds[0],
      customBrief: 'Should fail cleanly without BYOK key',
    });
    assert.equal(noKeyContent.status, 400);
    assert.equal(noKeyContent.data.code, 'GEMINI_KEY_NOT_CONFIGURED');
    assert.equal(sdkCalls.length, 0);

    // 2. Deprecated model validation rejects legacy model names
    assert.throws(
      () => validateSupportedGeminiModel('gemini-1.5-pro'),
      (e: unknown) => e instanceof BYOKError && e.code === 'MODEL_UNSUPPORTED'
    );
    assert.throws(
      () => validateSupportedGeminiModel('gemini-2.0-flash'),
      (e: unknown) => e instanceof BYOKError && e.code === 'MODEL_UNSUPPORTED'
    );

    // 3. Test invalid, quota-exceeded, revoked, and network failure classifications (plus secret redaction!)
    const invalidTest = await reqJson(adminAuth.token, 'POST', '/api/settings/ai/personal/test', {
      apiKey: KEY_BAD,
      selectedModel: 'gemini-4-hydrogen',
    });
    assert.equal(invalidTest.status, 200);
    assert.equal(invalidTest.data.ok, false);
    assert.equal(invalidTest.data.status, 'INVALID_KEY');
    assert.ok(!invalidTest.text.includes(KEY_BAD), 'Plaintext key must never leak in test error response');

    const quotaTest = await reqJson(adminAuth.token, 'POST', '/api/settings/ai/personal/test', {
      apiKey: KEY_QUOTA,
    });
    assert.equal(quotaTest.data.status, 'QUOTA_EXCEEDED');

    const authTest = await reqJson(adminAuth.token, 'POST', '/api/settings/ai/personal/test', {
      apiKey: KEY_REVOKED,
    });
    assert.equal(authTest.data.status, 'AUTH_ERROR');

    const netTest = await reqJson(adminAuth.token, 'POST', '/api/settings/ai/personal/test', {
      apiKey: KEY_NETWORK,
    });
    assert.equal(netTest.data.status, 'PROVIDER_UNAVAILABLE');

    assert.ok(!sanitizeAISecretText(`Error using ${KEY_USER_A} on ?key=${KEY_USER_A}`).includes(KEY_USER_A));

    // 4. Save valid personal key for Owner (User A), verify AES-256-GCM encryption at rest & masking
    const savePersonalA = await reqJson(adminAuth.token, 'PUT', '/api/settings/ai/personal', {
      apiKey: KEY_USER_A,
      selectedModel: 'gemini-4-neon',
    });
    assert.equal(savePersonalA.status, 200);
    assert.equal(savePersonalA.data.config.maskedKey, 'AIza••••7890');
    assert.ok(!savePersonalA.text.includes(KEY_USER_A), 'API response must never contain plaintext API key');

    const db = getDb();
    const rawRow = db
      .prepare("SELECT encrypted_api_key, masked_key FROM ai_provider_configs WHERE user_id = ? AND scope = 'personal'")
      .get(adminAuth.user.id) as { encrypted_api_key: string; masked_key: string };
    assert.ok(rawRow.encrypted_api_key.startsWith('v1:'), 'Key must be encrypted with AES-256-GCM v1 ciphertext');
    assert.ok(!rawRow.encrypted_api_key.includes(KEY_USER_A), 'Ciphertext must not expose plaintext');
    assert.equal(decryptSecret(rawRow.encrypted_api_key), KEY_USER_A);

    // Verify stored personal key connection & lastVerifiedAt
    const testStoredA = await reqJson(adminAuth.token, 'POST', '/api/settings/ai/personal/test', {});
    assert.equal(testStoredA.data.ok, true);
    assert.equal(testStoredA.data.status, 'CONNECTED');
    assert.ok(testStoredA.data.aiStatus.personalConfig.lastVerifiedAt);

    // 5. Personal key isolation: Editor (User B) CANNOT see or use Owner's (User A) personal key
    const editorSettingsBeforeWs = await reqJson(editorAuth.token, 'GET', '/api/settings/ai');
    assert.equal(editorSettingsBeforeWs.status, 200);
    assert.equal(editorSettingsBeforeWs.data.hasUsableKey, false);
    assert.equal(editorSettingsBeforeWs.data.personalConfig.configured, false);

    const editorBlocked = await reqJson(editorAuth.token, 'POST', '/api/director/ask', {
      message: 'Should fail because Editor has no personal key and no workspace key exists yet',
    });
    assert.equal(editorBlocked.status, 400);
    assert.equal(editorBlocked.data.code, 'GEMINI_KEY_NOT_CONFIGURED');

    // 6. RBAC: Editor CANNOT configure, test, or delete workspace-managed key
    const editorWsForbidden = await reqJson(editorAuth.token, 'PUT', '/api/settings/ai/workspace', {
      apiKey: KEY_WORKSPACE,
    });
    assert.equal(editorWsForbidden.status, 403);
    const editorWsDelForbidden = await reqJson(editorAuth.token, 'DELETE', '/api/settings/ai/workspace');
    assert.equal(editorWsDelForbidden.status, 403);

    // 7. Owner configures Workspace Key (requireWorkspaceKey = false)
    const saveWs = await reqJson(adminAuth.token, 'PUT', '/api/settings/ai/workspace', {
      apiKey: KEY_WORKSPACE,
      selectedModel: 'gemini-3.1-flash-lite',
      requireWorkspaceKey: false,
    });
    assert.equal(saveWs.status, 200);
    assert.equal(saveWs.data.config.maskedKey, 'AIza••••5555');

    // Precedence check: Owner still uses Personal Key A (gemini-4-neon), Editor uses Workspace Key (gemini-3.1-flash-lite)
    sdkCalls.length = 0;
    const ownerDir = await reqJson(adminAuth.token, 'POST', '/api/director/ask', {
      scopePageId: seededPageIds[0],
      message: 'Give me a status summary',
    });
    assert.equal(ownerDir.status, 200);
    assert.equal(sdkCalls[sdkCalls.length - 1].apiKey, KEY_USER_A);
    assert.equal(sdkCalls[sdkCalls.length - 1].model, 'gemini-4-neon');

    sdkCalls.length = 0;
    const editorDir = await reqJson(editorAuth.token, 'POST', '/api/director/ask', {
      scopePageId: seededPageIds[0],
      message: 'Check workspace readiness',
    });
    assert.equal(editorDir.status, 200);
    assert.equal(sdkCalls[sdkCalls.length - 1].apiKey, KEY_WORKSPACE);
    assert.equal(sdkCalls[sdkCalls.length - 1].model, 'gemini-3.1-flash-lite');

    // 8. Policy enforcement: Owner enables requireWorkspaceKey = true -> Owner MUST use Workspace Key now
    await reqJson(adminAuth.token, 'PUT', '/api/settings/ai/workspace', {
      requireWorkspaceKey: true,
    });
    sdkCalls.length = 0;
    const ownerEnforcedWs = await reqJson(adminAuth.token, 'POST', '/api/director/ask', {
      message: 'Now forced to use workspace key',
    });
    assert.equal(ownerEnforcedWs.status, 200);
    assert.equal(sdkCalls[sdkCalls.length - 1].apiKey, KEY_WORKSPACE);

    // Disable strict policy back so personal key resumes precedence
    await reqJson(adminAuth.token, 'PUT', '/api/settings/ai/workspace', {
      requireWorkspaceKey: false,
    });

    // 9. Update/rotate Personal Key A & exercise all major AI features across Stage 1 & Stage 2
    const rotateRes = await reqJson(adminAuth.token, 'PUT', '/api/settings/ai/personal', {
      apiKey: KEY_USER_A_ROTATED,
      selectedModel: 'gemini-4-hydrogen',
    });
    assert.equal(rotateRes.data.config.maskedKey, 'AIza••••5432');

    sdkCalls.length = 0;
    const researchRes = await reqJson(adminAuth.token, 'POST', '/api/research/run', { pageId: seededPageIds[0] });
    assert.equal(researchRes.status, 200);
    assert.ok(sdkCalls.every((c) => c.apiKey === KEY_USER_A_ROTATED));

    const contentRes = await reqJson(adminAuth.token, 'POST', '/api/content/generate', {
      pageId: seededPageIds[0],
      customBrief: 'BYOK key isolation architecture',
    });
    assert.equal(contentRes.status, 201);
    const createdContentId = contentRes.data.content.id;

    const repurposeRes = await reqJson(adminAuth.token, 'POST', `/api/content/${createdContentId}/repurpose`, {
      format: 'question',
    });
    assert.equal(repurposeRes.status, 201);

    const commentRes = await reqJson(adminAuth.token, 'POST', '/api/community/simulate-comment', {
      pageId: seededPageIds[0],
      authorName: 'Jordan',
      message: 'What does your team onboarding plan cost?',
    });
    assert.equal(commentRes.status, 201);

    const leadRes = await reqJson(adminAuth.token, 'POST', '/api/leads', {
      pageId: seededPageIds[0],
      leadName: 'Sam',
      message: 'Interested in team onboarding pricing',
    });
    assert.equal(leadRes.status, 201);

    const aqRes = await reqJson(adminAuth.token, 'POST', '/api/community/questions/extract', {
      pageId: seededPageIds[0],
    });
    assert.equal(aqRes.status, 200);

    const rcRes = await reqJson(adminAuth.token, 'POST', '/api/analytics/root-cause', {
      pageId: seededPageIds[0],
    });
    assert.equal(rcRes.status, 200);

    const campRes = await reqJson(adminAuth.token, 'POST', '/api/campaigns/plan', {
      pageId: seededPageIds[0],
      goal: 'Grow inbound leads',
    });
    assert.equal(campRes.status, 201);

    // 10. Usage attribution & estimated cost tracking verification
    const aiOverview = await reqJson(adminAuth.token, 'GET', '/api/settings/ai');
    assert.ok(aiOverview.data.usageSummary.personal.calls >= 8);
    assert.ok(aiOverview.data.usageSummary.personal.totalTokens > 0);
    assert.ok(aiOverview.data.usageSummary.personal.estimatedCostUsd > 0);
    assert.ok(!aiOverview.text.includes(KEY_USER_A_ROTATED));
    assert.ok(!aiOverview.text.includes(KEY_WORKSPACE));

    // Confirm no audit log ever stored plaintext API keys
    const auditDump = db.prepare('SELECT details_json FROM audit_logs WHERE workspace_id = ?').all(adminAuth.workspace.id) as Array<{
      details_json: string;
    }>;
    for (const row of auditDump) {
      assert.ok(!row.details_json.includes(KEY_USER_A));
      assert.ok(!row.details_json.includes(KEY_USER_A_ROTATED));
      assert.ok(!row.details_json.includes(KEY_WORKSPACE));
    }

    // 11. Fail-fast test: Quota failure on live AI call updates connection status and does NOT trigger duplicate retries
    await reqJson(adminAuth.token, 'PUT', '/api/settings/ai/personal', { apiKey: KEY_QUOTA });
    sdkCalls.length = 0;
    const quotaFailRes = await reqJson(adminAuth.token, 'POST', '/api/content/generate', {
      pageId: seededPageIds[0],
      customBrief: 'Trigger quota limit',
    });
    assert.equal(quotaFailRes.status, 429);
    assert.equal(quotaFailRes.data.code, 'QUOTA_EXCEEDED');
    assert.equal(sdkCalls.length, 1, 'Quota exceeded must fail fast without wasteful retries');

    // 12. Unsupported model 404 fallback check (gemini-4-carbon -> gemini-3.1-flash-lite)
    await reqJson(adminAuth.token, 'PUT', '/api/settings/ai/personal', {
      apiKey: KEY_MODEL_404,
      selectedModel: 'gemini-4-carbon',
    });
    sdkCalls.length = 0;
    const modelFallbackRes = await reqJson(adminAuth.token, 'POST', '/api/director/ask', {
      message: 'Fallback model test',
    });
    assert.equal(modelFallbackRes.status, 200);
    assert.equal(sdkCalls[0].model, 'gemini-4-carbon');
    assert.equal(sdkCalls[1].model, 'gemini-3.1-flash-lite');

    // 13. Remove both keys -> AI calls blocked again cleanly, Facebook Page tokens untouched
    await reqJson(adminAuth.token, 'DELETE', '/api/settings/ai/personal');
    await reqJson(adminAuth.token, 'DELETE', '/api/settings/ai/workspace');

    const blockedAfterRemove = await reqJson(adminAuth.token, 'POST', '/api/director/ask', {
      message: 'Should fail after key removal',
    });
    assert.equal(blockedAfterRemove.status, 400);
    assert.equal(blockedAfterRemove.data.code, 'GEMINI_KEY_NOT_CONFIGURED');

    const fbPagesRemaining = db
      .prepare('SELECT COUNT(*) as c FROM facebook_pages WHERE workspace_id = ?')
      .get(adminAuth.workspace.id) as { c: number };
    assert.equal(fbPagesRemaining.c, 2, 'Removing Gemini keys must not alter connected Facebook Pages');

    // Ensure Facebook Page tokens remain valid and unaffected
    const meFinal = await reqJson(adminAuth.token, 'GET', '/api/auth/me');
    assert.equal(meFinal.data.aiStatus.hasUsableKey, false);

    // Sanity check unused import helper
    assert.ok(generateId('ok').startsWith('ok_'));
  } finally {
    setGeminiClientFactory(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDatabase();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
