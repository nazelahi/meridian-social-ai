import { getDb } from '../db/database.ts';
import { aiOrchestrator } from '../ai/orchestrator.ts';
import { generateId } from '../security/crypto.ts';
import { parseJsonSafe } from '../middleware/security.ts';
import { scanProactiveAlerts } from '../ai/stage2/proactiveAndOpportunities.ts';

export interface WorkflowCondition {
  field: 'unanswered_comments' | 'open_leads' | 'engagement_drop' | 'pending_drafts';
  operator: 'gte' | 'lte' | 'eq';
  value: number;
}

const MAX_CHAIN_DEPTH = 3;

function evaluateConditions(
  conditions: WorkflowCondition[],
  metrics: Record<string, number>
): { matched: boolean; details: string } {
  if (!conditions || conditions.length === 0) {
    return { matched: true, details: 'No restrictive conditions; trigger matched unconditionally.' };
  }
  const checks: string[] = [];
  let allMatched = true;
  for (const cond of conditions) {
    const actual = metrics[cond.field] ?? 0;
    let ok = false;
    if (cond.operator === 'gte') ok = actual >= cond.value;
    else if (cond.operator === 'lte') ok = actual <= cond.value;
    else if (cond.operator === 'eq') ok = actual === cond.value;
    if (!ok) allMatched = false;
    checks.push(`${cond.field} (${actual}) ${cond.operator} ${cond.value}: ${ok ? 'PASS' : 'FAIL'}`);
  }
  return { matched: allMatched, details: checks.join('; ') };
}

function gatherPageWorkflowMetrics(workspaceId: string, pageId?: string | null): Record<string, number> {
  const db = getDb();
  const scopeFilter = pageId ? 'AND page_id = ?' : '';
  const args = pageId ? [workspaceId, pageId] : [workspaceId];

  const unanswered = db
    .prepare(`SELECT COUNT(*) as cnt FROM comments WHERE workspace_id = ? ${scopeFilter} AND reply_status IN ('PENDING','ESCALATED')`)
    .get(...args) as { cnt: number };
  const openLeads = db
    .prepare(`SELECT COUNT(*) as cnt FROM leads WHERE workspace_id = ? ${scopeFilter} AND status = 'NEW'`)
    .get(...args) as { cnt: number };
  const pendingDrafts = db
    .prepare(`SELECT COUNT(*) as cnt FROM generated_content WHERE workspace_id = ? ${scopeFilter} AND lifecycle_status IN ('DRAFT','REVIEW')`)
    .get(...args) as { cnt: number };

  return {
    unanswered_comments: unanswered.cnt,
    open_leads: openLeads.cnt,
    pending_drafts: pendingDrafts.cnt,
    engagement_drop: 0,
  };
}

export async function runAutomationWorkflow(params: {
  workspaceId: string;
  userId?: string | null;
  workflowId: string;
  dryRun?: boolean;
  chainDepth?: number;
  triggerPayload?: Record<string, unknown>;
}) {
  const db = getDb();
  const wf = db
    .prepare('SELECT * FROM automation_workflows WHERE id = ? AND workspace_id = ?')
    .get(params.workflowId, params.workspaceId) as Record<string, any> | undefined;
  if (!wf) throw new Error('Automation workflow not found');

  const depth = Number(params.chainDepth ?? 0);
  const runId = generateId('wfr');

  // Loop-prevention guard
  if (depth >= MAX_CHAIN_DEPTH) {
    db.prepare(
      `INSERT INTO automation_runs (
        id, workspace_id, workflow_id, page_id, is_dry_run, trigger_payload_json,
        condition_matched, action_taken, status, chain_depth
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 'Blocked by loop guard (max chain depth reached)', 'BLOCKED_LOOP_GUARD', ?)`
    ).run(runId, params.workspaceId, wf.id, wf.page_id ?? null, params.dryRun ? 1 : 0, JSON.stringify(params.triggerPayload ?? {}), depth);
    return { runId, status: 'BLOCKED_LOOP_GUARD', chainDepth: depth };
  }

  // Daily cap guard (skipped in dry-run)
  if (!params.dryRun) {
    const todayRuns = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM automation_runs
         WHERE workflow_id = ? AND is_dry_run = 0 AND created_at >= date('now')`
      )
      .get(wf.id) as { cnt: number };
    if (todayRuns.cnt >= Number(wf.max_executions_per_day || 10)) {
      throw new Error(`Daily execution cap (${wf.max_executions_per_day}) reached for workflow "${wf.name}"`);
    }
  }

  const conditions = parseJsonSafe<WorkflowCondition[]>(wf.conditions_json, []);
  const metrics = gatherPageWorkflowMetrics(params.workspaceId, wf.page_id);
  const evalRes = evaluateConditions(conditions, metrics);

  if (params.dryRun) {
    const status = evalRes.matched ? 'DRY_RUN_MATCHED' : 'DRY_RUN_SKIPPED';
    const actionPreview = evalRes.matched
      ? `Would ${wf.requires_approval ? 'queue for operator approval' : 'execute'}: ${wf.action_type}`
      : 'Conditions did not match; no action would run.';
    db.prepare(
      `INSERT INTO automation_runs (
        id, workspace_id, workflow_id, page_id, is_dry_run, trigger_payload_json,
        condition_matched, ai_analysis_output, action_taken, status, chain_depth
      ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
    ).run(
      runId,
      params.workspaceId,
      wf.id,
      wf.page_id ?? null,
      JSON.stringify(metrics),
      evalRes.matched ? 1 : 0,
      evalRes.details,
      actionPreview,
      status,
      depth
    );
    return { runId, status, conditionMatched: evalRes.matched, details: evalRes.details, actionPreview };
  }

  if (!evalRes.matched) {
    db.prepare(
      `INSERT INTO automation_runs (
        id, workspace_id, workflow_id, page_id, is_dry_run, trigger_payload_json,
        condition_matched, ai_analysis_output, action_taken, status, chain_depth
      ) VALUES (?, ?, ?, ?, 0, ?, 0, ?, 'Skipped: conditions not satisfied', 'DRY_RUN_SKIPPED', ?)`
    ).run(runId, params.workspaceId, wf.id, wf.page_id ?? null, JSON.stringify(metrics), evalRes.details, depth);
    return { runId, status: 'SKIPPED', conditionMatched: false, details: evalRes.details };
  }

  if (wf.requires_approval && !params.triggerPayload?.approvedOverride) {
    db.prepare(
      `INSERT INTO automation_runs (
        id, workspace_id, workflow_id, page_id, is_dry_run, trigger_payload_json,
        condition_matched, ai_analysis_output, action_taken, status, chain_depth
      ) VALUES (?, ?, ?, ?, 0, ?, 1, ?, 'Awaiting human approval before running action', 'AWAITING_APPROVAL', ?)`
    ).run(runId, params.workspaceId, wf.id, wf.page_id ?? null, JSON.stringify(metrics), evalRes.details, depth);
    return { runId, status: 'AWAITING_APPROVAL', conditionMatched: true, details: evalRes.details };
  }

  // Execute safe action
  const targetPageId =
    wf.page_id ||
    ((db.prepare('SELECT id FROM facebook_pages WHERE workspace_id = ? LIMIT 1').get(params.workspaceId) as { id: string } | undefined)?.id ?? null);

  let actionResult = '';
  if (wf.action_type === 'RUN_RESEARCH' && targetPageId) {
    const out = await aiOrchestrator.researchPageTopics(params.workspaceId, targetPageId, params.userId);
    actionResult = `Ran research for ${targetPageId}: ${out.topicsCreated} topics discovered.`;
  } else if (wf.action_type === 'GENERATE_DRAFT' && targetPageId) {
    const out = await aiOrchestrator.generatePostPackage({
      workspaceId: params.workspaceId,
      userId: params.userId,
      pageId: targetPageId,
      customBrief: wf.ai_analysis_prompt || `Automated workflow brief (${wf.name})`,
    });
    actionResult = `Generated draft ${out.content.id} (${out.policy.recommendedLifecycleStatus}).`;
  } else if (wf.action_type === 'SCAN_ALERTS') {
    const out = scanProactiveAlerts(params.workspaceId);
    actionResult = `Proactive alert scan: ${out.createdCount} new, ${out.updatedCount} updated.`;
  } else {
    actionResult = `Executed workflow action ${wf.action_type}`;
  }

  db.prepare(
    `INSERT INTO automation_runs (
      id, workspace_id, workflow_id, page_id, is_dry_run, trigger_payload_json,
      condition_matched, ai_analysis_output, action_taken, status, chain_depth
    ) VALUES (?, ?, ?, ?, 0, ?, 1, ?, ?, 'EXECUTED', ?)`
  ).run(runId, params.workspaceId, wf.id, targetPageId, JSON.stringify(metrics), evalRes.details, actionResult, depth);

  return { runId, status: 'EXECUTED', actionResult };
}
