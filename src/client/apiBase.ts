import { isTauri } from './adapters/platformAdapter.ts';

const STORAGE_KEY = 'meridian.apiBaseUrl';

/**
 * Resolves the absolute base URL for backend API calls.
 *
 * Priority:
 *  1. Runtime override in localStorage (`meridian.apiBaseUrl`) — lets a desktop
 *     build be pointed at a hosted backend without rebuilding.
 *  2. Build-time `VITE_API_BASE_URL` env var baked in by Vite.
 *  3. '' — same-origin relative paths (web dev server & `vite dev`, and the
 *     Tauri dev build which loads http://localhost:3000).
 *
 * In a packaged Tauri build the webview runs on the `tauri://`/`tauri.localhost`
 * origin, so relative `/api/...` calls cannot reach the backend — a base URL
 * (e.g. https://api.example.com) is required via 1 or 2.
 */
export function getApiBaseUrl(): string {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored && stored.trim()) return stored.trim().replace(/\/+$/, '');
  } catch {
    // storage unavailable (private mode etc.) — fall through
  }

  const fromEnv = (import.meta as any).env?.VITE_API_BASE_URL;
  if (fromEnv && String(fromEnv).trim()) return String(fromEnv).trim().replace(/\/+$/, '');

  return '';
}

export function setApiBaseUrl(url: string | null): void {
  try {
    if (url && url.trim()) {
      window.localStorage.setItem(STORAGE_KEY, url.trim().replace(/\/+$/, ''));
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

/** Prefix a root-relative `/api/...` path (or any path) with the configured base URL. */
export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBaseUrl();
  if (!base || !path.startsWith('/')) return path;
  return `${base}${path}`;
}

/** Resolve URLs that may be server-relative media paths (`/api/media/...`) for <img>/<a> use. */
export function resolveMediaUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('/api/')) return resolveApiUrl(url);
  return url;
}

/** True when running inside the packaged Tauri shell (not a plain browser). */
export function isDesktopShell(): boolean {
  return isTauri();
}
