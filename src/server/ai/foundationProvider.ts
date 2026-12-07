import { getDb } from '../db/database.ts';
import { generateId } from '../security/crypto.ts';
import { AgentName } from '../../shared/types.ts';
import { BYOKError } from './byokService.ts';
import { appleIntelligenceGenerate } from './foundationClient.ts';
import type { AIProvider, AIRequestOptions, AIResponseResult } from './geminiClient.ts';

export const APPLE_FOUNDATION_MODEL = 'apple-foundation';

export interface LocalAIConfig {
  enabled: boolean;
  /** 'selected' = only agentNames run locally; 'primary' = every agent tries local first */
  mode: 'selected' | 'primary';
  agentNames: AgentName[];
  /** User consent to send data to Gemini when on-device generation fails */
  cloudFallback: boolean;
}

export function getLocalAIConfig(workspaceId: string): LocalAIConfig {
  const off: LocalAIConfig = { enabled: false, mode: 'selected', agentNames: [], cloudFallback: true };
  try {
    const db = getDb();
    const row = db
      .prepare('SELECT local_ai_enabled, local_ai_agents_json, local_ai_mode, local_ai_cloud_fallback FROM workspaces WHERE id = ?')
      .get(workspaceId) as
      | {
          local_ai_enabled?: number;
          local_ai_agents_json?: string;
          local_ai_mode?: string;
          local_ai_cloud_fallback?: number;
        }
      | undefined;
    if (!row || !row.local_ai_enabled) return off;
    let agentNames: AgentName[] = [];
    try {
      const parsed = JSON.parse(row.local_ai_agents_json || '[]');
      if (Array.isArray(parsed)) agentNames = parsed.filter((a) => typeof a === 'string') as AgentName[];
    } catch {
      agentNames = [];
    }
    const mode = row.local_ai_mode === 'primary' ? 'primary' : 'selected';
    const cloudFallback = row.local_ai_cloud_fallback !== 0;
    return { enabled: true, mode, agentNames, cloudFallback };
  } catch {
    return off;
  }
}

function parseJsonLike<T>(rawText: string): T {
  let clean = rawText.trim();
  if (clean.startsWith('```')) {
    clean = clean.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  try {
    return JSON.parse(clean) as T;
  } catch {
    const startObj = clean.indexOf('{');
    const startArr = clean.indexOf('[');
    const start = startObj === -1 ? startArr : startArr === -1 ? startObj : Math.min(startObj, startArr);
    if (start !== -1) {
      return JSON.parse(clean.slice(start)) as T;
    }
    throw new Error('Apple Intelligence response did not contain valid structured JSON');
  }
}

/**
 * On-device provider backed by the Apple Intelligence (Foundation Models)
 * sidecar. No API key, no network — usage is recorded with key_scope 'local'
 * and zero cost.
 */
export class AppleFoundationProvider implements AIProvider {
  async generateStructured<T>(options: AIRequestOptions): Promise<AIResponseResult<T>> {
    const startedAt = Date.now();
    const correlationId = options.correlationId || generateId('cor');

    let system = options.systemInstruction || '';
    let prompt = options.prompt;
    const expectsJson = Boolean(options.responseSchema);
    if (expectsJson) {
      system +=
        '\n\nIMPORTANT: Respond with ONLY a single valid JSON object matching the requested structure. No markdown, no commentary.';
    }

    try {
      const text = await appleIntelligenceGenerate({
        system,
        prompt,
        timeoutMs: options.timeoutMs ?? 120_000,
      });
      const latencyMs = Date.now() - startedAt;
      const parsed = expectsJson ? parseJsonLike<T>(text) : (text as unknown as T);

      // The on-device model often omits fields. Verify every top-level schema
      // property is present so downstream agents never see undefined fields.
      const schemaObj = options.responseSchema as
        | { properties?: Record<string, unknown>; required?: string[] }
        | undefined;
      const schemaProps = schemaObj?.properties;
      if (expectsJson && schemaProps && typeof parsed === 'object' && parsed !== null) {
        const keysToCheck =
          Array.isArray(schemaObj?.required) && schemaObj.required.length > 0
            ? schemaObj.required
            : Object.keys(schemaProps);
        const missing = keysToCheck.filter(
          (key) => (parsed as Record<string, unknown>)[key] === undefined
        );
        if (missing.length > 0) {
          throw new BYOKError(
            'LOCAL_PROVIDER_ERROR',
            'Apple Intelligence response missing required fields: ' + missing.join(', '),
            503,
            'PROVIDER_UNAVAILABLE',
            true
          );
        }
      }

      this.recordUsage({
        workspaceId: options.workspaceId,
        userId: options.userId ?? null,
        correlationId,
        pageId: options.pageId ?? null,
        agentName: options.agentName,
        latencyMs,
        status: 'SUCCESS',
      });

      return {
        text,
        parsed,
        modelUsed: APPLE_FOUNDATION_MODEL,
        groundingSources: [],
        usage: {
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          latencyMs,
          estimatedCostUsd: 0,
          keyScope: 'local',
        },
      };
    } catch (err: unknown) {
      const latencyMs = Date.now() - startedAt;
      const message = err instanceof Error ? err.message : String(err);
      this.recordUsage({
        workspaceId: options.workspaceId,
        userId: options.userId ?? null,
        correlationId,
        pageId: options.pageId ?? null,
        agentName: options.agentName,
        latencyMs,
        status: 'ERROR',
        errorCode: 'LOCAL_PROVIDER_ERROR',
      });
      throw new BYOKError(
        'LOCAL_PROVIDER_ERROR',
        `Apple Intelligence on-device generation failed: ${message}`,
        503,
        'PROVIDER_UNAVAILABLE',
        true
      );
    }
  }

  private recordUsage(entry: {
    workspaceId: string;
    userId: string | null;
    correlationId: string;
    pageId: string | null;
    agentName: AgentName;
    latencyMs: number;
    status: 'SUCCESS' | 'ERROR' | 'FALLBACK';
    errorCode?: string;
  }): void {
    try {
      const db = getDb();
      db.prepare(
        `INSERT INTO ai_usage_records (
          id, workspace_id, user_id, key_scope, config_id, correlation_id,
          page_id, agent_name, model_name,
          prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd,
          latency_ms, status, error_code
        ) VALUES (?, ?, ?, 'local', NULL, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?)`
      ).run(
        generateId('aiu'),
        entry.workspaceId,
        entry.userId,
        entry.correlationId,
        entry.pageId,
        entry.agentName,
        APPLE_FOUNDATION_MODEL,
        entry.latencyMs,
        entry.status,
        entry.errorCode ?? null
      );
    } catch {
      // telemetry must never break generation
    }
  }
}
