import { GoogleGenAI } from '@google/genai';
import { getDb } from '../db/database.ts';
import { decryptSecret, encryptSecret, generateId } from '../security/crypto.ts';
import {
  AIConnectionStatus,
  AIKeyScope,
  AIProviderConfigDTO,
  GeminiModelSpec,
  WorkspaceRole,
} from '../../shared/types.ts';

export const GEMINI_MODEL_CATALOG: GeminiModelSpec[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (Balanced Default)',
    tier: 'balanced',
    capabilities: ['Structured JSON', 'Google Search Grounding', 'General & Content'],
    description: 'Recommended balanced model for daily post creation, research synthesis, community replies, and strategy.',
    inputCostPer1MTokensUsd: 0.5,
    outputCostPer1MTokensUsd: 1.5,
    isDefault: true,
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite (Fast & Economical)',
    tier: 'fast',
    capabilities: ['Structured JSON', 'Google Search Grounding', 'Low Latency'],
    description: 'High-speed, low-cost model ideal for high-volume comment triage, lead scoring, and fallback routing.',
    inputCostPer1MTokensUsd: 0.1,
    outputCostPer1MTokensUsd: 0.4,
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon (Advanced Reasoning)',
    tier: 'reasoning',
    capabilities: ['Structured JSON', 'Google Search Grounding', 'Campaign & Strategy'],
    description: 'Stronger analytical reasoning for complex multi-Page Marketing Director diagnostics and campaign planning.',
    inputCostPer1MTokensUsd: 1.25,
    outputCostPer1MTokensUsd: 5.0,
  },
  {
    id: 'gemini-4-argon',
    label: 'Gemini 4 Argon (Deep Strategy)',
    tier: 'reasoning',
    capabilities: ['Structured JSON', 'Google Search Grounding', 'Deep Synthesis'],
    description: 'Deeper competitive intelligence and multi-week narrative synthesis.',
    inputCostPer1MTokensUsd: 2.0,
    outputCostPer1MTokensUsd: 8.0,
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon (Executive Analytical)',
    tier: 'reasoning',
    capabilities: ['Structured JSON', 'Google Search Grounding', 'Root-Cause Analytics'],
    description: 'Maximum reasoning capacity for executive root-cause diagnostics and cross-Page optimization.',
    inputCostPer1MTokensUsd: 3.0,
    outputCostPer1MTokensUsd: 12.0,
  },
];

const SUPPORTED_MODEL_IDS = new Set(GEMINI_MODEL_CATALOG.map((m) => m.id));
const DEPRECATED_MODEL_PATTERN = /^gemini-(?:1\.0|1\.5|2\.0)|^gemini-pro$/i;

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

export class BYOKError extends Error {
  code: string;
  httpStatus: number;
  connectionStatus: AIConnectionStatus;
  retryable: boolean;

  constructor(
    code: string,
    message: string,
    httpStatus = 400,
    connectionStatus: AIConnectionStatus = 'NOT_CONFIGURED',
    retryable = false
  ) {
    super(message);
    this.name = 'BYOKError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.connectionStatus = connectionStatus;
    this.retryable = retryable;
  }
}

export type GeminiSDKClientLike = Pick<GoogleGenAI, 'models'>;
export type GeminiClientFactory = (apiKey: string) => GeminiSDKClientLike;

const defaultGeminiClientFactory: GeminiClientFactory = (apiKey: string) =>
  new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

let activeClientFactory: GeminiClientFactory = defaultGeminiClientFactory;

export function setGeminiClientFactory(factory: GeminiClientFactory | null): void {
  activeClientFactory = factory ?? defaultGeminiClientFactory;
}

export function createGeminiClientWithKey(apiKey: string): GeminiSDKClientLike {
  return activeClientFactory(apiKey);
}

export function maskApiKey(rawKey: string): string {
  const trimmed = String(rawKey || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) {
    return `••••${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function sanitizeAISecretText(input: unknown, rawSecret?: string): string {
  let msg = input instanceof Error ? input.message : String(input ?? 'Unknown AI provider error');
  if (rawSecret && rawSecret.trim().length > 4) {
    msg = msg.split(rawSecret.trim()).join('[REDACTED_KEY]');
  }
  msg = msg.replace(/AIza[0-9A-Za-z_-]{8,}/g, '[REDACTED_KEY]');
  msg = msg.replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED_KEY]');
  msg = msg.replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]');
  return msg.slice(0, 400);
}

export function validateApiKeyInput(rawKey: string): string {
  const key = String(rawKey ?? '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    throw new BYOKError('INVALID_KEY_INPUT', 'A valid Google Gemini API key is required.', 400, 'INVALID_KEY');
  }
  if (/\s/.test(key) || key.length < 16 || key.length > 256) {
    throw new BYOKError(
      'INVALID_KEY_INPUT',
      'Gemini API key format looks invalid (must be 16-256 characters with no spaces).',
      400,
      'INVALID_KEY'
    );
  }
  return key;
}

export function validateSupportedGeminiModel(model?: string | null): string {
  if (!model || !String(model).trim()) {
    return DEFAULT_GEMINI_MODEL;
  }
  const clean = String(model).trim();
  if (DEPRECATED_MODEL_PATTERN.test(clean)) {
    throw new BYOKError(
      'MODEL_UNSUPPORTED',
      `Model "${clean}" is deprecated and not supported. Select an active Gemini model such as ${DEFAULT_GEMINI_MODEL}.`,
      400,
      'MODEL_UNAVAILABLE',
      false
    );
  }
  if (!SUPPORTED_MODEL_IDS.has(clean)) {
    throw new BYOKError(
      'MODEL_UNSUPPORTED',
      `Model "${clean}" is not in the supported Gemini model catalog.`,
      400,
      'MODEL_UNAVAILABLE',
      false
    );
  }
  return clean;
}

export function estimateTokenCostUsd(modelId: string, promptTokens: number, completionTokens: number): number {
  const spec = GEMINI_MODEL_CATALOG.find((m) => m.id === modelId) ?? GEMINI_MODEL_CATALOG[0];
  const inputCost = (Math.max(0, promptTokens) / 1_000_000) * spec.inputCostPer1MTokensUsd;
  const outputCost = (Math.max(0, completionTokens) / 1_000_000) * spec.outputCostPer1MTokensUsd;
  return Number((inputCost + outputCost).toFixed(6));
}

export interface ClassifiedGeminiError {
  connectionStatus: AIConnectionStatus;
  httpStatus: number;
  retryable: boolean;
  userMessage: string;
  errorCode: string;
}

export function classifyGeminiError(err: unknown, rawSecret?: string): ClassifiedGeminiError {
  if (err instanceof BYOKError) {
    return {
      connectionStatus: err.connectionStatus,
      httpStatus: err.httpStatus,
      retryable: err.retryable,
      userMessage: sanitizeAISecretText(err.message, rawSecret),
      errorCode: err.code,
    };
  }

  const anyErr = err as { status?: number; code?: string | number; message?: string } | null;
  const status = Number(anyErr?.status ?? 0);
  const safeMsg = sanitizeAISecretText(err, rawSecret);
  const lower = safeMsg.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    (status === 400 && lower.includes('api key'))
  ) {
    return {
      connectionStatus: 'INVALID_KEY',
      httpStatus: 400,
      retryable: false,
      userMessage: 'Invalid API key. Verify your Gemini API key in Settings.',
      errorCode: 'INVALID_KEY',
    };
  }

  if (
    status === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    return {
      connectionStatus: 'QUOTA_EXCEEDED',
      httpStatus: 429,
      retryable: false,
      userMessage: 'Quota exceeded for this Gemini API key. Check your Google AI Studio quota or billing limits.',
      errorCode: 'QUOTA_EXCEEDED',
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('unauthenticated') ||
    lower.includes('service_disabled') ||
    lower.includes('api_key_service_blocked') ||
    lower.includes('permission')
  ) {
    return {
      connectionStatus: 'AUTH_ERROR',
      httpStatus: 403,
      retryable: false,
      userMessage:
        'Authentication or permission error. Ensure the Generative Language API is enabled and the key permits this request.',
      errorCode: 'AUTH_ERROR',
    };
  }

  if (
    status === 404 ||
    lower.includes('not_found') ||
    (lower.includes('model') && (lower.includes('not found') || lower.includes('unsupported') || lower.includes('unavailable')))
  ) {
    return {
      connectionStatus: 'MODEL_UNAVAILABLE',
      httpStatus: 400,
      retryable: false,
      userMessage: 'Configured Gemini model is unavailable or unsupported for this key. Select another model in Settings.',
      errorCode: 'MODEL_UNAVAILABLE',
    };
  }

  if (
    status >= 500 ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('unavailable') ||
    lower.includes('econnreset') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('fetch failed') ||
    lower.includes('network')
  ) {
    return {
      connectionStatus: 'PROVIDER_UNAVAILABLE',
      httpStatus: 503,
      retryable: true,
      userMessage: 'Gemini provider is temporarily unavailable or timed out. Retry shortly.',
      errorCode: 'PROVIDER_UNAVAILABLE',
    };
  }

  if (status === 400) {
    return {
      connectionStatus: 'INVALID_KEY',
      httpStatus: 400,
      retryable: false,
      userMessage: `Gemini request rejected: ${safeMsg}`,
      errorCode: 'BAD_REQUEST',
    };
  }

  return {
    connectionStatus: 'PROVIDER_UNAVAILABLE',
    httpStatus: 502,
    retryable: true,
    userMessage: `Gemini request failed: ${safeMsg}`,
    errorCode: 'PROVIDER_ERROR',
  };
}

function rowToDTO(row: Record<string, any> | undefined, scope: AIKeyScope, fallbackModel: string): AIProviderConfigDTO {
  if (!row) {
    return {
      id: null,
      scope,
      provider: 'gemini',
      configured: false,
      maskedKey: null,
      selectedModel: fallbackModel,
      connectionStatus: 'NOT_CONFIGURED',
      lastErrorMessage: null,
      lastVerifiedAt: null,
      updatedAt: null,
    };
  }
  return {
    id: String(row.id),
    scope,
    provider: 'gemini',
    configured: true,
    maskedKey: String(row.masked_key),
    selectedModel: String(row.selected_model || fallbackModel),
    connectionStatus: (row.connection_status || 'NOT_CONFIGURED') as AIConnectionStatus,
    lastErrorMessage: row.last_error_message ? String(row.last_error_message) : null,
    lastVerifiedAt: row.last_verified_at ? String(row.last_verified_at) : null,
    updatedAt: row.updated_at ? String(row.updated_at) : null,
  };
}

function assertAdminOrOwner(role: WorkspaceRole): void {
  if (role !== 'owner' && role !== 'admin') {
    throw new BYOKError(
      'FORBIDDEN_WORKSPACE_KEY_ADMIN',
      'Only workspace owners or admins can manage workspace-level Gemini keys and policies.',
      403,
      'AUTH_ERROR'
    );
  }
}

export interface ResolvedGeminiCredential {
  configId: string;
  keyScope: AIKeyScope;
  apiKey: string;
  selectedModel: string;
  ownerUserId: string | null;
}

/**
 * Precedence rules (never silently reads process.env.GEMINI_API_KEY and never accesses another user's personal key):
 * 1. If workspace require_workspace_key === 1 -> workspace key ONLY.
 * 2. Else if userId is provided -> acting user's personal key first; fallback to workspace key if present.
 * 3. Else (background/autonomous execution with userId=null) -> workspace key only.
 */
export function resolveGeminiExecutionContext(params: {
  workspaceId: string;
  userId?: string | null;
  requestedModel?: string | null;
}): ResolvedGeminiCredential {
  const db = getDb();
  const ws = db
    .prepare('SELECT id, gemini_model, require_workspace_key FROM workspaces WHERE id = ?')
    .get(params.workspaceId) as
    | { id: string; gemini_model: string; require_workspace_key: number }
    | undefined;

  if (!ws) {
    throw new BYOKError('WORKSPACE_NOT_FOUND', 'Workspace not found.', 404, 'NOT_CONFIGURED');
  }

  const requireWorkspaceKey = Boolean(ws.require_workspace_key);
  let row: Record<string, any> | undefined;

  if (requireWorkspaceKey) {
    row = db
      .prepare(
        `SELECT * FROM ai_provider_configs
         WHERE workspace_id = ? AND scope = 'workspace' AND provider = 'gemini'
         LIMIT 1`
      )
      .get(params.workspaceId) as Record<string, any> | undefined;

    if (!row) {
      throw new BYOKError(
        'GEMINI_KEY_NOT_CONFIGURED',
        'Workspace policy requires a workspace-managed Gemini API key. Ask a workspace admin to configure it in Settings.',
        400,
        'NOT_CONFIGURED'
      );
    }
  } else {
    if (params.userId) {
      row = db
        .prepare(
          `SELECT * FROM ai_provider_configs
           WHERE workspace_id = ? AND user_id = ? AND scope = 'personal' AND provider = 'gemini'
           LIMIT 1`
        )
        .get(params.workspaceId, params.userId) as Record<string, any> | undefined;
    }

    if (!row) {
      row = db
        .prepare(
          `SELECT * FROM ai_provider_configs
           WHERE workspace_id = ? AND scope = 'workspace' AND provider = 'gemini'
           LIMIT 1`
        )
        .get(params.workspaceId) as Record<string, any> | undefined;
    }

    if (!row) {
      throw new BYOKError(
        'GEMINI_KEY_NOT_CONFIGURED',
        'No Gemini API key is configured for your account or workspace. Add your personal Gemini key in Settings to run AI features.',
        400,
        'NOT_CONFIGURED'
      );
    }
  }

  let decryptedKey = '';
  try {
    decryptedKey = decryptSecret(String(row.encrypted_api_key));
  } catch {
    throw new BYOKError(
      'KEY_DECRYPTION_FAILED',
      'Stored Gemini API key could not be decrypted with the current encryption key. Re-save your API key in Settings.',
      500,
      'AUTH_ERROR'
    );
  }

  const selectedModel = validateSupportedGeminiModel(params.requestedModel || row.selected_model || ws.gemini_model);

  return {
    configId: String(row.id),
    keyScope: row.scope as AIKeyScope,
    apiKey: decryptedKey,
    selectedModel,
    ownerUserId: row.user_id ? String(row.user_id) : null,
  };
}

export function getAIResolutionStatus(workspaceId: string, userId?: string | null) {
  const db = getDb();
  const ws = db
    .prepare('SELECT gemini_model, require_workspace_key FROM workspaces WHERE id = ?')
    .get(workspaceId) as { gemini_model: string; require_workspace_key: number } | undefined;

  const fallbackModel = ws?.gemini_model || DEFAULT_GEMINI_MODEL;
  const requireWorkspaceKey = Boolean(ws?.require_workspace_key);

  const personalRow = userId
    ? (db
        .prepare(
          `SELECT id, scope, provider, masked_key, selected_model, connection_status, last_error_message, last_verified_at, updated_at
           FROM ai_provider_configs
           WHERE workspace_id = ? AND user_id = ? AND scope = 'personal' AND provider = 'gemini'`
        )
        .get(workspaceId, userId) as Record<string, any> | undefined)
    : undefined;

  const workspaceRow = db
    .prepare(
      `SELECT id, scope, provider, masked_key, selected_model, connection_status, last_error_message, last_verified_at, updated_at
       FROM ai_provider_configs
       WHERE workspace_id = ? AND scope = 'workspace' AND provider = 'gemini'`
    )
    .get(workspaceId) as Record<string, any> | undefined;

  const activeRow = requireWorkspaceKey ? workspaceRow : personalRow ?? workspaceRow;
  const effectiveScope: AIKeyScope | null = activeRow ? (activeRow.scope as AIKeyScope) : null;

  return {
    hasUsableKey: Boolean(activeRow),
    effectiveScope,
    effectiveModel: activeRow?.selected_model || fallbackModel,
    effectiveStatus: (activeRow?.connection_status || 'NOT_CONFIGURED') as AIConnectionStatus,
    requireWorkspaceKey,
    personalConfig: rowToDTO(personalRow, 'personal', fallbackModel),
    workspaceConfig: rowToDTO(workspaceRow, 'workspace', fallbackModel),
  };
}

export function getAIProviderSettingsOverview(params: {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}) {
  const db = getDb();
  const resolution = getAIResolutionStatus(params.workspaceId, params.userId);

  const personalUsage = db
    .prepare(
      `SELECT COUNT(*) as calls,
              COALESCE(SUM(prompt_tokens), 0) as promptTokens,
              COALESCE(SUM(completion_tokens), 0) as completionTokens,
              COALESCE(SUM(total_tokens), 0) as totalTokens,
              COALESCE(SUM(estimated_cost_usd), 0) as estimatedCostUsd
       FROM ai_usage_records
       WHERE workspace_id = ? AND user_id = ? AND created_at >= date('now', '-30 days')`
    )
    .get(params.workspaceId, params.userId) as Record<string, number>;

  const workspaceUsage = db
    .prepare(
      `SELECT COUNT(*) as calls,
              COALESCE(SUM(prompt_tokens), 0) as promptTokens,
              COALESCE(SUM(completion_tokens), 0) as completionTokens,
              COALESCE(SUM(total_tokens), 0) as totalTokens,
              COALESCE(SUM(estimated_cost_usd), 0) as estimatedCostUsd
       FROM ai_usage_records
       WHERE workspace_id = ? AND created_at >= date('now', '-30 days')`
    )
    .get(params.workspaceId) as Record<string, number>;

  const memberCountRow = db
    .prepare('SELECT COUNT(*) as c FROM workspace_members WHERE workspace_id = ?')
    .get(params.workspaceId) as { c: number };

  const byFeature = db
    .prepare(
      `SELECT agent_name as feature, model_name as model, COALESCE(key_scope, 'unattributed') as keyScope,
              COUNT(*) as calls,
              COALESCE(SUM(total_tokens), 0) as totalTokens,
              COALESCE(SUM(estimated_cost_usd), 0) as estimatedCostUsd,
              SUM(CASE WHEN status = 'ERROR' THEN 1 ELSE 0 END) as errors
       FROM ai_usage_records
       WHERE workspace_id = ? AND created_at >= date('now', '-30 days')
         AND (user_id = ? OR key_scope = 'workspace' OR user_id IS NULL)
       GROUP BY agent_name, model_name, key_scope
       ORDER BY totalTokens DESC`
    )
    .all(params.workspaceId, params.userId);

  return {
    ...resolution,
    memberCount: Number(memberCountRow?.c || 0),
    canManageWorkspaceKey: params.role === 'owner' || params.role === 'admin',
    models: GEMINI_MODEL_CATALOG,
    usageSummary: {
      periodDays: 30,
      costDisclaimer:
        'Estimated USD costs are calculated from recorded token counts and standard model rates for visibility only; Google Cloud / AI Studio bills the API key owner directly.',
      personal: personalUsage,
      workspace: workspaceUsage,
      byFeature,
    },
  };
}

export function upsertPersonalGeminiConfig(params: {
  workspaceId: string;
  userId: string;
  apiKey?: string;
  selectedModel?: string;
}): AIProviderConfigDTO {
  const db = getDb();
  const existing = db
    .prepare(
      `SELECT * FROM ai_provider_configs
       WHERE workspace_id = ? AND user_id = ? AND scope = 'personal' AND provider = 'gemini'`
    )
    .get(params.workspaceId, params.userId) as Record<string, any> | undefined;

  const model = validateSupportedGeminiModel(params.selectedModel ?? existing?.selected_model ?? DEFAULT_GEMINI_MODEL);

  if (params.apiKey !== undefined && String(params.apiKey).trim().length > 0) {
    const validKey = validateApiKeyInput(params.apiKey);
    const encrypted = encryptSecret(validKey);
    const masked = maskApiKey(validKey);

    if (existing) {
      db.prepare(
        `UPDATE ai_provider_configs
         SET encrypted_api_key = ?, masked_key = ?, selected_model = ?,
             connection_status = 'NOT_CONFIGURED', last_error_message = '',
             updated_at = datetime('now')
         WHERE id = ? AND workspace_id = ? AND user_id = ?`
      ).run(encrypted, masked, model, existing.id, params.workspaceId, params.userId);
    } else {
      db.prepare(
        `INSERT INTO ai_provider_configs (
          id, workspace_id, user_id, scope, provider, encrypted_api_key, masked_key,
          selected_model, connection_status, created_by_user_id
        ) VALUES (?, ?, ?, 'personal', 'gemini', ?, ?, ?, 'NOT_CONFIGURED', ?)`
      ).run(generateId('aicfg'), params.workspaceId, params.userId, encrypted, masked, model, params.userId);
    }
  } else if (existing) {
    db.prepare(
      `UPDATE ai_provider_configs
       SET selected_model = ?, updated_at = datetime('now')
       WHERE id = ? AND workspace_id = ? AND user_id = ?`
    ).run(model, existing.id, params.workspaceId, params.userId);
  } else {
    throw new BYOKError('API_KEY_REQUIRED', 'Enter your Gemini API key before saving.', 400, 'NOT_CONFIGURED');
  }

  const updated = db
    .prepare(
      `SELECT id, scope, provider, masked_key, selected_model, connection_status, last_error_message, last_verified_at, updated_at
       FROM ai_provider_configs
       WHERE workspace_id = ? AND user_id = ? AND scope = 'personal' AND provider = 'gemini'`
    )
    .get(params.workspaceId, params.userId) as Record<string, any> | undefined;

  return rowToDTO(updated, 'personal', model);
}

export function deletePersonalGeminiConfig(workspaceId: string, userId: string): boolean {
  const db = getDb();
  const res = db
    .prepare(
      `DELETE FROM ai_provider_configs
       WHERE workspace_id = ? AND user_id = ? AND scope = 'personal' AND provider = 'gemini'`
    )
    .run(workspaceId, userId);
  return res.changes > 0;
}

export function upsertWorkspaceGeminiConfig(params: {
  workspaceId: string;
  actorUserId: string;
  role: WorkspaceRole;
  apiKey?: string;
  selectedModel?: string;
  requireWorkspaceKey?: boolean;
}): { config: AIProviderConfigDTO; requireWorkspaceKey: boolean } {
  assertAdminOrOwner(params.role);
  const db = getDb();

  if (params.requireWorkspaceKey !== undefined) {
    db.prepare('UPDATE workspaces SET require_workspace_key = ?, updated_at = datetime(\'now\') WHERE id = ?').run(
      params.requireWorkspaceKey ? 1 : 0,
      params.workspaceId
    );
  }

  const existing = db
    .prepare(
      `SELECT * FROM ai_provider_configs
       WHERE workspace_id = ? AND scope = 'workspace' AND provider = 'gemini'`
    )
    .get(params.workspaceId) as Record<string, any> | undefined;

  const model = validateSupportedGeminiModel(params.selectedModel ?? existing?.selected_model ?? DEFAULT_GEMINI_MODEL);

  if (params.apiKey !== undefined && String(params.apiKey).trim().length > 0) {
    const validKey = validateApiKeyInput(params.apiKey);
    const encrypted = encryptSecret(validKey);
    const masked = maskApiKey(validKey);

    if (existing) {
      db.prepare(
        `UPDATE ai_provider_configs
         SET encrypted_api_key = ?, masked_key = ?, selected_model = ?,
             connection_status = 'NOT_CONFIGURED', last_error_message = '',
             updated_at = datetime('now')
         WHERE id = ? AND workspace_id = ? AND scope = 'workspace'`
      ).run(encrypted, masked, model, existing.id, params.workspaceId);
    } else {
      db.prepare(
        `INSERT INTO ai_provider_configs (
          id, workspace_id, user_id, scope, provider, encrypted_api_key, masked_key,
          selected_model, connection_status, created_by_user_id
        ) VALUES (?, ?, NULL, 'workspace', 'gemini', ?, ?, ?, 'NOT_CONFIGURED', ?)`
      ).run(generateId('aicfg'), params.workspaceId, encrypted, masked, model, params.actorUserId);
    }
  } else if (existing && params.selectedModel !== undefined) {
    db.prepare(
      `UPDATE ai_provider_configs
       SET selected_model = ?, updated_at = datetime('now')
       WHERE id = ? AND workspace_id = ? AND scope = 'workspace'`
    ).run(model, existing.id, params.workspaceId);
  } else if (!existing && params.requireWorkspaceKey === undefined) {
    throw new BYOKError('API_KEY_REQUIRED', 'Enter a Gemini API key for the workspace.', 400, 'NOT_CONFIGURED');
  }

  if (params.selectedModel !== undefined) {
    db.prepare("UPDATE workspaces SET gemini_model = ?, updated_at = datetime('now') WHERE id = ?").run(
      model,
      params.workspaceId
    );
  }

  const ws = db.prepare('SELECT require_workspace_key FROM workspaces WHERE id = ?').get(params.workspaceId) as {
    require_workspace_key: number;
  };
  const updated = db
    .prepare(
      `SELECT id, scope, provider, masked_key, selected_model, connection_status, last_error_message, last_verified_at, updated_at
       FROM ai_provider_configs
       WHERE workspace_id = ? AND scope = 'workspace' AND provider = 'gemini'`
    )
    .get(params.workspaceId) as Record<string, any> | undefined;

  return {
    config: rowToDTO(updated, 'workspace', model),
    requireWorkspaceKey: Boolean(ws?.require_workspace_key),
  };
}

export function deleteWorkspaceGeminiConfig(params: {
  workspaceId: string;
  role: WorkspaceRole;
}): boolean {
  assertAdminOrOwner(params.role);
  const db = getDb();
  const res = db
    .prepare(
      `DELETE FROM ai_provider_configs
       WHERE workspace_id = ? AND scope = 'workspace' AND provider = 'gemini'`
    )
    .run(params.workspaceId);
  return res.changes > 0;
}

export function updateConfigConnectionHealth(params: {
  configId: string;
  status: AIConnectionStatus;
  errorMessage?: string;
  verifiedAt?: string;
}): void {
  const db = getDb();
  if (params.status === 'CONNECTED') {
    db.prepare(
      `UPDATE ai_provider_configs
       SET connection_status = 'CONNECTED',
           last_error_message = '',
           last_verified_at = COALESCE(?, datetime('now')),
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(params.verifiedAt ?? null, params.configId);
  } else {
    db.prepare(
      `UPDATE ai_provider_configs
       SET connection_status = ?,
           last_error_message = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(params.status, sanitizeAISecretText(params.errorMessage ?? ''), params.configId);
  }
}

export async function testGeminiConnection(params: {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  scope: AIKeyScope;
  candidateApiKey?: string;
  candidateModel?: string;
}): Promise<{
  ok: boolean;
  status: AIConnectionStatus;
  model: string;
  message: string;
  checkedAt: string;
}> {
  if (params.scope === 'workspace') {
    assertAdminOrOwner(params.role);
  }

  const db = getDb();
  const storedRow =
    params.scope === 'personal'
      ? (db
          .prepare(
            `SELECT * FROM ai_provider_configs
             WHERE workspace_id = ? AND user_id = ? AND scope = 'personal' AND provider = 'gemini'`
          )
          .get(params.workspaceId, params.userId) as Record<string, any> | undefined)
      : (db
          .prepare(
            `SELECT * FROM ai_provider_configs
             WHERE workspace_id = ? AND scope = 'workspace' AND provider = 'gemini'`
          )
          .get(params.workspaceId) as Record<string, any> | undefined);

  let apiKeyToTest = '';
  const usingCandidateKey = Boolean(params.candidateApiKey && params.candidateApiKey.trim().length > 0);
  if (usingCandidateKey) {
    apiKeyToTest = validateApiKeyInput(params.candidateApiKey!);
  } else if (storedRow) {
    apiKeyToTest = decryptSecret(String(storedRow.encrypted_api_key));
  } else {
    throw new BYOKError(
      'GEMINI_KEY_NOT_CONFIGURED',
      `No ${params.scope} Gemini API key found to test. Enter a key first.`,
      400,
      'NOT_CONFIGURED'
    );
  }

  const model = validateSupportedGeminiModel(params.candidateModel ?? storedRow?.selected_model ?? DEFAULT_GEMINI_MODEL);
  const checkedAt = new Date().toISOString();

  try {
    const client = createGeminiClientWithKey(apiKeyToTest);
    await Promise.race([
      client.models.generateContent({
        model,
        contents: 'Respond with OK.',
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Gemini connection verification timed out after 15000ms')), 15_000)
      ),
    ]);

    if (storedRow && !usingCandidateKey) {
      updateConfigConnectionHealth({
        configId: String(storedRow.id),
        status: 'CONNECTED',
        verifiedAt: checkedAt,
      });
    }

    return {
      ok: true,
      status: 'CONNECTED',
      model,
      message: `Connected to Gemini (${model}).`,
      checkedAt,
    };
  } catch (err: unknown) {
    const classified = classifyGeminiError(err, apiKeyToTest);
    if (storedRow && !usingCandidateKey) {
      updateConfigConnectionHealth({
        configId: String(storedRow.id),
        status: classified.connectionStatus,
        errorMessage: classified.userMessage,
      });
    }
    return {
      ok: false,
      status: classified.connectionStatus,
      model,
      message: classified.userMessage,
      checkedAt,
    };
  }
}

export function sendRouteError(
  res: { status: (code: number) => { json: (body: unknown) => void } },
  err: unknown,
  fallbackStatus = 400
): void {
  if (err instanceof BYOKError) {
    res.status(err.httpStatus).json({
      error: sanitizeAISecretText(err.message),
      code: err.code,
      connectionStatus: err.connectionStatus,
    });
    return;
  }
  const msg = sanitizeAISecretText(err instanceof Error ? err.message : String(err ?? 'Request failed'));
  res.status(fallbackStatus).json({ error: msg });
}

