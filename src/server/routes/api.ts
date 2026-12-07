import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getDb, backupDatabase } from '../db/database.ts';
import {
  assertPageInWorkspace,
  AuthedRequest,
  bootstrapFirstAdmin,
  getBootstrapStatus,
  loginWithCredentials,
  requireAuth,
  requireRole,
} from '../middleware/auth.ts';
import { logAuditEvent, parseJsonSafe } from '../middleware/security.ts';
import { provisionSandboxWorkspaceData } from '../db/workspaceSeeder.ts';
import { aiOrchestrator } from '../ai/orchestrator.ts';
import { countWords } from '../ai/agents/contentAgent.ts';
import {
  buildMetaOAuthUrl,
  checkConnectionsExpiry,
  connectSelectedMetaPages,
  disconnectMetaConnection,
  dispatchMetaCommentReply,
  fetchLivePageFeed,
  getConnectionDiscoveredPages,
  getMetaConfigStatus,
  listWorkspaceMetaConnections,
  MetaOAuthError,
  publishPostToMetaOrSandbox,
  refreshLivePageMetadataAndPermissions,
  syncLivePageInsights,
} from '../meta/metaClient.ts';
import { cancelJob, enqueueJob, retryJob } from '../jobs/jobQueue.ts';
import { runWorkerTick } from '../jobs/worker.ts';
import { encryptSecret, generateId, hashPassword, validateExternalUrl } from '../security/crypto.ts';
import { LEAD_CATEGORIES, META_PERMISSION_SPECS, WorkspaceRole } from '../../shared/types.ts';
import { createStage2Router } from './stage2Api.ts';
import { checkAndIndexContentFreshness } from '../ai/stage2/knowledgeAndFreshness.ts';
import { recordLearningFeedback } from '../ai/stage2/learningAndAnalytics.ts';
import {
  deletePersonalGeminiConfig,
  deleteWorkspaceGeminiConfig,
  getAIProviderSettingsOverview,
  getAIResolutionStatus,
  sendRouteError,
  testGeminiConnection,
  upsertPersonalGeminiConfig,
  upsertWorkspaceGeminiConfig,
  validateSupportedGeminiModel,
} from '../ai/byokService.ts';

export function createApiRouter() {
  const router = express.Router();

  // ---- PUBLIC AUTH & STATUS ----
  router.get('/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  router.get('/auth/bootstrap-status', (_req, res) => {
    res.json(getBootstrapStatus());
  });

  router.post('/auth/bootstrap', (req, res) => {
    try {
      const { email, fullName, password, workspaceName, timezone } = req.body ?? {};
      const result = bootstrapFirstAdmin({
        email: String(email || ''),
        fullName: String(fullName || ''),
        password: String(password || ''),
        workspaceName: String(workspaceName || 'Meridian Command'),
        timezone: timezone ? String(timezone) : undefined,
      });
      logAuditEvent({
        workspaceId: result.workspace.id,
        actorUserId: result.user.id,
        action: 'WORKSPACE_CLAIMED',
        resourceType: 'workspace',
        resourceId: result.workspace.id,
        ipAddress: req.ip,
      });
      res.status(201).json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to initialize workspace' });
    }
  });

  router.post('/auth/login', (req, res) => {
    try {
      const { email, password } = req.body ?? {};
      const result = loginWithCredentials(String(email || ''), String(password || ''));
      logAuditEvent({
        workspaceId: result.workspace.id,
        actorUserId: result.user.id,
        action: 'USER_LOGIN',
        resourceType: 'user',
        resourceId: result.user.id,
        ipAddress: req.ip,
      });
      res.json(result);
    } catch (err: any) {
      res.status(401).json({ error: err.message || 'Authentication failed' });
    }
  });

  // ---- PROTECTED ROUTES ----
  router.use(requireAuth);

  router.get('/auth/me', (req: AuthedRequest, res) => {
    const db = getDb();
    const user = db
      .prepare('SELECT id, email, full_name as fullName, avatar_url as avatarUrl FROM users WHERE id = ?')
      .get(req.auth!.userId);
    const workspace = db
      .prepare('SELECT id, name, slug, timezone, sandbox_mode as sandboxMode, gemini_model as geminiModel, external_image_provider_url as externalImageProviderUrl FROM workspaces WHERE id = ?')
      .get(req.auth!.workspaceId);
    const controls = db
      .prepare('SELECT * FROM system_controls WHERE workspace_id = ?')
      .get(req.auth!.workspaceId);
    const aiStatus = getAIResolutionStatus(req.auth!.workspaceId, req.auth!.userId);
    res.json({
      user,
      workspace: { ...(workspace as object), role: req.auth!.role },
      controls,
      aiStatus,
    });
  });

  router.post('/workspace/sandbox-seed', requireRole('admin'), (req: AuthedRequest, res) => {
    try {
      const out = provisionSandboxWorkspaceData(req.auth!.workspaceId, req.auth!.userId);
      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        action: 'SANDBOX_PAGES_PROVISIONED',
        resourceType: 'workspace',
        resourceId: req.auth!.workspaceId,
        details: out,
      });
      res.json(out);
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to provision sandbox pages' });
    }
  });

  // ---- DASHBOARD OVERVIEW ----
  router.get('/dashboard/overview', (req: AuthedRequest, res) => {
    const db = getDb();
    const wid = req.auth!.workspaceId;
    const today = new Date().toISOString().slice(0, 10);

    const connectedPages = (
      db.prepare("SELECT COUNT(*) as c FROM facebook_pages WHERE workspace_id = ? AND connection_status != 'DISCONNECTED'").get(wid) as { c: number }
    ).c;
    const postsPublishedToday = (
      db.prepare("SELECT COUNT(*) as c FROM published_posts WHERE workspace_id = ? AND status = 'PUBLISHED' AND date(published_at) = ?").get(wid, today) as { c: number }
    ).c;
    const awaitingApproval = (
      db.prepare("SELECT COUNT(*) as c FROM generated_content WHERE workspace_id = ? AND lifecycle_status = 'REVIEW'").get(wid) as { c: number }
    ).c;
    const scheduledPosts = (
      db.prepare("SELECT COUNT(*) as c FROM generated_content WHERE workspace_id = ? AND lifecycle_status IN ('SCHEDULED', 'AUTO_APPROVED', 'APPROVED')").get(wid) as { c: number }
    ).c;
    const trendingTopics = (
      db.prepare('SELECT COUNT(*) as c FROM research_topics WHERE workspace_id = ?').get(wid) as { c: number }
    ).c;
    const incomingComments = (
      db.prepare('SELECT COUNT(*) as c FROM comments WHERE workspace_id = ?').get(wid) as { c: number }
    ).c;
    const aiReplies = (
      db.prepare('SELECT COUNT(*) as c FROM ai_replies WHERE workspace_id = ?').get(wid) as { c: number }
    ).c;
    const newLeads = (
      db.prepare("SELECT COUNT(*) as c FROM leads WHERE workspace_id = ? AND status = 'NEW'").get(wid) as { c: number }
    ).c;
    const publishingFailures = (
      db.prepare("SELECT COUNT(*) as c FROM published_posts WHERE workspace_id = ? AND status = 'FAILED'").get(wid) as { c: number }
    ).c;
    const totalPublishAttempts = (
      db.prepare("SELECT COUNT(*) as c FROM published_posts WHERE workspace_id = ?").get(wid) as { c: number }
    ).c;
    const totalLeads = (
      db.prepare("SELECT COUNT(*) as c FROM leads WHERE workspace_id = ?").get(wid) as { c: number }
    ).c;

    const publishedDaily = (
      db
        .prepare(
          `SELECT date(published_at) as label, COUNT(*) as value
           FROM published_posts
           WHERE workspace_id = ? AND status = 'PUBLISHED' AND published_at IS NOT NULL
           GROUP BY date(published_at)
           ORDER BY label DESC LIMIT 14`
        )
        .all(wid) as Array<{ label: string; value: number }>
    ).reverse();

    const topicsDaily = (
      db
        .prepare(
          `SELECT date(researched_at) as label, COUNT(*) as value
           FROM research_topics
           WHERE workspace_id = ? AND researched_at IS NOT NULL
           GROUP BY date(researched_at)
           ORDER BY label DESC LIMIT 14`
        )
        .all(wid) as Array<{ label: string; value: number }>
    ).reverse();

    const commentsDaily = (
      db
        .prepare(
          `SELECT date(received_at) as label, COUNT(*) as value
           FROM comments
           WHERE workspace_id = ? AND received_at IS NOT NULL
           GROUP BY date(received_at)
           ORDER BY label DESC LIMIT 14`
        )
        .all(wid) as Array<{ label: string; value: number }>
    ).reverse();

    const aiRepliesDaily = (
      db
        .prepare(
          `SELECT date(sent_at) as label, COUNT(*) as value
           FROM ai_replies
           WHERE workspace_id = ? AND sent_at IS NOT NULL
           GROUP BY date(sent_at)
           ORDER BY label DESC LIMIT 14`
        )
        .all(wid) as Array<{ label: string; value: number }>
    ).reverse();

    const leadsDaily = (
      db
        .prepare(
          `SELECT date(created_at) as label, COUNT(*) as value
           FROM leads
           WHERE workspace_id = ? AND created_at IS NOT NULL
           GROUP BY date(created_at)
           ORDER BY label DESC LIMIT 14`
        )
        .all(wid) as Array<{ label: string; value: number }>
    ).reverse();

    const engagementRow = db
      .prepare('SELECT COALESCE(SUM(engagement), 0) as totalEngagement, COALESCE(SUM(reach), 0) as totalReach FROM page_analytics WHERE workspace_id = ?')
      .get(wid) as { totalEngagement: number; totalReach: number };

    const engagementSeries = db
      .prepare(
        `SELECT metric_date as date, SUM(reach) as reach, SUM(impressions) as impressions, SUM(engagement) as engagement, SUM(link_clicks) as linkClicks
         FROM page_analytics WHERE workspace_id = ?
         GROUP BY metric_date ORDER BY metric_date ASC LIMIT 14`
      )
      .all(wid);

    const recentApprovals = db
      .prepare(
        `SELECT gc.id, gc.headline, gc.lifecycle_status, gc.approval_reason, gc.word_count, fp.page_name
         FROM generated_content gc
         JOIN facebook_pages fp ON fp.id = gc.page_id
         WHERE gc.workspace_id = ? AND gc.lifecycle_status = 'REVIEW'
         ORDER BY gc.created_at DESC LIMIT 5`
      )
      .all(wid);

    const escalatedConversations = db
      .prepare(
        `SELECT c.id, c.participant_name, c.escalation_reason, c.last_message_at, fp.page_name
         FROM conversations c
         JOIN facebook_pages fp ON fp.id = c.page_id
         WHERE c.workspace_id = ? AND c.status = 'ESCALATED'
         ORDER BY c.last_message_at DESC LIMIT 5`
      )
      .all(wid);

    res.json({
      kpis: {
        connectedPages,
        postsPublishedToday,
        awaitingApproval,
        scheduledPosts,
        trendingTopics,
        incomingComments,
        aiReplies,
        newLeads,
        publishingFailures,
        overallEngagement: engagementRow.totalEngagement,
        overallReach: engagementRow.totalReach,
        totalPublishAttempts,
        totalLeads,
      },
      kpiTrends: {
        publishedDaily,
        topicsDaily,
        commentsDaily,
        aiRepliesDaily,
        leadsDaily,
      },
      engagementSeries,
      recentApprovals,
      escalatedConversations,
    });
  });

  // ---- MULTI-PAGE MANAGEMENT ----
  router.get('/pages', (req: AuthedRequest, res) => {
    const db = getDb();
    const pages = db
      .prepare(
        `SELECT fp.id, fp.workspace_id, fp.connection_id, fp.owner_user_id, fp.meta_page_id,
                fp.page_name, fp.category, fp.description, fp.picture_url, fp.followers_count,
                fp.granted_tasks_json, fp.connection_status, fp.health_score, fp.is_sandbox,
                fp.is_enabled, fp.auto_publish_enabled, fp.auto_reply_enabled,
                fp.research_enabled, fp.lead_capture_enabled, fp.emergency_paused,
                fp.last_error, fp.last_synced_at, fp.created_at, fp.updated_at,
                pip.niche, pip.preferred_language, pip.brand_voice, pip.posting_frequency_per_day
         FROM facebook_pages fp
         LEFT JOIN page_intelligence_profiles pip ON pip.page_id = fp.id
         WHERE fp.workspace_id = ?
         ORDER BY fp.created_at ASC`
      )
      .all(req.auth!.workspaceId);
    res.json({ pages });
  });

  router.post('/pages/sandbox', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const { pageName, category, description, niche, brandVoice, followersCount } = req.body ?? {};
      if (!pageName || String(pageName).trim().length < 2) {
        res.status(400).json({ error: 'Page name is required' });
        return;
      }
      const db = getDb();
      const pageId = generateId('fbpg');
      const metaPageId = `sandbox_${Date.now()}`;

      db.exec('BEGIN;');
      try {
        db.prepare(
          `INSERT INTO facebook_pages (
            id, workspace_id, meta_page_id, page_name, category, description,
            followers_count, encrypted_page_token, connection_status, health_score, is_sandbox, last_synced_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SANDBOX', 100, 1, datetime('now'))`
        ).run(
          pageId,
          req.auth!.workspaceId,
          metaPageId,
          String(pageName).trim(),
          String(category || 'Business & Brand').trim(),
          String(description || '').trim(),
          Number(followersCount || 1200),
          encryptSecret(`sandbox_tok_${metaPageId}`)
        );

        db.prepare(
          `INSERT INTO page_intelligence_profiles (id, workspace_id, page_id, niche, brand_voice)
           VALUES (?, ?, ?, ?, ?)`
        ).run(
          generateId('prof'),
          req.auth!.workspaceId,
          pageId,
          String(niche || category || 'General'),
          String(brandVoice || 'Helpful, credible, engaging')
        );

        db.prepare('INSERT INTO page_brand_settings (id, page_id) VALUES (?, ?)').run(generateId('brd'), pageId);
        db.prepare('INSERT INTO publishing_schedules (id, workspace_id, page_id) VALUES (?, ?, ?)').run(
          generateId('sch'),
          req.auth!.workspaceId,
          pageId
        );
        for (const spec of META_PERMISSION_SPECS) {
          db.prepare(
            `INSERT INTO page_permissions (id, page_id, scope, status, requires_app_review, requires_business_verification)
             VALUES (?, ?, ?, ?, ?, ?)`
          ).run(
            generateId('perm'),
            pageId,
            spec.scope,
            spec.scope === 'leads_retrieval' ? 'REQUIRES_APP_REVIEW' : 'GRANTED',
            spec.requiresAppReview ? 1 : 0,
            spec.requiresBusinessVerification ? 1 : 0
          );
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        pageId,
        action: 'SANDBOX_PAGE_ADDED',
        resourceType: 'facebook_page',
        resourceId: pageId,
      });

      res.status(201).json({ id: pageId, pageName });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/pages/:pageId', (req: AuthedRequest, res) => {
    try {
      const rawPage = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
      const { encrypted_page_token: _omitToken, ...page } = rawPage;
      const db = getDb();
      const profile = db.prepare('SELECT * FROM page_intelligence_profiles WHERE page_id = ?').get(page.id);
      const brand = db.prepare('SELECT * FROM page_brand_settings WHERE page_id = ?').get(page.id);
      const schedule = db.prepare('SELECT * FROM publishing_schedules WHERE page_id = ?').get(page.id);
      const permissions = db.prepare('SELECT * FROM page_permissions WHERE page_id = ?').all(page.id);
      const recentPosts = db
        .prepare('SELECT * FROM generated_content WHERE page_id = ? ORDER BY created_at DESC LIMIT 10')
        .all(page.id);

      res.json({ page, profile, brand, schedule, permissions, recentPosts });
    } catch (err: any) {
      res.status(404).json({ error: err.message });
    }
  });

  router.patch('/pages/:pageId', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
      const { autoPublishEnabled, autoReplyEnabled, researchEnabled, leadCaptureEnabled, emergencyPaused, isEnabled, autopilotEnabled, autopilotCapabilities } = req.body ?? {};
      const db = getDb();
      db.prepare(
        `UPDATE facebook_pages SET
          auto_publish_enabled = COALESCE(?, auto_publish_enabled),
          auto_reply_enabled = COALESCE(?, auto_reply_enabled),
          research_enabled = COALESCE(?, research_enabled),
          lead_capture_enabled = COALESCE(?, lead_capture_enabled),
          emergency_paused = COALESCE(?, emergency_paused),
          is_enabled = COALESCE(?, is_enabled),
          autopilot_enabled = COALESCE(?, autopilot_enabled),
          autopilot_capabilities_json = COALESCE(?, autopilot_capabilities_json),
          updated_at = datetime('now')
         WHERE id = ? AND workspace_id = ?`
      ).run(
        autoPublishEnabled === undefined ? null : autoPublishEnabled ? 1 : 0,
        autoReplyEnabled === undefined ? null : autoReplyEnabled ? 1 : 0,
        researchEnabled === undefined ? null : researchEnabled ? 1 : 0,
        leadCaptureEnabled === undefined ? null : leadCaptureEnabled ? 1 : 0,
        emergencyPaused === undefined ? null : emergencyPaused ? 1 : 0,
        isEnabled === undefined ? null : isEnabled ? 1 : 0,
        autopilotEnabled === undefined ? null : autopilotEnabled ? 1 : 0,
        autopilotCapabilities === undefined ? null : JSON.stringify(autopilotCapabilities),
        page.id,
        req.auth!.workspaceId
      );
      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        pageId: page.id,
        action: 'PAGE_CONTROLS_UPDATED',
        resourceType: 'facebook_page',
        resourceId: page.id,
        details: req.body,
      });
      res.json({ updated: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.patch('/pages/:pageId/intelligence', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
      const db = getDb();
      const {
        niche,
        audienceSummary,
        preferredLanguage,
        preferredRegion,
        culturalNotes,
        preferredWritingStyle,
        brandVoice,
        contentCategories,
        topicsToAvoid,
        postingFrequencyPerDay,
        targetWordCountMin,
        targetWordCountMax,
        templateStyle,
        primaryColor,
        accentColor,
        defaultAspectRatio,
        timezone,
        preferredHours,
      } = req.body ?? {};

      db.prepare(
        `UPDATE page_intelligence_profiles SET
          niche = COALESCE(?, niche),
          audience_summary = COALESCE(?, audience_summary),
          preferred_language = COALESCE(?, preferred_language),
          preferred_region = COALESCE(?, preferred_region),
          cultural_notes = COALESCE(?, cultural_notes),
          preferred_writing_style = COALESCE(?, preferred_writing_style),
          brand_voice = COALESCE(?, brand_voice),
          content_categories_json = COALESCE(?, content_categories_json),
          topics_to_avoid_json = COALESCE(?, topics_to_avoid_json),
          posting_frequency_per_day = COALESCE(?, posting_frequency_per_day),
          target_word_count_min = COALESCE(?, target_word_count_min),
          target_word_count_max = COALESCE(?, target_word_count_max),
          updated_at = datetime('now')
         WHERE page_id = ? AND workspace_id = ?`
      ).run(
        niche ?? null,
        audienceSummary ?? null,
        preferredLanguage ?? null,
        preferredRegion ?? null,
        culturalNotes ?? null,
        preferredWritingStyle ?? null,
        brandVoice ?? null,
        Array.isArray(contentCategories) ? JSON.stringify(contentCategories) : null,
        Array.isArray(topicsToAvoid) ? JSON.stringify(topicsToAvoid) : null,
        postingFrequencyPerDay !== undefined ? Number(postingFrequencyPerDay) : null,
        targetWordCountMin !== undefined ? Number(targetWordCountMin) : null,
        targetWordCountMax !== undefined ? Number(targetWordCountMax) : null,
        page.id,
        req.auth!.workspaceId
      );

      db.prepare(
        `UPDATE page_brand_settings SET
          template_style = COALESCE(?, template_style),
          primary_color = COALESCE(?, primary_color),
          accent_color = COALESCE(?, accent_color),
          default_aspect_ratio = COALESCE(?, default_aspect_ratio),
          updated_at = datetime('now')
         WHERE page_id = ?`
      ).run(
        templateStyle ?? null,
        primaryColor ?? null,
        accentColor ?? null,
        defaultAspectRatio ?? null,
        page.id
      );

      if (timezone || preferredHours || postingFrequencyPerDay !== undefined) {
        db.prepare(
          `UPDATE publishing_schedules SET
            timezone = COALESCE(?, timezone),
            preferred_hours_json = COALESCE(?, preferred_hours_json),
            max_posts_per_day = COALESCE(?, max_posts_per_day),
            updated_at = datetime('now')
           WHERE page_id = ?`
        ).run(
          timezone ?? null,
          Array.isArray(preferredHours) ? JSON.stringify(preferredHours) : null,
          postingFrequencyPerDay !== undefined ? Number(postingFrequencyPerDay) : null,
          page.id
        );
      }

      res.json({ updated: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/pages/:pageId/analyze', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
      const profile = await aiOrchestrator.refreshPageIntelligence(
        req.auth!.workspaceId,
        page.id,
        req.auth!.userId
      );
      res.json({ profile });
    } catch (err: any) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/pages/:pageId/sync-meta', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const result = await refreshLivePageMetadataAndPermissions({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        pageId: String(req.params.pageId),
      });
      res.json(result);
    } catch (err: unknown) {
      if (err instanceof MetaOAuthError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          recoverableAction: err.recoverableAction,
        });
        return;
      }
      sendRouteError(res, err, 400);
    }
  });

  router.post('/pages/:pageId/sync-insights', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const result = await syncLivePageInsights(req.auth!.workspaceId, String(req.params.pageId));
      res.json(result);
    } catch (err: unknown) {
      if (err instanceof MetaOAuthError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          recoverableAction: err.recoverableAction,
        });
        return;
      }
      sendRouteError(res, err, 400);
    }
  });

  router.get('/pages/:pageId/feed', async (req: AuthedRequest, res) => {
    try {
      const limit = Number(req.query.limit || 10);
      const result = await fetchLivePageFeed(req.auth!.workspaceId, String(req.params.pageId), limit);
      res.json(result);
    } catch (err: unknown) {
      if (err instanceof MetaOAuthError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          recoverableAction: err.recoverableAction,
        });
        return;
      }
      sendRouteError(res, err, 400);
    }
  });

  router.post('/pages/:pageId/disconnect', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
      const db = getDb();
      db.prepare(
        `UPDATE facebook_pages
         SET encrypted_page_token = '', connection_status = 'DISCONNECTED',
             is_enabled = 0, auto_publish_enabled = 0, auto_reply_enabled = 0,
             updated_at = datetime('now')
         WHERE id = ? AND workspace_id = ?`
      ).run(page.id, req.auth!.workspaceId);
      db.prepare(
        'UPDATE discovered_meta_pages SET is_selected = 0 WHERE workspace_id = ? AND meta_page_id = ?'
      ).run(req.auth!.workspaceId, page.meta_page_id);
      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        pageId: page.id,
        action: 'PAGE_DISCONNECTED',
        resourceType: 'facebook_page',
        resourceId: page.id,
        details: { pageName: page.page_name },
      });
      res.json({ disconnected: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/pages/:pageId', requireRole('admin'), (req: AuthedRequest, res) => {
    try {
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(req.params.pageId));
      const db = getDb();
      db.prepare(
        'UPDATE discovered_meta_pages SET is_selected = 0 WHERE workspace_id = ? AND meta_page_id = ?'
      ).run(req.auth!.workspaceId, page.meta_page_id);
      db.prepare('DELETE FROM facebook_pages WHERE id = ? AND workspace_id = ?').run(page.id, req.auth!.workspaceId);
      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        action: 'PAGE_REMOVED',
        resourceType: 'facebook_page',
        resourceId: page.id,
        details: { pageName: page.page_name },
      });
      res.json({ deleted: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // ---- RESEARCH & TRENDING NEWS ----
  router.get('/research/sources', (req: AuthedRequest, res) => {
    const db = getDb();
    const pageId = req.query.pageId ? String(req.query.pageId) : null;
    const sources = pageId
      ? db
          .prepare('SELECT * FROM research_sources WHERE workspace_id = ? AND (page_id = ? OR page_id IS NULL) ORDER BY created_at DESC')
          .all(req.auth!.workspaceId, pageId)
      : db
          .prepare('SELECT rs.*, fp.page_name FROM research_sources rs LEFT JOIN facebook_pages fp ON fp.id = rs.page_id WHERE rs.workspace_id = ? ORDER BY rs.created_at DESC')
          .all(req.auth!.workspaceId);
    res.json({ sources });
  });

  router.post('/research/sources', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const { pageId, name, sourceType, url, credibilityTier } = req.body ?? {};
      if (!name || !sourceType) {
        res.status(400).json({ error: 'Source name and sourceType are required' });
        return;
      }
      if (url) validateExternalUrl(String(url));
      if (pageId) assertPageInWorkspace(req.auth!.workspaceId, String(pageId));

      const db = getDb();
      const id = generateId('src');
      db.prepare(
        `INSERT INTO research_sources (id, workspace_id, page_id, name, source_type, url, credibility_tier)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        req.auth!.workspaceId,
        pageId || null,
        String(name).trim(),
        String(sourceType),
        url ? String(url).trim() : null,
        String(credibilityTier || 'HIGH')
      );
      res.status(201).json({ id });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/research/sources/:sourceId', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    db.prepare('DELETE FROM research_sources WHERE id = ? AND workspace_id = ?').run(
      String(req.params.sourceId),
      req.auth!.workspaceId
    );
    res.json({ deleted: true });
  });

  router.post('/research/run', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const { pageId, background } = req.body ?? {};
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
      if (background) {
        const job = enqueueJob({
          workspaceId: req.auth!.workspaceId,
          pageId: page.id,
          jobType: 'PAGE_RESEARCH_UPDATE',
          payload: { triggeredBy: req.auth!.userId },
        });
        res.status(202).json({ queued: true, job });
        return;
      }
      const result = await aiOrchestrator.researchPageTopics(
        req.auth!.workspaceId,
        page.id,
        req.auth!.userId
      );
      res.json(result);
    } catch (err: any) {
      sendRouteError(res, err, 500);
    }
  });

  router.get('/research/topics', (req: AuthedRequest, res) => {
    const db = getDb();
    const pageId = req.query.pageId ? String(req.query.pageId) : null;
    const category = req.query.category ? String(req.query.category) : null;
    const credibility = req.query.credibility ? String(req.query.credibility) : null;
    const minRelevance = req.query.minRelevance ? Number(req.query.minRelevance) : 0;
    const minTrend = req.query.minTrend ? Number(req.query.minTrend) : 0;

    let sql = `
      SELECT rt.*, fp.page_name, ts.page_relevance, ts.freshness, ts.audience_interest,
             ts.source_credibility, ts.trend_momentum, ts.engagement_potential,
             ts.content_originality, ts.composite_relevance_score, ts.composite_trend_score
      FROM research_topics rt
      JOIN facebook_pages fp ON fp.id = rt.page_id
      LEFT JOIN topic_scores ts ON ts.topic_id = rt.id
      WHERE rt.workspace_id = ?
    `;
    const args: unknown[] = [req.auth!.workspaceId];
    if (pageId) {
      sql += ' AND rt.page_id = ?';
      args.push(pageId);
    }
    if (category) {
      sql += ' AND rt.category = ?';
      args.push(category);
    }
    if (credibility) {
      sql += ' AND rt.credibility_status = ?';
      args.push(credibility);
    }
    if (minRelevance > 0) {
      sql += ' AND COALESCE(ts.composite_relevance_score, 0) >= ?';
      args.push(minRelevance);
    }
    if (minTrend > 0) {
      sql += ' AND COALESCE(ts.composite_trend_score, 0) >= ?';
      args.push(minTrend);
    }
    sql += ' ORDER BY COALESCE(ts.composite_trend_score, 0) DESC, rt.researched_at DESC LIMIT 100';

    const topics = db.prepare(sql).all(...(args as Array<string | number>));
    res.json({ topics });
  });

  // ---- CONTENT STUDIO & MEDIA PIPELINE ----
  router.get('/content', (req: AuthedRequest, res) => {
    const db = getDb();
    const pageId = req.query.pageId ? String(req.query.pageId) : null;
    const status = req.query.status ? String(req.query.status) : null;

    let sql = `
      SELECT gc.*, fp.page_name, fp.is_sandbox,
             cfi.max_similarity_score, cfi.freshness_warning,
             (SELECT gm.media_url FROM generated_media gm WHERE gm.content_id = gc.id AND gm.is_selected = 1 ORDER BY gm.created_at DESC LIMIT 1) as media_url,
             (SELECT gm.aspect_ratio FROM generated_media gm WHERE gm.content_id = gc.id AND gm.is_selected = 1 ORDER BY gm.created_at DESC LIMIT 1) as media_aspect_ratio,
             (SELECT gm.provider FROM generated_media gm WHERE gm.content_id = gc.id AND gm.is_selected = 1 ORDER BY gm.created_at DESC LIMIT 1) as media_provider
      FROM generated_content gc
      JOIN facebook_pages fp ON fp.id = gc.page_id
      LEFT JOIN content_freshness_index cfi ON cfi.content_id = gc.id
      WHERE gc.workspace_id = ?
    `;
    const args: Array<string> = [req.auth!.workspaceId];
    if (pageId) {
      sql += ' AND gc.page_id = ?';
      args.push(pageId);
    }
    if (status) {
      sql += ' AND gc.lifecycle_status = ?';
      args.push(status);
    }
    sql += ' ORDER BY gc.created_at DESC LIMIT 100';

    const items = db.prepare(sql).all(...args);
    res.json({ items });
  });

  router.post('/content/generate', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const {
        pageId,
        topicId,
        customBrief,
        wordCountMin,
        wordCountMax,
        language,
        tone,
        format,
        contentCategory,
        aspectRatio,
        templateStyle,
      } = req.body ?? {};
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
      const pkg = await aiOrchestrator.generatePostPackage({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        pageId: page.id,
        topicId: topicId ? String(topicId) : null,
        customBrief: customBrief ? String(customBrief) : undefined,
        wordCountMin: wordCountMin ? Number(wordCountMin) : undefined,
        wordCountMax: wordCountMax ? Number(wordCountMax) : undefined,
        language: language ? String(language) : undefined,
        tone: tone ? String(tone) : undefined,
        format: format ? String(format) : undefined,
        contentCategory: contentCategory ? String(contentCategory) : undefined,
        aspectRatio,
        templateStyle,
      });
      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        pageId: page.id,
        action: 'CONTENT_GENERATED',
        resourceType: 'generated_content',
        resourceId: pkg.content.id,
        details: { wordCount: pkg.content.wordCount, lifecycle: pkg.policy.recommendedLifecycleStatus },
      });
      res.status(201).json(pkg);
    } catch (err: any) {
      sendRouteError(res, err, 500);
    }
  });

  router.patch('/content/:contentId', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const content = db
        .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
        .get(String(req.params.contentId), req.auth!.workspaceId) as Record<string, any> | undefined;
      if (!content) {
        res.status(404).json({ error: 'Content item not found' });
        return;
      }

      const { headline, bodyText, shortCaption, hashtags, callToAction, scheduledFor, contentCategory } = req.body ?? {};
      const nextBody = bodyText !== undefined ? String(bodyText) : content.body_text;
      const wordCount = countWords(nextBody);

      db.prepare(
        `UPDATE generated_content SET
          headline = COALESCE(?, headline),
          body_text = ?,
          word_count = ?,
          short_caption = COALESCE(?, short_caption),
          hashtags_json = COALESCE(?, hashtags_json),
          call_to_action = COALESCE(?, call_to_action),
          content_category = COALESCE(?, content_category),
          scheduled_for = COALESCE(?, scheduled_for),
          updated_at = datetime('now')
         WHERE id = ? AND workspace_id = ?`
      ).run(
        headline ?? null,
        nextBody,
        wordCount,
        shortCaption ?? null,
        Array.isArray(hashtags) ? JSON.stringify(hashtags) : null,
        callToAction ?? null,
        contentCategory ?? null,
        scheduledFor ?? null,
        content.id,
        req.auth!.workspaceId
      );

      db.prepare(
        `INSERT INTO content_approvals (id, workspace_id, content_id, reviewer_user_id, decision, notes)
         VALUES (?, ?, ?, ?, 'EDITED', 'Edited in studio/approval queue')`
      ).run(generateId('apr'), req.auth!.workspaceId, content.id, req.auth!.userId);

      checkAndIndexContentFreshness({
        workspaceId: req.auth!.workspaceId,
        pageId: content.page_id,
        contentId: content.id,
        headline: headline ?? content.headline,
        bodyText: nextBody,
        hashtags: Array.isArray(hashtags) ? hashtags : parseJsonSafe<string[]>(content.hashtags_json, []),
      });

      if (bodyText !== undefined && bodyText !== content.body_text) {
        recordLearningFeedback({
          workspaceId: req.auth!.workspaceId,
          pageId: content.page_id,
          feedbackType: 'POST_EDIT',
          referenceId: content.id,
          actorUserId: req.auth!.userId,
          originalExcerpt: String(content.body_text || '').slice(0, 220),
          correctedExcerpt: nextBody.slice(0, 220),
          extractedPreference: `Operator refined ${content.content_category} post phrasing (${countWords(nextBody)} words).`,
        });
      }

      res.json({ updated: true, wordCount });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/content/:contentId/thumbnail', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const content = db
        .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
        .get(String(req.params.contentId), req.auth!.workspaceId) as Record<string, any> | undefined;
      if (!content) {
        res.status(404).json({ error: 'Content not found' });
        return;
      }
      const { provider, aspectRatio, templateStyle, customMediaUrl, promptOverride } = req.body ?? {};
      const media = await aiOrchestrator.regenerateThumbnail({
        workspaceId: req.auth!.workspaceId,
        pageId: content.page_id,
        contentId: content.id,
        provider,
        aspectRatio,
        templateStyle,
        customMediaUrl,
        promptOverride,
      });
      res.json({ media });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/media/upload', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const { title, mimeType, base64Data, pageId } = req.body ?? {};
      const allowedMimes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']);
      if (!allowedMimes.has(String(mimeType))) {
        res.status(400).json({ error: 'Unsupported image MIME type. Allowed: PNG, JPEG, WEBP, SVG.' });
        return;
      }
      const raw = String(base64Data || '').replace(/^data:[^;]+;base64,/, '');
      const buf = Buffer.from(raw, 'base64');
      if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
        res.status(400).json({ error: 'Image must be between 1 byte and 5 MB' });
        return;
      }

      const extMap: Record<string, string> = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/webp': 'webp',
        'image/svg+xml': 'svg',
      };
      const ext = extMap[String(mimeType)];
      const mediaDir = path.resolve(process.cwd(), 'data', 'media');
      fs.mkdirSync(mediaDir, { recursive: true });
      const filename = `upload_${generateId()}.${ext}`;
      fs.writeFileSync(path.join(mediaDir, filename), buf);

      const db = getDb();
      const assetId = generateId('ast');
      const fileUrl = `/api/media/${filename}`;
      db.prepare(
        `INSERT INTO brand_assets (id, workspace_id, page_id, title, asset_type, mime_type, file_url)
         VALUES (?, ?, ?, ?, 'UPLOAD', ?, ?)`
      ).run(assetId, req.auth!.workspaceId, pageId || null, String(title || filename), String(mimeType), fileUrl);

      res.status(201).json({ id: assetId, fileUrl });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // ---- PUBLISHING LIFECYCLE & APPROVALS ----
  router.get('/content/:contentId/approvals', (req: AuthedRequest, res) => {
    const db = getDb();
    const content = db
      .prepare('SELECT id FROM generated_content WHERE id = ? AND workspace_id = ?')
      .get(String(req.params.contentId), req.auth!.workspaceId) as { id: string } | undefined;
    if (!content) {
      res.status(404).json({ error: 'Content not found' });
      return;
    }
    const approvals = db
      .prepare(
        `SELECT ca.id, ca.decision, ca.notes, ca.created_at, u.full_name as reviewer_name
         FROM content_approvals ca
         LEFT JOIN users u ON u.id = ca.reviewer_user_id
         WHERE ca.content_id = ? AND ca.workspace_id = ?
         ORDER BY ca.created_at ASC`
      )
      .all(String(req.params.contentId), req.auth!.workspaceId);
    res.json({ approvals });
  });

  router.post('/content/:contentId/approve', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    const { scheduledFor, notes } = req.body ?? {};
    const content = db
      .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
      .get(String(req.params.contentId), req.auth!.workspaceId) as Record<string, any> | undefined;
    if (!content) {
      res.status(404).json({ error: 'Content not found' });
      return;
    }

    const nextStatus = scheduledFor ? 'SCHEDULED' : 'APPROVED';
    db.prepare(
      `UPDATE generated_content
       SET lifecycle_status = ?, requires_approval = 0, scheduled_for = COALESCE(?, scheduled_for), updated_at = datetime('now')
       WHERE id = ?`
    ).run(nextStatus, scheduledFor || null, content.id);

    db.prepare(
      `INSERT INTO content_approvals (id, workspace_id, content_id, reviewer_user_id, decision, notes)
       VALUES (?, ?, ?, ?, 'APPROVED', ?)`
    ).run(generateId('apr'), req.auth!.workspaceId, content.id, req.auth!.userId, String(notes || 'Approved by operator'));

    recordLearningFeedback({
      workspaceId: req.auth!.workspaceId,
      pageId: content.page_id,
      feedbackType: 'POST_APPROVAL',
      referenceId: content.id,
      actorUserId: req.auth!.userId,
      extractedPreference: `Approved ${content.content_category} angle: "${String(content.headline).slice(0, 80)}"`,
    });

    logAuditEvent({
      workspaceId: req.auth!.workspaceId,
      actorUserId: req.auth!.userId,
      pageId: content.page_id,
      action: 'CONTENT_APPROVED',
      resourceType: 'generated_content',
      resourceId: content.id,
    });
    res.json({ status: nextStatus });
  });

  router.post('/content/:contentId/reject', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    const { notes } = req.body ?? {};
    const content = db
      .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
      .get(String(req.params.contentId), req.auth!.workspaceId) as Record<string, any> | undefined;
    if (!content) {
      res.status(404).json({ error: 'Content not found' });
      return;
    }
    db.prepare("UPDATE generated_content SET lifecycle_status = 'REJECTED', updated_at = datetime('now') WHERE id = ?").run(
      content.id
    );
    db.prepare(
      `INSERT INTO content_approvals (id, workspace_id, content_id, reviewer_user_id, decision, notes)
       VALUES (?, ?, ?, ?, 'REJECTED', ?)`
    ).run(generateId('apr'), req.auth!.workspaceId, content.id, req.auth!.userId, String(notes || 'Rejected'));

    recordLearningFeedback({
      workspaceId: req.auth!.workspaceId,
      pageId: content.page_id,
      feedbackType: 'POST_REJECTION',
      referenceId: content.id,
      actorUserId: req.auth!.userId,
      extractedPreference: `Avoid pattern rejected by operator (${String(notes || content.headline).slice(0, 120)})`,
    });
    res.json({ status: 'REJECTED' });
  });

  router.post('/content/:contentId/cancel', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    db.prepare(
      "UPDATE generated_content SET lifecycle_status = 'CANCELLED', updated_at = datetime('now') WHERE id = ? AND workspace_id = ?"
    ).run(String(req.params.contentId), req.auth!.workspaceId);
    res.json({ status: 'CANCELLED' });
  });

  router.post('/content/:contentId/schedule', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    const { scheduledFor } = req.body ?? {};
    if (!scheduledFor) {
      res.status(400).json({ error: 'scheduledFor ISO timestamp is required' });
      return;
    }
    const content = db
      .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
      .get(String(req.params.contentId), req.auth!.workspaceId) as Record<string, any> | undefined;
    if (!content) {
      res.status(404).json({ error: 'Content not found' });
      return;
    }
    db.prepare(
      `UPDATE generated_content
       SET lifecycle_status = 'SCHEDULED', scheduled_for = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(String(scheduledFor), content.id);
    res.json({ status: 'SCHEDULED', scheduledFor });
  });

  router.post('/content/:contentId/publish-now', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const content = db
        .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
        .get(String(req.params.contentId), req.auth!.workspaceId) as Record<string, any> | undefined;
      if (!content) {
        res.status(404).json({ error: 'Content not found' });
        return;
      }
      if (content.lifecycle_status === 'DRAFT' || content.lifecycle_status === 'REVIEW') {
        db.prepare("UPDATE generated_content SET lifecycle_status = 'APPROVED' WHERE id = ?").run(content.id);
      }
      const result = await publishPostToMetaOrSandbox({
        workspaceId: req.auth!.workspaceId,
        pageId: content.page_id,
        contentId: content.id,
        actorUserId: req.auth!.userId,
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/publishing/history', (req: AuthedRequest, res) => {
    const db = getDb();
    const posts = db
      .prepare(
        `SELECT pp.*, gc.headline, fp.page_name
         FROM published_posts pp
         JOIN generated_content gc ON gc.id = pp.content_id
         JOIN facebook_pages fp ON fp.id = pp.page_id
         WHERE pp.workspace_id = ?
         ORDER BY pp.created_at DESC LIMIT 100`
      )
      .all(req.auth!.workspaceId);
    res.json({ posts });
  });

  // ---- COMMUNITY INBOX ----
  router.get('/community/conversations', (req: AuthedRequest, res) => {
    const db = getDb();
    const pageId = req.query.pageId ? String(req.query.pageId) : null;
    const status = req.query.status ? String(req.query.status) : null;

    let sql = `
      SELECT c.*, fp.page_name
      FROM conversations c
      JOIN facebook_pages fp ON fp.id = c.page_id
      WHERE c.workspace_id = ?
    `;
    const args: string[] = [req.auth!.workspaceId];
    if (pageId) {
      sql += ' AND c.page_id = ?';
      args.push(pageId);
    }
    if (status) {
      sql += ' AND c.status = ?';
      args.push(status);
    }
    sql += ' ORDER BY c.last_message_at DESC LIMIT 50';

    const conversations = db.prepare(sql).all(...args) as Array<Record<string, any>>;
    const enriched = conversations.map((conv) => {
      const comments = db
        .prepare(
          `SELECT cm.*, ar.reply_text, ar.reply_mode, ar.status as ai_reply_status, ar.sent_at
           FROM comments cm
           LEFT JOIN ai_replies ar ON ar.comment_id = cm.id
           WHERE cm.conversation_id = ?
           ORDER BY cm.received_at ASC`
        )
        .all(conv.id);
      return { ...conv, messages: comments };
    });

    res.json({ conversations: enriched });
  });

  router.post('/community/simulate-comment', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const { pageId, authorName, message, threadId } = req.body ?? {};
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
      if (!message || String(message).trim().length === 0) {
        res.status(400).json({ error: 'Comment message is required' });
        return;
      }

      const db = getDb();
      const metaThreadId = String(threadId || `thread_${page.id}_${Date.now()}`);
      const convId = generateId('cnv');

      db.prepare(
        `INSERT INTO conversations (id, workspace_id, page_id, meta_thread_id, participant_name)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(page_id, meta_thread_id) DO UPDATE SET last_message_at = datetime('now')`
      ).run(convId, req.auth!.workspaceId, page.id, metaThreadId, String(authorName || 'Alex Rivera'));

      const conv = db
        .prepare('SELECT id FROM conversations WHERE page_id = ? AND meta_thread_id = ?')
        .get(page.id, metaThreadId) as { id: string };

      const commentId = generateId('cmt');
      const metaCommentId = `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      db.prepare(
        `INSERT INTO comments (id, workspace_id, page_id, conversation_id, meta_comment_id, author_name, message)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        commentId,
        req.auth!.workspaceId,
        page.id,
        conv.id,
        metaCommentId,
        String(authorName || 'Alex Rivera'),
        String(message).trim()
      );

      const result = await aiOrchestrator.processIncomingComment(
        req.auth!.workspaceId,
        page.id,
        commentId,
        req.auth!.userId
      );
      res.status(201).json({ commentId, conversationId: conv.id, result });
    } catch (err: any) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/community/comments/:commentId/reply', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const { replyText } = req.body ?? {};
      if (!replyText || String(replyText).trim().length === 0) {
        res.status(400).json({ error: 'Reply text is required' });
        return;
      }
      const db = getDb();
      const comment = db
        .prepare('SELECT * FROM comments WHERE id = ? AND workspace_id = ?')
        .get(String(req.params.commentId), req.auth!.workspaceId) as Record<string, any> | undefined;
      if (!comment) {
        res.status(404).json({ error: 'Comment not found' });
        return;
      }

      const existing = db.prepare('SELECT id FROM ai_replies WHERE comment_id = ?').get(comment.id);
      if (existing) {
        res.status(409).json({ error: 'A reply has already been sent for this comment' });
        return;
      }

      const dispatch = await dispatchMetaCommentReply({
        pageId: comment.page_id,
        metaCommentId: comment.meta_comment_id,
        message: String(replyText).trim(),
      });

      const replyId = generateId('rep');
      db.prepare(
        `INSERT INTO ai_replies (
          id, workspace_id, page_id, comment_id, conversation_id, reply_text,
          reply_mode, meta_reply_id, idempotency_key, status
        ) VALUES (?, ?, ?, ?, ?, ?, 'MANUAL_APPROVED', ?, ?, ?)`
      ).run(
        replyId,
        req.auth!.workspaceId,
        comment.page_id,
        comment.id,
        comment.conversation_id,
        String(replyText).trim(),
        dispatch.metaReplyId,
        `manual_reply_${comment.id}`,
        dispatch.mode === 'SANDBOX' ? 'SANDBOX_SENT' : 'SENT'
      );

      db.prepare("UPDATE comments SET reply_status = 'REPLIED' WHERE id = ?").run(comment.id);
      db.prepare("UPDATE conversations SET status = 'RESOLVED', last_message_at = datetime('now') WHERE id = ?").run(
        comment.conversation_id
      );

      recordLearningFeedback({
        workspaceId: req.auth!.workspaceId,
        pageId: comment.page_id,
        feedbackType: 'REPLY_CORRECTION',
        referenceId: comment.id,
        actorUserId: req.auth!.userId,
        originalExcerpt: comment.message.slice(0, 200),
        correctedExcerpt: String(replyText).trim().slice(0, 200),
        extractedPreference: `Human reply tone/answer guidance for ${comment.topic || 'customer inquiry'}`,
      });

      res.json({ replyId, dispatch });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/community/conversations/:conversationId/resolve', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    db.prepare("UPDATE conversations SET status = 'RESOLVED' WHERE id = ? AND workspace_id = ?").run(
      String(req.params.conversationId),
      req.auth!.workspaceId
    );
    res.json({ resolved: true });
  });

  // ---- LEAD INTELLIGENCE & CRM ----
  router.get('/leads', (req: AuthedRequest, res) => {
    const db = getDb();
    const pageId = req.query.pageId ? String(req.query.pageId) : null;
    const category = req.query.category ? String(req.query.category) : null;
    const status = req.query.status ? String(req.query.status) : null;
    const search = req.query.search ? String(req.query.search).toLowerCase() : null;

    let sql = `
      SELECT l.*, fp.page_name,
             gc.headline as attributed_headline,
             cmp.name as attributed_campaign_name
      FROM leads l
      JOIN facebook_pages fp ON fp.id = l.page_id
      LEFT JOIN generated_content gc ON gc.id = l.attributed_content_id
      LEFT JOIN campaigns cmp ON cmp.id = l.attributed_campaign_id
      WHERE l.workspace_id = ?
    `;
    const args: string[] = [req.auth!.workspaceId];
    if (pageId) {
      sql += ' AND l.page_id = ?';
      args.push(pageId);
    }
    if (category) {
      sql += ' AND l.lead_category = ?';
      args.push(category);
    }
    if (status) {
      sql += ' AND l.status = ?';
      args.push(status);
    }
    if (search) {
      sql += ' AND (LOWER(l.lead_name) LIKE ? OR LOWER(l.customer_interest) LIKE ?)';
      args.push(`%${search}%`, `%${search}%`);
    }
    sql += ' ORDER BY l.lead_score DESC, l.last_interaction_at DESC LIMIT 200';

    const leads = db.prepare(sql).all(...args);
    res.json({ leads, categories: LEAD_CATEGORIES });
  });

  router.post('/leads', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const { pageId, leadName, message, sourceChannel } = req.body ?? {};
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
      const result = await aiOrchestrator.classifyLead({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        pageId: page.id,
        authorName: String(leadName || 'Prospect'),
        message: String(message || 'Interested in services'),
        sourceChannel: sourceChannel || 'MANUAL',
      });
      res.status(201).json({ lead: result });
    } catch (err: any) {
      sendRouteError(res, err, 400);
    }
  });

  router.patch('/leads/:leadId', requireRole('editor'), (req: AuthedRequest, res) => {
    const db = getDb();
    const { status, leadCategory, priority, followUpNotes } = req.body ?? {};
    const lead = db
      .prepare('SELECT * FROM leads WHERE id = ? AND workspace_id = ?')
      .get(String(req.params.leadId), req.auth!.workspaceId) as Record<string, any> | undefined;
    if (!lead) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }

    db.prepare(
      `UPDATE leads SET
        status = COALESCE(?, status),
        lead_category = COALESCE(?, lead_category),
        priority = COALESCE(?, priority),
        follow_up_notes = COALESCE(?, follow_up_notes),
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(status ?? null, leadCategory ?? null, priority ?? null, followUpNotes ?? null, lead.id);

    db.prepare(
      `INSERT INTO lead_activities (id, lead_id, actor_user_id, activity_type, description)
       VALUES (?, ?, ?, 'MANUAL_UPDATE', ?)`
    ).run(generateId('lca'), lead.id, req.auth!.userId, `Updated status/notes (${status || lead.status})`);

    res.json({ updated: true });
  });

  router.get('/leads/export', (req: AuthedRequest, res) => {
    const db = getDb();
    const leads = db
      .prepare(
        `SELECT l.id, fp.page_name, l.lead_name, l.source_channel, l.lead_category, l.priority, l.status, l.customer_interest, l.follow_up_notes, l.last_interaction_at
         FROM leads l JOIN facebook_pages fp ON fp.id = l.page_id
         WHERE l.workspace_id = ? ORDER BY l.created_at DESC`
      )
      .all(req.auth!.workspaceId) as Array<Record<string, any>>;

    const headers = ['ID', 'Page', 'Lead Name', 'Channel', 'Category', 'Priority', 'Status', 'Interest', 'Notes', 'Last Interaction'];
    const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = [
      headers.join(','),
      ...leads.map((l) =>
        [
          l.id,
          l.page_name,
          l.lead_name,
          l.source_channel,
          l.lead_category,
          l.priority,
          l.status,
          l.customer_interest,
          l.follow_up_notes,
          l.last_interaction_at,
        ]
          .map(escapeCsv)
          .join(',')
      ),
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="meridian-leads.csv"');
    res.send(rows.join('\n'));
  });

  // ---- ANALYTICS & AI STRATEGY ----
  router.get('/analytics', (req: AuthedRequest, res) => {
    const db = getDb();
    const pageId = req.query.pageId ? String(req.query.pageId) : null;
    if (pageId) {
      assertPageInWorkspace(req.auth!.workspaceId, pageId);
      res.json(aiOrchestrator.getAnalytics(req.auth!.workspaceId, pageId));
      return;
    }

    const dailySeries = db
      .prepare(
        `SELECT metric_date, SUM(reach) as reach, SUM(impressions) as impressions, SUM(engagement) as engagement,
                SUM(reactions) as reactions, SUM(comments_count) as comments_count, SUM(shares) as shares,
                SUM(link_clicks) as link_clicks, SUM(follower_growth) as follower_growth
         FROM page_analytics WHERE workspace_id = ?
         GROUP BY metric_date ORDER BY metric_date ASC LIMIT 30`
      )
      .all(req.auth!.workspaceId) as Array<Record<string, any>>;

    const totals = dailySeries.reduce(
      (acc, r) => ({
        reach: acc.reach + (r.reach || 0),
        impressions: acc.impressions + (r.impressions || 0),
        engagement: acc.engagement + (r.engagement || 0),
        reactions: acc.reactions + (r.reactions || 0),
        comments: acc.comments + (r.comments_count || 0),
        shares: acc.shares + (r.shares || 0),
        linkClicks: acc.linkClicks + (r.link_clicks || 0),
        followerGrowth: acc.followerGrowth + (r.follower_growth || 0),
      }),
      { reach: 0, impressions: 0, engagement: 0, reactions: 0, comments: 0, shares: 0, linkClicks: 0, followerGrowth: 0 }
    );

    const categoryPerformance = db
      .prepare(
        `SELECT content_category as category, COUNT(*) as postCount, ROUND(AVG(word_count)) as avgWordCount
         FROM generated_content WHERE workspace_id = ?
         GROUP BY content_category`
      )
      .all(req.auth!.workspaceId);

    res.json({
      daysTracked: dailySeries.length,
      totals,
      engagementRate: totals.reach > 0 ? Number(((totals.engagement / totals.reach) * 100).toFixed(2)) : 0,
      dailySeries,
      categoryPerformance,
    });
  });

  router.get('/strategy/reports', (req: AuthedRequest, res) => {
    const db = getDb();
    const pageId = req.query.pageId ? String(req.query.pageId) : null;
    const reports = pageId
      ? db
          .prepare('SELECT sr.*, fp.page_name FROM ai_strategy_reports sr JOIN facebook_pages fp ON fp.id = sr.page_id WHERE sr.workspace_id = ? AND sr.page_id = ? ORDER BY sr.version DESC')
          .all(req.auth!.workspaceId, pageId)
      : db
          .prepare('SELECT sr.*, fp.page_name FROM ai_strategy_reports sr JOIN facebook_pages fp ON fp.id = sr.page_id WHERE sr.workspace_id = ? ORDER BY sr.created_at DESC LIMIT 30')
          .all(req.auth!.workspaceId);
    res.json({ reports });
  });

  router.post('/strategy/generate', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const { pageId } = req.body ?? {};
      const page = assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
      const report = await aiOrchestrator.generateWeeklyStrategy(
        req.auth!.workspaceId,
        page.id,
        req.auth!.userId
      );
      res.status(201).json({ report });
    } catch (err: any) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/strategy/reports/:reportId/apply', requireRole('admin'), (req: AuthedRequest, res) => {
    const db = getDb();
    const report = db
      .prepare('SELECT * FROM ai_strategy_reports WHERE id = ? AND workspace_id = ?')
      .get(String(req.params.reportId), req.auth!.workspaceId) as Record<string, any> | undefined;
    if (!report) {
      res.status(404).json({ error: 'Strategy report not found' });
      return;
    }

    const recommendations = parseJsonSafe<Array<{ area: string; proposedValue: string }>>(
      report.recommendations_json,
      []
    );
    const styleRec = recommendations.find((r) => r.area === 'writing_style');
    if (styleRec) {
      db.prepare('UPDATE page_intelligence_profiles SET preferred_writing_style = ? WHERE page_id = ?').run(
        styleRec.proposedValue,
        report.page_id
      );
    }

    db.prepare(
      "UPDATE ai_strategy_reports SET status = 'APPLIED', applied_by_user_id = ? WHERE id = ?"
    ).run(req.auth!.userId, report.id);

    logAuditEvent({
      workspaceId: req.auth!.workspaceId,
      actorUserId: req.auth!.userId,
      pageId: report.page_id,
      action: 'STRATEGY_REPORT_APPLIED',
      resourceType: 'ai_strategy_report',
      resourceId: report.id,
    });
    res.json({ status: 'APPLIED' });
  });

  router.post('/strategy/reports/:reportId/rollback', requireRole('admin'), (req: AuthedRequest, res) => {
    const db = getDb();
    const report = db
      .prepare('SELECT * FROM ai_strategy_reports WHERE id = ? AND workspace_id = ?')
      .get(String(req.params.reportId), req.auth!.workspaceId) as Record<string, any> | undefined;
    if (!report) {
      res.status(404).json({ error: 'Strategy report not found' });
      return;
    }
    const snapshot = parseJsonSafe<{ previousProfile?: { brandVoice?: string; postingFrequency?: number } }>(
      report.evidence_snapshot_json,
      {}
    );
    if (snapshot.previousProfile?.brandVoice) {
      db.prepare('UPDATE page_intelligence_profiles SET brand_voice = ?, posting_frequency_per_day = COALESCE(?, posting_frequency_per_day) WHERE page_id = ?').run(
        snapshot.previousProfile.brandVoice,
        snapshot.previousProfile.postingFrequency ?? null,
        report.page_id
      );
    }
    db.prepare("UPDATE ai_strategy_reports SET status = 'ROLLED_BACK' WHERE id = ?").run(report.id);
    logAuditEvent({
      workspaceId: req.auth!.workspaceId,
      actorUserId: req.auth!.userId,
      pageId: report.page_id,
      action: 'STRATEGY_REPORT_ROLLED_BACK',
      resourceType: 'ai_strategy_report',
      resourceId: report.id,
    });
    res.json({ status: 'ROLLED_BACK' });
  });

  // ---- AUTOMATION CENTER & BACKGROUND JOBS ----
  router.get('/automation/overview', (req: AuthedRequest, res) => {
    const db = getDb();
    const controls = db.prepare('SELECT * FROM system_controls WHERE workspace_id = ?').get(req.auth!.workspaceId);
    const jobs = db
      .prepare(
        `SELECT bj.*, fp.page_name
         FROM background_jobs bj
         LEFT JOIN facebook_pages fp ON fp.id = bj.page_id
         WHERE bj.workspace_id = ?
         ORDER BY bj.created_at DESC LIMIT 80`
      )
      .all(req.auth!.workspaceId);
    const rules = db
      .prepare('SELECT * FROM automation_rules WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(req.auth!.workspaceId);
    res.json({ controls, jobs, rules });
  });

  router.patch('/automation/controls', requireRole('admin'), (req: AuthedRequest, res) => {
    const db = getDb();
    const {
      emergencyShutdown,
      researchEnabled,
      autoPublishEnabled,
      autoReplyEnabled,
      leadProcessingEnabled,
      maxRepliesPerPagePerHour,
    } = req.body ?? {};

    db.prepare(
      `UPDATE system_controls SET
        emergency_shutdown = COALESCE(?, emergency_shutdown),
        research_enabled = COALESCE(?, research_enabled),
        auto_publish_enabled = COALESCE(?, auto_publish_enabled),
        auto_reply_enabled = COALESCE(?, auto_reply_enabled),
        lead_processing_enabled = COALESCE(?, lead_processing_enabled),
        max_replies_per_page_per_hour = COALESCE(?, max_replies_per_page_per_hour),
        updated_at = datetime('now')
       WHERE workspace_id = ?`
    ).run(
      emergencyShutdown === undefined ? null : emergencyShutdown ? 1 : 0,
      researchEnabled === undefined ? null : researchEnabled ? 1 : 0,
      autoPublishEnabled === undefined ? null : autoPublishEnabled ? 1 : 0,
      autoReplyEnabled === undefined ? null : autoReplyEnabled ? 1 : 0,
      leadProcessingEnabled === undefined ? null : leadProcessingEnabled ? 1 : 0,
      maxRepliesPerPagePerHour !== undefined ? Number(maxRepliesPerPagePerHour) : null,
      req.auth!.workspaceId
    );

    logAuditEvent({
      workspaceId: req.auth!.workspaceId,
      actorUserId: req.auth!.userId,
      action: 'AUTOMATION_CONTROLS_UPDATED',
      resourceType: 'system_controls',
      resourceId: req.auth!.workspaceId,
      details: req.body,
    });
    res.json({ updated: true });
  });

  router.post('/automation/jobs/enqueue', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const { pageId, jobType, payload } = req.body ?? {};
      if (pageId) assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
      const job = enqueueJob({
        workspaceId: req.auth!.workspaceId,
        pageId: pageId ? String(pageId) : null,
        jobType,
        payload: { ...(payload ?? {}), triggeredBy: req.auth!.userId },
      });
      res.status(201).json(job);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/automation/jobs/:jobId/cancel', requireRole('editor'), (req: AuthedRequest, res) => {
    const ok = cancelJob(req.auth!.workspaceId, String(req.params.jobId));
    res.json({ cancelled: ok });
  });

  router.post('/automation/jobs/:jobId/retry', requireRole('editor'), (req: AuthedRequest, res) => {
    const ok = retryJob(req.auth!.workspaceId, String(req.params.jobId));
    res.json({ retried: ok });
  });

  router.post('/automation/jobs/run-tick', requireRole('editor'), async (_req, res) => {
    const ran = await runWorkerTick();
    res.json({ processedJob: ran });
  });

  router.post('/automation/rules', requireRole('admin'), (req: AuthedRequest, res) => {
    const db = getDb();
    const { pageId, ruleName, ruleType, condition, action } = req.body ?? {};
    if (pageId) assertPageInWorkspace(req.auth!.workspaceId, String(pageId));
    const id = generateId('rul');
    db.prepare(
      `INSERT INTO automation_rules (id, workspace_id, page_id, rule_name, rule_type, condition_json, action_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.auth!.workspaceId,
      pageId || null,
      String(ruleName || 'Custom Automation Rule'),
      String(ruleType || 'APPROVAL_GUARD'),
      JSON.stringify(condition ?? {}),
      JSON.stringify(action ?? {})
    );
    res.status(201).json({ id });
  });

  // ---- INTEGRATION CENTER (OFFICIAL META OAUTH) ----
  router.get('/integrations/meta/status', (req: AuthedRequest, res) => {
    const db = getDb();
    const origin = `${req.protocol}://${req.get('host')}`;
    const config = getMetaConfigStatus(origin);
    const connections = listWorkspaceMetaConnections(req.auth!.workspaceId, req.auth!.userId);
    const webhooks = db
      .prepare('SELECT id, event_object, signature_valid, status, received_at, error_message FROM webhook_events ORDER BY received_at DESC LIMIT 20')
      .all();

    res.json({ config, connections, webhooks });
  });

  const handleBuildAuthUrl = (req: AuthedRequest, res: express.Response) => {
    try {
      const rawScopes = req.body?.scopes ?? req.query.scopes;
      const scopesParam = Array.isArray(rawScopes)
        ? rawScopes.map(String).filter(Boolean)
        : rawScopes
          ? String(rawScopes).split(',').filter(Boolean)
          : undefined;
      const authTypeRaw = req.body?.authType ?? req.query.authType;
      const authType = authTypeRaw === 'rerequest' ? 'rerequest' : 'standard';
      const reconnectConnectionId = req.body?.reconnectConnectionId ?? req.query.reconnectConnectionId;
      const includeBusinessManagement = Boolean(
        req.body?.includeBusinessManagement ?? req.query.includeBusinessManagement === 'true'
      );

      const origin = `${req.protocol}://${req.get('host')}`;
      const out = buildMetaOAuthUrl({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        scopes: scopesParam,
        authType,
        reconnectConnectionId: reconnectConnectionId ? String(reconnectConnectionId) : undefined,
        includeBusinessManagement,
        origin,
      });
      res.json(out);
    } catch (err: unknown) {
      if (err instanceof MetaOAuthError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          recoverableAction: err.recoverableAction,
          details: err.details,
        });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to build Meta OAuth URL' });
    }
  };

  router.get('/integrations/meta/auth-url', requireRole('editor'), handleBuildAuthUrl);
  router.post('/integrations/meta/auth-url', requireRole('editor'), handleBuildAuthUrl);

  router.get('/integrations/meta/connections/:connectionId/pages', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const catalog = getConnectionDiscoveredPages({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        role: req.auth!.role,
        connectionId: String(req.params.connectionId),
      });
      res.json(catalog);
    } catch (err: unknown) {
      if (err instanceof MetaOAuthError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          recoverableAction: err.recoverableAction,
        });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to load discovered Pages' });
    }
  });

  router.post(
    '/integrations/meta/connections/:connectionId/pages/connect',
    requireRole('editor'),
    (req: AuthedRequest, res) => {
      try {
        const { metaPageIds, connectAll } = req.body ?? {};
        const result = connectSelectedMetaPages({
          workspaceId: req.auth!.workspaceId,
          userId: req.auth!.userId,
          role: req.auth!.role,
          connectionId: String(req.params.connectionId),
          metaPageIds: Array.isArray(metaPageIds) ? metaPageIds.map(String) : undefined,
          connectAll: Boolean(connectAll),
        });
        res.json(result);
      } catch (err: unknown) {
        if (err instanceof MetaOAuthError) {
          res.status(err.httpStatus).json({
            error: err.message,
            code: err.code,
            recoverableAction: err.recoverableAction,
          });
          return;
        }
        res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to connect selected Pages' });
      }
    }
  );

  router.delete('/integrations/meta/connections/:connectionId', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const result = disconnectMetaConnection({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        role: req.auth!.role,
        connectionId: String(req.params.connectionId),
      });
      res.json(result);
    } catch (err: unknown) {
      if (err instanceof MetaOAuthError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          recoverableAction: err.recoverableAction,
        });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to disconnect account' });
    }
  });

  router.post('/integrations/meta/check-tokens', requireRole('editor'), async (req: AuthedRequest, res) => {
    const results = await checkConnectionsExpiry(req.auth!.workspaceId);
    res.json({ results });
  });

  // ---- SETTINGS, RBAC, AUDIT, BACKUP ----
  router.get('/settings/overview', (req: AuthedRequest, res) => {
    const db = getDb();
    const members = db
      .prepare(
        `SELECT u.id, u.email, u.full_name as fullName, wm.role, wm.created_at
         FROM workspace_members wm
         JOIN users u ON u.id = wm.user_id
         WHERE wm.workspace_id = ?`
      )
      .all(req.auth!.workspaceId);
    const notifications = db
      .prepare('SELECT * FROM notification_preferences WHERE workspace_id = ? AND user_id = ?')
      .get(req.auth!.workspaceId, req.auth!.userId);
    const auditLogs = db
      .prepare('SELECT * FROM audit_logs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(req.auth!.workspaceId);
    const aiUsage = db
      .prepare(
        `SELECT agent_name, model_name, COUNT(*) as calls, SUM(total_tokens) as totalTokens, ROUND(AVG(latency_ms)) as avgLatencyMs
         FROM ai_usage_records WHERE workspace_id = ?
         GROUP BY agent_name, model_name`
      )
      .all(req.auth!.workspaceId);
    res.json({ members, notifications, auditLogs, aiUsage });
  });

  router.patch('/settings/workspace', requireRole('admin'), (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const { name, timezone, sandboxMode, geminiModel, externalImageProviderUrl } = req.body ?? {};
      if (externalImageProviderUrl) {
        validateExternalUrl(String(externalImageProviderUrl));
      }
      const validatedModel = geminiModel ? validateSupportedGeminiModel(String(geminiModel)) : null;
      db.prepare(
        `UPDATE workspaces SET
          name = COALESCE(?, name),
          timezone = COALESCE(?, timezone),
          sandbox_mode = COALESCE(?, sandbox_mode),
          gemini_model = COALESCE(?, gemini_model),
          external_image_provider_url = COALESCE(?, external_image_provider_url),
          updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        name ?? null,
        timezone ?? null,
        sandboxMode === undefined ? null : sandboxMode ? 1 : 0,
        validatedModel,
        externalImageProviderUrl ?? null,
        req.auth!.workspaceId
      );
      res.json({ updated: true });
    } catch (err: unknown) {
      sendRouteError(res, err, 400);
    }
  });

  // ---- BYOK GEMINI PROVIDER SETTINGS & STATUS ----
  router.get('/settings/ai', (req: AuthedRequest, res) => {
    try {
      const overview = getAIProviderSettingsOverview({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        role: req.auth!.role,
      });
      res.json(overview);
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.put('/settings/ai/personal', (req: AuthedRequest, res) => {
    try {
      const { apiKey, selectedModel } = req.body ?? {};
      const config = upsertPersonalGeminiConfig({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        apiKey: apiKey !== undefined ? String(apiKey) : undefined,
        selectedModel: selectedModel !== undefined ? String(selectedModel) : undefined,
      });
      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        action: 'GEMINI_PERSONAL_KEY_UPDATED',
        resourceType: 'ai_provider_config',
        resourceId: config.id ?? undefined,
        details: { scope: 'personal', selectedModel: config.selectedModel, maskedKey: config.maskedKey },
      });
      res.json({
        config,
        aiStatus: getAIResolutionStatus(req.auth!.workspaceId, req.auth!.userId),
      });
    } catch (err: unknown) {
      sendRouteError(res, err, 400);
    }
  });

  router.post('/settings/ai/personal/test', async (req: AuthedRequest, res) => {
    try {
      const { apiKey, selectedModel } = req.body ?? {};
      const result = await testGeminiConnection({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        role: req.auth!.role,
        scope: 'personal',
        candidateApiKey: apiKey ? String(apiKey) : undefined,
        candidateModel: selectedModel ? String(selectedModel) : undefined,
      });
      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        action: 'GEMINI_PERSONAL_KEY_TESTED',
        resourceType: 'ai_provider_config',
        details: { scope: 'personal', status: result.status, ok: result.ok, model: result.model },
      });
      res.json({
        ...result,
        aiStatus: getAIResolutionStatus(req.auth!.workspaceId, req.auth!.userId),
      });
    } catch (err: unknown) {
      sendRouteError(res, err, 400);
    }
  });

  router.delete('/settings/ai/personal', (req: AuthedRequest, res) => {
    const removed = deletePersonalGeminiConfig(req.auth!.workspaceId, req.auth!.userId);
    if (removed) {
      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        action: 'GEMINI_PERSONAL_KEY_REMOVED',
        resourceType: 'ai_provider_config',
        details: { scope: 'personal' },
      });
    }
    res.json({
      removed,
      aiStatus: getAIResolutionStatus(req.auth!.workspaceId, req.auth!.userId),
    });
  });

  router.put('/settings/ai/workspace', requireRole('admin'), (req: AuthedRequest, res) => {
    try {
      const { apiKey, selectedModel, requireWorkspaceKey } = req.body ?? {};
      const result = upsertWorkspaceGeminiConfig({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        role: req.auth!.role,
        apiKey: apiKey !== undefined ? String(apiKey) : undefined,
        selectedModel: selectedModel !== undefined ? String(selectedModel) : undefined,
        requireWorkspaceKey: requireWorkspaceKey === undefined ? undefined : Boolean(requireWorkspaceKey),
      });
      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        action: 'GEMINI_WORKSPACE_KEY_UPDATED',
        resourceType: 'ai_provider_config',
        resourceId: result.config.id ?? undefined,
        details: {
          scope: 'workspace',
          selectedModel: result.config.selectedModel,
          maskedKey: result.config.maskedKey,
          requireWorkspaceKey: result.requireWorkspaceKey,
        },
      });
      res.json({
        ...result,
        aiStatus: getAIResolutionStatus(req.auth!.workspaceId, req.auth!.userId),
      });
    } catch (err: unknown) {
      sendRouteError(res, err, 400);
    }
  });

  router.post('/settings/ai/workspace/test', requireRole('admin'), async (req: AuthedRequest, res) => {
    try {
      const { apiKey, selectedModel } = req.body ?? {};
      const result = await testGeminiConnection({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        role: req.auth!.role,
        scope: 'workspace',
        candidateApiKey: apiKey ? String(apiKey) : undefined,
        candidateModel: selectedModel ? String(selectedModel) : undefined,
      });
      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        action: 'GEMINI_WORKSPACE_KEY_TESTED',
        resourceType: 'ai_provider_config',
        details: { scope: 'workspace', status: result.status, ok: result.ok, model: result.model },
      });
      res.json({
        ...result,
        aiStatus: getAIResolutionStatus(req.auth!.workspaceId, req.auth!.userId),
      });
    } catch (err: unknown) {
      sendRouteError(res, err, 400);
    }
  });

  router.delete('/settings/ai/workspace', requireRole('admin'), (req: AuthedRequest, res) => {
    try {
      const removed = deleteWorkspaceGeminiConfig({
        workspaceId: req.auth!.workspaceId,
        role: req.auth!.role,
      });
      if (removed) {
        logAuditEvent({
          workspaceId: req.auth!.workspaceId,
          actorUserId: req.auth!.userId,
          action: 'GEMINI_WORKSPACE_KEY_REMOVED',
          resourceType: 'ai_provider_config',
          details: { scope: 'workspace' },
        });
      }
      res.json({
        removed,
        aiStatus: getAIResolutionStatus(req.auth!.workspaceId, req.auth!.userId),
      });
    } catch (err: unknown) {
      sendRouteError(res, err, 403);
    }
  });

  router.patch('/settings/notifications', (req: AuthedRequest, res) => {
    const db = getDb();
    const {
      notifyApprovalNeeded,
      notifyPublishFailure,
      notifyEscalation,
      notifyHighIntentLead,
      notifyWeeklyStrategy,
      notifyTokenExpiry,
    } = req.body ?? {};

    db.prepare(
      `UPDATE notification_preferences SET
        notify_approval_needed = COALESCE(?, notify_approval_needed),
        notify_publish_failure = COALESCE(?, notify_publish_failure),
        notify_escalation = COALESCE(?, notify_escalation),
        notify_high_intent_lead = COALESCE(?, notify_high_intent_lead),
        notify_weekly_strategy = COALESCE(?, notify_weekly_strategy),
        notify_token_expiry = COALESCE(?, notify_token_expiry),
        updated_at = datetime('now')
       WHERE workspace_id = ? AND user_id = ?`
    ).run(
      notifyApprovalNeeded === undefined ? null : notifyApprovalNeeded ? 1 : 0,
      notifyPublishFailure === undefined ? null : notifyPublishFailure ? 1 : 0,
      notifyEscalation === undefined ? null : notifyEscalation ? 1 : 0,
      notifyHighIntentLead === undefined ? null : notifyHighIntentLead ? 1 : 0,
      notifyWeeklyStrategy === undefined ? null : notifyWeeklyStrategy ? 1 : 0,
      notifyTokenExpiry === undefined ? null : notifyTokenExpiry ? 1 : 0,
      req.auth!.workspaceId,
      req.auth!.userId
    );
    res.json({ updated: true });
  });

  router.post('/settings/members', requireRole('owner'), (req: AuthedRequest, res) => {
    try {
      const { email, fullName, password, role } = req.body ?? {};
      const validRoles: WorkspaceRole[] = ['admin', 'editor', 'viewer'];
      if (!email || !password || String(password).length < 8 || !validRoles.includes(role)) {
        res.status(400).json({ error: 'Valid email, 8+ char password, and role (admin|editor|viewer) are required' });
        return;
      }
      const db = getDb();
      const userId = generateId('usr');
      db.exec('BEGIN;');
      try {
        db.prepare('INSERT INTO users (id, email, full_name, password_hash) VALUES (?, ?, ?, ?)').run(
          userId,
          String(email).trim().toLowerCase(),
          String(fullName || email),
          hashPassword(String(password))
        );
        db.prepare('INSERT INTO workspace_members (id, workspace_id, user_id, role) VALUES (?, ?, ?, ?)').run(
          generateId('mem'),
          req.auth!.workspaceId,
          userId,
          role
        );
        db.prepare('INSERT INTO notification_preferences (id, workspace_id, user_id) VALUES (?, ?, ?)').run(
          generateId('prf'),
          req.auth!.workspaceId,
          userId
        );
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
      res.status(201).json({ userId, email, role });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/settings/backup', requireRole('owner'), (req: AuthedRequest, res) => {
    try {
      const backupFile = path.resolve(process.cwd(), 'data', `backup_${Date.now()}.db`);
      backupDatabase(backupFile);
      logAuditEvent({
        workspaceId: req.auth!.workspaceId,
        actorUserId: req.auth!.userId,
        action: 'DATABASE_BACKUP_EXPORTED',
        resourceType: 'database',
      });
      res.download(backupFile, 'meridian-backup.db', () => {
        if (fs.existsSync(backupFile)) fs.unlinkSync(backupFile);
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.use(createStage2Router());

  return router;
}
