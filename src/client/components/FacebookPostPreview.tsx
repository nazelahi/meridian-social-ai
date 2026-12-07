import React, { useEffect, useState } from 'react';
import { Globe, ThumbsUp, MessageSquare, Share2, ExternalLink, Image as ImageIcon, Info } from 'lucide-react';
import { PageSummary } from '../views/DashboardAndPages.tsx';
import { ContentPageOverrideDTO, MediaAttachmentDTO, PostFormat } from '../../shared/types.ts';
import { resolveMediaUrl } from '../apiBase.ts';

const FACEBOOK_SEE_MORE_FOLD = 477;

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

export const FacebookPostPreview: React.FC<{
  selectedPages: PageSummary[];
  headline: string;
  bodyText: string;
  hashtags: string[];
  callToAction: string;
  linkUrl: string;
  attachments: MediaAttachmentDTO[];
  pageOverrides: Record<string, ContentPageOverrideDTO>;
  postFormat: PostFormat;
  scheduledLabel?: string | null;
}> = ({
  selectedPages,
  headline,
  bodyText,
  hashtags,
  callToAction,
  linkUrl,
  attachments,
  pageOverrides,
  postFormat,
  scheduledLabel,
}) => {
  const [previewPageId, setPreviewPageId] = useState<string>(selectedPages[0]?.id || '');
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!selectedPages.some((p) => p.id === previewPageId)) {
      setPreviewPageId(selectedPages[0]?.id || '');
    }
  }, [selectedPages, previewPageId]);

  const activePage = selectedPages.find((p) => p.id === previewPageId) || selectedPages[0] || null;
  const ov = activePage ? pageOverrides[activePage.id] : undefined;

  const effectiveHeadline = ov?.headline !== undefined && ov.headline.trim() ? ov.headline.trim() : headline.trim();
  const effectiveBody = ov?.bodyText !== undefined && ov.bodyText.trim() ? ov.bodyText.trim() : bodyText.trim();
  const effectiveCta =
    ov?.callToAction !== undefined && ov.callToAction.trim() ? ov.callToAction.trim() : callToAction.trim();
  const effectiveLink = ov?.linkUrl !== undefined && ov.linkUrl.trim() ? ov.linkUrl.trim() : linkUrl.trim();
  const effectiveTags =
    ov?.hashtags && ov.hashtags.length > 0 ? ov.hashtags : hashtags;

  const fullCaptionParts = [
    effectiveHeadline || null,
    effectiveBody || null,
    effectiveCta || null,
    effectiveTags.length > 0
      ? effectiveTags.map((t) => (t.startsWith('#') ? t : `#${t}`)).join(' ')
      : null,
  ].filter(Boolean) as string[];

  const fullCaption = fullCaptionParts.join('\n\n');
  const needsFold = fullCaption.length > FACEBOOK_SEE_MORE_FOLD;
  const shownCaption =
    !needsFold || expanded ? fullCaption : `${fullCaption.slice(0, FACEBOOK_SEE_MORE_FOLD).trimEnd()}...`;

  const videoAtt = attachments.find((a) => a.mediaType === 'video');
  const imageAtts = attachments.filter((a) => a.mediaType !== 'video');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Facebook Feed Preview</h2>
          <p className="text-[11px] text-[var(--text-muted)]">
            Format: <span className="font-mono text-[var(--accent-cyan)]">{postFormat.replace(/_/g, ' ')}</span>
          </p>
        </div>

        {selectedPages.length > 1 && (
          <div className="flex flex-wrap gap-1">
            {selectedPages.map((pg) => (
              <button
                key={pg.id}
                type="button"
                onClick={() => setPreviewPageId(pg.id)}
                className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer border transition-colors ${
                  pg.id === activePage?.id
                    ? 'bg-[var(--bg-selected)] border-[var(--border-selected)] text-[var(--text-primary)]'
                    : 'bg-[var(--bg-inset)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {pg.page_name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Facebook Card Frame */}
      <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] overflow-hidden shadow-[var(--shadow-card)]">
        {/* Post Header */}
        <div className="p-3.5 flex items-center gap-3">
          {activePage?.picture_url ? (
            <img
              src={activePage.picture_url}
              alt={activePage.page_name}
              className="w-10 h-10 rounded-full object-cover border border-[var(--border-default)] shrink-0"
            />
          ) : (
            <div className="w-10 h-10 rounded-full bg-[var(--bg-selected)] border border-[var(--border-selected)] flex items-center justify-center text-xs font-semibold text-[var(--accent-cyan)] shrink-0">
              {(activePage?.page_name || 'FB').slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
              {activePage?.page_name || 'Select a Facebook Page'}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <span className="tabular-nums">{scheduledLabel ? `Scheduled · ${scheduledLabel}` : 'Just now'}</span>
              <span aria-hidden="true">·</span>
              <Globe className="w-3 h-3" />
            </div>
          </div>
        </div>

        {/* Caption */}
        <div className="px-3.5 pb-3 text-xs sm:text-[13px] text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap break-words">
          {fullCaption ? (
            <>
              {shownCaption}
              {needsFold && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="ml-1.5 font-semibold text-[var(--accent-cyan)] hover:underline cursor-pointer"
                >
                  {expanded ? 'See less' : 'See more'}
                </button>
              )}
            </>
          ) : (
            <span className="text-[var(--text-muted)] italic">
              Write your caption or generate a draft to preview it here.
            </span>
          )}
        </div>

        {/* Media Rendering */}
        {videoAtt && (
          <div className="border-y border-[var(--border-subtle)] bg-black">
            <video controls src={resolveMediaUrl(videoAtt.mediaUrl)} className="w-full max-h-80 mx-auto" />
          </div>
        )}

        {!videoAtt && imageAtts.length === 1 && (
          <div className="border-y border-[var(--border-subtle)] bg-[var(--bg-inset)]">
            <img
              src={resolveMediaUrl(imageAtts[0].mediaUrl)}
              alt={effectiveHeadline || 'Post image preview'}
              referrerPolicy="no-referrer"
              className="w-full max-h-80 object-cover"
            />
          </div>
        )}

        {!videoAtt && imageAtts.length > 1 && (
          <div
            className={`border-y border-[var(--border-subtle)] bg-[var(--bg-inset)] grid gap-0.5 ${
              imageAtts.length === 2 ? 'grid-cols-2' : 'grid-cols-2'
            }`}
          >
            {imageAtts.slice(0, 4).map((img, idx) => {
              const spanThree = imageAtts.length === 3 && idx === 0;
              const extraCount = imageAtts.length - 4;
              return (
                <div
                  key={`${img.mediaUrl}-${idx}`}
                  className={`relative overflow-hidden bg-[var(--bg-app)] ${spanThree ? 'col-span-2 h-48' : 'h-36'}`}
                >
                  <img
                    src={resolveMediaUrl(img.mediaUrl)}
                    alt={`Attachment ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  {idx === 3 && extraCount > 0 && (
                    <div className="absolute inset-0 bg-black/55 flex items-center justify-center text-white font-semibold text-lg font-mono tabular-nums">
                      +{extraCount}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {!videoAtt && imageAtts.length === 0 && effectiveLink && (
          <div className="border-y border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider font-mono text-[var(--text-muted)]">
                {safeHostname(effectiveLink)}
              </div>
              <div className="text-xs font-semibold text-[var(--text-primary)] truncate mt-0.5">
                {effectiveHeadline || effectiveLink}
              </div>
              <div className="text-[11px] text-[var(--accent-cyan)] truncate">{effectiveLink}</div>
            </div>
            <ExternalLink className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          </div>
        )}

        {!videoAtt && imageAtts.length === 0 && !effectiveLink && postFormat === 'text' && (
          <div className="px-3.5 pb-2 text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 opacity-70" />
            <span>Text-only post</span>
          </div>
        )}

        {effectiveLink && (videoAtt || imageAtts.length > 0) && (
          <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)]/60 flex items-center justify-between text-[11px]">
            <span className="text-[var(--text-muted)] truncate">Attached link: {effectiveLink}</span>
            <ExternalLink className="w-3 h-3 text-[var(--accent-cyan)] shrink-0 ml-2" />
          </div>
        )}

        {/* Mock Action Footer */}
        <div className="grid grid-cols-3 divide-x divide-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
          <div className="py-2 flex items-center justify-center gap-1.5">
            <ThumbsUp className="w-3.5 h-3.5" />
            <span>Like</span>
          </div>
          <div className="py-2 flex items-center justify-center gap-1.5">
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Comment</span>
          </div>
          <div className="py-2 flex items-center justify-center gap-1.5">
            <Share2 className="w-3.5 h-3.5" />
            <span>Share</span>
          </div>
        </div>
      </div>

      <div className="flex items-start gap-2 text-[11px] text-[var(--text-muted)] px-1">
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--accent-cyan)]" />
        <span>
          Local preview — final Facebook feed rendering, link OpenGraph cards, and video transcoding may vary slightly once published.
        </span>
      </div>
    </div>
  );
};
