export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'viewer';

export type PostLifecycleStatus =
  | 'DRAFT'
  | 'REVIEW'
  | 'APPROVED'
  | 'AUTO_APPROVED'
  | 'SCHEDULED'
  | 'PUBLISHING'
  | 'PUBLISHED'
  | 'FAILED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'RETRY_PENDING';

export type CredibilityStatus = 'VERIFIED_FACT' | 'DEVELOPING_STORY' | 'UNVERIFIED_CLAIM';

export type LeadCategory =
  | 'Interested'
  | 'High intent'
  | 'Price inquiry'
  | 'Product inquiry'
  | 'Service inquiry'
  | 'Availability inquiry'
  | 'Follow-up required'
  | 'Converted'
  | 'Not interested';

export type LeadPriority = 'urgent' | 'high' | 'medium' | 'low';

export type JobStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'RETRY_PENDING'
  | 'CANCELLED'
  | 'DEAD_LETTER';

export type JobType =
  | 'TREND_DISCOVERY'
  | 'PAGE_RESEARCH_UPDATE'
  | 'DAILY_CONTENT_GENERATION'
  | 'THUMBNAIL_GENERATION'
  | 'PUBLISHING_SCHEDULER'
  | 'WEBHOOK_PROCESSING'
  | 'COMMENT_PROCESSING'
  | 'MESSENGER_SYNC'
  | 'LEAD_EXTRACTION'
  | 'ANALYTICS_SYNC'
  | 'WEEKLY_STRATEGY_REPORT'
  | 'TOKEN_EXPIRY_CHECK'
  | 'PROACTIVE_SCAN'
  | 'WEEKLY_CALENDAR_GENERATION'
  | 'AUDIENCE_ANALYSIS'
  | 'COMPETITOR_ANALYSIS'
  | 'DAILY_BRIEFING'
  | 'SOCIAL_LISTENING_SCAN'
  | 'BRAND_PROFILE_ANALYSIS'
  | 'WORKFLOW_EXECUTION';

export type AgentName =
  | 'research_intelligence'
  | 'page_understanding'
  | 'content_generation'
  | 'thumbnail_media'
  | 'publishing_policy'
  | 'community_management'
  | 'lead_intelligence'
  | 'analytics'
  | 'strategy_learning'
  | 'marketing_director'
  | 'campaign_planner'
  | 'competitor_intelligence'
  | 'experimentation'
  | 'repurposing'
  | 'root_cause_analytics'
  | 'localization';

export const AGENT_NAMES: AgentName[] = [
  'research_intelligence',
  'page_understanding',
  'content_generation',
  'thumbnail_media',
  'publishing_policy',
  'community_management',
  'lead_intelligence',
  'analytics',
  'strategy_learning',
  'marketing_director',
  'campaign_planner',
  'competitor_intelligence',
  'experimentation',
  'repurposing',
  'root_cause_analytics',
  'localization',
];

export type NavSection =
  | 'dashboard'
  | 'director'
  | 'pages'
  | 'research'
  | 'trending'
  | 'studio'
  | 'calendar'
  | 'queue'
  | 'inbox'
  | 'leads'
  | 'growth'
  | 'analytics'
  | 'strategy'
  | 'automation'
  | 'integrations'
  | 'settings';

export type RepurposeFormat =
  | 'educational'
  | 'short_engagement'
  | 'story'
  | 'promotional'
  | 'faq'
  | 'myth_vs_fact'
  | 'question'
  | 'multi_post_series';

export type KnowledgeCategory =
  | 'brand_guideline'
  | 'product'
  | 'service'
  | 'pricing'
  | 'hours'
  | 'contact'
  | 'faq'
  | 'policy'
  | 'delivery'
  | 'promotion';

export interface MetaPermissionSpec {
  scope: string;
  label: string;
  purpose: string;
  requiresAppReview: boolean;
  requiresBusinessVerification: boolean;
  optionalForBusinessWorkflows?: boolean;
  defaultRequested?: boolean;
  enabledForFeature: string;
}

export const META_PERMISSION_SPECS: MetaPermissionSpec[] = [
  {
    scope: 'pages_show_list',
    label: 'Show Managed Pages List',
    purpose: 'Discover Facebook Pages authorized by the user during OAuth.',
    requiresAppReview: true,
    requiresBusinessVerification: false,
    defaultRequested: true,
    enabledForFeature: 'Multi-Page Discovery & Selection',
  },
  {
    scope: 'pages_read_engagement',
    label: 'Read Page Engagement',
    purpose: 'Read historical Page posts, feed items, reactions, comments, and engagement metadata.',
    requiresAppReview: true,
    requiresBusinessVerification: false,
    defaultRequested: true,
    enabledForFeature: 'Feed Retrieval & Page Intelligence',
  },
  {
    scope: 'pages_manage_posts',
    label: 'Publish & Manage Posts',
    purpose: 'Publish posts, images, scheduled content, and captions via official Meta Graph API.',
    requiresAppReview: true,
    requiresBusinessVerification: false,
    defaultRequested: true,
    enabledForFeature: 'Hybrid & Scheduled Publishing',
  },
  {
    scope: 'pages_manage_engagement',
    label: 'Manage Page Comments',
    purpose: 'Post autonomous and operator-approved replies to Page comments.',
    requiresAppReview: true,
    requiresBusinessVerification: false,
    defaultRequested: true,
    enabledForFeature: 'Community Comment Replies',
  },
  {
    scope: 'pages_read_user_content',
    label: 'Read User Comments & Posts',
    purpose: 'Monitor incoming visitor comments and thread context for replies and leads.',
    requiresAppReview: true,
    requiresBusinessVerification: false,
    defaultRequested: true,
    enabledForFeature: 'Comment Monitoring & Lead Extraction',
  },
  {
    scope: 'read_insights',
    label: 'Read Page & Post Insights',
    purpose: 'Synchronize reach, impressions, clicks, and follower growth metrics.',
    requiresAppReview: true,
    requiresBusinessVerification: false,
    defaultRequested: true,
    enabledForFeature: 'Analytics & Insights Sync',
  },
  {
    scope: 'business_management',
    label: 'Business Portfolio Management',
    purpose: 'Optional: Access Business Manager owned Pages and Business Login system assets when required.',
    requiresAppReview: true,
    requiresBusinessVerification: true,
    optionalForBusinessWorkflows: true,
    defaultRequested: false,
    enabledForFeature: 'Business Portfolio Asset Access',
  },
  {
    scope: 'pages_messaging',
    label: 'Manage Page Messages',
    purpose: 'Read and reply to Facebook Page private messages (Messenger) in the unified inbox.',
    requiresAppReview: true,
    requiresBusinessVerification: false,
    defaultRequested: true,
    enabledForFeature: 'Messenger DM Inbox & Replies',
  },
  {
    scope: 'leads_retrieval',
    label: 'Lead Ads Retrieval',
    purpose: 'Ingest authorized Meta Lead Ads form submissions into Lead Center.',
    requiresAppReview: true,
    requiresBusinessVerification: true,
    optionalForBusinessWorkflows: true,
    defaultRequested: false,
    enabledForFeature: 'Lead Ads Sync',
  },
];

export interface MetaFeatureSpec {
  id: string;
  label: string;
  description: string;
  requiredScopes: string[];
  optionalScopes?: string[];
  requiresAppReview: boolean;
  requiresBusinessVerification: boolean;
}

export const META_FEATURE_MATRIX: MetaFeatureSpec[] = [
  {
    id: 'page_discovery',
    label: 'Page Discovery & Connection',
    description: 'Fetch and connect authorized Facebook Pages without limits.',
    requiredScopes: ['pages_show_list'],
    optionalScopes: ['business_management'],
    requiresAppReview: true,
    requiresBusinessVerification: false,
  },
  {
    id: 'feed_retrieval',
    label: 'Page Feed & Content Sync',
    description: 'Read Page posts, profile metadata, and historical context.',
    requiredScopes: ['pages_read_engagement'],
    requiresAppReview: true,
    requiresBusinessVerification: false,
  },
  {
    id: 'post_publishing',
    label: 'Publishing & Scheduling',
    description: 'Publish text, photo, and scheduled posts to connected Pages.',
    requiredScopes: ['pages_manage_posts'],
    requiresAppReview: true,
    requiresBusinessVerification: false,
  },
  {
    id: 'comment_moderation',
    label: 'Comment Reading & Replies',
    description: 'Ingest visitor comments and post replies via Graph API.',
    requiredScopes: ['pages_read_user_content', 'pages_manage_engagement'],
    requiresAppReview: true,
    requiresBusinessVerification: false,
  },
  {
    id: 'insights_analytics',
    label: 'Page Analytics & Insights',
    description: 'Sync reach, impressions, engagement, and follower growth.',
    requiredScopes: ['read_insights', 'pages_read_engagement'],
    requiresAppReview: true,
    requiresBusinessVerification: false,
  },
  {
    id: 'business_portfolio',
    label: 'Business Manager Portfolios',
    description: 'Manage Pages owned inside verified Meta Business Portfolios.',
    requiredScopes: ['business_management', 'pages_show_list'],
    requiresAppReview: true,
    requiresBusinessVerification: true,
  },
];

export type MetaOAuthErrorCode =
  | 'USER_CANCELLED'
  | 'MISSING_PERMISSIONS'
  | 'INVALID_CODE'
  | 'STATE_MISMATCH'
  | 'APP_NOT_CONFIGURED'
  | 'APP_REVIEW_REQUIRED'
  | 'BUSINESS_VERIFICATION_REQUIRED'
  | 'NO_ELIGIBLE_PAGES'
  | 'PAGE_ACCESS_REVOKED'
  | 'TOKEN_EXPIRED'
  | 'RATE_LIMITED'
  | 'META_API_UNAVAILABLE'
  | 'OWNERSHIP_CONFLICT'
  | 'OAUTH_ERROR';

export interface MetaFeatureAvailability {
  featureId: string;
  label: string;
  available: boolean;
  missingScopes: string[];
  requiresAppReview: boolean;
  requiresBusinessVerification: boolean;
}

export interface DiscoveredMetaPageDTO {
  metaPageId: string;
  pageName: string;
  category: string;
  about: string;
  pictureUrl: string | null;
  followersCount: number;
  grantedTasks: string[];
  alreadyConnected: boolean;
  connectedPageId: string | null;
  connectionStatus: string | null;
  isEnabled: boolean;
  availableFeatures: MetaFeatureAvailability[];
}

export interface MetaConnectionDTO {
  id: string;
  userId: string;
  isOwnedByCurrentUser: boolean;
  metaUserId: string;
  metaUserName: string;
  profilePictureUrl: string | null;
  tokenType: string;
  tokenExpiresAt: string | null;
  status: string;
  grantedScopes: string[];
  declinedScopes: string[];
  lastCheckedAt: string | null;
  lastError: string;
  connectedPagesCount: number;
  discoveredPagesCount: number;
  connectedPages: Array<{
    id: string;
    metaPageId: string;
    pageName: string;
    category: string;
    pictureUrl: string | null;
    followersCount: number;
    connectionStatus: string;
    isEnabled: boolean;
    lastSyncedAt: string | null;
    missingScopes: string[];
  }>;
}

export const LEAD_CATEGORIES: LeadCategory[] = [
  'Interested',
  'High intent',
  'Price inquiry',
  'Product inquiry',
  'Service inquiry',
  'Availability inquiry',
  'Follow-up required',
  'Converted',
  'Not interested',
];

export type AIProviderType = 'gemini';

export type AIKeyScope = 'personal' | 'workspace' | 'local';

export type AIConnectionStatus =
  | 'NOT_CONFIGURED'
  | 'CONNECTED'
  | 'INVALID_KEY'
  | 'QUOTA_EXCEEDED'
  | 'PROVIDER_UNAVAILABLE'
  | 'AUTH_ERROR'
  | 'MODEL_UNAVAILABLE';

export interface GeminiModelSpec {
  id: string;
  label: string;
  tier: 'balanced' | 'fast' | 'reasoning';
  capabilities: string[];
  description: string;
  inputCostPer1MTokensUsd: number;
  outputCostPer1MTokensUsd: number;
  isDefault?: boolean;
}

export interface AIProviderConfigDTO {
  id: string | null;
  scope: AIKeyScope;
  provider: AIProviderType;
  configured: boolean;
  maskedKey: string | null;
  selectedModel: string;
  connectionStatus: AIConnectionStatus;
  lastErrorMessage: string | null;
  lastVerifiedAt: string | null;
  updatedAt: string | null;
}

export type ContentOrigin = 'ai_generated' | 'custom' | 'imported' | 'repurposed';

export type PostFormat = 'text' | 'link' | 'photo' | 'multi_photo' | 'video';

export type MediaAttachmentType = 'image' | 'video' | 'audio' | 'file';

export type AIWritingAssistAction =
  | 'improve'
  | 'grammar'
  | 'rewrite'
  | 'hashtags'
  | 'translate'
  | 'shorten'
  | 'expand';

export interface MediaAttachmentDTO {
  id?: string;
  contentId?: string;
  mediaType: MediaAttachmentType;
  mediaUrl: string;
  mimeType: string;
  fileSizeBytes: number;
  sortOrder: number;
  originalFilename?: string;
  provider?: string;
  aspectRatio?: string;
  isSelected?: boolean;
}

export interface ContentPageOverrideDTO {
  headline?: string;
  bodyText?: string;
  hashtags?: string[];
  callToAction?: string;
  linkUrl?: string;
}

export interface ContentPageTargetDTO {
  id?: string;
  contentId?: string;
  pageId: string;
  pageName?: string;
  pictureUrl?: string | null;
  customHeadline?: string | null;
  customBodyText?: string | null;
  customHashtags?: string[] | null;
  customCallToAction?: string | null;
  customLinkUrl?: string | null;
  status: 'PENDING' | 'SCHEDULED' | 'PUBLISHING' | 'PUBLISHED' | 'FAILED' | 'CANCELLED';
  metaPostId?: string | null;
  permalinkUrl?: string | null;
  errorMessage?: string | null;
  publishedAt?: string | null;
}

export const META_MEDIA_LIMITS = {
  maxImageBytes: 10 * 1024 * 1024, // 10 MB per image (Meta Graph API photo limit)
  maxVideoBytes: 100 * 1024 * 1024, // 100 MB upload limit in app (Meta supports up to 1GB+)
  maxMultiPhotoCount: 10,
  allowedImageMimes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml'] as const,
  allowedVideoMimes: ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm'] as const,
} as const;

export type EngagementChannel = 'COMMENT' | 'MESSENGER';

export type ConversationOwnershipState =
  | 'AI_MANAGED'
  | 'HUMAN_MANAGED'
  | 'PENDING_HUMAN_REVIEW'
  | 'PAUSED'
  | 'RESOLVED';

export type ConversationHandlingMode = 'INHERIT' | 'MANUAL' | 'HYBRID' | 'AUTOMATIC';

export type MessageDeliveryStatus =
  | 'DRAFT'
  | 'SENDING'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'FAILED';

export type EngagementSenderType = 'CUSTOMER' | 'AI' | 'HUMAN' | 'EXTERNAL_PAGE';

export type EngagementAIAssistAction =
  | 'generate_reply'
  | 'rewrite'
  | 'improve_tone'
  | 'shorten'
  | 'expand'
  | 'translate'
  | 'follow_up'
  | 'summarize'
  | 'analyze';

export interface EngagementAttachmentDTO {
  type: 'image' | 'video' | 'audio' | 'file';
  url: string;
  mimeType: string;
  filename?: string;
  sizeBytes?: number;
}

export interface EngagementMessageItemDTO {
  id: string;
  kind: 'INCOMING' | 'OUTGOING';
  channel: EngagementChannel;
  senderType: EngagementSenderType;
  senderName: string;
  senderUserId?: string | null;
  authorMetaId?: string | null;
  authorAvatarUrl?: string | null;
  messageText: string;
  attachments: EngagementAttachmentDTO[];
  timestamp: string;
  commentId?: string | null;
  parentMetaCommentId?: string | null;
  metaMessageId?: string | null;
  permalinkUrl?: string | null;
  replyStatus?: string | null;
  deliveryStatus?: MessageDeliveryStatus | null;
  wasAiGenerated?: boolean;
  wasHumanEdited?: boolean;
  wasHumanApproved?: boolean;
  aiAutomationActive?: boolean;
  intent?: string;
  sentiment?: string;
  language?: string;
  topic?: string;
  isBuyingIntent?: boolean;
  requiresHumanEscalation?: boolean;
  escalationCategory?: string | null;
  isSpam?: boolean;
  isHidden?: boolean;
  isDeleted?: boolean;
  handledLocally?: boolean;
  aiSuggestedReply?: string;
  errorMessage?: string | null;
  retryCount?: number;
  deliveredAt?: string | null;
  readAt?: string | null;
}

export interface EngagementPageCapabilitiesDTO {
  canReadComments: boolean;
  canReplyComments: boolean;
  canModerateComments: boolean;
  canReadMessenger: boolean;
  canSendMessenger: boolean;
  grantedScopes: string[];
  missingScopes: string[];
}

export const META_MESSENGER_LIMITS = {
  maxAttachmentBytes: 25 * 1024 * 1024, // 25 MB Meta Messenger Send API attachment ceiling
  allowedImageMimes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const,
  allowedVideoMimes: ['video/mp4', 'video/quicktime', 'video/webm'] as const,
  allowedAudioMimes: ['audio/mpeg', 'audio/mp3', 'audio/ogg', 'audio/wav', 'audio/mp4'] as const,
  allowedFileMimes: [
    'application/pdf',
    'text/plain',
    'text/csv',
    'application/zip',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ] as const,
} as const;
