import { getDb } from '../db/database.ts';
import { runPageResearchAgent } from './agents/researchAgent.ts';
import { runPageUnderstandingAgent } from './agents/pageUnderstandingAgent.ts';
import { runContentGenerationAgent } from './agents/contentAgent.ts';
import { runThumbnailMediaAgent, AspectRatioOption, MediaProviderType } from './agents/mediaAgent.ts';
import { evaluatePublishingPolicy } from './agents/publishingAgent.ts';
import { runCommunityManagementAgent } from './agents/communityAgent.ts';
import { runLeadIntelligenceAgent } from './agents/leadAgent.ts';
import { runAnalyticsSummary, runStrategyLearningAgent } from './agents/analyticsAndStrategyAgent.ts';

export class CentralAIOrchestrator {
  private assertNotShutdown(workspaceId: string): void {
    const db = getDb();
    const controls = db
      .prepare('SELECT emergency_shutdown FROM system_controls WHERE workspace_id = ?')
      .get(workspaceId) as { emergency_shutdown: number } | undefined;
    if (controls?.emergency_shutdown) {
      throw new Error('Global emergency shutdown is active. Resume operations in Automation Center first.');
    }
  }

  async researchPageTopics(workspaceId: string, pageId: string, userId?: string | null) {
    this.assertNotShutdown(workspaceId);
    return runPageResearchAgent({
      workspaceId,
      pageId,
      userId,
    });
  }

  async refreshPageIntelligence(workspaceId: string, pageId: string, userId?: string | null) {
    this.assertNotShutdown(workspaceId);
    return runPageUnderstandingAgent({
      workspaceId,
      pageId,
      userId,
    });
  }

  async generatePostPackage(params: {
    workspaceId: string;
    userId?: string | null;
    pageId: string;
    topicId?: string | null;
    customBrief?: string;
    wordCountMin?: number;
    wordCountMax?: number;
    language?: string;
    tone?: string;
    format?: string;
    contentCategory?: string;
    aspectRatio?: AspectRatioOption;
    mediaProvider?: MediaProviderType;
    templateStyle?: string;
    model?: string;
  }) {
    this.assertNotShutdown(params.workspaceId);

    const content = await runContentGenerationAgent({
      ...params,
    });

    const media = await runThumbnailMediaAgent({
      workspaceId: params.workspaceId,
      pageId: params.pageId,
      contentId: content.id,
      provider: params.mediaProvider ?? 'brand_template',
      aspectRatio: params.aspectRatio ?? '16:9',
      templateStyle: params.templateStyle,
    });

    const policy = evaluatePublishingPolicy({
      workspaceId: params.workspaceId,
      pageId: params.pageId,
      contentId: content.id,
    });

    return {
      content,
      media,
      policy,
    };
  }

  async regenerateThumbnail(params: {
    workspaceId: string;
    pageId: string;
    contentId: string;
    provider?: MediaProviderType;
    aspectRatio?: AspectRatioOption;
    templateStyle?: string;
    customMediaUrl?: string;
    promptOverride?: string;
  }) {
    return runThumbnailMediaAgent(params);
  }

  evaluatePublishing(workspaceId: string, pageId: string, contentId: string) {
    return evaluatePublishingPolicy({ workspaceId, pageId, contentId });
  }

  async processIncomingComment(workspaceId: string, pageId: string, commentId: string, userId?: string | null) {
    return runCommunityManagementAgent({
      workspaceId,
      pageId,
      commentId,
      userId,
    });
  }

  async classifyLead(params: {
    workspaceId: string;
    userId?: string | null;
    pageId: string;
    conversationId?: string | null;
    commentId?: string | null;
    authorName: string;
    message: string;
    conversationContext?: string;
    sourceChannel?: 'COMMENT' | 'MESSAGE' | 'LEAD_AD' | 'MANUAL';
  }) {
    return runLeadIntelligenceAgent({
      ...params,
    });
  }

  getAnalytics(workspaceId: string, pageId: string) {
    return runAnalyticsSummary(workspaceId, pageId);
  }

  async generateWeeklyStrategy(workspaceId: string, pageId: string, userId?: string | null) {
    this.assertNotShutdown(workspaceId);
    return runStrategyLearningAgent({
      workspaceId,
      pageId,
      userId,
    });
  }
}

export const aiOrchestrator = new CentralAIOrchestrator();
