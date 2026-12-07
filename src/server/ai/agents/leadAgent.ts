import { Type } from '@google/genai';
import { getDb } from '../../db/database.ts';
import { getAIProvider } from '../geminiClient.ts';
import { generateId, wrapUntrustedData } from '../../security/crypto.ts';
import { LEAD_CATEGORIES, LeadCategory, LeadPriority } from '../../../shared/types.ts';
import { recordActivity } from '../../services/activityService.ts';

interface LeadClassification {
  isValidLead: boolean;
  leadCategory: LeadCategory;
  priority: LeadPriority;
  leadScore: number;
  customerInterest: string;
  followUpNote: string;
  suggestedFollowUpMessage: string;
}

export async function runLeadIntelligenceAgent(params: {
  workspaceId: string;
  userId?: string | null;
  pageId: string;
  conversationId?: string | null;
  commentId?: string | null;
  authorName: string;
  message: string;
  conversationContext?: string;
  sourceChannel?: 'COMMENT' | 'MESSAGE' | 'LEAD_AD' | 'MANUAL';
  model?: string;
}) {
  const db = getDb();
  const ai = getAIProvider();

  const res = await ai.generateStructured<LeadClassification>({
    workspaceId: params.workspaceId,
    userId: params.userId,
    pageId: params.pageId,
    agentName: 'lead_intelligence',
    model: params.model,
    systemInstruction: `You are the Lead Intelligence Agent.
Classify customer buying intent into one of these exact categories:
${LEAD_CATEGORIES.join(', ')}

Score leadScore from 0 to 100 based on purchase readiness (85-100 urgent ready to buy/price/availability, 60-84 strong product/service interest, 30-59 early exploration, 0-29 weak/not interested).
Write a helpful, non-pushy suggestedFollowUpMessage the Page operator can send.
CRITICAL PRIVACY RULE: Never invent phone numbers, emails, addresses, or missing personal information. Summarize only what the customer explicitly expressed.`,
    prompt: `Author Name: ${params.authorName}
Context: ${wrapUntrustedData('context', params.conversationContext || '')}
Message: ${wrapUntrustedData('lead_message', params.message)}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        isValidLead: { type: Type.BOOLEAN },
        leadCategory: { type: Type.STRING },
        priority: { type: Type.STRING },
        leadScore: { type: Type.NUMBER },
        customerInterest: { type: Type.STRING },
        followUpNote: { type: Type.STRING },
        suggestedFollowUpMessage: { type: Type.STRING },
      },
      required: [
        'isValidLead',
        'leadCategory',
        'priority',
        'leadScore',
        'customerInterest',
        'followUpNote',
        'suggestedFollowUpMessage',
      ],
    },
  });

  const data = res.parsed;
  if (!data.isValidLead) {
    return null;
  }

  const category: LeadCategory = LEAD_CATEGORIES.includes(data.leadCategory)
    ? data.leadCategory
    : 'Interested';
  const validPriorities: LeadPriority[] = ['urgent', 'high', 'medium', 'low'];
  const priority: LeadPriority = validPriorities.includes(data.priority) ? data.priority : 'medium';
  const leadScore = Math.max(0, Math.min(100, Math.round(data.leadScore ?? (priority === 'urgent' ? 92 : priority === 'high' ? 78 : 58))));

  // Attribution: DIRECT via comment -> published_post, or ESTIMATED via recent published post / active campaign on the same Page
  let attributionType = 'NONE';
  let attributedContentId: string | null = null;
  let attributedCampaignId: string | null = null;

  if (params.commentId) {
    const cmt = db
      .prepare('SELECT published_post_id FROM comments WHERE id = ? AND page_id = ?')
      .get(params.commentId, params.pageId) as { published_post_id: string | null } | undefined;
    if (cmt?.published_post_id) {
      const pub = db
        .prepare('SELECT content_id FROM published_posts WHERE id = ?')
        .get(cmt.published_post_id) as { content_id: string } | undefined;
      if (pub?.content_id) {
        attributionType = 'DIRECT';
        attributedContentId = pub.content_id;
      }
    }
  }

  if (attributionType === 'NONE') {
    const recentPost = db
      .prepare(
        `SELECT content_id FROM published_posts
         WHERE page_id = ? AND status = 'PUBLISHED'
         ORDER BY published_at DESC LIMIT 1`
      )
      .get(params.pageId) as { content_id: string } | undefined;
    if (recentPost?.content_id) {
      attributionType = 'ESTIMATED';
      attributedContentId = recentPost.content_id;
    }
  }

  const activeCamp = db
    .prepare(
      `SELECT id FROM campaigns WHERE page_id = ? AND status IN ('ACTIVE', 'DRAFT') ORDER BY updated_at DESC LIMIT 1`
    )
    .get(params.pageId) as { id: string } | undefined;
  if (activeCamp?.id) {
    attributedCampaignId = activeCamp.id;
    if (attributionType === 'NONE') attributionType = 'ESTIMATED';
  }

  const nextFollowUpAt = new Date(Date.now() + (leadScore >= 75 ? 4 : 24) * 3600_000).toISOString();

  // Deduplicate by conversationId if already tracked
  const existing = params.conversationId
    ? (db
        .prepare('SELECT id FROM leads WHERE workspace_id = ? AND page_id = ? AND conversation_id = ?')
        .get(params.workspaceId, params.pageId, params.conversationId) as { id: string } | undefined)
    : undefined;

  if (existing) {
    db.prepare(
      `UPDATE leads
       SET lead_category = ?, priority = ?, lead_score = ?, customer_interest = ?,
           suggested_follow_up_message = ?, attribution_type = COALESCE(NULLIF(attribution_type, 'NONE'), ?),
           attributed_content_id = COALESCE(attributed_content_id, ?),
           attributed_campaign_id = COALESCE(attributed_campaign_id, ?),
           last_interaction_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      category,
      priority,
      leadScore,
      data.customerInterest,
      data.suggestedFollowUpMessage || '',
      attributionType,
      attributedContentId,
      attributedCampaignId,
      existing.id
    );

    db.prepare(
      `INSERT INTO lead_activities (id, lead_id, activity_type, description)
       VALUES (?, ?, 'AI_UPDATE', ?)`
    ).run(generateId('lca'), existing.id, `Score ${leadScore}/100: ${data.followUpNote}`);


    return { id: existing.id, category, priority, leadScore, attributionType, updated: true };
  }

  const leadId = generateId('lead');
  recordActivity({
    workspaceId: params.workspaceId,
    eventType: 'LEAD',
    source: 'ai',
    pageId: params.pageId,
    relatedRecordId: leadId,
    title: `New lead detected: ${params.authorName || 'Facebook User'}`,
    description: `${category} · score ${leadScore}/100`,
    actorName: params.authorName || '',
    metadata: { leadScore, category, priority },
    status: leadScore >= 70 ? 'WARNING' : 'INFO',
    idempotencyKey: `lead_${leadId}`,
  });
  db.prepare(
    `INSERT INTO leads (
      id, workspace_id, page_id, conversation_id, lead_name, source_channel,
      customer_interest, lead_category, priority, status, follow_up_notes,
      lead_score, attribution_type, attributed_content_id, attributed_campaign_id,
      next_follow_up_at, suggested_follow_up_message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    leadId,
    params.workspaceId,
    params.pageId,
    params.conversationId ?? null,
    params.authorName || 'Facebook User',
    params.sourceChannel ?? 'COMMENT',
    data.customerInterest,
    category,
    priority,
    data.followUpNote,
    leadScore,
    attributionType,
    attributedContentId,
    attributedCampaignId,
    nextFollowUpAt,
    data.suggestedFollowUpMessage || ''
  );

  db.prepare(
    `INSERT INTO lead_activities (id, lead_id, activity_type, description)
     VALUES (?, ?, 'AI_CAPTURED', ?)`
  ).run(generateId('lca'), leadId, `Score ${leadScore}/100 (${attributionType} attribution): ${data.followUpNote}`);


  return { id: leadId, category, priority, leadScore, attributionType, updated: false };
}
