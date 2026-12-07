import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Send,
  Clock,
  Calendar as CalIcon,
  Edit3,
  Sparkles,
  ShieldCheck,
  BarChart3,
  Copy,
  Pause,
  Play,
  Trash2,
  ExternalLink,
  PenTool,
  Video,
  Image as ImageIcon,
  Link2,
  Search,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Plus,
  AlertTriangle,
} from 'lucide-react';
import { ApiClient } from '../api.ts';
import { PageSummary } from './DashboardAndPages.tsx';
import { KpiCard } from '../components/KpiCard.tsx';
import { KpiSeriesPoint } from '../utils/kpiMetrics.ts';
import { sendNotification } from '../adapters/platformAdapter.ts';
import { resolveMediaUrl } from '../apiBase.ts';
import { useAutoRefresh } from '../useAutoRefresh.ts';

const TIMEZONE_LIST = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Karachi',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
];

function formatInTz(iso: string | null | undefined, tz = 'UTC'): string {
  if (!iso) return '';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso);
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz || 'UTC',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(dt);
  } catch {
    return String(iso);
  }
}

function formatDateKeyInTz(iso: string | null | undefined, tz = 'UTC'): string {
  if (!iso) return '';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso).slice(0, 10);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
  } catch {
    return String(iso).slice(0, 10);
  }
}

function originLabel(origin: string | undefined): string {
  if (origin === 'custom') return 'Custom';
  if (origin === 'repurposed') return 'Repurposed';
  if (origin === 'imported') return 'Imported';
  return 'AI';
}

export const CalendarView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
  workspaceTimezone?: string;
  onEditInStudio?: (contentId: string) => void;
  onNewScheduledPost?: () => void;
}> = ({
  api,
  pages,
  selectedPageId,
  workspaceTimezone = 'UTC',
  onEditInStudio,
  onNewScheduledPost,
}) => {
  const [items, setItems] = useState<Array<Record<string, any>>>([]);
  const [planEntries, setPlanEntries] = useState<Array<Record<string, any>>>([]);
  const [planPageId, setPlanPageId] = useState(selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '');
  const [timeframe, setTimeframe] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [viewMode, setViewMode] = useState<'calendar' | 'list' | 'timeline'>('calendar');
  const [anchorDate, setAnchorDate] = useState<string>(() => new Date().toISOString().slice(0, 10));

  const [generating, setGenerating] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [strategySummary, setStrategySummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [rescheduleTargetId, setRescheduleTargetId] = useState<string | null>(null);
  const [reschedDate, setReschedDate] = useState('');
  const [reschedTime, setReschedTime] = useState('09:00');
  const [reschedTz, setReschedTz] = useState(workspaceTimezone || 'UTC');

  useEffect(() => {
    if (selectedPageId !== 'all') setPlanPageId(selectedPageId);
    else if (!planPageId && pages[0]?.id) setPlanPageId(pages[0].id);
  }, [selectedPageId, pages]);

  const load = async () => {
    const q = selectedPageId !== 'all' ? `?pageId=${selectedPageId}&limit=250` : '?limit=250';
    const r = await api.get<{ items: Array<Record<string, any>> }>(`/api/content${q}`);
    setItems(r.items);
    if (planPageId) {
      try {
        const cal = await api.get<{ entries: Array<Record<string, any>> }>(
          `/api/pages/${planPageId}/calendar?days=35`
        );
        setPlanEntries(cal.entries || []);
      } catch {
        setPlanEntries([]);
      }
    }
  };

  useEffect(() => {
    void load();
  }, [selectedPageId, planPageId]);

  useAutoRefresh(load, 60_000);

  const handleGenerateCalendar = async () => {
    if (!planPageId) return;
    setGenerating(true);
    setError(null);
    try {
      const res = await api.post<{ strategySummary: string; createdSlots: Array<any> }>('/api/calendar/generate', {
        pageId: planPageId,
        days: 7,
        createDraftSlots: true,
      });
      setStrategySummary(
        `${res.strategySummary} (${res.createdSlots?.length || 0} draft slots added to your 7-day calendar)`
      );
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setGenerating(false);
    }
  };

  const handleGeneratePlan = async () => {
    if (!planPageId) return;
    setPlanning(true);
    setError(null);
    try {
      const res = await api.post<{ entries: number }>('/api/pages/' + planPageId + '/calendar/generate', {});
      setStrategySummary(`AI weekly plan generated — ${res.entries} calendar entries created.`);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setPlanning(false);
    }
  };

  const setEntryStatus = async (entryId: string, status: string) => {
    try {
      await api.patch('/api/calendar/' + entryId, { status });
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleQuickReschedule = async (postId: string) => {
    if (!reschedDate) {
      setError('Select a new date before rescheduling.');
      return;
    }
    setError(null);
    try {
      await api.post(`/api/content/${postId}/schedule`, {
        scheduledFor: `${reschedDate}T${reschedTime || '09:00'}`,
        timezone: reschedTz,
      });
      setRescheduleTargetId(null);
      setStrategySummary(`Post rescheduled to ${reschedDate} ${reschedTime} (${reschedTz}).`);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleTogglePause = async (post: Record<string, any>) => {
    setError(null);
    try {
      const endpoint = post.is_paused ? 'resume' : 'pause';
      await api.post(`/api/content/${post.id}/${endpoint}`, {});
      setStrategySummary(post.is_paused ? 'Scheduled job resumed.' : 'Scheduled job paused.');
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleCancelScheduled = async (postId: string) => {
    setError(null);
    try {
      await api.post(`/api/content/${postId}/cancel`, {});
      setStrategySummary('Scheduled post cancelled.');
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const shiftAnchor = (delta: number) => {
    const dt = new Date(`${anchorDate}T12:00:00Z`);
    const stepDays = timeframe === 'daily' ? 1 : timeframe === 'weekly' ? 7 : 30;
    dt.setUTCDate(dt.getUTCDate() + delta * stepDays);
    setAnchorDate(dt.toISOString().slice(0, 10));
  };

  const visibleDays = useMemo(() => {
    const count = timeframe === 'daily' ? 1 : timeframe === 'weekly' ? 7 : 30;
    const base = new Date(`${anchorDate}T12:00:00Z`);
    return Array.from({ length: count }).map((_, idx) => {
      const d = new Date(base.getTime() + idx * 86_400_000);
      const dateStr = d.toISOString().slice(0, 10);
      const dayPosts = items
        .filter((it) => {
          const target = it.scheduled_for || it.recommended_publish_time || it.created_at;
          return formatDateKeyInTz(target, it.schedule_timezone || workspaceTimezone) === dateStr;
        })
        .sort((a, b) =>
          String(a.scheduled_for || a.created_at).localeCompare(String(b.scheduled_for || b.created_at))
        );
      const dayEntries = planEntries.filter((en) => String(en.entry_date || '') === dateStr);
      return {
        dateStr,
        shortDay: d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
        label: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }),
        dayPosts,
        dayEntries,
        totalCount: dayPosts.length + dayEntries.length,
      };
    });
  }, [anchorDate, timeframe, items, planEntries, workspaceTimezone]);

  const chronologicalPosts = useMemo(() => {
    const validDates = new Set(visibleDays.map((d) => d.dateStr));
    return items
      .filter((it) => {
        const target = it.scheduled_for || it.recommended_publish_time || it.created_at;
        return validDates.has(formatDateKeyInTz(target, it.schedule_timezone || workspaceTimezone));
      })
      .sort((a, b) =>
        String(a.scheduled_for || a.created_at).localeCompare(String(b.scheduled_for || b.created_at))
      );
  }, [visibleDays, items, workspaceTimezone]);

  const maxDayLoad = Math.max(1, ...visibleDays.map((d) => d.totalCount));
  const totalPosts = visibleDays.reduce((s, d) => s + d.dayPosts.length, 0);
  const totalEntries = visibleDays.reduce((s, d) => s + d.dayEntries.length, 0);
  const coveredDays = visibleDays.filter((d) => d.totalCount > 0).length;

  const renderPostActions = (post: Record<string, any>) => {
    const canModify = !['PUBLISHED', 'PUBLISHING'].includes(post.lifecycle_status);
    const isScheduled = post.lifecycle_status === 'SCHEDULED';
    const isRescheduling = rescheduleTargetId === post.id;

    return (
      <div className="space-y-2 mt-2 pt-2 border-t border-[var(--border-subtle)]">
        <div className="flex flex-wrap items-center gap-1.5">
          {onEditInStudio && (
            <button
              type="button"
              onClick={() => onEditInStudio(post.id)}
              className="btn-secondary inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] cursor-pointer"
            >
              <Edit3 className="w-3 h-3" />
              <span>{canModify ? 'Edit' : 'Open'}</span>
            </button>
          )}
          {canModify && (
            <button
              type="button"
              onClick={() => {
                if (isRescheduling) {
                  setRescheduleTargetId(null);
                } else {
                  setRescheduleTargetId(post.id);
                  setReschedDate(
                    formatDateKeyInTz(post.scheduled_for || new Date().toISOString(), post.schedule_timezone || workspaceTimezone)
                  );
                  setReschedTz(post.schedule_timezone || workspaceTimezone || 'UTC');
                }
              }}
              className="btn-accent-subtle inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] cursor-pointer"
            >
              <Clock className="w-3 h-3" />
              <span>Reschedule</span>
            </button>
          )}
          {isScheduled && (
            <button
              type="button"
              onClick={() => void handleTogglePause(post)}
              className="btn-secondary inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] cursor-pointer"
            >
              {post.is_paused ? <Play className="w-3 h-3 text-[var(--accent-teal)]" /> : <Pause className="w-3 h-3 text-[var(--status-warning-text)]" />}
              <span>{post.is_paused ? 'Resume' : 'Pause'}</span>
            </button>
          )}
          {['SCHEDULED', 'REVIEW', 'APPROVED', 'AUTO_APPROVED'].includes(post.lifecycle_status) && (
            <button
              type="button"
              onClick={() => void handleCancelScheduled(post.id)}
              className="btn-danger px-2 py-1 rounded text-[10px] cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>

        {isRescheduling && (
          <div className="surface-card rounded-lg p-2 space-y-1.5 text-[11px]">
            <div className="grid grid-cols-1 gap-1.5">
              <input
                type="date"
                value={reschedDate}
                onChange={(e) => setReschedDate(e.target.value)}
                className="app-input px-2 py-1 rounded text-[11px]"
              />
              <div className="flex gap-1.5">
                <input
                  type="time"
                  value={reschedTime}
                  onChange={(e) => setReschedTime(e.target.value)}
                  className="app-input flex-1 px-2 py-1 rounded text-[11px]"
                />
                <select
                  aria-label="Reschedule timezone"
                  value={reschedTz}
                  onChange={(e) => setReschedTz(e.target.value)}
                  className="app-input flex-1 px-2 py-1 rounded text-[11px]"
                >
                  {Array.from(new Set([workspaceTimezone || 'UTC', ...TIMEZONE_LIST])).map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => void handleQuickReschedule(post.id)}
                className="btn-primary px-2.5 py-1 rounded text-[10px] cursor-pointer"
              >
                Save Time
              </button>
              <button
                type="button"
                onClick={() => setRescheduleTargetId(null)}
                className="btn-secondary px-2 py-1 rounded text-[10px] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Content Calendar</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Schedule and manage both Custom and AI posts across daily, weekly, and monthly views.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onNewScheduledPost && (
            <button
              type="button"
              onClick={onNewScheduledPost}
              className="btn-teal inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Schedule Post</span>
            </button>
          )}
          <select
            aria-label="Calendar Page Filter"
            value={planPageId}
            onChange={(e) => setPlanPageId(e.target.value)}
            className="app-input px-3 py-2 rounded-lg text-xs"
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.page_name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleGenerateCalendar}
            disabled={generating || !planPageId}
            className="btn-primary inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{generating ? 'Planning 7 Days...' : 'AI Strategic Calendar'}</span>
          </button>
          <button
            type="button"
            onClick={handleGeneratePlan}
            disabled={planning || !planPageId}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
            <span>{planning ? 'Planning...' : 'AI Weekly Plan'}</span>
          </button>
        </div>
      </div>

      {/* Controls: Timeframe (Daily / Weekly / Monthly) + View Mode (Calendar / List / Timeline) + Date Nav */}
      <div className="surface-card rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="segmented-track flex gap-1 p-1 rounded-xl">
            {(['daily', 'weekly', 'monthly'] as const).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={`px-3 py-1 rounded-lg text-xs font-medium capitalize cursor-pointer ${
                  timeframe === tf ? 'segmented-item-active' : 'segmented-item-idle'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <div className="segmented-track flex gap-1 p-1 rounded-xl">
            {(['calendar', 'list', 'timeline'] as const).map((vm) => (
              <button
                key={vm}
                type="button"
                onClick={() => setViewMode(vm)}
                className={`px-3 py-1 rounded-lg text-xs font-medium capitalize cursor-pointer ${
                  viewMode === vm ? 'segmented-item-active' : 'segmented-item-idle'
                }`}
              >
                {vm}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            aria-label="Previous range"
            onClick={() => shiftAnchor(-1)}
            className="btn-secondary p-1.5 rounded-lg cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <input
            type="date"
            aria-label="Calendar start date"
            value={anchorDate}
            onChange={(e) => setAnchorDate(e.target.value)}
            className="app-input px-2.5 py-1 rounded-lg text-xs font-mono"
          />
          <button
            type="button"
            onClick={() => setAnchorDate(new Date().toISOString().slice(0, 10))}
            className="btn-secondary px-2.5 py-1 rounded-lg text-xs cursor-pointer"
          >
            Today
          </button>
          <button
            type="button"
            aria-label="Next range"
            onClick={() => shiftAnchor(1)}
            className="btn-secondary p-1.5 rounded-lg cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scheduling Density & Coverage Strip */}
      <div className="surface-card rounded-2xl p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        <div className="lg:col-span-5 flex flex-wrap items-center gap-6">
          <div>
            <div className="text-[11px] text-[var(--text-muted)] uppercase tracking-wider">Posts in Window</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-[var(--accent-cyan)] mt-0.5">
              {totalPosts}
            </div>
          </div>
          <div className="h-8 w-px bg-[var(--border-subtle)] hidden sm:block" />
          <div>
            <div className="text-[11px] text-[var(--text-muted)] uppercase tracking-wider">AI Plan Slots</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-[var(--accent-teal-hover)] mt-0.5">
              {totalEntries}
            </div>
          </div>
          <div className="h-8 w-px bg-[var(--border-subtle)] hidden sm:block" />
          <div>
            <div className="text-[11px] text-[var(--text-muted)] uppercase tracking-wider">Active Days</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-0.5">
              {coveredDays}/{visibleDays.length}
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 space-y-2">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <BarChart3 className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
              <span>Cadence Overview</span>
            </span>
            <span className="font-mono">Cyan = Posts · Teal = Planned Slots</span>
          </div>
          <div
            className="grid gap-1.5 items-end h-12"
            style={{ gridTemplateColumns: `repeat(${Math.min(visibleDays.length, 15)}, minmax(0, 1fr))` }}
          >
            {visibleDays.slice(0, 15).map((day) => {
              const postH = day.dayPosts.length > 0 ? Math.max(20, Math.round((day.dayPosts.length / maxDayLoad) * 100)) : 0;
              const entryH =
                day.dayEntries.length > 0 ? Math.max(20, Math.round((day.dayEntries.length / maxDayLoad) * 100)) : 0;
              return (
                <div key={day.dateStr} className="flex flex-col items-center gap-1 h-full justify-end">
                  <div className="w-full flex items-end justify-center gap-0.5 h-8 bg-[var(--bg-inset)] rounded-md px-0.5 pb-0.5">
                    {postH > 0 && (
                      <div
                        className="w-2 rounded-t-xs bg-[var(--accent-cyan)]"
                        style={{ height: `${postH}%` }}
                        title={`${day.dayPosts.length} posts`}
                      />
                    )}
                    {entryH > 0 && (
                      <div
                        className="w-2 rounded-t-xs bg-[var(--accent-teal)]"
                        style={{ height: `${entryH}%` }}
                        title={`${day.dayEntries.length} planned`}
                      />
                    )}
                  </div>
                  <span className="text-[9px] font-mono text-[var(--text-muted)] truncate">
                    {timeframe === 'monthly' ? day.dateStr.slice(8) : day.shortDay}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {strategySummary && (
        <div className="px-4 py-3 rounded-xl banner-info text-xs">
          {strategySummary}
        </div>
      )}
      {error && (
        <div className="px-4 py-3 rounded-xl banner-error text-xs">
          {error}
        </div>
      )}

      {/* CALENDAR GRID VIEW */}
      {viewMode === 'calendar' && (
        <div
          className={`grid gap-3 ${
            timeframe === 'daily'
              ? 'grid-cols-1'
              : timeframe === 'weekly'
                ? 'grid-cols-1 md:grid-cols-7'
                : 'grid-cols-1 sm:grid-cols-2 md:grid-cols-5 lg:grid-cols-6'
          }`}
        >
          {visibleDays.map((day) => (
            <div key={day.dateStr} className="surface-card rounded-xl p-3.5 min-h-[220px] flex flex-col">
              <div className="pb-2 mb-2 border-b border-[var(--border-subtle)] space-y-1.5">
                <div className="text-xs font-medium text-[var(--accent-cyan)] flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <CalIcon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{day.label}</span>
                  </span>
                  <span className="text-[10px] font-mono tabular-nums text-[var(--text-muted)] shrink-0">
                    {day.totalCount}
                  </span>
                </div>
                <div className="h-1 w-full rounded-sm bg-[var(--bg-inset)] overflow-hidden">
                  <div
                    className="h-full rounded-sm bg-[var(--accent-cyan)] transition-all duration-300"
                    style={{ width: day.totalCount > 0 ? `${Math.max(12, Math.round((day.totalCount / maxDayLoad) * 100))}%` : '0%' }}
                  />
                </div>
              </div>

              <div className="space-y-2 flex-1">
                {day.dayEntries.map((en) => (
                  <div
                    key={en.id}
                    className="surface-inset p-2.5 rounded-lg text-xs border border-dashed border-[var(--border-selected)]"
                  >
                    <div className="font-medium text-[var(--text-primary)] line-clamp-2">{en.topic || '(untitled)'}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-1 flex items-center gap-1 flex-wrap">
                      <span className="uppercase tracking-wide font-mono text-[10px] text-[var(--accent-teal-hover)]">
                        {en.category}
                      </span>
                      <span>· {en.status}</span>
                    </div>
                    {en.status === 'PLANNED' && (
                      <div className="flex gap-1.5 mt-2">
                        <button
                          type="button"
                          onClick={() => void setEntryStatus(en.id, 'APPROVED')}
                          className="btn-success text-[10px] px-2 py-0.5 rounded cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void setEntryStatus(en.id, 'SKIPPED')}
                          className="btn-secondary text-[10px] px-2 py-0.5 rounded text-[var(--text-muted)] cursor-pointer"
                        >
                          Skip
                        </button>
                      </div>
                    )}
                  </div>
                ))}

                {day.dayPosts.map((post) => {
                  const tz = post.schedule_timezone || workspaceTimezone || 'UTC';
                  const timeLabel = formatInTz(post.scheduled_for || post.created_at, tz);
                  return (
                    <div key={post.id} className="surface-inset p-2.5 rounded-lg text-xs">
                      {post.media_url && post.post_format !== 'video' && (
                        <img
                          src={resolveMediaUrl(post.media_url)}
                          alt=""
                          className="w-full h-16 object-cover rounded-md mb-2 border border-[var(--border-subtle)]"
                        />
                      )}
                      <div className="flex items-center justify-between gap-1 text-[10px] font-mono mb-1">
                        <span className={post.content_origin === 'custom' ? 'text-[var(--accent-teal)]' : 'text-[var(--accent-cyan)]'}>
                          {originLabel(post.content_origin)}
                        </span>
                        <span className="text-[var(--text-muted)]">
                          {post.is_paused ? 'PAUSED' : post.lifecycle_status}
                        </span>
                      </div>
                      <div className="font-medium text-[var(--text-primary)] line-clamp-2">
                        {post.headline || post.body_text?.slice(0, 60) || '(no caption)'}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-1">
                        {post.page_name}
                        {Array.isArray(post.target_page_ids) && post.target_page_ids.length > 1
                          ? ` +${post.target_page_ids.length - 1}`
                          : ''}
                      </div>
                      {post.scheduled_for && (
                        <div className="text-[10px] font-mono tabular-nums text-[var(--accent-cyan)] mt-0.5">
                          {timeLabel} ({tz})
                        </div>
                      )}
                      {renderPostActions(post)}
                    </div>
                  );
                })}

                {day.dayPosts.length === 0 && day.dayEntries.length === 0 && (
                  <div className="text-[11px] text-[var(--text-muted)] py-6 text-center">No posts scheduled</div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* LIST VIEW */}
      {viewMode === 'list' && (
        <div className="surface-card rounded-2xl divide-y divide-[var(--border-subtle)]">
          {chronologicalPosts.length === 0 ? (
            <div className="p-10 text-center text-sm text-[var(--text-muted)]">
              No posts scheduled or drafted in this window.
            </div>
          ) : (
            chronologicalPosts.map((post) => {
              const tz = post.schedule_timezone || workspaceTimezone || 'UTC';
              return (
                <div key={post.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    {post.media_url ? (
                      post.post_format === 'video' ? (
                        <div className="w-16 h-14 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-default)] flex items-center justify-center shrink-0">
                          <Video className="w-5 h-5 text-[var(--accent-cyan)]" />
                        </div>
                      ) : (
                        <img
                          src={resolveMediaUrl(post.media_url)}
                          alt=""
                          className="w-16 h-14 rounded-lg object-cover border border-[var(--border-default)] shrink-0"
                        />
                      )
                    ) : (
                      <div className="w-16 h-14 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-default)] flex items-center justify-center shrink-0 text-[var(--text-muted)]">
                        {post.post_format === 'link' ? <Link2 className="w-4 h-4" /> : <PenTool className="w-4 h-4" />}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        <span className="font-mono text-[var(--accent-cyan)]">{originLabel(post.content_origin)}</span>
                        <span>·</span>
                        <span className="font-mono text-[var(--text-primary)]">{post.lifecycle_status}</span>
                        {post.is_paused && (
                          <>
                            <span>·</span>
                            <span className="font-mono text-[var(--status-warning-text)]">PAUSED</span>
                          </>
                        )}
                        <span>·</span>
                        <span>
                          {post.page_name}
                          {Array.isArray(post.target_page_ids) && post.target_page_ids.length > 1
                            ? ` (+${post.target_page_ids.length - 1} Pages)`
                            : ''}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-[var(--text-primary)] truncate mt-0.5">
                        {post.headline || post.body_text?.slice(0, 80) || '(untitled post)'}
                      </div>
                      <div className="text-xs text-[var(--text-muted)] font-mono tabular-nums mt-0.5">
                        {post.scheduled_for
                          ? `Scheduled: ${formatInTz(post.scheduled_for, tz)} (${tz})`
                          : `Created: ${formatInTz(post.created_at, tz)}`}
                      </div>
                    </div>
                  </div>
                  <div className="md:w-72 shrink-0">{renderPostActions(post)}</div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TIMELINE VIEW */}
      {viewMode === 'timeline' && (
        <div className="surface-card rounded-2xl p-6 space-y-5">
          {visibleDays.filter((d) => d.dayPosts.length > 0).length === 0 ? (
            <div className="py-8 text-center text-sm text-[var(--text-muted)]">
              No scheduled or drafted posts along the timeline for this period.
            </div>
          ) : (
            visibleDays
              .filter((d) => d.dayPosts.length > 0)
              .map((day) => (
                <div key={day.dateStr} className="relative pl-6 border-l border-[var(--border-strong)] space-y-3">
                  <div className="text-xs font-semibold text-[var(--accent-cyan)]">{day.label}</div>
                  {day.dayPosts.map((post) => {
                    const tz = post.schedule_timezone || workspaceTimezone || 'UTC';
                    return (
                      <div key={post.id} className="surface-inset rounded-xl p-3.5 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[var(--text-primary)] font-semibold">
                            {formatInTz(post.scheduled_for || post.created_at, tz)} ({tz})
                          </span>
                          <span className="font-mono text-[var(--text-muted)]">
                            {originLabel(post.content_origin)} · {post.post_format} · {post.is_paused ? 'PAUSED' : post.lifecycle_status}
                          </span>
                        </div>
                        <div className="text-sm font-medium text-[var(--text-primary)]">
                          {post.headline || post.body_text?.slice(0, 90) || '(untitled post)'}
                        </div>
                        <div className="text-[var(--text-secondary)]">{post.page_name}</div>
                        {renderPostActions(post)}
                      </div>
                    );
                  })}
                </div>
              ))
          )}
        </div>
      )}
    </div>
  );
};

export const PublishingQueueView: React.FC<{
  api: ApiClient;
  pages?: PageSummary[];
  selectedPageId: string;
  workspaceTimezone?: string;
  onEditInStudio?: (contentId: string) => void;
  onCreatePost?: (mode: 'ai' | 'custom') => void;
}> = ({
  api,
  pages = [],
  selectedPageId,
  workspaceTimezone = 'UTC',
  onEditInStudio,
  onCreatePost,
}) => {
  const [items, setItems] = useState<Array<Record<string, any>>>([]);
  const [history, setHistory] = useState<Array<Record<string, any>>>([]);

  // Rich Library & Queue Filters
  const [libraryTab, setLibraryTab] = useState<string>('ALL');
  const [pageFilter, setPageFilter] = useState<string>(selectedPageId !== 'all' ? selectedPageId : 'ALL');
  const [mediaFilter, setMediaFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<string>('newest');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [scheduleInput, setScheduleInput] = useState<Record<string, string>>({});
  const [scheduleTzInput, setScheduleTzInput] = useState<Record<string, string>>({});
  const [editNotesInput, setEditNotesInput] = useState<Record<string, string>>({});
  const [requestingEditsId, setRequestingEditsId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackTone, setFeedbackTone] = useState<'info' | 'error' | 'success'>('info');
  const [approvalHistory, setApprovalHistory] = useState<Record<string, Array<Record<string, any>>>>({});
  const [historyLoading, setHistoryLoading] = useState<Record<string, boolean>>({});
  const [confirmRejectId, setConfirmRejectId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    setPageFilter(selectedPageId !== 'all' ? selectedPageId : 'ALL');
  }, [selectedPageId]);

  const load = async () => {
    const q = new URLSearchParams();
    if (pageFilter && pageFilter !== 'ALL') q.set('pageId', pageFilter);
    if (libraryTab === 'AI_GENERATED') q.set('origin', 'ai_generated');
    else if (libraryTab === 'CUSTOM') q.set('origin', 'custom');
    else if (libraryTab !== 'ALL') q.set('status', libraryTab);

    if (mediaFilter !== 'ALL') q.set('mediaType', mediaFilter);
    if (fromDate) q.set('fromDate', fromDate);
    if (toDate) q.set('toDate', toDate);
    if (searchQuery.trim()) q.set('search', searchQuery.trim());
    if (sortBy) q.set('sort', sortBy);

    const [contentRes, histRes] = await Promise.all([
      api.get<{ items: Array<Record<string, any>> }>(`/api/content?${q.toString()}`),
      api.get<{ posts: Array<Record<string, any>> }>('/api/publishing/history'),
    ]);
    setItems(contentRes.items);
    setHistory(histRes.posts);
  };

  useEffect(() => {
    void load();
  }, [libraryTab, pageFilter, mediaFilter, fromDate, toDate, searchQuery, sortBy]);

  const handleAction = async (
    id: string,
    action: 'approve' | 'reject' | 'cancel' | 'publish-now' | 'submit-approval' | 'pause' | 'resume',
    extraBody?: Record<string, unknown>
  ) => {
    setFeedback(null);
    try {
      const tz = scheduleTzInput[id] || workspaceTimezone || 'UTC';
      const body =
        extraBody ??
        (action === 'approve' && scheduleInput[id]
          ? { scheduledFor: scheduleInput[id], timezone: tz }
          : undefined);
      const res = await api.post<any>(`/api/content/${id}/${action}`, body || {});
      setConfirmRejectId(null);
      setFeedbackTone('success');
      if (action === 'publish-now') {
        const msg =
          typeof res.succeededCount === 'number'
            ? `Published to ${res.succeededCount} of ${res.results?.length || 1} Page(s).`
            : `Published in ${res.mode || 'LIVE_META'} mode (${res.metaPostId || 'confirmed'}).`;
        setFeedback(msg);
        void sendNotification('Post Published', { body: msg });
      } else if (action === 'pause') {
        setFeedback('Scheduled post paused.');
      } else if (action === 'resume') {
        setFeedback('Scheduled post resumed.');
      } else if (action === 'cancel') {
        setFeedback('Scheduled post cancelled.');
      } else if (action === 'submit-approval') {
        setFeedback('Post submitted for operator approval.');
      } else {
        setFeedback('Updated post lifecycle status.');
      }
      await load();
    } catch (err: any) {
      setFeedbackTone('error');
      setFeedback(err.message);
      if (action === 'publish-now') {
        void sendNotification('Publishing Failed', { body: err.message });
      }
    }
  };

  const handleRequestEdits = async (id: string) => {
    const notes = (editNotesInput[id] || '').trim();
    if (!notes) {
      setFeedbackTone('error');
      setFeedback('Enter edit instructions before sending a post back for edits.');
      return;
    }
    try {
      await api.post(`/api/content/${id}/request-edits`, { notes });
      setRequestingEditsId(null);
      setFeedbackTone('info');
      setFeedback('Sent post back to Draft with edit instructions.');
      await load();
    } catch (err: any) {
      setFeedbackTone('error');
      setFeedback(err.message);
    }
  };

  const handleDuplicate = async (id: string, openInStudio = false) => {
    try {
      const res = await api.post<{ item: Record<string, any> }>(`/api/content/${id}/duplicate`, {});
      setFeedbackTone('success');
      setFeedback('Post duplicated as a new editable draft.');
      await load();
      if (openInStudio && onEditInStudio && res.item?.id) {
        onEditInStudio(res.item.id);
      }
    } catch (err: any) {
      setFeedbackTone('error');
      setFeedback(err.message);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.del(`/api/content/${id}`);
      setConfirmDeleteId(null);
      setFeedbackTone('info');
      setFeedback('Post deleted.');
      await load();
    } catch (err: any) {
      setFeedbackTone('error');
      setFeedback(err.message);
    }
  };

  const handleCheckFreshness = async (id: string) => {
    setFeedback(null);
    try {
      const res = await api.post<any>(`/api/content/${id}/freshness-check`);
      setFeedbackTone('info');
      setFeedback(
        res.freshnessWarning
          ? `Freshness check: ${res.maxSimilarityScore}% overlap (${res.freshnessWarning}).`
          : `Freshness check passed (${res.maxSimilarityScore ?? 0}% overlap with recent content).`
      );
      await load();
    } catch (err: any) {
      setFeedbackTone('error');
      setFeedback(err.message);
    }
  };

  const handleCheckDuplicate = async (id: string) => {
    setFeedback(null);
    try {
      const res = await api.post<any>(`/api/content/${id}/duplicate-check`);
      setFeedbackTone('info');
      const color = res.status === 'UNIQUE' ? 'OK' : res.status;
      setFeedback(
        `${color}: ${res.reason} ${res.recommendedAction ? `— ${res.recommendedAction}` : ''} (score ${res.similarityScore ?? 0})`
      );
      await load();
    } catch (err: any) {
      setFeedbackTone('error');
      setFeedback(err.message);
    }
  };

  const handleSaveEdit = async (id: string) => {
    await api.patch(`/api/content/${id}`, { bodyText: editBody });
    setEditingId(null);
    await load();
  };

  const handleLoadApprovals = async (id: string) => {
    setHistoryLoading((s) => ({ ...s, [id]: true }));
    try {
      const r = await api.get<{ approvals: Array<Record<string, any>> }>(`/api/content/${id}/approvals`);
      setApprovalHistory((s) => ({ ...s, [id]: r.approvals }));
    } catch (err: any) {
      setFeedbackTone('error');
      setFeedback(err.message);
    } finally {
      setHistoryLoading((s) => ({ ...s, [id]: false }));
    }
  };

  const libraryTabs: Array<{ id: string; label: string }> = [
    { id: 'ALL', label: 'All Content' },
    { id: 'AI_GENERATED', label: 'AI Generated' },
    { id: 'CUSTOM', label: 'Custom' },
    { id: 'DRAFT', label: 'Drafts' },
    { id: 'SCHEDULED', label: 'Scheduled' },
    { id: 'AWAITING_APPROVAL', label: 'Awaiting Approval' },
    { id: 'PUBLISHED', label: 'Published' },
    { id: 'FAILED', label: 'Failed' },
    { id: 'CANCELLED', label: 'Cancelled' },
  ];

  const reviewCount = items.filter((i) => i.lifecycle_status === 'REVIEW').length;
  const scheduledCount = items.filter((i) =>
    ['SCHEDULED', 'AUTO_APPROVED', 'APPROVED'].includes(i.lifecycle_status)
  ).length;
  const publishedCount = items.filter((i) => i.lifecycle_status === 'PUBLISHED').length;
  const otherCount = Math.max(0, items.length - reviewCount - scheduledCount - publishedCount);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Content Library &amp; Publishing Queue</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Unified lifecycle queue for all Custom and AI posts: draft, review, schedule, pause/resume, duplicate, or publish.
          </p>
        </div>

        {onCreatePost && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onCreatePost('custom')}
              className="btn-teal inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
            >
              <PenTool className="w-3.5 h-3.5" />
              <span>Create Custom Post</span>
            </button>
            <button
              type="button"
              onClick={() => onCreatePost('ai')}
              className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Generate AI Post</span>
            </button>
          </div>
        )}
      </div>

      {(() => {
        const scopedHistory =
          pageFilter !== 'ALL' ? history.filter((h) => h.page_id === pageFilter) : history;
        const publishedInHistory = scopedHistory.filter((h) => h.status === 'PUBLISHED').length;
        const avgWords =
          items.length > 0
            ? Math.round(items.reduce((sum, i) => sum + Number(i.word_count || 0), 0) / items.length)
            : 0;
        const wordSeries: KpiSeriesPoint[] = items
          .slice(0, 10)
          .reverse()
          .map((i) => ({ label: i.headline || 'Custom', value: Number(i.word_count || 0) }));
        const totalDisplayed = items.length;
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-stretch">
            <KpiCard
              title="Published Posts"
              value={publishedInHistory}
              tone={publishedInHistory > 0 ? 'success' : 'default'}
              visualization={scopedHistory.length > 0 ? 'ring' : 'none'}
              progress={scopedHistory.length > 0 ? { value: publishedInHistory, max: scopedHistory.length } : null}
              comparisonLabel={scopedHistory.length > 0 ? `${scopedHistory.length} publish attempts` : 'No attempts yet'}
              chartColor="teal"
            />
            <KpiCard
              title="Awaiting Review"
              value={reviewCount}
              tone={reviewCount > 0 ? 'warning' : 'default'}
              visualization={totalDisplayed > 0 ? 'progress' : 'none'}
              progress={totalDisplayed > 0 ? { value: reviewCount, max: totalDisplayed, label: 'Of view' } : null}
              comparisonLabel={reviewCount > 0 ? 'Needs operator sign-off' : 'No pending reviews'}
              chartColor={reviewCount > 0 ? 'warning' : 'teal'}
            />
            <KpiCard
              title="Approved & Scheduled"
              value={scheduledCount}
              visualization={totalDisplayed > 0 ? 'progress' : 'none'}
              progress={totalDisplayed > 0 ? { value: scheduledCount, max: totalDisplayed, label: 'Ready' } : null}
              comparisonLabel={`${totalDisplayed} item(s) in view`}
              chartColor="cyan"
            />
            <KpiCard
              title="Avg Post Length"
              value={avgWords}
              unit="words"
              visualization={wordSeries.length >= 2 ? 'bar' : 'none'}
              series={wordSeries}
              comparisonLabel={items.length > 0 ? 'Across filtered posts' : 'No posts in view'}
              chartColor="cyan"
            />
          </div>
        );
      })()}

      {/* Pipeline Stage Breakdown Bar */}
      {items.length > 0 && (
        <div className="surface-card rounded-2xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[var(--text-primary)]">Queue Lifecycle Mix</span>
            <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-[11px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[var(--status-warning)]" />
                Review: {reviewCount}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[var(--accent-cyan)]" />
                Ready / Scheduled: {scheduledCount}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[var(--accent-teal)]" />
                Published: {publishedCount}
              </span>
              {otherCount > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[var(--text-muted)]" />
                  Draft / Other: {otherCount}
                </span>
              )}
            </div>
          </div>
          <div className="h-2.5 w-full rounded-sm bg-[var(--bg-inset)] overflow-hidden flex gap-0.5">
            {reviewCount > 0 && (
              <div style={{ width: `${(reviewCount / items.length) * 100}%`, backgroundColor: 'var(--status-warning)' }} />
            )}
            {scheduledCount > 0 && (
              <div style={{ width: `${(scheduledCount / items.length) * 100}%`, backgroundColor: 'var(--accent-cyan)' }} />
            )}
            {publishedCount > 0 && (
              <div style={{ width: `${(publishedCount / items.length) * 100}%`, backgroundColor: 'var(--accent-teal)' }} />
            )}
            {otherCount > 0 && (
              <div style={{ width: `${(otherCount / items.length) * 100}%`, backgroundColor: 'var(--text-muted)' }} />
            )}
          </div>
        </div>
      )}

      {/* Primary Filter Tabs */}
      <div className="segmented-track flex flex-wrap gap-1.5 p-1 rounded-xl">
        {libraryTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setLibraryTab(t.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              libraryTab === t.id ? 'segmented-item-active' : 'segmented-item-idle'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Multi-Facet Search, Page, Media Format, Date & Sort Filter Bar */}
      <div className="surface-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="lg:col-span-2 relative flex items-center">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 pointer-events-none" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search captions, headlines, hashtags..."
            className="app-input w-full pl-8 pr-3 py-2 rounded-lg text-xs"
          />
        </div>

        <select
          aria-label="Filter by Page"
          value={pageFilter}
          onChange={(e) => setPageFilter(e.target.value)}
          className="app-input px-3 py-2 rounded-lg text-xs"
        >
          <option value="ALL">All Pages</option>
          {pages.map((p) => (
            <option key={p.id} value={p.id}>
              {p.page_name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by Media Format"
          value={mediaFilter}
          onChange={(e) => setMediaFilter(e.target.value)}
          className="app-input px-3 py-2 rounded-lg text-xs"
        >
          <option value="ALL">All Formats</option>
          <option value="text">Text Only</option>
          <option value="link">Link Post</option>
          <option value="photo">Single Photo</option>
          <option value="multi_photo">Multi-Photo</option>
          <option value="video">Video</option>
        </select>

        <div className="flex items-center gap-1.5">
          <input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="app-input w-full px-2 py-2 rounded-lg text-xs"
          />
          <input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="app-input w-full px-2 py-2 rounded-lg text-xs"
          />
        </div>

        <select
          aria-label="Sort posts"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          className="app-input px-3 py-2 rounded-lg text-xs"
        >
          <option value="newest">Sort: Newest</option>
          <option value="oldest">Sort: Oldest</option>
          <option value="scheduled_asc">Scheduled Soonest</option>
          <option value="scheduled_desc">Scheduled Latest</option>
        </select>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl text-sm ${
            feedbackTone === 'error'
              ? 'banner-error'
              : feedbackTone === 'success'
                ? 'banner-success'
                : 'banner-info'
          }`}
        >
          {feedback}
        </div>
      )}

      {items.length === 0 ? (
        <div className="surface-card rounded-2xl p-10 text-center text-sm text-[var(--text-muted)]">
          No posts match your filters yet. Create a Custom Post or generate an AI campaign in Content Studio.
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const simScore = Number(item.max_similarity_score ?? 0);
            const confScore = Math.max(0, Math.min(100, Number(item.confidence_score ?? 0)));
            const isRejectConfirm = confirmRejectId === item.id;
            const isDeleteConfirm = confirmDeleteId === item.id;
            const attachments = Array.isArray(item.attachments) ? item.attachments : [];
            const pageTargets = Array.isArray(item.pageTargets) ? item.pageTargets : [];
            const isPublished = item.lifecycle_status === 'PUBLISHED';
            const canDelete = ['DRAFT', 'CANCELLED', 'FAILED', 'REJECTED', 'REVIEW'].includes(item.lifecycle_status);
            const tz = item.schedule_timezone || workspaceTimezone || 'UTC';

            return (
              <div key={item.id} className="surface-card rounded-2xl p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-3 space-y-3">
                  <div className="relative rounded-xl overflow-hidden border border-[var(--border-default)] bg-[var(--bg-inset)]">
                    {item.post_format === 'video' && attachments[0]?.mediaUrl ? (
                      <video controls src={resolveMediaUrl(attachments[0].mediaUrl)} className="w-full h-44 bg-black" />
                    ) : item.media_url ? (
                      <img
                        src={resolveMediaUrl(item.media_url)}
                        alt={item.headline || 'Post attachment'}
                        referrerPolicy="no-referrer"
                        className="w-full h-44 object-cover"
                      />
                    ) : (
                      <div className="h-44 flex flex-col items-center justify-center gap-1.5 text-xs text-[var(--text-muted)]">
                        {item.post_format === 'link' ? (
                          <>
                            <Link2 className="w-5 h-5 text-[var(--accent-cyan)]" />
                            <span>Link Post</span>
                          </>
                        ) : (
                          <>
                            <ImageIcon className="w-5 h-5 opacity-60" />
                            <span>Text-Only Post</span>
                          </>
                        )}
                      </div>
                    )}

                    {attachments.length > 1 && (
                      <span className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-[var(--bg-app)]/85 border border-[var(--border-default)] text-[10px] font-mono text-[var(--text-primary)]">
                        {attachments.length} photos
                      </span>
                    )}
                  </div>

                  {/* Confidence & Freshness Similarity Gauges */}
                  <div className="surface-inset rounded-xl p-3 space-y-2.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--text-muted)]">Origin</span>
                      <span
                        className={`font-mono font-semibold ${
                          item.content_origin === 'custom' ? 'text-[var(--accent-teal)]' : 'text-[var(--accent-cyan)]'
                        }`}
                      >
                        {originLabel(item.content_origin)} · {String(item.post_format || 'text').replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between">
                        <span className="text-[var(--text-muted)]">Confidence</span>
                        <span className="font-mono tabular-nums font-medium text-[var(--accent-cyan)]">
                          {confScore}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                        <div
                          className="h-full rounded-sm bg-[var(--accent-cyan)]"
                          style={{ width: `${Math.max(4, confScore)}%` }}
                        />
                      </div>
                    </div>

                    {item.max_similarity_score !== null && item.max_similarity_score !== undefined && (
                      <div className="space-y-1">
                        <div className="flex justify-between">
                          <span className="text-[var(--text-muted)]">Similarity Overlap</span>
                          <span
                            className={`font-mono tabular-nums font-medium ${
                              simScore >= 35 ? 'text-[var(--status-warning-text)]' : 'text-[var(--accent-teal-hover)]'
                            }`}
                          >
                            {simScore}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                          <div
                            className="h-full rounded-sm"
                            style={{
                              width: `${Math.max(4, Math.min(100, simScore))}%`,
                              backgroundColor: simScore >= 35 ? 'var(--status-warning)' : 'var(--accent-teal)',
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="lg:col-span-9 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-[var(--text-muted)] flex flex-wrap items-center gap-1.5">
                      <span className="text-[var(--accent-cyan)] font-medium">{item.page_name}</span>
                      {pageTargets.length > 1 && (
                        <span className="font-mono text-[var(--text-secondary)]">
                          (+{pageTargets.length - 1} more)
                        </span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[var(--text-primary)]">{item.lifecycle_status}</span>
                      {item.is_paused && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[var(--status-warning-text)]">PAUSED</span>
                        </>
                      )}
                      {item.scheduled_for && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-[var(--accent-teal-hover)]">
                            Scheduled {formatInTz(item.scheduled_for, tz)} ({tz})
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums font-mono">{item.word_count} words</span>
                    </div>

                    {item.published_permalink_url && (
                      <a
                        href={item.published_permalink_url}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] shrink-0"
                      >
                        <ExternalLink className="w-3 h-3 text-[var(--accent-cyan)]" />
                        <span>View on Facebook</span>
                      </a>
                    )}
                  </div>

                  <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                    {item.headline || item.body_text?.slice(0, 72) || '(Untitled Post)'}
                  </h3>

                  {item.edit_notes && (
                    <div className="px-3 py-2 rounded-lg banner-warning text-xs flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>Edits Requested: {item.edit_notes}</span>
                    </div>
                  )}

                  {item.link_url && (
                    <div className="text-xs text-[var(--accent-cyan)] truncate">
                      Link: <a href={item.link_url} target="_blank" rel="noreferrer" className="underline">{item.link_url}</a>
                    </div>
                  )}

                  {/* Per-Page Target Breakdown when Multi-Page */}
                  {pageTargets.length > 1 && (
                    <div className="surface-inset rounded-xl p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      {pageTargets.map((pt: any) => (
                        <div key={pt.pageId} className="flex items-center justify-between gap-2">
                          <span className="truncate text-[var(--text-secondary)]">{pt.pageName || pt.pageId}</span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`font-mono ${
                                pt.status === 'PUBLISHED'
                                  ? 'text-[var(--status-success-text)]'
                                  : pt.status === 'FAILED'
                                    ? 'text-[var(--status-error-text)]'
                                    : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {pt.status}
                            </span>
                            {pt.permalinkUrl && (
                              <a href={pt.permalinkUrl} target="_blank" rel="noreferrer" className="text-[var(--accent-cyan)]">
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {item.freshness_warning && (
                    <div className="text-xs text-[var(--status-warning-text)]">
                      Freshness guard: {item.freshness_warning}
                    </div>
                  )}

                  {item.approval_reason && (
                    <div className="text-xs text-[var(--status-warning-text)]">
                      Approval note: {item.approval_reason}
                    </div>
                  )}

                  <div className="text-xs">
                    <button
                      type="button"
                      onClick={() => handleLoadApprovals(item.id)}
                      className="btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[10px] cursor-pointer"
                    >
                      {historyLoading[item.id] ? 'Loading…' : 'Approval history'}
                    </button>
                    {Array.isArray(approvalHistory[item.id]) && approvalHistory[item.id].length > 0 && (
                      <ul className="mt-2 space-y-1 text-[var(--text-muted)]">
                        {approvalHistory[item.id].map((a) => (
                          <li key={a.id} className="text-[11px]">
                            <span className="font-mono text-[var(--text-primary)]">{a.action_type || a.decision}</span>
                            {' · '}
                            {a.reviewer_name || 'system'}
                            {' · '}
                            {a.created_at}
                            {a.notes ? ` — ${a.notes}` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                    {Array.isArray(approvalHistory[item.id]) && approvalHistory[item.id].length === 0 && (
                      <span className="ml-2 text-[11px] text-[var(--text-muted)]">No approvals recorded yet.</span>
                    )}
                  </div>

                  {editingId === item.id ? (
                    <div className="space-y-2">
                      <textarea
                        rows={6}
                        value={editBody}
                        onChange={(e) => setEditBody(e.target.value)}
                        className="app-input w-full px-3 py-2 rounded-lg text-sm"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(item.id)}
                          className="btn-primary px-3 py-1.5 rounded text-xs cursor-pointer"
                        >
                          Save Text
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="btn-secondary px-3 py-1.5 rounded text-xs cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-[var(--text-secondary)] whitespace-pre-line line-clamp-5">{item.body_text}</p>
                  )}

                  {requestingEditsId === item.id && (
                    <div className="surface-inset rounded-xl p-3 flex flex-wrap items-center gap-2">
                      <input
                        value={editNotesInput[item.id] || ''}
                        onChange={(e) => setEditNotesInput({ ...editNotesInput, [item.id]: e.target.value })}
                        placeholder="Describe requested caption or media edits..."
                        className="app-input flex-1 min-w-[200px] px-3 py-1.5 rounded-lg text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => void handleRequestEdits(item.id)}
                        className="btn-warning px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                      >
                        Send Back to Draft
                      </button>
                      <button
                        type="button"
                        onClick={() => setRequestingEditsId(null)}
                        className="btn-secondary px-2.5 py-1.5 rounded-lg text-xs cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2">
                    {!isPublished && onEditInStudio && (
                      <button
                        type="button"
                        onClick={() => onEditInStudio(item.id)}
                        className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit in Studio</span>
                      </button>
                    )}

                    {!isPublished && !onEditInStudio && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(item.id);
                          setEditBody(item.body_text);
                        }}
                        className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleDuplicate(item.id, Boolean(onEditInStudio))}
                      className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Duplicate</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCheckFreshness(item.id)}
                      className="btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                      <span>Freshness</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCheckDuplicate(item.id)}
                      className="btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
                      <span>Duplicate Check</span>
                    </button>

                    {!isPublished && (
                      <>
                        {item.lifecycle_status === 'DRAFT' && (
                          <button
                            type="button"
                            onClick={() => void handleAction(item.id, 'submit-approval')}
                            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                          >
                            <span>Submit for Approval</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleAction(item.id, 'approve')}
                          className="btn-success inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>

                        {scheduleInput[item.id] && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleAction(item.id, 'approve')}
                              className="btn-success inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                            >
                              <span>Approve &amp; Schedule</span>
                            </button>
                          </>
                        )}

                        {item.lifecycle_status === 'REVIEW' && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleAction(item.id, 'approve', { publishNow: true })}
                              className="btn-primary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                            >
                              <span>Approve &amp; Publish</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setRequestingEditsId(item.id)}
                              className="btn-warning px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                            >
                              Request Edits
                            </button>
                          </>
                        )}

                        <input
                          type="datetime-local"
                          aria-label="Schedule publish date and time"
                          value={scheduleInput[item.id] || ''}
                          onChange={(e) => setScheduleInput({ ...scheduleInput, [item.id]: e.target.value })}
                          className="app-input px-2.5 py-1.5 rounded-lg text-xs"
                        />
                        <select
                          aria-label="Schedule timezone"
                          value={scheduleTzInput[item.id] || tz}
                          onChange={(e) => setScheduleTzInput({ ...scheduleTzInput, [item.id]: e.target.value })}
                          className="app-input px-2 py-1.5 rounded-lg text-xs"
                        >
                          {Array.from(new Set([tz, ...TIMEZONE_LIST])).map((zone) => (
                            <option key={zone} value={zone}>
                              {zone}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!scheduleInput[item.id]) return;
                            try {
                              await api.post(`/api/content/${item.id}/schedule`, {
                                scheduledFor: scheduleInput[item.id],
                                timezone: scheduleTzInput[item.id] || tz,
                              });
                              setFeedbackTone('success');
                              setFeedback('Post scheduled.');
                              await load();
                            } catch (err: any) {
                              setFeedbackTone('error');
                              setFeedback(err.message);
                            }
                          }}
                          className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>{item.lifecycle_status === 'SCHEDULED' ? 'Reschedule' : 'Schedule'}</span>
                        </button>

                        {item.lifecycle_status === 'SCHEDULED' && (
                          <button
                            type="button"
                            onClick={() => void handleAction(item.id, item.is_paused ? 'resume' : 'pause')}
                            className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                          >
                            {item.is_paused ? <Play className="w-3.5 h-3.5 text-[var(--accent-teal)]" /> : <Pause className="w-3.5 h-3.5 text-[var(--status-warning-text)]" />}
                            <span>{item.is_paused ? 'Resume' : 'Pause'}</span>
                          </button>
                        )}

                        {['SCHEDULED', 'APPROVED', 'AUTO_APPROVED'].includes(item.lifecycle_status) && (
                          <button
                            type="button"
                            onClick={() => void handleAction(item.id, 'cancel')}
                            className="btn-secondary px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer text-[var(--status-warning-text)]"
                          >
                            Cancel Schedule
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleAction(item.id, 'publish-now')}
                          className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                        >
                          {item.lifecycle_status === 'FAILED' ? (
                            <>
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Retry Publish</span>
                            </>
                          ) : (
                            <>
                              <Send className="w-3.5 h-3.5" />
                              <span>Publish Now</span>
                            </>
                          )}
                        </button>

                        {isRejectConfirm ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleAction(item.id, 'reject')}
                              className="btn-danger px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer"
                            >
                              Confirm Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRejectId(null)}
                              className="btn-secondary px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRejectId(item.id)}
                            className="btn-danger inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        )}

                        {canDelete && (
                          isDeleteConfirm ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleDelete(item.id)}
                                className="btn-danger px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="btn-secondary px-2 py-1.5 rounded-lg text-xs cursor-pointer"
                              >
                                Keep
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              aria-label="Delete draft"
                              className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-[var(--status-error-text)] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          )
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {history.length > 0 && (
        <div className="surface-card rounded-2xl p-6">
          <h2 className="text-base font-semibold text-[var(--text-primary)] mb-3">Publishing Audit Log</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)] bg-[var(--bg-inset)]">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Headline</th>
                  <th className="py-2.5 px-3 font-medium">Page</th>
                  <th className="py-2.5 px-3 font-medium">Mode</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Meta Post ID</th>
                  <th className="py-2.5 px-3 font-medium">Published At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {history.map((h) => (
                  <tr key={h.id} className="hover:bg-[var(--bg-hover)]/40">
                    <td className="py-2.5 px-3 text-[var(--text-primary)]">{h.headline || '(Custom Post)'}</td>
                    <td className="py-2.5 px-3 text-[var(--text-secondary)]">{h.page_name}</td>
                    <td className="py-2.5 px-3 font-mono text-[var(--accent-cyan)]">{h.publish_mode}</td>
                    <td
                      className={`py-2.5 px-3 font-mono ${
                        h.status === 'PUBLISHED' ? 'text-[var(--status-success-text)]' : 'text-[var(--status-error-text)]'
                      }`}
                    >
                      {h.status}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[var(--text-muted)]">
                      {h.permalink_url ? (
                        <a href={h.permalink_url} target="_blank" rel="noreferrer" className="text-[var(--accent-cyan)] underline">
                          {h.meta_post_id}
                        </a>
                      ) : (
                        h.meta_post_id || h.error_message
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[var(--text-muted)] tabular-nums">{h.published_at || h.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
