import fs from 'node:fs';
import path from 'node:path';
import { generateId } from './security/crypto.ts';
import { META_MEDIA_LIMITS, META_MESSENGER_LIMITS, MediaAttachmentType } from '../shared/types.ts';

/**
 * Shared location for generated thumbnails and uploaded brand assets.
 * All reads/writes of media files must go through resolveMediaPath so the
 * directory confinement check stays in one place.
 */
export const MEDIA_DIR = path.resolve(process.cwd(), 'data', 'media');

export function ensureMediaDir(): void {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
}

/**
 * Resolve a stored media reference ('/api/media/<file>' or bare filename)
 * to an absolute path inside MEDIA_DIR. Returns null if the reference is
 * missing, contains path traversal, or escapes the media directory.
 */
export function resolveMediaPath(mediaRef: string): string | null {
  const raw = mediaRef.startsWith('/api/media/')
    ? mediaRef.slice('/api/media/'.length)
    : mediaRef;
  const filename = path.basename(raw);
  if (!filename || filename !== raw) return null;
  const resolved = path.resolve(MEDIA_DIR, filename);
  if (!resolved.startsWith(MEDIA_DIR + path.sep)) return null;
  return resolved;
}

const MIME_TO_EXT: Record<string, { ext: string; mediaType: MediaAttachmentType }> = {
  'image/jpeg': { ext: 'jpg', mediaType: 'image' },
  'image/jpg': { ext: 'jpg', mediaType: 'image' },
  'image/png': { ext: 'png', mediaType: 'image' },
  'image/gif': { ext: 'gif', mediaType: 'image' },
  'image/webp': { ext: 'webp', mediaType: 'image' },
  'image/svg+xml': { ext: 'svg', mediaType: 'image' },
  'video/mp4': { ext: 'mp4', mediaType: 'video' },
  'video/quicktime': { ext: 'mov', mediaType: 'video' },
  'video/x-msvideo': { ext: 'avi', mediaType: 'video' },
  'video/webm': { ext: 'webm', mediaType: 'video' },
};

const MESSENGER_MIME_TO_SPEC: Record<string, { ext: string; attachmentType: 'image' | 'video' | 'audio' | 'file' }> = {
  'image/jpeg': { ext: 'jpg', attachmentType: 'image' },
  'image/jpg': { ext: 'jpg', attachmentType: 'image' },
  'image/png': { ext: 'png', attachmentType: 'image' },
  'image/gif': { ext: 'gif', attachmentType: 'image' },
  'image/webp': { ext: 'webp', attachmentType: 'image' },
  'video/mp4': { ext: 'mp4', attachmentType: 'video' },
  'video/quicktime': { ext: 'mov', attachmentType: 'video' },
  'video/webm': { ext: 'webm', attachmentType: 'video' },
  'audio/mpeg': { ext: 'mp3', attachmentType: 'audio' },
  'audio/mp3': { ext: 'mp3', attachmentType: 'audio' },
  'audio/ogg': { ext: 'ogg', attachmentType: 'audio' },
  'audio/wav': { ext: 'wav', attachmentType: 'audio' },
  'audio/mp4': { ext: 'm4a', attachmentType: 'audio' },
  'application/pdf': { ext: 'pdf', attachmentType: 'file' },
  'text/plain': { ext: 'txt', attachmentType: 'file' },
  'text/csv': { ext: 'csv', attachmentType: 'file' },
  'application/zip': { ext: 'zip', attachmentType: 'file' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { ext: 'docx', attachmentType: 'file' },
};

export function validateAndSaveUploadedMedia(params: {
  buffer: Buffer;
  mimeType: string;
  originalFilename?: string;
}): {
  filename: string;
  fileUrl: string;
  filePath: string;
  mimeType: string;
  mediaType: MediaAttachmentType;
  fileSizeBytes: number;
} {
  const normalizedMime = String(params.mimeType || '').toLowerCase().split(';')[0].trim();
  const spec = MIME_TO_EXT[normalizedMime];
  if (!spec) {
    throw new Error(
      'Unsupported media format. Allowed images: JPEG, PNG, GIF, WEBP, SVG. Allowed videos: MP4, MOV, AVI, WEBM.'
    );
  }

  if (!Buffer.isBuffer(params.buffer) || params.buffer.length === 0) {
    throw new Error('Uploaded file cannot be empty.');
  }

  const maxBytes =
    spec.mediaType === 'video' ? META_MEDIA_LIMITS.maxVideoBytes : META_MEDIA_LIMITS.maxImageBytes;

  if (params.buffer.length > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(
      `${spec.mediaType === 'video' ? 'Video' : 'Image'} exceeds the ${limitMb} MB upload limit.`
    );
  }

  // Basic SVG sanitization against embedded scripts/event handlers
  if (normalizedMime === 'image/svg+xml') {
    const svgText = params.buffer.toString('utf8');
    if (/<script[\s>]|on\w+\s*=|javascript:/i.test(svgText)) {
      throw new Error('SVG upload rejected: active script content is not allowed.');
    }
  }

  ensureMediaDir();
  const filename = `upload_${generateId()}.${spec.ext}`;
  const filePath = path.join(MEDIA_DIR, filename);
  fs.writeFileSync(filePath, params.buffer);

  return {
    filename,
    fileUrl: `/api/media/${filename}`,
    filePath,
    mimeType: normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime,
    mediaType: spec.mediaType,
    fileSizeBytes: params.buffer.length,
  };
}

export function validateAndSaveMessengerAttachment(params: {
  buffer: Buffer;
  mimeType: string;
  originalFilename?: string;
}): {
  filename: string;
  fileUrl: string;
  filePath: string;
  mimeType: string;
  attachmentType: 'image' | 'video' | 'audio' | 'file';
  fileSizeBytes: number;
} {
  const normalizedMime = String(params.mimeType || '').toLowerCase().split(';')[0].trim();
  const spec = MESSENGER_MIME_TO_SPEC[normalizedMime];
  if (!spec) {
    throw new Error(
      'Unsupported Messenger attachment type. Meta Messenger Send API supports JPEG/PNG/GIF/WEBP images, MP4/MOV/WEBM videos, MP3/OGG/WAV/M4A audio, and PDF/TXT/CSV/DOCX/ZIP files up to 25 MB.'
    );
  }

  if (!Buffer.isBuffer(params.buffer) || params.buffer.length === 0) {
    throw new Error('Uploaded Messenger attachment cannot be empty.');
  }

  if (params.buffer.length > META_MESSENGER_LIMITS.maxAttachmentBytes) {
    throw new Error('Attachment exceeds Meta Messenger 25 MB file size limit.');
  }

  ensureMediaDir();
  const filename = `msgatt_${generateId()}.${spec.ext}`;
  const filePath = path.join(MEDIA_DIR, filename);
  fs.writeFileSync(filePath, params.buffer);

  return {
    filename,
    fileUrl: `/api/media/${filename}`,
    filePath,
    mimeType: normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime,
    attachmentType: spec.attachmentType,
    fileSizeBytes: params.buffer.length,
  };
}

export function deleteStoredMediaIfUnreferenced(
  fileUrl: string,
  isReferencedElsewhere: (url: string) => boolean
): boolean {
  if (!fileUrl.startsWith('/api/media/')) return false;
  if (isReferencedElsewhere(fileUrl)) return false;
  const resolved = resolveMediaPath(fileUrl);
  if (!resolved || !fs.existsSync(resolved)) return false;
  try {
    fs.rmSync(resolved, { force: true });
    return true;
  } catch {
    return false;
  }
}
