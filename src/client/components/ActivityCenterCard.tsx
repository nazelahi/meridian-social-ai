import React, { useCallback, useEffect, useState } from 'react';
import {
  Send, MessageSquare, Bot, Cpu, ShieldCheck, Target, AlertTriangle,
  RefreshCw, CheckCheck, ChevronRight, Filter,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { useAutoRefresh } from '../useAutoRefresh.ts';
import { NavSection } from '../../shared/types.ts';

const EVENT_META: Record<string, { icon: any; color: string; target: NavSection }> = {
  POST_PUBLISHED: { icon: Send, color: 'text-emerald-400', target: 'queue' },
  POST_FAILED: { icon: AlertTriangle, color: 'text-rose-400', target: 'queue' },
  COMMENT_RECEIVED: { icon: MessageSquare, color: 'text-sky-400', target: 'inbox' },
  MESSAGE_RECEIVED: { icon: MessageSquare, color: 'text-sky-400', target: 'inbox' },
  AI_ACTION: { icon: Bot, color: 'text-[var(--accent-cyan)]', target: 'automation' },
  AUTOMATION: { icon: Cpu, color: 'text-[var(--accent-teal)]', target: 'automation' },
  APPROVAL: { icon: ShieldCheck, color: 'text-amber-400', target: 'queue' },
  LEAD: { icon: Target, color: 'text-violet-400', target: 'leads' },
  ERROR: { icon: AlertTriangle, color: 'text-rose-400', target: 'automation' },
  SYNC: { icon: RefreshCw, color: 'text-[var(--text-muted)]', target: 'analytics' },
  SYSTEM: { icon: Cpu, color: 'text-[var(--text-muted)]', target: 'dashboard' },
};

const FILTERS = [
  { key: 'ALL', label: 'All' },
  { key: 'POST_PUBLISHED', label: 'Published' },
  { key: 'COMMENT_RECEIVED', label: 'Comments' },
  { key: 'AI_ACTION', label: 'AI' },
  { key: 'AUTOMATION', label: 'Automation' },
  { key: 'LEAD', label: 'Leads' },
  { key: 'ERROR', label: 'Errors' },
];

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso.replace(' ', 'T') + 'Z').getTime();
  if (isNaN(diff)) return '';
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export const ActivityCenterCard: React.FC<{
  api: ApiClient;
  selectedPageId: string;
  onNavigate: (tab: NavSection) => void;
}> = ({ api, selectedPageId, onNavigate }) => {
  const [events, setEvents] = useState<Array<Record<string, any>>>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [todayCounts, setTodayCounts] = useState<Record<string, number>>({});
  const [filter, setFilter] = useState('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams({ limit: '30' });
      if (filter !== 'ALL') q.set('type', filter);
      if (selectedPageId !== 'all') q.set('pageId', selectedPageId);
      if (unreadOnly) q.set('unread', '1');
      const res = await api.get<{ events: Array<Record<string, any>>; unreadCount: number; todayCounts: Array<{ event_type: string; c: number }> }>(
        `/api/activity?${q}`
      );
      setEvents(res.events);
      setUnreadCount(res.unreadCount);
      setTodayCounts(Object.fromEntries((res.todayCounts || []).map((t) => [t.event_type, t.c])));
    } catch { /* feed is best-effort */ } finally {
      setLoading(false);
    }
  }, [api, filter, selectedPageId, unreadOnly]);

  useEffect(() => { void load(); }, [load]);
  useAutoRefresh(load, 60_000);

  const markRead = async (id: string) => {
    await api.post(`/api/activity/${id}/read`, {}).catch(() => {});
    setEvents((ev) => ev.map((e) => (e.id === id ? { ...e, read_at: new Date().toISOString() } : e)));
    setUnreadCount((c) => Math.max(0, c - 1));
  };

  const markAll = async () => {
    await api.post('/api/activity/read-all', {}).catch(() => {});
    setEvents((ev) => ev.map((e) => ({ ...e, read_at: e.read_at || new Date().toISOString() })));
    setUnreadCount(0);
  };

  const todayTotal = Object.values(todayCounts).reduce((s, c) => s + c, 0);

  return (
    <div className="surface-card rounded-2xl overflow-hidden">
      <div className="px-5 py-4 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Recent Activity</h2>
          {unreadCount > 0 && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--accent-cyan)] text-[var(--text-on-accent)]">
              {unreadCount} new
            </span>
          )}
          <span className="text-[11px] text-[var(--text-muted)]">{todayTotal} events today</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setUnreadOnly((v) => !v)}
            className={`text-[11px] px-2.5 py-1 rounded-lg border cursor-pointer ${unreadOnly ? 'border-[var(--border-selected)] text-[var(--accent-cyan)]' : 'border-[var(--border-subtle)] text-[var(--text-muted)]'}`}
          >
            Unread
          </button>
          {unreadCount > 0 && (
            <button type="button" onClick={() => void markAll()} className="text-[11px] px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer inline-flex items-center gap-1">
              <CheckCheck className="w-3 h-3" /> Mark all read
            </button>
          )}
        </div>
      </div>

      <div className="px-5 py-2.5 border-b border-[var(--border-subtle)] flex flex-wrap gap-1.5">
        <Filter className="w-3.5 h-3.5 text-[var(--text-muted)] self-center" />
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`text-[11px] px-2.5 py-1 rounded-full border cursor-pointer transition-colors ${
              filter === f.key
                ? 'border-[var(--border-selected)] bg-[var(--bg-selected)] text-[var(--accent-cyan)]'
                : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            {f.label}
            {f.key !== 'ALL' && todayCounts[f.key] ? ` (${todayCounts[f.key]})` : ''}
          </button>
        ))}
      </div>

      <div className="divide-y divide-[var(--border-subtle)] max-h-[480px] overflow-y-auto">
        {loading ? (
          <div className="px-5 py-8 text-center text-xs text-[var(--text-muted)]">Loading activity…</div>
        ) : events.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-[var(--text-muted)]">
            No activity yet — events appear here as posts publish, comments arrive, and automation runs.
          </div>
        ) : (
          events.map((ev) => {
            const meta = EVENT_META[ev.event_type] || EVENT_META.SYSTEM;
            const Icon = meta.icon;
            const unread = !ev.read_at;
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => { if (unread) void markRead(ev.id); onNavigate(meta.target); }}
                className={`w-full text-left px-5 py-3 flex items-start gap-3 hover:bg-[var(--bg-hover)]/50 transition-colors cursor-pointer ${unread ? 'bg-[var(--bg-selected)]/40' : ''}`}
              >
                <div className={`w-8 h-8 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0 mt-0.5`}>
                  <Icon className={`w-4 h-4 ${meta.color}`} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={`text-xs font-medium truncate ${unread ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>
                      {ev.title}
                    </span>
                    {unread && <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-cyan)] shrink-0" />}
                  </div>
                  {ev.description && (
                    <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">{ev.description}</div>
                  )}
                  <div className="text-[10px] text-[var(--text-muted)] mt-1 flex items-center gap-2">
                    <span>{ev.page_name || 'Workspace'}</span>
                    <span>·</span>
                    <span>{timeAgo(ev.occurred_at)}</span>
                    {ev.actor_name && <><span>·</span><span className="truncate max-w-[140px]">{ev.actor_name}</span></>}
                  </div>
                </div>
                <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 mt-2" />
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};
