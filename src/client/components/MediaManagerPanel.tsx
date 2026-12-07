import React, { useRef, useState } from 'react';
import {
  Upload,
  Image as ImageIcon,
  Video,
  Trash2,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  AlertTriangle,
  Link2,
  Plus,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { resolveMediaUrl } from '../apiBase.ts';
import { META_MEDIA_LIMITS, MediaAttachmentDTO, MediaAttachmentType } from '../../shared/types.ts';

interface PendingUpload {
  localId: string;
  file: File;
  filename: string;
  progress: number;
  error?: string;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function validateCandidateFile(
  file: File,
  currentAttachments: MediaAttachmentDTO[],
  replaceIndex?: number
): { ok: true; mediaType: 'image' | 'video'; mimeType: string } | { ok: false; error: string } {
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  const isImage = (META_MEDIA_LIMITS.allowedImageMimes as readonly string[]).includes(mime);
  const isVideo = (META_MEDIA_LIMITS.allowedVideoMimes as readonly string[]).includes(mime);

  if (!isImage && !isVideo) {
    return {
      ok: false,
      error: `"${file.name}" has unsupported format (${mime || 'unknown'}). Allowed images: JPG, PNG, GIF, WEBP. Allowed videos: MP4, MOV, AVI, WEBM.`,
    };
  }

  const mediaType: 'image' | 'video' = isVideo ? 'video' : 'image';
  if (mediaType === 'image' && file.size > META_MEDIA_LIMITS.maxImageBytes) {
    return {
      ok: false,
      error: `"${file.name}" (${formatBytes(file.size)}) exceeds Meta's 10 MB image limit.`,
    };
  }
  if (mediaType === 'video' && file.size > META_MEDIA_LIMITS.maxVideoBytes) {
    return {
      ok: false,
      error: `"${file.name}" (${formatBytes(file.size)}) exceeds the 100 MB video upload limit.`,
    };
  }

  const remaining =
    replaceIndex !== undefined
      ? currentAttachments.filter((_, idx) => idx !== replaceIndex)
      : currentAttachments;

  if (mediaType === 'video') {
    if (remaining.some((a) => a.mediaType === 'image')) {
      return {
        ok: false,
        error: 'Cannot mix a video with images in the same Facebook post. Remove existing images first.',
      };
    }
    if (remaining.some((a) => a.mediaType === 'video')) {
      return {
        ok: false,
        error: 'Facebook Feed posts support one video attachment per post. Replace or remove the existing video.',
      };
    }
  } else {
    if (remaining.some((a) => a.mediaType === 'video')) {
      return {
        ok: false,
        error: 'Cannot add images while a video is attached. Remove the video first.',
      };
    }
    if (remaining.length >= META_MEDIA_LIMITS.maxMultiPhotoCount) {
      return {
        ok: false,
        error: `Multi-photo Facebook posts allow up to ${META_MEDIA_LIMITS.maxMultiPhotoCount} images.`,
      };
    }
  }

  return { ok: true, mediaType, mimeType: mime };
}

export const MediaManagerPanel: React.FC<{
  api: ApiClient;
  pageId?: string | null;
  attachments: MediaAttachmentDTO[];
  onChange: (next: MediaAttachmentDTO[]) => void;
  disabled?: boolean;
}> = ({ api, pageId, attachments, onChange, disabled = false }) => {
  const [uploads, setUploads] = useState<PendingUpload[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [externalUrl, setExternalUrl] = useState('');
  const [externalKind, setExternalKind] = useState<'image' | 'video'>('image');
  const [showUrlInput, setShowUrlInput] = useState(false);
  const replaceIdxRef = useRef<number | null>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const runUpload = async (file: File, replaceIndex?: number) => {
    const localId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setUploads((prev) => [...prev, { localId, file, filename: file.name, progress: 5 }]);

    try {
      const res = await api.uploadMediaFile(file, pageId, (pct) => {
        setUploads((prev) => prev.map((u) => (u.localId === localId ? { ...u, progress: pct } : u)));
      });
      setUploads((prev) => prev.filter((u) => u.localId !== localId));

      const nextAtt: MediaAttachmentDTO = {
        mediaType: res.mediaType as MediaAttachmentType,
        mediaUrl: res.fileUrl,
        mimeType: res.mimeType,
        fileSizeBytes: res.fileSizeBytes,
        sortOrder: replaceIndex !== undefined ? replaceIndex : attachments.length,
        originalFilename: res.originalFilename || file.name,
        provider: 'user_upload',
        isSelected: true,
      };

      if (replaceIndex !== undefined && replaceIndex >= 0 && replaceIndex < attachments.length) {
        const copy = attachments.map((a, idx) => (idx === replaceIndex ? nextAtt : a));
        onChange(copy.map((a, idx) => ({ ...a, sortOrder: idx })));
      } else {
        onChange([...attachments, nextAtt].map((a, idx) => ({ ...a, sortOrder: idx })));
      }
    } catch (err: any) {
      setUploads((prev) =>
        prev.map((u) =>
          u.localId === localId ? { ...u, error: err?.message || 'Upload failed' } : u
        )
      );
    }
  };

  const handleFilesSelected = async (fileList: FileList | null, replaceIndex?: number) => {
    if (!fileList || fileList.length === 0 || disabled) return;
    setValidationError(null);

    let simulatedAttachments = [...attachments];
    for (const file of Array.from(fileList)) {
      const check = validateCandidateFile(file, simulatedAttachments, replaceIndex);
      if (!check.ok) {
        setValidationError(check.error);
        continue;
      }
      // Track slot reservation for multi-file batch drops
      const placeholder: MediaAttachmentDTO = {
        mediaType: check.mediaType,
        mediaUrl: 'pending',
        mimeType: check.mimeType,
        fileSizeBytes: file.size,
        sortOrder: simulatedAttachments.length,
      };
      if (replaceIndex !== undefined) {
        simulatedAttachments = simulatedAttachments.map((a, idx) => (idx === replaceIndex ? placeholder : a));
      } else {
        simulatedAttachments = [...simulatedAttachments, placeholder];
      }
      void runUpload(file, replaceIndex);
      if (replaceIndex !== undefined) break;
    }
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= attachments.length || disabled) return;
    const copy = [...attachments];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    onChange(copy.map((a, idx) => ({ ...a, sortOrder: idx })));
  };

  const handleRemove = (index: number) => {
    if (disabled) return;
    const copy = attachments.filter((_, idx) => idx !== index);
    onChange(copy.map((a, idx) => ({ ...a, sortOrder: idx })));
  };

  const handleAddExternalUrl = () => {
    setValidationError(null);
    const trimmed = externalUrl.trim();
    if (!/^https:\/\//i.test(trimmed)) {
      setValidationError('External media URLs must start with https://');
      return;
    }
    if (externalKind === 'video' && attachments.length > 0) {
      setValidationError('Remove existing attachments before adding a video URL.');
      return;
    }
    if (externalKind === 'image' && attachments.some((a) => a.mediaType === 'video')) {
      setValidationError('Cannot add images while a video is attached.');
      return;
    }
    if (externalKind === 'image' && attachments.length >= META_MEDIA_LIMITS.maxMultiPhotoCount) {
      setValidationError(`Maximum ${META_MEDIA_LIMITS.maxMultiPhotoCount} images reached.`);
      return;
    }

    const next: MediaAttachmentDTO = {
      mediaType: externalKind,
      mediaUrl: trimmed,
      mimeType: externalKind === 'video' ? 'video/mp4' : 'image/jpeg',
      fileSizeBytes: 0,
      sortOrder: attachments.length,
      originalFilename: trimmed.split('/').pop() || 'external-media',
      provider: 'external_provider',
      isSelected: true,
    };
    onChange([...attachments, next].map((a, idx) => ({ ...a, sortOrder: idx })));
    setExternalUrl('');
    setShowUrlInput(false);
  };

  const hasVideo = attachments.some((a) => a.mediaType === 'video');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-[var(--text-primary)]">Media Attachments</div>
          <div className="text-[11px] text-[var(--text-muted)]">
            Up to {META_MEDIA_LIMITS.maxMultiPhotoCount} images (max 10 MB each) or 1 video (MP4/MOV/WEBM, max 100 MB).
          </div>
        </div>
        {!disabled && (
          <button
            type="button"
            onClick={() => setShowUrlInput((v) => !v)}
            className="btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] whitespace-nowrap cursor-pointer"
          >
            <Link2 className="w-3 h-3 text-[var(--accent-cyan)]" />
            <span>{showUrlInput ? 'Hide URL Input' : 'Attach HTTPS Media URL'}</span>
          </button>
        )}
      </div>

      {validationError && (
        <div className="px-3 py-2.5 rounded-xl banner-error text-xs flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{validationError}</span>
        </div>
      )}

      {showUrlInput && !disabled && (
        <div className="surface-inset rounded-xl p-3 flex flex-wrap items-center gap-2">
          <select
            aria-label="External media type"
            value={externalKind}
            onChange={(e) => setExternalKind(e.target.value as 'image' | 'video')}
            className="app-input px-2.5 py-1.5 rounded-lg text-xs"
          >
            <option value="image">Image URL</option>
            <option value="video">Video URL</option>
          </select>
          <input
            type="url"
            value={externalUrl}
            onChange={(e) => setExternalUrl(e.target.value)}
            placeholder="https://cdn.example.com/asset.jpg"
            className="app-input flex-1 min-w-[200px] px-3 py-1.5 rounded-lg text-xs"
          />
          <button
            type="button"
            onClick={handleAddExternalUrl}
            className="btn-accent-subtle inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Attach</span>
          </button>
        </div>
      )}

      {!disabled && (
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void handleFilesSelected(e.dataTransfer.files);
          }}
          className={`block rounded-xl border border-dashed p-4 text-center transition-colors cursor-pointer ${
            dragOver
              ? 'border-[var(--accent-cyan)] bg-[var(--bg-selected)]'
              : 'border-[var(--border-strong)] bg-[var(--bg-inset)] hover:border-[var(--accent-cyan)]/70'
          }`}
        >
          <div className="flex flex-col items-center justify-center gap-1.5 text-xs">
            <div className="flex items-center gap-2 text-[var(--accent-cyan)] font-medium">
              <Upload className="w-4 h-4" />
              <span>
                {hasVideo
                  ? 'Replace or remove video to change attachment'
                  : 'Drop images or a video here, or click to upload'}
              </span>
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">
              JPG, PNG, GIF, WEBP (up to 10 MB) · MP4, MOV, AVI, WEBM (up to 100 MB)
            </span>
          </div>
          <input
            type="file"
            multiple={!hasVideo}
            accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/x-msvideo,video/webm"
            onChange={(e) => {
              void handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
        </label>
      )}

      <input
        ref={replaceInputRef}
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/x-msvideo,video/webm"
        onChange={(e) => {
          const idx = replaceIdxRef.current;
          replaceIdxRef.current = null;
          if (idx !== null) {
            void handleFilesSelected(e.target.files, idx);
          }
          e.target.value = '';
        }}
        className="hidden"
      />

      {uploads.length > 0 && (
        <div className="space-y-2">
          {uploads.map((u) => (
            <div key={u.localId} className="surface-inset rounded-xl p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--text-primary)] truncate">{u.filename}</span>
                {u.error ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setUploads((prev) => prev.filter((item) => item.localId !== u.localId));
                        void runUpload(u.file);
                      }}
                      className="btn-accent-subtle inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Retry</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setUploads((prev) => prev.filter((item) => item.localId !== u.localId))}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)] text-[11px] cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                ) : (
                  <span className="font-mono tabular-nums text-[var(--accent-cyan)]">{u.progress}%</span>
                )}
              </div>
              {u.error ? (
                <div className="text-[11px] text-[var(--status-error-text)]">{u.error}</div>
              ) : (
                <div className="h-1.5 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                  <div
                    className="h-full rounded-sm bg-[var(--accent-cyan)] transition-all duration-150"
                    style={{ width: `${Math.max(5, u.progress)}%` }}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {attachments.length > 0 && (
        <div className={hasVideo ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 sm:grid-cols-2 gap-3'}>
          {attachments.map((att, idx) => (
            <div
              key={`${att.mediaUrl}-${idx}`}
              className="surface-inset rounded-xl overflow-hidden border border-[var(--border-default)] flex flex-col"
            >
              <div className="relative bg-[var(--bg-app)]">
                {att.mediaType === 'video' ? (
                  <video
                    controls
                    src={resolveMediaUrl(att.mediaUrl)}
                    className="w-full max-h-60 bg-black"
                  />
                ) : (
                  <img
                    src={resolveMediaUrl(att.mediaUrl)}
                    alt={att.originalFilename || `Attachment ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-36 object-cover"
                  />
                )}
                <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-app)]/85 border border-[var(--border-default)] text-[10px] font-mono text-[var(--text-primary)]">
                  {att.mediaType === 'video' ? (
                    <Video className="w-3 h-3 text-[var(--accent-cyan)]" />
                  ) : (
                    <ImageIcon className="w-3 h-3 text-[var(--accent-teal)]" />
                  )}
                  <span>#{idx + 1}</span>
                </span>
              </div>

              <div className="p-2.5 flex items-center justify-between gap-2 text-[11px]">
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)] truncate">
                    {att.originalFilename || (att.mediaType === 'video' ? 'Uploaded video' : `Image ${idx + 1}`)}
                  </div>
                  <div className="text-[var(--text-muted)] font-mono tabular-nums">
                    {att.mimeType}
                    {att.fileSizeBytes > 0 ? ` · ${formatBytes(att.fileSizeBytes)}` : ''}
                  </div>
                </div>

                {!disabled && (
                  <div className="flex items-center gap-1 shrink-0">
                    {attachments.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleMove(idx, -1)}
                          disabled={idx === 0}
                          aria-label="Move media earlier"
                          title="Move left"
                          className="p-1.5 rounded-md border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                        >
                          <ArrowLeft className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMove(idx, 1)}
                          disabled={idx === attachments.length - 1}
                          aria-label="Move media later"
                          title="Move right"
                          className="p-1.5 rounded-md border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                        >
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        replaceIdxRef.current = idx;
                        replaceInputRef.current?.click();
                      }}
                      title="Replace media"
                      className="px-2 py-1 rounded-md border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(idx)}
                      aria-label="Remove attachment"
                      title="Remove"
                      className="p-1.5 rounded-md border border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--status-error-text)] hover:border-[var(--status-error-border)] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
