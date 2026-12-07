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
  AutomationView,
  IntegrationsView,
  SettingsView,
  StrategyView,
} from './client/views/AnalyticsStrategyAutomation.tsx';
import { NavSection } from './shared/types.ts';
import { Header } from './client/components/Header.tsx';
import { getPlatformInfo, localOfflineCache } from './client/adapters/platformAdapter.ts';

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
  const [selectedPageId, setSelectedPageId] = useState<string>('all');
  const [selectedTopicForStudio, setSelectedTopicForStudio] = useState<Record<string, any> | null>(null);
  const [workspaceMeta, setWorkspaceMeta] = useState<any>(null);
  const [aiStatus, setAiStatus] = useState<{
    hasUsableKey: boolean;
    effectiveScope: string | null;
    effectiveModel: string;
    effectiveStatus: string;
    requireWorkspaceKey: boolean;
  } | null>(null);
  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState(false);
  const [proactiveAlerts, setProactiveAlerts] = useState<Array<Record<string, any>>>([]);
  const [openAlertCount, setOpenAlertCount] = useState(0);
  const [scanningAlerts, setScanningAlerts] = useState(false);
  const [platformInfo] = useState(() => getPlatformInfo());
  const [isOnline, setIsOnline] = useState(() => localOfflineCache.isOnline());

  useEffect(() => {
    return localOfflineCache.onNetworkChange((online) => setIsOnline(online));
  }, []);

  useEffect(() => {
    fetch('/api/auth/bootstrap-status')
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

  const refreshPagesAndWorkspace = async () => {
    if (!session) return;
    const [pagesRes, meRes] = await Promise.all([
      api.get<{ pages: PageSummary[] }>('/api/pages'),
      api.get<{ workspace: any; aiStatus?: any }>('/api/auth/me'),
    ]);
    setPages(pagesRes.pages);
    setWorkspaceMeta(meRes.workspace);
    if (meRes.aiStatus) setAiStatus(meRes.aiStatus);
    await refreshProactiveAlerts();
  };

  useEffect(() => {
    if (session) {
      void refreshPagesAndWorkspace();
    }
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
    <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex overflow-x-hidden">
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
      <div className="flex-1 flex flex-col min-w-0">
        <Header
          workspaceName={workspaceMeta?.name || session.workspace.name}
          activeNavLabel={activeNavMeta?.label || 'Dashboard'}
          pages={pages}
          selectedPageId={selectedPageId}
          onSelectPageId={setSelectedPageId}
          openAlertCount={openAlertCount}
          onOpenAlerts={() => {
            setAlertsDrawerOpen(true);
            void refreshProactiveAlerts();
          }}
          onNewPost={() => {
            setSelectedTopicForStudio(null);
            setActiveNav('studio');
          }}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          platformInfo={platformInfo}
          isOnline={isOnline}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto min-w-0">
          {aiStatus &&
            activeNav !== 'settings' &&
            (!aiStatus.hasUsableKey ||
              aiStatus.effectiveStatus === 'INVALID_KEY' ||
              aiStatus.effectiveStatus === 'QUOTA_EXCEEDED' ||
              aiStatus.effectiveStatus === 'AUTH_ERROR') && (
              <div className="mb-6 px-4 py-3 rounded-xl banner-warning flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <KeyRound className="w-4 h-4 text-[var(--status-warning-text)] shrink-0" />
                  <span>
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
            <DashboardView
              api={api}
              pages={pages}
              onNavigate={setActiveNav}
              onRefreshPages={refreshPagesAndWorkspace}
            />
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
                setActiveNav('studio');
              }}
              onOpenGrowth={() => setActiveNav('growth')}
            />
          )}
          {activeNav === 'studio' && (
            <ContentStudioView
              api={api}
              pages={pages}
              selectedPageId={selectedPageId}
              initialTopic={selectedTopicForStudio}
              onNavigate={setActiveNav}
            />
          )}
          {activeNav === 'calendar' && (
            <CalendarView api={api} pages={pages} selectedPageId={selectedPageId} />
          )}
          {activeNav === 'queue' && (
            <PublishingQueueView api={api} selectedPageId={selectedPageId} />
          )}
          {activeNav === 'inbox' && (
            <CommunityInboxView api={api} pages={pages} selectedPageId={selectedPageId} />
          )}
          {activeNav === 'leads' && (
            <LeadCenterView api={api} pages={pages} selectedPageId={selectedPageId} />
          )}
          {activeNav === 'growth' && (
            <GrowthAndLabView api={api} pages={pages} selectedPageId={selectedPageId} />
          )}
          {activeNav === 'analytics' && (
            <AnalyticsView api={api} pages={pages} selectedPageId={selectedPageId} />
          )}
          {activeNav === 'strategy' && (
            <StrategyView api={api} pages={pages} selectedPageId={selectedPageId} />
          )}
          {activeNav === 'automation' && (
            <AutomationView api={api} pages={pages} />
          )}
          {activeNav === 'integrations' && (
            <IntegrationsView api={api} onRefreshPages={refreshPagesAndWorkspace} />
          )}
          {activeNav === 'settings' && (
            <SettingsView
              api={api}
              workspace={workspaceMeta}
              onRefreshWorkspace={refreshPagesAndWorkspace}
            />
          )}
        </main>
      </div>

      {alertsDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Proactive AI Intelligence Alerts"
          className="fixed inset-0 z-50 flex justify-end bg-[#071117]/70 backdrop-blur-xs"
        >
          <div className="w-full max-w-md glass-overlay border-l border-[var(--border-default)] h-full flex flex-col shadow-[var(--shadow-elevated)]">
            <div className="p-5 border-b border-[var(--border-default)] flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Proactive AI Intelligence Alerts
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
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
                  <RefreshCw className={`w-3 h-3 ${scanningAlerts ? 'animate-spin' : ''}`} />
                  <span>Scan</span>
                </button>
                <button
                  type="button"
                  aria-label="Close alerts drawer"
                  onClick={() => setAlertsDrawerOpen(false)}
                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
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
                      <div className="text-sm font-semibold text-[var(--text-primary)]">{n.title}</div>
                      <p className="text-[var(--text-secondary)]">{n.what_happened}</p>
                      <p className="text-[var(--text-muted)]">Why it matters: {n.why_it_matters}</p>
                      <p className="text-[var(--text-muted)]">Evidence: {n.supporting_evidence}</p>
                      <div className="text-[var(--accent-teal-hover)]">Action: {n.recommended_action}</div>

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
    </div>
  );
}
