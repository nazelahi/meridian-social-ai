import { Type } from '@google/genai';
import { getDb } from '../../db/database.ts';
import { getAIProvider } from '../geminiClient.ts';
import { generateId, wrapUntrustedData } from '../../security/crypto.ts';

export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low';

interface AlertCandidate {
  pageId: string | null;
  alertType: string;
  severity: AlertSeverity;
  title: string;
  whatHappened: string;
  whyItMatters: string;
  supportingEvidence: string;
  recommendedAction: string;
  actionPayload: Record<string, unknown>;
  dedupeKey: string;
}

function upsertNotification(workspaceId: string, alert: AlertCandidate) {
  const db = getDb();
  const existing = db
    .prepare('SELECT id, status, snoozed_until FROM proactive_notifications WHERE workspace_id = ? AND dedupe_key = ?')
    .get(workspaceId, alert.dedupeKey) as { id: string; status: string; snoozed_until: string | null } | undefined;

  if (existing) {
    // Respect dismissed or snoozed state
    if (existing.status === 'DISMISSED') return { created: false, updated: false };
    if (existing.status === 'SNOOZED' && existing.snoozed_until && new Date(existing.snoozed_until).getTime() > Date.now()) {
      return { created: false, updated: false };
    }
    db.prepare(
      `UPDATE proactive_notifications
       SET severity = ?, title = ?, what_happened = ?, why_it_matters = ?,
           supporting_evidence = ?, recommended_action = ?, action_payload_json = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      alert.severity,
      alert.title,
      alert.whatHappened,
      alert.whyItMatters,
      alert.supportingEvidence,
      alert.recommendedAction,
      JSON.stringify(alert.actionPayload),
      existing.id
    );
    return { created: false, updated: true };
  }

  db.prepare(
    `INSERT INTO proactive_notifications (
      id, workspace_id, page_id, alert_type, severity, title,
      what_happened, why_it_matters, supporting_evidence, recommended_action,
      action_payload_json, status, dedupe_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)`
  ).run(
    generateId('ntf'),
    workspaceId,
    alert.pageId,
    alert.alertType,
    alert.severity,
    alert.title,
    alert.whatHappened,
    alert.whyItMatters,
    alert.supportingEvidence,
    alert.recommendedAction,
    JSON.stringify(alert.actionPayload),
    alert.dedupeKey
  );
  return { created: true, updated: false };
}

export function scanProactiveAlerts(workspaceId: string) {
  const db = getDb();
  const pages = db
    .prepare('SELECT id, page_name, connection_status FROM facebook_pages WHERE workspace_id = ?')
    .all(workspaceId) as Array<{ id: string; page_name: string; connection_status: string }>;

  let createdCount = 0;
  let updatedCount = 0;
  const record = (res: { created: boolean; updated: boolean }) => {
    if (res.created) createdCount += 1;
    if (res.updated) updatedCount += 1;
  };

  for (const page of pages) {
    // 1. Engagement drop > 20% vs 7-day baseline
    const series = db
      .prepare(
        `SELECT metric_date, engagement, reach FROM page_analytics
         WHERE page_id = ? ORDER BY metric_date DESC LIMIT 8`
      )
      .all(page.id) as Array<{ metric_date: string; engagement: number; reach: number }>;

    if (series.length >= 4) {
      const latest = series[0];
      const baseline = series.slice(1);
      const avgEng = baseline.reduce((s, r) => s + r.engagement, 0) / baseline.length;
      if (avgEng > 0 && latest.engagement < avgEng * 0.8) {
        const dropPct = Math.round(((avgEng - latest.engagement) / avgEng) * 100);
        record(
          upsertNotification(workspaceId, {
            pageId: page.id,
            alertType: 'ENGAGEMENT_DROP',
            severity: dropPct >= 35 ? 'high' : 'medium',
            title: `${page.page_name}: Engagement down ${dropPct}% on ${latest.metric_date}`,
            whatHappened: `Daily engagement dropped to ${latest.engagement} compared with a 7-day baseline of ${Math.round(avgEng)}.`,
            whyItMatters: 'Sustained engagement dips reduce organic distribution across future Facebook posts.',
            supportingEvidence: `Latest date ${latest.metric_date}: ${latest.engagement} engagements vs ${Math.round(avgEng)} avg across prior ${baseline.length} days.`,
            recommendedAction: 'Run root-cause diagnostics and generate a fresh high-interaction post.',
            actionPayload: { actionType: 'ANALYZE_DROP', pageId: page.id },
            dedupeKey: `eng_drop_${page.id}_${latest.metric_date}`,
          })
        );
      }
    }

    // 2. Unanswered comments waiting > 2 hours
    const oldUnanswered = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM comments
         WHERE page_id = ? AND reply_status IN ('PENDING', 'ESCALATED')
           AND received_at <= datetime('now', '-2 hours')`
      )
      .get(page.id) as { cnt: number };

    if (oldUnanswered.cnt > 0) {
      record(
        upsertNotification(workspaceId, {
          pageId: page.id,
          alertType: 'UNANSWERED_COMMENTS',
          severity: oldUnanswered.cnt >= 5 ? 'high' : 'medium',
          title: `${page.page_name}: ${oldUnanswered.cnt} unanswered comment(s) waiting`,
          whatHappened: `${oldUnanswered.cnt} visitor comment(s) have waited over 2 hours for a reply or escalation review.`,
          whyItMatters: 'Slow comment response lowers audience trust and can cost warm sales inquiries.',
          supportingEvidence: `${oldUnanswered.cnt} records in comments with status PENDING or ESCALATED older than 2 hours.`,
          recommendedAction: 'Open Community Inbox to approve or send replies.',
          actionPayload: { actionType: 'NAVIGATE', section: 'inbox', pageId: page.id },
          dedupeKey: `unanswered_${page.id}`,
        })
      );
    }

    // 3. Calendar gap (no scheduled or published content in next 48 hours)
    const upcoming = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM generated_content
         WHERE page_id = ? AND lifecycle_status IN ('SCHEDULED', 'APPROVED', 'AUTO_APPROVED')
           AND (scheduled_for IS NULL OR scheduled_for >= datetime('now'))`
      )
      .get(page.id) as { cnt: number };

    if (upcoming.cnt === 0) {
      record(
        upsertNotification(workspaceId, {
          pageId: page.id,
          alertType: 'CALENDAR_GAP',
          severity: 'medium',
          title: `${page.page_name}: Empty upcoming publishing queue`,
          whatHappened: 'There are zero approved or scheduled posts queued for this Page.',
          whyItMatters: 'Consistency gaps weaken audience recall and reduce algorithmic reach.',
          supportingEvidence: '0 rows in generated_content with APPROVED/AUTO_APPROVED/SCHEDULED status.',
          recommendedAction: 'Generate a 7-day strategic content calendar for this Page.',
          actionPayload: { actionType: 'GENERATE_CALENDAR', pageId: page.id },
          dedupeKey: `cal_gap_${page.id}`,
        })
      );
    }

    // 4. Publishing failures
    const failures = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM generated_content WHERE page_id = ? AND lifecycle_status = 'FAILED'`
      )
      .get(page.id) as { cnt: number };
    if (failures.cnt > 0) {
      record(
        upsertNotification(workspaceId, {
          pageId: page.id,
          alertType: 'PUBLISH_FAILURE',
          severity: 'critical',
          title: `${page.page_name}: ${failures.cnt} post(s) failed to publish`,
          whatHappened: `${failures.cnt} content item(s) entered FAILED state during publishing.`,
          whyItMatters: 'Planned campaigns or scheduled announcements did not reach followers.',
          supportingEvidence: `${failures.cnt} content items currently marked FAILED.`,
          recommendedAction: 'Review error details in the Publishing Queue and retry.',
          actionPayload: { actionType: 'NAVIGATE', section: 'queue', pageId: page.id },
          dedupeKey: `pub_fail_${page.id}`,
        })
      );
    }

    // 5. High-similarity / duplicate draft warning
    const dupes = db
      .prepare(
        `SELECT cfi.content_id, cfi.max_similarity_score, gc.headline
         FROM content_freshness_index cfi
         JOIN generated_content gc ON gc.id = cfi.content_id
         WHERE cfi.page_id = ? AND cfi.max_similarity_score >= 55 AND gc.lifecycle_status IN ('DRAFT', 'REVIEW', 'SCHEDULED')
         LIMIT 1`
      )
      .get(page.id) as { content_id: string; max_similarity_score: number; headline: string } | undefined;

    if (dupes) {
      record(
        upsertNotification(workspaceId, {
          pageId: page.id,
          alertType: 'REPETITIVE_CONTENT',
          severity: 'medium',
          title: `${page.page_name}: High similarity draft detected (${dupes.max_similarity_score}%)`,
          whatHappened: `"${dupes.headline}" closely overlaps (${dupes.max_similarity_score}%) with recent workspace content.`,
          whyItMatters: 'Repetitive messaging fatigues followers and suppresses engagement.',
          supportingEvidence: `Content freshness index flagged ${dupes.max_similarity_score}% token/phrase overlap.`,
          recommendedAction: 'Repurpose into a fresh angle (FAQ, Myth vs Fact, or Story) before scheduling.',
          actionPayload: { actionType: 'NAVIGATE', section: 'studio', pageId: page.id, contentId: dupes.content_id },
          dedupeKey: `sim_warn_${dupes.content_id}`,
        })
      );
    }

    // 6. Expiring Knowledge Base facts
    const expiringKb = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM page_knowledge_items
         WHERE page_id = ? AND expires_at IS NOT NULL AND expires_at <= datetime('now', '+7 days')`
      )
      .get(page.id) as { cnt: number };
    if (expiringKb.cnt > 0) {
      record(
        upsertNotification(workspaceId, {
          pageId: page.id,
          alertType: 'KNOWLEDGE_EXPIRING',
          severity: 'medium',
          title: `${page.page_name}: ${expiringKb.cnt} knowledge base item(s) expiring or outdated`,
          whatHappened: `${expiringKb.cnt} verified Page knowledge item(s) have passed or are within 7 days of expiration.`,
          whyItMatters: 'Community replies and drafts rely on verified knowledge to avoid stale pricing or promo info.',
          supportingEvidence: `${expiringKb.cnt} page_knowledge_items with expires_at <= +7 days.`,
          recommendedAction: 'Review and refresh Knowledge Center entries for this Page.',
          actionPayload: { actionType: 'NAVIGATE', section: 'pages', pageId: page.id },
          dedupeKey: `kb_exp_${page.id}`,
        })
      );
    }
  }

  // 7. High-intent leads awaiting follow-up
  const hotLeads = db
    .prepare(
      `SELECT l.id, l.page_id, l.lead_name, l.lead_score, fp.page_name
       FROM leads l JOIN facebook_pages fp ON fp.id = l.page_id
       WHERE l.workspace_id = ? AND l.status = 'NEW' AND l.lead_score >= 70
       ORDER BY l.lead_score DESC LIMIT 5`
    )
    .all(workspaceId) as Array<{ id: string; page_id: string; lead_name: string; lead_score: number; page_name: string }>;

  for (const lead of hotLeads) {
    record(
      upsertNotification(workspaceId, {
        pageId: lead.page_id,
        alertType: 'HIGH_INTENT_LEAD',
        severity: 'high',
        title: `Hot lead awaiting follow-up: ${lead.lead_name} (${lead.lead_score}/100)`,
        whatHappened: `${lead.lead_name} on ${lead.page_name} scored ${lead.lead_score}/100 and is still in NEW status.`,
        whyItMatters: 'High-intent prospects convert significantly better when followed up promptly.',
        supportingEvidence: `Lead score ${lead.lead_score}, status NEW, 0 follow-up status transitions.`,
        recommendedAction: 'Open Lead Center to review the AI-drafted follow-up message and log contact.',
        actionPayload: { actionType: 'NAVIGATE', section: 'leads', pageId: lead.page_id, leadId: lead.id },
        dedupeKey: `hot_lead_${lead.id}`,
      })
    );
  }

  // 8. Expiring Meta tokens
  const expiringConns = db
    .prepare(
      `SELECT id, meta_user_name, status, token_expires_at FROM facebook_connections
       WHERE workspace_id = ? AND status IN ('EXPIRING_SOON', 'EXPIRED', 'REAUTH_REQUIRED')`
    )
    .all(workspaceId) as Array<{ id: string; meta_user_name: string; status: string; token_expires_at: string | null }>;

  for (const conn of expiringConns) {
    record(
      upsertNotification(workspaceId, {
        pageId: null,
        alertType: 'TOKEN_EXPIRY',
        severity: conn.status === 'EXPIRED' ? 'critical' : 'high',
        title: `Meta connection "${conn.meta_user_name}": ${conn.status}`,
        whatHappened: `OAuth token status is ${conn.status}${conn.token_expires_at ? ` (expires ${conn.token_expires_at.slice(0, 10)})` : ''}.`,
        whyItMatters: 'Live Graph API publishing and comment syncing halt if the Meta access token expires.',
        supportingEvidence: `facebook_connections.status = ${conn.status}.`,
        recommendedAction: 'Reconnect Meta OAuth inside Integrations to refresh permissions.',
        actionPayload: { actionType: 'NAVIGATE', section: 'integrations' },
        dedupeKey: `token_${conn.id}_${conn.status}`,
      })
    );
  }

  return { createdCount, updatedCount };
}

export async function extractAudienceQuestionsForPage(
  workspaceId: string,
  pageId: string,
  userId?: string | null
) {
  const db = getDb();
  const page = db
    .prepare('SELECT id, page_name, category FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(pageId, workspaceId) as { id: string; page_name: string; category: string } | undefined;
  if (!page) throw new Error('Page not found');

  const comments = db
    .prepare(
      `SELECT id, author_name, message, intent, topic, sentiment
       FROM comments
       WHERE workspace_id = ? AND page_id = ? AND is_spam = 0
       ORDER BY received_at DESC LIMIT 40`
    )
    .all(workspaceId, pageId) as Array<Record<string, any>>;

  if (comments.length === 0) {
    return { extracted: 0, questions: [] };
  }

  const ai = getAIProvider();
  const res = await ai.generateStructured<{
    themes: Array<{
      questionText: string;
      questionType: 'FAQ' | 'OBJECTION' | 'PRODUCT_INQUIRY' | 'COMPLAINT_THEME' | 'FEATURE_REQUEST';
      frequencyEstimate: number;
      suggestedPostAngle: string;
    }>;
  }>({
    workspaceId,
    userId,
    pageId,
    agentName: 'community_management',
    systemInstruction: `Analyze real customer comments for "${page.page_name}" and cluster recurring questions, objections, product inquiries, or feature requests. Never invent questions not supported by the comments.`,
    prompt: `Comments:\n${wrapUntrustedData(
      'page_comments',
      comments.map((c) => `[${c.id}] (${c.sentiment}/${c.intent}) ${c.message}`).join('\n')
    )}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        themes: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              questionText: { type: Type.STRING },
              questionType: { type: Type.STRING },
              frequencyEstimate: { type: Type.NUMBER },
              suggestedPostAngle: { type: Type.STRING },
            },
            required: ['questionText', 'questionType', 'frequencyEstimate', 'suggestedPostAngle'],
          },
        },
      },
      required: ['themes'],
    },
  });

  const validTypes = new Set(['FAQ', 'OBJECTION', 'PRODUCT_INQUIRY', 'COMPLAINT_THEME', 'FEATURE_REQUEST']);
  const inserted: Array<Record<string, any>> = [];

  for (const theme of (res.parsed.themes || []).slice(0, 8)) {
    const qType = validTypes.has(theme.questionType) ? theme.questionType : 'FAQ';
    const existing = db
      .prepare('SELECT id, frequency_count FROM audience_questions WHERE page_id = ? AND LOWER(question_text) = LOWER(?)')
      .get(pageId, theme.questionText.trim()) as { id: string; frequency_count: number } | undefined;

    if (existing) {
      db.prepare(
        `UPDATE audience_questions
         SET frequency_count = ?, suggested_post_angle = ?, last_seen_at = datetime('now')
         WHERE id = ?`
      ).run(Math.max(existing.frequency_count, Math.round(theme.frequencyEstimate || 1)), theme.suggestedPostAngle, existing.id);
      inserted.push({ id: existing.id, questionText: theme.questionText, updated: true });
    } else {
      const id = generateId('aq');
      db.prepare(
        `INSERT INTO audience_questions (
          id, workspace_id, page_id, question_text, question_type,
          frequency_count, sample_comment_ids_json, suggested_post_angle
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        workspaceId,
        pageId,
        theme.questionText.trim(),
        qType,
        Math.max(1, Math.round(theme.frequencyEstimate || 1)),
        JSON.stringify(comments.slice(0, 3).map((c) => c.id)),
        theme.suggestedPostAngle.trim()
      );
      inserted.push({ id, questionText: theme.questionText, questionType: qType });
    }
  }

  return { extracted: inserted.length, questions: inserted };
}

export async function detectBusinessOpportunities(
  workspaceId: string,
  pageId: string,
  userId?: string | null
) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(pageId, workspaceId) as Record<string, any> | undefined;
  if (!page) throw new Error('Page not found');

  const leads = db
    .prepare('SELECT customer_interest, lead_category, lead_score FROM leads WHERE page_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(pageId) as Array<Record<string, any>>;
  const questions = db
    .prepare('SELECT question_text, question_type, frequency_count FROM audience_questions WHERE page_id = ? ORDER BY frequency_count DESC LIMIT 12')
    .all(pageId) as Array<Record<string, any>>;
  const topTopics = db
    .prepare(
      `SELECT rt.title, rt.category, ts.composite_trend_score
       FROM research_topics rt JOIN topic_scores ts ON ts.topic_id = rt.id
       WHERE rt.page_id = ? ORDER BY ts.composite_trend_score DESC LIMIT 10`
    )
    .all(pageId) as Array<Record<string, any>>;

  const ai = getAIProvider();
  const res = await ai.generateStructured<{
    opportunities: Array<{
      opportunityType: string;
      title: string;
      evidenceSummary: string;
      suggestedOfferOrPost: string;
      confidenceScore: number;
    }>;
  }>({
    workspaceId,
    userId,
    pageId,
    agentName: 'analytics',
    systemInstruction: `You are a Business Opportunity Detection Analyst for "${page.page_name}".
Identify concrete product, service, offer, seasonal, or content-monetization opportunities grounded ONLY in the workspace data provided. Never fabricate revenue forecasts.`,
    prompt: `Recent Leads (${leads.length}): ${JSON.stringify(leads)}
Recurring Audience Questions (${questions.length}): ${JSON.stringify(questions)}
High-Momentum Topics (${topTopics.length}): ${JSON.stringify(topTopics)}

Identify up to 4 actionable business growth opportunities.`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        opportunities: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              opportunityType: { type: Type.STRING },
              title: { type: Type.STRING },
              evidenceSummary: { type: Type.STRING },
              suggestedOfferOrPost: { type: Type.STRING },
              confidenceScore: { type: Type.NUMBER },
            },
            required: ['opportunityType', 'title', 'evidenceSummary', 'suggestedOfferOrPost', 'confidenceScore'],
          },
        },
      },
      required: ['opportunities'],
    },
  });

  const saved: Array<Record<string, any>> = [];
  for (const opp of (res.parsed.opportunities || []).slice(0, 4)) {
    const id = generateId('opp');
    const score = Math.max(20, Math.min(95, Math.round(opp.confidenceScore || 70)));
    db.prepare(
      `INSERT INTO business_opportunities (
        id, workspace_id, page_id, opportunity_type, title,
        evidence_summary, suggested_offer_or_post, confidence_score
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, workspaceId, pageId, opp.opportunityType, opp.title, opp.evidenceSummary, opp.suggestedOfferOrPost, score);
    saved.push({ id, ...opp, confidenceScore: score });
  }

  return saved;
}
