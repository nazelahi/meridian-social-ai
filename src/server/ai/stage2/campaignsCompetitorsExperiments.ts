import { Type } from '@google/genai';
import { getDb } from '../../db/database.ts';
import { queueLocalChange } from '../../db/supabaseSync.ts';
import { getAIProvider } from '../geminiClient.ts';
import { generateId, wrapUntrustedData } from '../../security/crypto.ts';
import { parseJsonSafe } from '../../middleware/security.ts';
import { RepurposeFormat } from '../../../shared/types.ts';
import { checkAndIndexContentFreshness, searchRelevantPageKnowledge } from './knowledgeAndFreshness.ts';

// ---- 1. CAMPAIGN INTELLIGENCE ----
export async function createAICampaignPlan(params: {
  workspaceId: string;
  userId?: string | null;
  pageId: string;
  goal: string;
  productOrOffer?: string;
  durationDays?: number;
}) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(params.pageId, params.workspaceId) as Record<string, any> | undefined;
  if (!page) throw new Error('Page not found');

  const profile = db
    .prepare('SELECT * FROM page_intelligence_profiles WHERE page_id = ?')
    .get(params.pageId) as Record<string, any> | undefined;

  const kb = searchRelevantPageKnowledge(params.workspaceId, params.pageId, `${params.goal} ${params.productOrOffer || ''}`, 5);
  const days = Math.max(3, Math.min(30, Number(params.durationDays || 14)));

  const ai = getAIProvider();
  const res = await ai.generateStructured<{
    name: string;
    objective: string;
    targetAudience: string;
    keyThemes: string[];
    schedulePlan: Array<{ dayOffset: number; angle: string; format: string; bestWindow: string }>;
    creativeConcepts: Array<{ title: string; visualHook: string; headlineIdea: string }>;
    ctaStrategy: string;
    leadCapturePlan: string;
    successMetrics: string[];
  }>({
    workspaceId: params.workspaceId,
    userId: params.userId,
    pageId: params.pageId,
    agentName: 'campaign_planner',
    systemInstruction: `You are a Facebook Page Campaign Strategist for "${page.page_name}".
Design a realistic, structured ${days}-day Facebook marketing campaign.
IMPORTANT: Never promise guaranteed ad ROI or alter ad budgets autonomously; state organic + optional operator-approved boosted reach recommendations only.`,
    prompt: `Page Niche: ${profile?.niche || page.category}
Audience: ${profile?.audience_summary || 'Page followers'}
Campaign Goal: ${wrapUntrustedData('goal', params.goal)}
Product / Offer: ${wrapUntrustedData('offer', params.productOrOffer || 'Core offering')}
Verified Page Knowledge:\n${kb.map((k) => `- ${k.title}: ${k.content}`).join('\n') || 'None supplied'}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        objective: { type: Type.STRING },
        targetAudience: { type: Type.STRING },
        keyThemes: { type: Type.ARRAY, items: { type: Type.STRING } },
        schedulePlan: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              dayOffset: { type: Type.NUMBER },
              angle: { type: Type.STRING },
              format: { type: Type.STRING },
              bestWindow: { type: Type.STRING },
            },
            required: ['dayOffset', 'angle', 'format', 'bestWindow'],
          },
        },
        creativeConcepts: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              visualHook: { type: Type.STRING },
              headlineIdea: { type: Type.STRING },
            },
            required: ['title', 'visualHook', 'headlineIdea'],
          },
        },
        ctaStrategy: { type: Type.STRING },
        leadCapturePlan: { type: Type.STRING },
        successMetrics: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'name',
        'objective',
        'targetAudience',
        'keyThemes',
        'schedulePlan',
        'creativeConcepts',
        'ctaStrategy',
        'leadCapturePlan',
        'successMetrics',
      ],
    },
  });

  const plan = res.parsed;
  const id = generateId('cmp');
  const startDate = new Date().toISOString().slice(0, 10);
  const endDate = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  db.prepare(
    `INSERT INTO campaigns (
      id, workspace_id, page_id, name, objective, target_audience,
      key_themes_json, schedule_plan_json, creative_concepts_json,
      cta_strategy, lead_capture_plan, success_metrics_json,
      status, start_date, end_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?)`
  ).run(
    id,
    params.workspaceId,
    params.pageId,
    plan.name,
    plan.objective,
    plan.targetAudience,
    JSON.stringify(plan.keyThemes ?? []),
    JSON.stringify(plan.schedulePlan ?? []),
    JSON.stringify(plan.creativeConcepts ?? []),
    plan.ctaStrategy,
    plan.leadCapturePlan,
    JSON.stringify(plan.successMetrics ?? []),
    startDate,
    endDate
  );

  return { id, status: 'DRAFT', startDate, endDate, ...plan };
}

export async function generateCampaignOptimizationRecommendations(
  workspaceId: string,
  campaignId: string,
  userId?: string | null
) {
  const db = getDb();
  const campaign = db
    .prepare('SELECT * FROM campaigns WHERE id = ? AND workspace_id = ?')
    .get(campaignId, workspaceId) as Record<string, any> | undefined;
  if (!campaign) throw new Error('Campaign not found');

  const leadsAttributed = db
    .prepare('SELECT COUNT(*) as cnt, AVG(lead_score) as avgScore FROM leads WHERE attributed_campaign_id = ?')
    .get(campaignId) as { cnt: number; avgScore: number | null };

  const analytics = db
    .prepare('SELECT AVG(engagement) as avgEng, AVG(reach) as avgReach FROM page_analytics WHERE page_id = ?')
    .get(campaign.page_id) as { avgEng: number | null; avgReach: number | null };

  const ai = getAIProvider();
  const res = await ai.generateStructured<{
    recommendations: Array<{ recommendationType: string; rationale: string; proposedChange: string }>;
  }>({
    workspaceId,
    userId,
    pageId: campaign.page_id,
    agentName: 'campaign_planner',
    systemInstruction: `Provide practical campaign optimization recommendations that require operator approval. NEVER suggest changing ad spend automatically.`,
    prompt: `Campaign: ${campaign.name} (${campaign.objective})
Status: ${campaign.status}
Attributed Leads: ${leadsAttributed.cnt}, Avg Lead Score: ${Math.round(leadsAttributed.avgScore || 0)}
Page Avg Reach: ${Math.round(analytics.avgReach || 0)}, Avg Engagement: ${Math.round(analytics.avgEng || 0)}
Themes: ${campaign.key_themes_json}
CTA Strategy: ${campaign.cta_strategy}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        recommendations: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              recommendationType: { type: Type.STRING },
              rationale: { type: Type.STRING },
              proposedChange: { type: Type.STRING },
            },
            required: ['recommendationType', 'rationale', 'proposedChange'],
          },
        },
      },
      required: ['recommendations'],
    },
  });

  const saved: Array<Record<string, any>> = [];
  for (const r of (res.parsed.recommendations || []).slice(0, 4)) {
    const id = generateId('cmprec');
    db.prepare(
      `INSERT INTO campaign_recommendations (
        id, workspace_id, campaign_id, recommendation_type, rationale, proposed_change, requires_approval
      ) VALUES (?, ?, ?, ?, ?, ?, 1)`
    ).run(id, workspaceId, campaignId, r.recommendationType, r.rationale, r.proposedChange);
    saved.push({ id, ...r, status: 'PROPOSED' });
  }
  return saved;
}

// ---- 2. COMPETITOR INTELLIGENCE ----
export async function generateCompetitorIntelligenceReport(
  workspaceId: string,
  pageId: string,
  userId?: string | null
) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(pageId, workspaceId) as Record<string, any> | undefined;
  if (!page) throw new Error('Page not found');

  const competitors = db
    .prepare('SELECT * FROM competitors WHERE workspace_id = ? AND page_id = ?')
    .all(workspaceId, pageId) as Array<Record<string, any>>;
  if (competitors.length === 0) {
    throw new Error('Add at least one competitor profile for this Page before generating a report');
  }

  const ai = getAIProvider();
  const res = await ai.generateStructured<{
    summary: string;
    contentGaps: Array<{ gap: string; whyItMatters: string; opportunityScore: number }>;
    differentiationIdeas: Array<{ title: string; angle: string }>;
    overallOpportunityScore: number;
  }>({
    workspaceId,
    userId,
    pageId,
    agentName: 'competitor_intelligence',
    systemInstruction: `Analyze competitor positioning strictly from the observed public notes and niche provided.
HONESTY RULE: Never fabricate private competitor reach, ad spend, or internal revenue metrics. Clearly focus on observable content angles, positioning gaps, and differentiation ideas.`,
    prompt: `Our Page: ${page.page_name} (${page.category})
Competitors:\n${competitors
      .map(
        (c) =>
          `- ${c.competitor_name} | Niche: ${c.niche} | URL: ${c.facebook_url || 'N/A'} | Observed Notes: ${wrapUntrustedData('competitor_notes', c.public_notes || '')}`
      )
      .join('\n')}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        contentGaps: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              gap: { type: Type.STRING },
              whyItMatters: { type: Type.STRING },
              opportunityScore: { type: Type.NUMBER },
            },
            required: ['gap', 'whyItMatters', 'opportunityScore'],
          },
        },
        differentiationIdeas: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              angle: { type: Type.STRING },
            },
            required: ['title', 'angle'],
          },
        },
        overallOpportunityScore: { type: Type.NUMBER },
      },
      required: ['summary', 'contentGaps', 'differentiationIdeas', 'overallOpportunityScore'],
    },
  });

  const reportId = generateId('cmprep');
  const oppScore = Math.max(0, Math.min(100, Math.round(res.parsed.overallOpportunityScore || 75)));
  db.prepare(
    `INSERT INTO competitor_reports (
      id, workspace_id, page_id, summary, content_gaps_json, differentiation_ideas_json, opportunity_score
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    reportId,
    workspaceId,
    pageId,
    res.parsed.summary,
    JSON.stringify(res.parsed.contentGaps ?? []),
    JSON.stringify(res.parsed.differentiationIdeas ?? []),
    oppScore
  );

  db.prepare("UPDATE competitors SET last_analyzed_at = datetime('now') WHERE page_id = ?").run(pageId);
  return { id: reportId, opportunityScore: oppScore, ...res.parsed };
}

// ---- 3. CONTENT EXPERIMENTATION 2.0 ----
export function createContentExperiment(params: {
  workspaceId: string;
  pageId: string;
  title: string;
  hypothesis: string;
  variableTested: string;
  targetMetric: string;
  variantA: Record<string, unknown>;
  variantB: Record<string, unknown>;
  durationDays?: number;
  minSampleSize?: number;
  startImmediately?: boolean;
}) {
  const db = getDb();
  const page = db
    .prepare('SELECT id FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(params.pageId, params.workspaceId);
  if (!page) throw new Error('Page not found');

  // Guard against overlapping running experiments testing the same Page simultaneously
  if (params.startImmediately) {
    const running = db
      .prepare("SELECT id, title FROM content_experiments WHERE page_id = ? AND status = 'RUNNING'")
      .get(params.pageId) as { id: string; title: string } | undefined;
    if (running) {
      throw new Error(
        `Cannot start experiment while "${running.title}" is already RUNNING on this Page. Complete or cancel it first to prevent confounding results.`
      );
    }
  }

  const id = generateId('exp');
  const status = params.startImmediately ? 'RUNNING' : 'DRAFT';
  db.prepare(
    `INSERT INTO content_experiments (
      id, workspace_id, page_id, title, hypothesis, variable_tested, target_metric,
      variant_a_json, variant_b_json, duration_days, min_sample_size, status, started_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.workspaceId,
    params.pageId,
    params.title.trim(),
    params.hypothesis.trim(),
    params.variableTested.trim(),
    params.targetMetric.trim(),
    JSON.stringify(params.variantA ?? {}),
    JSON.stringify(params.variantB ?? {}),
    Math.max(1, Number(params.durationDays || 7)),
    Math.max(50, Number(params.minSampleSize || 500)),
    status,
    params.startImmediately ? new Date().toISOString() : null
  );

  return { id, status };
}

export function transitionExperimentStatus(params: {
  workspaceId: string;
  experimentId: string;
  nextStatus: 'RUNNING' | 'COMPLETED' | 'CANCELLED';
  sampleA?: number;
  sampleB?: number;
  metricRateA?: number;
  metricRateB?: number;
}) {
  const db = getDb();
  const exp = db
    .prepare('SELECT * FROM content_experiments WHERE id = ? AND workspace_id = ?')
    .get(params.experimentId, params.workspaceId) as Record<string, any> | undefined;
  if (!exp) throw new Error('Experiment not found');

  if (params.nextStatus === 'RUNNING') {
    const otherRunning = db
      .prepare("SELECT id, title FROM content_experiments WHERE page_id = ? AND status = 'RUNNING' AND id != ?")
      .get(exp.page_id, exp.id) as { id: string; title: string } | undefined;
    if (otherRunning) {
      throw new Error(
        `Overlap blocked: "${otherRunning.title}" is already RUNNING on this Page. Complete or cancel it first.`
      );
    }
    db.prepare("UPDATE content_experiments SET status = 'RUNNING', started_at = COALESCE(started_at, datetime('now')) WHERE id = ?").run(
      exp.id
    );
    return { id: exp.id, status: 'RUNNING' };
  }

  const sA = params.sampleA ?? exp.current_sample_a ?? 0;
  const sB = params.sampleB ?? exp.current_sample_b ?? 0;
  const rA = params.metricRateA ?? 0;
  const rB = params.metricRateB ?? 0;

  let winner: string | null = null;
  let confidenceNote = `Insufficient sample size (${sA + sB}/${exp.min_sample_size} impressions/observations). Treat outcome as directional only.`;

  if (sA >= exp.min_sample_size / 2 && sB >= exp.min_sample_size / 2) {
    if (Math.abs(rA - rB) < 0.25) {
      winner = 'INCONCLUSIVE';
      confidenceNote = `Both variants performed within 0.25 percentage points (A: ${rA}, B: ${rB}) across ${sA + sB} observations.`;
    } else {
      winner = rA > rB ? 'VARIANT_A' : 'VARIANT_B';
      confidenceNote = `${winner} outperformed (${rA} vs ${rB}) across ${sA} and ${sB} observations.`;
    }
  }

  db.prepare(
    `UPDATE content_experiments
     SET status = ?, current_sample_a = ?, current_sample_b = ?,
         winner_variant = ?, confidence_note = ?, ended_at = datetime('now')
     WHERE id = ?`
  ).run(params.nextStatus, sA, sB, winner, confidenceNote, exp.id);

  return { id: exp.id, status: params.nextStatus, winner, confidenceNote };
}

// ---- 4. 8-FORMAT CONTENT REPURPOSING ----
const REPURPOSE_GUIDANCE: Record<RepurposeFormat, string> = {
  educational: 'Break into a crisp, step-by-step educational breakdown with actionable takeaways (260-360 words).',
  short_engagement: 'Distill into a punchy, scroll-stopping short engagement post (70-130 words) with a discussion trigger.',
  story: 'Reframe as an engaging narrative/case-story opening with a relatable human situation and clear lesson (280-360 words).',
  promotional: 'Adapt into a value-first promotional post highlighting benefits and a clean CTA grounded in verified facts.',
  faq: 'Restructure into a clear 4-question FAQ format addressing common reader doubts.',
  myth_vs_fact: 'Structure as 3 crisp Myth vs. Fact contrasts that clarify misconceptions accurately.',
  question: 'Turn the core insight into a thought-provoking community poll/question post (80-150 words) to drive comments.',
  multi_post_series: 'Write Part 1 of a 3-part serialized deep-dive, explicitly teasing Parts 2 and 3 in the closing.',
};

export async function repurposeContentItem(params: {
  workspaceId: string;
  userId?: string | null;
  contentId: string;
  format: RepurposeFormat;
}) {
  const db = getDb();
  const original = db
    .prepare('SELECT * FROM generated_content WHERE id = ? AND workspace_id = ?')
    .get(params.contentId, params.workspaceId) as Record<string, any> | undefined;
  if (!original) throw new Error('Source content item not found');

  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ?')
    .get(original.page_id) as Record<string, any>;

  const guidance = REPURPOSE_GUIDANCE[params.format] || REPURPOSE_GUIDANCE.educational;
  const ai = getAIProvider();
  const res = await ai.generateStructured<{
    headline: string;
    bodyText: string;
    shortCaption: string;
    callToAction: string;
    hashtags: string[];
  }>({
    workspaceId: params.workspaceId,
    userId: params.userId,
    pageId: original.page_id,
    agentName: 'repurposing',
    systemInstruction: `You are a Facebook Content Repurposing Editor for "${page.page_name}".
Transform the source post into the "${params.format}" format.
Guidance: ${guidance}
Preserve factual accuracy; never copy word-for-word; keep tone authentic in ${original.language}.`,
    prompt: `Source Headline: ${wrapUntrustedData('headline', original.headline)}
Source Body: ${wrapUntrustedData('body', original.body_text)}
Source References: ${original.source_references_json}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        headline: { type: Type.STRING },
        bodyText: { type: Type.STRING },
        shortCaption: { type: Type.STRING },
        callToAction: { type: Type.STRING },
        hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['headline', 'bodyText', 'shortCaption', 'callToAction', 'hashtags'],
    },
  });

  const data = res.parsed;
  const newId = generateId('cnt');
  const wordCount = data.bodyText.trim().split(/\s+/).filter(Boolean).length;

  db.prepare(
    `INSERT INTO generated_content (
      id, workspace_id, page_id, topic_id, headline, body_text, word_count,
      short_caption, hashtags_json, call_to_action, thumbnail_concept, image_prompt,
      source_references_json, content_category, language, tone, confidence_score,
      sensitivity_flags_json, requires_approval, approval_reason, lifecycle_status, idempotency_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'DRAFT', ?)`
  ).run(
    newId,
    params.workspaceId,
    original.page_id,
    original.topic_id,
    data.headline.trim(),
    data.bodyText.trim(),
    wordCount,
    data.shortCaption.trim(),
    JSON.stringify(data.hashtags ?? []),
    data.callToAction.trim(),
    original.thumbnail_concept,
    original.image_prompt,
    original.source_references_json,
    `${original.content_category} · ${params.format}`,
    original.language,
    original.tone,
    original.confidence_score,
    original.sensitivity_flags_json,
    `Repurposed (${params.format}) from "${original.headline}"`,
    generateId('pubidem')
  );

  queueLocalChange({ workspaceId: params.workspaceId, tableName: 'generated_content', recordId: newId, operation: 'INSERT' });

  const freshness = checkAndIndexContentFreshness({
    workspaceId: params.workspaceId,
    pageId: original.page_id,
    contentId: newId,
    headline: data.headline,
    bodyText: data.bodyText,
    hashtags: data.hashtags ?? [],
  });

  return { id: newId, format: params.format, wordCount, freshness, ...data };
}

// ---- 5. AI STRATEGIC CALENDAR GENERATOR ----
export async function generateStrategicContentCalendar(params: {
  workspaceId: string;
  userId?: string | null;
  pageId: string;
  days?: number;
  createDraftSlots?: boolean;
}) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(params.pageId, params.workspaceId) as Record<string, any> | undefined;
  if (!page) throw new Error('Page not found');

  const profile = db
    .prepare('SELECT * FROM page_intelligence_profiles WHERE page_id = ?')
    .get(params.pageId) as Record<string, any> | undefined;
  const schedule = db
    .prepare('SELECT * FROM publishing_schedules WHERE page_id = ?')
    .get(params.pageId) as Record<string, any> | undefined;
  const topics = db
    .prepare(
      `SELECT rt.id, rt.title, rt.category FROM research_topics rt
       LEFT JOIN topic_scores ts ON ts.topic_id = rt.id
       WHERE rt.page_id = ? ORDER BY COALESCE(ts.composite_trend_score, 0) DESC LIMIT 8`
    )
    .all(params.pageId) as Array<Record<string, any>>;

  const numDays = Math.max(3, Math.min(14, Number(params.days || 7)));
  const preferredHours = parseJsonSafe<number[]>(schedule?.preferred_hours_json, [9, 13, 18]);

  const ai = getAIProvider();
  const res = await ai.generateStructured<{
    strategySummary: string;
    slots: Array<{
      dayOffset: number;
      hourLocal: number;
      pillar: string;
      format: string;
      headlineIdea: string;
      brief: string;
      goal: string;
    }>;
  }>({
    workspaceId: params.workspaceId,
    userId: params.userId,
    pageId: params.pageId,
    agentName: 'strategy_learning',
    systemInstruction: `Build a balanced ${numDays}-day Facebook strategic content calendar for "${page.page_name}".
Rotate content pillars (Education, Authority/Industry Trend, Community Question, Product/Case Insight, Behind-the-Scenes) so consecutive days feel fresh and non-repetitive.`,
    prompt: `Niche: ${profile?.niche || page.category}
Preferred Hours: ${JSON.stringify(preferredHours)}
Available Researched Topics: ${JSON.stringify(topics)}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        strategySummary: { type: Type.STRING },
        slots: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              dayOffset: { type: Type.NUMBER },
              hourLocal: { type: Type.NUMBER },
              pillar: { type: Type.STRING },
              format: { type: Type.STRING },
              headlineIdea: { type: Type.STRING },
              brief: { type: Type.STRING },
              goal: { type: Type.STRING },
            },
            required: ['dayOffset', 'hourLocal', 'pillar', 'format', 'headlineIdea', 'brief', 'goal'],
          },
        },
      },
      required: ['strategySummary', 'slots'],
    },
  });

  const createdSlots: Array<{ contentId: string; scheduledFor: string; headline: string; pillar: string }> = [];
  if (params.createDraftSlots !== false) {
    const base = new Date();
    for (const slot of (res.parsed.slots || []).slice(0, numDays)) {
      const target = new Date(base.getTime() + Math.max(1, Math.round(slot.dayOffset || 1)) * 86_400_000);
      target.setHours(Math.max(7, Math.min(21, Math.round(slot.hourLocal || preferredHours[0] || 10))), 0, 0, 0);
      const iso = target.toISOString();
      const contentId = generateId('cnt');
      const bodyText = `[Strategic Calendar Plan — ${slot.pillar} | ${slot.format}]\n\nGoal: ${slot.goal}\n\nEditorial Brief: ${slot.brief}\n\n(Operator action: Expand to full 300-400 word post in Content Studio before approving.)`;

      db.prepare(
        `INSERT INTO generated_content (
          id, workspace_id, page_id, headline, body_text, word_count,
          short_caption, hashtags_json, call_to_action, content_category,
          recommended_publish_time, language, tone, confidence_score,
          requires_approval, approval_reason, lifecycle_status, scheduled_for, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 80, 1, 'Calendar slot draft awaiting studio expansion & approval', 'DRAFT', ?, ?)`
      ).run(
        contentId,
        params.workspaceId,
        params.pageId,
        slot.headlineIdea.trim(),
        bodyText,
        bodyText.split(/\s+/).length,
        slot.brief.slice(0, 180),
        JSON.stringify([`#${slot.pillar.replace(/[^a-zA-Z0-9]/g, '')}`]),
        'Share your perspective in the comments.',
        slot.pillar,
        iso,
        profile?.preferred_language || 'English',
        profile?.brand_voice || 'Informative',
        iso,
        generateId('pubidem')
      );

      queueLocalChange({ workspaceId: params.workspaceId, tableName: 'generated_content', recordId: contentId, operation: 'INSERT' });

      createdSlots.push({ contentId, scheduledFor: iso, headline: slot.headlineIdea, pillar: slot.pillar });
    }
  }

  return {
    strategySummary: res.parsed.strategySummary,
    slots: res.parsed.slots,
    createdSlots,
  };
}
