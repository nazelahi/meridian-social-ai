import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Flag,
  Search,
  TrendingUp,
  PenTool,
  Calendar,
  ListChecks,
  MessageSquare,
  Users,
  BarChart3,
  BrainCircuit,
  Cpu,
  Plug,
  LogOut,
  X,
  Bot,
  Rocket,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
} from 'lucide-react';
import { NavSection } from '../../shared/types.ts';

export interface NavItemSpec {
  id: NavSection;
  label: string;
  group: 'Operations' | 'Content & Publishing' | 'Audience & Growth' | 'Platform';
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

export const NAV_ITEMS: NavItemSpec[] = [
  { id: 'dashboard', label: 'Dashboard', group: 'Operations', icon: LayoutDashboard },
  { id: 'director', label: 'AI Director 2.0', group: 'Operations', icon: Bot, badge: 'AI' },
  { id: 'pages', label: 'My Facebook Pages', group: 'Operations', icon: Flag },
  { id: 'research', label: 'AI Research', group: 'Content & Publishing', icon: Search },
  { id: 'trending', label: 'Trending News', group: 'Content & Publishing', icon: TrendingUp, badge: 'Live' },
  { id: 'studio', label: 'Content Studio', group: 'Content & Publishing', icon: PenTool },
  { id: 'calendar', label: 'Content Calendar', group: 'Content & Publishing', icon: Calendar },
  { id: 'queue', label: 'Publishing Queue', group: 'Content & Publishing', icon: ListChecks },
  { id: 'inbox', label: 'Community Inbox', group: 'Audience & Growth', icon: MessageSquare },
  { id: 'leads', label: 'Lead Center', group: 'Audience & Growth', icon: Users },
  { id: 'growth', label: 'Growth & Lab', group: 'Audience & Growth', icon: Rocket, badge: 'Lab' },
  { id: 'analytics', label: 'Analytics', group: 'Audience & Growth', icon: BarChart3 },
  { id: 'strategy', label: 'AI Strategy', group: 'Audience & Growth', icon: BrainCircuit },
  { id: 'automation', label: 'Automation Center', group: 'Platform', icon: Cpu },
  { id: 'integrations', label: 'Integration Center', group: 'Platform', icon: Plug },
  // Settings moved to the header — kept out of primary nav.
];

const NAV_GROUPS: Array<NavItemSpec['group']> = [
  'Operations',
  'Content & Publishing',
  'Audience & Growth',
  'Platform',
];

interface TooltipState {
  label: string;
  top: number;
  left: number;
}

interface SidebarProps {
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileMenuOpen: boolean;
  onCloseMobileMenu: () => void;
  user: {
    fullName: string;
    avatarUrl?: string | null;
  };
  role: string;
  onSignOut: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeNav,
  onSelectNav,
  collapsed,
  onToggleCollapse,
  mobileMenuOpen,
  onCloseMobileMenu,
  user,
  role,
  onSignOut,
}) => {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    setTooltip(null);
  }, [collapsed, isDesktop, activeNav, mobileMenuOpen]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTooltip(null);
        if (mobileMenuOpen) onCloseMobileMenu();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [mobileMenuOpen, onCloseMobileMenu]);

  const effectiveCollapsed = isDesktop && collapsed;

  const showTooltip = (el: HTMLElement, label: string) => {
    if (!effectiveCollapsed) return;
    const rect = el.getBoundingClientRect();
    setTooltip({
      label,
      top: rect.top + rect.height / 2,
      left: rect.right + 10,
    });
  };

  const hideTooltip = () => setTooltip(null);

  return (
    <>
      {mobileMenuOpen && (
        <div
          aria-hidden="true"
          onClick={onCloseMobileMenu}
          className="fixed inset-0 z-30 bg-[#081217]/75 backdrop-blur-xs lg:hidden transition-opacity"
        />
      )}

      <aside
        aria-label="Primary Sidebar Navigation"
        className={`fixed inset-y-0 left-0 z-40 flex flex-col shrink-0 bg-[var(--bg-sidebar)] border-r border-[var(--border-default)] transition-[width,transform] duration-200 ease-out lg:sticky lg:top-0 lg:h-dvh lg:overflow-hidden lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        } ${effectiveCollapsed ? 'w-[200px] lg:w-[64px]' : 'w-[200px]'}`}
      >
        {/* Brand Header */}
        <div
          className={`h-16 flex items-center border-b border-[var(--border-default)] shrink-0 transition-all ${
            effectiveCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          {!effectiveCollapsed && (
            <div className="flex items-center gap-3 min-w-0 select-none">
              <div
                aria-hidden="true"
                className="w-9 h-9 rounded-xl bg-gradient-to-br from-[var(--accent-cyan)] to-[var(--accent-teal)] p-0.5 shadow-[0_0_12px_rgba(69,217,224,0.3)] shrink-0 flex items-center justify-center"
              >
                <div className="w-full h-full bg-[var(--bg-sidebar)] rounded-[10px] flex items-center justify-center">
                  <Sparkles className="w-4 h-4 text-[var(--accent-cyan)]" />
                </div>
              </div>
              <div className="min-w-0">
                <div className="font-display font-bold text-sm tracking-tight text-[var(--text-primary)] truncate">
                  Meridian Social AI
                </div>
                <div className="text-[10px] font-medium text-[var(--accent-cyan)] truncate flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-cyan)] inline-block animate-pulse" />
                  <span>Marketing Operations</span>
                </div>
              </div>
            </div>
          )}

          {/* Desktop Collapse Toggle */}
          <button
            type="button"
            onClick={onToggleCollapse}
            onMouseEnter={(e) => showTooltip(e.currentTarget, collapsed ? 'Expand sidebar' : 'Collapse sidebar')}
            onMouseLeave={hideTooltip}
            onFocus={(e) => showTooltip(e.currentTarget, collapsed ? 'Expand sidebar' : 'Collapse sidebar')}
            onBlur={hideTooltip}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent hover:border-[var(--border-default)] transition-colors cursor-pointer shrink-0"
          >
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4 text-[var(--accent-cyan)]" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>

          {/* Mobile Close Button */}
          <button
            type="button"
            onClick={onCloseMobileMenu}
            aria-label="Close navigation menu"
            className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Groups */}
        <nav
          aria-label="Workspace sections"
          className={`flex-1 overflow-y-auto overflow-x-hidden py-3 space-y-4 ${
            effectiveCollapsed ? 'px-2' : 'px-3'
          }`}
        >
          {NAV_GROUPS.map((groupName, groupIdx) => {
            const items = NAV_ITEMS.filter((i) => i.group === groupName);
            return (
              <div key={groupName} className="space-y-1">
                {!effectiveCollapsed ? (
                  <div className="px-3 pb-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase select-none">
                    {groupName}
                  </div>
                ) : (
                  groupIdx > 0 && (
                    <div
                      aria-hidden="true"
                      className="mx-2 mb-2 border-t border-[var(--border-subtle)]"
                    />
                  )
                )}

                <div className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const active = activeNav === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onSelectNav(item.id);
                          onCloseMobileMenu();
                        }}
                        onMouseEnter={(e) => showTooltip(e.currentTarget, item.label)}
                        onMouseLeave={hideTooltip}
                        onFocus={(e) => showTooltip(e.currentTarget, item.label)}
                        onBlur={hideTooltip}
                        aria-current={active ? 'page' : undefined}
                        aria-label={item.label}
                        className={`group relative w-full flex items-center rounded-xl text-xs font-medium transition-all whitespace-nowrap cursor-pointer select-none ${
                          effectiveCollapsed
                            ? 'justify-center h-10 w-10 mx-auto px-0'
                            : 'gap-3 px-3 py-2'
                        } ${
                          active
                            ? 'bg-gradient-to-r from-[var(--bg-selected)] to-[var(--bg-selected)]/40 text-[var(--text-primary)] border border-[var(--border-selected)] shadow-[0_0_12px_rgba(69,217,224,0.12)] font-semibold'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent'
                        }`}
                      >
                        {active && (
                          <span
                            aria-hidden="true"
                            className={`absolute rounded-full bg-[var(--accent-cyan)] shadow-[0_0_8px_var(--accent-cyan)] ${
                              effectiveCollapsed
                                ? 'left-1 top-2.5 bottom-2.5 w-1'
                                : 'left-1.5 top-2 bottom-2 w-1'
                            }`}
                          />
                        )}
                        <Icon
                          className={`w-4 h-4 shrink-0 transition-all ${
                            active
                              ? 'text-[var(--accent-cyan)] scale-105'
                              : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                          }`}
                        />
                        {!effectiveCollapsed && (
                          <div className="flex-1 flex items-center justify-between min-w-0">
                            <span className="truncate">{item.label}</span>
                            {item.badge && (
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.2 rounded-md ${
                                  active
                                    ? 'bg-[var(--accent-cyan)] text-[var(--text-on-accent)]'
                                    : 'bg-[var(--bg-elevated)] text-[var(--accent-cyan)] border border-[var(--border-selected)]'
                                }`}
                              >
                                {item.badge}
                              </span>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* User Profile & Sign Out Footer */}
        <div
          className={`border-t border-[var(--border-default)] bg-[var(--bg-inset)]/40 shrink-0 ${
            effectiveCollapsed
              ? 'p-2.5 flex flex-col items-center gap-2'
              : 'p-3 flex items-center justify-between gap-2.5'
          }`}
        >
          <div
            className={`flex items-center min-w-0 ${effectiveCollapsed ? 'justify-center' : 'gap-2.5 flex-1'}`}
            onMouseEnter={(e) =>
              showTooltip(e.currentTarget, `${user.fullName} (${role})`)
            }
            onMouseLeave={hideTooltip}
          >
            <div className="relative shrink-0">
              <img
                src={user.avatarUrl || '/src/assets/images/operator_avatar_1796622167210.jpg'}
                alt={user.fullName}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover border border-[var(--border-strong)]"
              />
              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-[var(--bg-sidebar)]" />
            </div>
            {!effectiveCollapsed && (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                  {user.fullName}
                </div>
                <div className="text-[10px] font-medium text-[var(--accent-teal)] capitalize truncate">
                  {role}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onSignOut}
            onMouseEnter={(e) => showTooltip(e.currentTarget, 'Sign Out')}
            onMouseLeave={hideTooltip}
            onFocus={(e) => showTooltip(e.currentTarget, 'Sign Out')}
            onBlur={hideTooltip}
            aria-label="Sign Out"
            title="Sign Out"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-[var(--text-muted)] hover:text-[var(--status-error-text)] hover:bg-[var(--status-error-bg)] transition-colors cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Floating Tooltip in Collapsed Desktop Mode */}
      {effectiveCollapsed && tooltip && (
        <div
          role="tooltip"
          style={{ top: `${tooltip.top}px`, left: `${tooltip.left}px` }}
          className="fixed z-50 -translate-y-1/2 pointer-events-none px-2.5 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-selected)] text-xs font-semibold text-[var(--text-primary)] shadow-[var(--shadow-elevated)] whitespace-nowrap backdrop-blur-xl animate-in fade-in zoom-in-95 duration-100"
        >
          {tooltip.label}
        </div>
      )}
    </>
  );
};
