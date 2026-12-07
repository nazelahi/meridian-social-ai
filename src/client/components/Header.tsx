import React, { useEffect, useRef, useState } from 'react';
import {
  Menu,
  Bell,
  Plus,
  ChevronRight,
  ChevronDown,
  Layers,
  Flag,
  Laptop,
  WifiOff,
  Check,
  Search,
  Cpu,
  Settings,
} from 'lucide-react';
import { PageSummary } from '../views/DashboardAndPages.tsx';
import { ThemeSwitcher } from './ThemeSwitcher.tsx';
import { PlatformInfo } from '../adapters/platformAdapter.ts';

interface HeaderProps {
  workspaceName: string;
  activeNavLabel: string;
  pages: PageSummary[];
  selectedPageId: string;
  onSelectPageId: (id: string) => void;
  openAlertCount: number;
  criticalAlertCount?: number;
  onOpenAlerts: () => void;
  onNewPost: () => void;
  onOpenMobileMenu: () => void;
  onOpenSettings: () => void;
  platformInfo: PlatformInfo;
  isOnline: boolean;
  localAi?: { enabled: boolean; mode: 'selected' | 'primary'; available: boolean } | null;
}

export const Header: React.FC<HeaderProps> = ({
  workspaceName,
  activeNavLabel,
  pages,
  selectedPageId,
  onSelectPageId,
  openAlertCount,
  criticalAlertCount = 0,
  onOpenAlerts,
  onNewPost,
  onOpenMobileMenu,
  onOpenSettings,
  platformInfo,
  isOnline,
  localAi,
}) => {
  const [pageDropdownOpen, setPageDropdownOpen] = useState(false);
  const [pageSearch, setPageSearch] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown on outside click or escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setPageDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPageDropdownOpen(false);
    };

    if (pageDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [pageDropdownOpen]);

  const selectedPage = pages.find((p) => p.id === selectedPageId);
  const padClass = 'px-3 sm:px-6';

  const filteredPages = pages.filter((p) =>
    p.page_name.toLowerCase().includes(pageSearch.toLowerCase()) ||
    p.category.toLowerCase().includes(pageSearch.toLowerCase())
  );

  return (
    <header
      className={`h-16 ${padClass} glass-header sticky top-0 z-20 flex items-center justify-between gap-2 sm:gap-4 shrink-0 select-none border-b border-[var(--border-default)] shadow-[0_2px_8px_rgba(0,0,0,0.06)] w-full max-w-full overflow-x-clip`}
    >
      {/* Left: Breadcrumbs & System Status */}
      <div className="flex items-center gap-2 sm:gap-3.5 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] transition-colors cursor-pointer shrink-0"
        >
          <Menu className="w-4 h-4" />
        </button>

        {/* Refined Breadcrumb Pill */}
        <div className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1.5 rounded-xl bg-[var(--bg-inset)]/60 border border-[var(--border-subtle)] text-xs min-w-0 max-w-[130px] sm:max-w-none">
          <div className="w-2 h-2 rounded-full bg-[var(--accent-cyan)] shadow-[0_0_8px_var(--accent-cyan)] shrink-0 animate-pulse" />
          <span className="text-[var(--text-muted)] font-medium truncate hidden md:inline">
            {workspaceName}
          </span>
          <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] opacity-60 shrink-0 hidden md:inline" />
          <span className="text-[var(--text-primary)] font-semibold truncate tracking-tight">
            {activeNavLabel}
          </span>
        </div>

        {/* Desktop / Offline Badges */}
        {platformInfo.isTauri && (
          <span className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[var(--bg-selected)] text-[var(--accent-cyan)] border border-[var(--border-selected)] shrink-0">
            <Laptop className="w-3 h-3" />
            <span>{platformInfo.isWindows ? 'Windows App' : 'macOS App'}</span>
          </span>
        )}

        {!isOnline && (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[11px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0 animate-pulse">
            <WifiOff className="w-3 h-3" />
            <span className="hidden sm:inline">Offline Mode</span>
          </span>
        )}

        {localAi?.enabled && (
          <span
            title={
              localAi.available
                ? `Apple Intelligence on-device AI active (${localAi.mode === 'primary' ? 'primary provider' : 'selected agents'})`
                : 'Apple Intelligence enabled but unavailable — falling back to Gemini'
            }
            className={`hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[11px] font-medium border shrink-0 ${
              localAi.available
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
            }`}
          >
            <Cpu className="w-3 h-3" />
            <span>{localAi.available ? 'On-device AI' : 'On-device unavailable'}</span>
          </span>
        )}
      </div>

      {/* Right: Interactive Controls */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* Custom Glass Page Selector Dropdown */}
        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setPageDropdownOpen((prev) => !prev)}
            aria-expanded={pageDropdownOpen}
            aria-label="Switch Facebook Page"
            className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] hover:border-[var(--border-selected)] text-xs text-[var(--text-primary)] transition-all cursor-pointer shadow-xs max-w-[110px] sm:max-w-[220px]"
          >
            {selectedPageId === 'all' ? (
              <Layers className="w-3.5 h-3.5 text-[var(--accent-cyan)] shrink-0" />
            ) : (
              <Flag className="w-3.5 h-3.5 text-[var(--accent-teal)] shrink-0" />
            )}
            <span className="truncate font-medium">
              {selectedPageId === 'all' ? `All Pages (${pages.length})` : selectedPage?.page_name || 'Select Page'}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform duration-150 ${
                pageDropdownOpen ? 'rotate-180 text-[var(--accent-cyan)]' : ''
              }`}
            />
          </button>

          {/* Floating Dropdown Menu */}
          {pageDropdownOpen && (
            <div className="absolute right-0 mt-2 w-64 sm:w-72 surface-elevated rounded-2xl border border-[var(--border-strong)] shadow-[var(--shadow-elevated)] p-2 z-50 backdrop-blur-xl animate-in fade-in zoom-in-95 duration-100">
              <div className="p-1.5 pb-2 border-b border-[var(--border-subtle)] flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                <input
                  type="text"
                  placeholder="Search pages..."
                  value={pageSearch}
                  onChange={(e) => setPageSearch(e.target.value)}
                  className="bg-transparent text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none w-full"
                  autoFocus
                />
              </div>

              <div className="max-h-60 overflow-y-auto py-1 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    onSelectPageId('all');
                    setPageDropdownOpen(false);
                    setPageSearch('');
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    selectedPageId === 'all'
                      ? 'bg-[var(--bg-selected)] text-[var(--accent-cyan)] border border-[var(--border-selected)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 truncate">
                    <Layers className="w-3.5 h-3.5 text-[var(--accent-cyan)] shrink-0" />
                    <span>All Pages</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-[var(--text-muted)] bg-[var(--bg-inset)] px-1.5 py-0.5 rounded">
                      {pages.length}
                    </span>
                    {selectedPageId === 'all' && <Check className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />}
                  </div>
                </button>

                {filteredPages.map((pg) => {
                  const active = selectedPageId === pg.id;
                  return (
                    <button
                      key={pg.id}
                      type="button"
                      onClick={() => {
                        onSelectPageId(pg.id);
                        setPageDropdownOpen(false);
                        setPageSearch('');
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--bg-selected)] text-[var(--accent-cyan)] border border-[var(--border-selected)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 truncate">
                        {pg.picture_url ? (
                          <img
                            src={pg.picture_url}
                            alt=""
                            className="w-4 h-4 rounded-full object-cover shrink-0"
                          />
                        ) : (
                          <Flag className="w-3.5 h-3.5 text-[var(--accent-teal)] shrink-0" />
                        )}
                        <span className="truncate">{pg.page_name}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] text-[var(--text-muted)]">
                          {pg.followers_count.toLocaleString()}
                        </span>
                        {active && <Check className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />}
                      </div>
                    </button>
                  );
                })}

                {filteredPages.length === 0 && (
                  <div className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                    No matching pages found
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Settings */}
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Settings"
          title="Settings"
          className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] hover:border-[var(--border-selected)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all cursor-pointer shadow-xs"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>

        {/* Single-Click Theme Switcher */}
        <ThemeSwitcher />

        {/* AI Proactive Alerts Center */}
        <button
          type="button"
          onClick={onOpenAlerts}
          aria-label="Proactive AI Alerts"
          title={`${openAlertCount} proactive AI alerts`}
          className="relative inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] hover:border-[var(--border-selected)] text-xs text-[var(--text-primary)] transition-all cursor-pointer shadow-xs"
        >
          <Bell className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
          {openAlertCount > 0 ? (
            <span
              className={`inline-flex items-center justify-center px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                criticalAlertCount > 0
                  ? 'bg-[#E11D48] text-white'
                  : 'bg-[var(--accent-cyan)] text-[var(--text-on-accent)]'
              }`}
            >
              {openAlertCount}
            </span>
          ) : null}
        </button>

        {/* High-Impact New Post CTA */}
        <button
          type="button"
          onClick={onNewPost}
          className="btn-primary inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shadow-sm hover:shadow-[0_0_16px_rgba(69,217,224,0.35)] transition-all cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">New Post</span>
        </button>
      </div>
    </header>
  );
};
