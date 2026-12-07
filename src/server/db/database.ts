import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;

export function getDbPath(): string {
  if (process.env.DB_PATH) return process.env.DB_PATH;
  return path.resolve(process.cwd(), 'data', 'meridian.db');
}

export function initDatabase(customPath?: string): DatabaseSync {
  const targetPath = customPath ?? getDbPath();
  if (dbInstance && currentDbPath === targetPath) {
    return dbInstance;
  }

  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  runMigrations(db);
  dbInstance = db;
  currentDbPath = targetPath;
  return db;
}

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    return initDatabase();
  }
  return dbInstance;
}

export function closeDatabase(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    currentDbPath = null;
  }
}

export function backupDatabase(destinationPath: string): string {
  const db = getDb();
  const resolvedDest = path.resolve(destinationPath);
  fs.mkdirSync(path.dirname(resolvedDest), { recursive: true });
  // Ensure WAL is checkpointed and safely write snapshot using VACUUM INTO
  const escaped = resolvedDest.replace(/'/g, "''");
  if (fs.existsSync(resolvedDest)) {
    fs.unlinkSync(resolvedDest);
  }
  db.exec(`VACUUM INTO '${escaped}';`);
  return resolvedDest;
}

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_29_table_platform_schema',
    sql: `
      -- 1. users
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        avatar_url TEXT,
        is_platform_admin INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 2. workspaces
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        timezone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
        gemini_model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
        external_image_provider_url TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 3. workspace_members
      CREATE TABLE IF NOT EXISTS workspace_members (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(workspace_id, user_id)
      );

      -- 4. facebook_connections
      CREATE TABLE IF NOT EXISTS facebook_connections (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        meta_user_id TEXT NOT NULL,
        meta_user_name TEXT NOT NULL,
        encrypted_user_token TEXT NOT NULL,
        token_type TEXT NOT NULL DEFAULT 'long_lived',
        token_expires_at TEXT,
        status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'REAUTH_REQUIRED', 'DISCONNECTED')),
        last_checked_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(workspace_id, meta_user_id)
      );

      -- 5. facebook_pages
      CREATE TABLE IF NOT EXISTS facebook_pages (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        connection_id TEXT REFERENCES facebook_connections(id) ON DELETE SET NULL,
        meta_page_id TEXT NOT NULL,
        page_name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'General',
        description TEXT DEFAULT '',
        picture_url TEXT,
        followers_count INTEGER NOT NULL DEFAULT 0,
        encrypted_page_token TEXT NOT NULL,
        connection_status TEXT NOT NULL DEFAULT 'CONNECTED' CHECK (connection_status IN ('CONNECTED', 'EXPIRING_SOON', 'TOKEN_EXPIRED', 'PERMISSION_WARNING', 'DISCONNECTED', 'PAUSED')),
        health_score INTEGER NOT NULL DEFAULT 100,
        auto_publish_enabled INTEGER NOT NULL DEFAULT 0,
        auto_reply_enabled INTEGER NOT NULL DEFAULT 1,
        research_enabled INTEGER NOT NULL DEFAULT 1,
        lead_capture_enabled INTEGER NOT NULL DEFAULT 1,
        emergency_paused INTEGER NOT NULL DEFAULT 0,
        last_synced_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(workspace_id, meta_page_id)
      );

      -- 6. page_permissions
      CREATE TABLE IF NOT EXISTS page_permissions (
        id TEXT PRIMARY KEY,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        scope TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('GRANTED', 'MISSING', 'DECLINED', 'REQUIRES_APP_REVIEW')),
        requires_app_review INTEGER NOT NULL DEFAULT 1,
        requires_business_verification INTEGER NOT NULL DEFAULT 0,
        checked_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(page_id, scope)
      );

      -- 7. page_intelligence_profiles
      CREATE TABLE IF NOT EXISTS page_intelligence_profiles (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL UNIQUE REFERENCES facebook_pages(id) ON DELETE CASCADE,
        niche TEXT NOT NULL DEFAULT '',
        audience_summary TEXT NOT NULL DEFAULT '',
        preferred_language TEXT NOT NULL DEFAULT 'English',
        preferred_writing_style TEXT NOT NULL DEFAULT 'Informative, conversational, authoritative',
        brand_voice TEXT NOT NULL DEFAULT 'Clear, trustworthy, practical',
        content_categories_json TEXT NOT NULL DEFAULT '["Industry News", "How-To Guides", "Expert Insights"]',
        topics_to_avoid_json TEXT NOT NULL DEFAULT '["Unverified rumors", "Partisan politics"]',
        posting_frequency_per_day INTEGER NOT NULL DEFAULT 2,
        target_word_count_min INTEGER NOT NULL DEFAULT 60,
        target_word_count_max INTEGER NOT NULL DEFAULT 140,
        historical_posts_summary TEXT NOT NULL DEFAULT '',
        successful_patterns_json TEXT NOT NULL DEFAULT '[]',
        automation_settings_json TEXT NOT NULL DEFAULT '{"requireApprovalForBreakingNews":true,"requireApprovalForSensitiveTopics":true,"minCredibilityScore":70,"minRelevanceScore":65}',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 8. page_brand_settings
      CREATE TABLE IF NOT EXISTS page_brand_settings (
        id TEXT PRIMARY KEY,
        page_id TEXT NOT NULL UNIQUE REFERENCES facebook_pages(id) ON DELETE CASCADE,
        primary_color TEXT NOT NULL DEFAULT '#06B6D4',
        secondary_color TEXT NOT NULL DEFAULT '#0F172A',
        accent_color TEXT NOT NULL DEFAULT '#14B8A6',
        default_aspect_ratio TEXT NOT NULL DEFAULT '16:9',
        template_style TEXT NOT NULL DEFAULT 'tech_horizon',
        logo_url TEXT,
        cta_style TEXT NOT NULL DEFAULT 'Conversational question or resource link',
        hashtag_limit INTEGER NOT NULL DEFAULT 4,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 9. research_sources
      CREATE TABLE IF NOT EXISTS research_sources (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        source_type TEXT NOT NULL CHECK (source_type IN ('RSS', 'NEWS_API', 'INDUSTRY_PUBLICATION', 'GOOGLE_SEARCH', 'META_INSIGHTS')),
        url TEXT,
        credibility_tier TEXT NOT NULL DEFAULT 'HIGH' CHECK (credibility_tier IN ('HIGH', 'MEDIUM', 'LOW')),
        is_active INTEGER NOT NULL DEFAULT 1,
        last_polled_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 10. research_topics
      CREATE TABLE IF NOT EXISTS research_topics (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'General',
        source_urls_json TEXT NOT NULL DEFAULT '[]',
        source_publication_dates_json TEXT NOT NULL DEFAULT '[]',
        credibility_status TEXT NOT NULL CHECK (credibility_status IN ('VERIFIED_FACT', 'DEVELOPING_STORY', 'UNVERIFIED_CLAIM')),
        suggested_angle TEXT NOT NULL DEFAULT '',
        content_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'DISCOVERED' CHECK (status IN ('DISCOVERED', 'SELECTED', 'DRAFTED', 'ARCHIVED')),
        researched_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(page_id, content_hash)
      );

      -- 11. topic_scores
      CREATE TABLE IF NOT EXISTS topic_scores (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL UNIQUE REFERENCES research_topics(id) ON DELETE CASCADE,
        page_relevance REAL NOT NULL DEFAULT 0,
        freshness REAL NOT NULL DEFAULT 0,
        audience_interest REAL NOT NULL DEFAULT 0,
        source_credibility REAL NOT NULL DEFAULT 0,
        trend_momentum REAL NOT NULL DEFAULT 0,
        engagement_potential REAL NOT NULL DEFAULT 0,
        content_originality REAL NOT NULL DEFAULT 0,
        composite_relevance_score REAL NOT NULL DEFAULT 0,
        composite_trend_score REAL NOT NULL DEFAULT 0,
        scored_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 12. generated_content
      CREATE TABLE IF NOT EXISTS generated_content (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        topic_id TEXT REFERENCES research_topics(id) ON DELETE SET NULL,
        headline TEXT NOT NULL,
        body_text TEXT NOT NULL,
        word_count INTEGER NOT NULL DEFAULT 0,
        short_caption TEXT NOT NULL DEFAULT '',
        hashtags_json TEXT NOT NULL DEFAULT '[]',
        call_to_action TEXT NOT NULL DEFAULT '',
        thumbnail_concept TEXT NOT NULL DEFAULT '',
        image_prompt TEXT NOT NULL DEFAULT '',
        source_references_json TEXT NOT NULL DEFAULT '[]',
        content_category TEXT NOT NULL DEFAULT 'General',
        recommended_publish_time TEXT,
        language TEXT NOT NULL DEFAULT 'English',
        tone TEXT NOT NULL DEFAULT 'Informative',
        confidence_score REAL NOT NULL DEFAULT 85,
        sensitivity_flags_json TEXT NOT NULL DEFAULT '[]',
        requires_approval INTEGER NOT NULL DEFAULT 1,
        approval_reason TEXT DEFAULT '',
        lifecycle_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
          lifecycle_status IN ('DRAFT','REVIEW','APPROVED','AUTO_APPROVED','SCHEDULED','PUBLISHING','PUBLISHED','FAILED','REJECTED','CANCELLED','RETRY_PENDING')
        ),
        scheduled_for TEXT,
        idempotency_key TEXT UNIQUE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 13. generated_media
      CREATE TABLE IF NOT EXISTS generated_media (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        content_id TEXT REFERENCES generated_content(id) ON DELETE CASCADE,
        provider TEXT NOT NULL CHECK (provider IN ('brand_template', 'gemini_image', 'external_provider', 'user_upload', 'stock_licensed')),
        aspect_ratio TEXT NOT NULL DEFAULT '16:9',
        media_url TEXT NOT NULL,
        prompt_used TEXT DEFAULT '',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        is_selected INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 14. content_approvals
      CREATE TABLE IF NOT EXISTS content_approvals (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        content_id TEXT NOT NULL REFERENCES generated_content(id) ON DELETE CASCADE,
        reviewer_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'AUTO_APPROVED', 'REJECTED', 'EDITED')),
        notes TEXT DEFAULT '',
        decided_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 15. publishing_schedules
      CREATE TABLE IF NOT EXISTS publishing_schedules (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        timezone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
        preferred_hours_json TEXT NOT NULL DEFAULT '[9, 13, 18]',
        active_days_json TEXT NOT NULL DEFAULT '[1,2,3,4,5,6,0]',
        max_posts_per_day INTEGER NOT NULL DEFAULT 2,
        min_hours_between_posts INTEGER NOT NULL DEFAULT 4,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(page_id)
      );

      -- 16. published_posts
      CREATE TABLE IF NOT EXISTS published_posts (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        content_id TEXT NOT NULL REFERENCES generated_content(id) ON DELETE CASCADE,
        meta_post_id TEXT,
        permalink_url TEXT,
        publish_mode TEXT NOT NULL CHECK (publish_mode IN ('LIVE_META')),
        status TEXT NOT NULL CHECK (status IN ('PUBLISHED', 'FAILED', 'RETRY_PENDING')),
        idempotency_key TEXT NOT NULL UNIQUE,
        attempts INTEGER NOT NULL DEFAULT 1,
        error_message TEXT,
        published_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 17. conversations
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        meta_thread_id TEXT NOT NULL,
        participant_name TEXT NOT NULL DEFAULT 'Facebook User',
        participant_meta_id TEXT,
        context_summary TEXT NOT NULL DEFAULT '',
        topic_tag TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ESCALATED', 'RESOLVED', 'PAUSED')),
        escalation_reason TEXT,
        last_message_at TEXT NOT NULL DEFAULT (datetime('now')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(page_id, meta_thread_id)
      );

      -- 18. comments
      CREATE TABLE IF NOT EXISTS comments (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        published_post_id TEXT REFERENCES published_posts(id) ON DELETE SET NULL,
        meta_comment_id TEXT NOT NULL,
        parent_meta_comment_id TEXT,
        author_name TEXT NOT NULL DEFAULT 'Facebook User',
        author_meta_id TEXT,
        message TEXT NOT NULL,
        intent TEXT DEFAULT '',
        sentiment TEXT DEFAULT 'neutral',
        language TEXT DEFAULT 'English',
        topic TEXT DEFAULT '',
        needs_reply INTEGER NOT NULL DEFAULT 1,
        is_buying_intent INTEGER NOT NULL DEFAULT 0,
        requires_human_escalation INTEGER NOT NULL DEFAULT 0,
        escalation_category TEXT,
        is_spam INTEGER NOT NULL DEFAULT 0,
        reply_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (reply_status IN ('PENDING', 'REPLIED', 'ESCALATED', 'IGNORED', 'SKIPPED_DUPLICATE')),
        received_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(page_id, meta_comment_id)
      );

      -- 19. ai_replies
      CREATE TABLE IF NOT EXISTS ai_replies (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        comment_id TEXT NOT NULL UNIQUE REFERENCES comments(id) ON DELETE CASCADE,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        reply_text TEXT NOT NULL,
        reply_mode TEXT NOT NULL CHECK (reply_mode IN ('AUTONOMOUS', 'MANUAL_APPROVED')),
        meta_reply_id TEXT,
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'SENT' CHECK (status IN ('SENT', 'FAILED', 'BLOCKED_SAFETY')),
        error_message TEXT,
        sent_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 20. leads
      CREATE TABLE IF NOT EXISTS leads (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
        lead_name TEXT NOT NULL,
        external_lead_ref TEXT,
        source_channel TEXT NOT NULL CHECK (source_channel IN ('COMMENT', 'MESSAGE', 'LEAD_AD', 'MANUAL')),
        customer_interest TEXT NOT NULL,
        lead_category TEXT NOT NULL CHECK (
          lead_category IN ('Interested','High intent','Price inquiry','Product inquiry','Service inquiry','Availability inquiry','Follow-up required','Converted','Not interested')
        ),
        priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('urgent', 'high', 'medium', 'low')),
        status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'CONTACTED', 'QUALIFIED', 'CONVERTED', 'ARCHIVED')),
        follow_up_notes TEXT DEFAULT '',
        last_interaction_at TEXT NOT NULL DEFAULT (datetime('now')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 21. lead_activities
      CREATE TABLE IF NOT EXISTS lead_activities (
        id TEXT PRIMARY KEY,
        lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
        actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        activity_type TEXT NOT NULL,
        description TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 22. page_analytics
      CREATE TABLE IF NOT EXISTS page_analytics (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        metric_date TEXT NOT NULL,
        reach INTEGER NOT NULL DEFAULT 0,
        impressions INTEGER NOT NULL DEFAULT 0,
        engagement INTEGER NOT NULL DEFAULT 0,
        reactions INTEGER NOT NULL DEFAULT 0,
        comments_count INTEGER NOT NULL DEFAULT 0,
        shares INTEGER NOT NULL DEFAULT 0,
        link_clicks INTEGER NOT NULL DEFAULT 0,
        followers_total INTEGER NOT NULL DEFAULT 0,
        follower_growth INTEGER NOT NULL DEFAULT 0,
        source_mode TEXT NOT NULL DEFAULT 'LIVE_META' CHECK (source_mode IN ('LIVE_META')),
        synced_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(page_id, metric_date)
      );

      -- 23. ai_strategy_reports
      CREATE TABLE IF NOT EXISTS ai_strategy_reports (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        executive_summary TEXT NOT NULL,
        best_topics_json TEXT NOT NULL DEFAULT '[]',
        poor_topics_json TEXT NOT NULL DEFAULT '[]',
        recommendations_json TEXT NOT NULL DEFAULT '[]',
        evidence_snapshot_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'APPLIED', 'ROLLED_BACK')),
        applied_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(page_id, version)
      );

      -- 24. automation_rules
      CREATE TABLE IF NOT EXISTS automation_rules (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE CASCADE,
        rule_name TEXT NOT NULL,
        rule_type TEXT NOT NULL CHECK (rule_type IN ('AUTO_PUBLISH', 'APPROVAL_GUARD', 'AUTO_REPLY', 'SPAM_FILTER', 'RATE_LIMIT', 'RESEARCH_CADENCE')),
        condition_json TEXT NOT NULL DEFAULT '{}',
        action_json TEXT NOT NULL DEFAULT '{}',
        is_enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 25. background_jobs
      CREATE TABLE IF NOT EXISTS background_jobs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE CASCADE,
        job_type TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT UNIQUE,
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
          status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'RETRY_PENDING', 'CANCELLED', 'DEAD_LETTER')
        ),
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        run_after TEXT NOT NULL DEFAULT (datetime('now')),
        locked_by TEXT,
        locked_until TEXT,
        last_error TEXT,
        result_json TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 26. webhook_events
      CREATE TABLE IF NOT EXISTS webhook_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE SET NULL,
        event_object TEXT NOT NULL,
        signature_valid INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('RECEIVED', 'PROCESSED', 'FAILED', 'REJECTED')),
        error_message TEXT,
        received_at TEXT NOT NULL DEFAULT (datetime('now')),
        processed_at TEXT
      );

      -- 27. audit_logs
      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE SET NULL,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        ip_address TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 28. ai_usage_records
      CREATE TABLE IF NOT EXISTS ai_usage_records (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE SET NULL,
        agent_name TEXT NOT NULL,
        model_name TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'ERROR', 'FALLBACK')),
        error_code TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 29. notification_preferences
      CREATE TABLE IF NOT EXISTS notification_preferences (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        notify_approval_needed INTEGER NOT NULL DEFAULT 1,
        notify_publish_failure INTEGER NOT NULL DEFAULT 1,
        notify_escalation INTEGER NOT NULL DEFAULT 1,
        notify_high_intent_lead INTEGER NOT NULL DEFAULT 1,
        notify_weekly_strategy INTEGER NOT NULL DEFAULT 1,
        notify_token_expiry INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(workspace_id, user_id)
      );

      -- Auxiliary tables for Emergency Kill Switches & Brand Assets
      CREATE TABLE IF NOT EXISTS system_controls (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
        emergency_shutdown INTEGER NOT NULL DEFAULT 0,
        research_enabled INTEGER NOT NULL DEFAULT 1,
        auto_publish_enabled INTEGER NOT NULL DEFAULT 1,
        auto_reply_enabled INTEGER NOT NULL DEFAULT 1,
        lead_processing_enabled INTEGER NOT NULL DEFAULT 1,
        max_replies_per_page_per_hour INTEGER NOT NULL DEFAULT 20,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS brand_assets (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        asset_type TEXT NOT NULL CHECK (asset_type IN ('UPLOAD', 'STOCK', 'TEMPLATE_BACKDROP')),
        mime_type TEXT NOT NULL,
        file_url TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Indexes for multi-tenant isolation & fast queries
      CREATE INDEX IF NOT EXISTS idx_pages_workspace ON facebook_pages(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_topics_page_status ON research_topics(page_id, status);
      CREATE INDEX IF NOT EXISTS idx_content_page_lifecycle ON generated_content(page_id, lifecycle_status);
      CREATE INDEX IF NOT EXISTS idx_content_scheduled ON generated_content(lifecycle_status, scheduled_for);
      CREATE INDEX IF NOT EXISTS idx_comments_page_status ON comments(page_id, reply_status);
      CREATE INDEX IF NOT EXISTS idx_leads_workspace_category ON leads(workspace_id, lead_category, status);
      CREATE INDEX IF NOT EXISTS idx_analytics_page_date ON page_analytics(page_id, metric_date);
      CREATE INDEX IF NOT EXISTS idx_jobs_status_run_after ON background_jobs(status, run_after);
      CREATE INDEX IF NOT EXISTS idx_audit_workspace_created ON audit_logs(workspace_id, created_at);
    `,
  },
  {
    version: 2,
    name: 'stage2_advanced_intelligence_schema',
    sql: `
      -- 30. director_threads
      CREATE TABLE IF NOT EXISTS director_threads (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        title TEXT NOT NULL DEFAULT 'Marketing Operations Session',
        scope_page_id TEXT REFERENCES facebook_pages(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 31. director_messages
      CREATE TABLE IF NOT EXISTS director_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES director_threads(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        message_text TEXT NOT NULL,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        recommended_actions_json TEXT NOT NULL DEFAULT '[]',
        executed_actions_json TEXT NOT NULL DEFAULT '[]',
        uncertainty_note TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 32. proactive_notifications
      CREATE TABLE IF NOT EXISTS proactive_notifications (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE CASCADE,
        alert_type TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
        title TEXT NOT NULL,
        what_happened TEXT NOT NULL,
        why_it_matters TEXT NOT NULL,
        supporting_evidence TEXT NOT NULL DEFAULT '',
        recommended_action TEXT NOT NULL,
        action_payload_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SNOOZED', 'DISMISSED', 'RESOLVED', 'EXECUTED')),
        snoozed_until TEXT,
        dedupe_key TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(workspace_id, dedupe_key)
      );

      -- 33. page_knowledge_items
      CREATE TABLE IF NOT EXISTS page_knowledge_items (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        category TEXT NOT NULL CHECK (category IN ('brand_guideline','product','service','pricing','hours','contact','faq','policy','delivery','promotion')),
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        source_reference TEXT DEFAULT '',
        is_verified INTEGER NOT NULL DEFAULT 1,
        version INTEGER NOT NULL DEFAULT 1,
        previous_version_id TEXT,
        expires_at TEXT,
        created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 34. content_freshness_index
      CREATE TABLE IF NOT EXISTS content_freshness_index (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        content_id TEXT NOT NULL REFERENCES generated_content(id) ON DELETE CASCADE,
        normalized_tokens_json TEXT NOT NULL DEFAULT '[]',
        max_similarity_score REAL NOT NULL DEFAULT 0,
        similar_content_id TEXT REFERENCES generated_content(id) ON DELETE SET NULL,
        similar_page_id TEXT REFERENCES facebook_pages(id) ON DELETE SET NULL,
        freshness_warning TEXT DEFAULT '',
        checked_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(content_id)
      );

      -- 35. audience_questions
      CREATE TABLE IF NOT EXISTS audience_questions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        question_text TEXT NOT NULL,
        question_type TEXT NOT NULL CHECK (question_type IN ('FAQ', 'OBJECTION', 'PRODUCT_INQUIRY', 'COMPLAINT_THEME', 'FEATURE_REQUEST')),
        frequency_count INTEGER NOT NULL DEFAULT 1,
        sample_comment_ids_json TEXT NOT NULL DEFAULT '[]',
        suggested_post_angle TEXT DEFAULT '',
        drafted_content_id TEXT REFERENCES generated_content(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ADDRESSED', 'ARCHIVED')),
        last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 36. campaigns
      CREATE TABLE IF NOT EXISTS campaigns (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        objective TEXT NOT NULL,
        target_audience TEXT NOT NULL,
        key_themes_json TEXT NOT NULL DEFAULT '[]',
        schedule_plan_json TEXT NOT NULL DEFAULT '[]',
        creative_concepts_json TEXT NOT NULL DEFAULT '[]',
        cta_strategy TEXT NOT NULL DEFAULT '',
        lead_capture_plan TEXT NOT NULL DEFAULT '',
        success_metrics_json TEXT NOT NULL DEFAULT '[]',
        budget_note TEXT DEFAULT 'Organic + optional boosted reach (manual approval required)',
        status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED', 'ARCHIVED')),
        start_date TEXT,
        end_date TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 37. campaign_recommendations
      CREATE TABLE IF NOT EXISTS campaign_recommendations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        recommendation_type TEXT NOT NULL,
        rationale TEXT NOT NULL,
        proposed_change TEXT NOT NULL,
        requires_approval INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'APPLIED', 'DISMISSED')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 38. competitors
      CREATE TABLE IF NOT EXISTS competitors (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        competitor_name TEXT NOT NULL,
        facebook_url TEXT DEFAULT '',
        niche TEXT DEFAULT '',
        public_notes TEXT DEFAULT '',
        observed_themes_json TEXT NOT NULL DEFAULT '[]',
        last_analyzed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 39. competitor_reports
      CREATE TABLE IF NOT EXISTS competitor_reports (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        summary TEXT NOT NULL,
        content_gaps_json TEXT NOT NULL DEFAULT '[]',
        differentiation_ideas_json TEXT NOT NULL DEFAULT '[]',
        opportunity_score REAL NOT NULL DEFAULT 0,
        data_caveat TEXT NOT NULL DEFAULT 'Based strictly on observable public positioning and user-supplied competitor notes; private competitor reach/revenue metrics are not accessible.',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 40. content_experiments
      CREATE TABLE IF NOT EXISTS content_experiments (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        hypothesis TEXT NOT NULL,
        variable_tested TEXT NOT NULL,
        target_metric TEXT NOT NULL,
        variant_a_json TEXT NOT NULL DEFAULT '{}',
        variant_b_json TEXT NOT NULL DEFAULT '{}',
        variant_a_content_id TEXT REFERENCES generated_content(id) ON DELETE SET NULL,
        variant_b_content_id TEXT REFERENCES generated_content(id) ON DELETE SET NULL,
        duration_days INTEGER NOT NULL DEFAULT 7,
        min_sample_size INTEGER NOT NULL DEFAULT 500,
        current_sample_a INTEGER NOT NULL DEFAULT 0,
        current_sample_b INTEGER NOT NULL DEFAULT 0,
        winner_variant TEXT,
        confidence_note TEXT DEFAULT 'Insufficient sample size for statistical conclusion yet.',
        status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'RUNNING', 'COMPLETED', 'CANCELLED')),
        started_at TEXT,
        ended_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 41. learning_feedback
      CREATE TABLE IF NOT EXISTS learning_feedback (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        feedback_type TEXT NOT NULL CHECK (feedback_type IN ('POST_EDIT', 'POST_APPROVAL', 'POST_REJECTION', 'REPLY_CORRECTION', 'CAMPAIGN_OUTCOME')),
        reference_id TEXT,
        actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        original_excerpt TEXT DEFAULT '',
        corrected_excerpt TEXT DEFAULT '',
        extracted_preference TEXT NOT NULL,
        applied_to_profile INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 42. recommendation_tracking
      CREATE TABLE IF NOT EXISTS recommendation_tracking (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE CASCADE,
        source_type TEXT NOT NULL,
        source_id TEXT,
        recommendation_text TEXT NOT NULL,
        supporting_evidence TEXT NOT NULL,
        user_decision TEXT NOT NULL DEFAULT 'PENDING' CHECK (user_decision IN ('PENDING', 'ACCEPTED', 'REJECTED', 'DEFERRED')),
        execution_status TEXT NOT NULL DEFAULT 'NOT_STARTED' CHECK (execution_status IN ('NOT_STARTED', 'EXECUTED', 'ROLLED_BACK')),
        baseline_metric REAL DEFAULT 0,
        measured_outcome_metric REAL,
        outcome_notes TEXT DEFAULT '',
        decided_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 43. business_opportunities
      CREATE TABLE IF NOT EXISTS business_opportunities (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        opportunity_type TEXT NOT NULL,
        title TEXT NOT NULL,
        evidence_summary TEXT NOT NULL,
        suggested_offer_or_post TEXT NOT NULL,
        confidence_score REAL NOT NULL DEFAULT 70,
        status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACTED_ON', 'DISMISSED')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 44. automation_workflows
      CREATE TABLE IF NOT EXISTS automation_workflows (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        trigger_type TEXT NOT NULL,
        conditions_json TEXT NOT NULL DEFAULT '[]',
        ai_analysis_prompt TEXT DEFAULT '',
        requires_approval INTEGER NOT NULL DEFAULT 1,
        action_type TEXT NOT NULL,
        action_config_json TEXT NOT NULL DEFAULT '{}',
        is_enabled INTEGER NOT NULL DEFAULT 1,
        max_executions_per_day INTEGER NOT NULL DEFAULT 10,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 45. automation_runs
      CREATE TABLE IF NOT EXISTS automation_runs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        workflow_id TEXT NOT NULL REFERENCES automation_workflows(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE SET NULL,
        is_dry_run INTEGER NOT NULL DEFAULT 0,
        trigger_payload_json TEXT NOT NULL DEFAULT '{}',
        condition_matched INTEGER NOT NULL DEFAULT 0,
        ai_analysis_output TEXT DEFAULT '',
        action_taken TEXT DEFAULT '',
        status TEXT NOT NULL CHECK (status IN ('EXECUTED', 'DRY_RUN_MATCHED', 'DRY_RUN_SKIPPED', 'AWAITING_APPROVAL', 'BLOCKED_LOOP_GUARD', 'FAILED')),
        chain_depth INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 46. ai_budgets
      CREATE TABLE IF NOT EXISTS ai_budgets (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
        daily_token_limit INTEGER NOT NULL DEFAULT 250000,
        monthly_token_limit INTEGER NOT NULL DEFAULT 5000000,
        per_page_daily_token_limit INTEGER NOT NULL DEFAULT 80000,
        warning_threshold_pct INTEGER NOT NULL DEFAULT 80,
        enforce_hard_cap INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Additive Stage 2 columns on existing tables
      ALTER TABLE leads ADD COLUMN lead_score INTEGER NOT NULL DEFAULT 50;
      ALTER TABLE leads ADD COLUMN attribution_type TEXT NOT NULL DEFAULT 'NONE';
      ALTER TABLE leads ADD COLUMN attributed_content_id TEXT;
      ALTER TABLE leads ADD COLUMN attributed_campaign_id TEXT;
      ALTER TABLE leads ADD COLUMN contact_attempts INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE leads ADD COLUMN next_follow_up_at TEXT;
      ALTER TABLE leads ADD COLUMN suggested_follow_up_message TEXT DEFAULT '';

      ALTER TABLE webhook_events ADD COLUMN payload_hash TEXT;

      ALTER TABLE page_intelligence_profiles ADD COLUMN preferred_region TEXT NOT NULL DEFAULT 'Global';
      ALTER TABLE page_intelligence_profiles ADD COLUMN cultural_notes TEXT NOT NULL DEFAULT '';

      CREATE INDEX IF NOT EXISTS idx_notifications_ws_status ON proactive_notifications(workspace_id, status);
      CREATE INDEX IF NOT EXISTS idx_knowledge_page_cat ON page_knowledge_items(page_id, category);
      CREATE INDEX IF NOT EXISTS idx_webhook_payload_hash ON webhook_events(payload_hash, received_at);
      CREATE INDEX IF NOT EXISTS idx_leads_score ON leads(workspace_id, lead_score DESC);
      CREATE INDEX IF NOT EXISTS idx_experiments_page_status ON content_experiments(page_id, status);
    `,
  },
  {
    version: 3,
    name: 'byok_gemini_provider_configs',
    sql: `
      -- 47. ai_provider_configs (encrypted user/workspace BYOK Gemini credentials)
      CREATE TABLE IF NOT EXISTS ai_provider_configs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        scope TEXT NOT NULL CHECK (scope IN ('personal', 'workspace')),
        provider TEXT NOT NULL DEFAULT 'gemini' CHECK (provider IN ('gemini')),
        encrypted_api_key TEXT NOT NULL,
        masked_key TEXT NOT NULL,
        selected_model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
        connection_status TEXT NOT NULL DEFAULT 'NOT_CONFIGURED' CHECK (
          connection_status IN ('NOT_CONFIGURED', 'CONNECTED', 'INVALID_KEY', 'QUOTA_EXCEEDED', 'PROVIDER_UNAVAILABLE', 'AUTH_ERROR', 'MODEL_UNAVAILABLE')
        ),
        last_error_message TEXT DEFAULT '',
        last_verified_at TEXT,
        created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_cfg_workspace_unique
        ON ai_provider_configs(workspace_id, provider)
        WHERE scope = 'workspace';

      CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_cfg_personal_unique
        ON ai_provider_configs(workspace_id, user_id, provider)
        WHERE scope = 'personal' AND user_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_ai_cfg_ws_scope
        ON ai_provider_configs(workspace_id, scope, user_id);

      -- Workspace-level BYOK policy control
      ALTER TABLE workspaces ADD COLUMN require_workspace_key INTEGER NOT NULL DEFAULT 0;

      -- Additive BYOK attribution & estimated cost columns on ai_usage_records
      ALTER TABLE ai_usage_records ADD COLUMN user_id TEXT;
      ALTER TABLE ai_usage_records ADD COLUMN key_scope TEXT;
      ALTER TABLE ai_usage_records ADD COLUMN config_id TEXT;
      ALTER TABLE ai_usage_records ADD COLUMN correlation_id TEXT;
      ALTER TABLE ai_usage_records ADD COLUMN estimated_cost_usd REAL NOT NULL DEFAULT 0;

      CREATE INDEX IF NOT EXISTS idx_ai_usage_ws_created ON ai_usage_records(workspace_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_ai_usage_user ON ai_usage_records(workspace_id, user_id, created_at);
    `,
  },
  {
    version: 4,
    name: 'meta_one_click_oauth_and_page_selection',
    sql: `
      -- 48. oauth_states (single-use CSRF-bound state storage for official Meta OAuth)
      CREATE TABLE IF NOT EXISTS oauth_states (
        state TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        requested_scopes_json TEXT NOT NULL DEFAULT '[]',
        auth_type TEXT NOT NULL DEFAULT 'standard',
        reconnect_connection_id TEXT,
        redirect_uri TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- 49. discovered_meta_pages (encrypted catalog of authorized Meta Pages awaiting/supporting selection)
      CREATE TABLE IF NOT EXISTS discovered_meta_pages (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        connection_id TEXT NOT NULL REFERENCES facebook_connections(id) ON DELETE CASCADE,
        meta_page_id TEXT NOT NULL,
        page_name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Page',
        about TEXT NOT NULL DEFAULT '',
        picture_url TEXT,
        followers_count INTEGER NOT NULL DEFAULT 0,
        granted_tasks_json TEXT NOT NULL DEFAULT '[]',
        encrypted_page_token TEXT NOT NULL,
        is_selected INTEGER NOT NULL DEFAULT 0,
        discovered_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(connection_id, meta_page_id)
      );

      ALTER TABLE facebook_connections ADD COLUMN granted_scopes_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE facebook_connections ADD COLUMN declined_scopes_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE facebook_connections ADD COLUMN profile_picture_url TEXT;
      ALTER TABLE facebook_connections ADD COLUMN last_error TEXT NOT NULL DEFAULT '';

      ALTER TABLE facebook_pages ADD COLUMN owner_user_id TEXT;
      ALTER TABLE facebook_pages ADD COLUMN granted_tasks_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE facebook_pages ADD COLUMN is_enabled INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE facebook_pages ADD COLUMN last_error TEXT NOT NULL DEFAULT '';

      CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at, used_at);
      CREATE INDEX IF NOT EXISTS idx_discovered_pages_conn ON discovered_meta_pages(connection_id, workspace_id);
      CREATE INDEX IF NOT EXISTS idx_fb_connections_ws_user ON facebook_connections(workspace_id, user_id);
    `,
  },
  {
    version: 5,
    name: 'competitor_benchmarking_and_lead_scoring_webhooks',
    sql: `
      CREATE TABLE IF NOT EXISTS competitor_pages_v5 (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        competitor_name TEXT NOT NULL,
        facebook_handle TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Industry Competitor',
        followers_count INTEGER NOT NULL DEFAULT 0,
        engagement_rate REAL NOT NULL DEFAULT 0,
        last_synced_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS competitor_posts_v5 (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        competitor_page_id TEXT NOT NULL REFERENCES competitor_pages_v5(id) ON DELETE CASCADE,
        post_id TEXT NOT NULL,
        message TEXT NOT NULL,
        permalink TEXT,
        likes_count INTEGER NOT NULL DEFAULT 0,
        comments_count INTEGER NOT NULL DEFAULT 0,
        shares_count INTEGER NOT NULL DEFAULT 0,
        published_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(competitor_page_id, post_id)
      );

      CREATE TABLE IF NOT EXISTS competitor_insights_v5 (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        summary TEXT NOT NULL,
        content_gaps_json TEXT NOT NULL DEFAULT '[]',
        recommendations_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS lead_scoring_rules (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE CASCADE,
        keyword_pattern TEXT NOT NULL,
        category_match TEXT NOT NULL DEFAULT 'ANY',
        points_delta INTEGER NOT NULL DEFAULT 15,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS crm_webhooks (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE CASCADE,
        endpoint_url TEXT NOT NULL,
        secret_token TEXT NOT NULL,
        min_score_threshold INTEGER NOT NULL DEFAULT 70,
        event_types_json TEXT NOT NULL DEFAULT '["LEAD_CREATED", "HIGH_INTENT_LEAD"]',
        is_enabled INTEGER NOT NULL DEFAULT 1,
        last_triggered_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_comp_pages_v5 ON competitor_pages_v5(workspace_id, page_id);
      CREATE INDEX IF NOT EXISTS idx_comp_posts_v5 ON competitor_posts_v5(competitor_page_id);
      CREATE INDEX IF NOT EXISTS idx_scoring_rules_ws ON lead_scoring_rules(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_crm_webhooks_ws ON crm_webhooks(workspace_id);
    `,
  },
  {
    version: 6,
    name: 'facebook_page_historical_posts_and_sync',
    sql: `
      CREATE TABLE IF NOT EXISTS facebook_page_historical_posts (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        meta_post_id TEXT NOT NULL,
        message TEXT NOT NULL DEFAULT '',
        story TEXT,
        permalink_url TEXT,
        post_type TEXT NOT NULL DEFAULT 'status',
        media_url TEXT,
        media_type TEXT,
        likes_count INTEGER NOT NULL DEFAULT 0,
        comments_count INTEGER NOT NULL DEFAULT 0,
        shares_count INTEGER NOT NULL DEFAULT 0,
        insights_json TEXT NOT NULL DEFAULT '{}',
        created_time TEXT NOT NULL,
        updated_time TEXT,
        imported_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(page_id, meta_post_id)
      );

      CREATE TABLE IF NOT EXISTS page_import_sync_states (
        page_id TEXT PRIMARY KEY REFERENCES facebook_pages(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        sync_status TEXT NOT NULL DEFAULT 'IDLE' CHECK (sync_status IN ('IDLE', 'IMPORTING', 'COMPLETED', 'FAILED')),
        total_imported INTEGER NOT NULL DEFAULT 0,
        cursor_after TEXT,
        last_error TEXT,
        last_synced_at TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_hist_posts_ws_page ON facebook_page_historical_posts(workspace_id, page_id, created_time DESC);
      CREATE INDEX IF NOT EXISTS idx_hist_posts_meta ON facebook_page_historical_posts(meta_post_id);
    `,
  },
  {
    version: 7,
    name: 'duplicate_content_detection_engine',
    sql: `
      CREATE TABLE IF NOT EXISTS content_fingerprints (
        id TEXT PRIMARY KEY,
        content_id TEXT NOT NULL UNIQUE REFERENCES generated_content(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE SET NULL,
        normalized_text_hash TEXT NOT NULL,
        semantic_fingerprint TEXT NOT NULL DEFAULT '[]',
        image_fingerprint TEXT,
        video_fingerprint TEXT,
        content_type TEXT NOT NULL DEFAULT 'post',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS duplicate_check_results (
        id TEXT PRIMARY KEY,
        content_id TEXT NOT NULL,
        matched_content_id TEXT,
        matched_page_id TEXT,
        detection_type TEXT NOT NULL,
        similarity_score INTEGER NOT NULL DEFAULT 0,
        decision TEXT NOT NULL,
        checked_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS publishing_idempotency (
        id TEXT PRIMARY KEY,
        publishing_job_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        external_post_id TEXT,
        last_attempt_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_content_fingerprints_hash ON content_fingerprints(normalized_text_hash);
      CREATE INDEX IF NOT EXISTS idx_content_fingerprints_page ON content_fingerprints(page_id);
      CREATE INDEX IF NOT EXISTS idx_dup_results_content ON duplicate_check_results(content_id, checked_at);
      CREATE INDEX IF NOT EXISTS idx_dup_results_matched ON duplicate_check_results(matched_content_id);
      CREATE INDEX IF NOT EXISTS idx_pub_idem_job ON publishing_idempotency(publishing_job_id);
      CREATE INDEX IF NOT EXISTS idx_pub_idem_key ON publishing_idempotency(idempotency_key);
    `,
  },
  {
    version: 8,
    name: 'per_page_autopilot_capabilities',
    sql: `
      ALTER TABLE facebook_pages ADD COLUMN autopilot_enabled INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE facebook_pages ADD COLUMN autopilot_capabilities_json TEXT NOT NULL DEFAULT '{"analysis":true,"trendResearch":true,"contentGeneration":true,"imageGeneration":true,"qualityCheck":true,"scheduling":true,"publishing":true,"commentManagement":true,"leadDetection":true,"performanceAnalysis":true}';
    `,
  },
  {
    version: 9,
    name: 'content_risk_classification',
    sql: `
      ALTER TABLE generated_content ADD COLUMN risk_classification TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (risk_classification IN ('LOW','MEDIUM','HIGH'));
    `,
  },
  {
    version: 12,
    name: 'drop_unused_sandbox_columns',
    sql: `
      ALTER TABLE facebook_connections DROP COLUMN is_sandbox;
      ALTER TABLE facebook_pages DROP COLUMN is_sandbox;
      ALTER TABLE workspaces DROP COLUMN sandbox_mode;
    `,
  },
  {
    version: 13,
    name: 'drop_supabase_sync_tables',
    sql: `
      DROP TABLE IF EXISTS sync_queue;
      DROP TABLE IF EXISTS hybrid_sync_state;
    `,
  },
  {
    version: 14,
    name: 'apple_intelligence_local_ai',
    sql: `
      ALTER TABLE workspaces ADD COLUMN local_ai_enabled INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE workspaces ADD COLUMN local_ai_agents_json TEXT NOT NULL DEFAULT '[]';
    `,
  },
  {
    version: 15,
    name: 'local_ai_primary_mode',
    sql: `
      ALTER TABLE workspaces ADD COLUMN local_ai_mode TEXT NOT NULL DEFAULT 'selected';
    `,
  },
  {
    version: 16,
    name: 'hot_path_indexes',
    sql: `
      CREATE INDEX IF NOT EXISTS idx_comments_conversation ON comments(conversation_id);
      CREATE INDEX IF NOT EXISTS idx_published_posts_ws_created ON published_posts(workspace_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_leads_ws_created ON leads(workspace_id, created_at DESC);
    `,
  },
  {
    version: 17,
    name: 'comment_channel_for_messenger_dms',
    sql: `
      ALTER TABLE comments ADD COLUMN channel TEXT NOT NULL DEFAULT 'COMMENT';
    `,
  },
  {
    version: 18,
    name: 'brand_brain_fields_and_cloud_fallback',
    sql: `
      ALTER TABLE page_intelligence_profiles ADD COLUMN business_description TEXT NOT NULL DEFAULT '';
      ALTER TABLE page_intelligence_profiles ADD COLUMN products_services_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE page_intelligence_profiles ADD COLUMN brand_personality TEXT NOT NULL DEFAULT '';
      ALTER TABLE page_intelligence_profiles ADD COLUMN forbidden_phrases_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE page_intelligence_profiles ADD COLUMN preferred_hashtags_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE page_intelligence_profiles ADD COLUMN competitor_refs_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE workspaces ADD COLUMN local_ai_cloud_fallback INTEGER NOT NULL DEFAULT 1;
    `,
  },
  {
    version: 19,
    name: 'calendar_audience_similarity_phase_b',
    sql: `
      CREATE TABLE IF NOT EXISTS content_calendar_entries (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        entry_date TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'educational',
        topic TEXT NOT NULL DEFAULT '',
        objective TEXT NOT NULL DEFAULT '',
        hook TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'PLANNED',
        source TEXT NOT NULL DEFAULT 'AI',
        content_id TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_calendar_page_date ON content_calendar_entries(page_id, entry_date);

      CREATE TABLE IF NOT EXISTS audience_snapshots (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        segments_json TEXT NOT NULL DEFAULT '[]',
        insights_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_audience_page ON audience_snapshots(page_id, created_at);
    `,
  },
  {
    version: 20,
    name: 'backup_records',
    sql: `
      CREATE TABLE IF NOT EXISTS backup_records (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        file_size INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'OK',
        integrity_ok INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_backup_ws ON backup_records(workspace_id, created_at);
    `,
  },
  {
    version: 21,
    name: 'daily_briefings',
    sql: `
      CREATE TABLE IF NOT EXISTS daily_briefings (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        page_id TEXT,
        briefing_date TEXT NOT NULL,
        summary_text TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(workspace_id, page_id, briefing_date)
      );
      CREATE INDEX IF NOT EXISTS idx_briefings_ws ON daily_briefings(workspace_id, briefing_date);
    `,
  },
  {
    version: 22,
    name: 'growth_forecasts',
    sql: `
      CREATE TABLE IF NOT EXISTS growth_forecasts (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        horizon_days INTEGER NOT NULL,
        data_points INTEGER NOT NULL,
        forecast_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'OK',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_growth_fc_page ON growth_forecasts(page_id, created_at);
    `,
  },
  {
    version: 23,
    name: 'social_listening',
    sql: `
      CREATE TABLE IF NOT EXISTS social_listening_keywords (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        keyword TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(page_id, keyword)
      );
      CREATE TABLE IF NOT EXISTS social_listening_hits (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        keyword TEXT NOT NULL,
        title TEXT NOT NULL,
        link TEXT NOT NULL,
        source_name TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        sentiment TEXT NOT NULL DEFAULT 'neutral',
        published_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(page_id, link)
      );
      CREATE INDEX IF NOT EXISTS idx_listen_hits_page ON social_listening_hits(page_id, created_at);
    `,
  },
  {
    version: 24,
    name: 'brand_profile_autolearn',
    sql: `
      ALTER TABLE page_intelligence_profiles ADD COLUMN auto_profile_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE page_intelligence_profiles ADD COLUMN auto_profile_at TEXT;
    `,
  },
  {
    version: 25,
    name: 'macos_background_settings',
    sql: `
      ALTER TABLE workspaces ADD COLUMN start_in_background INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE workspaces ADD COLUMN native_notifications INTEGER NOT NULL DEFAULT 1;
    `,
  },
  {
    version: 26,
    name: 'notification_quiet_hours',
    sql: `
      ALTER TABLE workspaces ADD COLUMN quiet_hours_start TEXT;
      ALTER TABLE workspaces ADD COLUMN quiet_hours_end TEXT;
    `,
  },
  {
    version: 27,
    name: 'short_form_word_count_defaults',
    sql: `
      UPDATE page_intelligence_profiles
      SET target_word_count_min = 60, target_word_count_max = 140
      WHERE target_word_count_min = 300 AND target_word_count_max = 400;
    `,
  },
  {
    version: 29,
    name: 'engagement_autopilot_modes',
    sql: `
      ALTER TABLE facebook_pages ADD COLUMN engagement_comment_mode TEXT NOT NULL DEFAULT 'HYBRID';
      ALTER TABLE facebook_pages ADD COLUMN engagement_messenger_mode TEXT NOT NULL DEFAULT 'HYBRID';
    `,
  },
  {
    version: 28,
    name: 'unified_activity_events',
    sql: `
      CREATE TABLE IF NOT EXISTS activity_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        event_type TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'system',
        page_id TEXT REFERENCES facebook_pages(id) ON DELETE SET NULL,
        related_record_id TEXT,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        actor_name TEXT NOT NULL DEFAULT '',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'INFO',
        occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
        read_at TEXT,
        dismissed_at TEXT,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(workspace_id, idempotency_key)
      );
      CREATE INDEX IF NOT EXISTS idx_activity_occurred ON activity_events(workspace_id, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_activity_type ON activity_events(workspace_id, event_type);
      CREATE INDEX IF NOT EXISTS idx_activity_page ON activity_events(page_id);
      CREATE INDEX IF NOT EXISTS idx_activity_related ON activity_events(related_record_id);
      CREATE INDEX IF NOT EXISTS idx_activity_unread ON activity_events(workspace_id, read_at);
    `,
  },
  {
    version: 30,
    name: 'unified_content_custom_posts_and_multipage',
    sql: `
      ALTER TABLE generated_content ADD COLUMN content_origin TEXT NOT NULL DEFAULT 'ai_generated';
      ALTER TABLE generated_content ADD COLUMN post_format TEXT NOT NULL DEFAULT 'photo';
      ALTER TABLE generated_content ADD COLUMN link_url TEXT NOT NULL DEFAULT '';
      ALTER TABLE generated_content ADD COLUMN schedule_timezone TEXT NOT NULL DEFAULT 'UTC';
      ALTER TABLE generated_content ADD COLUMN is_paused INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE generated_content ADD COLUMN last_autosaved_at TEXT;
      ALTER TABLE generated_content ADD COLUMN edit_notes TEXT NOT NULL DEFAULT '';
      ALTER TABLE generated_content ADD COLUMN published_permalink_url TEXT NOT NULL DEFAULT '';
      ALTER TABLE generated_content ADD COLUMN target_page_ids_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE generated_content ADD COLUMN page_overrides_json TEXT NOT NULL DEFAULT '{}';

      ALTER TABLE generated_media ADD COLUMN media_type TEXT NOT NULL DEFAULT 'image';
      ALTER TABLE generated_media ADD COLUMN mime_type TEXT NOT NULL DEFAULT 'image/jpeg';
      ALTER TABLE generated_media ADD COLUMN file_size_bytes INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE generated_media ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE generated_media ADD COLUMN original_filename TEXT NOT NULL DEFAULT '';

      ALTER TABLE background_jobs ADD COLUMN is_paused INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE content_approvals ADD COLUMN action_type TEXT NOT NULL DEFAULT '';

      CREATE TABLE IF NOT EXISTS content_page_targets (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        content_id TEXT NOT NULL REFERENCES generated_content(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        custom_headline TEXT,
        custom_body_text TEXT,
        custom_hashtags_json TEXT,
        custom_call_to_action TEXT,
        custom_link_url TEXT,
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SCHEDULED','PUBLISHING','PUBLISHED','FAILED','CANCELLED')),
        meta_post_id TEXT,
        permalink_url TEXT,
        error_message TEXT,
        published_at TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(content_id, page_id)
      );

      CREATE INDEX IF NOT EXISTS idx_content_ws_origin_status ON generated_content(workspace_id, content_origin, lifecycle_status);
      CREATE INDEX IF NOT EXISTS idx_media_content_sort ON generated_media(content_id, is_selected, sort_order);
      CREATE INDEX IF NOT EXISTS idx_page_targets_content ON content_page_targets(content_id, page_id);
      CREATE INDEX IF NOT EXISTS idx_page_targets_ws_status ON content_page_targets(workspace_id, status);
    `,
  },
  {
    version: 31,
    name: 'hybrid_customer_engagement_center',
    sql: `
      -- Conversation-level ownership, handling mode, human takeover, unread count, and post context
      ALTER TABLE conversations ADD COLUMN channel_type TEXT NOT NULL DEFAULT 'COMMENT';
      ALTER TABLE conversations ADD COLUMN handling_mode TEXT NOT NULL DEFAULT 'INHERIT';
      ALTER TABLE conversations ADD COLUMN ownership_state TEXT NOT NULL DEFAULT 'AI_MANAGED';
      ALTER TABLE conversations ADD COLUMN ai_paused INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE conversations ADD COLUMN human_takeover_at TEXT;
      ALTER TABLE conversations ADD COLUMN human_owner_user_id TEXT;
      ALTER TABLE conversations ADD COLUMN ai_resumed_at TEXT;
      ALTER TABLE conversations ADD COLUMN unread_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE conversations ADD COLUMN last_read_at TEXT;
      ALTER TABLE conversations ADD COLUMN participant_avatar_url TEXT;
      ALTER TABLE conversations ADD COLUMN related_post_meta_id TEXT;
      ALTER TABLE conversations ADD COLUMN related_post_message TEXT NOT NULL DEFAULT '';
      ALTER TABLE conversations ADD COLUMN related_post_picture_url TEXT;
      ALTER TABLE conversations ADD COLUMN related_post_permalink_url TEXT;
      ALTER TABLE conversations ADD COLUMN last_ai_summary TEXT NOT NULL DEFAULT '';
      ALTER TABLE conversations ADD COLUMN last_ownership_change_at TEXT;
      ALTER TABLE conversations ADD COLUMN last_ownership_change_reason TEXT NOT NULL DEFAULT '';

      -- Enrich comments/incoming messages with permalinks, post context, moderation flags, and local handling
      ALTER TABLE comments ADD COLUMN permalink_url TEXT;
      ALTER TABLE comments ADD COLUMN post_meta_id TEXT;
      ALTER TABLE comments ADD COLUMN post_message TEXT NOT NULL DEFAULT '';
      ALTER TABLE comments ADD COLUMN post_picture_url TEXT;
      ALTER TABLE comments ADD COLUMN post_permalink_url TEXT;
      ALTER TABLE comments ADD COLUMN author_avatar_url TEXT;
      ALTER TABLE comments ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE comments ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE comments ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE comments ADD COLUMN handled_locally INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE comments ADD COLUMN handled_by_user_id TEXT;
      ALTER TABLE comments ADD COLUMN handled_at TEXT;
      ALTER TABLE comments ADD COLUMN ai_suggested_reply TEXT NOT NULL DEFAULT '';
      ALTER TABLE comments ADD COLUMN is_from_page INTEGER NOT NULL DEFAULT 0;

      -- Unified chronological outbound message ledger supporting multi-turn manual & AI replies, attachments, and Meta delivery tracking
      CREATE TABLE IF NOT EXISTS engagement_messages (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        comment_id TEXT REFERENCES comments(id) ON DELETE SET NULL,
        channel TEXT NOT NULL DEFAULT 'COMMENT' CHECK (channel IN ('COMMENT', 'MESSENGER')),
        sender_type TEXT NOT NULL DEFAULT 'HUMAN' CHECK (sender_type IN ('HUMAN', 'AI', 'EXTERNAL_PAGE')),
        sender_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        sender_name TEXT NOT NULL DEFAULT 'Page Operator',
        message_text TEXT NOT NULL DEFAULT '',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        was_ai_generated INTEGER NOT NULL DEFAULT 0,
        was_human_edited INTEGER NOT NULL DEFAULT 0,
        was_human_approved INTEGER NOT NULL DEFAULT 0,
        ai_automation_active INTEGER NOT NULL DEFAULT 0,
        delivery_status TEXT NOT NULL DEFAULT 'SENT' CHECK (delivery_status IN ('DRAFT', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED')),
        meta_message_id TEXT,
        meta_permalink_url TEXT,
        error_message TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        idempotency_key TEXT UNIQUE,
        delivered_at TEXT,
        read_at TEXT,
        sent_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Conversation ownership & takeover audit trail
      CREATE TABLE IF NOT EXISTS conversation_ownership_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        event_type TEXT NOT NULL CHECK (event_type IN ('HUMAN_TAKEOVER', 'PAUSE_AI', 'RESUME_AI', 'MODE_CHANGE', 'ESCALATED', 'RESOLVED', 'REOPENED')),
        previous_ownership_state TEXT,
        new_ownership_state TEXT,
        previous_handling_mode TEXT,
        new_handling_mode TEXT,
        reason TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Extended engagement notification toggles
      ALTER TABLE notification_preferences ADD COLUMN notify_new_comment INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE notification_preferences ADD COLUMN notify_new_messenger INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE notification_preferences ADD COLUMN notify_human_handoff INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE notification_preferences ADD COLUMN notify_reply_failure INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE notification_preferences ADD COLUMN notify_webhook_error INTEGER NOT NULL DEFAULT 1;

      -- Backfill existing DM conversation channels and ownership states cleanly
      UPDATE conversations
      SET channel_type = 'MESSENGER'
      WHERE meta_thread_id LIKE 'dm_%'
         OR EXISTS (SELECT 1 FROM comments cm WHERE cm.conversation_id = conversations.id AND cm.channel = 'DM');

      UPDATE conversations
      SET ownership_state = CASE
        WHEN status = 'RESOLVED' THEN 'RESOLVED'
        WHEN status = 'ESCALATED' THEN 'PENDING_HUMAN_REVIEW'
        WHEN status = 'PAUSED' THEN 'PAUSED'
        ELSE 'AI_MANAGED'
      END;

      -- Backfill historical ai_replies into engagement_messages so existing threads render uniformly
      INSERT OR IGNORE INTO engagement_messages (
        id, workspace_id, page_id, conversation_id, comment_id, channel,
        sender_type, sender_name, message_text,
        was_ai_generated, was_human_edited, was_human_approved, ai_automation_active,
        delivery_status, meta_message_id, error_message, idempotency_key, sent_at, created_at, updated_at
      )
      SELECT
        'ems_' || ar.id,
        ar.workspace_id,
        ar.page_id,
        ar.conversation_id,
        ar.comment_id,
        CASE WHEN COALESCE(cm.channel, 'COMMENT') = 'DM' THEN 'MESSENGER' ELSE 'COMMENT' END,
        CASE WHEN ar.reply_mode = 'AUTONOMOUS' THEN 'AI' ELSE 'HUMAN' END,
        CASE WHEN ar.reply_mode = 'AUTONOMOUS' THEN 'AI Autopilot' ELSE 'Page Operator' END,
        ar.reply_text,
        CASE WHEN ar.reply_mode = 'AUTONOMOUS' THEN 1 ELSE 0 END,
        0,
        CASE WHEN ar.reply_mode = 'MANUAL_APPROVED' THEN 1 ELSE 0 END,
        CASE WHEN ar.reply_mode = 'AUTONOMOUS' THEN 1 ELSE 0 END,
        CASE WHEN ar.status = 'SENT' THEN 'SENT' ELSE 'FAILED' END,
        ar.meta_reply_id,
        ar.error_message,
        'backfill_' || ar.id,
        ar.sent_at,
        ar.sent_at,
        ar.sent_at
      FROM ai_replies ar
      LEFT JOIN comments cm ON cm.id = ar.comment_id;

      CREATE INDEX IF NOT EXISTS idx_conv_ws_page_owner_last ON conversations(workspace_id, page_id, ownership_state, last_message_at DESC);
      CREATE INDEX IF NOT EXISTS idx_conv_ws_channel ON conversations(workspace_id, channel_type, last_message_at DESC);
      CREATE INDEX IF NOT EXISTS idx_eng_msg_conv_created ON engagement_messages(conversation_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_eng_msg_meta_id ON engagement_messages(meta_message_id);
      CREATE INDEX IF NOT EXISTS idx_own_ev_conv ON conversation_ownership_events(conversation_id, created_at DESC);
    `,
  },
];

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const applied = new Set<number>();
  const rows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
  for (const row of rows) {
    applied.add(row.version);
  }

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN;');
    try {
      try {
        db.exec(migration.sql);
      } catch (err: any) {
        // Idempotent DROP COLUMN: on fresh databases the column was never
        // created, so the drop is a no-op rather than a failure.
        const msg = String(err?.message || err);
        if (!(msg.includes('no such column') && /DROP COLUMN/i.test(migration.sql))) {
          throw err;
        }
      }
      db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(
        migration.version,
        migration.name
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
}
