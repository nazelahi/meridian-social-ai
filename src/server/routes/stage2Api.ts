import express from 'express';
import { getDb } from '../db/database.ts';
import { assertPageInWorkspace, AuthedRequest, requireRole } from '../middleware/auth.ts';
import { logAuditEvent, parseJsonSafe } from '../middleware/security.ts';
import { generateId, validateExternalUrl } from '../security/crypto.ts';
import {
  askMarketingDirector,
  createDirectorThread,
  DirectorActionType,
  executeDirectorAction,
  getDirectorThreadMessages,
  listDirectorThreads,
} from '../ai/stage2/marketingDirector.ts';
import {
  detectBusinessOpportunities,
  extractAudienceQuestionsForPage,
  scanProactiveAlerts,
} from '../ai/stage2/proactiveAndOpportunities.ts';
import {
  checkAndIndexContentFreshness,
  createPageKnowledgeItem,
  deletePageKnowledgeItem,
  ingestKnowledgeDocumentText,
  listPageKnowledge,
  localizeExistingContent,
  updatePageKnowledgeItem,
} from '../ai/stage2/knowledgeAndFreshness.ts';
import { checkDuplicateContent } from '../services/duplicateDetection.ts';
import {
  createAICampaignPlan,
  createContentExperiment,
  generateCampaignOptimizationRecommendations,
  generateCompetitorIntelligenceReport,
  generateStrategicContentCalendar,
  repurposeContentItem,
  transitionExperimentStatus,
} from '../ai/stage2/campaignsCompetitorsExperiments.ts';
import {
  analyzeAnalyticsRootCause,
  getPageLearningProfile,
  listRecommendationTracking,
  recordLearningFeedback,
} from '../ai/stage2/learningAndAnalytics.ts';
import { runAutomationWorkflow } from '../jobs/workflowEngine.ts';
import { syncPageCommentsFallback, syncPageMessengerFallback, importPageHistoricalPosts } from '../meta/metaClient.ts';
import { aiOrchestrator } from '../ai/orchestrator.ts';
import { sendRouteError } from '../ai/byokService.ts';
import { KnowledgeCategory, RepurposeFormat } from '../../shared/types.ts';

export function createStage2Router() {
  const router = express.Router();

  // ---- 1. AI MARKETING DIRECTOR 2.0 ----
  router.get('/director/threads', (req: AuthedRequest, res) => {
    const threads = listDirectorThreads(req.auth!.workspaceId);
    res.json({ threads });
  });

  router.post('/director/threads', (req: AuthedRequest, res) => {
    try {
      const { title, scopePageId } = req.body ?? {};
      if (scopePageId) assertPageInWorkspace(req.auth!.workspaceId, String(scopePageId));
      const thread = createDirectorThread({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        title: title ? String(title) : undefined,
        scopePageId: scopePageId ? String(scopePageId) : null,
      });
      res.status(201).json(thread);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/director/threads/:threadId', (req: AuthedRequest, res) => {
    try {
      const data = getDirectorThreadMessages(req.auth!.workspaceId, String(req.params.threadId));
      res.json(data);
    } catch (err: any) {
      res.status(404).json({ error: err.message });
    }
  });

  router.delete('/director/threads/:threadId', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const result = getDb()
        .prepare('DELETE FROM director_threads WHERE id = ? AND workspace_id = ?')
        .run(String(req.params.threadId), req.auth!.workspaceId);
      if (result.changes === 0) return res.status(404).json({ error: 'Thread not found' });
      res.json({ deleted: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/director/ask', async (req: AuthedRequest, res) => {
    try {
      const { threadId, scopePageId, message } = req.body ?? {};
      if (!message || String(message).trim().length === 0) {
        res.status(400).json({ error: 'Message is required' });
        return;
      }
      if (scopePageId) assertPageInWorkspace(req.auth!.workspaceId, String(scopePageId));
      const out = await askMarketingDirector({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        threadId: threadId ? String(threadId) : null,
        scopePageId: scopePageId ? String(scopePageId) : null,
        userMessage: String(message),
      });
      res.json(out);
    } catch (err: any) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/director/execute', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const { messageId, actionType, pageId, briefOrGoal, confirmed } = req.body ?? {};
      const out = await executeDirectorAction({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        userRole: req.auth!.role,
        messageId: messageId ? String(messageId) : null,
        actionType: actionType as DirectorActionType,
        pageId: pageId ? String(pageId) : null,
        briefOrGoal: briefOrGoal ? String(briefOrGoal) : undefined,
        confirmed: confirmed === true,
      });
      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        pageId: pageId ? String(pageId) : null,
        action: `DIRECTOR_ACTION_${String(actionType)}`,
        resourceType: 'director_action',
        details: out.backendResult as Record<string, unknown>,
      });
      res.json(out);
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  // ---- 2. PROACTIVE NOTIFICATIONS & ALERTS ----
  router.get('/notifications/proactive', (req: AuthedRequest, res) => {
    const db = getDb();
    const status = req.query.status ? String(req.query.status) : null;
    let sql = `
      SELECT pn.*, fp.page_name
      FROM proactive_notifications pn
      LEFT JOIN facebook_pages fp ON fp.id = pn.page_id
      WHERE pn.workspace_id = ?
    `;
    const args: string[] = [req.auth!.workspaceId];
    if (status) {
      sql += ' AND pn.status = ?';
      args.push(status);
    } else {
      sql += " AND pn.status != 'DISMISSED'";
    }
    sql += ' ORDER BY CASE pn.severity WHEN \'critical\' THEN 0 WHEN \'high\' THEN 1 WHEN \'medium\' THEN 2 ELSE 3 END, pn.updated_at DESC LIMIT 60';
    const notifications = db.prepare(sql).all(...args);
    const openCount = (
      db
        .prepare("SELECT COUNT(*) as cnt FROM proactive_notifications WHERE workspace_id = ? AND status = 'OPEN'")
        .get(req.auth!.workspaceId) as { cnt: number }
    ).cnt;
    res.json({ notifications, openCount });
  });

  router.post('/notifications/proactive/scan', requireRole('editor'), (req: AuthedRequest, res) => {
    const result = scanProactiveAlerts(req.auth!.workspaceId);
    res.json(result);
  });

  router.patch('/notifications/proactive/:notificationId', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    const { status, snoozeHours } = req.body ?? {};
    const valid = ['OPEN', 'SNOOZED', 'DISMISSED', 'RESOLVED', 'EXECUTED'];
    if (!valid.includes(String(status))) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }
    const snoozedUntil =
      status === 'SNOOZED' ? new Date(Date.now() + Number(snoozeHours || 24) * 3600_000).toISOString() : null;
    const upd = db
      .prepare(
        `UPDATE proactive_notifications
         SET status = ?, snoozed_until = ?, updated_at = datetime('now')
         WHERE id = ? AND workspace_id = ?`
      )
      .run(String(status), snoozedUntil, String(req.params.notificationId), req.auth!.workspaceId);
    res.json({ updated: upd.changes > 0, status });
  });

  // ---- 3. PAGE KNOWLEDGE CENTER (STRICTLY PAGE-ISOLATED) ----
  router.get('/pages/:pageId/knowledge', (req: AuthedRequest, res) => {
    const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
    const category = req.query.category ? String(req.query.category) : null;
    const items = listPageKnowledge(req.auth!.workspaceId, page.id, category);
    res.json({ items });
  });

  router.post('/pages/:pageId/knowledge', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
      const { category, title, content, tags, sourceReference, isVerified, expiresAt } = req.body ?? {};
      if (!title || !content) {
        res.status(400).json({ error: 'Title and content are required' });
        return;
      }
      const created = createPageKnowledgeItem({
        workspaceId: req.auth!.workspaceId,
        pageId: page.id,
        userId: req.auth!.userId,
        category: (category || 'faq') as KnowledgeCategory,
        title: String(title),
        content: String(content),
        tags: Array.isArray(tags) ? tags.map(String) : [],
        sourceReference: sourceReference ? String(sourceReference) : '',
        isVerified: isVerified !== false,
        expiresAt: expiresAt ? String(expiresAt) : null,
      });
      res.status(201).json(created);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/pages/:pageId/knowledge/ingest', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
      const { documentTitle, rawText, defaultCategory, sourceReference } = req.body ?? {};
      if (!rawText || String(rawText).trim().length < 10) {
        res.status(400).json({ error: 'Document text must contain at least 10 characters' });
        return;
      }
      const out = ingestKnowledgeDocumentText({
        workspaceId: req.auth!.workspaceId,
        pageId: page.id,
        userId: req.auth!.userId,
        documentTitle: String(documentTitle || 'Uploaded Knowledge Document'),
        rawText: String(rawText),
        defaultCategory: (defaultCategory || 'faq') as KnowledgeCategory,
        sourceReference: sourceReference ? String(sourceReference) : undefined,
      });
      res.status(201).json(out);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.patch('/knowledge/:itemId', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const out = updatePageKnowledgeItem({
        workspaceId: req.auth!.workspaceId,
        itemId: String(req.params.itemId),
        userId: req.auth!.userId,
        ...(req.body ?? {}),
      });
      res.json(out);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/knowledge/:itemId', requireRole('editor'), (req: AuthedRequest, res) => {
    const deleted = deletePageKnowledgeItem(req.auth!.workspaceId, String(req.params.itemId));
    res.json({ deleted });
  });

  // ---- 4. CONTENT FRESHNESS, REPURPOSING, LOCALIZATION & STRATEGIC CALENDAR ----
  router.post('/content/:contentId/freshness-check', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    const content = db
      .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
      .get(String(req.params.contentId), req.auth!.workspaceId) as Record<string, any> | undefined;
    if (!content) {
      res.status(404).json({ error: 'Content not found' });
      return;
    }
    const freshness = checkAndIndexContentFreshness({
      workspaceId: req.auth!.workspaceId,
      pageId: content.page_id,
      contentId: content.id,
      headline: content.headline,
      bodyText: content.body_text,
      hashtags: parseJsonSafe<string[]>(content.hashtags_json, []),
    });
    res.json(freshness);
  });

  router.post('/content/:contentId/duplicate-check', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    const content = db
      .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
      .get(String(req.params.contentId), req.auth!.workspaceId) as Record<string, any> | undefined;
    if (!content) {
      res.status(404).json({ error: 'Content not found' });
      return;
    }
    const media = db
      .prepare('SELECT media_url FROM generated_media WHERE content_id = ? AND is_selected = 1 LIMIT 1')
      .get(content.id) as { media_url?: string } | undefined;
    const result = checkDuplicateContent({
      workspaceId: req.auth!.workspaceId,
      pageId: content.page_id,
      contentId: content.id,
      text: `${content.headline || ''} ${content.body_text || ''} ${parseJsonSafe<string[]>(content.hashtags_json, []).join(' ')}`,
      mediaUrl: media?.media_url ?? null,
      scheduledFor: content.scheduled_for ?? null,
      contentType: content.content_category || 'post',
    });
    res.json(result);
  });

  router.post('/duplicate-check', requireRole('editor'), (req: AuthedRequest, res) => {
    const pageId = String(req.body?.pageId || '');
    if (!pageId) { res.status(400).json({ error: 'pageId required' }); return; }
    const result = checkDuplicateContent({
      workspaceId: req.auth!.workspaceId,
      pageId,
      contentId: req.body?.contentId ?? null,
      text: String(req.body?.text || ''),
      mediaUrl: req.body?.mediaUrl ?? null,
      mediaFilePath: req.body?.mediaFilePath ?? null,
      scheduledFor: req.body?.scheduledFor ?? null,
      contentType: req.body?.contentType ?? 'post',
    });
    res.json(result);
  });

  router.post('/content/:contentId/repurpose', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const format = String(req.body?.format || 'short_engagement') as RepurposeFormat;
      const out = await repurposeContentItem({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        contentId: String(req.params.contentId),
        format,
      });
      res.status(201).json(out);
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  router.post('/content/:contentId/localize', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const { targetLanguage, targetRegion, culturalNotes, createCopy } = req.body ?? {};
      if (!targetLanguage) {
        res.status(400).json({ error: 'targetLanguage is required' });
        return;
      }
      const out = await localizeExistingContent({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        contentId: String(req.params.contentId),
        targetLanguage: String(targetLanguage),
        targetRegion: targetRegion ? String(targetRegion) : undefined,
        culturalNotes: culturalNotes ? String(culturalNotes) : undefined,
        createCopy: createCopy !== false,
      });
      res.status(201).json(out);
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  router.post('/calendar/generate', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const { pageId, days, createDraftSlots } = req.body ?? {};
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
      const out = await generateStrategicContentCalendar({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        pageId: page.id,
        days: days ? Number(days) : 7,
        createDraftSlots: createDraftSlots !== false,
      });
      res.status(201).json(out);
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  // ---- 5. AUDIENCE QUESTION BANK & COMMENT POLLING FALLBACK ----
  router.get('/community/questions', (req: AuthedRequest, res) => {
    const db = getDb();
    const pageId = req.query.pageId ? String(req.query.pageId) : null;
    const questions = pageId
      ? db
          .prepare(
            `SELECT aq.*, fp.page_name FROM audience_questions aq
             JOIN facebook_pages fp ON fp.id = aq.page_id
             WHERE aq.workspace_id = ? AND aq.page_id = ?
             ORDER BY aq.frequency_count DESC, aq.last_seen_at DESC`
          )
          .all(req.auth!.workspaceId, pageId)
      : db
          .prepare(
            `SELECT aq.*, fp.page_name FROM audience_questions aq
             JOIN facebook_pages fp ON fp.id = aq.page_id
             WHERE aq.workspace_id = ?
             ORDER BY aq.frequency_count DESC, aq.last_seen_at DESC LIMIT 60`
          )
          .all(req.auth!.workspaceId);
    res.json({ questions });
  });

  router.post('/community/questions/extract', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.body?.pageId));
      const out = await extractAudienceQuestionsForPage(req.auth!.workspaceId, page.id, req.auth!.userId);
      res.json(out);
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  router.post('/community/questions/:questionId/draft-post', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const q = db
        .prepare('SELECT * FROM audience_questions WHERE id = ? AND workspace_id = ?')
        .get(String(req.params.questionId), req.auth!.workspaceId) as Record<string, any> | undefined;
      if (!q) {
        res.status(404).json({ error: 'Audience question not found' });
        return;
      }
      const pkg = await aiOrchestrator.generatePostPackage({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        pageId: q.page_id,
        customBrief: `Directly answer this frequent audience ${q.question_type}: "${q.question_text}". Suggested angle: ${q.suggested_post_angle}`,
      });
      db.prepare("UPDATE audience_questions SET drafted_content_id = ?, status = 'ADDRESSED' WHERE id = ?").run(
        pkg.content.id,
        q.id
      );
      res.status(201).json(pkg);
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  router.post('/community/sync-fallback', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.body?.pageId));
      const out = await syncPageCommentsFallback(req.auth!.workspaceId, page.id);
      let messenger: Record<string, unknown> | null = null;
      try {
        messenger = (await syncPageMessengerFallback(req.auth!.workspaceId, page.id)) as Record<string, unknown>;
      } catch (err: unknown) {
        messenger = { error: err instanceof Error ? err.message : 'Messenger sync failed' };
      }
      res.json({ ...out, messenger });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // ---- 6. LEAD CONTACT ATTEMPTS & ATTRIBUTION ----
  router.post('/leads/:leadId/contact-attempt', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    const { note, nextStatus } = req.body ?? {};
    const lead = db
      .prepare('SELECT * FROM leads WHERE id = ? AND workspace_id = ?')
      .get(String(req.params.leadId), req.auth!.workspaceId) as Record<string, any> | undefined;
    if (!lead) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }
    const attempts = Number(lead.contact_attempts || 0) + 1;
    const status = nextStatus || (lead.status === 'NEW' ? 'CONTACTED' : lead.status);
    db.prepare(
      `UPDATE leads
       SET contact_attempts = ?, status = ?, last_interaction_at = datetime('now'),
           next_follow_up_at = datetime('now', '+48 hours'), updated_at = datetime('now')
       WHERE id = ?`
    ).run(attempts, status, lead.id);
    db.prepare(
      `INSERT INTO lead_activities (id, lead_id, actor_user_id, activity_type, description)
       VALUES (?, ?, ?, 'CONTACT_ATTEMPT', ?)`
    ).run(generateId('lca'), lead.id, req.auth!.userId, String(note || `Logged outreach attempt #${attempts}`));
    res.json({ contactAttempts: attempts, status });
  });

  // ---- 7. CAMPAIGNS, COMPETITORS, EXPERIMENTS & BUSINESS OPPORTUNITIES ----
  router.get('/campaigns', (req: AuthedRequest, res) => {
    const db = getDb();
    const campaigns = db
      .prepare(
        `SELECT c.*, fp.page_name,
                (SELECT COUNT(*) FROM leads l WHERE l.attributed_campaign_id = c.id) as attributed_leads
         FROM campaigns c
         JOIN facebook_pages fp ON fp.id = c.page_id
         WHERE c.workspace_id = ?
         ORDER BY c.updated_at DESC`
      )
      .all(req.auth!.workspaceId) as Array<Record<string, any>>;
    const recs = db
      .prepare('SELECT * FROM campaign_recommendations WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 40')
      .all(req.auth!.workspaceId);
    res.json({ campaigns, recommendations: recs });
  });

  router.post('/campaigns/plan', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const { pageId, goal, productOrOffer, durationDays } = req.body ?? {};
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
      const plan = await createAICampaignPlan({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        pageId: page.id,
        goal: String(goal || 'Grow Page awareness and capture inbound leads'),
        productOrOffer: productOrOffer ? String(productOrOffer) : undefined,
        durationDays: durationDays ? Number(durationDays) : 14,
      });
      res.status(201).json(plan);
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  router.patch('/campaigns/:campaignId', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    const { status } = req.body ?? {};
    const valid = ['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED', 'ARCHIVED'];
    if (!valid.includes(String(status))) {
      res.status(400).json({ error: 'Invalid campaign status' });
      return;
    }
    db.prepare("UPDATE campaigns SET status = ?, updated_at = datetime('now') WHERE id = ? AND workspace_id = ?").run(
      String(status),
      String(req.params.campaignId),
      req.auth!.workspaceId
    );
    res.json({ status });
  });

  router.post('/campaigns/:campaignId/optimize', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const recs = await generateCampaignOptimizationRecommendations(
        req.auth!.workspaceId,
        String(req.params.campaignId),
        req.auth!.userId
      );
      res.status(201).json({ recommendations: recs });
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  router.get('/competitors', (req: AuthedRequest, res) => {
    const db = getDb();
    const competitors = db
      .prepare(
        `SELECT cm.*, fp.page_name FROM competitors cm
         JOIN facebook_pages fp ON fp.id = cm.page_id
         WHERE cm.workspace_id = ? ORDER BY cm.created_at DESC`
      )
      .all(req.auth!.workspaceId);
    const reports = db
      .prepare(
        `SELECT cr.*, fp.page_name FROM competitor_reports cr
         JOIN facebook_pages fp ON fp.id = cr.page_id
         WHERE cr.workspace_id = ? ORDER BY cr.created_at DESC LIMIT 20`
      )
      .all(req.auth!.workspaceId);
    res.json({ competitors, reports });
  });

  router.post('/competitors', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const { pageId, competitorName, facebookUrl, niche, publicNotes } = req.body ?? {};
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
      if (!competitorName) {
        res.status(400).json({ error: 'competitorName is required' });
        return;
      }
      if (facebookUrl) validateExternalUrl(String(facebookUrl));
      const db = getDb();
      const id = generateId('cmp');
      db.prepare(
        `INSERT INTO competitors (id, workspace_id, page_id, competitor_name, facebook_url, niche, public_notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        req.auth!.workspaceId,
        page.id,
        String(competitorName).trim(),
        String(facebookUrl || '').trim(),
        String(niche || page.category),
        String(publicNotes || '').trim()
      );
      res.status(201).json({ id });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/competitors/analyze', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.body?.pageId));
      const report = await generateCompetitorIntelligenceReport(req.auth!.workspaceId, page.id, req.auth!.userId);
      res.status(201).json(report);
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  router.get('/experiments', (req: AuthedRequest, res) => {
    const db = getDb();
    const experiments = db
      .prepare(
        `SELECT ce.*, fp.page_name FROM content_experiments ce
         JOIN facebook_pages fp ON fp.id = ce.page_id
         WHERE ce.workspace_id = ? ORDER BY ce.created_at DESC`
      )
      .all(req.auth!.workspaceId);
    res.json({ experiments });
  });

  router.post('/experiments', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const { pageId, title, hypothesis, variableTested, targetMetric, variantA, variantB, durationDays, minSampleSize, startImmediately } = req.body ?? {};
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
      const out = createContentExperiment({
        workspaceId: req.auth!.workspaceId,
        pageId: page.id,
        title: String(title || 'Hook Style Test'),
        hypothesis: String(hypothesis || 'Question-led hooks lift comment engagement'),
        variableTested: String(variableTested || 'Opening Hook'),
        targetMetric: String(targetMetric || 'Engagement Rate'),
        variantA: variantA ?? { label: 'Variant A (Direct Insight)' },
        variantB: variantB ?? { label: 'Variant B (Open Question)' },
        durationDays: durationDays ? Number(durationDays) : 7,
        minSampleSize: minSampleSize ? Number(minSampleSize) : 500,
        startImmediately: Boolean(startImmediately),
      });
      res.status(201).json(out);
    } catch (err: any) {
      res.status(409).json({ error: err.message });
    }
  });

  router.patch('/experiments/:experimentId', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const { nextStatus, sampleA, sampleB, metricRateA, metricRateB } = req.body ?? {};
      const out = transitionExperimentStatus({
        workspaceId: req.auth!.workspaceId,
        experimentId: String(req.params.experimentId),
        nextStatus,
        sampleA: sampleA !== undefined ? Number(sampleA) : undefined,
        sampleB: sampleB !== undefined ? Number(sampleB) : undefined,
        metricRateA: metricRateA !== undefined ? Number(metricRateA) : undefined,
        metricRateB: metricRateB !== undefined ? Number(metricRateB) : undefined,
      });
      res.json(out);
    } catch (err: any) {
      res.status(409).json({ error: err.message });
    }
  });

  router.get('/opportunities', (req: AuthedRequest, res) => {
    const db = getDb();
    const opportunities = db
      .prepare(
        `SELECT bo.*, fp.page_name FROM business_opportunities bo
         JOIN facebook_pages fp ON fp.id = bo.page_id
         WHERE bo.workspace_id = ? ORDER BY bo.confidence_score DESC, bo.created_at DESC LIMIT 40`
      )
      .all(req.auth!.workspaceId);
    res.json({ opportunities });
  });

  router.post('/opportunities/detect', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.body?.pageId));
      const opportunities = await detectBusinessOpportunities(req.auth!.workspaceId, page.id, req.auth!.userId);
      res.status(201).json({ opportunities });
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  // ---- 8. PORTFOLIO COMPARISON, ROOT CAUSE ANALYTICS, LEARNING & RECOMMENDATIONS ----
  router.get('/analytics/portfolio-comparison', (req: AuthedRequest, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT fp.id, fp.page_name, fp.category, fp.followers_count, fp.health_score,
                COALESCE(SUM(pa.reach), 0) as total_reach,
                COALESCE(SUM(pa.engagement), 0) as total_engagement,
                COALESCE(SUM(pa.link_clicks), 0) as total_clicks,
                COALESCE(SUM(pa.follower_growth), 0) as net_follower_growth,
                (SELECT COUNT(*) FROM published_posts pp WHERE pp.page_id = fp.id AND pp.status = 'PUBLISHED') as published_posts,
                (SELECT COUNT(*) FROM leads l WHERE l.page_id = fp.id) as total_leads,
                (SELECT COUNT(*) FROM comments c WHERE c.page_id = fp.id AND c.reply_status IN ('PENDING','ESCALATED')) as unanswered_comments
         FROM facebook_pages fp
         LEFT JOIN page_analytics pa ON pa.page_id = fp.id
         WHERE fp.workspace_id = ?
         GROUP BY fp.id
         ORDER BY total_engagement DESC`
      )
      .all(req.auth!.workspaceId) as Array<Record<string, any>>;

    const pages = rows.map((r) => ({
      ...r,
      engagementRate: r.total_reach > 0 ? Number(((r.total_engagement / r.total_reach) * 100).toFixed(2)) : 0,
    }));
    res.json({ pages });
  });

  router.post('/analytics/root-cause', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.body?.pageId));
      const diagnosis = await analyzeAnalyticsRootCause(req.auth!.workspaceId, page.id, req.auth!.userId);
      res.json(diagnosis);
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  router.get('/analytics/recommendations', (req: AuthedRequest, res) => {
    const pageId = req.query.pageId ? String(req.query.pageId) : null;
    res.json({ recommendations: listRecommendationTracking(req.auth!.workspaceId, pageId) });
  });

  router.patch('/analytics/recommendations/:recId', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    const { userDecision, executionStatus, measuredOutcomeMetric, outcomeNotes } = req.body ?? {};
    db.prepare(
      `UPDATE recommendation_tracking
       SET user_decision = COALESCE(?, user_decision),
           execution_status = COALESCE(?, execution_status),
           measured_outcome_metric = COALESCE(?, measured_outcome_metric),
           outcome_notes = COALESCE(?, outcome_notes),
           decided_at = CASE WHEN ? IS NOT NULL THEN datetime('now') ELSE decided_at END
       WHERE id = ? AND workspace_id = ?`
    ).run(
      userDecision ?? null,
      executionStatus ?? null,
      measuredOutcomeMetric !== undefined ? Number(measuredOutcomeMetric) : null,
      outcomeNotes ?? null,
      userDecision ?? null,
      String(req.params.recId),
      req.auth!.workspaceId
    );
    res.json({ updated: true });
  });

  router.get('/pages/:pageId/learning', (req: AuthedRequest, res) => {
    const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
    res.json(getPageLearningProfile(req.auth!.workspaceId, page.id));
  });

  router.post('/pages/:pageId/learning', requireRole('editor'), (req: AuthedRequest, res) => {
    const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
    const { feedbackType, extractedPreference } = req.body ?? {};
    if (!extractedPreference) {
      res.status(400).json({ error: 'extractedPreference is required' });
      return;
    }
    const out = recordLearningFeedback({
      workspaceId: req.auth!.workspaceId,
      pageId: page.id,
      feedbackType: feedbackType || 'POST_EDIT',
      actorUserId: req.auth!.userId,
      extractedPreference: String(extractedPreference),
    });
    res.status(201).json(out);
  });

  // ---- 9. VISUAL WORKFLOW AUTOMATION & AI BUDGETS ----
  router.get('/workflows', (req: AuthedRequest, res) => {
    const db = getDb();
    const workflows = db
      .prepare(
        `SELECT aw.*, fp.page_name FROM automation_workflows aw
         LEFT JOIN facebook_pages fp ON fp.id = aw.page_id
         WHERE aw.workspace_id = ? ORDER BY aw.created_at DESC`
      )
      .all(req.auth!.workspaceId);
    const runs = db
      .prepare(
        `SELECT ar.*, aw.name as workflow_name FROM automation_runs ar
         JOIN automation_workflows aw ON aw.id = ar.workflow_id
         WHERE ar.workspace_id = ? ORDER BY ar.created_at DESC LIMIT 30`
      )
      .all(req.auth!.workspaceId);
    res.json({ workflows, runs });
  });

  router.post('/workflows', requireRole('admin'), (req: AuthedRequest, res) => {
    const db = getDb();
    const { pageId, name, triggerType, conditions, aiAnalysisPrompt, requiresApproval, actionType, maxExecutionsPerDay } = req.body ?? {};
    if (pageId) assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
    const id = generateId('wf');
    db.prepare(
      `INSERT INTO automation_workflows (
        id, workspace_id, page_id, name, trigger_type, conditions_json,
        ai_analysis_prompt, requires_approval, action_type, max_executions_per_day
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.auth!.workspaceId,
      pageId || null,
      String(name || 'Smart Page Guardrail Workflow'),
      String(triggerType || 'SCHEDULED_TICK'),
      JSON.stringify(Array.isArray(conditions) ? conditions : []),
      String(aiAnalysisPrompt || ''),
      requiresApproval === false ? 0 : 1,
      String(actionType || 'SCAN_ALERTS'),
      Math.max(1, Number(maxExecutionsPerDay || 10))
    );
    res.status(201).json({ id });
  });

  router.post('/workflows/:workflowId/run', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const { dryRun, chainDepth, approvedOverride } = req.body ?? {};
      const out = await runAutomationWorkflow({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        workflowId: String(req.params.workflowId),
        dryRun: Boolean(dryRun),
        chainDepth: Number(chainDepth || 0),
        triggerPayload: { approvedOverride: Boolean(approvedOverride) },
      });
      res.json(out);
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  router.get('/settings/ai-budgets', (req: AuthedRequest, res) => {
    const db = getDb();
    let budget = db.prepare('SELECT * FROM ai_budgets WHERE workspace_id = ?').get(req.auth!.workspaceId) as
      | Record<string, any>
      | undefined;
    if (!budget) {
      db.prepare('INSERT INTO ai_budgets (workspace_id) VALUES (?)').run(req.auth!.workspaceId);
      budget = db.prepare('SELECT * FROM ai_budgets WHERE workspace_id = ?').get(req.auth!.workspaceId) as Record<string, any>;
    }
    const todayTokens = (
      db
        .prepare("SELECT COALESCE(SUM(total_tokens), 0) as t FROM ai_usage_records WHERE workspace_id = ? AND created_at >= date('now')")
        .get(req.auth!.workspaceId) as { t: number }
    ).t;
    const monthTokens = (
      db
        .prepare("SELECT COALESCE(SUM(total_tokens), 0) as t FROM ai_usage_records WHERE workspace_id = ? AND created_at >= date('now', 'start of month')")
        .get(req.auth!.workspaceId) as { t: number }
    ).t;
    res.json({ budget, usage: { todayTokens, monthTokens } });
  });

  router.patch('/settings/ai-budgets', requireRole('admin'), (req: AuthedRequest, res) => {
    const db = getDb();
    db.prepare('INSERT OR IGNORE INTO ai_budgets (workspace_id) VALUES (?)').run(req.auth!.workspaceId);
    const { dailyTokenLimit, monthlyTokenLimit, perPageDailyTokenLimit, warningThresholdPct, enforceHardCap } = req.body ?? {};
    db.prepare(
      `UPDATE ai_budgets SET
        daily_token_limit = COALESCE(?, daily_token_limit),
        monthly_token_limit = COALESCE(?, monthly_token_limit),
        per_page_daily_token_limit = COALESCE(?, per_page_daily_token_limit),
        warning_threshold_pct = COALESCE(?, warning_threshold_pct),
        enforce_hard_cap = COALESCE(?, enforce_hard_cap),
        updated_at = datetime('now')
       WHERE workspace_id = ?`
    ).run(
      dailyTokenLimit !== undefined ? Math.max(1000, Number(dailyTokenLimit)) : null,
      monthlyTokenLimit !== undefined ? Math.max(10000, Number(monthlyTokenLimit)) : null,
      perPageDailyTokenLimit !== undefined ? Math.max(500, Number(perPageDailyTokenLimit)) : null,
      warningThresholdPct !== undefined ? Math.min(99, Math.max(10, Number(warningThresholdPct))) : null,
      enforceHardCap === undefined ? null : enforceHardCap ? 1 : 0,
      req.auth!.workspaceId
    );
    res.json({ updated: true });
  });

  // ---- 10. COMPETITOR BENCHMARKING & RADAR V5 ----
  router.get('/competitors-v5', (req: AuthedRequest, res) => {
    const db = getDb();
    const pageId = req.query.pageId ? String(req.query.pageId) : null;
    const competitors = pageId
      ? db.prepare('SELECT cp.*, fp.page_name FROM competitor_pages_v5 cp JOIN facebook_pages fp ON fp.id = cp.page_id WHERE cp.workspace_id = ? AND cp.page_id = ? ORDER BY cp.created_at DESC').all(req.auth!.workspaceId, pageId)
      : db.prepare('SELECT cp.*, fp.page_name FROM competitor_pages_v5 cp JOIN facebook_pages fp ON fp.id = cp.page_id WHERE cp.workspace_id = ? ORDER BY cp.created_at DESC').all(req.auth!.workspaceId);
    const insights = db.prepare('SELECT ci.*, fp.page_name FROM competitor_insights_v5 ci JOIN facebook_pages fp ON fp.id = ci.page_id WHERE ci.workspace_id = ? ORDER BY ci.created_at DESC LIMIT 20').all(req.auth!.workspaceId);
    res.json({ competitors, insights });
  });

  router.post('/competitors-v5', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const { pageId, competitorName, facebookHandle, category, followersCount, engagementRate } = req.body ?? {};
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
      if (!competitorName || !facebookHandle) {
        res.status(400).json({ error: 'competitorName and facebookHandle are required' });
        return;
      }
      const db = getDb();
      const id = generateId('cmp5');
      db.prepare(
        `INSERT INTO competitor_pages_v5 (id, workspace_id, page_id, competitor_name, facebook_handle, category, followers_count, engagement_rate, last_synced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      ).run(
        id,
        req.auth!.workspaceId,
        page.id,
        String(competitorName).trim(),
        String(facebookHandle).trim(),
        String(category || 'Industry Competitor'),
        Number(followersCount || 1200),
        Number(engagementRate || 4.5)
      );
      res.status(201).json({ id });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/competitors-v5/:id', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    db.prepare('DELETE FROM competitor_pages_v5 WHERE id = ? AND workspace_id = ?').run(String(req.params.id), req.auth!.workspaceId);
    res.json({ deleted: true });
  });

  // ---- 11. LEAD SCORING RULES & CRM WEBHOOKS ----
  router.get('/leads/scoring-rules', (req: AuthedRequest, res) => {
    const db = getDb();
    const rules = db.prepare('SELECT * FROM lead_scoring_rules WHERE workspace_id = ? ORDER BY created_at DESC').all(req.auth!.workspaceId);
    res.json({ rules });
  });

  router.post('/leads/scoring-rules', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    const { pageId, keywordPattern, categoryMatch, pointsDelta } = req.body ?? {};
    if (!keywordPattern) {
      res.status(400).json({ error: 'keywordPattern is required' });
      return;
    }
    const id = generateId('scr');
    db.prepare(
      `INSERT INTO lead_scoring_rules (id, workspace_id, page_id, keyword_pattern, category_match, points_delta)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.auth!.workspaceId,
      pageId ? String(pageId) : null,
      String(keywordPattern).toLowerCase().trim(),
      String(categoryMatch || 'ANY'),
      Number(pointsDelta || 15)
    );
    res.status(201).json({ id });
  });

  router.delete('/leads/scoring-rules/:id', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    db.prepare('DELETE FROM lead_scoring_rules WHERE id = ? AND workspace_id = ?').run(String(req.params.id), req.auth!.workspaceId);
    res.json({ deleted: true });
  });

  router.get('/leads/webhooks', (req: AuthedRequest, res) => {
    const db = getDb();
    const webhooks = db.prepare('SELECT * FROM crm_webhooks WHERE workspace_id = ? ORDER BY created_at DESC').all(req.auth!.workspaceId);
    res.json({ webhooks });
  });

  router.post('/leads/webhooks', requireRole('admin'), (req: AuthedRequest, res) => {
    const db = getDb();
    const { pageId, endpointUrl, secretToken, minScoreThreshold, eventTypes } = req.body ?? {};
    if (!endpointUrl) {
      res.status(400).json({ error: 'endpointUrl is required' });
      return;
    }
    validateExternalUrl(String(endpointUrl));
    const id = generateId('whk');
    db.prepare(
      `INSERT INTO crm_webhooks (id, workspace_id, page_id, endpoint_url, secret_token, min_score_threshold, event_types_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.auth!.workspaceId,
      pageId ? String(pageId) : null,
      String(endpointUrl).trim(),
      String(secretToken || 'meridian_sec_key_99').trim(),
      Number(minScoreThreshold || 70),
      JSON.stringify(Array.isArray(eventTypes) ? eventTypes : ['LEAD_CREATED', 'HIGH_INTENT_LEAD'])
    );
    res.status(201).json({ id });
  });

  router.delete('/leads/webhooks/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    const db = getDb();
    db.prepare('DELETE FROM crm_webhooks WHERE id = ? AND workspace_id = ?').run(String(req.params.id), req.auth!.workspaceId);
    res.json({ deleted: true });
  });

  // ---- 12. FACEBOOK PAGE HISTORICAL POST IMPORT & MANAGEMENT ----
  router.get('/pages/:pageId/historical-posts', (req: AuthedRequest, res) => {
    const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
    const db = getDb();
    const search = req.query.search ? String(req.query.search).toLowerCase() : '';
    const postType = req.query.postType ? String(req.query.postType) : '';
    
    let sql = 'SELECT * FROM facebook_page_historical_posts WHERE workspace_id = ? AND page_id = ?';
    const params: any[] = [req.auth!.workspaceId, page.id];

    if (search) {
      sql += ' AND lower(message) LIKE ?';
      params.push(`%${search}%`);
    }
    if (postType && postType !== 'all') {
      sql += ' AND post_type = ?';
      params.push(postType);
    }
    sql += ' ORDER BY created_time DESC LIMIT 100';

    const posts = db.prepare(sql).all(...params);
    const syncState = db.prepare('SELECT * FROM page_import_sync_states WHERE page_id = ?').get(page.id) || {
      sync_status: 'IDLE',
      total_imported: posts.length,
      last_synced_at: null,
    };
    res.json({ posts, syncState });
  });

  router.post('/pages/:pageId/import-history', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
      const out = await importPageHistoricalPosts(req.auth!.workspaceId, page.id);
      res.json(out);
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  return router;
}
