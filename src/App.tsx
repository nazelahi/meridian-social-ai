import React, { useEffect, useMemo, useState } from 'react';
import {
  Menu,
  X,
  Bell,
  RefreshCw,
  KeyRound,
} from 'lucide-react';
import { AuthGate, AuthSession } from './client/components/AuthGate.tsx';
import { Sidebar, NAV_ITEMS } from './client/components/Sidebar.tsx';
import { createApiClient } from './client/api.ts';
import { DashboardView, PagesView, PageSummary } from './client/views/DashboardAndPages.tsx';
import { ContentStudioView, ResearchView, TrendingNewsView } from './client/views/ResearchAndStudio.tsx';
import { CalendarView, PublishingQueueView } from './client/views/PublishingViews.tsx';
import { CommunityInboxView, LeadCenterView } from './client/views/CommunityAndLeads.tsx';
import { DirectorView } from './client/views/DirectorView.tsx';
import { GrowthAndLabView } from './client/views/GrowthAndLabView.tsx';
import {
  AnalyticsView,
  AudienceIntelligenceCard,
  AutomationView,
  AutomationHealthCard,
  BackupManagerCard,
  DailyBriefingCard,
  GrowthForecastCard,
  IntegrationsView,
  MacOSBackgroundCard,
  SettingsView,
  SocialListeningCard,
  StrategyView,
} from './client/views/AnalyticsStrategyAutomation.tsx';
import { NavSection } from './shared/types.ts';
import { Header } from './client/components/Header.tsx';
import { ActivityCenterCard } from './client/components/ActivityCenterCard.tsx';
import { getPlatformInfo, localOfflineCache } from './client/adapters/platformAdapter.ts';
import { resolveApiUrl } from './client/apiBase.ts';
import { decodeMetaOAuthDeepLink, publishMetaOAuthResult } from './client/metaOAuthBridge.ts';

function readSidebarPreference(userId?: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (userId) {
      const userVal = window.localStorage.getItem(`meridian.sidebar.collapsed.${userId}`);
      if (userVal !== null) return userVal === 'true';
    }
    const fallbackVal = window.localStorage.getItem('meridian.sidebar.collapsed');
    return fallbackVal === 'true';
  } catch {
    return false;
  }
}

function writeSidebarPreference(collapsed: boolean, userId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const val = collapsed ? 'true' : 'false';
    window.localStorage.setItem('meridian.sidebar.collapsed', val);
    if (userId) {
      window.localStorage.setItem(`meridian.sidebar.collapsed.${userId}`, val);
    }
  } catch {
    // ignore storage quota errors
  }
}

const SESSION_STORAGE_KEY = 'meridian.session';

function inQuietHours(prefs: { quietHoursStart: string | null; quietHoursEnd: string | null } | null): boolean {
  if (!prefs?.quietHoursStart || !prefs?.quietHoursEnd) return false;
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = prefs.quietHoursStart.split(':').map(Number);
  const [eh, em] = prefs.quietHoursEnd.split(':').map(Number);
  const start = sh * 60 + sm;
  const end = eh * 60 + em;
  if (start === end) return false;
  // Overnight window (e.g. 22:00 → 07:00) wraps past midnight.
  return start < end ? cur >= start && cur < end : cur >= start || cur < end;
}

function loadStoredSession(): AuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed?.token || !parsed?.user?.id || !parsed?.workspace?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

function persistSession(session: AuthSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (session) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(() => loadStoredSession());
  const [needsBootstrap, setNeedsBootstrap] = useState<boolean | null>(null);
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => readSidebarPreference());

  const [pages, setPages] = useState<PageSummary[]>([]);
  const [selectedPageId, setSelectedPageIdState] = useState<string>(() => {
    try {
      return window.localStorage.getItem('meridian.selectedPage') || 'all';
    } catch {
      return 'all';
    }
  });
  const setSelectedPageId = (id: string) => {
    setSelectedPageIdState(id);
    try {
      window.localStorage.setItem('meridian.selectedPage', id);
    } catch {}
  };
  const [selectedTopicForStudio, setSelectedTopicForStudio] = useState<Record<string, any> | null>(null);
  const [studioContext, setStudioContext] = useState<{
    mode: 'ai' | 'custom' | 'scheduled';
    contentId: string | null;
    key: number;
  }>({ mode: 'custom', contentId: null, key: 0 });

  const openStudio = (opts?: {
    mode?: 'ai' | 'custom' | 'scheduled';
    contentId?: string | null;
    clearTopic?: boolean;
  }) => {
    if (opts?.clearTopic || opts?.contentId) {
      setSelectedTopicForStudio(null);
    }
    setStudioContext((prev) => ({
      mode: opts?.mode ?? (opts?.contentId ? 'custom' : 'custom'),
      contentId: opts?.contentId ?? null,
      key: prev.key + 1,
    }));
    setActiveNav('studio');
  };

  const [workspaceMeta, setWorkspaceMeta] = useState<any>(null);
  const [aiStatus, setAiStatus] = useState<{
    hasUsableKey: boolean;
    effectiveScope: string | null;
    effectiveModel: string;
    effectiveStatus: string;
    requireWorkspaceKey: boolean;
  } | null>(null);
  const [localAiStatus, setLocalAiStatus] = useState<{
    enabled: boolean;
    mode: 'selected' | 'primary';
    available: boolean;
  } | null>(null);
  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState(false);
  const [proactiveAlerts, setProactiveAlerts] = useState<Array<Record<string, any>>>([]);
  const [openAlertCount, setOpenAlertCount] = useState(0);
  const [scanningAlerts, setScanningAlerts] = useState(false);
  const [platformInfo] = useState(() => getPlatformInfo());
  const [isOnline, setIsOnline] = useState(() => localOfflineCache.isOnline());
  const [toasts, setToasts] = useState<Array<{ id: number; kind: 'error' | 'info'; title: string; body?: string }>>([]);
  const [macosPrefs, setMacosPrefs] = useState<{
    nativeNotifications: boolean;
    quietHoursStart: string | null;
    quietHoursEnd: string | null;
  } | null>(null);
  const pendingNavView = React.useRef<string | null>(null);

  const pushToast = (kind: 'error' | 'info', title: string, body?: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-4), { id, kind, title, body }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), kind === 'error' ? 8000 : 5000);
  };

  useEffect(() => {
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const message =
        reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : 'Unexpected error';
      pushToast('error', 'Action failed', message);
    };
    const onInAppAlert = (event: Event) => {
      const detail = (event as CustomEvent).detail as { title?: string; body?: string; view?: string } | undefined;
      pushToast('info', detail?.title || 'Notification', detail?.body);
      // Native macOS notification mirror (desktop only, user-enabled, quiet-hours aware)
      if (platformInfo.isDesktop && macosPrefs?.nativeNotifications !== false && !inQuietHours(macosPrefs)) {
        pendingNavView.current = detail?.view || null;
        void (async () => {
          try {
            const { isPermissionGranted, requestPermission, sendNotification } = await import(
              '@tauri-apps/plugin-notification'
            );
            let granted = await isPermissionGranted();
            if (!granted) granted = (await requestPermission()) === 'granted';
            if (granted) {
              sendNotification({
                title: detail?.title || 'Meridian Social AI',
                body: detail?.body || '',
              });
            }
          } catch { /* notifications are best-effort */ }
        })();
      }
    };
    const onTrayNavigate = (event: Event) => {
      const view = (event as CustomEvent).detail as string | undefined;
      if (view) setActiveNav(view as NavSection);
    };
    // Notification click → focus window + deep-navigate to the originating view
    let unlistenAction: { unregister: () => void } | undefined;
    if (platformInfo.isDesktop) {
      void (async () => {
        try {
          const { onAction } = await import('@tauri-apps/plugin-notification');
          unlistenAction = await onAction(() => {
            const view = pendingNavView.current;
            pendingNavView.current = null;
            void (async () => {
              try {
                const { getCurrentWindow } = await import('@tauri-apps/api/window');
                await getCurrentWindow().show();
                await getCurrentWindow().setFocus();
              } catch { /* best-effort */ }
              if (view) window.dispatchEvent(new CustomEvent('meridian:navigate', { detail: view }));
            })();
          });
        } catch { /* click handling is best-effort */ }
      })();
    }

    window.addEventListener('unhandledrejection', onRejection);
    window.addEventListener('meridian:inapp-alert', onInAppAlert);
    window.addEventListener('meridian:navigate', onTrayNavigate);
    return () => {
      unlistenAction?.unregister();
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('meridian:inapp-alert', onInAppAlert);
      window.removeEventListener('meridian:navigate', onTrayNavigate);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platformInfo.isDesktop, macosPrefs]);

  useEffect(() => {
    document.documentElement.classList.add('ui-compact');
    document.documentElement.setAttribute('data-density', 'compact');
    return localOfflineCache.onNetworkChange((online) => setIsOnline(online));
  }, []);

  // Load macOS notification prefs (native notifications + quiet hours)
  useEffect(() => {
    if (!platformInfo.isDesktop) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(resolveApiUrl('/api/settings/macos'));
        if (res.ok && !cancelled) setMacosPrefs(await res.json());
      } catch { /* prefs are best-effort */ }
    })();
    return () => { cancelled = true; };
  }, [platformInfo.isDesktop, workspaceMeta?.id]);

  useEffect(() => {
    fetch(resolveApiUrl('/api/auth/bootstrap-status'))
      .then((r) => r.json())
      .then((d) => setNeedsBootstrap(Boolean(d.needsBootstrap)))
      .catch(() => setNeedsBootstrap(false));
  }, []);

  useEffect(() => {
    if (session?.user?.id) {
      setSidebarCollapsed(readSidebarPreference(session.user.id));
    }
  }, [session?.user?.id]);

  const handleToggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      writeSidebarPreference(next, session?.user?.id);
      return next;
    });
  };

  const api = useMemo(
    () =>
      createApiClient(
        () => session?.token ?? null,
        () => {
          persistSession(null);
          setSession(null);
        }
      ),
    [session?.token]
  );

  const refreshProactiveAlerts = async () => {
    if (!session) return;
    try {
      const res = await api.get<{ notifications: Array<Record<string, any>>; openCount: number }>(
        '/api/notifications/proactive'
      );
      setProactiveAlerts(res.notifications);
      setOpenAlertCount(res.openCount);
    } catch {
      // keep UI responsive
    }
  };

  const fetchLocalAiStatus = async () => {
    if (!session) return;
    try {
      const res = await api.get<{
        enabled: boolean;
        mode: 'selected' | 'primary';
        appleIntelligence: { available: boolean };
      }>('/api/settings/local-ai');
      setLocalAiStatus({
        enabled: res.enabled,
        mode: res.mode,
        available: Boolean(res.appleIntelligence?.available),
      });
    } catch {
      // non-critical status indicator
    }
  };

  const refreshPagesAndWorkspace = async () => {
    if (!session) return;
    const [pagesRes, meRes] = await Promise.all([
      api.get<{ pages: PageSummary[] }>('/api/pages'),
      api.get<{ workspace: any; aiStatus?: any }>('/api/auth/me'),
    ]);
    setPages(pagesRes.pages);
    setSelectedPageIdState((cur) => {
      if (cur !== 'all' && !pagesRes.pages.some((p) => p.id === cur)) {
        try { window.localStorage.removeItem('meridian.selectedPage'); } catch {}
        return 'all';
      }
      return cur;
    });
    setWorkspaceMeta(meRes.workspace);
    if (meRes.aiStatus) setAiStatus(meRes.aiStatus);
    // Start-in-background: launched via login item / tray — keep window hidden
    if (platformInfo.isDesktop && meRes.workspace?.start_in_background) {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        await getCurrentWindow().hide();
      } catch { /* web or unsupported */ }
    }
    await refreshProactiveAlerts();
    await fetchLocalAiStatus();
  };

  useEffect(() => {
    if (session) {
      void refreshPagesAndWorkspace();
    }
  }, [session]);

  // Desktop OAuth return path: Tauri injects meridian:// deep links as DOM
  // events. Buffer the result globally (the Integrations panel may not be
  // mounted), refresh workspace data, and jump to the Integration Center.
  useEffect(() => {
    if (!session) return;
    const processDeepLinkUrl = (url: string) => {
      const payload = decodeMetaOAuthDeepLink(url);
      if (!payload) return;
      publishMetaOAuthResult(payload);
      void refreshPagesAndWorkspace();
      setActiveNav('integrations');
      setMobileMenuOpen(false);
    };
    const onDeepLink = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (typeof detail === 'string') processDeepLinkUrl(detail);
    };
    window.addEventListener('meridian:deep-link', onDeepLink);

    // Cold start: links that launched the app arrived before the webview was
    // ready — drain the natively buffered queue once.
    const internals = (window as any).__TAURI_INTERNALS__;
    if (internals?.invoke) {
      void internals
        .invoke('take_pending_deep_links')
        .then((urls: unknown) => {
          if (Array.isArray(urls)) urls.forEach((u) => typeof u === 'string' && processDeepLinkUrl(u));
        })
        .catch(() => {});
    }

    return () => window.removeEventListener('meridian:deep-link', onDeepLink);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  if (needsBootstrap === null) {
    return (
      <div className="min-h-screen bg-[var(--bg-app)] flex items-center justify-center text-sm text-[var(--text-secondary)]">
        Loading Meridian Social AI...
      </div>
    );
  }

  if (!session) {
    return (
      <AuthGate
        needsBootstrap={needsBootstrap}
        onAuthenticated={(auth) => {
          setNeedsBootstrap(false);
          setSession(auth);
          persistSession(auth);
        }}
      />
    );
  }

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeNav);

  return (
    <div className="min-h-screen w-full max-w-full bg-[var(--bg-app)] text-[var(--text-primary)] flex overflow-x-clip">
      <Sidebar
        activeNav={activeNav}
        onSelectNav={setActiveNav}
        collapsed={sidebarCollapsed}
        onToggleCollapse={handleToggleSidebar}
        mobileMenuOpen={mobileMenuOpen}
        onCloseMobileMenu={() => setMobileMenuOpen(false)}
        user={session.user}
        role={session.workspace.role}
        onSignOut={() => {
          persistSession(null);
          setSession(null);
        }}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 w-full max-w-full overflow-x-clip">
        <Header
          workspaceName={workspaceMeta?.name || session.workspace.name}
          activeNavLabel={activeNav === 'settings' ? 'Settings' : activeNavMeta?.label || 'Dashboard'}
          pages={pages}
          selectedPageId={selectedPageId}
          onSelectPageId={setSelectedPageId}
          openAlertCount={openAlertCount}
          criticalAlertCount={proactiveAlerts.filter((a) => a.severity === 'critical' || a.severity === 'high').length}
          onOpenAlerts={() => {
            setAlertsDrawerOpen(true);
            void refreshProactiveAlerts();
          }}
          onNewPost={() => {
            openStudio({ mode: 'custom', clearTopic: true });
          }}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenSettings={() => setActiveNav('settings')}
          platformInfo={platformInfo}
          isOnline={isOnline}
          localAi={localAiStatus}
        />

        <main className="flex-1 p-3.5 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto min-w-0 overflow-x-clip">
          {aiStatus &&
            activeNav !== 'settings' &&
            (!aiStatus.hasUsableKey ||
              aiStatus.effectiveStatus === 'INVALID_KEY' ||
              aiStatus.effectiveStatus === 'QUOTA_EXCEEDED' ||
              aiStatus.effectiveStatus === 'AUTH_ERROR') && (
              <div className="mb-6 px-4 py-3 rounded-xl banner-warning flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <KeyRound className="size-4 text-[var(--status-warning-text)] shrink-0" />
                  <span className="text-pretty">
                    {!aiStatus.hasUsableKey
                      ? aiStatus.requireWorkspaceKey
                        ? 'Workspace policy requires a workspace-managed Gemini API key before AI workflows can run.'
                        : 'Configure your personal or workspace Google Gemini API key to enable AI research, content, director, and comment automation.'
                      : `Your active Gemini API key status is ${aiStatus.effectiveStatus.replace(/_/g, ' ')}. Review or test your key in Settings.`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveNav('settings')}
                  className="px-3 py-1.5 rounded-lg bg-[#FCD34D] text-[#07191F] font-semibold hover:bg-[#FDE68A] transition-colors cursor-pointer shrink-0"
                >
                  Configure Gemini Key
                </button>
              </div>
            )}

          {activeNav === 'dashboard' && (
            <div className="space-y-6">
              <DashboardView
                api={api}
                pages={pages}
                selectedPageId={selectedPageId}
                onNavigate={setActiveNav}
                onOpenStudio={(opts) => openStudio({ ...opts, clearTopic: true })}
                onRefreshPages={refreshPagesAndWorkspace}
              />
              <DailyBriefingCard api={api} pages={pages} selectedPageId={selectedPageId} />
              <ActivityCenterCard api={api} selectedPageId={selectedPageId} onNavigate={setActiveNav} />
            </div>
          )}
          {activeNav === 'director' && (
            <DirectorView api={api} pages={pages} selectedPageId={selectedPageId} />
          )}
          {activeNav === 'pages' && (
            <PagesView
              api={api}
              pages={pages}
              selectedPageId={selectedPageId}
              onSelectPage={setSelectedPageId}
              onRefreshPages={refreshPagesAndWorkspace}
              onNavigate={setActiveNav}
            />
          )}
          {activeNav === 'research' && (
            <ResearchView
              api={api}
              pages={pages}
              selectedPageId={selectedPageId}
              onTopicsUpdated={() => setActiveNav('trending')}
            />
          )}
          {activeNav === 'trending' && (
            <TrendingNewsView
              api={api}
              pages={pages}
              selectedPageId={selectedPageId}
              onDraftFromTopic={(topic) => {
                setSelectedTopicForStudio(topic);
                openStudio({ mode: 'ai' });
              }}
              onOpenGrowth={() => setActiveNav('growth')}
            />
          )}
          {activeNav === 'studio' && (
            <ContentStudioView
              key={studioContext.key}
              api={api}
              pages={pages}
              selectedPageId={selectedPageId}
              initialTopic={selectedTopicForStudio}
              initialMode={studioContext.mode}
              editingContentId={studioContext.contentId}
              workspaceTimezone={workspaceMeta?.timezone || 'UTC'}
              onClearEditing={() =>
                setStudioContext((prev) => ({ ...prev, contentId: null }))
              }
              onNavigate={setActiveNav}
            />
          )}
          {activeNav === 'calendar' && (
            <CalendarView
              api={api}
              pages={pages}
              selectedPageId={selectedPageId}
              workspaceTimezone={workspaceMeta?.timezone || 'UTC'}
              onEditInStudio={(contentId) => openStudio({ contentId, clearTopic: true })}
              onNewScheduledPost={() => openStudio({ mode: 'scheduled', clearTopic: true })}
            />
          )}
          {activeNav === 'queue' && (
            <PublishingQueueView
              api={api}
              pages={pages}
              selectedPageId={selectedPageId}
              workspaceTimezone={workspaceMeta?.timezone || 'UTC'}
              onEditInStudio={(contentId) => openStudio({ contentId, clearTopic: true })}
              onCreatePost={(mode) => openStudio({ mode, clearTopic: true })}
            />
          )}
          {activeNav === 'inbox' && (
            <CommunityInboxView api={api} pages={pages} selectedPageId={selectedPageId} />
          )}
          {activeNav === 'leads' && (
            <LeadCenterView api={api} pages={pages} selectedPageId={selectedPageId} />
          )}
          {activeNav === 'growth' && (
            <div className="space-y-6">
              <GrowthAndLabView api={api} pages={pages} selectedPageId={selectedPageId} />
              <GrowthForecastCard api={api} pages={pages} selectedPageId={selectedPageId} />
            </div>
          )}
          {activeNav === 'analytics' && (
            <div className="space-y-6">
              <AnalyticsView api={api} pages={pages} selectedPageId={selectedPageId} />
              <AudienceIntelligenceCard api={api} pages={pages} selectedPageId={selectedPageId} />
              <SocialListeningCard api={api} pages={pages} selectedPageId={selectedPageId} />
            </div>
          )}
          {activeNav === 'strategy' && (
            <StrategyView api={api} pages={pages} selectedPageId={selectedPageId} />
          )}
          {activeNav === 'automation' && (
            <div className="space-y-6">
              <AutomationView api={api} pages={pages} />
              <AutomationHealthCard api={api} />
            </div>
          )}
          {activeNav === 'integrations' && (
            <IntegrationsView api={api} onRefreshPages={refreshPagesAndWorkspace} />
          )}
          {activeNav === 'settings' && (
            <div className="space-y-6">
              <SettingsView
                api={api}
                workspace={workspaceMeta}
                onRefreshWorkspace={refreshPagesAndWorkspace}
              />
              <BackupManagerCard api={api} />
              <MacOSBackgroundCard api={api} />
            </div>
          )}
        </main>
      </div>

      {alertsDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Proactive AI Intelligence Alerts"
          className="fixed inset-0 z-50 flex justify-end bg-[#071117]/70 backdrop-blur-xs overflow-hidden"
        >
          <div className="w-full max-w-md glass-overlay border-l border-[var(--border-default)] h-full flex flex-col shadow-[var(--shadow-elevated)]">
            <div className="p-5 border-b border-[var(--border-default)] flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-balance text-[var(--text-primary)]">
                  Proactive AI Intelligence Alerts
                </h2>
                <p className="text-xs text-pretty text-[var(--text-muted)] mt-0.5">
                  Continuous anomaly, queue, lead, and token monitoring
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    setScanningAlerts(true);
                    await api.post('/api/notifications/proactive/scan');
                    await refreshProactiveAlerts();
                    setScanningAlerts(false);
                  }}
                  disabled={scanningAlerts}
                  className="btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-[var(--accent-cyan)] cursor-pointer"
                >
                  <RefreshCw className={`size-3 ${scanningAlerts ? 'animate-spin' : ''}`} />
                  <span>Scan</span>
                </button>
                <button
                  type="button"
                  aria-label="Close alerts drawer"
                  onClick={() => setAlertsDrawerOpen(false)}
                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {proactiveAlerts.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-10 text-center">
                  No open alerts. Click Scan to evaluate all Pages for anomalies and opportunities.
                </div>
              ) : (
                proactiveAlerts.map((n) => {
                  const payload = (() => {
                    try {
                      return JSON.parse(n.action_payload_json || '{}');
                    } catch {
                      return {};
                    }
                  })();
                  return (
                    <div key={n.id} className="p-4 rounded-xl surface-card space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-mono uppercase text-[11px] font-medium ${
                            n.severity === 'critical'
                              ? 'text-[var(--status-error-text)]'
                              : n.severity === 'high'
                                ? 'text-[var(--status-warning-text)]'
                                : 'text-[var(--accent-cyan)]'
                          }`}
                        >
                          {n.severity} · {n.alert_type}
                        </span>
                        <span className="font-mono text-[var(--text-muted)]">{n.status}</span>
                      </div>
                      <div className="text-sm font-semibold text-balance text-[var(--text-primary)]">{n.title}</div>
                      <p className="text-pretty text-[var(--text-secondary)]">{n.what_happened}</p>
                      <p className="text-pretty text-[var(--text-muted)]">Why it matters: {n.why_it_matters}</p>
                      <p className="text-pretty text-[var(--text-muted)]">Evidence: {n.supporting_evidence}</p>
                      <div className="text-pretty text-[var(--accent-teal-hover)]">Action: {n.recommended_action}</div>

                      <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-subtle)]">
                        {payload.section && (
                          <button
                            type="button"
                            onClick={() => {
                              if (payload.pageId) setSelectedPageId(payload.pageId);
                              setActiveNav(payload.section);
                              setAlertsDrawerOpen(false);
                            }}
                            className="btn-primary px-2.5 py-1 rounded text-xs cursor-pointer"
                          >
                            Open View
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            await api.patch(`/api/notifications/proactive/${n.id}`, { status: 'RESOLVED' });
                            await refreshProactiveAlerts();
                          }}
                          className="btn-success px-2.5 py-1 rounded text-xs cursor-pointer"
                        >
                          Resolve
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.patch(`/api/notifications/proactive/${n.id}`, { status: 'SNOOZED', snoozeHours: 24 });
                            await refreshProactiveAlerts();
                          }}
                          className="btn-secondary px-2.5 py-1 rounded text-xs cursor-pointer"
                        >
                          Snooze 24h
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.patch(`/api/notifications/proactive/${n.id}`, { status: 'DISMISSED' });
                            await refreshProactiveAlerts();
                          }}
                          className="px-2.5 py-1 rounded border border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Global toast notifications (API errors, in-app alerts) */}
      <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-[calc(100%-2rem)] max-w-sm pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-xl border px-4 py-3 text-xs shadow-[var(--shadow-elevated)] backdrop-blur-xl animate-in fade-in slide-in-from-bottom-2 duration-200 ${
              t.kind === 'error'
                ? 'bg-red-500/10 border-red-500/30 text-red-200'
                : 'surface-elevated border-[var(--border-default)] text-[var(--text-primary)]'
            }`}
          >
            <p className="font-semibold text-balance">{t.title}</p>
            {t.body && <p className="mt-0.5 text-pretty text-[var(--text-secondary)] break-words">{t.body}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
