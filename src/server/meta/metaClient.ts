import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/database.ts';
import { MEDIA_DIR, resolveMediaPath } from '../mediaStore.ts';
import { decryptSecret, encryptSecret, generateId, validateExternalUrl } from '../security/crypto.ts';
import {
  DiscoveredMetaPageDTO,
  META_FEATURE_MATRIX,
  META_PERMISSION_SPECS,
  MetaConnectionDTO,
  MetaFeatureAvailability,
  MetaOAuthErrorCode,
  WorkspaceRole,
} from '../../shared/types.ts';
import { logAuditEvent, parseJsonSafe } from '../middleware/security.ts';
import { recordActivity } from '../services/activityService.ts';
import { checkDuplicateContent, recordPublishingIdempotency } from '../services/duplicateDetection.ts';

const OAUTH_STATE_TTL_SEC = 600;
const EPHEMERAL_STATE_FALLBACK = crypto.randomBytes(32).toString('hex');

export function getGraphApiVersion(): string {
  const raw = process.env.META_GRAPH_API_VERSION?.trim();
  return raw && /^v\d+\.\d+$/.test(raw) ? raw : 'v21.0';
}

function getStateSigningKey(): string {
  return (
    process.env.META_APP_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    EPHEMERAL_STATE_FALLBACK
  );
}

export class MetaOAuthError extends Error {
  code: MetaOAuthErrorCode;
  httpStatus: number;
  recoverableAction?: 'reconnect' | 'reauthorize' | 'configure' | 'retry';
  details?: Record<string, unknown>;

  constructor(
    code: MetaOAuthErrorCode,
    message: string,
    options?: {
      httpStatus?: number;
      recoverableAction?: 'reconnect' | 'reauthorize' | 'configure' | 'retry';
      details?: Record<string, unknown>;
    }
  ) {
    super(message);
    this.name = 'MetaOAuthError';
    this.code = code;
    this.httpStatus = options?.httpStatus ?? 400;
    this.recoverableAction = options?.recoverableAction;
    this.details = options?.details;
  }
}

export function getMetaConfigStatus(requestOrigin?: string) {
  const envAppUrl = process.env.APP_URL?.trim();
  const baseOrigin = (
    envAppUrl && envAppUrl !== 'MY_APP_URL'
      ? envAppUrl
      : requestOrigin || 'http://localhost:3000'
  ).replace(/\/$/, '');

  const explicitRedirectUri = process.env.META_REDIRECT_URI?.trim() || '';
  let redirectUriValid = false;
  if (explicitRedirectUri) {
    try {
      const parsed = new URL(explicitRedirectUri);
      redirectUriValid = parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      redirectUriValid = false;
    }
  }

  const oauthCallbackUrl =
    explicitRedirectUri && redirectUriValid
      ? explicitRedirectUri.replace(/\/$/, '')
      : `${baseOrigin}/auth/meta/callback`;

  const appId = process.env.META_APP_ID?.trim() || '';
  const appSecret = process.env.META_APP_SECRET?.trim() || '';
  const verifyToken = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() || '';
  const loginConfigId = process.env.META_LOGIN_CONFIG_ID?.trim() || '';

  const missingVars: string[] = [];
  if (!appId) missingVars.push('META_APP_ID');
  if (!appSecret) missingVars.push('META_APP_SECRET');

  return {
    configured: Boolean(appId && appSecret),
    missingVars,
    appIdConfigured: Boolean(appId),
    appSecretConfigured: Boolean(appSecret),
    redirectUriConfigured: Boolean(explicitRedirectUri && redirectUriValid),
    redirectUriInvalid: Boolean(explicitRedirectUri && !redirectUriValid),
    webhookVerifyTokenConfigured: Boolean(verifyToken),
    loginForBusinessEnabled: Boolean(loginConfigId),
    graphApiVersion: getGraphApiVersion(),
    oauthCallbackUrl,
    alternateCallbackUrl: `${baseOrigin}/api/integrations/meta/callback`,
    webhookCallbackUrl: `${baseOrigin}/api/webhooks/meta`,
    permissionSpecs: META_PERMISSION_SPECS,
    featureMatrix: META_FEATURE_MATRIX,
  };
}

export function validateMetaStartupConfig(): { configured: boolean; missingVars: string[] } {
  const cfg = getMetaConfigStatus();
  if (!cfg.configured) {
    console.warn(
      `[Meta OAuth] Platform credentials not configured (${cfg.missingVars.join(', ')}). Live "Continue with Facebook" will stay disabled until configured in server Secrets.`
    );
  } else if (cfg.redirectUriInvalid) {
    console.warn('[Meta OAuth] META_REDIRECT_URI is malformed; falling back to APP_URL callback.');
  }
  return { configured: cfg.configured, missingVars: cfg.missingVars };
}

export function signOAuthState(payload: { workspaceId: string; userId: string }): string {
  const full = {
    ...payload,
    nonce: crypto.randomBytes(16).toString('hex'),
    exp: Math.floor(Date.now() / 1000) + OAUTH_STATE_TTL_SEC,
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getStateSigningKey()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyOAuthState(state: string): { workspaceId: string; userId: string } | null {
  const parts = state.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', getStateSigningKey()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      workspaceId: string;
      userId: string;
      exp: number;
    };
    if (!parsed.workspaceId || !parsed.userId || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return { workspaceId: parsed.workspaceId, userId: parsed.userId };
  } catch {
    return null;
  }
}

/**
 * Aggregate permission coverage across a workspace's live Meta connections.
 * A feature counts as available when every required scope appears in the union
 * of scopes granted by at least one ACTIVE connection.
 */
export function summarizeScopeCoverage(
  connections: Array<{ status: string; grantedScopes: string[] }>
): {
  activeConnections: number;
  grantedScopes: string[];
  missingDefaultScopes: string[];
  unavailableFeatures: Array<{ featureId: string; label: string; missingScopes: string[] }>;
} {
  const active = connections.filter((c) => c.status !== 'DISCONNECTED');
  const grantedSet = new Set(active.flatMap((c) => c.grantedScopes || []));
  const grantedScopes = Array.from(grantedSet);

  const missingDefaultScopes = META_PERMISSION_SPECS.filter(
    (s) => s.defaultRequested && !grantedSet.has(s.scope)
  ).map((s) => s.scope);

  const unavailableFeatures = META_FEATURE_MATRIX.filter(
    (feat) => !feat.requiredScopes.every((s) => grantedSet.has(s))
  ).map((feat) => ({
    featureId: feat.id,
    label: feat.label,
    missingScopes: feat.requiredScopes.filter((s) => !grantedSet.has(s)),
  }));

  return {
    activeConnections: active.length,
    grantedScopes,
    missingDefaultScopes,
    unavailableFeatures,
  };
}

export function computeFeatureAvailability(grantedScopes: string[]): MetaFeatureAvailability[] {
  const granted = new Set(grantedScopes);
  return META_FEATURE_MATRIX.map((feat) => {
    const missingScopes = feat.requiredScopes.filter((s) => !granted.has(s));
    return {
      featureId: feat.id,
      label: feat.label,
      available: missingScopes.length === 0,
      missingScopes,
      requiresAppReview: feat.requiresAppReview,
      requiresBusinessVerification: feat.requiresBusinessVerification,
    };
  });
}

export function classifyMetaGraphError(
  httpStatus: number,
  errorObj?: { message?: string; code?: number; error_subcode?: number; type?: string }
): MetaOAuthError {
  const message = errorObj?.message || `Meta Graph API returned HTTP ${httpStatus}`;
  const lower = message.toLowerCase();
  const code = errorObj?.code;
  const subcode = errorObj?.error_subcode;

  if (code === 190) {
    if (subcode === 458 || subcode === 459 || subcode === 460 || lower.includes('revoked') || lower.includes('not authorized')) {
      return new MetaOAuthError(
        'PAGE_ACCESS_REVOKED',
        'Facebook Page authorization was revoked or password changed. Reconnect your Facebook account to restore access.',
        { httpStatus: 401, recoverableAction: 'reconnect', details: { metaCode: code, metaSubcode: subcode } }
      );
    }
    return new MetaOAuthError(
      'TOKEN_EXPIRED',
      'Facebook access token has expired or is no longer valid. Please click Reconnect with Facebook.',
      { httpStatus: 401, recoverableAction: 'reconnect', details: { metaCode: code, metaSubcode: subcode } }
    );
  }

  if (code === 4 || code === 17 || code === 32 || code === 613 || httpStatus === 429 || lower.includes('rate limit')) {
    return new MetaOAuthError(
      'RATE_LIMITED',
      'Meta Graph API rate limit reached. Please wait a few minutes before retrying.',
      { httpStatus: 429, recoverableAction: 'retry', details: { metaCode: code } }
    );
  }

  if (lower.includes('business verification') || lower.includes('verified business')) {
    return new MetaOAuthError(
      'BUSINESS_VERIFICATION_REQUIRED',
      `Meta Business Verification is required for this workflow: ${message}`,
      { httpStatus: 403, recoverableAction: 'configure', details: { metaCode: code } }
    );
  }

  if (lower.includes('app review') || lower.includes('not available to this app') || code === 10) {
    return new MetaOAuthError(
      'APP_REVIEW_REQUIRED',
      `This Meta feature requires App Review approval (or a Meta Test User / App Role while in Development mode): ${message}`,
      { httpStatus: 403, recoverableAction: 'configure', details: { metaCode: code } }
    );
  }

  if (code === 200 || code === 283 || httpStatus === 403 || lower.includes('permission')) {
    return new MetaOAuthError(
      'MISSING_PERMISSIONS',
      `Required Facebook permission was not granted: ${message}`,
      { httpStatus: 403, recoverableAction: 'reauthorize', details: { metaCode: code } }
    );
  }

  if (
    code === 100 &&
    (lower.includes('verification code') ||
      lower.includes('code has expired') ||
      lower.includes('redirect_uri') ||
      lower.includes('authorization code'))
  ) {
    return new MetaOAuthError(
      'INVALID_CODE',
      `Meta rejected the authorization code or redirect URI: ${message}`,
      { httpStatus: 400, recoverableAction: 'reconnect', details: { metaCode: code } }
    );
  }

  if (httpStatus >= 500) {
    return new MetaOAuthError(
      'META_API_UNAVAILABLE',
      'Meta Graph API is temporarily unavailable. Please try again shortly.',
      { httpStatus: 503, recoverableAction: 'retry', details: { metaCode: code } }
    );
  }

  return new MetaOAuthError('OAUTH_ERROR', message, {
    httpStatus: httpStatus >= 400 ? httpStatus : 400,
    recoverableAction: 'retry',
    details: { metaCode: code },
  });
}

export function buildMetaOAuthUrl(params: {
  workspaceId: string;
  userId: string;
  scopes?: string[];
  authType?: 'standard' | 'rerequest';
  reconnectConnectionId?: string;
  includeBusinessManagement?: boolean;
  origin?: string;
  /** Bypass META_LOGIN_CONFIG_ID and use the classic scope-based OAuth dialog. */
  preferClassicAuth?: boolean;
}) {
  const cfg = getMetaConfigStatus(params.origin);
  if (!cfg.configured) {
    throw new MetaOAuthError(
      'APP_NOT_CONFIGURED',
      'Facebook Login is not configured by the platform administrator (missing META_APP_ID or META_APP_SECRET).',
      { httpStatus: 503, recoverableAction: 'configure', details: { missingVars: cfg.missingVars } }
    );
  }

  const defaultScopes = META_PERMISSION_SPECS.filter((s) => s.defaultRequested).map((s) => s.scope);
  const requestedSet = new Set(params.scopes?.length ? params.scopes : defaultScopes);
  if (params.includeBusinessManagement) {
    requestedSet.add('business_management');
    requestedSet.add('pages_show_list');
  }
  const scopes = Array.from(requestedSet);

  const state = signOAuthState({ workspaceId: params.workspaceId, userId: params.userId });
  const db = getDb();
  const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_SEC * 1000).toISOString();

  db.prepare(
    `INSERT INTO oauth_states (
      state, workspace_id, user_id, requested_scopes_json, auth_type, reconnect_connection_id, redirect_uri, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    state,
    params.workspaceId,
    params.userId,
    JSON.stringify(scopes),
    params.authType || 'standard',
    params.reconnectConnectionId || null,
    cfg.oauthCallbackUrl,
    expiresAt
  );

  const query = new URLSearchParams({
    client_id: process.env.META_APP_ID!.trim(),
    redirect_uri: cfg.oauthCallbackUrl,
    state,
    response_type: 'code',
  });

  const loginConfigId = process.env.META_LOGIN_CONFIG_ID?.trim();
  const classicForced =
    params.preferClassicAuth ||
    process.env.META_FORCE_CLASSIC_AUTH === 'true' ||
    process.env.META_FORCE_CLASSIC_AUTH === '1';
  const useLoginConfig = Boolean(loginConfigId) && !classicForced;
  if (useLoginConfig && params.authType !== 'rerequest') {
    query.set('config_id', loginConfigId!);
  } else {
    query.set('scope', scopes.join(','));
  }

  if (params.authType === 'rerequest') {
    query.set('auth_type', 'rerequest');
  }

  const version = getGraphApiVersion();
  return {
    url: `https://www.facebook.com/${version}/dialog/oauth?${query.toString()}`,
    redirectUri: cfg.oauthCallbackUrl,
    scopes,
    state,
    authType: params.authType || 'standard',
    loginForBusiness: Boolean(useLoginConfig && params.authType !== 'rerequest'),
  };
}

function consumeSingleUseOAuthState(state: string): {
  workspaceId: string;
  userId: string;
  requestedScopes: string[];
  authType: string;
  reconnectConnectionId: string | null;
  redirectUri: string;
} {
  const sigPayload = verifyOAuthState(state);
  if (!sigPayload) {
    throw new MetaOAuthError(
      'STATE_MISMATCH',
      'Invalid OAuth state signature. Please restart "Continue with Facebook".',
      { httpStatus: 400, recoverableAction: 'reconnect' }
    );
  }

  const db = getDb();
  const row = db
    .prepare('SELECT * FROM oauth_states WHERE state = ?')
    .get(state) as Record<string, any> | undefined;

  if (!row) {
    throw new MetaOAuthError(
      'STATE_MISMATCH',
      'OAuth session state was not found. Please start Facebook login again.',
      { httpStatus: 400, recoverableAction: 'reconnect' }
    );
  }

  if (row.used_at) {
    throw new MetaOAuthError(
      'STATE_MISMATCH',
      'This OAuth callback was already processed (replay blocked). Please start a fresh Facebook login.',
      { httpStatus: 400, recoverableAction: 'reconnect' }
    );
  }

  if (new Date(row.expires_at).getTime() < Date.now()) {
    throw new MetaOAuthError(
      'STATE_MISMATCH',
      'Your Facebook login session expired. Please click "Continue with Facebook" again.',
      { httpStatus: 400, recoverableAction: 'reconnect' }
    );
  }

  if (row.workspace_id !== sigPayload.workspaceId || row.user_id !== sigPayload.userId) {
    throw new MetaOAuthError(
      'STATE_MISMATCH',
      'OAuth state binding mismatch.',
      { httpStatus: 400, recoverableAction: 'reconnect' }
    );
  }

  const updateRes = db
    .prepare("UPDATE oauth_states SET used_at = datetime('now') WHERE state = ? AND used_at IS NULL")
    .run(state);

  if (updateRes.changes !== 1) {
    throw new MetaOAuthError(
      'STATE_MISMATCH',
      'OAuth state could not be consumed atomically.',
      { httpStatus: 409, recoverableAction: 'reconnect' }
    );
  }

  return {
    workspaceId: row.workspace_id,
    userId: row.user_id,
    requestedScopes: parseJsonSafe<string[]>(row.requested_scopes_json, []),
    authType: row.auth_type || 'standard',
    reconnectConnectionId: row.reconnect_connection_id || null,
    redirectUri: row.redirect_uri,
  };
}

interface GraphPageItem {
  id: string;
  name: string;
  category?: string;
  about?: string;
  fan_count?: number;
  access_token?: string;
  tasks?: string[];
  picture?: { data?: { url?: string } };
}

async function fetchAllAuthorizedPages(version: string, userToken: string): Promise<GraphPageItem[]> {
  const pages: GraphPageItem[] = [];
  let nextUrl: string | null =
    `https://graph.facebook.com/${version}/me/accounts?fields=id,name,category,about,fan_count,access_token,tasks,picture{url}&limit=100`;

  let pageHop = 0;
  const MAX_HOPS = 50;

  while (nextUrl && pageHop < MAX_HOPS) {
    pageHop += 1;
    const parsed = new URL(nextUrl);
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'graph.facebook.com') {
      throw new MetaOAuthError('META_API_UNAVAILABLE', 'Unexpected pagination host from Meta Graph API.', {
        httpStatus: 502,
      });
    }
    // Strip any access_token from pagination URL before sending in Authorization header
    parsed.searchParams.delete('access_token');

    let resp: Response;
    try {
      resp = await fetch(parsed.toString(), {
        headers: { Authorization: `Bearer ${userToken}` },
      });
    } catch {
      throw new MetaOAuthError(
        'META_API_UNAVAILABLE',
        'Unable to reach Meta Graph API while listing authorized Pages.',
        { httpStatus: 503, recoverableAction: 'retry' }
      );
    }

    const json = (await resp.json()) as {
      data?: GraphPageItem[];
      paging?: { next?: string };
      error?: { message?: string; code?: number; error_subcode?: number };
    };

    if (!resp.ok) {
      throw classifyMetaGraphError(resp.status, json.error);
    }

    for (const item of json.data ?? []) {
      if (item?.id && item?.access_token) {
        pages.push(item);
      }
    }

    nextUrl = json.paging?.next || null;
  }

  return pages;
}

export async function completeMetaOAuthCallback(params: {
  code?: string;
  state?: string;
  error?: string;
  errorReason?: string;
  errorDescription?: string;
  origin?: string;
}) {
  if (params.error) {
    const errLower = params.error.toLowerCase();
    const desc = params.errorDescription || params.errorReason || params.error;
    if (errLower === 'access_denied' || params.errorReason === 'user_denied') {
      throw new MetaOAuthError(
        'USER_CANCELLED',
        'Facebook authorization was cancelled before granting access. No Pages were modified.',
        { httpStatus: 400, recoverableAction: 'reconnect' }
      );
    }
    if (desc.toLowerCase().includes('app review') || desc.toLowerCase().includes('feature')) {
      throw new MetaOAuthError('APP_REVIEW_REQUIRED', `Meta App Review restriction: ${desc}`, {
        httpStatus: 403,
        recoverableAction: 'configure',
      });
    }
    throw new MetaOAuthError('OAUTH_ERROR', desc, {
      httpStatus: 400,
      recoverableAction: 'reconnect',
    });
  }

  if (!params.state) {
    throw new MetaOAuthError('STATE_MISMATCH', 'Missing OAuth state parameter.', {
      httpStatus: 400,
      recoverableAction: 'reconnect',
    });
  }

  const stateRecord = consumeSingleUseOAuthState(params.state);

  if (!params.code) {
    throw new MetaOAuthError('INVALID_CODE', 'Missing authorization code returned by Meta.', {
      httpStatus: 400,
      recoverableAction: 'reconnect',
    });
  }

  const cfg = getMetaConfigStatus(params.origin);
  if (!cfg.configured) {
    throw new MetaOAuthError(
      'APP_NOT_CONFIGURED',
      'Meta App credentials are not configured on the server.',
      { httpStatus: 503, recoverableAction: 'configure' }
    );
  }

  const version = getGraphApiVersion();
  const appId = process.env.META_APP_ID!.trim();
  const appSecret = process.env.META_APP_SECRET!.trim();

  // 1. Exchange authorization code for short-lived user access token
  const tokenUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
  tokenUrl.searchParams.set('client_id', appId);
  tokenUrl.searchParams.set('redirect_uri', stateRecord.redirectUri || cfg.oauthCallbackUrl);
  tokenUrl.searchParams.set('client_secret', appSecret);
  tokenUrl.searchParams.set('code', params.code);

  let tokenRes: Response;
  try {
    tokenRes = await fetch(tokenUrl.toString());
  } catch {
    throw new MetaOAuthError(
      'META_API_UNAVAILABLE',
      'Network error contacting Meta OAuth token endpoint.',
      { httpStatus: 503, recoverableAction: 'retry' }
    );
  }

  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    error?: { message?: string; code?: number; error_subcode?: number };
  };
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw classifyMetaGraphError(tokenRes.status, tokenJson.error || { message: 'Invalid authorization code', code: 100 });
  }

  // 2. Exchange for long-lived user access token (~60 days)
  const longUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
  longUrl.searchParams.set('grant_type', 'fb_exchange_token');
  longUrl.searchParams.set('client_id', appId);
  longUrl.searchParams.set('client_secret', appSecret);
  longUrl.searchParams.set('fb_exchange_token', tokenJson.access_token);

  let userToken = tokenJson.access_token;
  let expiresAt = new Date(Date.now() + 60 * 86_400_000).toISOString();
  try {
    const longRes = await fetch(longUrl.toString());
    const longJson = (await longRes.json()) as { access_token?: string; expires_in?: number };
    if (longRes.ok && longJson.access_token) {
      userToken = longJson.access_token;
      if (longJson.expires_in) {
        expiresAt = new Date(Date.now() + longJson.expires_in * 1000).toISOString();
      }
    }
  } catch {
    // Retain short-lived token if long-lived exchange transiently fails
  }

  // 3. Fetch Meta user identity & live granted/declined permissions
  let meRes: Response;
  let permRes: Response;
  try {
    [meRes, permRes] = await Promise.all([
      fetch(`https://graph.facebook.com/${version}/me?fields=id,name,picture{url}`, {
        headers: { Authorization: `Bearer ${userToken}` },
      }),
      fetch(`https://graph.facebook.com/${version}/me/permissions`, {
        headers: { Authorization: `Bearer ${userToken}` },
      }),
    ]);
  } catch {
    throw new MetaOAuthError(
      'META_API_UNAVAILABLE',
      'Unable to fetch Meta profile and permissions.',
      { httpStatus: 503, recoverableAction: 'retry' }
    );
  }

  const meJson = (await meRes.json()) as {
    id?: string;
    name?: string;
    picture?: { data?: { url?: string } };
    error?: { message?: string; code?: number; error_subcode?: number };
  };
  if (!meRes.ok || !meJson.id) {
    throw classifyMetaGraphError(meRes.status, meJson.error);
  }

  const permJson = (await permRes.json()) as {
    data?: Array<{ permission: string; status: string }>;
    error?: { message?: string; code?: number; error_subcode?: number };
  };
  if (!permRes.ok && permJson.error) {
    throw classifyMetaGraphError(permRes.status, permJson.error);
  }

  const grantedScopes: string[] = [];
  const declinedScopes: string[] = [];
  for (const p of permJson.data ?? []) {
    if (p.status === 'granted') grantedScopes.push(p.permission);
    else if (p.status === 'declined' || p.status === 'expired') declinedScopes.push(p.permission);
  }
  const grantedSet = new Set(grantedScopes);

  // 4. Discover managed Facebook Pages across all pagination pages (no hard cap)
  let discovered: GraphPageItem[] = [];
  if (grantedSet.has('pages_show_list')) {
    discovered = await fetchAllAuthorizedPages(version, userToken);
  }

  const db = getDb();

  // Check ownership conflict before modifying existing workspace connection
  const existingConn = db
    .prepare('SELECT id, user_id, meta_user_id FROM facebook_connections WHERE workspace_id = ? AND meta_user_id = ?')
    .get(stateRecord.workspaceId, meJson.id) as
    | { id: string; user_id: string; meta_user_id: string }
    | undefined;

  if (existingConn && existingConn.user_id !== stateRecord.userId) {
    throw new MetaOAuthError(
      'OWNERSHIP_CONFLICT',
      'This Facebook account is already connected by another workspace user. To protect account isolation, ask that user to manage it or sign in with a different Facebook account.',
      { httpStatus: 409 }
    );
  }

  if (stateRecord.reconnectConnectionId) {
    const targetConn = db
      .prepare('SELECT id, user_id, meta_user_id FROM facebook_connections WHERE id = ? AND workspace_id = ?')
      .get(stateRecord.reconnectConnectionId, stateRecord.workspaceId) as
      | { id: string; user_id: string; meta_user_id: string }
      | undefined;
    if (targetConn && targetConn.user_id !== stateRecord.userId) {
      throw new MetaOAuthError(
        'OWNERSHIP_CONFLICT',
        'You can only reconnect Facebook accounts that belong to your own user profile.',
        { httpStatus: 403 }
      );
    }
  }

  const connId = existingConn?.id ?? generateId('fbconn');

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO facebook_connections (
        id, workspace_id, user_id, meta_user_id, meta_user_name,
        profile_picture_url, encrypted_user_token, token_type, token_expires_at,
        granted_scopes_json, declined_scopes_json, status, last_error, last_checked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'long_lived', ?, ?, ?, 'ACTIVE', '', datetime('now'))
      ON CONFLICT(workspace_id, meta_user_id) DO UPDATE SET
        meta_user_name = excluded.meta_user_name,
        profile_picture_url = excluded.profile_picture_url,
        encrypted_user_token = excluded.encrypted_user_token,
        token_expires_at = excluded.token_expires_at,
        granted_scopes_json = excluded.granted_scopes_json,
        declined_scopes_json = excluded.declined_scopes_json,
        status = 'ACTIVE',
        last_error = '',
        last_checked_at = datetime('now'),
        updated_at = datetime('now')`
    ).run(
      connId,
      stateRecord.workspaceId,
      stateRecord.userId,
      meJson.id,
      meJson.name || 'Facebook User',
      meJson.picture?.data?.url || null,
      encryptSecret(userToken),
      expiresAt,
      JSON.stringify(grantedScopes),
      JSON.stringify(declinedScopes),
    );

    const connRow = db
      .prepare('SELECT id FROM facebook_connections WHERE workspace_id = ? AND meta_user_id = ?')
      .get(stateRecord.workspaceId, meJson.id) as { id: string };

    // Keep discovered catalog aligned with latest grant
    const discoveredIds = discovered.map((pg) => pg.id);
    if (discoveredIds.length === 0) {
      db.prepare('DELETE FROM discovered_meta_pages WHERE connection_id = ?').run(connRow.id);
    } else {
      const existingDiscovered = db
        .prepare('SELECT meta_page_id FROM discovered_meta_pages WHERE connection_id = ?')
        .all(connRow.id) as Array<{ meta_page_id: string }>;
      const activeSet = new Set(discoveredIds);
      for (const oldRow of existingDiscovered) {
        if (!activeSet.has(oldRow.meta_page_id)) {
          db.prepare('DELETE FROM discovered_meta_pages WHERE connection_id = ? AND meta_page_id = ?').run(
            connRow.id,
            oldRow.meta_page_id
          );
        }
      }
    }

    let refreshedConnectedCount = 0;

    for (const pg of discovered) {
      const existingPage = db
        .prepare('SELECT id, connection_id, owner_user_id, connection_status FROM facebook_pages WHERE workspace_id = ? AND meta_page_id = ?')
        .get(stateRecord.workspaceId, pg.id) as
        | { id: string; connection_id: string | null; owner_user_id: string | null; connection_status: string }
        | undefined;

      const isAlreadyConnected = Boolean(
        existingPage && existingPage.connection_status !== 'DISCONNECTED'
      );

      db.prepare(
        `INSERT INTO discovered_meta_pages (
          id, workspace_id, user_id, connection_id, meta_page_id, page_name,
          category, about, picture_url, followers_count, granted_tasks_json,
          encrypted_page_token, is_selected, discovered_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
        ON CONFLICT(connection_id, meta_page_id) DO UPDATE SET
          page_name = excluded.page_name,
          category = excluded.category,
          about = excluded.about,
          picture_url = excluded.picture_url,
          followers_count = excluded.followers_count,
          granted_tasks_json = excluded.granted_tasks_json,
          encrypted_page_token = excluded.encrypted_page_token,
          is_selected = CASE WHEN excluded.is_selected = 1 THEN 1 ELSE discovered_meta_pages.is_selected END,
          updated_at = datetime('now')`
      ).run(
        generateId('disc'),
        stateRecord.workspaceId,
        stateRecord.userId,
        connRow.id,
        pg.id,
        pg.name,
        pg.category || 'Page',
        pg.about || '',
        pg.picture?.data?.url || null,
        pg.fan_count || 0,
        JSON.stringify(pg.tasks ?? []),
        encryptSecret(pg.access_token!),
        isAlreadyConnected ? 1 : 0
      );

      // Refresh existing connected Page token & metadata in-place without creating duplicates
      if (existingPage && (!existingPage.owner_user_id || existingPage.owner_user_id === stateRecord.userId)) {
        const hasPublishPerm = grantedSet.has('pages_manage_posts');
        db.prepare(
          `UPDATE facebook_pages
           SET connection_id = ?, owner_user_id = ?, page_name = ?, category = ?, description = ?,
               picture_url = ?, followers_count = ?, granted_tasks_json = ?, encrypted_page_token = ?,
               connection_status = ?, last_error = '', last_synced_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          connRow.id,
          stateRecord.userId,
          pg.name,
          pg.category || 'Page',
          pg.about || '',
          pg.picture?.data?.url || null,
          pg.fan_count || 0,
          JSON.stringify(pg.tasks ?? []),
          encryptSecret(pg.access_token!),
          hasPublishPerm ? 'CONNECTED' : 'PERMISSION_WARNING',
          existingPage.id
        );
        syncPagePermissionsRows(db, existingPage.id, grantedSet);
        refreshedConnectedCount += 1;
      }
    }

    db.exec('COMMIT;');

    logAuditEvent({
      workspaceId: stateRecord.workspaceId,
      actorUserId: stateRecord.userId,
      action: 'META_OAUTH_CONNECTED',
      resourceType: 'facebook_connection',
      resourceId: connRow.id,
      details: {
        pagesDiscovered: discovered.length,
        refreshedConnectedCount,
        grantedCount: grantedScopes.length,
        declinedCount: declinedScopes.length,
      },
    });

    return {
      connectionId: connRow.id,
      pagesDiscovered: discovered.length,
      refreshedConnectedCount,
      metaUserName: meJson.name || 'Facebook User',
      grantedScopes,
      declinedScopes,
      noEligiblePages: discovered.length === 0,
    };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

function syncPagePermissionsRows(db: ReturnType<typeof getDb>, pageId: string, grantedSet: Set<string>) {
  for (const spec of META_PERMISSION_SPECS) {
    const permStatus = grantedSet.has(spec.scope)
      ? 'GRANTED'
      : spec.requiresAppReview
        ? 'REQUIRES_APP_REVIEW'
        : 'MISSING';
    db.prepare(
      `INSERT INTO page_permissions (id, page_id, scope, status, requires_app_review, requires_business_verification, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(page_id, scope) DO UPDATE SET status = excluded.status, checked_at = datetime('now')`
    ).run(
      generateId('perm'),
      pageId,
      spec.scope,
      permStatus,
      spec.requiresAppReview ? 1 : 0,
      spec.requiresBusinessVerification ? 1 : 0
    );
  }
}

function assertConnectionAccess(
  connectionId: string,
  workspaceId: string,
  userId: string,
  role: WorkspaceRole
) {
  const db = getDb();
  const conn = db
    .prepare('SELECT * FROM facebook_connections WHERE id = ? AND workspace_id = ?')
    .get(connectionId, workspaceId) as Record<string, any> | undefined;

  if (!conn) {
    throw new MetaOAuthError('OAUTH_ERROR', 'Facebook connection not found in active workspace.', {
      httpStatus: 404,
    });
  }

  if (conn.user_id !== userId && role !== 'owner' && role !== 'admin') {
    throw new MetaOAuthError(
      'OWNERSHIP_CONFLICT',
      'You do not have permission to manage another user’s Facebook connection.',
      { httpStatus: 403 }
    );
  }

  return conn;
}

export function getConnectionDiscoveredPages(params: {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  connectionId: string;
}): {
  connection: {
    id: string;
    metaUserName: string;
    profilePictureUrl: string | null;
    status: string;
    grantedScopes: string[];
    declinedScopes: string[];
  };
  pages: DiscoveredMetaPageDTO[];
} {
  const conn = assertConnectionAccess(params.connectionId, params.workspaceId, params.userId, params.role);
  const db = getDb();
  const grantedScopes = parseJsonSafe<string[]>(conn.granted_scopes_json, []);
  const declinedScopes = parseJsonSafe<string[]>(conn.declined_scopes_json, []);
  const availability = computeFeatureAvailability(grantedScopes);

  const discovered = db
    .prepare(
      `SELECT d.meta_page_id, d.page_name, d.category, d.about, d.picture_url,
              d.followers_count, d.granted_tasks_json, d.is_selected,
              fp.id as connected_page_id, fp.connection_status, fp.is_enabled
       FROM discovered_meta_pages d
       LEFT JOIN facebook_pages fp
         ON fp.workspace_id = d.workspace_id AND fp.meta_page_id = d.meta_page_id
       WHERE d.connection_id = ? AND d.workspace_id = ?
       ORDER BY d.followers_count DESC, d.page_name ASC`
    )
    .all(conn.id, params.workspaceId) as Array<Record<string, any>>;

  return {
    connection: {
      id: conn.id,
      metaUserName: conn.meta_user_name,
      profilePictureUrl: conn.profile_picture_url || null,
      status: conn.status,
      grantedScopes,
      declinedScopes,
    },
    pages: discovered.map((row) => ({
      metaPageId: row.meta_page_id,
      pageName: row.page_name,
      category: row.category || 'Page',
      about: row.about || '',
      pictureUrl: row.picture_url || null,
      followersCount: Number(row.followers_count || 0),
      grantedTasks: parseJsonSafe<string[]>(row.granted_tasks_json, []),
      alreadyConnected: Boolean(row.connected_page_id && row.connection_status !== 'DISCONNECTED'),
      connectedPageId: row.connected_page_id || null,
      connectionStatus: row.connection_status || null,
      isEnabled: row.is_enabled === undefined || row.is_enabled === null ? true : Boolean(row.is_enabled),
      availableFeatures: availability,
    })),
  };
}

export function connectSelectedMetaPages(params: {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  connectionId: string;
  metaPageIds?: string[];
  connectAll?: boolean;
}) {
  const conn = assertConnectionAccess(params.connectionId, params.workspaceId, params.userId, params.role);
  if (conn.status === 'DISCONNECTED') {
    throw new MetaOAuthError(
      'TOKEN_EXPIRED',
      'This Facebook connection is disconnected. Please click Continue with Facebook to reconnect.',
      { httpStatus: 400, recoverableAction: 'reconnect' }
    );
  }

  const db = getDb();
  const discovered = db
    .prepare('SELECT * FROM discovered_meta_pages WHERE connection_id = ? AND workspace_id = ?')
    .all(conn.id, params.workspaceId) as Array<Record<string, any>>;

  if (discovered.length === 0) {
    throw new MetaOAuthError(
      'NO_ELIGIBLE_PAGES',
      'No authorized Facebook Pages were found for this connection. Ensure you are an admin/editor of a Facebook Page and granted pages_show_list.',
      { httpStatus: 400, recoverableAction: 'reauthorize' }
    );
  }

  const targetIds = params.connectAll
    ? new Set(discovered.map((d) => String(d.meta_page_id)))
    : new Set((params.metaPageIds ?? []).map(String));

  const toConnect = discovered.filter((d) => targetIds.has(String(d.meta_page_id)));
  if (toConnect.length === 0) {
    throw new MetaOAuthError('OAUTH_ERROR', 'Select at least one Facebook Page to connect.', {
      httpStatus: 400,
    });
  }

  const grantedScopes = parseJsonSafe<string[]>(conn.granted_scopes_json, []);
  const grantedSet = new Set(grantedScopes);
  const hasPublishPerm = grantedSet.has('pages_manage_posts');

  const connectedPages: Array<{ id: string; metaPageId: string; pageName: string }> = [];

  db.exec('BEGIN;');
  try {
    for (const pg of toConnect) {
      const existingPage = db
        .prepare('SELECT id FROM facebook_pages WHERE workspace_id = ? AND meta_page_id = ?')
        .get(params.workspaceId, pg.meta_page_id) as { id: string } | undefined;

      const pageId = existingPage?.id ?? generateId('fbpg');

      if (existingPage) {
        db.prepare(
          `UPDATE facebook_pages
           SET connection_id = ?, owner_user_id = ?, page_name = ?, category = ?, description = ?,
               picture_url = ?, followers_count = ?, granted_tasks_json = ?, encrypted_page_token = ?,
               connection_status = ?, is_enabled = 1, last_error = '',
               last_synced_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ? AND workspace_id = ?`
        ).run(
          conn.id,
          conn.user_id,
          pg.page_name,
          pg.category || 'Page',
          pg.about || '',
          pg.picture_url || null,
          Number(pg.followers_count || 0),
          pg.granted_tasks_json || '[]',
          pg.encrypted_page_token,
          hasPublishPerm ? 'CONNECTED' : 'PERMISSION_WARNING',
          pageId,
          params.workspaceId
        );
      } else {
        db.prepare(
          `INSERT INTO facebook_pages (
            id, workspace_id, connection_id, owner_user_id, meta_page_id, page_name, category, description,
            picture_url, followers_count, granted_tasks_json, encrypted_page_token, connection_status,
            health_score, is_enabled, last_synced_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))`
        ).run(
          pageId,
          params.workspaceId,
          conn.id,
          conn.user_id,
          pg.meta_page_id,
          pg.page_name,
          pg.category || 'Page',
          pg.about || '',
          pg.picture_url || null,
          Number(pg.followers_count || 0),
          pg.granted_tasks_json || '[]',
          pg.encrypted_page_token,
          hasPublishPerm ? 'CONNECTED' : 'PERMISSION_WARNING',
          hasPublishPerm ? 100 : 75
        );

        db.prepare(
          `INSERT INTO page_intelligence_profiles (id, workspace_id, page_id, niche, audience_summary)
           VALUES (?, ?, ?, ?, ?)`
        ).run(generateId('prof'), params.workspaceId, pageId, pg.category || 'General', pg.about || '');

        db.prepare('INSERT INTO page_brand_settings (id, page_id) VALUES (?, ?)').run(generateId('brd'), pageId);

        db.prepare('INSERT INTO publishing_schedules (id, workspace_id, page_id) VALUES (?, ?, ?)').run(
          generateId('sch'),
          params.workspaceId,
          pageId
        );
      }

      syncPagePermissionsRows(db, pageId, grantedSet);

      db.prepare(
        "UPDATE discovered_meta_pages SET is_selected = 1, updated_at = datetime('now') WHERE id = ?"
      ).run(pg.id);

      connectedPages.push({
        id: pageId,
        metaPageId: pg.meta_page_id,
        pageName: pg.page_name,
      });
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAuditEvent({
    workspaceId: params.workspaceId,
    actorUserId: params.userId,
    action: 'META_PAGES_CONNECTED',
    resourceType: 'facebook_connection',
    resourceId: conn.id,
    details: { count: connectedPages.length, pageIds: connectedPages.map((p) => p.id) },
  });

  return { connectedPages };
}

export function listWorkspaceMetaConnections(workspaceId: string, currentUserId: string): MetaConnectionDTO[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, user_id, meta_user_id, meta_user_name, profile_picture_url, token_type,
              token_expires_at, status, granted_scopes_json, declined_scopes_json,
              last_checked_at, last_error
       FROM facebook_connections
       WHERE workspace_id = ?
       ORDER BY created_at DESC`
    )
    .all(workspaceId) as Array<Record<string, any>>;

  return rows.map((conn) => {
    const pages = db
      .prepare(
        `SELECT id, meta_page_id, page_name, category, picture_url, followers_count,
                connection_status, is_enabled, last_synced_at
         FROM facebook_pages
         WHERE workspace_id = ? AND connection_id = ?
         ORDER BY created_at ASC`
      )
      .all(workspaceId, conn.id) as Array<Record<string, any>>;

    const discCountRow = db
      .prepare('SELECT COUNT(*) as c FROM discovered_meta_pages WHERE connection_id = ? AND workspace_id = ?')
      .get(conn.id, workspaceId) as { c: number };

    const mappedPages = pages.map((pg) => {
      const missingPerms = db
        .prepare("SELECT scope FROM page_permissions WHERE page_id = ? AND status != 'GRANTED'")
        .all(pg.id) as Array<{ scope: string }>;
      return {
        id: pg.id,
        metaPageId: pg.meta_page_id,
        pageName: pg.page_name,
        category: pg.category,
        pictureUrl: pg.picture_url || null,
        followersCount: Number(pg.followers_count || 0),
        connectionStatus: pg.connection_status,
        isEnabled: pg.is_enabled === undefined || pg.is_enabled === null ? true : Boolean(pg.is_enabled),
  
        lastSyncedAt: pg.last_synced_at || null,
        missingScopes: missingPerms.map((m) => m.scope),
      };
    });

    return {
      id: conn.id,
      userId: conn.user_id,
      isOwnedByCurrentUser: conn.user_id === currentUserId,
      metaUserId: conn.meta_user_id,
      metaUserName: conn.meta_user_name,
      profilePictureUrl: conn.profile_picture_url || null,
      tokenType: conn.token_type,
      tokenExpiresAt: conn.token_expires_at || null,
      status: conn.status,

      grantedScopes: parseJsonSafe<string[]>(conn.granted_scopes_json, []),
      declinedScopes: parseJsonSafe<string[]>(conn.declined_scopes_json, []),
      lastCheckedAt: conn.last_checked_at || null,
      lastError: conn.last_error || '',
      connectedPagesCount: mappedPages.filter((p) => p.connectionStatus !== 'DISCONNECTED').length,
      discoveredPagesCount: Number(discCountRow?.c || 0),
      connectedPages: mappedPages,
    };
  });
}

export function disconnectMetaConnection(params: {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  connectionId: string;
}) {
  const conn = assertConnectionAccess(params.connectionId, params.workspaceId, params.userId, params.role);
  const db = getDb();

  db.exec('BEGIN;');
  try {
    db.prepare(
      `UPDATE facebook_connections
       SET encrypted_user_token = '', status = 'DISCONNECTED', last_error = '', updated_at = datetime('now')
       WHERE id = ? AND workspace_id = ?`
    ).run(conn.id, params.workspaceId);

    db.prepare('DELETE FROM discovered_meta_pages WHERE connection_id = ? AND workspace_id = ?').run(
      conn.id,
      params.workspaceId
    );

    const affectedPages = db
      .prepare(
        `UPDATE facebook_pages
         SET encrypted_page_token = '', connection_status = 'DISCONNECTED',
             is_enabled = 0, auto_publish_enabled = 0, auto_reply_enabled = 0,
             updated_at = datetime('now')
         WHERE connection_id = ? AND workspace_id = ?`
      )
      .run(conn.id, params.workspaceId);

    db.exec('COMMIT;');

    logAuditEvent({
      workspaceId: params.workspaceId,
      actorUserId: params.userId,
      action: 'META_CONNECTION_DISCONNECTED',
      resourceType: 'facebook_connection',
      resourceId: conn.id,
      details: { pagesDisconnected: affectedPages.changes },
    });

    return { disconnected: true, pagesDisconnected: affectedPages.changes };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export async function refreshLivePageMetadataAndPermissions(params: {
  workspaceId: string;
  userId: string;
  pageId: string;
}) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(params.pageId, params.workspaceId) as Record<string, any> | undefined;

  if (!page) {
    throw new MetaOAuthError('OAUTH_ERROR', 'Facebook Page not found in active workspace.', { httpStatus: 404 });
  }

  if (!page.encrypted_page_token || page.connection_status === 'DISCONNECTED') {
    throw new MetaOAuthError(
      'PAGE_ACCESS_REVOKED',
      'This Page is disconnected or missing an active Page access token. Reconnect via Continue with Facebook.',
      { httpStatus: 400, recoverableAction: 'reconnect' }
    );
  }

  let pageToken: string;
  try {
    pageToken = decryptSecret(page.encrypted_page_token);
  } catch {
    db.prepare("UPDATE facebook_pages SET connection_status = 'TOKEN_EXPIRED', last_error = ? WHERE id = ?").run(
      'Encrypted Page token could not be decrypted.',
      page.id
    );
    throw new MetaOAuthError('TOKEN_EXPIRED', 'Stored Page token cannot be decrypted. Reconnect with Facebook.', {
      httpStatus: 401,
      recoverableAction: 'reconnect',
    });
  }

  const version = getGraphApiVersion();
  let pageResp: Response;
  try {
    pageResp = await fetch(
      `https://graph.facebook.com/${version}/${encodeURIComponent(page.meta_page_id)}?fields=id,name,category,about,fan_count,picture{url},tasks`,
      { headers: { Authorization: `Bearer ${pageToken}` } }
    );
  } catch {
    throw new MetaOAuthError('META_API_UNAVAILABLE', 'Meta Graph API unavailable during Page refresh.', {
      httpStatus: 503,
      recoverableAction: 'retry',
    });
  }

  const pageJson = (await pageResp.json()) as GraphPageItem & {
    error?: { message?: string; code?: number; error_subcode?: number };
  };

  if (!pageResp.ok || !pageJson.id) {
    const classified = classifyMetaGraphError(pageResp.status, pageJson.error);
    const nextStatus =
      classified.code === 'TOKEN_EXPIRED' || classified.code === 'PAGE_ACCESS_REVOKED'
        ? 'TOKEN_EXPIRED'
        : classified.code === 'MISSING_PERMISSIONS'
          ? 'PERMISSION_WARNING'
          : page.connection_status;
    db.prepare(
      "UPDATE facebook_pages SET connection_status = ?, last_error = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(nextStatus, classified.message, page.id);
    throw classified;
  }

  // Refresh user-level granted scopes if linked connection has valid user token
  let grantedSet: Set<string> | null = null;
  if (page.connection_id) {
    const conn = db
      .prepare('SELECT id, encrypted_user_token FROM facebook_connections WHERE id = ?')
      .get(page.connection_id) as { id: string; encrypted_user_token: string } | undefined;
    if (conn?.encrypted_user_token) {
      try {
        const userToken = decryptSecret(conn.encrypted_user_token);
        const permResp = await fetch(`https://graph.facebook.com/${version}/me/permissions`, {
          headers: { Authorization: `Bearer ${userToken}` },
        });
        const permJson = (await permResp.json()) as {
          data?: Array<{ permission: string; status: string }>;
        };
        if (permResp.ok && Array.isArray(permJson.data)) {
          const granted = permJson.data.filter((p) => p.status === 'granted').map((p) => p.permission);
          const declined = permJson.data.filter((p) => p.status !== 'granted').map((p) => p.permission);
          grantedSet = new Set(granted);
          db.prepare(
            `UPDATE facebook_connections
             SET granted_scopes_json = ?, declined_scopes_json = ?, status = 'ACTIVE', last_checked_at = datetime('now')
             WHERE id = ?`
          ).run(JSON.stringify(granted), JSON.stringify(declined), conn.id);
        }
      } catch {
        // Keep existing permission rows if user token refresh failed
      }
    }
  }

  db.prepare(
    `UPDATE facebook_pages
     SET page_name = ?, category = ?, description = ?, picture_url = ?, followers_count = ?,
         granted_tasks_json = COALESCE(?, granted_tasks_json),
         connection_status = 'CONNECTED', last_error = '', last_synced_at = datetime('now'), updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    pageJson.name || page.page_name,
    pageJson.category || page.category,
    pageJson.about ?? page.description,
    pageJson.picture?.data?.url || page.picture_url,
    pageJson.fan_count ?? page.followers_count,
    pageJson.tasks ? JSON.stringify(pageJson.tasks) : null,
    page.id
  );

  if (grantedSet) {
    syncPagePermissionsRows(db, page.id, grantedSet);
  }

  return {
    mode: 'LIVE_META',
    connectionStatus: 'CONNECTED',
    pageName: pageJson.name || page.page_name,
    followersCount: pageJson.fan_count ?? page.followers_count,
    syncedAt: new Date().toISOString(),
  };
}

function assertPagePermissionAndToken(page: Record<string, any>, requiredScope?: string): string {
  if (!page.is_enabled && page.is_enabled !== undefined) {
    throw new MetaOAuthError('PAGE_ACCESS_REVOKED', 'This Facebook Page is currently disabled in app settings.', {
      httpStatus: 400,
    });
  }
  if (page.connection_status === 'DISCONNECTED' || !page.encrypted_page_token) {
    throw new MetaOAuthError(
      'PAGE_ACCESS_REVOKED',
      'Facebook Page is disconnected or missing an active access token. Connect via Continue with Facebook.',
      { httpStatus: 401, recoverableAction: 'reconnect' }
    );
  }

  const db = getDb();
  if (requiredScope) {
    const perm = db
      .prepare('SELECT status FROM page_permissions WHERE page_id = ? AND scope = ?')
      .get(page.id, requiredScope) as { status: string } | undefined;
    if (perm && perm.status !== 'GRANTED') {
      throw new MetaOAuthError(
        'MISSING_PERMISSIONS',
        `Missing required Meta permission "${requiredScope}" (${perm.status}). Reauthorize permissions in Integration Center.`,
        { httpStatus: 403, recoverableAction: 'reauthorize', details: { missingScope: requiredScope } }
      );
    }
  }

  try {
    return decryptSecret(page.encrypted_page_token);
  } catch {
    throw new MetaOAuthError('TOKEN_EXPIRED', 'Page access token is invalid or unreadable. Please reconnect.', {
      httpStatus: 401,
      recoverableAction: 'reconnect',
    });
  }
}

export async function publishPostToMeta(params: {
  workspaceId: string;
  pageId: string;
  contentId: string;
  actorUserId?: string | null;
  scheduledPublishTimeUnix?: number;
  allowCrossPageDuplicate?: boolean;
  allowRepost?: boolean;
  allowDuplicate?: boolean;
  allowDuplicateRepost?: boolean;
  confirmRepost?: boolean;
  confirmedRepost?: boolean;
  intentionalRepost?: boolean;
  allowIntentionalRepost?: boolean;
  confirmed?: boolean;
  force?: boolean;
  override?: boolean;
}) {
  const db = getDb();
  const version = getGraphApiVersion();

  const content = db
    .prepare('SELECT * FROM generated_content WHERE id = ? AND page_id = ? AND workspace_id = ?')
    .get(params.contentId, params.pageId, params.workspaceId) as Record<string, any> | undefined;
  if (!content) throw new Error('Content item not found');

  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(params.pageId, params.workspaceId) as Record<string, any> | undefined;
  if (!page) throw new Error('Facebook Page not found');

  const controls = db
    .prepare('SELECT * FROM system_controls WHERE workspace_id = ?')
    .get(params.workspaceId) as Record<string, any> | undefined;

  if (controls?.emergency_shutdown) {
    throw new Error('Emergency shutdown active. Publishing blocked.');
  }
  if (page.emergency_paused) {
    throw new Error('This Page is paused. Unpause before publishing.');
  }

  const idempotencyKey = content.idempotency_key || `pub_${content.id}`;

  const existingPublish = db
    .prepare("SELECT * FROM published_posts WHERE idempotency_key = ? AND status = 'PUBLISHED'")
    .get(idempotencyKey) as Record<string, any> | undefined;
  if (existingPublish) {
    return {
      alreadyPublished: true,
      publishedPost: existingPublish,
    };
  }

  const allowedStatuses = ['APPROVED', 'AUTO_APPROVED', 'SCHEDULED', 'RETRY_PENDING'];
  if (!allowedStatuses.includes(content.lifecycle_status)) {
    throw new Error(`Post status "${content.lifecycle_status}" cannot be published directly. Approve it first.`);
  }

  // Content freshness guard (legacy): block publishing of near-duplicate content
  const freshness = db
    .prepare('SELECT max_similarity_score FROM content_freshness_index WHERE content_id = ?')
    .get(content.id) as { max_similarity_score?: number } | undefined;
  const similarity = Number(freshness?.max_similarity_score ?? 0);
  if (similarity >= 35) {
    throw new Error(`Content blocked: too similar to recent posts (${similarity}% overlap). Revise before publishing.`);
  }

  const allowConfirmedRepost = Boolean(
    (params as any).allowCrossPageDuplicate ||
    (params as any).allowRepost ||
    (params as any).allowDuplicate ||
    (params as any).allowDuplicateRepost ||
    (params as any).confirmRepost ||
    (params as any).confirmedRepost ||
    (params as any).intentionalRepost ||
    (params as any).allowIntentionalRepost ||
    (params as any).confirmed ||
    (params as any).force ||
    (params as any).override
  );

  // Duplicate content guard: block publishing of exact/highly-similar/cross-page/scheduled duplicates
  const dup = checkDuplicateContent({
    workspaceId: params.workspaceId,
    pageId: params.pageId,
    contentId: content.id,
    text: `${content.headline || ''} ${content.body_text || ''} ${parseJsonSafe<string[]>(content.hashtags_json, []).join(' ')}`,
    scheduledFor: content.scheduled_for ?? null,
    contentType: content.content_category || 'post',
  });
  if (!allowConfirmedRepost) {
    if (dup.status === 'EXACT_DUPLICATE' || dup.status === 'SCHEDULED_DUPLICATE') {
      throw new Error(`Content blocked: ${dup.reason}`);
    }
    if (dup.status === 'HIGHLY_SIMILAR' && dup.matchedPageId === params.pageId) {
      throw new Error(`Content blocked: ${dup.reason}`);
    }
    // Cross-page / possible duplicates are warnings, not blocks, but require explicit confirmation via status
    if (dup.status === 'CROSS_PAGE_DUPLICATE') {
      // allow if caller explicitly confirmed (params.allowCrossPageDuplicate)
      if (!(params as any).allowCrossPageDuplicate) {
        throw new Error(`Cross-Page duplicate warning: ${dup.reason} (pass allowCrossPageDuplicate to proceed)`);
      }
    }
  }

  // Validate selected media (if any) before any publish attempt
  const selectedMedia = db
    .prepare('SELECT media_url FROM generated_media WHERE content_id = ? AND is_selected = 1 LIMIT 1')
    .get(content.id) as { media_url?: string } | undefined;
  if (selectedMedia?.media_url) {
    const mediaUrl = selectedMedia.media_url;
    if (mediaUrl.startsWith('/api/media/')) {
      const mediaPath = resolveMediaPath(mediaUrl);
      if (!mediaPath || !fs.existsSync(mediaPath)) {
        throw new Error('Selected media file is missing or invalid.');
      }
    } else {
      if (!/^https:\/\//i.test(mediaUrl)) {
        throw new Error('Selected media URL must use HTTPS.');
      }
      try {
        validateExternalUrl(mediaUrl);
      } catch {
        throw new Error('Selected media URL is invalid or unsafe.');
      }
    }
  }

  db.prepare("UPDATE generated_content SET lifecycle_status = 'PUBLISHING', updated_at = datetime('now') WHERE id = ?").run(
    content.id
  );

  const hashtags = parseJsonSafe<string[]>(content.hashtags_json, []);
  const fullMessage = [
    content.headline,
    '',
    content.body_text,
    '',
    content.call_to_action,
    hashtags.length ? hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ') : '',
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');

  const pubId = generateId('pub');

  // Live Meta Graph API publication (supports text feed, photo posts, and scheduled posts)
  try {
    const pageToken = assertPagePermissionAndToken(page, 'pages_manage_posts');

    const publicImageUrl =
      selectedMedia?.media_url && /^https:\/\//i.test(selectedMedia.media_url)
        ? selectedMedia.media_url
        : null;

    // For locally stored media (/api/media/...) there is no public URL Meta can
    // fetch, so upload the file bytes directly as an unpublished photo and
    // attach it to the feed post via attached_media.
    let attachedMediaFbid: string | null = null;
    if (!publicImageUrl && selectedMedia?.media_url?.startsWith('/api/media/')) {
      const mediaPath = resolveMediaPath(selectedMedia.media_url);
      if (!mediaPath || !fs.existsSync(mediaPath)) {
        throw new Error('Selected media file is missing or invalid.');
      }
      // Facebook does not accept SVG — rasterize to PNG via macOS `sips`.
      let uploadPath = mediaPath;
      let uploadFilename = path.basename(mediaPath);
      let tempPng: string | null = null;
      if (path.extname(mediaPath).toLowerCase() === '.svg') {
        tempPng = path.join(MEDIA_DIR, `pub_${generateId()}.png`);
        await new Promise<void>((resolve, reject) => {
          execFile(
            'sips',
            ['-s', 'format', 'png', mediaPath, '--out', tempPng!],
            (err) => (err ? reject(new Error('Could not convert SVG thumbnail to PNG for publishing')) : resolve())
          );
        });
        uploadPath = tempPng;
        uploadFilename = path.basename(tempPng);
      }
      const fileBytes = fs.readFileSync(uploadPath);
      const ext = path.extname(uploadFilename).toLowerCase();
      const mimeByExt: Record<string, string> = {
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
      };
      const uploadForm = new FormData();
      uploadForm.append(
        'source',
        new Blob([fileBytes], { type: mimeByExt[ext] || 'image/jpeg' }),
        uploadFilename
      );
      uploadForm.append('published', 'false');

      const uploadResp = await fetch(
        `https://graph.facebook.com/${version}/${encodeURIComponent(page.meta_page_id)}/photos`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${pageToken}` },
          body: uploadForm,
        }
      );
      const uploadData = (await uploadResp.json()) as {
        id?: string;
        error?: { message?: string; code?: number; error_subcode?: number };
      };
      if (!uploadResp.ok || !uploadData.id) {
        if (tempPng) fs.rmSync(tempPng, { force: true });
        throw classifyMetaGraphError(uploadResp.status, uploadData.error);
      }
      if (tempPng) fs.rmSync(tempPng, { force: true });
      attachedMediaFbid = uploadData.id;
    }

    const endpoint = publicImageUrl
      ? `https://graph.facebook.com/${version}/${encodeURIComponent(page.meta_page_id)}/photos`
      : `https://graph.facebook.com/${version}/${encodeURIComponent(page.meta_page_id)}/feed`;

    const formParams = new URLSearchParams();
    if (publicImageUrl) {
      formParams.set('url', publicImageUrl);
      formParams.set('caption', fullMessage);
    } else {
      formParams.set('message', fullMessage);
      if (attachedMediaFbid) {
        formParams.set('attached_media', JSON.stringify([{ media_fbid: attachedMediaFbid }]));
      }
    }

    if (params.scheduledPublishTimeUnix) {
      formParams.set('published', 'false');
      formParams.set('scheduled_publish_time', String(params.scheduledPublishTimeUnix));
    }

    let resp: Response;
    try {
      resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Bearer ${pageToken}`,
        },
        body: formParams.toString(),
      });
    } catch {
      throw new MetaOAuthError('META_API_UNAVAILABLE', 'Network failure while publishing to Meta Graph API.', {
        httpStatus: 503,
        recoverableAction: 'retry',
      });
    }

    const data = (await resp.json()) as {
      id?: string;
      post_id?: string;
      error?: { message?: string; code?: number; error_subcode?: number };
    };
    const publishedMetaId = data.post_id || data.id;

    if (!resp.ok || !publishedMetaId) {
      const classified = classifyMetaGraphError(resp.status, data.error);
      if (classified.code === 'TOKEN_EXPIRED' || classified.code === 'PAGE_ACCESS_REVOKED') {
        db.prepare("UPDATE facebook_pages SET connection_status = 'TOKEN_EXPIRED', last_error = ? WHERE id = ?").run(
          classified.message,
          page.id
        );
      }
      throw classified;
    }

    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO published_posts (
          id, workspace_id, page_id, content_id, meta_post_id, permalink_url,
          publish_mode, status, idempotency_key, attempts, published_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'LIVE_META', 'PUBLISHED', ?, 1, datetime('now'))
        ON CONFLICT(idempotency_key) DO UPDATE SET status = 'PUBLISHED', meta_post_id = excluded.meta_post_id, published_at = datetime('now')`
      ).run(
        pubId,
        params.workspaceId,
        page.id,
        content.id,
        publishedMetaId,
        `https://www.facebook.com/${publishedMetaId}`,
        idempotencyKey
      );

      db.prepare("UPDATE generated_content SET lifecycle_status = 'PUBLISHED', updated_at = datetime('now') WHERE id = ?").run(
        content.id
      );

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    recordPublishingIdempotency({ jobId: pubId, key: idempotencyKey, status: 'PUBLISHED', externalPostId: publishedMetaId });

    logAuditEvent({
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
      pageId: page.id,
      action: 'POST_PUBLISHED_LIVE_META',
      resourceType: 'published_post',
      resourceId: pubId,
      details: { contentId: content.id, metaPostId: publishedMetaId },
    });

    recordActivity({
      workspaceId: params.workspaceId,
      eventType: 'POST_PUBLISHED',
      source: 'facebook',
      pageId: page.id,
      relatedRecordId: pubId,
      title: `Post published to ${page.page_name}`,
      description: content.headline ? `"${String(content.headline).slice(0, 120)}"` : 'Facebook post published successfully.',
      actorName: page.page_name,
      metadata: { metaPostId: publishedMetaId, contentId: content.id },
      status: 'SUCCESS',
      idempotencyKey: `pub_${idempotencyKey}`,
    });

    return {
      alreadyPublished: false,
      mode: 'LIVE_META',
      metaPostId: publishedMetaId,
      publishedPostId: pubId,
    };
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : 'Meta publishing failed';
    db.prepare(
      `INSERT INTO published_posts (
        id, workspace_id, page_id, content_id, publish_mode, status, idempotency_key, attempts, error_message
      ) VALUES (?, ?, ?, ?, 'LIVE_META', 'FAILED', ?, 1, ?)
      ON CONFLICT(idempotency_key) DO UPDATE SET status = 'FAILED', attempts = attempts + 1, error_message = excluded.error_message`
    ).run(pubId, params.workspaceId, page.id, content.id, idempotencyKey, errMsg);

    db.prepare("UPDATE generated_content SET lifecycle_status = 'FAILED', updated_at = datetime('now') WHERE id = ?").run(
      content.id
    );

    recordActivity({
      workspaceId: params.workspaceId,
      eventType: 'POST_FAILED',
      source: 'facebook',
      pageId: page.id,
      relatedRecordId: content.id,
      title: `Publishing failed for ${page.page_name}`,
      description: errMsg.slice(0, 200),
      actorName: page.page_name,
      metadata: { contentId: content.id, error: errMsg.slice(0, 300) },
      status: 'ERROR',
      idempotencyKey: `pubfail_${idempotencyKey}_${Date.now()}`,
    });
    throw err;
  }
}

export async function dispatchMetaCommentReply(params: {
  pageId: string;
  metaCommentId: string;
  message: string;
}) {
  const db = getDb();
  const page = db.prepare('SELECT * FROM facebook_pages WHERE id = ?').get(params.pageId) as Record<string, any> | undefined;
  if (!page) throw new Error('Page not found');
  const token = assertPagePermissionAndToken(page, 'pages_manage_engagement');
  const version = getGraphApiVersion();
  const endpoint = `https://graph.facebook.com/${version}/${encodeURIComponent(params.metaCommentId)}/comments`;
  let resp: Response;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Bearer ${token}`,
      },
      body: new URLSearchParams({
        message: params.message,
      }).toString(),
    });
  } catch {
    throw new MetaOAuthError('META_API_UNAVAILABLE', 'Meta Graph API unavailable when sending comment reply.', {
      httpStatus: 503,
      recoverableAction: 'retry',
    });
  }
  const data = (await resp.json()) as {
    id?: string;
    error?: { message?: string; code?: number; error_subcode?: number };
  };
  if (!resp.ok || !data.id) {
    throw classifyMetaGraphError(resp.status, data.error);
  }
  return { mode: 'LIVE_META', metaReplyId: data.id };
}

export async function fetchLivePageFeed(workspaceId: string, pageId: string, limit = 10) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(pageId, workspaceId) as Record<string, any> | undefined;
  if (!page) throw new MetaOAuthError('OAUTH_ERROR', 'Page not found', { httpStatus: 404 });

  const token = assertPagePermissionAndToken(page, 'pages_read_engagement');
  const version = getGraphApiVersion();
  let resp: Response;
  try {
    resp = await fetch(
      `https://graph.facebook.com/${version}/${encodeURIComponent(page.meta_page_id)}/posts?fields=id,message,created_time,permalink_url,full_picture&limit=${Math.min(Math.max(limit, 1), 50)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
  } catch {
    throw new MetaOAuthError('META_API_UNAVAILABLE', 'Meta Graph API unavailable while reading Page feed.', {
      httpStatus: 503,
      recoverableAction: 'retry',
    });
  }
  const json = (await resp.json()) as {
    data?: Array<Record<string, unknown>>;
    error?: { message?: string; code?: number; error_subcode?: number };
  };
  if (!resp.ok) {
    throw classifyMetaGraphError(resp.status, json.error);
  }
  return { mode: 'LIVE_META', posts: json.data ?? [] };
}

export async function syncLivePageInsights(workspaceId: string, pageId: string) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(pageId, workspaceId) as Record<string, any> | undefined;
  if (!page) throw new MetaOAuthError('OAUTH_ERROR', 'Page not found', { httpStatus: 404 });

  const token = assertPagePermissionAndToken(page, 'read_insights');
  const version = getGraphApiVersion();
  let resp: Response;
  try {
    resp = await fetch(
      `https://graph.facebook.com/${version}/${encodeURIComponent(page.meta_page_id)}/insights?metric=page_impressions,page_post_engagements,page_views_total,page_follows&period=day`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
  } catch {
    throw new MetaOAuthError('META_API_UNAVAILABLE', 'Meta Graph API unavailable while syncing Insights.', {
      httpStatus: 503,
      recoverableAction: 'retry',
    });
  }

  const json = (await resp.json()) as {
    data?: Array<{ name: string; values?: Array<{ value: number; end_time?: string }> }>;
    error?: { message?: string; code?: number; error_subcode?: number };
  };
  if (!resp.ok) {
    throw classifyMetaGraphError(resp.status, json.error);
  }

  const byDate = new Map<string, { impressions: number; engagement: number; clicks: number; followers: number }>();
  for (const metric of json.data ?? []) {
    for (const val of metric.values ?? []) {
      const dateStr = (val.end_time || new Date().toISOString()).slice(0, 10);
      const entry = byDate.get(dateStr) || { impressions: 0, engagement: 0, clicks: 0, followers: Number(page.followers_count || 0) };
      const numeric = typeof val.value === 'number' ? val.value : 0;
      if (metric.name === 'page_impressions') entry.impressions = numeric;
      else if (metric.name === 'page_post_engagements') entry.engagement = numeric;
      else if (metric.name === 'page_views_total') entry.clicks = numeric;
      else if (metric.name === 'page_follows') entry.followers = numeric;
      byDate.set(dateStr, entry);
    }
  }

  for (const [metricDate, vals] of byDate.entries()) {
    db.prepare(
      `INSERT INTO page_analytics (
        id, workspace_id, page_id, metric_date, reach, impressions, engagement,
        link_clicks, followers_total, source_mode, synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'LIVE_META', datetime('now'))
      ON CONFLICT(page_id, metric_date) DO UPDATE SET
        reach = excluded.reach,
        impressions = excluded.impressions,
        engagement = excluded.engagement,
        link_clicks = excluded.link_clicks,
        followers_total = excluded.followers_total,
        source_mode = 'LIVE_META',
        synced_at = datetime('now')`
    ).run(
      generateId('anl'),
      workspaceId,
      page.id,
      metricDate,
      Math.round(vals.impressions * 0.85),
      vals.impressions,
      vals.engagement,
      vals.clicks,
      vals.followers
    );
  }

  db.prepare("UPDATE facebook_pages SET last_synced_at = datetime('now') WHERE id = ?").run(page.id);
  return { mode: 'LIVE_META', syncedMetrics: byDate.size };
}

export async function checkConnectionsExpiry(workspaceId: string) {
  const db = getDb();
  const connections = db
    .prepare('SELECT * FROM facebook_connections WHERE workspace_id = ?')
    .all(workspaceId) as Array<Record<string, any>>;

  const results: Array<{ id: string; status: string; expiresAt: string | null }> = [];
  for (const conn of connections) {
    let newStatus = conn.status;
    if (conn.status === 'DISCONNECTED') {
      newStatus = 'DISCONNECTED';
    } else if (!conn.encrypted_user_token) {
      newStatus = 'REAUTH_REQUIRED';
    } else if (conn.token_expires_at) {
      const msLeft = new Date(conn.token_expires_at).getTime() - Date.now();
      if (msLeft <= 0) newStatus = 'EXPIRED';
      else if (msLeft < 7 * 86_400_000) newStatus = 'EXPIRING_SOON';
      else newStatus = 'ACTIVE';
    }

    if (newStatus !== 'DISCONNECTED' && conn.encrypted_user_token) {
      try {
        decryptSecret(conn.encrypted_user_token);
      } catch {
        newStatus = 'REAUTH_REQUIRED';
      }
    }

    db.prepare("UPDATE facebook_connections SET status = ?, last_checked_at = datetime('now') WHERE id = ?").run(
      newStatus,
      conn.id
    );
    results.push({ id: conn.id, status: newStatus, expiresAt: conn.token_expires_at });
  }
  return results;
}

export async function syncPageCommentsFallback(workspaceId: string, pageId: string) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(pageId, workspaceId) as Record<string, any> | undefined;
  if (!page) throw new Error('Page not found');

  const token = assertPagePermissionAndToken(page, 'pages_read_user_content');
  const version = getGraphApiVersion();
  const postsUrl = `https://graph.facebook.com/${version}/${encodeURIComponent(page.meta_page_id)}/posts?fields=id,comments{id,from,message,created_time}&limit=5`;
  let resp: Response;
  try {
    resp = await fetch(postsUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new MetaOAuthError('META_API_UNAVAILABLE', 'Meta Graph API unavailable during comment sync.', {
      httpStatus: 503,
      recoverableAction: 'retry',
    });
  }

  const json = (await resp.json()) as {
    data?: Array<{
      id: string;
      comments?: { data?: Array<{ id: string; from?: { id?: string; name?: string }; message?: string; created_time?: string }> };
    }>;
    error?: { message?: string; code?: number; error_subcode?: number };
  };

  if (!resp.ok) {
    throw classifyMetaGraphError(resp.status, json.error);
  }

  let syncedComments = 0;
  for (const post of json.data ?? []) {
    for (const c of post.comments?.data ?? []) {
      const convId = generateId('cnv');
      db.prepare(
        `INSERT INTO conversations (id, workspace_id, page_id, meta_thread_id, participant_name)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(page_id, meta_thread_id) DO UPDATE SET last_message_at = datetime('now')`
      ).run(convId, workspaceId, page.id, post.id, c.from?.name || 'Facebook User');

      const convRow = db
        .prepare('SELECT id FROM conversations WHERE page_id = ? AND meta_thread_id = ?')
        .get(page.id, post.id) as { id: string };

      const commentId = generateId('cmt');
      const res = db
        .prepare(
          `INSERT OR IGNORE INTO comments (
            id, workspace_id, page_id, conversation_id, meta_comment_id, author_name, author_meta_id, message
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          commentId,
          workspaceId,
          page.id,
          convRow.id,
          c.id,
          c.from?.name || 'Facebook User',
          c.from?.id || null,
          c.message || ''
        );
      if (res.changes > 0) {
        syncedComments += 1;
      }
    }
  }

  db.prepare("UPDATE facebook_pages SET last_synced_at = datetime('now') WHERE id = ?").run(page.id);
  return { mode: 'LIVE_META', syncedComments };
}

/**
 * Poll the Messenger API for Page DM threads and store them in the unified
 * inbox (conversations + comments with channel='DM'). Requires the
 * pages_messaging permission on the Page token.
 */
export async function syncPageMessengerFallback(workspaceId: string, pageId: string) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(pageId, workspaceId) as Record<string, any> | undefined;
  if (!page) throw new Error('Page not found');

  const token = assertPagePermissionAndToken(page, 'pages_messaging');
  const version = getGraphApiVersion();
  const url =
    `https://graph.facebook.com/${version}/${encodeURIComponent(page.meta_page_id)}/conversations` +
    `?platform=messenger&fields=participants,messages.limit(25){message,from,created_time}&limit=25`;

  let resp: Response;
  try {
    resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    throw new MetaOAuthError('META_API_UNAVAILABLE', 'Meta Graph API unavailable during Messenger sync.', {
      httpStatus: 503,
      recoverableAction: 'retry',
    });
  }
  const json = (await resp.json()) as {
    data?: Array<{
      id: string;
      participants?: { data?: Array<{ id?: string; name?: string }> };
      messages?: { data?: Array<{ id?: string; message?: string; from?: { id?: string; name?: string }; created_time?: string }> };
    }>;
    error?: { message?: string; code?: number; error_subcode?: number };
  };
  if (!resp.ok) {
    // pages_messaging not granted yet — surface a clear message, don't fail hard
    if (json.error?.code === 10 || /permission/i.test(json.error?.message || '')) {
      return { mode: 'LIVE_META', syncedMessages: 0, skipped: 'pages_messaging permission not granted — reconnect Facebook to enable Messenger sync' };
    }
    throw classifyMetaGraphError(resp.status, json.error);
  }

  const pageMetaId = String(page.meta_page_id);
  let syncedMessages = 0;

  for (const thread of json.data ?? []) {
    const participant = (thread.participants?.data ?? []).find((p) => p.id && p.id !== pageMetaId);
    const psid = participant?.id ?? null;
    const threadKey = `dm_${thread.id}`;

    const convId = generateId('cnv');
    db.prepare(
      `INSERT INTO conversations (id, workspace_id, page_id, meta_thread_id, participant_name, participant_meta_id, last_message_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(page_id, meta_thread_id) DO UPDATE SET
         participant_name = excluded.participant_name,
         participant_meta_id = COALESCE(excluded.participant_meta_id, participant_meta_id),
         last_message_at = datetime('now')`
    ).run(
      convId,
      workspaceId,
      page.id,
      threadKey,
      participant?.name || 'Messenger User',
      psid
    );

    const convRow = db
      .prepare('SELECT id FROM conversations WHERE page_id = ? AND meta_thread_id = ?')
      .get(page.id, threadKey) as { id: string };

    for (const m of thread.messages?.data ?? []) {
      if (!m.id || !m.message) continue;
      const fromPage = m.from?.id === pageMetaId;
      const commentId = generateId('cmt');
      const res = db
        .prepare(
          `INSERT OR IGNORE INTO comments (
            id, workspace_id, page_id, conversation_id, meta_comment_id,
            author_name, author_meta_id, message, channel, needs_reply, received_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DM', ?, ?)`
        )
        .run(
          commentId,
          workspaceId,
          page.id,
          convRow.id,
          `dm_${m.id}`,
          fromPage ? 'Page (You)' : m.from?.name || 'Messenger User',
          m.from?.id || null,
          m.message,
          fromPage ? 0 : 1,
          m.created_time || new Date().toISOString()
        );
      if (res.changes > 0) syncedMessages += 1;
    }
  }

  db.prepare("UPDATE facebook_pages SET last_synced_at = datetime('now') WHERE id = ?").run(page.id);
  return { mode: 'LIVE_META', syncedMessages };
}

/**
 * Send a Messenger DM reply via the Send API.
 */
export async function sendMessengerReply(params: {
  pageId: string;
  recipientPsid: string;
  message: string;
}): Promise<{ metaReplyId: string | null }> {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ?')
    .get(params.pageId) as Record<string, any> | undefined;
  if (!page) throw new Error('Page not found');

  const token = assertPagePermissionAndToken(page, 'pages_messaging');
  const version = getGraphApiVersion();
  const formParams = new URLSearchParams();
  formParams.set('recipient', JSON.stringify({ id: params.recipientPsid }));
  formParams.set('message', JSON.stringify({ text: params.message }));

  let resp: Response;
  try {
    resp = await fetch(
      `https://graph.facebook.com/${version}/${encodeURIComponent(page.meta_page_id)}/messages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Bearer ${token}`,
        },
        body: formParams.toString(),
      }
    );
  } catch {
    throw new MetaOAuthError('META_API_UNAVAILABLE', 'Network failure while sending Messenger reply.', {
      httpStatus: 503,
      recoverableAction: 'retry',
    });
  }
  const data = (await resp.json()) as {
    message_id?: string;
    error?: { message?: string; code?: number; error_subcode?: number };
  };
  if (!resp.ok) {
    throw classifyMetaGraphError(resp.status, data.error);
  }
  return { metaReplyId: data.message_id ?? null };
}

export async function importPageHistoricalPosts(workspaceId: string, pageId: string) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(pageId, workspaceId) as Record<string, any> | undefined;
  if (!page) throw new MetaOAuthError('OAUTH_ERROR', 'Page not found', { httpStatus: 404 });

  db.prepare(
    `INSERT INTO page_import_sync_states (page_id, workspace_id, sync_status, last_synced_at)
     VALUES (?, ?, 'IMPORTING', datetime('now'))
     ON CONFLICT(page_id) DO UPDATE SET sync_status = 'IMPORTING', last_error = '', updated_at = datetime('now')`
  ).run(page.id, workspaceId);

  const token = assertPagePermissionAndToken(page, 'pages_read_engagement');
  const version = getGraphApiVersion();
  let nextUrl: string | null =
    `https://graph.facebook.com/${version}/${encodeURIComponent(page.meta_page_id)}/posts?fields=id,message,story,permalink_url,created_time,updated_time,attachments,reactions.summary(true),comments.summary(true),shares&limit=100`;

  let totalImported = 0;
  let hops = 0;
  const MAX_HOPS = 10;

  try {
    while (nextUrl && hops < MAX_HOPS) {
      hops++;
      const parsed = new URL(nextUrl);
      parsed.searchParams.delete('access_token');
      const resp = await fetch(parsed.toString(), {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await resp.json()) as {
        data?: Array<any>;
        paging?: { next?: string };
        error?: { message?: string; code?: number };
      };
      if (!resp.ok) {
        throw classifyMetaGraphError(resp.status, json.error);
      }

      for (const item of json.data ?? []) {
        const metaPostId = String(item.id);
        const message = String(item.message || item.story || '');
        const permalink = item.permalink_url || `https://www.facebook.com/${metaPostId}`;
        const postType = item.story ? 'story' : item.attachments ? 'media' : 'status';
        const likes = Number(item.reactions?.summary?.total_count || 0);
        const commentsCount = Number(item.comments?.summary?.total_count || 0);
        const shares = Number(item.shares?.count || 0);
        const createdTime = item.created_time || new Date().toISOString();
        const updatedTime = item.updated_time || null;

        db.prepare(
          `INSERT INTO facebook_page_historical_posts (
            id, workspace_id, page_id, meta_post_id, message, story, permalink_url, post_type,
            likes_count, comments_count, shares_count, created_time, updated_time
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(page_id, meta_post_id) DO UPDATE SET
            message = excluded.message,
            likes_count = excluded.likes_count,
            comments_count = excluded.comments_count,
            shares_count = excluded.shares_count,
            updated_time = excluded.updated_time`
        ).run(
          generateId('hist'),
          workspaceId,
          page.id,
          metaPostId,
          message,
          item.story || null,
          permalink,
          postType,
          likes,
          commentsCount,
          shares,
          createdTime,
          updatedTime
        );
        totalImported++;
      }

      nextUrl = json.paging?.next || null;
    }

    db.prepare(
      `UPDATE page_import_sync_states
       SET sync_status = 'COMPLETED', total_imported = ?, last_error = '', last_synced_at = datetime('now'), updated_at = datetime('now')
       WHERE page_id = ?`
    ).run(totalImported, page.id);

    return { mode: 'LIVE_META', importedCount: totalImported };
  } catch (err: any) {
    db.prepare(
      `UPDATE page_import_sync_states
       SET sync_status = 'FAILED', last_error = ?, updated_at = datetime('now')
       WHERE page_id = ?`
    ).run(err.message, page.id);
    throw err;
  }
}
