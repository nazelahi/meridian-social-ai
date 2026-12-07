import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Cpu,
  Monitor,
  Moon,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { applyTheme, getInitialTheme, ThemeMode } from './ThemeSwitcher.tsx';

function formatCompact(val: number): string {
  if (!Number.isFinite(val)) return '0';
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
  return Math.round(val).toLocaleString();
}

/* -------------------------------------------------------------------------- */
/* 1. Visual Theme Preview Selector                                           */
/* -------------------------------------------------------------------------- */

export const ThemePreviewSelector: React.FC = () => {
  const [mode, setMode] = useState<ThemeMode>(getInitialTheme);

  useEffect(() => {
    const sync = () => setMode(getInitialTheme());
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const selectMode = (next: ThemeMode) => {
    setMode(next);
    applyTheme(next);
    try {
      window.localStorage.setItem('meridian.theme', next);
    } catch {}
  };

  const options: Array<{
    id: ThemeMode;
    label: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
    canvasBg: string;
    cardBg: string;
    accent: string;
    line: string;
  }> = [
    {
      id: 'dark',
      label: 'Dark Studio',
      subtitle: 'Deep obsidian canvas with Cyan + Teal accents',
      icon: Moon,
      canvasBg: '#071117',
      cardBg: '#0D1B24',
      accent: '#45D9E0',
      line: '#1E3543',
    },
    {
      id: 'light',
      label: 'Light Studio',
      subtitle: 'Crisp off-white surface with high-contrast slate ink',
      icon: Sun,
      canvasBg: '#F4F7FA',
      cardBg: '#FFFFFF',
      accent: '#0891B2',
      line: '#DCE4EE',
    },
    {
      id: 'system',
      label: 'Match System',
      subtitle: 'Follows your OS light or dark appearance automatically',
      icon: Monitor,
      canvasBg: 'linear-gradient(135deg, #071117 50%, #F4F7FA 50%)',
      cardBg: '#122633',
      accent: '#2DD4BF',
      line: '#334E60',
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      {options.map((opt) => {
        const Icon = opt.icon;
        const active = mode === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => selectMode(opt.id)}
            className={`rounded-xl p-3.5 text-left border transition-colors cursor-pointer space-y-3 ${
              active
                ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]'
                : 'surface-inset hover:border-[var(--border-default)]'
            }`}
          >
            {/* Miniature UI preview frame */}
            <div
              className="h-16 rounded-lg p-2 flex flex-col justify-between border"
              style={{ background: opt.canvasBg, borderColor: opt.line }}
              aria-hidden="true"
            >
              <div className="flex items-center justify-between">
                <span className="h-1.5 w-8 rounded-sm" style={{ backgroundColor: opt.accent }} />
                <span className="h-1.5 w-3 rounded-sm" style={{ backgroundColor: opt.line }} />
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <div className="h-6 rounded-sm" style={{ backgroundColor: opt.cardBg, border: `1px solid ${opt.line}` }} />
                <div className="h-6 rounded-sm col-span-2" style={{ backgroundColor: opt.cardBg, border: `1px solid ${opt.line}` }} />
              </div>
            </div>

            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <Icon className="w-3.5 h-3.5 text-[var(--accent-cyan)] shrink-0" />
                  <span>{opt.label}</span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">{opt.subtitle}</div>
              </div>
              {active && <Check className="w-4 h-4 text-[var(--accent-cyan)] shrink-0 mt-0.5" />}
            </div>
          </button>
        );
      })}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. Agent Telemetry & Provider Split Visual                                 */
/* -------------------------------------------------------------------------- */

export interface AgentUsageRow {
  agent_name: string;
  model_name: string;
  calls: number;
  totalTokens: number;
  avgLatencyMs: number;
}

export const AgentTelemetryVisual: React.FC<{
  aiUsage: AgentUsageRow[];
}> = ({ aiUsage }) => {
  const [metric, setMetric] = useState<'totalTokens' | 'calls' | 'avgLatencyMs'>('totalTokens');

  const sorted = useMemo(
    () => [...(aiUsage || [])].sort((a, b) => Number(b[metric] || 0) - Number(a[metric] || 0)),
    [aiUsage, metric]
  );

  const summary = useMemo(() => {
    let localCalls = 0;
    let cloudCalls = 0;
    let totalTokens = 0;
    for (const u of aiUsage || []) {
      const c = Number(u.calls || 0);
      totalTokens += Number(u.totalTokens || 0);
      if (u.model_name === 'apple-foundation') localCalls += c;
      else cloudCalls += c;
    }
    return { localCalls, cloudCalls, totalCalls: localCalls + cloudCalls, totalTokens };
  }, [aiUsage]);

  const maxVal = Math.max(...sorted.map((r) => Number(r[metric] || 0)), 1);
  const totalCallBar = Math.max(summary.totalCalls, 1);

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4 h-full flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">AI Usage &amp; Token Telemetry</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Per-agent execution footprint across on-device and Gemini cloud models
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)]">
          {(
            [
              { id: 'totalTokens', label: 'Tokens' },
              { id: 'calls', label: 'Calls' },
              { id: 'avgLatencyMs', label: 'Latency' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setMetric(t.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                metric === t.id
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-default)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Provider Split Bar */}
      {summary.totalCalls > 0 && (
        <div className="surface-inset rounded-xl p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
            <span className="text-[var(--text-secondary)] font-medium">Execution Provider Mix</span>
            <div className="flex items-center gap-3 text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-[var(--accent-cyan)]" />
                Gemini: <strong className="font-mono text-[var(--text-primary)]">{summary.cloudCalls}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Cpu className="w-3 h-3 text-[var(--accent-teal)]" />
                On-Device: <strong className="font-mono text-[var(--text-primary)]">{summary.localCalls}</strong>
              </span>
            </div>
          </div>
          <div className="h-2 w-full rounded-full bg-[var(--bg-card)] overflow-hidden flex">
            {summary.cloudCalls > 0 && (
              <div
                style={{ width: `${(summary.cloudCalls / totalCallBar) * 100}%`, backgroundColor: 'var(--accent-cyan)' }}
                title={`Gemini: ${summary.cloudCalls} calls`}
              />
            )}
            {summary.localCalls > 0 && (
              <div
                style={{ width: `${(summary.localCalls / totalCallBar) * 100}%`, backgroundColor: 'var(--accent-teal)' }}
                title={`Apple On-Device: ${summary.localCalls} calls`}
              />
            )}
          </div>
        </div>
      )}

      {/* Horizontal Agent Bars */}
      <div className="space-y-2.5 flex-1">
        {sorted.length === 0 ? (
          <div className="surface-inset rounded-xl py-8 px-4 text-center text-xs text-[var(--text-muted)]">
            No AI agent executions logged yet.
          </div>
        ) : (
          sorted.map((u, idx) => {
            const val = Number(u[metric] || 0);
            const pct = Math.max(val > 0 ? 4 : 0, (val / maxVal) * 100);
            const isLocal = u.model_name === 'apple-foundation';
            const displayVal =
              metric === 'avgLatencyMs'
                ? `${Math.round(val)}ms`
                : metric === 'totalTokens'
                  ? `${formatCompact(val)} tok`
                  : `${val} calls`;

            return (
              <div key={`${u.agent_name}-${u.model_name}-${idx}`} className="surface-inset rounded-xl p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-[var(--text-primary)] truncate">{u.agent_name}</span>
                    <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                    <span
                      className={`font-mono text-[10px] shrink-0 ${
                        isLocal ? 'text-[var(--status-success-text)]' : 'text-[var(--accent-cyan)]'
                      }`}
                    >
                      {isLocal ? 'On-Device' : 'Gemini'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums shrink-0">
                    <span className="text-[var(--text-muted)]">
                      {u.calls} calls · {Math.round(u.avgLatencyMs || 0)}ms
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">{displayVal}</span>
                  </div>
                </div>
                <div className="h-1.5 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                  <div
                    className="h-full rounded-sm transition-all duration-300"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: isLocal ? 'var(--accent-teal)' : 'var(--accent-cyan)',
                    }}
                  />
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. Filterable Security Audit Trail Visual                                  */
/* -------------------------------------------------------------------------- */

export const AuditTrailVisual: React.FC<{
  auditLogs: Array<{ id: string; action: string; created_at: string }>;
}> = ({ auditLogs }) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return auditLogs || [];
    return (auditLogs || []).filter(
      (a) => a.action.toLowerCase().includes(q) || a.created_at.toLowerCase().includes(q)
    );
  }, [auditLogs, query]);

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4 h-full flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="size-8 rounded-lg bg-[var(--accent-teal)]/10 border border-[var(--accent-teal)]/20 flex items-center justify-center shrink-0">
            <ShieldCheck className="size-4 text-[var(--accent-teal)]" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Security Audit Trail</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Recent workspace authentication, policy, and automation mutations
            </p>
          </div>
        </div>
        <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
          {filtered.length} events
        </span>
      </div>

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter audit events (e.g. BACKUP, AI_KEY, AUTOMATION)…"
          aria-label="Filter security audit events"
          className="app-input w-full pl-9 pr-3 py-2 rounded-lg text-xs"
        />
      </div>

      <div className="space-y-1.5 text-xs max-h-80 overflow-y-auto pr-1 flex-1">
        {filtered.length === 0 ? (
          <div className="surface-inset rounded-xl py-8 px-4 text-center text-[var(--text-muted)]">
            {auditLogs.length === 0 ? 'No audit events recorded yet.' : 'No audit events match your filter.'}
          </div>
        ) : (
          filtered.map((a) => (
            <div
              key={a.id}
              className="surface-inset rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3"
            >
              <span className="font-mono text-[var(--accent-cyan)] truncate">{a.action}</span>
              <span className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums shrink-0">
                {a.created_at}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
