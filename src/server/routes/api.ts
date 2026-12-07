import express from 'express';
import { randomUUID } from 'node:crypto';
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
import { MEDIA_DIR, ensureMediaDir } from '../mediaStore.ts';
import { aiOrchestrator } from '../ai/orchestrator.ts';
import { countWords } from '../ai/agents/contentAgent.ts';
import { generateWeeklyCalendar, buildAudienceSnapshot } from '../ai/calendarAndAudience.ts';
import { createBackup, listBackups, verifyBackup, restoreBackup, maybeAutoBackup } from '../services/backupService.ts';
import { recordActivity, markActivityRead, markAllActivitiesRead, dismissActivity } from '../services/activityService.ts';
import { generateDailyBriefing, listBriefings } from '../ai/dailyBriefing.ts';
import { buildGrowthForecast, listGrowthForecasts } from '../ai/growthPredictor.ts';
import { addListeningKeyword, removeListeningKeyword, listListeningKeywords, listListeningHits, runSocialListeningScan } from '../ai/socialListening.ts';
import { analyzeBrandProfile, applyBrandProfileProposal } from '../ai/brandBrain.ts';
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
  publishPostToMeta,
  refreshLivePageMetadataAndPermissions,
  sendMessengerReply,
  summarizeScopeCoverage,
  syncLivePageInsights,
} from '../meta/metaClient.ts';
import { cancelJob, enqueueJob, retryJob } from '../jobs/jobQueue.ts';
import { runWorkerTick } from '../jobs/worker.ts';
import { encryptSecret, generateId, hashPassword, validateExternalUrl } from '../security/crypto.ts';
import { LEAD_CATEGORIES, META_PERMISSION_SPECS, WorkspaceRole } from '../../shared/types.ts';
import { createStage2Router } from './stage2Api.ts';
import { checkAndIndexContentFreshness } from '../ai/stage2/knowledgeAndFreshness.ts';
import { recordLearningFeedback } from '../ai/stage2/learningAndAnalytics.ts';
import { checkDuplicateContent } from '../services/duplicateDetection.ts';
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
import {
  getLocalAIConfig,
  AppleFoundationProvider,
} from '../ai/foundationProvider.ts';
import { getAppleIntelligenceStatus } from '../ai/foundationClient.ts';
import { AGENT_NAMES } from '../../shared/types.ts';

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
      .prepare('SELECT id, name, slug, timezone, gemini_model as geminiModel, external_image_provider_url as externalImageProviderUrl FROM workspaces WHERE id = ?')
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

    // Top performing published posts (metrics from imported FB post insights when available)
    const topPosts = db
      .prepare(
        `SELECT pp.id, pp.published_at, pp.meta_post_id, pp.permalink_url, pp.content_id,
                gc.headline, gc.content_category, gc.page_id, fp.page_name,
                COALESCE(hp.likes_count,0) likes, COALESCE(hp.comments_count,0) comments,
                COALESCE(hp.shares_count,0) shares
         FROM published_posts pp
         JOIN facebook_pages fp ON fp.id = pp.page_id
         LEFT JOIN generated_content gc ON gc.id = pp.content_id
         LEFT JOIN facebook_page_historical_posts hp ON hp.meta_post_id = pp.meta_post_id AND hp.workspace_id = pp.workspace_id
         WHERE pp.workspace_id = ? AND pp.status = 'PUBLISHED'
         ORDER BY (COALESCE(hp.likes_count,0) + COALESCE(hp.comments_count,0)*3 + COALESCE(hp.shares_count,0)*5) DESC, pp.published_at DESC
         LIMIT 5`
      )
      .all(wid);

    // Upcoming scheduled posts — generated_content rows with a future scheduled_for
    const upcomingSchedule = db
      .prepare(
        `SELECT gc.id, gc.scheduled_for as scheduled_at, gc.content_category, gc.requires_approval,
                gc.lifecycle_status, gc.headline, fp.page_name, fp.id as page_id
         FROM generated_content gc
         JOIN facebook_pages fp ON fp.id = gc.page_id
         WHERE gc.workspace_id = ? AND gc.scheduled_for IS NOT NULL AND gc.scheduled_for > datetime('now')
           AND gc.lifecycle_status NOT IN ('PUBLISHED','CANCELLED','REJECTED')
         ORDER BY gc.scheduled_for ASC LIMIT 8`
      )
      .all(wid);

    // Detailed action items — unified work queue
    const pendingComments = db
      .prepare(
        `SELECT COUNT(*) as count FROM comments c
         JOIN facebook_pages fp ON fp.id = c.page_id
         WHERE c.workspace_id = ? AND (c.reply_status IS NULL OR c.reply_status != 'REPLIED')`
      )
      .get(wid) as { count: number };
    const newLeadsCount = db
      .prepare(
        `SELECT COUNT(*) as count FROM leads WHERE workspace_id = ? AND status = 'NEW'`
      )
      .get(wid) as { count: number };
    const failedJobsToday = db
      .prepare(
        `SELECT COUNT(*) as count FROM background_jobs WHERE workspace_id = ? AND status = 'FAILED'
           AND date(created_at) = date('now')`
      )
      .get(wid) as { count: number };
    const expiringTokens = db
      .prepare(
        `SELECT COUNT(*) as count FROM facebook_connections
         WHERE workspace_id = ? AND status = 'CONNECTED'
           AND token_expires_at IS NOT NULL
           AND datetime(token_expires_at) < datetime('now', '+7 days')`
      )
      .get(wid) as { count: number };

    // Deterministic marketing insights from real data only
    const insights: Array<{ type: string; text: string; severity: 'info' | 'warning' | 'critical' }> = [];
    const pubToday = Number((db.prepare(
      `SELECT COUNT(*) c FROM published_posts WHERE workspace_id = ? AND date(published_at) = date('now') AND status = 'PUBLISHED'`
    ).get(wid) as { c: number }).c);
    if (pubToday === 0) {
      insights.push({ type: 'attention', text: 'No posts published today — your content queue may need attention.', severity: 'warning' });
    } else {
      insights.push({ type: 'positive', text: `${pubToday} post${pubToday === 1 ? '' : 's'} published today across your Pages.`, severity: 'info' });
    }
    if (Number(awaitingApproval) > 0) {
      insights.push({ type: 'action', text: `${awaitingApproval} post${awaitingApproval === 1 ? '' : 's'} awaiting your approval in the queue.`, severity: 'warning' });
    }
    if (pendingComments.count > 0) {
      insights.push({ type: 'action', text: `${pendingComments.count} comment${pendingComments.count === 1 ? '' : 's'} awaiting a reply — unanswered comments reduce reach.`, severity: 'info' });
    }
    if (newLeadsCount.count > 0) {
      insights.push({ type: 'opportunity', text: `${newLeadsCount.count} new lead${newLeadsCount.count === 1 ? '' : 's'} detected — review them before they go cold.`, severity: 'info' });
    }
    if (failedJobsToday.count > 0) {
      insights.push({ type: 'problem', text: `${failedJobsToday.count} automation job${failedJobsToday.count === 1 ? '' : 's'} failed today — check the Automation Center.`, severity: 'critical' });
    }
    if (expiringTokens.count > 0) {
      insights.push({ type: 'problem', text: `${expiringTokens.count} Facebook connection${expiringTokens.count === 1 ? '' : 's'} expiring within 7 days — reconnect to avoid publishing interruptions.`, severity: 'critical' });
    }
    if (escalatedConversations.length > 0) {
      insights.push({ type: 'problem', text: `${escalatedConversations.length} conversation${escalatedConversations.length === 1 ? '' : 's'} escalated — human response required.`, severity: 'critical' });
    }
    // Trend insight from engagement series
    if (engagementSeries.length >= 4) {
      const recent = engagementSeries.slice(-3).reduce((s: number, r: any) => s + Number(r.engagement || 0), 0);
      const prior = engagementSeries.slice(0, -3).reduce((s: number, r: any) => s + Number(r.engagement || 0), 0);
      if (prior > 0 && recent > prior * 1.2) {
        insights.push({ type: 'positive', text: 'Engagement is trending up — your recent content is resonating with audiences.', severity: 'info' });
      } else if (prior > 0 && recent < prior * 0.7) {
        insights.push({ type: 'warning', text: 'Engagement is declining vs earlier period — review content strategy in the Lab.', severity: 'warning' });
      }
    }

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
      topPosts,
      upcomingSchedule,
      actionItems: {
        pendingComments: pendingComments.count,
        newLeads: newLeadsCount.count,
        failedJobsToday: failedJobsToday.count,
        expiringTokens: expiringTokens.count,
      },
      insights,
      generatedAt: new Date().toISOString(),
    });
  });

  // ---- MULTI-PAGE MANAGEMENT ----
  router.get('/pages', (req: AuthedRequest, res) => {
    const db = getDb();
    const pages = db
      .prepare(
        `SELECT fp.id, fp.workspace_id, fp.connection_id, fp.owner_user_id, fp.meta_page_id,
                fp.page_name, fp.category, fp.description, fp.picture_url, fp.followers_count,
                fp.granted_tasks_json, fp.connection_status, fp.health_score,
                fp.is_enabled, fp.auto_publish_enabled, fp.auto_reply_enabled,
                fp.research_enabled, fp.lead_capture_enabled, fp.emergency_paused,
                fp.engagement_comment_mode, fp.engagement_messenger_mode,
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
      const { autoPublishEnabled, autoReplyEnabled, researchEnabled, leadCaptureEnabled, emergencyPaused, isEnabled, autopilotEnabled, autopilotCapabilities, engagementCommentMode, engagementMessengerMode } = req.body ?? {};
      const db = getDb();
      const validMode = (v: any) => (v === undefined ? null : ['MANUAL', 'HYBRID', 'AUTOMATIC'].includes(String(v)) ? String(v) : undefined);
      const commentMode = validMode(engagementCommentMode);
      const messengerMode = validMode(engagementMessengerMode);
      if (engagementCommentMode !== undefined && commentMode === undefined) {
        res.status(400).json({ error: 'engagementCommentMode must be MANUAL, HYBRID, or AUTOMATIC' });
        return;
      }
      if (engagementMessengerMode !== undefined && messengerMode === undefined) {
        res.status(400).json({ error: 'engagementMessengerMode must be MANUAL, HYBRID, or AUTOMATIC' });
        return;
      }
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
          engagement_comment_mode = COALESCE(?, engagement_comment_mode),
          engagement_messenger_mode = COALESCE(?, engagement_messenger_mode),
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
        commentMode ?? null,
        messengerMode ?? null,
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
        businessDescription,
        productsServices,
        brandPersonality,
        forbiddenPhrases,
        preferredHashtags,
        competitorRefs,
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
          business_description = COALESCE(?, business_description),
          products_services_json = COALESCE(?, products_services_json),
          brand_personality = COALESCE(?, brand_personality),
          forbidden_phrases_json = COALESCE(?, forbidden_phrases_json),
          preferred_hashtags_json = COALESCE(?, preferred_hashtags_json),
          competitor_refs_json = COALESCE(?, competitor_refs_json),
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
        businessDescription ?? null,
        Array.isArray(productsServices) ? JSON.stringify(productsServices) : null,
        brandPersonality ?? null,
        Array.isArray(forbiddenPhrases) ? JSON.stringify(forbiddenPhrases) : null,
        Array.isArray(preferredHashtags) ? JSON.stringify(preferredHashtags) : null,
        Array.isArray(competitorRefs) ? JSON.stringify(competitorRefs) : null,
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

  // ---- Content Calendar (Phase B) ----
  router.get('/pages/:pageId/calendar', (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const days = Math.min(Number(req.query.days) || 14, 60);
      const from = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
      const to = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
      const page = db.prepare('SELECT id FROM facebook_pages WHERE id = ? AND workspace_id = ?')
        .get(req.params.pageId, req.auth!.workspaceId);
      if (!page) return res.status(404).json({ error: 'Page not found' });
      const entries = db.prepare(
        `SELECT * FROM content_calendar_entries
         WHERE page_id = ? AND entry_date >= ? AND entry_date <= ?
         ORDER BY entry_date ASC, created_at ASC`
      ).all(req.params.pageId, from, to);
      res.json({ entries });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/pages/:pageId/calendar', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const { entryDate, category, topic, objective, hook } = req.body ?? {};
      if (!entryDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(entryDate))) {
        return res.status(400).json({ error: 'entryDate (YYYY-MM-DD) required' });
      }
      const page = db.prepare('SELECT id FROM facebook_pages WHERE id = ? AND workspace_id = ?')
        .get(req.params.pageId, req.auth!.workspaceId);
      if (!page) return res.status(404).json({ error: 'Page not found' });
      const id = randomUUID();
      db.prepare(
        `INSERT INTO content_calendar_entries (id, workspace_id, page_id, entry_date, category, topic, objective, hook, status, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PLANNED', 'USER')`
      ).run(id, req.auth!.workspaceId, req.params.pageId, entryDate, String(category || 'educational'),
        String(topic || ''), String(objective || ''), String(hook || ''));
      res.status(201).json({ id });
    } catch (err: unknown) {
      sendRouteError(res, err, 400);
    }
  });

  router.patch('/calendar/:entryId', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const entry = db.prepare(
        `SELECT id FROM content_calendar_entries WHERE id = ? AND workspace_id = ?`
      ).get(req.params.entryId, req.auth!.workspaceId);
      if (!entry) return res.status(404).json({ error: 'Entry not found' });
      const { entryDate, category, topic, objective, hook, status } = req.body ?? {};
      const validStatus = ['PLANNED', 'APPROVED', 'PUBLISHED', 'SKIPPED', 'PAUSED'];
      db.prepare(
        `UPDATE content_calendar_entries SET
           entry_date = COALESCE(?, entry_date),
           category = COALESCE(?, category),
           topic = COALESCE(?, topic),
           objective = COALESCE(?, objective),
           hook = COALESCE(?, hook),
           status = COALESCE(?, status),
           updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        entryDate ?? null, category ?? null, topic ?? null, objective ?? null, hook ?? null,
        status && validStatus.includes(status) ? status : null,
        req.params.entryId
      );
      res.json({ ok: true });
    } catch (err: unknown) {
      sendRouteError(res, err, 400);
    }
  });

  router.post('/pages/:pageId/calendar/generate', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const { weekStart } = req.body ?? {};
      const ws = String(weekStart || new Date().toISOString().slice(0, 10));
      const count = await generateWeeklyCalendar(req.auth!.workspaceId, req.params.pageId, ws);
      res.json({ entries: count });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  // ---- Audience Intelligence (Phase B) ----
  router.get('/pages/:pageId/audience', (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const page = db.prepare('SELECT id FROM facebook_pages WHERE id = ? AND workspace_id = ?')
        .get(req.params.pageId, req.auth!.workspaceId);
      if (!page) return res.status(404).json({ error: 'Page not found' });
      const snapshots = db.prepare(
        `SELECT * FROM audience_snapshots WHERE page_id = ? ORDER BY created_at DESC LIMIT 12`
      ).all(req.params.pageId);
      res.json({ snapshots });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/pages/:pageId/audience/analyze', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const snapshotId = buildAudienceSnapshot(req.auth!.workspaceId, req.params.pageId);
      res.json({ snapshotId });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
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

  router.post('/research/sources/:sourceId/test', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const src = getDb()
        .prepare('SELECT id, url FROM research_sources WHERE id = ? AND workspace_id = ?')
        .get(String(req.params.sourceId), req.auth!.workspaceId) as { id: string; url: string | null } | undefined;
      if (!src) return res.status(404).json({ error: 'Source not found' });
      if (!src.url) return res.status(400).json({ error: 'Source has no URL to test' });
      validateExternalUrl(src.url);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const head = await fetch(src.url, { method: 'GET', redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': 'MeridianSocialAI/1.0' } });
        const contentType = head.headers.get('content-type') || '';
        const ok = head.ok && /xml|rss|atom|html|text|json/i.test(contentType);
        res.json({ ok, status: head.status, contentType, bytes: Number(head.headers.get('content-length') || 0) || null });
      } finally {
        clearTimeout(timer);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Feed test failed';
      res.status(200).json({ ok: false, error: msg });
    }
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
      SELECT gc.*, fp.page_name,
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
      ensureMediaDir();
      const filename = `upload_${generateId()}.${ext}`;
      fs.writeFileSync(path.join(MEDIA_DIR, filename), buf);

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
    // Duplicate guard at scheduling time
    const media = db.prepare('SELECT media_url FROM generated_media WHERE content_id = ? AND is_selected = 1 LIMIT 1').get(content.id) as { media_url?: string } | undefined;
    const dup = checkDuplicateContent({
      workspaceId: req.auth!.workspaceId,
      pageId: content.page_id,
      contentId: content.id,
      text: `${content.headline || ''} ${content.body_text || ''} ${parseJsonSafe<string[]>(content.hashtags_json, []).join(' ')}`,
      mediaUrl: media?.media_url ?? null,
      scheduledFor: String(scheduledFor),
      contentType: content.content_category || 'post',
    });
    if (dup.status === 'EXACT_DUPLICATE' || dup.status === 'SCHEDULED_DUPLICATE') {
      res.status(400).json({ error: `Content blocked: ${dup.reason}` });
      return;
    }
    if (dup.status === 'HIGHLY_SIMILAR' && dup.matchedPageId === content.page_id) {
      res.status(400).json({ error: `Content blocked: ${dup.reason}` });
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
      const result = await publishPostToMeta({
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

    // Single query for all messages across the returned conversations
    // (avoids N+1 — was one query per conversation).
    const convIds = conversations.map((c) => c.id);
    const messagesByConv = new Map<string, Array<Record<string, any>>>();
    if (convIds.length > 0) {
      const placeholders = convIds.map(() => '?').join(',');
      const allMessages = db
        .prepare(
          `SELECT cm.*, ar.reply_text, ar.reply_mode, ar.status as ai_reply_status, ar.sent_at
           FROM comments cm
           LEFT JOIN ai_replies ar ON ar.comment_id = cm.id
           WHERE cm.conversation_id IN (${placeholders})
           ORDER BY cm.received_at ASC`
        )
        .all(...convIds) as Array<Record<string, any>>;
      for (const m of allMessages) {
        const key = String(m.conversation_id);
        if (!messagesByConv.has(key)) messagesByConv.set(key, []);
        messagesByConv.get(key)!.push(m);
      }
    }

    const enriched = conversations.map((conv) => ({
      ...conv,
      messages: messagesByConv.get(String(conv.id)) ?? [],
    }));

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

      recordActivity({
        workspaceId: req.auth!.workspaceId,
        eventType: 'COMMENT_RECEIVED',
        source: 'facebook',
        pageId: page.id,
        relatedRecordId: commentId,
        title: `New comment on ${page.page_name}`,
        description: `${String(authorName || 'Customer')}: "${String(message).trim().slice(0, 140)}"`,
        actorName: String(authorName || ''),
        status: 'INFO',
        idempotencyKey: `comment_${metaCommentId}`,
      });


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

      // Messenger DMs reply via the Send API; comments via the comments edge.
      let dispatch: { metaReplyId: string | null; mode?: string };
      if (comment.channel === 'DM') {
        const conv = db
          .prepare('SELECT participant_meta_id FROM conversations WHERE id = ?')
          .get(comment.conversation_id) as { participant_meta_id?: string } | undefined;
        if (!conv?.participant_meta_id) {
          res.status(400).json({ error: 'Cannot reply: Messenger recipient ID missing for this thread' });
          return;
        }
        dispatch = await sendMessengerReply({
          pageId: comment.page_id,
          recipientPsid: conv.participant_meta_id,
          message: String(replyText).trim(),
        });
      } else {
        dispatch = await dispatchMetaCommentReply({
          pageId: comment.page_id,
          metaCommentId: comment.meta_comment_id,
          message: String(replyText).trim(),
        });
      }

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
        'SENT'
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
         WHERE l.workspace_id = ? ORDER BY l.created_at DESC LIMIT 5000`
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
  // ---- Automation Health (Phase F) ----
  router.get('/automation/health', (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
      const stuck = db.prepare(
        `SELECT id, job_type, page_id, attempts, locked_until, updated_at FROM background_jobs
         WHERE workspace_id = ? AND status = 'RUNNING'
           AND (locked_until IS NULL OR locked_until < ?)
         ORDER BY updated_at ASC LIMIT 20`
      ).all(req.auth!.workspaceId, now);
      const failures = db.prepare(
        `SELECT id, job_type, page_id, status, attempts, max_attempts, last_error, updated_at
         FROM background_jobs
         WHERE workspace_id = ? AND status IN ('FAILED', 'DEAD_LETTER')
         ORDER BY updated_at DESC LIMIT 20`
      ).all(req.auth!.workspaceId);
      const byType = db.prepare(
        `SELECT job_type, status, COUNT(*) AS n FROM background_jobs
         WHERE workspace_id = ? AND created_at >= datetime('now', '-24 hours')
         GROUP BY job_type, status`
      ).all(req.auth!.workspaceId);
      const nextRun = db.prepare(
        `SELECT job_type, MIN(run_after) AS next_run FROM background_jobs
         WHERE workspace_id = ? AND status IN ('PENDING', 'RETRY_PENDING')
         GROUP BY job_type ORDER BY next_run ASC LIMIT 10`
      ).all(req.auth!.workspaceId);
      res.json({ stuck, failures, byType, nextRun });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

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
    const scopeCoverage = summarizeScopeCoverage(connections);
    const webhooks = db
      .prepare('SELECT id, event_object, signature_valid, status, received_at, error_message FROM webhook_events ORDER BY received_at DESC LIMIT 20')
      .all();

    res.json({ config, connections, scopeCoverage, webhooks });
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
      const preferClassicAuth = Boolean(req.body?.preferClassicAuth ?? req.query.preferClassicAuth === 'true');

      const origin = `${req.protocol}://${req.get('host')}`;
      const out = buildMetaOAuthUrl({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        scopes: scopesParam,
        authType,
        reconnectConnectionId: reconnectConnectionId ? String(reconnectConnectionId) : undefined,
        includeBusinessManagement,
        preferClassicAuth,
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
      const { name, timezone, geminiModel, externalImageProviderUrl } = req.body ?? {};
      if (externalImageProviderUrl) {
        validateExternalUrl(String(externalImageProviderUrl));
      }
      const validatedModel = geminiModel ? validateSupportedGeminiModel(String(geminiModel)) : null;
      db.prepare(
        `UPDATE workspaces SET
          name = COALESCE(?, name),
          timezone = COALESCE(?, timezone),
          gemini_model = COALESCE(?, gemini_model),
          external_image_provider_url = COALESCE(?, external_image_provider_url),
          updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        name ?? null,
        timezone ?? null,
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

  // ---- APPLE INTELLIGENCE (ON-DEVICE) LOCAL AI ----
  router.get('/settings/local-ai', async (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const row = db
        .prepare('SELECT local_ai_enabled, local_ai_agents_json, local_ai_mode, local_ai_cloud_fallback FROM workspaces WHERE id = ?')
        .get(req.auth!.workspaceId) as
        | { local_ai_enabled?: number; local_ai_agents_json?: string; local_ai_mode?: string; local_ai_cloud_fallback?: number }
        | undefined;
      const status = await getAppleIntelligenceStatus();
      const config = getLocalAIConfig(req.auth!.workspaceId);
      res.json({
        enabled: Boolean(row?.local_ai_enabled),
        mode: row?.local_ai_mode === 'primary' ? 'primary' : 'selected',
        cloudFallback: row?.local_ai_cloud_fallback !== 0,
        agentNames: config.agentNames,
        availableAgents: AGENT_NAMES,
        appleIntelligence: status,
      });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.patch('/settings/local-ai', requireRole('admin'), (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const { enabled, agentNames, mode, cloudFallback } = req.body ?? {};
      const validNames = new Set<string>(AGENT_NAMES);
      const filtered = Array.isArray(agentNames)
        ? agentNames.filter((a) => typeof a === 'string' && validNames.has(a))
        : [];
      const localMode = mode === 'primary' ? 'primary' : 'selected';
      const fallback = cloudFallback === false ? 0 : 1;
      db.prepare(
        `UPDATE workspaces SET local_ai_enabled = ?, local_ai_agents_json = ?, local_ai_mode = ?, local_ai_cloud_fallback = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(enabled ? 1 : 0, JSON.stringify(filtered), localMode, fallback, req.auth!.workspaceId);
      res.json({ enabled: Boolean(enabled), mode: localMode, cloudFallback: fallback === 1, agentNames: filtered });
    } catch (err: unknown) {
      sendRouteError(res, err, 400);
    }
  });

  router.post('/settings/local-ai/test', async (req: AuthedRequest, res) => {
    try {
      const status = await getAppleIntelligenceStatus(true);
      if (!status.available) {
        res.status(503).json({
          ok: false,
          error: status.reason || 'Apple Intelligence is not available on this Mac',
        });
        return;
      }
      const provider = new AppleFoundationProvider();
      const result = await provider.generateStructured<string>({
        workspaceId: req.auth!.workspaceId,
        userId: req.auth!.userId,
        agentName: 'marketing_director',
        systemInstruction: 'You are a test.',
        prompt: 'Reply with exactly: ok',
        timeoutMs: 60_000,
      });
      res.json({ ok: true, model: result.modelUsed, sample: result.text });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(503).json({ ok: false, error: message });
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

  // ---- Growth Predictor (Phase D) ----
  router.get('/pages/:pageId/growth-forecast', (req: AuthedRequest, res) => {
    try {
      const history = listGrowthForecasts(req.auth!.workspaceId, req.params.pageId);
      res.json({ forecasts: history });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/pages/:pageId/growth-forecast', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const horizon = Number(req.body?.horizonDays) || 30;
      const forecast = buildGrowthForecast(req.auth!.workspaceId, req.params.pageId, horizon);
      res.json({ forecast });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  // ---- Social Listening (Phase D) ----
  router.get('/pages/:pageId/listening', (req: AuthedRequest, res) => {
    try {
      res.json({
        keywords: listListeningKeywords(req.auth!.workspaceId, req.params.pageId),
        hits: listListeningHits(req.auth!.workspaceId, req.params.pageId),
      });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/pages/:pageId/listening/keywords', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const id = addListeningKeyword(req.auth!.workspaceId, req.params.pageId, String(req.body?.keyword || ''));
      res.status(201).json({ id });
    } catch (err: unknown) {
      sendRouteError(res, err, 400);
    }
  });

  router.delete('/listening/keywords/:keywordId', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const ok = removeListeningKeyword(req.auth!.workspaceId, req.params.keywordId);
      res.status(ok ? 200 : 404).json({ ok });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/pages/:pageId/listening/scan', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const result = await runSocialListeningScan(req.auth!.workspaceId, req.params.pageId);
      res.json(result);
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  // ---- Brand Brain auto-learning (Phase 1) ----
  router.post('/pages/:pageId/brand-profile/analyze', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const proposal = await analyzeBrandProfile(req.auth!.workspaceId, req.params.pageId);
      res.json({ proposal });
    } catch (err: unknown) {
      sendRouteError(res, err, 400);
    }
  });

  router.post('/pages/:pageId/brand-profile/apply', requireRole('editor'), (req: AuthedRequest, res) => {
    try {
      const result = applyBrandProfileProposal(req.auth!.workspaceId, req.params.pageId);
      res.json(result);
    } catch (err: unknown) {
      sendRouteError(res, err, 400);
    }
  });

  // ---- Daily Briefing (Phase E) ----
  router.get('/briefings', (req: AuthedRequest, res) => {
    try {
      const pageId = typeof req.query.pageId === 'string' ? req.query.pageId : null;
      res.json({ briefings: listBriefings(req.auth!.workspaceId, pageId) });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/briefings/generate', requireRole('editor'), async (req: AuthedRequest, res) => {
    try {
      const pageId = typeof req.body?.pageId === 'string' ? req.body.pageId : null;
      const result = await generateDailyBriefing(req.auth!.workspaceId, pageId);
      res.json(result);
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  // ---- macOS Background & Startup settings ----
  router.get('/settings/macos', (req: AuthedRequest, res) => {
    try {
      const row = getDb()
        .prepare('SELECT start_in_background, native_notifications, quiet_hours_start, quiet_hours_end FROM workspaces WHERE id = ?')
        .get(req.auth!.workspaceId) as
        | { start_in_background?: number; native_notifications?: number; quiet_hours_start?: string | null; quiet_hours_end?: string | null }
        | undefined;
      res.json({
        startInBackground: Boolean(row?.start_in_background),
        nativeNotifications: row?.native_notifications !== 0,
        quietHoursStart: row?.quiet_hours_start || null,
        quietHoursEnd: row?.quiet_hours_end || null,
      });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.patch('/settings/macos', requireRole('admin'), (req: AuthedRequest, res) => {
    try {
      const { startInBackground, nativeNotifications, quietHoursStart, quietHoursEnd } = req.body ?? {};
      const timeOk = (v: unknown) => v === undefined || v === null || v === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v));
      if (!timeOk(quietHoursStart) || !timeOk(quietHoursEnd)) {
        return res.status(400).json({ error: 'quietHoursStart/End must be HH:MM or empty' });
      }
      getDb()
        .prepare(
          `UPDATE workspaces SET
             start_in_background = COALESCE(?, start_in_background),
             native_notifications = COALESCE(?, native_notifications),
             quiet_hours_start = COALESCE(?, quiet_hours_start),
             quiet_hours_end = COALESCE(?, quiet_hours_end),
             updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(
          startInBackground === undefined ? null : startInBackground ? 1 : 0,
          nativeNotifications === undefined ? null : nativeNotifications ? 1 : 0,
          quietHoursStart === undefined ? null : quietHoursStart || null,
          quietHoursEnd === undefined ? null : quietHoursEnd || null,
          req.auth!.workspaceId
        );
      res.json({ ok: true });
    } catch (err: unknown) {
      sendRouteError(res, err, 400);
    }
  });

  // ---- Unified Activity Center ----
  router.get('/activity', (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const wid = req.auth!.workspaceId;
      const type = req.query.type ? String(req.query.type) : null;
      const pageId = req.query.pageId ? String(req.query.pageId) : null;
      const unreadOnly = req.query.unread === '1';
      const includeDismissed = req.query.includeDismissed === '1';
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      let sql = `
        SELECT ae.*, fp.page_name
        FROM activity_events ae
        LEFT JOIN facebook_pages fp ON fp.id = ae.page_id
        WHERE ae.workspace_id = ?
      `;
      const args: Array<string | number> = [wid];
      if (type && type !== 'ALL') { sql += ' AND ae.event_type = ?'; args.push(type); }
      if (pageId) { sql += ' AND ae.page_id = ?'; args.push(pageId); }
      if (unreadOnly) { sql += ' AND ae.read_at IS NULL'; }
      if (!includeDismissed) { sql += ' AND ae.dismissed_at IS NULL'; }
      sql += ' ORDER BY ae.occurred_at DESC LIMIT ? OFFSET ?';
      args.push(limit, offset);

      const events = db.prepare(sql).all(...args);

      const unreadCount = (
        db.prepare(
          `SELECT COUNT(*) as c FROM activity_events
           WHERE workspace_id = ? AND read_at IS NULL AND dismissed_at IS NULL`
        ).get(wid) as { c: number }
      ).c;

      const todayCounts = db
        .prepare(
          `SELECT event_type, COUNT(*) as c FROM activity_events
           WHERE workspace_id = ? AND date(occurred_at) = date('now')
           GROUP BY event_type`
        )
        .all(wid) as Array<{ event_type: string; c: number }>;

      res.json({ events, unreadCount, todayCounts });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/activity/:id/read', (req: AuthedRequest, res) => {
    res.json({ ok: markActivityRead(req.auth!.workspaceId, String(req.params.id)) });
  });

  router.post('/activity/read-all', (req: AuthedRequest, res) => {
    res.json({ marked: markAllActivitiesRead(req.auth!.workspaceId) });
  });

  router.post('/activity/:id/dismiss', (req: AuthedRequest, res) => {
    res.json({ ok: dismissActivity(req.auth!.workspaceId, String(req.params.id)) });
  });

  // ---- Backup Manager (Phase F) ----
  router.get('/settings/backups', requireRole('owner'), (req: AuthedRequest, res) => {
    try {
      res.json({ backups: listBackups(req.auth!.workspaceId) });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/settings/backups', requireRole('owner'), (req: AuthedRequest, res) => {
    try {
      const backup = createBackup(req.auth!.workspaceId);
      res.status(201).json({ backup });
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/settings/backups/:id/verify', requireRole('owner'), (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const row = db.prepare(`SELECT file_path FROM backup_records WHERE id = ? AND workspace_id = ?`)
        .get(req.params.id, req.auth!.workspaceId) as { file_path: string } | undefined;
      if (!row) return res.status(404).json({ error: 'Backup not found' });
      const result = verifyBackup(row.file_path);
      db.prepare(`UPDATE backup_records SET integrity_ok = ? WHERE id = ?`).run(result.ok ? 1 : 0, req.params.id);
      res.json(result);
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
    }
  });

  router.post('/settings/backups/:id/restore', requireRole('owner'), (req: AuthedRequest, res) => {
    try {
      const result = restoreBackup(req.auth!.workspaceId, req.params.id);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err: unknown) {
      sendRouteError(res, err, 500);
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
