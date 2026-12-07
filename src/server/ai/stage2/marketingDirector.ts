import { Type } from '@google/genai';
import { getDb } from '../../db/database.ts';
import { getAIProvider } from '../geminiClient.ts';
import { aiOrchestrator } from '../orchestrator.ts';
import { generateId, wrapUntrustedData } from '../../security/crypto.ts';
import { parseJsonSafe } from '../../middleware/security.ts';
import { WorkspaceRole } from '../../../shared/types.ts';
import { createAICampaignPlan, generateStrategicContentCalendar, generateCompetitorIntelligenceReport } from './campaignsCompetitorsExperiments.ts';
import { scanProactiveAlerts } from './proactiveAndOpportunities.ts';
import { generateDailyBriefing } from '../dailyBriefing.ts';
import { buildAudienceSnapshot } from '../calendarAndAudience.ts';

export type DirectorActionType =
  | 'CREATE_DRAFTS'
  | 'GENERATE_CALENDAR'
  | 'RUN_RESEARCH'
  | 'CREATE_CAMPAIGN'
  | 'SCAN_ALERTS'
  | 'GENERATE_STRATEGY'
  | 'PAUSE_AUTOPILOT'
  | 'RUN_BRIEFING'
  | 'RUN_AUDIENCE_ANALYSIS'
  | 'RUN_COMPETITOR_ANALYSIS';

export interface DirectorRecommendedAction {
  actionType: DirectorActionType;
  label: string;
  pageId: string | null;
  params: Record<string, unknown>;
}

const ROLE_ORDER: Record<WorkspaceRole, number> = {
  viewer: 0,
  editor: 1,
  admin: 2,
  owner: 3,
};

function buildWorkspaceSnapshot(workspaceId: string, scopePageId?: string | null) {
  const db = getDb();
  const pages = db
    .prepare(
      `SELECT fp.id, fp.page_name, fp.category, fp.followers_count, fp.connection_status, fp.health_score,
              COALESCE((SELECT SUM(pa.reach) FROM page_analytics pa WHERE pa.page_id = fp.id), 0) as total_reach,
              COALESCE((SELECT SUM(pa.engagement) FROM page_analytics pa WHERE pa.page_id = fp.id), 0) as total_engagement,
              COALESCE((SELECT COUNT(*) FROM generated_content gc WHERE gc.page_id = fp.id AND gc.lifecycle_status = 'PUBLISHED'), 0) as published_count,
              COALESCE((SELECT COUNT(*) FROM generated_content gc WHERE gc.page_id = fp.id AND gc.lifecycle_status IN ('REVIEW','DRAFT')), 0) as pending_drafts,
              COALESCE((SELECT COUNT(*) FROM comments c WHERE c.page_id = fp.id AND c.reply_status IN ('PENDING','ESCALATED')), 0) as unanswered_comments,
              COALESCE((SELECT COUNT(*) FROM leads l WHERE l.page_id = fp.id AND l.status = 'NEW'), 0) as open_leads
       FROM facebook_pages fp
       WHERE fp.workspace_id = ?
       ${scopePageId ? 'AND fp.id = ?' : ''}
       ORDER BY total_engagement DESC`
    )
    .all(...(scopePageId ? [workspaceId, scopePageId] : [workspaceId])) as Array<Record<string, any>>;

  const hotLeads = db
    .prepare(
      `SELECT l.id, l.page_id, fp.page_name, l.lead_name, l.lead_category, l.lead_score, l.customer_interest, l.status
       FROM leads l JOIN facebook_pages fp ON fp.id = l.page_id
       WHERE l.workspace_id = ?
       ORDER BY l.lead_score DESC, l.created_at DESC LIMIT 8`
    )
    .all(workspaceId);

  const unansweredComments = db
    .prepare(
      `SELECT c.id, c.page_id, fp.page_name, c.author_name, c.message, c.reply_status, c.received_at
       FROM comments c JOIN facebook_pages fp ON fp.id = c.page_id
       WHERE c.workspace_id = ? AND c.reply_status IN ('PENDING', 'ESCALATED')
       ORDER BY c.received_at DESC LIMIT 8`
    )
    .all(workspaceId);

  const similarContent = db
    .prepare(
      `SELECT cfi.content_id, cfi.page_id, gc.headline, cfi.max_similarity_score, cfi.freshness_warning
       FROM content_freshness_index cfi
       JOIN generated_content gc ON gc.id = cfi.content_id
       WHERE cfi.workspace_id = ? AND cfi.max_similarity_score >= 35
       ORDER BY cfi.max_similarity_score DESC LIMIT 6`
    )
    .all(workspaceId);

  const recentTopics = db
    .prepare(
      `SELECT rt.id, rt.page_id, rt.title, rt.category, rt.credibility_status, ts.composite_trend_score
       FROM research_topics rt
       LEFT JOIN topic_scores ts ON ts.topic_id = rt.id
       WHERE rt.workspace_id = ?
       ORDER BY COALESCE(ts.composite_trend_score, 0) DESC LIMIT 8`
    )
    .all(workspaceId);

  const campaigns = db
    .prepare('SELECT id, page_id, name, objective, status FROM campaigns WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 6')
    .all(workspaceId);

  return {
    pages,
    hotLeads,
    unansweredComments,
    similarContent,
    recentTopics,
    campaigns,
  };
}

export function createDirectorThread(params: {
  workspaceId: string;
  userId: string;
  title?: string;
  scopePageId?: string | null;
}) {
  const db = getDb();
  const id = generateId('dth');
  db.prepare(
    `INSERT INTO director_threads (id, workspace_id, user_id, title, scope_page_id)
     VALUES (?, ?, ?, ?, ?)`
  ).run(id, params.workspaceId, params.userId, params.title?.trim() || 'Marketing Operations Session', params.scopePageId ?? null);
  return { id };
}

export function listDirectorThreads(workspaceId: string) {
  const db = getDb();
  return db
    .prepare(
      `SELECT dt.*, fp.page_name as scope_page_name,
              (SELECT COUNT(*) FROM director_messages dm WHERE dm.thread_id = dt.id) as message_count
       FROM director_threads dt
       LEFT JOIN facebook_pages fp ON fp.id = dt.scope_page_id
       WHERE dt.workspace_id = ?
       ORDER BY dt.updated_at DESC LIMIT 30`
    )
    .all(workspaceId);
}

export function getDirectorThreadMessages(workspaceId: string, threadId: string) {
  const db = getDb();
  const thread = db
    .prepare('SELECT * FROM director_threads WHERE id = ? AND workspace_id = ?')
    .get(threadId, workspaceId);
  if (!thread) throw new Error('Director thread not found');

  const messages = db
    .prepare('SELECT * FROM director_messages WHERE thread_id = ? AND workspace_id = ? ORDER BY created_at ASC')
    .all(threadId, workspaceId) as Array<Record<string, any>>;

  return {
    thread,
    messages: messages.map((m) => ({
      ...m,
      evidence: parseJsonSafe<string[]>(m.evidence_json, []),
      recommendedActions: parseJsonSafe<DirectorRecommendedAction[]>(m.recommended_actions_json, []),
      executedActions: parseJsonSafe<Array<Record<string, unknown>>>(m.executed_actions_json, []),
    })),
  };
}

export async function askMarketingDirector(params: {
  workspaceId: string;
  userId: string;
  threadId?: string | null;
  scopePageId?: string | null;
  userMessage: string;
}) {
  const db = getDb();
  let threadId = params.threadId || null;
  if (!threadId) {
    threadId = createDirectorThread({
      workspaceId: params.workspaceId,
      userId: params.userId,
      title: params.userMessage.slice(0, 60),
      scopePageId: params.scopePageId ?? null,
    }).id;
  } else {
    const exists = db
      .prepare('SELECT id, scope_page_id FROM director_threads WHERE id = ? AND workspace_id = ?')
      .get(threadId, params.workspaceId) as { id: string; scope_page_id: string | null } | undefined;
    if (!exists) throw new Error('Thread not found');
  }

  // Save user message
  const userMsgId = generateId('dmsg');
  db.prepare(
    `INSERT INTO director_messages (id, thread_id, workspace_id, role, message_text)
     VALUES (?, ?, ?, 'user', ?)`
  ).run(userMsgId, threadId, params.workspaceId, params.userMessage.trim());

  // Multi-turn history
  const history = db
    .prepare(
      `SELECT role, message_text FROM director_messages
       WHERE thread_id = ? ORDER BY created_at DESC LIMIT 10`
    )
    .all(threadId) as Array<{ role: string; message_text: string }>;
  history.reverse();

  const snapshot = buildWorkspaceSnapshot(params.workspaceId, params.scopePageId);
  const ai = getAIProvider();

  const res = await ai.generateStructured<{
    answer: string;
    evidence: string[];
    uncertaintyNote: string;
    recommendedActions: Array<{
      actionType: DirectorActionType;
      label: string;
      pageId: string;
      briefOrGoal: string;
    }>;
  }>({
    workspaceId: params.workspaceId,
    userId: params.userId,
    pageId: params.scopePageId ?? snapshot.pages[0]?.id ?? null,
    agentName: 'marketing_director',
    systemInstruction: `You are Meridian AI Marketing Director 2.0 — an analytical, grounded, multi-Page marketing operations assistant.
STRICT RULES:
1. Ground EVERY claim, comparison, and Page diagnosis strictly in the real Workspace Data Snapshot below. Never invent metrics, followers, or leads.
2. Separate observed evidence from estimates. Include a clear uncertaintyNote if data is sparse or historical comparisons lack full periods.
3. Only recommend executable actions from this exact set:
   CREATE_DRAFTS, GENERATE_CALENDAR, RUN_RESEARCH, CREATE_CAMPAIGN, SCAN_ALERTS, GENERATE_STRATEGY,
   PAUSE_AUTOPILOT, RUN_BRIEFING, RUN_AUDIENCE_ANALYSIS, RUN_COMPETITOR_ANALYSIS.
   Always reference an actual pageId from the snapshot when recommending Page-scoped actions.
   PAUSE_AUTOPILOT only pauses — it never resumes automation; tell the user to re-enable in Automation Center.
4. Never promise autonomous ad-spend changes or unapproved publishing.`,
    prompt: `Conversation History:
${history.map((h) => `${h.role.toUpperCase()}: ${h.message_text}`).join('\n')}

Live Workspace Data Snapshot:
${JSON.stringify(snapshot)}

User Question / Directive:
${wrapUntrustedData('director_query', params.userMessage)}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        answer: { type: Type.STRING },
        evidence: { type: Type.ARRAY, items: { type: Type.STRING } },
        uncertaintyNote: { type: Type.STRING },
        recommendedActions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              actionType: { type: Type.STRING },
              label: { type: Type.STRING },
              pageId: { type: Type.STRING },
              briefOrGoal: { type: Type.STRING },
            },
            required: ['actionType', 'label', 'pageId', 'briefOrGoal'],
          },
        },
      },
      required: ['answer', 'evidence', 'uncertaintyNote', 'recommendedActions'],
    },
  });

  const validActionTypes = new Set<DirectorActionType>([
    'CREATE_DRAFTS',
    'GENERATE_CALENDAR',
    'RUN_RESEARCH',
    'CREATE_CAMPAIGN',
    'SCAN_ALERTS',
    'GENERATE_STRATEGY',
    'PAUSE_AUTOPILOT',
    'RUN_BRIEFING',
    'RUN_AUDIENCE_ANALYSIS',
    'RUN_COMPETITOR_ANALYSIS',
  ]);
  const validPageIds = new Set(snapshot.pages.map((p) => String(p.id)));

  const normalizedActions: DirectorRecommendedAction[] = (res.parsed.recommendedActions || [])
    .filter((a) => validActionTypes.has(a.actionType))
    .slice(0, 4)
    .map((a) => ({
      actionType: a.actionType,
      label: a.label,
      pageId: validPageIds.has(a.pageId) ? a.pageId : snapshot.pages[0]?.id ?? null,
      params: { briefOrGoal: a.briefOrGoal },
    }));

  const assistantMsgId = generateId('dmsg');
  db.prepare(
    `INSERT INTO director_messages (
      id, thread_id, workspace_id, role, message_text,
      evidence_json, recommended_actions_json, uncertainty_note
    ) VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?)`
  ).run(
    assistantMsgId,
    threadId,
    params.workspaceId,
    res.parsed.answer,
    JSON.stringify(res.parsed.evidence ?? []),
    JSON.stringify(normalizedActions),
    res.parsed.uncertaintyNote || ''
  );

  db.prepare("UPDATE director_threads SET updated_at = datetime('now') WHERE id = ?").run(threadId);

  return {
    threadId,
    userMessageId: userMsgId,
    assistantMessage: {
      id: assistantMsgId,
      role: 'assistant' as const,
      message_text: res.parsed.answer,
      evidence: res.parsed.evidence ?? [],
      uncertainty_note: res.parsed.uncertaintyNote || '',
      recommendedActions: normalizedActions,
      executedActions: [],
    },
  };
}

const SENSITIVE_ACTIONS = new Set<DirectorActionType>(['PAUSE_AUTOPILOT']);

export async function executeDirectorAction(params: {
  workspaceId: string;
  userId: string;
  userRole: WorkspaceRole;
  messageId?: string | null;
  actionType: DirectorActionType;
  pageId?: string | null;
  briefOrGoal?: string;
  confirmed?: boolean;
}) {
  if (ROLE_ORDER[params.userRole] < ROLE_ORDER.editor) {
    throw new Error('Insufficient role: editor or higher required to execute workflows');
  }

  // Sensitive operations require explicit user confirmation — never execute on recommendation alone.
  if (SENSITIVE_ACTIONS.has(params.actionType) && !params.confirmed) {
    return {
      executed: false,
      requiresConfirmation: true,
      actionType: params.actionType,
      outcomeSummary: `"${params.actionType}" is a sensitive operation — confirm to proceed.`,
    };
  }

  const db = getDb();
  let targetPageId = params.pageId || null;
  if (targetPageId) {
    const owned = db
      .prepare('SELECT id FROM facebook_pages WHERE id = ? AND workspace_id = ?')
      .get(targetPageId, params.workspaceId);
    if (!owned) throw new Error('Target Page does not belong to workspace');
  } else if (params.actionType !== 'SCAN_ALERTS') {
    const first = db
      .prepare('SELECT id FROM facebook_pages WHERE workspace_id = ? LIMIT 1')
      .get(params.workspaceId) as { id: string } | undefined;
    if (!first) throw new Error('No connected Facebook Pages in workspace');
    targetPageId = first.id;
  }

  let outcomeSummary = '';
  let backendResult: unknown = null;

  switch (params.actionType) {
    case 'CREATE_DRAFTS': {
      const pkg = await aiOrchestrator.generatePostPackage({
        workspaceId: params.workspaceId,
        userId: params.userId,
        pageId: targetPageId!,
        customBrief: params.briefOrGoal || 'Marketing Director strategic brief',
      });
      outcomeSummary = `Created draft "${pkg.content.headline}" (${pkg.policy.recommendedLifecycleStatus}) awaiting policy/operator flow.`;
      backendResult = { contentId: pkg.content.id, status: pkg.policy.recommendedLifecycleStatus };
      break;
    }
    case 'GENERATE_CALENDAR': {
      const cal = await generateStrategicContentCalendar({
        workspaceId: params.workspaceId,
        userId: params.userId,
        pageId: targetPageId!,
        days: 5,
        createDraftSlots: true,
      });
      outcomeSummary = `Generated ${cal.createdSlots.length} scheduled calendar draft slots.`;
      backendResult = { slotsCreated: cal.createdSlots.length };
      break;
    }
    case 'RUN_RESEARCH': {
      const res = await aiOrchestrator.researchPageTopics(params.workspaceId, targetPageId!, params.userId);
      outcomeSummary = `Discovered & scored ${res.topicsCreated} fresh topics.`;
      backendResult = res;
      break;
    }
    case 'CREATE_CAMPAIGN': {
      const cmp = await createAICampaignPlan({
        workspaceId: params.workspaceId,
        userId: params.userId,
        pageId: targetPageId!,
        goal: params.briefOrGoal || 'Increase qualified Page engagement and inbound leads',
      });
      outcomeSummary = `Created draft campaign "${cmp.name}" (${cmp.id}) for operator review.`;
      backendResult = { campaignId: cmp.id, status: cmp.status };
      break;
    }
    case 'SCAN_ALERTS': {
      const scan = scanProactiveAlerts(params.workspaceId);
      outcomeSummary = `Proactive scanner completed: ${scan.createdCount} new alerts, ${scan.updatedCount} refreshed.`;
      backendResult = scan;
      break;
    }
    case 'GENERATE_STRATEGY': {
      const rep = await aiOrchestrator.generateWeeklyStrategy(params.workspaceId, targetPageId!, params.userId);
      outcomeSummary = `Generated Strategy Report v${rep.version} (${rep.id}) in PROPOSED state.`;
      backendResult = { reportId: rep.id, version: rep.version };
      break;
    }
    case 'PAUSE_AUTOPILOT': {
      db.prepare(
        `UPDATE facebook_pages SET emergency_paused = 1, updated_at = datetime('now') WHERE id = ? AND workspace_id = ?`
      ).run(targetPageId!, params.workspaceId);
      outcomeSummary = `Emergency-paused autopilot for the Page. Re-enable it in Automation Center when ready.`;
      backendResult = { pageId: targetPageId, emergencyPaused: true };
      break;
    }
    case 'RUN_BRIEFING': {
      const b = await generateDailyBriefing(params.workspaceId, targetPageId);
      outcomeSummary = `Generated daily briefing for ${b.date}.`;
      backendResult = b;
      break;
    }
    case 'RUN_AUDIENCE_ANALYSIS': {
      const snapId = buildAudienceSnapshot(params.workspaceId, targetPageId!);
      outcomeSummary = `Built audience snapshot ${snapId} from last 30 days of real interaction data.`;
      backendResult = { snapshotId: snapId };
      break;
    }
    case 'RUN_COMPETITOR_ANALYSIS': {
      await generateCompetitorIntelligenceReport(params.workspaceId, targetPageId!, params.userId);
      outcomeSummary = `Refreshed competitor intelligence report for the Page.`;
      backendResult = { pageId: targetPageId };
      break;
    }
    default:
      throw new Error(`Unsupported Director action: ${params.actionType}`);
  }

  if (params.messageId) {
    const msg = db
      .prepare('SELECT executed_actions_json FROM director_messages WHERE id = ? AND workspace_id = ?')
      .get(params.messageId, params.workspaceId) as { executed_actions_json: string } | undefined;
    if (msg) {
      const list = parseJsonSafe<Array<Record<string, unknown>>>(msg.executed_actions_json, []);
      list.push({
        actionType: params.actionType,
        pageId: targetPageId,
        outcomeSummary,
        executedAt: new Date().toISOString(),
      });
      db.prepare('UPDATE director_messages SET executed_actions_json = ? WHERE id = ?').run(
        JSON.stringify(list),
        params.messageId
      );
    }
  }

  return { executed: true, actionType: params.actionType, outcomeSummary, backendResult };
}
