import { getDb } from './database.ts';
import { encryptSecret, generateId } from '../security/crypto.ts';
import { META_PERMISSION_SPECS } from '../../shared/types.ts';

export function provisionSandboxWorkspaceData(workspaceId: string, userId: string): {
  pagesCreated: number;
} {
  const db = getDb();

  const existingPages = db
    .prepare('SELECT COUNT(*) as count FROM facebook_pages WHERE workspace_id = ?')
    .get(workspaceId) as { count: number };
  if (existingPages.count > 0) {
    return { pagesCreated: 0 };
  }

  const connectionId = generateId('fbconn');
  const page1Id = generateId('fbpg');
  const page2Id = generateId('fbpg');

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO facebook_connections (id, workspace_id, user_id, meta_user_id, meta_user_name, encrypted_user_token, token_type, token_expires_at, status, is_sandbox, last_checked_at)
       VALUES (?, ?, ?, ?, ?, ?, 'long_lived', datetime('now', '+55 days'), 'SANDBOX', 1, datetime('now'))`
    ).run(
      connectionId,
      workspaceId,
      userId,
      'sandbox_user_1001',
      'Sandbox Meta Operator',
      encryptSecret('sandbox_user_token_placeholder')
    );

    const pages = [
      {
        id: page1Id,
        metaPageId: 'sandbox_page_aurora_tech',
        pageName: 'Aurora Cloud & AI Dispatch',
        category: 'Science, Technology & Engineering',
        description: 'Daily analysis of applied AI infrastructure, developer tools, and cloud engineering.',
        followersCount: 48250,
        autoPublish: 1,
        niche: 'Enterprise AI, cloud architecture, and developer productivity',
        audience: 'Software engineers, technical founders, CTOs, and cloud architects in North America and Europe',
        voice: 'Sharp, practical, evidence-backed, conversational without hype',
        categories: ['AI Infrastructure', 'Developer Tools', 'Cloud Engineering', 'Product Releases'],
        avoid: ['Unverified benchmark claims', 'Partisan politics', 'Crypto price speculation'],
        templateStyle: 'tech_horizon',
      },
      {
        id: page2Id,
        metaPageId: 'sandbox_page_veridian_living',
        pageName: 'Veridian Sustainable Homes',
        category: 'Home & Architecture',
        description: 'Modern energy-efficient home design, solar storage, and smart climate living.',
        followersCount: 29140,
        autoPublish: 0,
        niche: 'Residential solar, heat pumps, smart energy, and eco-architecture',
        audience: 'Homeowners, architects, and sustainability-minded families planning renovations',
        voice: 'Warm, grounded, practical, transparent on costs and ROI',
        categories: ['Solar & Storage', 'Smart Climate', 'Architectural Design', 'Incentives & Guides'],
        avoid: ['Medical advice', 'Guaranteed utility savings', 'Unverified contractor claims'],
        templateStyle: 'editorial_brief',
      },
    ];

    for (const pg of pages) {
      db.prepare(
        `INSERT INTO facebook_pages (
          id, workspace_id, connection_id, meta_page_id, page_name, category, description,
          followers_count, encrypted_page_token, connection_status, health_score, is_sandbox,
          auto_publish_enabled, auto_reply_enabled, research_enabled, lead_capture_enabled, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SANDBOX', 96, 1, ?, 1, 1, 1, datetime('now'))`
      ).run(
        pg.id,
        workspaceId,
        connectionId,
        pg.metaPageId,
        pg.pageName,
        pg.category,
        pg.description,
        pg.followersCount,
        encryptSecret(`sandbox_page_token_${pg.metaPageId}`),
        pg.autoPublish
      );

      for (const spec of META_PERMISSION_SPECS) {
        db.prepare(
          `INSERT INTO page_permissions (id, page_id, scope, status, requires_app_review, requires_business_verification)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(
          generateId('perm'),
          pg.id,
          spec.scope,
          spec.scope === 'leads_retrieval' ? 'REQUIRES_APP_REVIEW' : 'GRANTED',
          spec.requiresAppReview ? 1 : 0,
          spec.requiresBusinessVerification ? 1 : 0
        );
      }

      db.prepare(
        `INSERT INTO page_intelligence_profiles (
          id, workspace_id, page_id, niche, audience_summary, preferred_language,
          preferred_writing_style, brand_voice, content_categories_json, topics_to_avoid_json,
          posting_frequency_per_day, target_word_count_min, target_word_count_max,
          historical_posts_summary, successful_patterns_json
        ) VALUES (?, ?, ?, ?, ?, 'English', 'Clear narrative with concrete takeaways and a closing question', ?, ?, ?, 2, 300, 400, ?, ?)`
      ).run(
        generateId('prof'),
        workspaceId,
        pg.id,
        pg.niche,
        pg.audience,
        pg.voice,
        JSON.stringify(pg.categories),
        JSON.stringify(pg.avoid),
        'Posts between 310-380 words with a specific concrete problem in paragraph 1 outperform short summaries by 2.1x.',
        JSON.stringify(['Concrete case breakdown', 'Step-by-step cost/architecture comparison', 'Open question CTA'])
      );

      db.prepare(
        `INSERT INTO page_brand_settings (id, page_id, template_style, default_aspect_ratio)
         VALUES (?, ?, ?, '16:9')`
      ).run(generateId('brd'), pg.id, pg.templateStyle);

      db.prepare(
        `INSERT INTO publishing_schedules (id, workspace_id, page_id, timezone, preferred_hours_json, max_posts_per_day)
         VALUES (?, ?, ?, 'America/Los_Angeles', '[9, 14, 18]', 2)`
      ).run(generateId('sch'), workspaceId, pg.id);
    }

    // Add default legitimate RSS research sources per page
    db.prepare(
      `INSERT INTO research_sources (id, workspace_id, page_id, name, source_type, url, credibility_tier)
       VALUES (?, ?, ?, 'Cloudflare Engineering Blog', 'RSS', 'https://blog.cloudflare.com/rss/', 'HIGH')`
    ).run(generateId('src'), workspaceId, page1Id);
    db.prepare(
      `INSERT INTO research_sources (id, workspace_id, page_id, name, source_type, url, credibility_tier)
       VALUES (?, ?, ?, 'Gemini Search Grounding', 'GOOGLE_SEARCH', NULL, 'HIGH')`
    ).run(generateId('src'), workspaceId, page1Id);
    db.prepare(
      `INSERT INTO research_sources (id, workspace_id, page_id, name, source_type, url, credibility_tier)
       VALUES (?, ?, ?, 'CleanTechnica Solar & Grid', 'RSS', 'https://cleantechnica.com/feed/', 'HIGH')`
    ).run(generateId('src'), workspaceId, page2Id);

    // Seed 7 days of historical sandbox analytics for meaningful charts
    for (let dayOffset = 6; dayOffset >= 0; dayOffset--) {
      const dateStr = new Date(Date.now() - dayOffset * 86_400_000).toISOString().slice(0, 10);
      db.prepare(
        `INSERT INTO page_analytics (id, workspace_id, page_id, metric_date, reach, impressions, engagement, reactions, comments_count, shares, link_clicks, followers_total, follower_growth, source_mode)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SANDBOX')`
      ).run(
        generateId('ana'),
        workspaceId,
        page1Id,
        dateStr,
        6200 + (6 - dayOffset) * 410,
        9400 + (6 - dayOffset) * 580,
        490 + (6 - dayOffset) * 38,
        320 + (6 - dayOffset) * 24,
        54 + (6 - dayOffset) * 5,
        38 + (6 - dayOffset) * 4,
        142 + (6 - dayOffset) * 14,
        48180 + (6 - dayOffset) * 12,
        12
      );
      db.prepare(
        `INSERT INTO page_analytics (id, workspace_id, page_id, metric_date, reach, impressions, engagement, reactions, comments_count, shares, link_clicks, followers_total, follower_growth, source_mode)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SANDBOX')`
      ).run(
        generateId('ana'),
        workspaceId,
        page2Id,
        dateStr,
        3900 + (6 - dayOffset) * 290,
        5800 + (6 - dayOffset) * 420,
        340 + (6 - dayOffset) * 27,
        220 + (6 - dayOffset) * 16,
        41 + (6 - dayOffset) * 4,
        29 + (6 - dayOffset) * 3,
        96 + (6 - dayOffset) * 10,
        29090 + (6 - dayOffset) * 8,
        8
      );
    }

    db.exec('COMMIT;');
    return { pagesCreated: 2 };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
