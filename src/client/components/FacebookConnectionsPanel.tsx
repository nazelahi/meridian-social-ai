import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Layers,
  Power,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unplug,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { MetaConnectionDTO } from '../../shared/types.ts';
import { FacebookPageSelectorModal } from './FacebookPageSelectorModal.tsx';
import { isTauri, openExternalLink } from '../adapters/platformAdapter.ts';
import {
  consumePendingMetaOAuthResult,
  META_OAUTH_PAYLOAD_EVENT,
} from '../metaOAuthBridge.ts';

interface FacebookConnectionsPanelProps {
  api: ApiClient;
  statusData: any;
  onReloadStatus: () => Promise<void>;
  onRefreshPages: () => Promise<void>;
}

const FacebookGlyph: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06c0 5.02 3.66 9.18 8.44 9.94v-7.03H7.9v-2.91h2.54V9.84c0-2.52 1.49-3.91 3.78-3.91 1.1 0 2.24.2 2.24.2v2.47h-1.26c-1.24 0-1.63.77-1.63 1.57v1.89h2.77l-.44 2.91h-2.33V22c4.78-.76 8.44-4.92 8.44-9.94z" />
  </svg>
);

export const FacebookConnectionsPanel: React.FC<FacebookConnectionsPanelProps> = ({
  api,
  statusData,
  onReloadStatus,
  onRefreshPages,
}) => {
  const [banner, setBanner] = useState<{
    tone: 'success' | 'warning' | 'error' | 'info';
    text: string;
    code?: string;
    recoverableAction?: string;
  } | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [includeBusiness, setIncludeBusiness] = useState(false);
  const [selectorConnId, setSelectorConnId] = useState<string | null>(null);
  const [confirmDisconnectConnId, setConfirmDisconnectConnId] = useState<string | null>(null);
  const [busyPageId, setBusyPageId] = useState<string | null>(null);

  const cfg = statusData?.config ?? {};
  const connections: MetaConnectionDTO[] = statusData?.connections ?? [];
  const liveConnections = connections.filter((c) => c.status !== 'DISCONNECTED');
  const scopeCoverage = statusData?.scopeCoverage;
  const unavailableFeatures: Array<{ featureId: string; label: string; missingScopes: string[] }> =
    scopeCoverage?.unavailableFeatures ?? [];
  const coreFeaturesUnavailable = unavailableFeatures.filter(
    (f) => f.featureId !== 'business_portfolio'
  );

  useEffect(() => {
    const handleOAuthPayload = (data: any) => {
      if (data?.type === 'META_OAUTH_SUCCESS') {
        const discovered = Number(data.pagesDiscovered || 0);
        const declined: string[] = Array.isArray(data.declinedScopes) ? data.declinedScopes : [];
        if (discovered === 0) {
          setBanner({
            tone: 'warning',
            code: 'NO_ELIGIBLE_PAGES',
            recoverableAction: 'reauthorize',
            text: `Signed in as ${data.metaUserName || 'Facebook User'}, but Meta returned 0 eligible Pages. Ensure you manage a Page and granted pages_show_list.`,
          });
        } else if (declined.length > 0) {
          setBanner({
            tone: 'warning',
            code: 'MISSING_PERMISSIONS',
            recoverableAction: 'reauthorize',
            text: `Connected ${data.metaUserName}. Some permissions were declined (${declined.join(', ')}). Select your Pages below.`,
          });
        } else {
          setBanner({
            tone: 'success',
            text: `Authenticated as ${data.metaUserName}. Discovered ${discovered} Page(s) — select which Pages to connect.`,
          });
        }
        void onReloadStatus();
        void onRefreshPages();
        if (data.connectionId) {
          setSelectorConnId(String(data.connectionId));
        }
      } else if (data?.type === 'META_OAUTH_ERROR') {
        setBanner({
          tone: data.code === 'USER_CANCELLED' ? 'info' : 'error',
          code: data.code,
          recoverableAction: data.recoverableAction,
          text: data.error || 'Facebook authorization could not be completed.',
        });
      }
    };

    // Web flow: popup posts the result back to this window.
    const handleMessage = (event: MessageEvent) => {
      const originAllowed =
        event.origin === window.location.origin ||
        event.origin.endsWith('.run.app') ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(event.origin);
      if (!originAllowed) return;
      handleOAuthPayload(event.data);
    };

    // Desktop flow: App.tsx decodes meridian://meta-oauth deep links globally
    // and republishes them here as a normalized payload event — this panel may
    // mount after the deep link arrived, so also drain any buffered result.
    const handlePayloadEvent = (event: Event) => {
      handleOAuthPayload((event as CustomEvent).detail);
    };

    window.addEventListener('message', handleMessage);
    window.addEventListener(META_OAUTH_PAYLOAD_EVENT, handlePayloadEvent);
    const pending = consumePendingMetaOAuthResult();
    if (pending) handleOAuthPayload(pending);
    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener(META_OAUTH_PAYLOAD_EVENT, handlePayloadEvent);
    };
  }, []);

  const launchFacebookOAuth = async (options?: {
    authType?: 'standard' | 'rerequest';
    reconnectConnectionId?: string;
    includeBusinessManagement?: boolean;
    preferClassicAuth?: boolean;
  }) => {
    setBanner(null);
    setConnecting(true);
    try {
      const res = await api.post<{ url: string }>('/api/integrations/meta/auth-url', {
        authType: options?.authType || 'standard',
        reconnectConnectionId: options?.reconnectConnectionId,
        includeBusinessManagement: options?.includeBusinessManagement ?? includeBusiness,
        preferClassicAuth: options?.preferClassicAuth ?? false,
      });
      if (isTauri()) {
        // Desktop: hand off to the system browser; the localhost callback page
        // deep-links the result back into this app via meridian://.
        await openExternalLink(res.url);
      } else {
        const popup = window.open(res.url, 'meta_oauth_popup', 'width=660,height=760');
        if (!popup) {
          setBanner({
            tone: 'warning',
            text: 'Popup window was blocked by your browser. Allow popups for this site and click Continue with Facebook again.',
          });
        }
      }
    } catch (err: any) {
      setBanner({
        tone: err?.code === 'APP_NOT_CONFIGURED' ? 'warning' : 'error',
        code: err?.code,
        text: err?.message || 'Unable to start Facebook Login.',
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnectAccount = async (connectionId: string) => {
    try {
      await api.del(`/api/integrations/meta/connections/${encodeURIComponent(connectionId)}`);
      setConfirmDisconnectConnId(null);
      setBanner({
        tone: 'info',
        text: 'Facebook account disconnected from this workspace. Your Facebook Pages on Meta were not deleted.',
      });
      await onReloadStatus();
      await onRefreshPages();
    } catch (err: any) {
      setBanner({ tone: 'error', text: err?.message || 'Failed to disconnect Facebook account.' });
    }
  };

  const handleTogglePageEnabled = async (pageId: string, nextEnabled: boolean) => {
    setBusyPageId(pageId);
    try {
      await api.patch(`/api/pages/${encodeURIComponent(pageId)}`, { isEnabled: nextEnabled });
      await onReloadStatus();
      await onRefreshPages();
    } catch (err: any) {
      setBanner({ tone: 'error', text: err?.message || 'Failed to update Page state.' });
    } finally {
      setBusyPageId(null);
    }
  };

  const handleSyncPageMeta = async (pageId: string) => {
    setBusyPageId(pageId);
    setBanner(null);
    try {
      const res = await api.post<{ pageName?: string; mode: string }>(
        `/api/pages/${encodeURIComponent(pageId)}/sync-meta`
      );
      setBanner({
        tone: 'success',
        text: `Refreshed Page metadata and permissions${res.pageName ? ` for ${res.pageName}` : ''}.`,
      });
      await onReloadStatus();
      await onRefreshPages();
    } catch (err: any) {
      setBanner({
        tone: 'error',
        code: err?.code,
        recoverableAction: err?.recoverableAction,
        text: err?.message || 'Failed to refresh Page details from Meta.',
      });
    } finally {
      setBusyPageId(null);
    }
  };

  const handleDisconnectPage = async (pageId: string, pageName: string) => {
    setBusyPageId(pageId);
    try {
      await api.post(`/api/pages/${encodeURIComponent(pageId)}/disconnect`);
      setBanner({
        tone: 'info',
        text: `"${pageName}" was safely disconnected from the app without modifying your Facebook Page.`,
      });
      await onReloadStatus();
      await onRefreshPages();
    } catch (err: any) {
      setBanner({ tone: 'error', text: err?.message || 'Failed to disconnect Page.' });
    } finally {
      setBusyPageId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Admin Config Notice when platform env vars are missing — NO user-facing App ID/Secret form */}
      {statusData && !cfg.configured && (
        <div className="px-4 py-3.5 rounded-xl banner-warning text-xs flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Platform Meta App Configuration Required</div>
              <div className="mt-0.5 opacity-95">
                Live Facebook Login requires platform environment variables{' '}
                <span className="font-mono">{(cfg.missingVars || ['META_APP_ID', 'META_APP_SECRET']).join(', ')}</span>{' '}
                configured on the server. End users never enter App IDs or Secrets manually.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Scope coverage notice: granted permissions don't cover all features */}
      {liveConnections.length > 0 && coreFeaturesUnavailable.length > 0 && (
        <div className="px-4 py-3.5 rounded-xl banner-warning text-xs flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Some features are unavailable due to missing Facebook permissions</div>
              <div className="mt-1 opacity-95">
                {coreFeaturesUnavailable.map((f) => f.label).join(', ')} — missing scopes:{' '}
                <span className="font-mono">
                  {Array.from(new Set(coreFeaturesUnavailable.flatMap((f) => f.missingScopes))).join(', ')}
                </span>
                . Reauthorize with Facebook to grant the full permission set.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void launchFacebookOAuth({ authType: 'rerequest' })}
            className="btn-accent-subtle px-3 py-1 rounded-lg font-medium cursor-pointer shrink-0"
          >
            Reauthorize Permissions
          </button>
        </div>
      )}

      {banner && (
        <div
          className={`px-4 py-3 rounded-xl text-xs flex flex-wrap items-center justify-between gap-3 ${
            banner.tone === 'error'
              ? 'banner-error'
              : banner.tone === 'warning'
                ? 'banner-warning'
                : banner.tone === 'success'
                  ? 'banner-success'
                  : 'banner-info'
          }`}
        >
          <span>{banner.text}</span>
          {banner.recoverableAction === 'reauthorize' && (
            <button
              type="button"
              onClick={() => void launchFacebookOAuth({ authType: 'rerequest' })}
              className="btn-accent-subtle px-3 py-1 rounded-lg font-medium cursor-pointer shrink-0"
            >
              Reauthorize Permissions
            </button>
          )}
          {banner.recoverableAction === 'reconnect' && (
            <button
              type="button"
              onClick={() => void launchFacebookOAuth({ authType: 'standard' })}
              className="btn-primary px-3 py-1 rounded-lg font-medium cursor-pointer shrink-0"
            >
              Reconnect Facebook
            </button>
          )}
        </div>
      )}

      {/* Primary One-Click Facebook Connection Card */}
      <div className="surface-card rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-[#1877F2] text-white flex items-center justify-center shrink-0 shadow-sm">
            <FacebookGlyph className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                {liveConnections.length > 0 ? 'Facebook Accounts & Connected Pages' : 'Connect Your Facebook Pages'}
              </h2>
              {cfg.loginForBusinessEnabled && (
                <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[var(--bg-inset)] text-[var(--accent-cyan)] border border-[var(--border-default)]">
                  Facebook Login for Business
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--text-muted)] max-w-xl leading-relaxed">
              Sign in once with official Meta OAuth to authorize your Facebook Pages, sync insights and feeds, publish posts, and manage comment replies automatically.
            </p>
            <label className="inline-flex items-center gap-2 pt-1 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeBusiness}
                onChange={(e) => setIncludeBusiness(e.target.checked)}
                className="accent-[var(--accent-cyan)] rounded"
              />
              <span>Include Business Portfolio access (<span className="font-mono">business_management</span>) for Business Manager Pages</span>
            </label>
          </div>
        </div>

        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <button
            type="button"
            disabled={connecting}
            onClick={() => void launchFacebookOAuth({ authType: 'standard' })}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-[#1877F2] hover:bg-[#166FE5] text-white transition-colors cursor-pointer disabled:opacity-50"
          >
            <FacebookGlyph className="w-4 h-4" />
            <span>{connecting ? 'Opening Facebook...' : 'Continue with Facebook'}</span>
          </button>
          {cfg.loginForBusinessEnabled && liveConnections.length === 0 && (
            <button
              type="button"
              disabled={connecting}
              onClick={() => void launchFacebookOAuth({ authType: 'standard', preferClassicAuth: true })}
              className="text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-cyan)] underline underline-offset-2 cursor-pointer disabled:opacity-50"
              title="Bypass the Facebook Login for Business configuration and use the standard permission dialog"
            >
              Having trouble? Try standard Facebook Login
            </button>
          )}
        </div>
      </div>

      {/* Connected Accounts & Per-Page Controls */}
      {connections.length > 0 && (
        <div className="space-y-4">
          {connections.map((conn) => {
            const isHealthy = conn.status === 'ACTIVE';
            return (
              <div key={conn.id} className="surface-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    {conn.profilePictureUrl ? (
                      <img
                        src={conn.profilePictureUrl}
                        alt={conn.metaUserName}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-full object-cover border border-[var(--border-strong)] shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-full bg-[var(--bg-inset)] border border-[var(--border-strong)] flex items-center justify-center text-xs font-semibold text-[var(--accent-cyan)] shrink-0">
                        {conn.metaUserName.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--text-primary)]">{conn.metaUserName}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-mono font-medium ${
                            isHealthy
                              ? 'bg-[var(--status-success-bg)] text-[var(--status-success-text)]'
                              : conn.status === 'DISCONNECTED'
                                ? 'bg-[var(--bg-inset)] text-[var(--text-muted)]'
                                : 'bg-[var(--status-warning-bg)] text-[var(--status-warning-text)]'
                          }`}
                        >
                          {conn.status}
                        </span>
                        {!conn.isOwnedByCurrentUser && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[var(--bg-inset)] text-[var(--text-muted)]">
                            Workspace Teammate
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--text-muted)] mt-0.5">
                        {conn.connectedPagesCount} connected Page(s)
                        {conn.discoveredPagesCount > 0 ? ` · ${conn.discoveredPagesCount} authorized` : ''}
                        {conn.lastCheckedAt ? ` · Last verified ${new Date(conn.lastCheckedAt).toLocaleString()}` : ''}
                      </div>
                      {conn.grantedScopes.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 mt-1.5">
                          <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-teal-hover)] mr-0.5" />
                          {conn.grantedScopes.map((sc) => (
                            <span
                              key={sc}
                              className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[var(--bg-inset)] text-[var(--accent-cyan)] border border-[var(--border-subtle)]"
                            >
                              {sc}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {conn.status !== 'DISCONNECTED' && (
                        <button
                          type="button"
                          onClick={() => setSelectorConnId(conn.id)}
                          className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                        >
                          <Layers className="w-3.5 h-3.5" />
                          <span>Select Pages</span>
                        </button>
                      )}
                      {conn.declinedScopes.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            void launchFacebookOAuth({ authType: 'rerequest', reconnectConnectionId: conn.id })
                          }
                          className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-warning-text)]" />
                          <span>Reauthorize Permissions</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void launchFacebookOAuth({ authType: 'standard', reconnectConnectionId: conn.id })
                        }
                        className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Reconnect</span>
                      </button>

                      {conn.status !== 'DISCONNECTED' &&
                        (confirmDisconnectConnId === conn.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDisconnectAccount(conn.id)}
                              className="px-2.5 py-1.5 rounded-lg text-xs bg-[var(--status-error-bg)] text-[var(--status-error-text)] font-medium cursor-pointer"
                            >
                              Confirm Disconnect
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDisconnectConnId(null)}
                              className="btn-secondary px-2 py-1.5 rounded-lg text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDisconnectConnId(conn.id)}
                            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-[var(--status-error-text)] cursor-pointer"
                          >
                            <Unplug className="w-3.5 h-3.5" />
                            <span>Disconnect</span>
                          </button>
                        ))}
                    </div>
                </div>

                {/* Connected Pages List */}
                {conn.connectedPages.length > 0 && (
                  <div className="border-t border-[var(--border-subtle)] pt-3.5 space-y-2">
                    <div className="text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider">
                      Connected Pages ({conn.connectedPages.length})
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)]">
                      {conn.connectedPages.map((pg) => (
                        <div key={pg.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div className="flex items-center gap-3 min-w-0">
                            {pg.pictureUrl ? (
                              <img
                                src={pg.pictureUrl}
                                alt={pg.pageName}
                                referrerPolicy="no-referrer"
                                className="w-8 h-8 rounded-lg object-cover border border-[var(--border-default)] shrink-0"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-default)] flex items-center justify-center text-[11px] font-semibold text-[var(--accent-cyan)] shrink-0">
                                {pg.pageName.slice(0, 2).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-[var(--text-primary)] truncate">{pg.pageName}</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                                    pg.connectionStatus === 'DISCONNECTED'
                                      ? 'bg-[var(--bg-inset)] text-[var(--text-muted)]'
                                      : pg.connectionStatus === 'PERMISSION_WARNING' || pg.connectionStatus === 'TOKEN_EXPIRED'
                                        ? 'bg-[var(--status-warning-bg)] text-[var(--status-warning-text)]'
                                        : 'bg-[var(--status-success-bg)] text-[var(--status-success-text)]'
                                  }`}
                                >
                                  {pg.connectionStatus}
                                </span>
                                {!pg.isEnabled && pg.connectionStatus !== 'DISCONNECTED' && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--bg-inset)] text-[var(--text-muted)]">
                                    Disabled in App
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[var(--text-muted)]">
                                {pg.category} · ID {pg.metaPageId} · {pg.followersCount.toLocaleString()} followers
                                {pg.lastSyncedAt ? ` · Synced ${new Date(pg.lastSyncedAt).toLocaleDateString()}` : ''}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {pg.connectionStatus !== 'DISCONNECTED' && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyPageId === pg.id}
                                  onClick={() => void handleTogglePageEnabled(pg.id, !pg.isEnabled)}
                                  className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] cursor-pointer"
                                >
                                  <Power className="w-3 h-3" />
                                  <span>{pg.isEnabled ? 'Disable' : 'Enable'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyPageId === pg.id}
                                  onClick={() => void handleSyncPageMeta(pg.id)}
                                  className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] cursor-pointer"
                                >
                                  <RefreshCw className={`w-3 h-3 ${busyPageId === pg.id ? 'animate-spin' : ''}`} />
                                  <span>Refresh</span>
                                </button>
                                {pg.missingScopes.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void launchFacebookOAuth({ authType: 'rerequest', reconnectConnectionId: conn.id })
                                    }
                                    className="btn-accent-subtle px-2.5 py-1 rounded text-[11px] cursor-pointer"
                                  >
                                    Reauthorize
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={busyPageId === pg.id}
                                  onClick={() => void handleDisconnectPage(pg.id, pg.pageName)}
                                  className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] text-[var(--status-error-text)] cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Remove</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {selectorConnId && (
        <FacebookPageSelectorModal
          api={api}
          connectionId={selectorConnId}
          onClose={() => setSelectorConnId(null)}
          onConnected={async (count) => {
            setSelectorConnId(null);
            setBanner({
              tone: 'success',
              text: `Connected ${count} Facebook Page(s) to this workspace.`,
            });
            await onReloadStatus();
            await onRefreshPages();
          }}
          onReauthorize={async (connId, withBiz) => {
            setSelectorConnId(null);
            await launchFacebookOAuth({
              authType: 'rerequest',
              reconnectConnectionId: connId,
              includeBusinessManagement: Boolean(withBiz),
            });
          }}
        />
      )}
    </div>
  );
};
