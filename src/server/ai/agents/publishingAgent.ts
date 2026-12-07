import { getDb } from '../../db/database.ts';
import { parseJsonSafe } from '../../middleware/security.ts';
import { PostLifecycleStatus } from '../../../shared/types.ts';
import { findSimilarPosts } from '../contentSimilarity.ts';

const SENSITIVE_KEYWORDS = [
  'medical',
  'diagnos',
  'cure',
  'prescription',
  'investment advice',
  'guaranteed return',
  'lawsuit',
  'election',
  'political',
  'breaking:',
  'unconfirmed',
  'rumor',
];

export interface PublishingPolicyDecision {
  requiresApproval: boolean;
  reasons: string[];
  recommendedLifecycleStatus: PostLifecycleStatus;
  riskClassification: 'LOW' | 'MEDIUM' | 'HIGH';
  canAutoPublish: boolean;
}

export function evaluatePublishingPolicy(params: {
  workspaceId: string;
  pageId: string;
  contentId: string;
}): PublishingPolicyDecision {
  const db = getDb();

  const content = db
    .prepare('SELECT * FROM generated_content WHERE id = ? AND page_id = ? AND workspace_id = ?')
    .get(params.contentId, params.pageId, params.workspaceId) as Record<string, any> | undefined;
  if (!content) throw new Error('Content not found');

  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(params.pageId, params.workspaceId) as Record<string, any>;

  const profile = db
    .prepare('SELECT * FROM page_intelligence_profiles WHERE page_id = ?')
    .get(params.pageId) as Record<string, any> | undefined;

  const controls = db
    .prepare('SELECT * FROM system_controls WHERE workspace_id = ?')
    .get(params.workspaceId) as Record<string, any> | undefined;

  const permissions = db
    .prepare("SELECT * FROM page_permissions WHERE page_id = ? AND scope = 'pages_manage_posts'")
    .get(params.pageId) as Record<string, any> | undefined;

  let topic: Record<string, any> | undefined;
  let topicScore: Record<string, any> | undefined;
  if (content.topic_id) {
    topic = db.prepare('SELECT * FROM research_topics WHERE id = ?').get(content.topic_id) as Record<string, any> | undefined;
    topicScore = db.prepare('SELECT * FROM topic_scores WHERE topic_id = ?').get(content.topic_id) as Record<string, any> | undefined;
  }

  const reasons: string[] = [];
  const sensitivityFlags = parseJsonSafe<string[]>(content.sensitivity_flags_json, []);
  const avoidTopics = parseJsonSafe<string[]>(profile?.topics_to_avoid_json, []);
  const autoSettings = parseJsonSafe<{
    requireApprovalForBreakingNews?: boolean;
    requireApprovalForSensitiveTopics?: boolean;
    minCredibilityScore?: number;
    minRelevanceScore?: number;
  }>(profile?.automation_settings_json, {});

  if (controls?.emergency_shutdown) {
    reasons.push('Global emergency shutdown is active.');
  }
  if (page.emergency_paused) {
    reasons.push('Page automation is paused.');
  }
  if (!controls?.auto_publish_enabled) {
    reasons.push('Workspace automatic publishing is disabled.');
  }
  if (!page.auto_publish_enabled) {
    reasons.push('Page automatic publishing is disabled (approval required).');
  }
  if (permissions && permissions.status !== 'GRANTED') {
    reasons.push(`Meta permission pages_manage_posts is ${permissions.status}.`);
  }

  if (sensitivityFlags.length > 0 && autoSettings.requireApprovalForSensitiveTopics !== false) {
    reasons.push(`Content flagged for review: ${sensitivityFlags.join(', ')}.`);
  }

  const lowerBody = `${content.headline} ${content.body_text}`.toLowerCase();
  for (const kw of SENSITIVE_KEYWORDS) {
    if (lowerBody.includes(kw)) {
      reasons.push(`Sensitive keyword detected ("${kw}").`);
      break;
    }
  }

  for (const avoid of avoidTopics) {
    if (avoid && lowerBody.includes(avoid.toLowerCase())) {
      reasons.push(`Matches Page topic-to-avoid rule ("${avoid}").`);
    }
  }

  const forbiddenPhrases = parseJsonSafe<string[]>(profile?.forbidden_phrases_json, []);
  for (const phrase of forbiddenPhrases) {
    if (phrase && lowerBody.includes(String(phrase).toLowerCase())) {
      reasons.push(`Contains forbidden brand phrase ("${phrase}").`);
    }
  }

  const similar = findSimilarPosts(
    params.workspaceId,
    params.pageId,
    `${content.headline || ''} ${content.body_text || ''}`
  );
  const closest = similar[0];
  if (closest && closest.similarity >= 0.8) {
    reasons.push(`Near-duplicate of recent post "${closest.headline.slice(0, 60)}" (${Math.round(closest.similarity * 100)}% similar).`);
  } else if (closest && closest.similarity >= 0.6) {
    reasons.push(`High topical overlap with recent post "${closest.headline.slice(0, 60)}" (${Math.round(closest.similarity * 100)}% similar) — review for repetition.`);
  }

  if (topic?.credibility_status === 'UNVERIFIED_CLAIM') {
    reasons.push('Topic credibility is marked UNVERIFIED_CLAIM.');
  } else if (
    topic?.credibility_status === 'DEVELOPING_STORY' &&
    autoSettings.requireApprovalForBreakingNews !== false
  ) {
    reasons.push('Developing breaking story requires human verification before publishing.');
  }

  const minCred = autoSettings.minCredibilityScore ?? 70;
  const minRel = autoSettings.minRelevanceScore ?? 65;
  if (topicScore && topicScore.source_credibility < minCred) {
    reasons.push(`Source credibility score (${topicScore.source_credibility}) below threshold (${minCred}).`);
  }
  if (topicScore && topicScore.composite_relevance_score < minRel) {
    reasons.push(`Page relevance score (${topicScore.composite_relevance_score}) below threshold (${minRel}).`);
  }

  if ((content.confidence_score ?? 0) < 75) {
    reasons.push(`AI confidence score (${content.confidence_score}%) is below 75%.`);
  }

  const minW = profile?.target_word_count_min ?? 60;
  const maxW = profile?.target_word_count_max ?? 140;
  if (content.word_count < Math.max(30, minW - 40) || content.word_count > maxW + 80) {
    reasons.push(`Word count (${content.word_count}) deviates from target range (${minW}-${maxW}).`);
  }

  const requiresApproval = reasons.length > 0;
  const recommendedLifecycleStatus: PostLifecycleStatus = requiresApproval ? 'REVIEW' : 'AUTO_APPROVED';

  // Risk classification per master prompt safety gate
  const highRiskTerms = ['medical', 'financial', 'legal', 'political', 'crisis', 'discriminat', 'deceptive', 'threat', 'lawsuit', 'election'];
  let riskClassification: 'LOW' | 'MEDIUM' | 'HIGH' = 'LOW';
  if (requiresApproval) {
    const combined = `${sensitivityFlags.join(' ')} ${reasons.join(' ')}`.toLowerCase();
    if (highRiskTerms.some((t) => combined.includes(t)) || topic?.credibility_status === 'UNVERIFIED_CLAIM') {
      riskClassification = 'HIGH';
    } else {
      riskClassification = 'MEDIUM';
    }
  }

  db.prepare(
    `UPDATE generated_content
     SET requires_approval = ?, approval_reason = ?, lifecycle_status = ?, risk_classification = ?, updated_at = datetime('now')
     WHERE id = ? AND workspace_id = ?`
  ).run(
    requiresApproval ? 1 : 0,
    reasons.join(' '),
    recommendedLifecycleStatus,
    riskClassification,
    params.contentId,
    params.workspaceId
  );


  return {
    requiresApproval,
    reasons,
    recommendedLifecycleStatus,
    riskClassification,
    canAutoPublish: !requiresApproval,
  };
}
