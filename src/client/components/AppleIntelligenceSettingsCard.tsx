import React, { useEffect, useState } from 'react';
import { Cpu, Sparkles, CheckCircle2, AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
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
    load();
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
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Cpu className="w-5 h-5 text-[var(--color-accent)]" />
          <div>
            <h3 className="font-semibold text-sm">Apple Intelligence (On-Device)</h3>
            <p className="text-xs text-[var(--text-muted)]">
              Run selected AI tasks locally on this Mac — no API key, no data leaves the device.
            </p>
          </div>
        </div>
        {status && (
          <span
            className={`inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full border ${
              available
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                : 'bg-zinc-500/10 text-zinc-400 border-zinc-500/30'
            }`}
          >
            {available ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
            {available ? 'AVAILABLE' : 'UNAVAILABLE'}
          </span>
        )}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] py-4">
          <Loader2 className="w-4 h-4 animate-spin" /> Checking Apple Intelligence availability…
        </div>
      ) : (
        <>
          {!available && status && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {status.appleIntelligence?.reason ||
                'Apple Intelligence is not available. Requires macOS 26+ on Apple Silicon with Apple Intelligence enabled in System Settings.'}
            </div>
          )}

          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="w-4 h-4 accent-[var(--color-accent)]"
            />
            <span className="text-sm font-medium">Enable on-device AI</span>
          </label>

          {enabled && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-[var(--text-secondary)]">Provider priority</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label
                  className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer transition-colors ${
                    mode === 'primary'
                      ? 'border-[var(--color-accent)]/50 bg-[var(--color-accent)]/5'
                      : 'border-[var(--border-color)] hover:border-[var(--color-accent)]/30'
                  }`}
                >
                  <input
                    type="radio"
                    name="local-ai-mode"
                    checked={mode === 'primary'}
                    onChange={() => setMode('primary')}
                    className="mt-0.5 accent-[var(--color-accent)]"
                  />
                  <span>
                    <span className="font-medium block">Apple Intelligence primary</span>
                    <span className="text-[var(--text-muted)]">
                      Every task tries the on-device model first; Gemini is only the fallback.
                    </span>
                  </span>
                </label>
                <label
                  className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer transition-colors ${
                    mode === 'selected'
                      ? 'border-[var(--color-accent)]/50 bg-[var(--color-accent)]/5'
                      : 'border-[var(--border-color)] hover:border-[var(--color-accent)]/30'
                  }`}
                >
                  <input
                    type="radio"
                    name="local-ai-mode"
                    checked={mode === 'selected'}
                    onChange={() => setMode('selected')}
                    className="mt-0.5 accent-[var(--color-accent)]"
                  />
                  <span>
                    <span className="font-medium block">Selected agents only</span>
                    <span className="text-[var(--text-muted)]">
                      Only the tasks you pick below run on-device; everything else uses Gemini.
                    </span>
                  </span>
                </label>
              </div>
            </div>
          )}

          {enabled && mode === 'selected' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {agents.map((name) => (
              <label
                key={name}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer transition-colors ${
                  selected.has(name)
                    ? 'border-[var(--color-accent)]/50 bg-[var(--color-accent)]/5'
                    : 'border-[var(--border-color)] hover:border-[var(--color-accent)]/30'
                }`}
              >
                <input
                  type="checkbox"
                  checked={selected.has(name)}
                  onChange={() => toggleAgent(name)}
                  className="w-3.5 h-3.5 accent-[var(--color-accent)]"
                />
                <span>{AGENT_LABELS[name] || name}</span>
                <span className="ml-auto font-mono text-[10px] text-[var(--text-muted)]">{name}</span>
              </label>
            ))}
            </div>
          )}

          {enabled && (
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={cloudFallback}
                onChange={(e) => setCloudFallback(e.target.checked)}
                className="w-3.5 h-3.5 accent-[var(--color-accent)]"
              />
              Allow Gemini fallback when on-device generation fails — sends Page content to Google for that request.
            </label>
          )}

          <p className="text-[11px] text-[var(--text-muted)]">
            {mode === 'primary'
              ? cloudFallback
                ? 'Every AI task tries Apple Intelligence first. If the on-device model fails, Gemini handles it — only because you allowed it above.'
                : 'Every AI task tries Apple Intelligence first. If the on-device model fails, the task reports an error instead of silently sending data to Gemini.'
              : 'The on-device model is small — best for replies, classification, and short drafts. Tasks not selected here use Gemini. If Apple Intelligence is unavailable, calls automatically fall back to Gemini.'}
          </p>

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300 flex items-start gap-2">
              <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-xs font-medium hover:opacity-90 disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Routing
            </button>
            <button
              type="button"
              onClick={runTest}
              disabled={testing || !available}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-medium hover:border-[var(--color-accent)]/40 disabled:opacity-50"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              Test On-Device Model
            </button>
          </div>
        </>
      )}
    </div>
  );
}
