import { Schema } from '@google/genai';
import { getDb } from '../db/database.ts';
import { generateId } from '../security/crypto.ts';
import { AgentName, AIKeyScope } from '../../shared/types.ts';
import {
  BYOKError,
  classifyGeminiError,
  createGeminiClientWithKey,
  DEFAULT_GEMINI_MODEL,
  estimateTokenCostUsd,
  resolveGeminiExecutionContext,
  sanitizeAISecretText,
  updateConfigConnectionHealth,
  validateSupportedGeminiModel,
} from './byokService.ts';
import { getLocalAIConfig, AppleFoundationProvider } from './foundationProvider.ts';
import { getAppleIntelligenceStatus } from './foundationClient.ts';

export interface AIRequestOptions {
  workspaceId: string;
  userId?: string | null;
  pageId?: string | null;
  agentName: AgentName;
  model?: string;
  fallbackModels?: string[];
  systemInstruction: string;
  prompt: string;
  responseSchema?: Schema;
  useGoogleSearch?: boolean;
  timeoutMs?: number;
  maxRetries?: number;
  correlationId?: string;
}

export interface AIGroundingSource {
  title: string;
  url: string;
}

export interface AIResponseResult<T = unknown> {
  text: string;
  parsed: T;
  modelUsed: string;
  groundingSources: AIGroundingSource[];
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    latencyMs: number;
    estimatedCostUsd?: number;
    keyScope?: AIKeyScope;
  };
}

export interface AIProvider {
  generateStructured<T>(options: AIRequestOptions): Promise<AIResponseResult<T>>;
}

export class GeminiAIProvider implements AIProvider {
  private checkAIBudget(workspaceId: string, pageId?: string | null): void {
    const db = getDb();
    const budget = db
      .prepare('SELECT * FROM ai_budgets WHERE workspace_id = ?')
      .get(workspaceId) as Record<string, any> | undefined;
    if (!budget || !budget.enforce_hard_cap) return;

    const dailyWs = db
      .prepare(
        `SELECT COALESCE(SUM(total_tokens), 0) as tokens
         FROM ai_usage_records
         WHERE workspace_id = ? AND created_at >= date('now')`
      )
      .get(workspaceId) as { tokens: number };

    if (dailyWs.tokens >= Number(budget.daily_token_limit)) {
      throw new BYOKError(
        'BUDGET_EXCEEDED',
        `Workspace daily AI token budget reached (${dailyWs.tokens}/${budget.daily_token_limit} tokens). Increase the limit in Settings > AI Budgets.`,
        429,
        'QUOTA_EXCEEDED',
        false
      );
    }

    const monthlyWs = db
      .prepare(
        `SELECT COALESCE(SUM(total_tokens), 0) as tokens
         FROM ai_usage_records
         WHERE workspace_id = ? AND created_at >= date('now', 'start of month')`
      )
      .get(workspaceId) as { tokens: number };

    if (monthlyWs.tokens >= Number(budget.monthly_token_limit)) {
      throw new BYOKError(
        'BUDGET_EXCEEDED',
        `Workspace monthly AI token budget reached (${monthlyWs.tokens}/${budget.monthly_token_limit} tokens).`,
        429,
        'QUOTA_EXCEEDED',
        false
      );
    }

    if (pageId) {
      const dailyPage = db
        .prepare(
          `SELECT COALESCE(SUM(total_tokens), 0) as tokens
           FROM ai_usage_records
           WHERE workspace_id = ? AND page_id = ? AND created_at >= date('now')`
        )
        .get(workspaceId, pageId) as { tokens: number };

      if (dailyPage.tokens >= Number(budget.per_page_daily_token_limit)) {
        throw new BYOKError(
          'BUDGET_EXCEEDED',
          `Page daily AI token cap reached (${dailyPage.tokens}/${budget.per_page_daily_token_limit} tokens).`,
          429,
          'QUOTA_EXCEEDED',
          false
        );
      }
    }
  }

  async generateStructured<T>(options: AIRequestOptions): Promise<AIResponseResult<T>> {
    this.checkAIBudget(options.workspaceId, options.pageId);

    const correlationId = options.correlationId || generateId('cor');
    const resolved = resolveGeminiExecutionContext({
      workspaceId: options.workspaceId,
      userId: options.userId ?? null,
      requestedModel: options.model ?? null,
    });

    const ai = createGeminiClientWithKey(resolved.apiKey);
    const primaryModel = resolved.selectedModel || DEFAULT_GEMINI_MODEL;

    const fallbackList: string[] = [];
    for (const candidate of options.fallbackModels ?? ['gemini-3.1-flash-lite']) {
      try {
        const valid = validateSupportedGeminiModel(candidate);
        if (valid !== primaryModel && !fallbackList.includes(valid)) {
          fallbackList.push(valid);
        }
      } catch {
        // Skip invalid fallback candidates
      }
    }
    const candidateModels = [primaryModel, ...fallbackList];

    let lastClassifiedError: BYOKError | null = null;
    const timeoutMs = options.timeoutMs ?? 45_000;
    const maxRetries = Math.min(2, Math.max(0, options.maxRetries ?? 2));

    for (let modelIdx = 0; modelIdx < candidateModels.length; modelIdx++) {
      const model = candidateModels[modelIdx];
      const isFallback = modelIdx > 0;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const startedAt = Date.now();
        try {
          const config: Record<string, unknown> = {
            systemInstruction: options.systemInstruction,
          };

          if (options.useGoogleSearch) {
            config.tools = [{ googleSearch: {} }];
          } else if (options.responseSchema) {
            config.responseMimeType = 'application/json';
            config.responseSchema = options.responseSchema;
          }

          const response = await Promise.race([
            ai.models.generateContent({
              model,
              contents: options.prompt,
              config,
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Gemini request timed out after ${timeoutMs}ms`)), timeoutMs)
            ),
          ]);

          const latencyMs = Date.now() - startedAt;
          const rawText = (response.text ?? '').trim();
          const parsed = this.parseAndValidate<T>(rawText, Boolean(options.responseSchema));

          const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
          const groundingSources: AIGroundingSource[] = [];
          for (const chunk of chunks) {
            const web = (chunk as { web?: { uri?: string; title?: string } }).web;
            if (web?.uri) {
              groundingSources.push({
                title: web.title || web.uri,
                url: web.uri,
              });
            }
          }

          const usageMeta = response.usageMetadata;
          const promptTokens = usageMeta?.promptTokenCount ?? 0;
          const completionTokens = usageMeta?.candidatesTokenCount ?? 0;
          const totalTokens = usageMeta?.totalTokenCount ?? promptTokens + completionTokens;
          const estimatedCostUsd = estimateTokenCostUsd(model, promptTokens, completionTokens);

          updateConfigConnectionHealth({
            configId: resolved.configId,
            status: 'CONNECTED',
          });

          this.recordUsage({
            workspaceId: options.workspaceId,
            userId: options.userId ?? resolved.ownerUserId ?? null,
            keyScope: resolved.keyScope,
            configId: resolved.configId,
            correlationId,
            pageId: options.pageId ?? null,
            agentName: options.agentName,
            modelName: model,
            promptTokens,
            completionTokens,
            totalTokens,
            estimatedCostUsd,
            latencyMs,
            status: isFallback ? 'FALLBACK' : 'SUCCESS',
          });

          return {
            text: rawText,
            parsed,
            modelUsed: model,
            groundingSources,
            usage: {
              promptTokens,
              completionTokens,
              totalTokens,
              latencyMs,
              estimatedCostUsd,
              keyScope: resolved.keyScope,
            },
          };
        } catch (err: unknown) {
          const latencyMs = Date.now() - startedAt;
          const classified = classifyGeminiError(err, resolved.apiKey);
          const safeLog = sanitizeAISecretText(err, resolved.apiKey);

          console.error(
            `[GeminiAI] cor=${correlationId} agent=${options.agentName} scope=${resolved.keyScope} model=${model} attempt=${attempt + 1} code=${classified.errorCode} error=${safeLog.slice(0, 160)}`
          );

          this.recordUsage({
            workspaceId: options.workspaceId,
            userId: options.userId ?? resolved.ownerUserId ?? null,
            keyScope: resolved.keyScope,
            configId: resolved.configId,
            correlationId,
            pageId: options.pageId ?? null,
            agentName: options.agentName,
            modelName: model,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            estimatedCostUsd: 0,
            latencyMs,
            status: 'ERROR',
            errorCode: classified.errorCode,
          });

          lastClassifiedError = new BYOKError(
            classified.errorCode,
            classified.userMessage,
            classified.httpStatus,
            classified.connectionStatus,
            classified.retryable
          );

          // Update config health when key/auth/quota fails
          if (
            classified.connectionStatus === 'INVALID_KEY' ||
            classified.connectionStatus === 'QUOTA_EXCEEDED' ||
            classified.connectionStatus === 'AUTH_ERROR'
          ) {
            updateConfigConnectionHealth({
              configId: resolved.configId,
              status: classified.connectionStatus,
              errorMessage: classified.userMessage,
            });
            // Fail fast without retrying invalid/unauthorized/quota-exhausted credentials
            throw lastClassifiedError;
          }

          if (classified.connectionStatus === 'MODEL_UNAVAILABLE') {
            // Break inner attempt loop and try next fallback model if any
            break;
          }

          if (!classified.retryable) {
            throw lastClassifiedError;
          }

          if (attempt < maxRetries) {
            await new Promise((r) => setTimeout(r, 300 * Math.pow(2, attempt)));
          }
        }
      }
    }

    throw (
      lastClassifiedError ??
      new BYOKError('PROVIDER_UNAVAILABLE', 'Gemini generation failed across all configured models', 503, 'PROVIDER_UNAVAILABLE')
    );
  }

  private parseAndValidate<T>(rawText: string, expectsJson: boolean): T {
    if (!expectsJson) {
      return rawText as unknown as T;
    }
    let clean = rawText.trim();
    if (clean.startsWith('```')) {
      clean = clean.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    }
    try {
      return JSON.parse(clean) as T;
    } catch {
      const startObj = clean.indexOf('{');
      const startArr = clean.indexOf('[');
      const start =
        startObj === -1 ? startArr : startArr === -1 ? startObj : Math.min(startObj, startArr);
      if (start !== -1) {
        const sliced = clean.slice(start);
        return JSON.parse(sliced) as T;
      }
      throw new Error('Gemini response did not contain valid structured JSON');
    }
  }

  private recordUsage(entry: {
    workspaceId: string;
    userId: string | null;
    keyScope: AIKeyScope;
    configId: string;
    correlationId: string;
    pageId: string | null;
    agentName: AgentName;
    modelName: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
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
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        generateId('aiu'),
        entry.workspaceId,
        entry.userId,
        entry.keyScope,
        entry.configId,
        entry.correlationId,
        entry.pageId,
        entry.agentName,
        entry.modelName,
        entry.promptTokens,
        entry.completionTokens,
        entry.totalTokens,
        entry.estimatedCostUsd,
        entry.latencyMs,
        entry.status,
        entry.errorCode ?? null
      );
    } catch {
      // Avoid throwing from telemetry logger
    }
  }
}

/**
 * Routes AI requests: when a workspace enables Apple Intelligence for an agent
 * and the on-device model is available, those calls go to the Foundation Models
 * sidecar instead of Gemini. Everything else uses the cloud provider.
 */
class RoutedAIProvider implements AIProvider {
  private readonly cloud = new GeminiAIProvider();
  private readonly local = new AppleFoundationProvider();
  private localReady: Promise<boolean> | null = null;

  private async isLocalReady(): Promise<boolean> {
    if (!this.localReady) {
      this.localReady = getAppleIntelligenceStatus()
        .then((s) => s.available)
        .catch(() => false);
    }
    return this.localReady;
  }

  async generateStructured<T>(options: AIRequestOptions): Promise<AIResponseResult<T>> {
    const config = getLocalAIConfig(options.workspaceId);
    const useLocal =
      config.enabled &&
      (config.mode === 'primary' || config.agentNames.includes(options.agentName)) &&
      (await this.isLocalReady());
    if (useLocal) {
      try {
        return await this.local.generateStructured<T>(options);
      } catch (err) {
        // Cloud fallback requires explicit user consent — never silently send
        // Page data to an external provider.
        if (!config.cloudFallback) throw err;
        console.warn(
          `[LocalAI] Falling back to Gemini for ${options.agentName}:`,
          err instanceof Error ? err.message : err
        );
      }
    }
    return this.cloud.generateStructured<T>(options);
  }
}

let activeProvider: AIProvider = new RoutedAIProvider();

export function setAIProvider(provider: AIProvider): void {
  activeProvider = provider;
}

export function getAIProvider(): AIProvider {
  return activeProvider;
}
