import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ApiClient } from '../api';
import { AgentName } from '../../shared/types';

interface LocalAIStatus {
  enabled: boolean;
  mode: 'selected' | 'primary';
  cloudFallback: boolean;
  agentNames: AgentName[];
  availableAgents: AgentName[];
  appleIntelligence: {
    available: boolean;
    binaryPath: string | null;
    reason?: string;
  };
}

const AGENT_LABELS: Partial<Record<AgentName, string>> = {
  community_management: 'Community replies',
  lead_intelligence: 'Lead classification',
  content_generation: 'Content drafts',
  marketing_director: 'AI Director',
  analytics: 'Analytics summaries',
  research_intelligence: 'Research',
  page_understanding: 'Page analysis',
};

export function AppleIntelligenceSettingsCard({
  api,
  onChanged,
}: {
  api: ApiClient;
  onChanged?: () => void;
}) {
  const [status, setStatus] = useState<LocalAIStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<'selected' | 'primary'>('selected');
  const [cloudFallback, setCloudFallback] = useState(true);
  const [selected, setSelected] = useState<Set<AgentName>>(new Set());

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<LocalAIStatus>('/api/settings/local-ai');
      setStatus(res);
      setEnabled(res.enabled);
      setMode(res.mode === 'primary' ? 'primary' : 'selected');
      setCloudFallback(res.cloudFallback !== false);
      setSelected(new Set(res.agentNames));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load Apple Intelligence settings');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const toggleAgent = (name: AgentName) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.patch('/api/settings/local-ai', {
        enabled,
        mode,
        agentNames: Array.from(selected),
        cloudFallback,
      });
      setNotice('Apple Intelligence routing saved.');
      onChanged?.();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const runTest = async () => {
    setTesting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{ ok: boolean; model?: string; sample?: string; error?: string }>(
        '/api/settings/local-ai/test',
        {}
      );
      if (res.ok) {
        setNotice(`On-device model responded (${res.model}): "${res.sample}"`);
      } else {
        setError(res.error || 'Test failed');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Test failed');
    } finally {
      setTesting(false);
    }
  };

  const agents = status?.availableAgents ?? [];
  const available = status?.appleIntelligence?.available ?? false;

  return (
    <div className="surface-card rounded-2xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="size-9 rounded-lg bg-[var(--accent-teal)]/10 border border-[var(--accent-teal)]/20 flex items-center justify-center shrink-0">
            <Cpu className="size-4 text-[var(--accent-teal)]" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Apple Intelligence (On-Device)</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Run selected AI tasks locally on this Mac — zero API key, zero external data transfer.
            </p>
          </div>
        </div>
        {status && (
          <div
            className={`inline-flex items-center gap-1.5 text-xs font-mono font-medium ${
              available ? 'text-[var(--status-success-text)]' : 'text-[var(--text-muted)]'
            }`}
          >
            {available ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
            <span>{available ? 'Available on Mac' : 'Unavailable'}</span>
          </div>
        )}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] py-4">
          <Loader2 className="w-4 h-4 animate-spin" /> Checking Apple Intelligence availability…
        </div>
      ) : (
        <>
          {!available && status && (
            <div className="banner-warning rounded-xl px-4 py-2.5 text-xs">
              {status.appleIntelligence?.reason ||
                'Apple Intelligence is not available. Requires macOS 26+ on Apple Silicon with Apple Intelligence enabled in System Settings.'}
            </div>
          )}

          {/* Live Visual Execution Routing Flow */}
          <div className="surface-inset rounded-xl p-3.5 overflow-x-auto w-full max-w-full">
            <div className="flex items-center gap-2 min-w-[540px] text-xs">
              <div className="flex-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-subtle)] p-2.5">
                <div className="text-[10px] font-mono text-[var(--text-muted)]">01. AI Request</div>
                <div className="font-semibold text-[var(--text-primary)] mt-0.5">Workspace Agent</div>
              </div>
              <ArrowRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              <div className="flex-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-subtle)] p-2.5">
                <div className="text-[10px] font-mono text-[var(--text-muted)]">02. Local Router</div>
                <div className="font-semibold text-[var(--accent-teal)] mt-0.5">
                  {!enabled
                    ? 'Bypassed (Cloud Only)'
                    : mode === 'primary'
                      ? 'All Tasks Local-First'
                      : `${selected.size} Selected Agent(s)`}
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              <div className="flex-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-subtle)] p-2.5">
                <div className="text-[10px] font-mono text-[var(--text-muted)]">03. Resilience Policy</div>
                <div className="font-semibold text-[var(--accent-cyan)] mt-0.5">
                  {!enabled
                    ? 'Gemini Cloud SDK'
                    : cloudFallback
                      ? 'Gemini Cloud Fallback'
                      : 'Strict Local Only'}
                </div>
              </div>
            </div>
          </div>

          <div className="surface-inset rounded-xl px-4 py-3 flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-[var(--text-primary)]">Enable on-device AI routing</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Route eligible tasks through Apple Foundation Models when available
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="Enable on-device AI"
              onClick={() => setEnabled((v) => !v)}
              className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                enabled ? 'bg-[var(--accent-teal)]' : 'bg-[var(--bg-hover)] border border-[var(--border-default)]'
              }`}
            >
              <span
                className={`block w-4 h-4 rounded-full bg-white shadow-sm transition-transform ${
                  enabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {enabled && (
            <div className="space-y-3">
              <p className="text-xs font-medium text-[var(--text-secondary)]">Provider Priority Mode</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label
                  className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs cursor-pointer transition-colors ${
                    mode === 'primary'
                      ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]'
                      : 'surface-inset hover:border-[var(--border-default)]'
                  }`}
                >
                  <input
                    type="radio"
                    name="local-ai-mode"
                    checked={mode === 'primary'}
                    onChange={() => setMode('primary')}
                    className="mt-0.5 accent-[var(--accent-cyan)]"
                  />
                  <span>
                    <span className="font-semibold text-[var(--text-primary)] block">Apple Intelligence primary</span>
                    <span className="text-[var(--text-muted)] mt-0.5 block">
                      Every task tries the on-device model first; Gemini handles fallbacks.
                    </span>
                  </span>
                </label>
                <label
                  className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs cursor-pointer transition-colors ${
                    mode === 'selected'
                      ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]'
                      : 'surface-inset hover:border-[var(--border-default)]'
                  }`}
                >
                  <input
                    type="radio"
                    name="local-ai-mode"
                    checked={mode === 'selected'}
                    onChange={() => setMode('selected')}
                    className="mt-0.5 accent-[var(--accent-cyan)]"
                  />
                  <span>
                    <span className="font-semibold text-[var(--text-primary)] block">Selected agents only</span>
                    <span className="text-[var(--text-muted)] mt-0.5 block">
                      Only checked tasks run on-device; remaining tasks route to Gemini.
                    </span>
                  </span>
                </label>
              </div>
            </div>
          )}

          {enabled && mode === 'selected' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {agents.map((name) => {
                const active = selected.has(name);
                return (
                  <label
                    key={name}
                    className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--bg-selected)] border-[var(--border-selected)] text-[var(--text-primary)]'
                        : 'surface-inset text-[var(--text-secondary)] hover:border-[var(--border-default)]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={() => toggleAgent(name)}
                      className="w-3.5 h-3.5 accent-[var(--accent-cyan)]"
                    />
                    <span className="font-medium">{AGENT_LABELS[name] || name}</span>
                    <span className="ml-auto font-mono text-[10px] text-[var(--text-muted)]">{name}</span>
                  </label>
                );
              })}
            </div>
          )}

          {enabled && (
            <label className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)] cursor-pointer surface-inset rounded-xl px-4 py-3">
              <input
                type="checkbox"
                checked={cloudFallback}
                onChange={(e) => setCloudFallback(e.target.checked)}
                className="w-3.5 h-3.5 mt-0.5 accent-[var(--accent-cyan)]"
              />
              <span>
                Allow Gemini fallback when on-device generation fails — sends Page content to Google for that request.
              </span>
            </label>
          )}

          <p className="text-[11px] text-[var(--text-muted)] flex items-start gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-teal)] shrink-0 mt-0.5" />
            <span>
              {mode === 'primary'
                ? cloudFallback
                  ? 'Every AI task tries Apple Intelligence first. If the on-device model fails, Gemini handles it as permitted.'
                  : 'Every AI task tries Apple Intelligence first. Failures return an explicit error instead of falling back to cloud.'
                : 'The on-device model works best for replies, classification, and short drafts. Unchecked tasks use Gemini.'}
            </span>
          </p>

          {error && (
            <div className="banner-error rounded-xl px-4 py-2.5 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="banner-success rounded-xl px-4 py-2.5 text-xs flex items-start gap-2">
              <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs cursor-pointer whitespace-nowrap"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Save Routing</span>
            </button>
            <button
              type="button"
              onClick={runTest}
              disabled={testing || !available}
              className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer whitespace-nowrap"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span>Test On-Device Model</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
