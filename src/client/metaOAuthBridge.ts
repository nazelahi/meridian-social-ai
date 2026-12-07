/**
 * Bridge for Meta OAuth results delivered via meridian:// deep links.
 *
 * The Tauri shell re-injects deep links as `meridian:deep-link` DOM events, but
 * the Integrations panel (the only consumer) is only mounted on one nav view.
 * This module buffers the latest result so it survives navigation, and emits a
 * normalized `meridian:meta-oauth-payload` event for live listeners.
 */

export const META_OAUTH_PAYLOAD_EVENT = 'meridian:meta-oauth-payload';

let pendingPayload: Record<string, any> | null = null;

export function publishMetaOAuthResult(payload: Record<string, any>): void {
  pendingPayload = payload;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(META_OAUTH_PAYLOAD_EVENT, { detail: payload }));
  }
}

export function consumePendingMetaOAuthResult(): Record<string, any> | null {
  const p = pendingPayload;
  pendingPayload = null;
  return p;
}

/** Decode a meridian://meta-oauth?d=<base64url JSON> URL into its payload. */
export function decodeMetaOAuthDeepLink(url: string): Record<string, any> | null {
  try {
    if (!url.startsWith('meridian://meta-oauth')) return null;
    const d = new URL(url).searchParams.get('d');
    if (!d) return null;
    const b64 = d.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}
