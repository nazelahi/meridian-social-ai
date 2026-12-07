import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Calendar,
  CheckCircle2,
  Eye,
  FileText,
  GitBranch,
  Image as ImageIcon,
  Layers,
  MessageSquare,
  Play,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react';
import { PageSummary } from '../views/DashboardAndPages.tsx';
import { ApiClient } from '../api.ts';

export const AUTOMATION_CAPABILITIES: Array<{
  key: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'analysis', label: 'Analysis', icon: Eye },
  { key: 'trendResearch', label: 'Trend', icon: TrendingUp },
  { key: 'contentGeneration', label: 'Content', icon: FileText },
  { key: 'imageGeneration', label: 'Image', icon: ImageIcon },
  { key: 'qualityCheck', label: 'Quality', icon: ShieldCheck },
  { key: 'scheduling', label: 'Schedule', icon: Calendar },
  { key: 'publishing', label: 'Publish', icon: Send },
  { key: 'commentManagement', label: 'Comments', icon: MessageSquare },
  { key: 'leadDetection', label: 'Leads', icon: Target },
  { key: 'performanceAnalysis', label: 'Perf', icon: BarChart3 },
];

const PageBadgeAvatar: React.FC<{ name: string; pictureUrl?: string | null }> = ({ name, pictureUrl }) => {
  const [failed, setFailed] = useState(false);
  const initials = (name || 'FB')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  if (pictureUrl && !failed) {
    return (
      <img
        src={pictureUrl}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-9 h-9 rounded-xl object-cover border border-[var(--border-default)] shrink-0"
      />
    );
  }
  return (
    <div
      aria-hidden="true"
      className="w-9 h-9 rounded-xl bg-[var(--bg-selected)] border border-[var(--border-selected)] text-[var(--accent-cyan)] text-xs font-semibold flex items-center justify-center shrink-0"
    >
      {initials || 'FB'}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 1. Job Throughput & Status Distribution Chart                              */
/* -------------------------------------------------------------------------- */

export const JobThroughputVisual: React.FC<{
  jobs: Array<Record<string, any>>;
  nextRun: Array<Record<string, any>>;
  stuckCount: number;
}> = ({ jobs, nextRun, stuckCount }) => {
  const counts = useMemo(() => {
    let completed = 0;
    let queued = 0;
    let running = 0;
    let failed = 0;
    let cancelled = 0;

    for (const j of jobs) {
      if (j.status === 'COMPLETED') completed++;
      else if (j.status === 'RUNNING') running++;
      else if (j.status === 'PENDING' || j.status === 'RETRY_PENDING') queued++;
      else if (j.status === 'FAILED' || j.status === 'DEAD_LETTER') failed++;
      else cancelled++;
    }
    return { completed, queued, running, failed, cancelled, total: jobs.length };
  }, [jobs]);

  const byType = useMemo(() => {
    const map = new Map<
      string,
      { jobType: string; completed: number; active: number; failed: number; total: number }
    >();
    for (const j of jobs) {
      const jt = String(j.job_type || 'UNKNOWN');
      const cur = map.get(jt) || { jobType: jt, completed: 0, active: 0, failed: 0, total: 0 };
      cur.total++;
      if (j.status === 'COMPLETED') cur.completed++;
      else if (j.status === 'FAILED' || j.status === 'DEAD_LETTER') cur.failed++;
      else if (j.status === 'PENDING' || j.status === 'RETRY_PENDING' || j.status === 'RUNNING') cur.active++;
      map.set(jt, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total).slice(0, 7);
  }, [jobs]);

  const maxTypeTotal = Math.max(...byType.map((b) => b.total), 1);
  const totalSafe = Math.max(counts.total, 1);

  const segments = [
    { label: 'Completed', value: counts.completed, color: 'var(--accent-teal)' },
    { label: 'Running', value: counts.running, color: 'var(--accent-cyan)' },
    { label: 'Queued', value: counts.queued, color: '#F59E0B' },
    { label: 'Failed', value: counts.failed, color: '#F43F5E' },
    { label: 'Cancelled', value: counts.cancelled, color: 'var(--text-disabled)' },
  ];

  return (
    <div className="surface-card rounded-2xl p-6 flex flex-col justify-between gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Worker Throughput &amp; Queue Breakdown</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Distribution of recent background jobs across execution states and types
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
          <span className="text-[var(--text-secondary)]">
            {counts.total} jobs
          </span>
          {stuckCount > 0 && (
            <span className="text-[var(--status-warning-text)] font-semibold">
              {stuckCount} stuck
            </span>
          )}
        </div>
      </div>

      {/* Stacked Status Composition Bar */}
      <div className="space-y-2.5">
        <div className="h-3 w-full rounded-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] overflow-hidden flex">
          {counts.total === 0 ? (
            <div className="w-full h-full bg-[var(--bg-inset)]" />
          ) : (
            segments.map((seg) => {
              if (seg.value <= 0) return null;
              const pct = Math.max(3, (seg.value / totalSafe) * 100);
              return (
                <div
                  key={seg.label}
                  title={`${seg.label}: ${seg.value}`}
                  style={{ width: `${pct}%`, backgroundColor: seg.color }}
                  className="h-full transition-all duration-300 first:rounded-l-full last:rounded-r-full"
                />
              );
            })
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] tabular-nums">
          {segments.map((seg) => (
            <span key={seg.label} className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="w-2.5 h-2 rounded-xs shrink-0" style={{ backgroundColor: seg.color }} />
              <span>{seg.label}</span>
              <strong className="font-mono text-[var(--text-primary)]">{seg.value}</strong>
            </span>
          ))}
        </div>
      </div>

      {/* Horizontal Breakdown by Job Type */}
      {byType.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-default)] bg-[var(--bg-inset)] py-8 px-4 text-center text-xs text-[var(--text-muted)]">
          No background jobs recorded yet. Enqueue a job or run a worker tick to inspect throughput.
        </div>
      ) : (
        <div className="space-y-2.5 pt-2 border-t border-[var(--border-subtle)]">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Volume by Job Type</div>
          {byType.map((row) => {
            const widthPct = Math.max(6, (row.total / maxTypeTotal) * 100);
            const compPct = (row.completed / Math.max(row.total, 1)) * 100;
            const actPct = (row.active / Math.max(row.total, 1)) * 100;
            const failPct = (row.failed / Math.max(row.total, 1)) * 100;

            return (
              <div key={row.jobType} className="grid grid-cols-12 items-center gap-3 text-xs">
                <div className="col-span-5 sm:col-span-4 font-mono text-[11px] text-[var(--text-primary)] truncate">
                  {row.jobType}
                </div>
                <div className="col-span-5 sm:col-span-6">
                  <div className="h-2.5 w-full rounded-full bg-[var(--bg-inset)] overflow-hidden">
                    <div className="h-full flex rounded-full overflow-hidden" style={{ width: `${widthPct}%` }}>
                      {row.completed > 0 && (
                        <div style={{ width: `${compPct}%`, backgroundColor: 'var(--accent-teal)' }} />
                      )}
                      {row.active > 0 && (
                        <div style={{ width: `${actPct}%`, backgroundColor: 'var(--accent-cyan)' }} />
                      )}
                      {row.failed > 0 && (
                        <div style={{ width: `${failPct}%`, backgroundColor: '#F43F5E' }} />
                      )}
                    </div>
                  </div>
                </div>
                <div className="col-span-2 text-right font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                  {row.total}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Next Scheduled Worker Runs */}
      {nextRun.length > 0 && (
        <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
          <span className="text-[var(--text-muted)] font-medium">Next Scheduled:</span>
          {nextRun.slice(0, 4).map((r) => (
            <span key={r.job_type} className="font-mono tabular-nums text-[var(--text-secondary)]">
              <span className="text-[var(--accent-cyan)]">{r.job_type}</span> · {String(r.next_run || '').slice(5, 16)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. Global Kill Switches & Rate-Limit Guardrail Panel                       */
/* -------------------------------------------------------------------------- */

export const KillSwitchVisualPanel: React.FC<{
  controls: Record<string, any>;
  onToggleControl: (field: string, value: boolean) => Promise<void>;
  onUpdateRateLimit: (limit: number) => Promise<void>;
}> = ({ controls, onToggleControl, onUpdateRateLimit }) => {
  const switches = [
    {
      label: 'Continuous Research',
      desc: 'Trend discovery & topic feeds',
      field: 'researchEnabled',
      val: Boolean(controls.research_enabled),
      icon: Search,
    },
    {
      label: 'Automatic Publishing',
      desc: 'Scheduled & approved posts',
      field: 'autoPublishEnabled',
      val: Boolean(controls.auto_publish_enabled),
      icon: Send,
    },
    {
      label: 'Autonomous Replies',
      desc: 'Comment & DM AI responses',
      field: 'autoReplyEnabled',
      val: Boolean(controls.auto_reply_enabled),
      icon: MessageSquare,
    },
    {
      label: 'Lead Extraction',
      desc: 'Intent detection & CRM sync',
      field: 'leadProcessingEnabled',
      val: Boolean(controls.lead_processing_enabled),
      icon: Users,
    },
  ];

  const activeCount = switches.filter((s) => s.val).length;
  const maxReplies = Number(controls.max_replies_per_page_per_hour ?? 20);
  const emergency = Boolean(controls.emergency_shutdown);

  return (
    <div className="surface-card rounded-2xl p-6 flex flex-col justify-between gap-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Global Subsystem Switches</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">Workspace-wide kill switches &amp; hourly safety limits</p>
        </div>
        <span
          className={`text-xs font-mono font-semibold tabular-nums ${
            emergency ? 'text-[var(--status-error-text)]' : 'text-[var(--accent-cyan)]'
          }`}
        >
          {emergency ? 'HALTED' : `${activeCount}/4 active`}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
        {switches.map((sw) => {
          const Icon = sw.icon;
          const active = sw.val && !emergency;
          return (
            <div
              key={sw.field}
              className="surface-inset rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                    active
                      ? 'bg-[var(--status-success-bg)] border-[var(--status-success-border)] text-[var(--status-success-text)]'
                      : 'bg-[var(--status-warning-bg)] border-[var(--status-warning-border)] text-[var(--status-warning-text)]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--text-primary)] truncate">{sw.label}</div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">
                    {sw.desc} ·{' '}
                    <span className={active ? 'text-[var(--status-success-text)]' : 'text-[var(--status-warning-text)]'}>
                      {emergency ? 'Halted' : sw.val ? 'Running' : 'Paused'}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void onToggleControl(sw.field, !sw.val)}
                aria-label={`Toggle ${sw.label}`}
                aria-pressed={sw.val}
                className={`relative w-10 h-5 rounded-full transition-colors cursor-pointer shrink-0 ${
                  sw.val ? 'bg-[var(--accent-cyan)]' : 'bg-[var(--bg-card)] border border-[var(--border-default)]'
                }`}
              >
                <span
                  className={`absolute top-0.5 size-4 rounded-full bg-white shadow-xs transition-all ${
                    sw.val ? 'left-[22px]' : 'left-0.5'
                  }`}
                />
              </button>
            </div>
          );
        })}
      </div>

      {/* Hourly Reply Rate Guardrail Bar */}
      <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="text-[var(--text-secondary)]">Max AI Replies / Page / Hour</span>
          <span className="font-mono font-semibold tabular-nums text-[var(--accent-cyan)]">{maxReplies}/hr</span>
        </div>
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={5}
            max={60}
            step={5}
            aria-label="Max AI replies per page per hour"
            value={Math.min(60, Math.max(5, maxReplies))}
            onChange={(e) => void onUpdateRateLimit(Number(e.target.value))}
            className="w-full accent-[var(--accent-cyan)] cursor-pointer"
          />
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. Visual Per-Page Autopilot Matrix (Cards + Compact Matrix Toggle)        */
/* -------------------------------------------------------------------------- */

export const AutopilotVisualControl: React.FC<{
  pages: PageSummary[];
  onToggleMaster: (page: PageSummary, value: boolean) => Promise<void>;
  onToggleCapability: (page: PageSummary, cap: string, value: boolean) => Promise<void>;
  onSetEngagementMode: (
    page: PageSummary,
    field: 'engagementCommentMode' | 'engagementMessengerMode',
    value: string
  ) => Promise<void>;
}> = ({ pages, onToggleMaster, onToggleCapability, onSetEngagementMode }) => {
  const [viewMode, setViewMode] = useState<'cards' | 'matrix'>('cards');

  const capsOf = (page: PageSummary): Record<string, boolean> => {
    try {
      return JSON.parse(page.autopilot_capabilities_json || '{}');
    } catch {
      return {};
    }
  };

  return (
    <div className="surface-card rounded-2xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Per-Page Autopilot Control Center</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Configure autonomous capability coverage, comment moderation, and DM routing per Facebook Page
          </p>
        </div>

        <div className="inline-flex items-center p-0.5 rounded-lg segmented-track text-[11px]" role="tablist" aria-label="Autopilot display mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'cards'}
            onClick={() => setViewMode('cards')}
            className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              viewMode === 'cards' ? 'segmented-item-active' : 'segmented-item-idle'
            }`}
          >
            Visual Cards
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'matrix'}
            onClick={() => setViewMode('matrix')}
            className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              viewMode === 'matrix' ? 'segmented-item-active' : 'segmented-item-idle'
            }`}
          >
            Compact Matrix
          </button>
        </div>
      </div>

      {pages.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-default)] bg-[var(--bg-inset)] py-8 px-4 text-center text-xs text-[var(--text-muted)]">
          No Facebook Pages connected yet. Connect a Page in Integration Center to configure autopilot capabilities.
        </div>
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {pages.map((p) => {
            const caps = capsOf(p);
            const enabledCount = AUTOMATION_CAPABILITIES.filter((cap) => caps[cap.key] ?? true).length;
            const pct = Math.round((enabledCount / AUTOMATION_CAPABILITIES.length) * 100);
            const r = 15;
            const c = 2 * Math.PI * r;
            const offset = c * (1 - pct / 100);

            return (
              <div key={p.id} className="surface-inset rounded-2xl p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <PageBadgeAvatar name={p.page_name} pictureUrl={p.picture_url} />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[var(--text-primary)] truncate">{p.page_name}</div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        {p.category} · {p.followers_count.toLocaleString()} followers
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="relative w-9 h-9 flex items-center justify-center" title={`${enabledCount}/10 capabilities enabled`}>
                      <svg viewBox="0 0 38 38" className="w-9 h-9 -rotate-90" aria-hidden="true">
                        <circle cx="19" cy="19" r={r} fill="none" stroke="var(--bg-card)" strokeWidth="4" />
                        <circle
                          cx="19"
                          cy="19"
                          r={r}
                          fill="none"
                          stroke={p.autopilot_enabled ? 'var(--accent-cyan)' : 'var(--text-disabled)'}
                          strokeWidth="4"
                          strokeLinecap="round"
                          strokeDasharray={c}
                          strokeDashoffset={offset}
                        />
                      </svg>
                      <span className="absolute text-[9.5px] font-mono font-bold tabular-nums text-[var(--text-primary)]">
                        {enabledCount}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => void onToggleMaster(p, !p.autopilot_enabled)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                        p.autopilot_enabled
                          ? 'btn-primary'
                          : 'btn-secondary text-[var(--text-muted)]'
                      }`}
                    >
                      {p.autopilot_enabled ? 'Autopilot ON' : 'Autopilot OFF'}
                    </button>
                  </div>
                </div>

                {/* 10 Capability Tiles */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {AUTOMATION_CAPABILITIES.map((cap) => {
                    const Icon = cap.icon;
                    const active = caps[cap.key] ?? true;
                    return (
                      <button
                        key={cap.key}
                        type="button"
                        onClick={() => void onToggleCapability(p, cap.key, !active)}
                        aria-pressed={active}
                        className={`px-2.5 py-2 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-2 ${
                          active
                            ? 'bg-[var(--bg-selected)] border-[var(--border-selected)] text-[var(--text-primary)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                        }`}
                      >
                        <Icon
                          className={`w-3.5 h-3.5 shrink-0 ${
                            active ? 'text-[var(--accent-cyan)]' : 'text-[var(--text-disabled)]'
                          }`}
                        />
                        <span className="text-[11px] font-medium truncate">{cap.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Engagement Routing Selectors */}
                <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[11px] text-[var(--text-muted)]">Engagement Automation Routing</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`${p.page_name} comment automation mode`}
                      value={p.engagement_comment_mode || 'HYBRID'}
                      onChange={(e) => void onSetEngagementMode(p, 'engagementCommentMode', e.target.value)}
                      className="app-input px-2.5 py-1 rounded-lg text-[11px]"
                    >
                      <option value="MANUAL">Comments: Manual</option>
                      <option value="HYBRID">Comments: Hybrid</option>
                      <option value="AUTOMATIC">Comments: Auto</option>
                    </select>
                    <select
                      aria-label={`${p.page_name} messenger automation mode`}
                      value={p.engagement_messenger_mode || 'HYBRID'}
                      onChange={(e) => void onSetEngagementMode(p, 'engagementMessengerMode', e.target.value)}
                      className="app-input px-2.5 py-1 rounded-lg text-[11px]"
                    >
                      <option value="MANUAL">DMs: Manual</option>
                      <option value="HYBRID">DMs: Hybrid</option>
                      <option value="AUTOMATIC">DMs: Auto</option>
                    </select>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto w-full max-w-full">
          <table className="w-full text-left text-xs min-w-[900px]">
            <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)] bg-[var(--bg-inset)]">
              <tr>
                <th className="py-2.5 px-3 font-medium">Page</th>
                <th className="py-2.5 px-3 font-medium">Master</th>
                {AUTOMATION_CAPABILITIES.map((cap) => (
                  <th key={cap.key} className="py-2.5 px-2 font-medium text-center">
                    {cap.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {pages.map((p) => {
                const caps = capsOf(p);
                return (
                  <tr key={p.id} className="hover:bg-[var(--bg-hover)]/40">
                    <td className="py-2.5 px-3 text-[var(--text-primary)] font-medium">
                      <div>{p.page_name}</div>
                      <div className="flex items-center gap-1.5 mt-1">
                        <select
                          aria-label={`${p.page_name} comment automation mode`}
                          value={p.engagement_comment_mode || 'HYBRID'}
                          onChange={(e) => void onSetEngagementMode(p, 'engagementCommentMode', e.target.value)}
                          className="app-input px-1.5 py-0.5 rounded text-[10px]"
                        >
                          <option value="MANUAL">Comments: Manual</option>
                          <option value="HYBRID">Comments: Hybrid</option>
                          <option value="AUTOMATIC">Comments: Auto</option>
                        </select>
                        <select
                          aria-label={`${p.page_name} messenger automation mode`}
                          value={p.engagement_messenger_mode || 'HYBRID'}
                          onChange={(e) => void onSetEngagementMode(p, 'engagementMessengerMode', e.target.value)}
                          className="app-input px-1.5 py-0.5 rounded text-[10px]"
                        >
                          <option value="MANUAL">DMs: Manual</option>
                          <option value="HYBRID">DMs: Hybrid</option>
                          <option value="AUTOMATIC">DMs: Auto</option>
                        </select>
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => void onToggleMaster(p, !p.autopilot_enabled)}
                        className={`px-2 py-1 rounded text-[10px] font-medium cursor-pointer ${
                          p.autopilot_enabled ? 'btn-accent-subtle' : 'btn-secondary text-[var(--text-muted)]'
                        }`}
                      >
                        {p.autopilot_enabled ? 'ON' : 'OFF'}
                      </button>
                    </td>
                    {AUTOMATION_CAPABILITIES.map((cap) => (
                      <td key={cap.key} className="py-2.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => void onToggleCapability(p, cap.key, !(caps[cap.key] ?? true))}
                          className={`size-6 rounded text-[10px] font-bold cursor-pointer ${
                            (caps[cap.key] ?? true) ? 'btn-accent-subtle' : 'btn-secondary text-[var(--text-muted)]'
                          }`}
                        >
                          {(caps[cap.key] ?? true) ? '✓' : '·'}
                        </button>
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. Visual Workflow Pipeline Builder & Runs                                 */
/* -------------------------------------------------------------------------- */

export interface WorkflowFormState {
  pageId: string;
  name: string;
  triggerType: string;
  condField: string;
  condValue: string;
  aiAnalysisPrompt: string;
  requiresApproval: boolean;
  actionType: string;
  maxExecutionsPerDay: string;
}

export const WorkflowPipelineBuilder: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  workflows: Array<Record<string, any>>;
  runs: Array<Record<string, any>>;
  wfForm: WorkflowFormState;
  setWfForm: React.Dispatch<React.SetStateAction<WorkflowFormState>>;
  wfMsg: string | null;
  setWfMsg: React.Dispatch<React.SetStateAction<string | null>>;
  onRefresh: () => Promise<void>;
}> = ({ api, pages, workflows, runs, wfForm, setWfForm, wfMsg, setWfMsg, onRefresh }) => {
  const condLabelMap: Record<string, string> = {
    unanswered_comments: 'Unanswered Comments',
    open_leads: 'Open Leads',
    pending_drafts: 'Pending Drafts',
  };

  const selectedPageName = pages.find((p) => p.id === wfForm.pageId)?.page_name || 'All Pages';

  const nodes = [
    {
      step: '01. Trigger',
      title: wfForm.triggerType === 'SCHEDULED_TICK' ? 'Worker Tick' : wfForm.triggerType,
      detail: selectedPageName,
      icon: Zap,
      accentClass: 'text-[var(--accent-cyan)]',
    },
    {
      step: '02. Condition',
      title: condLabelMap[wfForm.condField] || wfForm.condField,
      detail: `Threshold ≥ ${wfForm.condValue || 0}`,
      icon: Layers,
      accentClass: 'text-[var(--accent-teal)]',
    },
    {
      step: '03. AI Analysis',
      title: wfForm.aiAnalysisPrompt ? 'Custom Brief' : 'Default Context',
      detail: wfForm.aiAnalysisPrompt || 'Analyze live Page state',
      icon: Sparkles,
      accentClass: 'text-[#818CF8]',
    },
    {
      step: '04. Safety Gate',
      title: wfForm.requiresApproval ? 'Approval Required' : 'Auto-Proceed',
      detail: `Cap ${wfForm.maxExecutionsPerDay || 10}/day`,
      icon: ShieldCheck,
      accentClass: wfForm.requiresApproval ? 'text-[var(--status-warning-text)]' : 'text-[var(--accent-teal)]',
    },
    {
      step: '05. Action',
      title: wfForm.actionType,
      detail: 'Execute & log run',
      icon: Play,
      accentClass: 'text-[var(--accent-cyan)]',
    },
  ];

  return (
    <div className="surface-card rounded-2xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="size-9 rounded-lg bg-[var(--accent-teal)]/10 border border-[var(--accent-teal)]/20 flex items-center justify-center shrink-0">
            <GitBranch className="size-4 text-[var(--accent-teal)]" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Visual Workflow Automation Builder</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Live node blueprint with Dry-Run simulator, daily execution cap, and loop guard
            </p>
          </div>
        </div>
        <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
          {workflows.length} configured · {runs.length} runs
        </span>
      </div>

      {/* Live Visual Node Diagram Preview */}
      <div className="surface-inset rounded-xl p-4 overflow-x-auto w-full max-w-full">
        <div className="flex items-stretch gap-2 min-w-[740px]">
          {nodes.map((node, idx) => {
            const Icon = node.icon;
            return (
              <React.Fragment key={node.step}>
                <div className="flex-1 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-3 flex flex-col justify-between gap-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[10px] font-mono text-[var(--text-muted)]">{node.step}</span>
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${node.accentClass}`} />
                  </div>
                  <div className="text-xs font-semibold text-[var(--text-primary)] truncate">{node.title}</div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">{node.detail}</div>
                </div>
                {idx < nodes.length - 1 && (
                  <div className="flex items-center justify-center shrink-0 text-[var(--text-muted)]">
                    <ArrowRight className="w-4 h-4" />
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {wfMsg && (
        <div className="px-4 py-2.5 rounded-xl banner-info text-xs">
          {wfMsg}
        </div>
      )}

      {/* Builder Form */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setWfMsg(null);
          try {
            await api.post('/api/workflows', {
              pageId: wfForm.pageId || null,
              name: wfForm.name || 'Smart Guardrail Workflow',
              triggerType: wfForm.triggerType,
              conditions: [
                { field: wfForm.condField, operator: 'gte', value: Number(wfForm.condValue || 0) },
              ],
              aiAnalysisPrompt: wfForm.aiAnalysisPrompt,
              requiresApproval: wfForm.requiresApproval,
              actionType: wfForm.actionType,
              maxExecutionsPerDay: Number(wfForm.maxExecutionsPerDay || 10),
            });
            setWfForm({ ...wfForm, name: '', aiAnalysisPrompt: '' });
            setWfMsg('Workflow saved with safety gates and daily execution cap.');
            await onRefresh();
          } catch (err: any) {
            setWfMsg(err.message);
          }
        }}
        className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end text-xs"
      >
        <div className="md:col-span-2">
          <label className="block text-[var(--text-secondary)] mb-1">1. Workflow Name &amp; Page</label>
          <div className="flex gap-2">
            <input
              required
              value={wfForm.name}
              onChange={(e) => setWfForm({ ...wfForm, name: e.target.value })}
              placeholder="e.g. Auto-Draft on Queue Low"
              className="app-input flex-1 px-3 py-2 rounded-lg"
            />
            <select
              aria-label="Workflow Target Page"
              value={wfForm.pageId}
              onChange={(e) => setWfForm({ ...wfForm, pageId: e.target.value })}
              className="app-input px-2.5 py-2 rounded-lg max-w-[140px]"
            >
              <option value="">All Pages</option>
              {pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.page_name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-[var(--text-secondary)] mb-1">2. Condition (≥)</label>
          <div className="flex gap-1.5">
            <select
              aria-label="Workflow condition field"
              value={wfForm.condField}
              onChange={(e) => setWfForm({ ...wfForm, condField: e.target.value })}
              className="app-input flex-1 px-2 py-2 rounded-lg"
            >
              <option value="unanswered_comments">Unanswered Comments</option>
              <option value="open_leads">Open Leads</option>
              <option value="pending_drafts">Pending Drafts</option>
            </select>
            <input
              type="number"
              min={0}
              value={wfForm.condValue}
              onChange={(e) => setWfForm({ ...wfForm, condValue: e.target.value })}
              className="app-input w-14 px-2 py-2 rounded-lg tabular-nums"
            />
          </div>
        </div>

        <div>
          <label className="block text-[var(--text-secondary)] mb-1">3. AI Analysis Brief</label>
          <input
            value={wfForm.aiAnalysisPrompt}
            onChange={(e) => setWfForm({ ...wfForm, aiAnalysisPrompt: e.target.value })}
            placeholder="Topic focus if triggered..."
            className="app-input w-full px-3 py-2 rounded-lg"
          />
        </div>

        <div>
          <label className="block text-[var(--text-secondary)] mb-1">4. Action &amp; Cap</label>
          <div className="flex gap-1.5">
            <select
              aria-label="Workflow action type"
              value={wfForm.actionType}
              onChange={(e) => setWfForm({ ...wfForm, actionType: e.target.value })}
              className="app-input flex-1 px-2.5 py-2 rounded-lg"
            >
              <option value="SCAN_ALERTS">SCAN_ALERTS</option>
              <option value="RUN_RESEARCH">RUN_RESEARCH</option>
              <option value="GENERATE_DRAFT">GENERATE_DRAFT</option>
            </select>
            <input
              type="number"
              min={1}
              max={100}
              aria-label="Max executions per day"
              value={wfForm.maxExecutionsPerDay}
              onChange={(e) => setWfForm({ ...wfForm, maxExecutionsPerDay: e.target.value })}
              className="app-input w-14 px-2 py-2 rounded-lg tabular-nums"
              title="Max runs per day"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={wfForm.requiresApproval}
              onChange={(e) => setWfForm({ ...wfForm, requiresApproval: e.target.checked })}
              className="accent-[var(--accent-cyan)]"
            />
            <span>Approval</span>
          </label>
          <button type="submit" className="btn-primary px-3.5 py-2 rounded-lg cursor-pointer whitespace-nowrap">
            Create
          </button>
        </div>
      </form>

      {/* Configured Workflows + Execution Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-[var(--border-subtle)]">
        <div className="space-y-2.5 text-xs">
          <div className="font-semibold text-[var(--text-secondary)]">Configured Workflows ({workflows.length})</div>
          {workflows.length === 0 ? (
            <div className="surface-inset rounded-xl py-6 px-4 text-center text-[var(--text-muted)]">
              No workflows configured yet. Use the builder above to create your first guardrail workflow.
            </div>
          ) : (
            <div className="space-y-2.5">
              {workflows.map((wf) => (
                <div key={wf.id} className="surface-inset p-3.5 rounded-xl space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text-primary)] truncate">{wf.name}</div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span>{wf.page_name || 'All Pages'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[var(--accent-teal)]">{wf.trigger_type}</span>
                        <ArrowRight className="w-3 h-3 inline text-[var(--text-muted)]" />
                        <span className="font-mono text-[var(--accent-cyan)]">{wf.action_type}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await api.post<any>(`/api/workflows/${wf.id}/run`, { dryRun: true });
                          setWfMsg(`Dry Run (${res.status}): ${res.actionPreview || res.details}`);
                          await onRefresh();
                        }}
                        className="btn-accent-subtle px-2.5 py-1.5 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Dry Run
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await api.post<any>(`/api/workflows/${wf.id}/run`, { dryRun: false });
                            setWfMsg(`Workflow Run (${res.status}): ${res.actionResult || res.details}`);
                            await onRefresh();
                          } catch (err: any) {
                            setWfMsg(err.message);
                          }
                        }}
                        className="btn-success px-2.5 py-1.5 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Execute
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] font-mono tabular-nums pt-1 border-t border-[var(--border-subtle)]">
                    <span>{wf.requires_approval ? 'Approval gate active' : 'Auto-execution enabled'}</span>
                    <span>Cap: {wf.max_executions_per_day}/day</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2.5 text-xs">
          <div className="font-semibold text-[var(--text-secondary)]">Execution Timeline ({runs.length})</div>
          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {runs.map((r) => {
              const isSuccess = r.status === 'EXECUTED' || r.status === 'COMPLETED' || r.status === 'DRY_RUN';
              return (
                <div key={r.id} className="surface-inset p-3 rounded-xl flex items-start gap-2.5">
                  {isSuccess ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-success-text)] shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-warning-text)] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium text-[var(--text-primary)] truncate">{r.workflow_name}</span>
                      <span className="font-mono text-[11px] text-[var(--accent-cyan)] shrink-0">{r.status}</span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {r.is_dry_run ? 'DRY RUN · ' : ''}
                      {r.action_taken}
                    </div>
                  </div>
                </div>
              );
            })}
            {runs.length === 0 && (
              <div className="surface-inset rounded-xl py-6 px-4 text-center text-[var(--text-muted)]">
                No workflow runs recorded yet.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
