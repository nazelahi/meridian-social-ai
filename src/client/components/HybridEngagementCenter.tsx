import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Filter,
  Image as ImageIcon,
  Languages,
  Loader2,
  MessageCircle,
  MessageSquare,
  Mic,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Pause,
  Play,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Smile,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import {
  ConversationHandlingMode,
  EngagementAIAssistAction,
  EngagementAttachmentDTO,
  EngagementMessageItemDTO,
  EngagementPageCapabilitiesDTO,
  LEAD_CATEGORIES,
  LeadCategory,
  LeadPriority,
  META_MESSENGER_LIMITS,
} from '../../shared/types.ts';

export interface HybridPageRef {
  id: string;
  page_name: string;
  picture_url?: string | null;
  engagement_comment_mode?: string;
  engagement_messenger_mode?: string;
}

type FilterBucket =
  | 'all'
  | 'comments'
  | 'messenger'
  | 'unread'
  | 'ai_managed'
  | 'human_managed'
  | 'pending_approval'
  | 'needs_attention'
  | 'resolved';

const FILTER_TABS: Array<{ key: FilterBucket; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'comments', label: 'Comments' },
  { key: 'messenger', label: 'Messenger' },
  { key: 'unread', label: 'Unread' },
  { key: 'ai_managed', label: 'AI Managed' },
  { key: 'human_managed', label: 'Human Managed' },
  { key: 'pending_approval', label: 'Pending Approval' },
  { key: 'needs_attention', label: 'Needs Attention' },
  { key: 'resolved', label: 'Resolved' },
];

const QUICK_EMOJIS = ['👋', '🙏', '✅', '💬', '✨', '📦', '📅', '💡', '❤️', '🙌', '👍', '😊'];

const TRANSLATE_LANGUAGES = ['Spanish', 'French', 'German', 'Portuguese', 'Arabic', 'Japanese', 'Hindi', 'English'];

function formatRelTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return String(iso).slice(0, 16);
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function getInitials(name: string): string {
  return (name || 'FB')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

function ownershipLabel(conv: Record<string, any>): { label: string; toneClass: string } {
  if (conv.ownership_state === 'RESOLVED' || conv.status === 'RESOLVED') {
    return { label: 'Resolved', toneClass: 'text-[var(--status-success-text)]' };
  }
  if (conv.needs_attention || conv.ownership_state === 'PENDING_HUMAN_REVIEW' || conv.status === 'ESCALATED') {
    return { label: 'Needs Attention', toneClass: 'text-[var(--status-warning-text)]' };
  }
  if (conv.ownership_state === 'PAUSED') {
    return { label: 'AI Paused', toneClass: 'text-[var(--text-muted)]' };
  }
  if (conv.ownership_state === 'HUMAN_MANAGED' || conv.ai_paused) {
    return { label: 'Human Managed', toneClass: 'text-[var(--accent-cyan)]' };
  }
  return { label: 'AI Managed', toneClass: 'text-[var(--accent-teal-hover)]' };
}

function renderDeliveryStatus(item: EngagementMessageItemDTO) {
  const st = item.deliveryStatus;
  if (!st) return null;
  if (st === 'SENDING') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] font-mono">
        <Loader2 className="w-3 h-3 animate-spin" />
        <span>Sending</span>
      </span>
    );
  }
  if (st === 'SENT') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] font-mono">
        <Check className="w-3 h-3" />
        <span>Sent</span>
      </span>
    );
  }
  if (st === 'DELIVERED') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-cyan)] font-mono">
        <CheckCheck className="w-3 h-3" />
        <span>Delivered</span>
      </span>
    );
  }
  if (st === 'READ') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--status-success-text)] font-mono">
        <CheckCheck className="w-3 h-3" />
        <span>Read</span>
      </span>
    );
  }
  if (st === 'FAILED') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--status-error-text)] font-mono">
        <AlertTriangle className="w-3 h-3" />
        <span>Failed</span>
      </span>
    );
  }
  return <span className="text-[11px] text-[var(--text-muted)] font-mono">{st}</span>;
}

export const HybridEngagementCenter: React.FC<{
  api: ApiClient;
  pages: HybridPageRef[];
  selectedPageId: string;
  onConversationsLoaded?: (conversations: Array<Record<string, any>>) => void;
}> = ({ api, pages, selectedPageId, onConversationsLoaded }) => {
  const [pageScopeId, setPageScopeId] = useState<string>(selectedPageId || 'all');
  const [filterBucket, setFilterBucket] = useState<FilterBucket>('all');
  const [search, setSearch] = useState('');
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [sentimentFilter, setSentimentFilter] = useState('');
  const [handlingModeFilter, setHandlingModeFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [conversations, setConversations] = useState<Array<Record<string, any>>>([]);
  const [counts, setCounts] = useState<Record<FilterBucket, number>>({
    all: 0,
    comments: 0,
    messenger: 0,
    unread: 0,
    ai_managed: 0,
    human_managed: 0,
    pending_approval: 0,
    needs_attention: 0,
    resolved: 0,
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeDetail, setActiveDetail] = useState<Record<string, any> | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [showInspector, setShowInspector] = useState(true);

  // Composer state
  const [composerText, setComposerText] = useState('');
  const [targetCommentId, setTargetCommentId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<EngagementAttachmentDTO[]>([]);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [resolveOnSend, setResolveOnSend] = useState(false);
  const [wasAiGenerated, setWasAiGenerated] = useState(false);
  const [aiOriginalDraft, setAiOriginalDraft] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [translateLang, setTranslateLang] = useState('Spanish');

  // Optional AI preview (never overwrites non-empty human draft silently)
  const [aiPreview, setAiPreview] = useState<{
    action: EngagementAIAssistAction;
    outputText: string;
    missingFactsWarning?: string;
    needsAttentionReason?: string;
    knowledgeUsed?: Array<{ id: string; title: string; category: string }>;
  } | null>(null);
  const [aiBusyAction, setAiBusyAction] = useState<EngagementAIAssistAction | null>(null);

  // Controls & Sync & Simulator
  const [syncingChannel, setSyncingChannel] = useState<'all' | 'comments' | 'messenger' | null>(null);
  const [showSimulator, setShowSimulator] = useState(false);
  const [simPageId, setSimPageId] = useState(selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '');
  const [simChannel, setSimChannel] = useState<'COMMENT' | 'MESSENGER'>('COMMENT');
  const [simAuthor, setSimAuthor] = useState('Jordan Lee');
  const [simThreadId, setSimThreadId] = useState('');
  const [simMessage, setSimMessage] = useState('');
  const [simBusy, setSimBusy] = useState(false);

  // Moderation & Action feedback
  const [banner, setBanner] = useState<{ tone: 'info' | 'error' | 'success'; text: string } | null>(null);
  const [confirmModal, setConfirmModal] = useState<{
    title: string;
    body: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [modalBusy, setModalBusy] = useState(false);

  // Lead quick upsert form in right pane
  const [leadFormOpen, setLeadFormOpen] = useState(false);
  const [leadForm, setLeadForm] = useState<{
    leadName: string;
    customerInterest: string;
    leadCategory: LeadCategory;
    priority: LeadPriority;
    followUpNotes: string;
  }>({
    leadName: '',
    customerInterest: '',
    leadCategory: 'Interested',
    priority: 'medium',
    followUpNotes: '',
  });
  const [leadSaving, setLeadSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setPageScopeId(selectedPageId || 'all');
    if (selectedPageId !== 'all') setSimPageId(selectedPageId);
    else if (!simPageId && pages[0]?.id) setSimPageId(pages[0].id);
  }, [selectedPageId, pages]);

  const loadConversations = async (silent = false) => {
    if (!silent) setLoadingList(true);
    try {
      const q = new URLSearchParams();
      if (pageScopeId && pageScopeId !== 'all') q.set('pageId', pageScopeId);
      if (filterBucket && filterBucket !== 'all') q.set('filter', filterBucket);
      if (sentimentFilter) q.set('sentiment', sentimentFilter);
      if (handlingModeFilter) q.set('handlingMode', handlingModeFilter);
      if (fromDate) q.set('fromDate', fromDate);
      if (toDate) q.set('toDate', toDate);
      if (search.trim()) q.set('search', search.trim());

      const res = await api.get<{
        conversations: Array<Record<string, any>>;
        counts?: Record<FilterBucket, number>;
      }>(`/api/community/conversations?${q.toString()}`);

      setConversations(res.conversations || []);
      if (res.counts) setCounts(res.counts);
      onConversationsLoaded?.(res.conversations || []);

      // Keep selection synchronized cleanly when switching pages/filters
      if (res.conversations.length > 0) {
        const stillVisible = selectedId && res.conversations.some((c) => c.id === selectedId);
        if (!stillVisible) {
          setSelectedId(res.conversations[0].id);
        }
      } else {
        setSelectedId(null);
        setActiveDetail(null);
      }
    } catch (err: any) {
      setBanner({ tone: 'error', text: err.message || 'Failed to load conversations.' });
    } finally {
      if (!silent) setLoadingList(false);
    }
  };

  const loadDetail = async (convId: string, markReadIfUnread = false) => {
    setLoadingDetail(true);
    try {
      const res = await api.get<{ conversation: Record<string, any> }>(`/api/community/conversations/${convId}`);
      setActiveDetail(res.conversation);
      if (markReadIfUnread && Number(res.conversation?.unread_count || 0) > 0) {
        await api.post(`/api/community/conversations/${convId}/read`);
        setActiveDetail((prev) => (prev && prev.id === convId ? { ...prev, unread_count: 0 } : prev));
        setConversations((list) =>
          list.map((c) => (c.id === convId ? { ...c, unread_count: 0 } : c))
        );
        setCounts((prev) => ({
          ...prev,
          unread: Math.max(0, Number(prev.unread || 0) - 1),
        }));
      }
    } catch (err: any) {
      setBanner({ tone: 'error', text: err.message || 'Failed to load conversation thread.' });
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    void loadConversations();
  }, [pageScopeId, filterBucket, sentimentFilter, handlingModeFilter, fromDate, toDate, search]);

  useEffect(() => {
    if (!selectedId) {
      setActiveDetail(null);
      return;
    }
    setTargetCommentId(null);
    setAiPreview(null);
    setAttachments([]);
    setShowEmojiPicker(false);
    setWasAiGenerated(false);
    setAiOriginalDraft(null);
    setLeadFormOpen(false);
    void loadDetail(selectedId, true);
  }, [selectedId]);

  useEffect(() => {
    const t = setInterval(() => {
      void loadConversations(true);
      if (selectedId) {
        void loadDetail(selectedId, false);
      }
    }, 30_000);
    return () => clearInterval(t);
  }, [selectedId, pageScopeId, filterBucket, sentimentFilter, handlingModeFilter, fromDate, toDate, search]);

  const activeConv = activeDetail;
  const activeChannel: 'COMMENT' | 'MESSENGER' =
    activeConv?.channel_type === 'MESSENGER' ? 'MESSENGER' : 'COMMENT';
  const activeCaps: EngagementPageCapabilitiesDTO | undefined = activeConv?.page_capabilities;
  const timeline: EngagementMessageItemDTO[] = Array.isArray(activeConv?.timeline) ? activeConv.timeline : [];

  const targetCommentItem = useMemo(() => {
    if (!targetCommentId) return null;
    return timeline.find((t) => t.kind === 'INCOMING' && t.commentId === targetCommentId) || null;
  }, [timeline, targetCommentId]);

  const isHumanEditedFromAi =
    wasAiGenerated && aiOriginalDraft !== null && composerText.trim() !== aiOriginalDraft.trim();

  const handleSync = async (channel: 'all' | 'comments' | 'messenger') => {
    const pid = activeConv?.page_id || (pageScopeId !== 'all' ? pageScopeId : pages[0]?.id);
    if (!pid) {
      setBanner({ tone: 'error', text: 'Select or connect a Facebook Page first to synchronize.' });
      return;
    }
    setSyncingChannel(channel);
    setBanner(null);
    try {
      const res = await api.post<{
        commentsImported: number;
        messengerImported: number;
        errors: string[];
      }>('/api/community/sync', { pageId: pid, channel });
      const summary = `Synced ${res.commentsImported} comment(s) and ${res.messengerImported} Messenger message(s).`;
      if (res.errors?.length) {
        setBanner({ tone: 'error', text: `${summary} Warnings: ${res.errors.join(' | ')}` });
      } else {
        setBanner({ tone: 'success', text: summary });
      }
      await loadConversations();
      if (selectedId) await loadDetail(selectedId, false);
    } catch (err: any) {
      setBanner({ tone: 'error', text: err.message || 'Meta synchronization failed.' });
    } finally {
      setSyncingChannel(null);
    }
  };

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simPageId || !simMessage.trim()) return;
    setSimBusy(true);
    setBanner(null);
    try {
      const res = await api.post<{ conversationId?: string; result?: { status?: string } }>(
        '/api/community/simulate-comment',
        {
          pageId: simPageId,
          authorName: simAuthor,
          message: simMessage,
          threadId: simThreadId || undefined,
          channel: simChannel,
        }
      );
      setSimMessage('');
      if (res.conversationId) {
        setSimThreadId(res.conversationId);
        setSelectedId(res.conversationId);
      }
      setBanner({
        tone: 'info',
        text: `Ingested test ${simChannel === 'MESSENGER' ? 'Messenger DM' : 'comment'} (${res.result?.status || 'processed'}).`,
      });
      await loadConversations();
      if (res.conversationId) await loadDetail(res.conversationId, false);
    } catch (err: any) {
      setBanner({ tone: 'error', text: err.message });
    } finally {
      setSimBusy(false);
    }
  };

  const handleOwnershipAction = async (
    action: 'takeover' | 'pause-ai' | 'resume-ai' | 'resolve' | 'reopen',
    extraBody?: Record<string, unknown>
  ) => {
    if (!activeConv) return;
    setBanner(null);
    try {
      const res = await api.post<{ conversation: Record<string, any> }>(
        `/api/community/conversations/${activeConv.id}/${action}`,
        extraBody
      );
      setActiveDetail(res.conversation);
      await loadConversations(true);
      const labelMap: Record<string, string> = {
        takeover: 'Human takeover enabled — AI autopilot paused for this conversation.',
        'pause-ai': 'AI automation paused for this conversation.',
        'resume-ai': 'Conversation returned to AI autopilot.',
        resolve: 'Conversation marked as resolved.',
        reopen: 'Conversation reopened.',
      };
      setBanner({ tone: 'success', text: labelMap[action] });
    } catch (err: any) {
      setBanner({ tone: 'error', text: err.message });
    }
  };

  const handleHandlingModeChange = async (mode: ConversationHandlingMode) => {
    if (!activeConv) return;
    setBanner(null);
    try {
      const res = await api.patch<{ conversation: Record<string, any> }>(
        `/api/community/conversations/${activeConv.id}/mode`,
        { handlingMode: mode }
      );
      setActiveDetail(res.conversation);
      await loadConversations(true);
      setBanner({ tone: 'info', text: `Conversation handling mode updated to ${mode}.` });
    } catch (err: any) {
      setBanner({ tone: 'error', text: err.message });
    }
  };

  const handleSendReply = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeConv) return;
    if (!composerText.trim() && attachments.length === 0) return;

    setSending(true);
    setBanner(null);
    try {
      const res = await api.post<{
        conversation: Record<string, any>;
        deliveryStatus: string;
      }>(`/api/community/conversations/${activeConv.id}/reply`, {
        commentId: targetCommentId || undefined,
        replyText: composerText.trim(),
        attachments,
        wasAiGenerated,
        wasHumanEdited: isHumanEditedFromAi,
        wasHumanApproved: wasAiGenerated,
        resolveAfterSend: resolveOnSend,
      });

      setComposerText('');
      setAttachments([]);
      setTargetCommentId(null);
      setAiPreview(null);
      setWasAiGenerated(false);
      setAiOriginalDraft(null);
      setActiveDetail(res.conversation);
      await loadConversations(true);
      setBanner({
        tone: 'success',
        text: `${activeChannel === 'MESSENGER' ? 'Messenger reply' : 'Comment reply'} sent to Meta.`,
      });
      setTimeout(() => streamEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 80);
    } catch (err: any) {
      setBanner({ tone: 'error', text: err.message || 'Reply dispatch failed.' });
      await loadDetail(activeConv.id, false);
      await loadConversations(true);
    } finally {
      setSending(false);
    }
  };

  const handleRetryFailedMessage = async (messageId: string) => {
    if (!activeConv) return;
    setBanner(null);
    try {
      const res = await api.post<{ conversation: Record<string, any> }>(
        `/api/community/messages/${messageId}/retry`,
        {}
      );
      setActiveDetail(res.conversation);
      await loadConversations(true);
      setBanner({ tone: 'success', text: 'Failed message retried and sent to Meta.' });
    } catch (err: any) {
      setBanner({ tone: 'error', text: err.message || 'Retry failed.' });
      await loadDetail(activeConv.id, false);
    }
  };

  const handleAIAssist = async (action: EngagementAIAssistAction, commentIdOverride?: string | null) => {
    if (!activeConv) return;
    setAiBusyAction(action);
    setBanner(null);
    try {
      const res = await api.post<{
        action: EngagementAIAssistAction;
        outputText: string;
        missingFactsWarning?: string;
        needsAttentionReason?: string;
        knowledgeUsed?: Array<{ id: string; title: string; category: string }>;
      }>(`/api/community/conversations/${activeConv.id}/ai-assist`, {
        action,
        commentId: commentIdOverride ?? targetCommentId ?? undefined,
        draftText: composerText,
        targetLanguage: action === 'translate' ? translateLang : undefined,
      });

      if (action === 'summarize' || action === 'analyze') {
        await loadDetail(activeConv.id, false);
        setBanner({
          tone: 'info',
          text:
            action === 'summarize'
              ? 'Thread summary updated in Context & CRM.'
              : `Analysis updated${res.needsAttentionReason ? `: ${res.needsAttentionReason}` : '.'}`,
        });
      } else if (!composerText.trim() && res.outputText) {
        // Composer is empty — load suggestion cleanly for human inspection/editing
        setComposerText(res.outputText);
        setWasAiGenerated(true);
        setAiOriginalDraft(res.outputText);
        if (commentIdOverride) setTargetCommentId(commentIdOverride);
        if (res.missingFactsWarning) {
          setAiPreview({
            action,
            outputText: res.outputText,
            missingFactsWarning: res.missingFactsWarning,
            knowledgeUsed: res.knowledgeUsed,
          });
        }
      } else {
        // Preserve already-typed human content — show explicit review banner before replacing
        setAiPreview({
          action,
          outputText: res.outputText,
          missingFactsWarning: res.missingFactsWarning,
          needsAttentionReason: res.needsAttentionReason,
          knowledgeUsed: res.knowledgeUsed,
        });
      }
    } catch (err: any) {
      setBanner({
        tone: 'error',
        text: `${err.message || 'AI assist unavailable'} — manual replying continues to work normally.`,
      });
    } finally {
      setAiBusyAction(null);
    }
  };

  const handleAttachFiles = async (files: FileList | null) => {
    if (!files || !files.length || !activeConv) return;
    if (activeChannel !== 'MESSENGER') {
      setBanner({ tone: 'error', text: 'File attachments are supported in Messenger threads only.' });
      return;
    }

    const file = files[0];
    if (file.size > META_MESSENGER_LIMITS.maxAttachmentBytes) {
      setBanner({
        tone: 'error',
        text: `Attachment "${file.name}" exceeds Meta Messenger's 25 MB limit.`,
      });
      return;
    }

    setUploadPct(0);
    setBanner(null);
    try {
      const uploaded = await api.uploadMediaFile(
        file,
        activeConv.page_id,
        (pct) => setUploadPct(pct),
        'messenger'
      );
      setAttachments((prev) => [
        ...prev,
        {
          type: uploaded.mediaType,
          url: uploaded.fileUrl,
          mimeType: uploaded.mimeType,
          filename: uploaded.originalFilename,
          sizeBytes: uploaded.fileSizeBytes,
        },
      ]);
    } catch (err: any) {
      setBanner({ tone: 'error', text: err.message || 'Attachment upload failed.' });
    } finally {
      setUploadPct(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleToggleHandled = async (commentId: string, handled: boolean) => {
    setBanner(null);
    try {
      const res = await api.post<{ conversation: Record<string, any> }>(
        `/api/community/comments/${commentId}/handled`,
        { handled }
      );
      setActiveDetail(res.conversation);
      await loadConversations(true);
    } catch (err: any) {
      setBanner({ tone: 'error', text: err.message });
    }
  };

  const handleHideComment = (commentId: string, nextHidden: boolean) => {
    setConfirmModal({
      title: nextHidden ? 'Hide comment on Facebook?' : 'Unhide comment on Facebook?',
      body: nextHidden
        ? 'Hiding this comment conceals it from other Facebook visitors while keeping it visible to you and the commenter.'
        : 'Unhiding makes this comment publicly visible again on the Facebook post.',
      confirmLabel: nextHidden ? 'Hide Comment' : 'Unhide Comment',
      onConfirm: async () => {
        const res = await api.post<{ conversation: Record<string, any> }>(
          `/api/community/comments/${commentId}/hide`,
          { hidden: nextHidden }
        );
        setActiveDetail(res.conversation);
        await loadConversations(true);
        setBanner({ tone: 'success', text: nextHidden ? 'Comment hidden on Facebook.' : 'Comment unhidden.' });
      },
    });
  };

  const handleDeleteComment = (commentId: string) => {
    setConfirmModal({
      title: 'Delete comment permanently from Facebook?',
      body: 'This action calls the Meta Graph API to delete the comment on Facebook and marks it deleted locally. This cannot be undone.',
      confirmLabel: 'Delete Comment',
      destructive: true,
      onConfirm: async () => {
        const res = await api.del<{ conversation: Record<string, any> }>(
          `/api/community/comments/${commentId}`
        );
        setActiveDetail(res.conversation);
        await loadConversations(true);
        setBanner({ tone: 'success', text: 'Comment deleted on Facebook.' });
      },
    });
  };

  const handleSaveLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv) return;
    setLeadSaving(true);
    setBanner(null);
    try {
      await api.post(`/api/community/conversations/${activeConv.id}/lead`, leadForm);
      await loadDetail(activeConv.id, false);
      await loadConversations(true);
      setLeadFormOpen(false);
      setBanner({ tone: 'success', text: 'Lead saved and linked to this conversation.' });
    } catch (err: any) {
      setBanner({ tone: 'error', text: err.message });
    } finally {
      setLeadSaving(false);
    }
  };

  const openLeadEditor = () => {
    if (!activeConv) return;
    const existing = activeConv.lead;
    const lastIncoming = timeline.filter((t) => t.kind === 'INCOMING').slice(-1)[0];
    setLeadForm({
      leadName: existing?.lead_name || activeConv.participant_name || '',
      customerInterest: existing?.customer_interest || lastIncoming?.messageText || activeConv.context_summary || '',
      leadCategory: (existing?.lead_category as LeadCategory) || 'Interested',
      priority: (existing?.priority as LeadPriority) || 'medium',
      followUpNotes: existing?.follow_up_notes || '',
    });
    setLeadFormOpen(true);
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar: Page Selector, Sync Actions, Simulator Toggle */}
      <div className="surface-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0 sm:min-w-[260px]">
            <select
              aria-label="Filter inbox by Facebook Page"
              value={pageScopeId}
              onChange={(e) => setPageScopeId(e.target.value)}
              className="app-input px-3 py-2 rounded-lg text-xs font-medium w-full sm:w-auto min-w-0 sm:min-w-[180px]"
            >
              <option value="all">All Connected Pages ({pages.length})</option>
              {pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.page_name}
                </option>
              ))}
            </select>

            <div className="relative flex-1 min-w-0 sm:min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search customer, post, message..."
                className="app-input w-full pl-9 pr-3 py-2 rounded-lg text-xs"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowMoreFilters((v) => !v)}
              className={`btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs cursor-pointer ${
                showMoreFilters || sentimentFilter || handlingModeFilter || fromDate || toDate
                  ? 'border-[var(--border-selected)] text-[var(--accent-cyan)]'
                  : ''
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Filters</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSync('comments')}
              disabled={syncingChannel !== null || pages.length === 0}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[var(--accent-cyan)] ${syncingChannel === 'comments' ? 'animate-spin' : ''}`} />
              <span>Sync Comments</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSync('messenger')}
              disabled={syncingChannel !== null || pages.length === 0}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[var(--accent-teal)] ${syncingChannel === 'messenger' ? 'animate-spin' : ''}`} />
              <span>Sync Messenger</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSimulator((v) => !v)}
              className={`btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer ${
                showSimulator ? 'border-[var(--border-selected)] text-[var(--accent-cyan)]' : ''
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Test Simulator</span>
            </button>
          </div>
        </div>

        {/* 9 Unified Filter Buckets */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]">
          {FILTER_TABS.map((tab) => {
            const active = filterBucket === tab.key;
            const countVal = Number(counts[tab.key] ?? 0);
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilterBucket(tab.key)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--bg-selected)] border border-[var(--border-selected)] text-[var(--text-primary)]'
                    : 'border border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/50'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    active ? 'text-[var(--accent-cyan)]' : 'text-[var(--text-disabled)]'
                  }`}
                >
                  {countVal}
                </span>
              </button>
            );
          })}
        </div>

        {/* Advanced Filters Row */}
        {showMoreFilters && (
          <div className="pt-2 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs items-end">
            <div>
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">Sentiment</label>
              <select
                value={sentimentFilter}
                onChange={(e) => setSentimentFilter(e.target.value)}
                className="app-input w-full px-2.5 py-1.5 rounded-lg text-xs"
              >
                <option value="">All Sentiments</option>
                <option value="POSITIVE">Positive</option>
                <option value="NEUTRAL">Neutral</option>
                <option value="NEGATIVE">Negative</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">Handling Mode</label>
              <select
                value={handlingModeFilter}
                onChange={(e) => setHandlingModeFilter(e.target.value)}
                className="app-input w-full px-2.5 py-1.5 rounded-lg text-xs"
              >
                <option value="">All Modes</option>
                <option value="MANUAL">Manual Only</option>
                <option value="HYBRID">Hybrid</option>
                <option value="AUTOMATIC">Automatic</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">From Date</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="app-input w-full px-2.5 py-1.5 rounded-lg text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">To Date</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="app-input w-full px-2.5 py-1.5 rounded-lg text-xs font-mono"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setSentimentFilter('');
                setHandlingModeFilter('');
                setFromDate('');
                setToDate('');
                setSearch('');
              }}
              className="btn-secondary px-3 py-1.5 rounded-lg text-xs cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        )}

        {/* Collapsible Simulator Drawer */}
        {showSimulator && (
          <form
            onSubmit={handleSimulate}
            className="pt-3 border-t border-[var(--border-subtle)] grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end text-xs"
          >
            <div className="md:col-span-2">
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">Page</label>
              <select
                value={simPageId}
                onChange={(e) => setSimPageId(e.target.value)}
                className="app-input w-full px-2.5 py-1.5 rounded-lg text-xs"
              >
                {pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.page_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">Channel</label>
              <select
                value={simChannel}
                onChange={(e) => setSimChannel(e.target.value as 'COMMENT' | 'MESSENGER')}
                className="app-input w-full px-2.5 py-1.5 rounded-lg text-xs"
              >
                <option value="COMMENT">Comment</option>
                <option value="MESSENGER">Messenger DM</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">Visitor Name</label>
              <input
                value={simAuthor}
                onChange={(e) => setSimAuthor(e.target.value)}
                className="app-input w-full px-2.5 py-1.5 rounded-lg text-xs"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">Thread Key</label>
              <input
                value={simThreadId}
                onChange={(e) => setSimThreadId(e.target.value)}
                placeholder="optional thread id"
                className="app-input w-full px-2.5 py-1.5 rounded-lg text-xs font-mono"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">Incoming Message</label>
              <input
                required
                value={simMessage}
                onChange={(e) => setSimMessage(e.target.value)}
                placeholder="Do you ship internationally?"
                className="app-input w-full px-2.5 py-1.5 rounded-lg text-xs"
              />
            </div>
            <div className="md:col-span-1">
              <button
                type="submit"
                disabled={simBusy || !simPageId}
                className="btn-primary w-full px-2.5 py-1.5 rounded-lg text-xs cursor-pointer"
              >
                {simBusy ? '...' : 'Send'}
              </button>
            </div>
          </form>
        )}
      </div>

      {banner && (
        <div
          className={`px-4 py-2.5 rounded-xl text-xs flex items-center justify-between gap-3 ${
            banner.tone === 'error'
              ? 'banner-error'
              : banner.tone === 'success'
                ? 'banner-success'
                : 'banner-info'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="opacity-70 hover:opacity-100 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 3-Pane Split Unified Inbox */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch min-h-[620px]">
        {/* LEFT PANE: Conversation List */}
        <div className="lg:col-span-4 xl:col-span-3 surface-card rounded-2xl flex flex-col overflow-hidden max-h-[760px]">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--text-primary)]">
              Conversations ({conversations.length})
            </span>
            {loadingList && <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-cyan)]" />}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
            {conversations.length === 0 ? (
              <div className="p-8 text-center text-xs text-[var(--text-muted)] space-y-2">
                <MessageSquare className="w-6 h-6 mx-auto opacity-50" />
                <p>No conversations match the current filter.</p>
                <p className="text-[11px]">Click Sync Comments / Sync Messenger or use Test Simulator.</p>
              </div>
            ) : (
              conversations.map((conv) => {
                const isSelected = conv.id === selectedId;
                const owner = ownershipLabel(conv);
                const unread = Number(conv.unread_count || 0);
                const isMessenger = conv.channel_type === 'MESSENGER';
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => setSelectedId(conv.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer space-y-1.5 ${
                      isSelected
                        ? 'bg-[var(--bg-selected)] border-l-2 border-l-[var(--accent-cyan)]'
                        : 'hover:bg-[var(--bg-hover)]/45 border-l-2 border-l-transparent'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {conv.participant_avatar_url ? (
                          <img
                            src={conv.participant_avatar_url}
                            alt={conv.participant_name}
                            className="w-8 h-8 rounded-full object-cover shrink-0 border border-[var(--border-subtle)]"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-[var(--bg-inset)] border border-[var(--border-default)] text-[11px] font-semibold text-[var(--accent-cyan)] flex items-center justify-center shrink-0">
                            {getInitials(conv.participant_name)}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                              {conv.participant_name || 'Facebook User'}
                            </span>
                            {unread > 0 && (
                              <span className="px-1.5 py-0.2 rounded bg-[var(--accent-cyan)] text-[var(--text-on-accent)] text-[10px] font-mono font-semibold tabular-nums shrink-0">
                                {unread}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1 truncate">
                            {isMessenger ? (
                              <MessageCircle className="w-3 h-3 text-[var(--accent-teal)] shrink-0" />
                            ) : (
                              <MessageSquare className="w-3 h-3 text-[var(--accent-cyan)] shrink-0" />
                            )}
                            <span className="truncate">{conv.page_name}</span>
                          </div>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)] shrink-0">
                        {formatRelTime(conv.last_message_at)}
                      </span>
                    </div>

                    <p className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-snug">
                      {conv.latest_message_preview || 'No message preview'}
                    </p>

                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className={`font-medium ${owner.toneClass}`}>{owner.label}</span>
                      <span className="text-[var(--text-muted)] font-mono">
                        {isMessenger ? 'Messenger' : 'Comment'}
                        {conv.has_failed_delivery ? ' · Send Failed' : ''}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* CENTER PANE: Thread Stream + Unified Composer */}
        <div
          className={`${
            showInspector ? 'lg:col-span-5 xl:col-span-6' : 'lg:col-span-8 xl:col-span-9'
          } surface-card rounded-2xl flex flex-col overflow-hidden max-h-[760px]`}
        >
          {!activeConv ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center text-sm text-[var(--text-muted)] space-y-2">
              <MessageSquare className="w-8 h-8 opacity-40" />
              <p className="font-medium text-[var(--text-primary)]">Select a conversation to view &amp; reply</p>
              <p className="text-xs max-w-md">
                Manage Facebook Page comments and Messenger threads manually or with AI Autopilot in one workspace.
              </p>
            </div>
          ) : (
            <>
              {/* Conversation Ownership & Mode Control Header */}
              <div className="px-4 py-3 border-b border-[var(--border-default)] space-y-2.5 bg-[var(--bg-inset)]/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                        {activeConv.participant_name || 'Facebook User'}
                      </h2>
                      <span className="text-xs text-[var(--text-muted)]">·</span>
                      <span className="text-xs text-[var(--text-secondary)] truncate">{activeConv.page_name}</span>
                      <span className="text-xs text-[var(--text-muted)]">·</span>
                      <span className={`text-xs font-medium ${ownershipLabel(activeConv).toneClass}`}>
                        {ownershipLabel(activeConv).label}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      Channel: {activeChannel === 'MESSENGER' ? 'Facebook Messenger' : 'Page Comment Thread'}
                      {' · '}Effective Automation: <span className="font-mono">{activeConv.effective_handling_mode}</span>
                      {activeConv.ai_paused ? ' · AI Paused on this conversation only' : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      aria-label="Conversation handling mode"
                      value={activeConv.handling_mode || 'INHERIT'}
                      onChange={(e) => void handleHandlingModeChange(e.target.value as ConversationHandlingMode)}
                      className="app-input px-2 py-1 rounded-lg text-[11px]"
                    >
                      <option value="INHERIT">Mode: Inherit Page</option>
                      <option value="MANUAL">Mode: Manual Only</option>
                      <option value="HYBRID">Mode: Hybrid Draft</option>
                      <option value="AUTOMATIC">Mode: AI Auto</option>
                    </select>

                    {!activeConv.ai_paused && activeConv.ownership_state === 'AI_MANAGED' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleOwnershipAction('takeover')}
                          className="btn-accent-subtle inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Take Over</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleOwnershipAction('pause-ai')}
                          className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          <span>Pause AI</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          void handleOwnershipAction('resume-ai', {
                            handlingMode: activeConv.handling_mode === 'MANUAL' ? 'INHERIT' : activeConv.handling_mode,
                          })
                        }
                        className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] text-[var(--accent-teal-hover)] cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Resume AI</span>
                      </button>
                    )}

                    {activeConv.status !== 'RESOLVED' ? (
                      <button
                        type="button"
                        onClick={() => void handleOwnershipAction('resolve')}
                        className="btn-success inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Resolve</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleOwnershipAction('reopen')}
                        className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reopen</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowInspector((v) => !v)}
                      title="Toggle context & CRM inspector"
                      className="btn-secondary p-1.5 rounded-lg cursor-pointer"
                    >
                      {showInspector ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Permission warnings when active channel lacks required Meta scopes */}
                {activeCaps &&
                  ((activeChannel === 'MESSENGER' && !activeCaps.canSendMessenger) ||
                    (activeChannel === 'COMMENT' && !activeCaps.canReplyComments)) && (
                    <div className="px-3 py-2 rounded-lg banner-error text-[11px] flex items-center gap-2">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        Missing Meta permission for{' '}
                        {activeChannel === 'MESSENGER' ? 'pages_messaging' : 'pages_manage_engagement'}. Reconnect Page
                        permissions in Integrations to send live Meta replies.
                      </span>
                    </div>
                  )}
              </div>

              {/* Related Post Context Banner (for Page Comment threads) */}
              {activeChannel === 'COMMENT' &&
                (activeConv.related_post_message || activeConv.related_post_picture_url || activeConv.related_post_permalink_url) && (
                  <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)]/35 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-3 min-w-0">
                      {activeConv.related_post_picture_url && (
                        <img
                          src={activeConv.related_post_picture_url}
                          alt="Related Facebook post"
                          className="w-10 h-10 rounded-lg object-cover shrink-0 border border-[var(--border-subtle)]"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-[var(--text-muted)]">Original Facebook Post</div>
                        <p className="text-xs text-[var(--text-primary)] line-clamp-1">
                          {activeConv.related_post_message || 'Post attachment'}
                        </p>
                      </div>
                    </div>
                    {activeConv.related_post_permalink_url && (
                      <a
                        href={activeConv.related_post_permalink_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] whitespace-nowrap shrink-0"
                      >
                        <span>View Post</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                )}

              {/* Chronological Conversation Stream */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {loadingDetail && timeline.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[var(--text-muted)]">Loading thread...</div>
                ) : timeline.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[var(--text-muted)]">No messages recorded yet.</div>
                ) : (
                  timeline.map((item) => {
                    const isIncoming = item.kind === 'INCOMING';
                    const isAi = item.senderType === 'AI';
                    const isExternalPage = item.senderType === 'EXTERNAL_PAGE';

                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl p-3.5 space-y-2 border transition-colors ${
                          isIncoming
                            ? 'surface-inset border-[var(--border-subtle)] mr-6'
                            : isAi
                              ? 'bg-[var(--bg-selected)]/60 border-[var(--border-selected)] ml-6'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-strong)] ml-6'
                        } ${item.isHidden ? 'opacity-70' : ''}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isIncoming ? (
                              <span className="font-semibold text-[var(--text-primary)]">{item.senderName}</span>
                            ) : isAi ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent-teal-hover)]">
                                <Bot className="w-3.5 h-3.5" />
                                <span>{item.senderName} (AI Autopilot)</span>
                              </span>
                            ) : isExternalPage ? (
                              <span className="font-semibold text-[var(--text-secondary)]">
                                {item.senderName} (Sent via Facebook)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent-cyan)]">
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>{item.senderName}</span>
                              </span>
                            )}

                            {!isIncoming && item.wasAiGenerated && item.wasHumanEdited && (
                              <span className="text-[10px] font-mono text-[var(--text-muted)]">· AI Draft · Human Edited</span>
                            )}
                            {isIncoming && item.sentiment && (
                              <span className="text-[var(--text-muted)]">· {item.sentiment}</span>
                            )}
                            {isIncoming && item.isBuyingIntent && (
                              <span className="text-[var(--accent-teal-hover)] font-medium">· Buying Intent</span>
                            )}
                            {item.isHidden && (
                              <span className="text-[var(--status-warning-text)] font-medium">· Hidden on Facebook</span>
                            )}
                            {item.isDeleted && (
                              <span className="text-[var(--status-error-text)] font-medium">· Deleted</span>
                            )}
                            {isIncoming && item.handledLocally && (
                              <span className="text-[var(--status-success-text)]">· Handled</span>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            {!isIncoming && renderDeliveryStatus(item)}
                            <span className="font-mono tabular-nums text-[var(--text-muted)]">
                              {formatRelTime(item.timestamp)}
                            </span>
                          </div>
                        </div>

                        {item.messageText && (
                          <p className="text-xs text-[var(--text-primary)] whitespace-pre-wrap leading-relaxed">
                            {item.messageText}
                          </p>
                        )}

                        {/* Attachments rendering */}
                        {item.attachments?.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {item.attachments.map((att, idx) => {
                              if (att.type === 'image') {
                                return (
                                  <a
                                    key={idx}
                                    href={att.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="block rounded-lg overflow-hidden border border-[var(--border-default)] max-w-[200px]"
                                  >
                                    <img src={att.url} alt={att.filename || 'Attachment'} className="max-h-36 object-cover" />
                                  </a>
                                );
                              }
                              if (att.type === 'video') {
                                return (
                                  <video
                                    key={idx}
                                    src={att.url}
                                    controls
                                    className="max-h-40 rounded-lg border border-[var(--border-default)]"
                                  />
                                );
                              }
                              if (att.type === 'audio') {
                                return <audio key={idx} src={att.url} controls className="max-w-xs" />;
                              }
                              return (
                                <a
                                  key={idx}
                                  href={att.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px]"
                                >
                                  <FileText className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                                  <span>{att.filename || 'Download File'}</span>
                                </a>
                              );
                            })}
                          </div>
                        )}

                        {/* Safety escalation / failure diagnostic lines */}
                        {isIncoming && item.requiresHumanEscalation && (
                          <div className="flex items-center gap-1.5 text-[11px] text-[var(--status-warning-text)] pt-1">
                            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                            <span>Flagged for human attention ({item.escalationCategory || 'Safety/Review'})</span>
                          </div>
                        )}

                        {!isIncoming && item.deliveryStatus === 'FAILED' && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)] text-[11px] text-[var(--status-error-text)]">
                            <span>{item.errorMessage || 'Failed to deliver via Meta API.'}</span>
                            <button
                              type="button"
                              onClick={() => void handleRetryFailedMessage(item.id)}
                              className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] text-[var(--text-primary)] cursor-pointer"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>Retry Send</span>
                            </button>
                          </div>
                        )}

                        {/* Incoming Comment Inline Operator Actions */}
                        {isIncoming && !item.isDeleted && item.commentId && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-[var(--border-subtle)]/70">
                            {activeChannel === 'COMMENT' && (
                              <button
                                type="button"
                                onClick={() => setTargetCommentId(item.commentId!)}
                                className="btn-secondary inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] cursor-pointer"
                              >
                                <Reply className="w-3 h-3 text-[var(--accent-cyan)]" />
                                <span>Reply</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                if (item.aiSuggestedReply && !composerText.trim()) {
                                  setComposerText(item.aiSuggestedReply);
                                  setWasAiGenerated(true);
                                  setAiOriginalDraft(item.aiSuggestedReply);
                                  if (activeChannel === 'COMMENT') setTargetCommentId(item.commentId!);
                                } else {
                                  void handleAIAssist('generate_reply', item.commentId);
                                }
                              }}
                              disabled={aiBusyAction !== null}
                              className="btn-accent-subtle inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] cursor-pointer"
                            >
                              <Sparkles className="w-3 h-3" />
                              <span>{item.aiSuggestedReply ? 'Use AI Draft' : 'AI Suggest'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleToggleHandled(item.commentId!, !item.handledLocally)}
                              className="btn-secondary inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] cursor-pointer"
                            >
                              <CheckCircle2
                                className={`w-3 h-3 ${
                                  item.handledLocally ? 'text-[var(--status-success-text)]' : 'text-[var(--text-muted)]'
                                }`}
                              />
                              <span>{item.handledLocally ? 'Handled' : 'Mark Handled'}</span>
                            </button>

                            {item.permalinkUrl && (
                              <a
                                href={item.permalinkUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn-secondary inline-flex items-center gap-1 px-2 py-1 rounded text-[11px]"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Facebook</span>
                              </a>
                            )}

                            {activeChannel === 'COMMENT' && activeCaps?.canModerateComments && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleHideComment(item.commentId!, !item.isHidden)}
                                  className="btn-secondary inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] cursor-pointer"
                                >
                                  {item.isHidden ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                                  <span>{item.isHidden ? 'Unhide' : 'Hide'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteComment(item.commentId!)}
                                  className="btn-secondary inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-[var(--status-error-text)] cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Delete</span>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
                <div ref={streamEndRef} />
              </div>

              {/* Unified Reply Composer */}
              <form
                onSubmit={(e) => void handleSendReply(e)}
                className="border-t border-[var(--border-default)] p-3.5 space-y-2.5 bg-[var(--bg-inset)]/50"
              >
                {targetCommentItem && activeChannel === 'COMMENT' && (
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-selected)] border border-[var(--border-selected)] text-[11px]">
                    <span className="truncate text-[var(--text-primary)]">
                      Replying to <strong>{targetCommentItem.senderName}</strong>: “{targetCommentItem.messageText}”
                    </span>
                    <button
                      type="button"
                      onClick={() => setTargetCommentId(null)}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Non-destructive AI Draft Review Box */}
                {aiPreview && (
                  <div className="rounded-xl p-2.5 bg-[var(--bg-selected)]/70 border border-[var(--border-selected)] space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--accent-cyan)]">
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>AI Suggestion ({aiPreview.action.replace('_', ' ')})</span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setComposerText(aiPreview.outputText);
                            setWasAiGenerated(true);
                            setAiOriginalDraft(aiPreview.outputText);
                            setAiPreview(null);
                          }}
                          className="btn-primary px-2.5 py-1 rounded text-[11px] cursor-pointer"
                        >
                          Use This Draft
                        </button>
                        <button
                          type="button"
                          onClick={() => setAiPreview(null)}
                          className="btn-secondary px-2 py-1 rounded text-[11px] cursor-pointer"
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                    <p className="text-[var(--text-primary)] whitespace-pre-wrap">{aiPreview.outputText}</p>
                    {aiPreview.missingFactsWarning && (
                      <div className="text-[11px] text-[var(--status-warning-text)]">
                        Verify before sending: {aiPreview.missingFactsWarning}
                      </div>
                    )}
                  </div>
                )}

                {/* Optional AI Assist Toolbar */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['generate_reply', 'Generate Reply'],
                      ['rewrite', 'Rewrite'],
                      ['improve_tone', 'Improve Tone'],
                      ['shorten', 'Shorten'],
                      ['expand', 'Expand'],
                      ['follow_up', 'Follow-up'],
                    ] as Array<[EngagementAIAssistAction, string]>
                  ).map(([actKey, actLabel]) => (
                    <button
                      key={actKey}
                      type="button"
                      disabled={aiBusyAction !== null}
                      onClick={() => void handleAIAssist(actKey)}
                      className="btn-secondary inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] cursor-pointer disabled:opacity-50"
                    >
                      {aiBusyAction === actKey ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3 text-[var(--accent-cyan)]" />
                      )}
                      <span>{actLabel}</span>
                    </button>
                  ))}

                  <div className="inline-flex items-center gap-1">
                    <select
                      aria-label="Target translation language"
                      value={translateLang}
                      onChange={(e) => setTranslateLang(e.target.value)}
                      className="app-input px-1.5 py-1 rounded-md text-[11px]"
                    >
                      {TRANSLATE_LANGUAGES.map((lang) => (
                        <option key={lang} value={lang}>
                          {lang}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={aiBusyAction !== null}
                      onClick={() => void handleAIAssist('translate')}
                      className="btn-secondary inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] cursor-pointer disabled:opacity-50"
                    >
                      <Languages className="w-3 h-3 text-[var(--accent-teal)]" />
                      <span>Translate</span>
                    </button>
                  </div>
                </div>

                {/* Attachments preview strip */}
                {(attachments.length > 0 || uploadPct !== null) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {uploadPct !== null && (
                      <div className="text-[11px] font-mono text-[var(--accent-cyan)] flex items-center gap-1.5">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>Uploading {uploadPct}%</span>
                      </div>
                    )}
                    {attachments.map((att, idx) => (
                      <div
                        key={`${att.url}_${idx}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-[11px]"
                      >
                        {att.type === 'image' ? (
                          <ImageIcon className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                        ) : att.type === 'video' ? (
                          <Video className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
                        ) : att.type === 'audio' ? (
                          <Mic className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                        )}
                        <span className="truncate max-w-[140px]">{att.filename || att.type}</span>
                        <button
                          type="button"
                          onClick={() => setAttachments((list) => list.filter((_, i) => i !== idx))}
                          className="text-[var(--text-muted)] hover:text-[var(--status-error-text)] cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <textarea
                  rows={3}
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSendReply();
                    }
                  }}
                  placeholder={
                    activeChannel === 'MESSENGER'
                      ? `Write a Messenger reply to ${activeConv.participant_name}... (Cmd/Ctrl+Enter to send)`
                      : `Write a public Facebook comment reply... (Cmd/Ctrl+Enter to send)`
                  }
                  className="app-input w-full px-3 py-2 rounded-xl text-xs resize-y min-h-[70px]"
                />

                {/* Composer Bottom Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 relative">
                    <button
                      type="button"
                      onClick={() => setShowEmojiPicker((v) => !v)}
                      title="Insert emoji"
                      className="btn-secondary p-1.5 rounded-lg cursor-pointer"
                    >
                      <Smile className="w-4 h-4 text-[var(--accent-cyan)]" />
                    </button>
                    {showEmojiPicker && (
                      <div className="absolute bottom-10 left-0 z-20 p-2 rounded-xl surface-elevated grid grid-cols-6 gap-1">
                        {QUICK_EMOJIS.map((em) => (
                          <button
                            key={em}
                            type="button"
                            onClick={() => {
                              setComposerText((prev) => `${prev}${em}`);
                              setShowEmojiPicker(false);
                            }}
                            className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-sm cursor-pointer"
                          >
                            {em}
                          </button>
                        ))}
                      </div>
                    )}

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*,video/*,audio/*,.pdf,.txt,.csv,.zip,.docx"
                      className="hidden"
                      onChange={(e) => void handleAttachFiles(e.target.files)}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={activeChannel !== 'MESSENGER' || uploadPct !== null}
                      title={
                        activeChannel === 'MESSENGER'
                          ? 'Attach image, video, audio, or document (max 25 MB)'
                          : 'Attachments available in Messenger conversations'
                      }
                      className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] cursor-pointer disabled:opacity-45"
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                      <span>Attach</span>
                    </button>

                    <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={resolveOnSend}
                        onChange={(e) => setResolveOnSend(e.target.checked)}
                        className="rounded border-[var(--border-default)]"
                      />
                      <span>Resolve on send</span>
                    </label>
                  </div>

                  <div className="flex items-center gap-2">
                    {(composerText || attachments.length > 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          setComposerText('');
                          setAttachments([]);
                          setWasAiGenerated(false);
                          setAiOriginalDraft(null);
                        }}
                        className="btn-secondary px-2.5 py-1.5 rounded-lg text-xs cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={sending || (!composerText.trim() && attachments.length === 0)}
                      className="btn-primary inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
                    >
                      {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      <span>{sending ? 'Sending...' : 'Send Reply'}</span>
                    </button>
                  </div>
                </div>
              </form>
            </>
          )}
        </div>

        {/* RIGHT PANE: Context, AI Intelligence, Lead CRM, Brand Brain, Ownership Trail */}
        {showInspector && (
          <div className="lg:col-span-3 surface-card rounded-2xl p-4 space-y-4 overflow-y-auto max-h-[760px]">
            {!activeConv ? (
              <div className="text-xs text-[var(--text-muted)] py-8 text-center">
                Customer details, Lead CRM, Brand Brain facts, and ownership history appear here.
              </div>
            ) : (
              <>
                {/* Customer Summary & Permissions */}
                <div className="space-y-2 pb-3 border-b border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">Customer Context</span>
                    <span className="text-[11px] font-mono text-[var(--text-muted)]">
                      {activeChannel}
                    </span>
                  </div>
                  <div className="text-xs text-[var(--text-primary)] font-medium">{activeConv.participant_name}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Page: {activeConv.page_name} · Topic: {activeConv.topic_tag || 'General'}
                  </div>
                  {activeCaps && activeCaps.missingScopes.length > 0 && (
                    <div className="text-[11px] text-[var(--status-warning-text)]">
                      Missing Meta scopes: {activeCaps.missingScopes.join(', ')}
                    </div>
                  )}
                </div>

                {/* AI Summary & Intent */}
                <div className="space-y-2 pb-3 border-b border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">Thread Intelligence</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={aiBusyAction !== null}
                        onClick={() => void handleAIAssist('summarize')}
                        className="btn-secondary px-2 py-1 rounded text-[11px] cursor-pointer"
                      >
                        Summarize
                      </button>
                      <button
                        type="button"
                        disabled={aiBusyAction !== null}
                        onClick={() => void handleAIAssist('analyze')}
                        className="btn-secondary px-2 py-1 rounded text-[11px] cursor-pointer"
                      >
                        Analyze
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed">
                    {activeConv.last_ai_summary || activeConv.context_summary || 'Click Summarize to generate a brief thread recap.'}
                  </p>
                </div>

                {/* Lead CRM Quick Card */}
                <div className="space-y-2 pb-3 border-b border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">Lead CRM</span>
                    <button
                      type="button"
                      onClick={openLeadEditor}
                      className="btn-accent-subtle inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] cursor-pointer"
                    >
                      <UserPlus className="w-3 h-3" />
                      <span>{activeConv.lead ? 'Update Lead' : 'Convert to Lead'}</span>
                    </button>
                  </div>

                  {activeConv.lead && !leadFormOpen && (
                    <div className="surface-inset rounded-xl p-2.5 space-y-1 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">{activeConv.lead.lead_name}</span>
                        <span className="font-mono text-[var(--accent-cyan)] tabular-nums">
                          {activeConv.lead.lead_score ?? 50}/100
                        </span>
                      </div>
                      <div className="text-[var(--text-secondary)]">
                        {activeConv.lead.lead_category} · {activeConv.lead.status} · {activeConv.lead.priority}
                      </div>
                      {activeConv.lead.follow_up_notes && (
                        <div className="text-[var(--text-muted)]">{activeConv.lead.follow_up_notes}</div>
                      )}
                    </div>
                  )}

                  {leadFormOpen && (
                    <form onSubmit={handleSaveLead} className="surface-inset rounded-xl p-2.5 space-y-2 text-xs">
                      <input
                        required
                        value={leadForm.leadName}
                        onChange={(e) => setLeadForm({ ...leadForm, leadName: e.target.value })}
                        placeholder="Lead name"
                        className="app-input w-full px-2 py-1 rounded text-xs"
                      />
                      <input
                        value={leadForm.customerInterest}
                        onChange={(e) => setLeadForm({ ...leadForm, customerInterest: e.target.value })}
                        placeholder="Interest / inquiry"
                        className="app-input w-full px-2 py-1 rounded text-xs"
                      />
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={leadForm.leadCategory}
                          onChange={(e) => setLeadForm({ ...leadForm, leadCategory: e.target.value as LeadCategory })}
                          className="app-input px-2 py-1 rounded text-[11px]"
                        >
                          {LEAD_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                        <select
                          value={leadForm.priority}
                          onChange={(e) => setLeadForm({ ...leadForm, priority: e.target.value as LeadPriority })}
                          className="app-input px-2 py-1 rounded text-[11px]"
                        >
                          <option value="urgent">Urgent</option>
                          <option value="high">High</option>
                          <option value="medium">Medium</option>
                          <option value="low">Low</option>
                        </select>
                      </div>
                      <textarea
                        rows={2}
                        value={leadForm.followUpNotes}
                        onChange={(e) => setLeadForm({ ...leadForm, followUpNotes: e.target.value })}
                        placeholder="Follow-up notes..."
                        className="app-input w-full px-2 py-1 rounded text-xs"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setLeadFormOpen(false)}
                          className="btn-secondary px-2 py-1 rounded text-[11px] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={leadSaving}
                          className="btn-primary px-2.5 py-1 rounded text-[11px] cursor-pointer"
                        >
                          {leadSaving ? 'Saving...' : 'Save Lead'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Page Brand Brain Facts */}
                <div className="space-y-2 pb-3 border-b border-[var(--border-subtle)]">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">Verified Page Brand Brain</div>
                  {(activeConv.brandKnowledge ?? []).length === 0 ? (
                    <div className="text-[11px] text-[var(--text-muted)]">
                      No matching verified Page Knowledge entries found for this topic.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {(activeConv.brandKnowledge ?? []).map((kb: any) => (
                        <div key={kb.id} className="surface-inset rounded-lg p-2 text-[11px] space-y-0.5">
                          <div className="font-semibold text-[var(--accent-cyan)]">
                            {kb.category} · {kb.title}
                          </div>
                          <div className="text-[var(--text-secondary)]">{kb.content}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Ownership & Automation Audit Trail */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">Ownership &amp; Automation Log</div>
                  {(activeConv.ownershipEvents ?? []).length === 0 ? (
                    <div className="text-[11px] text-[var(--text-muted)]">No handoff events yet.</div>
                  ) : (
                    <div className="space-y-1.5">
                      {(activeConv.ownershipEvents ?? []).slice(0, 8).map((ev: any) => (
                        <div key={ev.id} className="text-[11px] text-[var(--text-secondary)] flex items-start gap-1.5">
                          <Clock className="w-3 h-3 text-[var(--text-muted)] mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <span className="font-mono text-[var(--text-primary)]">{ev.event_type}</span>
                            {ev.actor_name ? ` by ${ev.actor_name}` : ''}
                            {ev.reason ? ` — ${ev.reason}` : ''}
                            <div className="text-[10px] font-mono text-[var(--text-muted)]">
                              {formatRelTime(ev.created_at)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* In-App Confirmation Modal (no window.confirm) */}
      {confirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#071117]/70 backdrop-blur-xs"
        >
          <div className="surface-elevated rounded-2xl max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-semibold text-[var(--text-primary)]">{confirmModal.title}</h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{confirmModal.body}</p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={modalBusy}
                onClick={() => setConfirmModal(null)}
                className="btn-secondary px-3.5 py-1.5 rounded-lg text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={modalBusy}
                onClick={async () => {
                  setModalBusy(true);
                  try {
                    await confirmModal.onConfirm();
                    setConfirmModal(null);
                  } catch (err: any) {
                    setBanner({ tone: 'error', text: err.message || 'Action failed.' });
                    setConfirmModal(null);
                  } finally {
                    setModalBusy(false);
                  }
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  confirmModal.destructive
                    ? 'bg-[var(--status-error)] text-white hover:opacity-90'
                    : 'btn-primary'
                }`}
              >
                {modalBusy ? 'Working...' : confirmModal.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
