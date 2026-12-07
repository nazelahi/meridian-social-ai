import fs from 'node:fs';
import path from 'node:path';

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
