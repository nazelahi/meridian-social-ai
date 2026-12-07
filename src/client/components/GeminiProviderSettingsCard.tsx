import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, ExternalLink, CheckCircle2, AlertTriangle, Trash2, Plug } from 'lucide-react';
import { ApiClient } from '../api.ts';
import { KpiCard } from './KpiCard.tsx';
import { KpiSeriesPoint } from '../utils/kpiMetrics.ts';
import { AIConnectionStatus, AIProviderConfigDTO, GeminiModelSpec } from '../../shared/types.ts';

interface AIUsageStats {
  calls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

interface AISettingsOverviewResponse {
  hasUsableKey: boolean;
  effectiveScope: 'personal' | 'workspace' | null;
  effectiveModel: string;
  effectiveStatus: AIConnectionStatus;
  requireWorkspaceKey: boolean;
  memberCount?: number;
  canManageWorkspaceKey: boolean;
  personalConfig: AIProviderConfigDTO;
  workspaceConfig: AIProviderConfigDTO;
  models: GeminiModelSpec[];
  usageSummary: {
    periodDays: number;
    costDisclaimer: string;
    personal: AIUsageStats;
    workspace: AIUsageStats;
    byFeature: Array<{
      feature: string;
      model: string;
      keyScope: string;
      calls: number;
      totalTokens: number;
      estimatedCostUsd: number;
      errors: number;
    }>;
  };
}

function formatStatusLabel(status: AIConnectionStatus | 'TESTING'): string {
  switch (status) {
    case 'TESTING':
      return 'Testing connection';
    case 'CONNECTED':
      return 'Connected';
    case 'INVALID_KEY':
      return 'Invalid API key';
    case 'QUOTA_EXCEEDED':
      return 'Quota exceeded';
    case 'PROVIDER_UNAVAILABLE':
      return 'Provider unavailable';
    case 'AUTH_ERROR':
      return 'Authentication or permission error';
    case 'MODEL_UNAVAILABLE':
      return 'Model unavailable';
    default:
      return 'Not configured';
  }
}

function statusColorClass(status: AIConnectionStatus | 'TESTING'): string {
  if (status === 'CONNECTED') return 'text-[var(--status-success-text)]';
  if (status === 'TESTING') return 'text-[var(--accent-cyan)]';
  if (status === 'NOT_CONFIGURED') return 'text-[var(--status-warning-text)]';
  return 'text-[var(--status-error-text)]';
}

export const GeminiProviderSettingsCard: React.FC<{
  api: ApiClient;
  onStatusChanged: () => Promise<void>;
}> = ({ api, onStatusChanged }) => {
  const [data, setData] = useState<AISettingsOverviewResponse | null>(null);
  const [providerChoice, setProviderChoice] = useState<'gemini'>('gemini');

  // Personal key state
  const [personalKeyInput, setPersonalKeyInput] = useState('');
  const [showPersonalKey, setShowPersonalKey] = useState(false);
  const [personalModel, setPersonalModel] = useState('gemini-4-hydrogen');
  const [testingPersonal, setTestingPersonal] = useState(false);
  const [savingPersonal, setSavingPersonal] = useState(false);

  // Workspace key state (admin/owner)
  const [workspaceKeyInput, setWorkspaceKeyInput] = useState('');
  const [showWorkspaceKey, setShowWorkspaceKey] = useState(false);
  const [workspaceModel, setWorkspaceModel] = useState('gemini-4-hydrogen');
  const [requireWorkspaceKey, setRequireWorkspaceKey] = useState(false);
  const [testingWorkspace, setTestingWorkspace] = useState(false);
  const [savingWorkspace, setSavingWorkspace] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = async () => {
    const res = await api.get<AISettingsOverviewResponse>('/api/settings/ai');
    setData(res);
    setPersonalModel(res.personalConfig.selectedModel || 'gemini-4-hydrogen');
    setWorkspaceModel(res.workspaceConfig.selectedModel || 'gemini-4-hydrogen');
    setRequireWorkspaceKey(Boolean(res.requireWorkspaceKey));
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSavePersonal = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPersonal(true);
    setFeedback(null);
    try {
      await api.put('/api/settings/ai/personal', {
        apiKey: personalKeyInput.trim() ? personalKeyInput.trim() : undefined,
        selectedModel: personalModel,
      });
      setPersonalKeyInput('');
      setShowPersonalKey(false);
      await load();
      await onStatusChanged();
      setFeedback({ type: 'ok', text: 'Personal Gemini API configuration encrypted and saved.' });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setSavingPersonal(false);
    }
  };

  const handleTestPersonal = async () => {
    setTestingPersonal(true);
    setFeedback(null);
    try {
      const res = await api.post<{ ok: boolean; status: AIConnectionStatus; message: string }>(
        '/api/settings/ai/personal/test',
        {
          apiKey: personalKeyInput.trim() ? personalKeyInput.trim() : undefined,
          selectedModel: personalModel,
        }
      );
      await load();
      await onStatusChanged();
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setTestingPersonal(false);
    }
  };

  const handleRemovePersonal = async () => {
    setFeedback(null);
    try {
      await api.del('/api/settings/ai/personal');
      setPersonalKeyInput('');
      await load();
      await onStatusChanged();
      setFeedback({ type: 'ok', text: 'Personal Gemini API key removed.' });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    }
  };

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingWorkspace(true);
    setFeedback(null);
    try {
      await api.put('/api/settings/ai/workspace', {
        apiKey: workspaceKeyInput.trim() ? workspaceKeyInput.trim() : undefined,
        selectedModel: workspaceModel,
        requireWorkspaceKey,
      });
      setWorkspaceKeyInput('');
      setShowWorkspaceKey(false);
      await load();
      await onStatusChanged();
      setFeedback({ type: 'ok', text: 'Workspace Gemini API configuration updated.' });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setSavingWorkspace(false);
    }
  };

  const handleTestWorkspace = async () => {
    setTestingWorkspace(true);
    setFeedback(null);
    try {
      const res = await api.post<{ ok: boolean; status: AIConnectionStatus; message: string }>(
        '/api/settings/ai/workspace/test',
        {
          apiKey: workspaceKeyInput.trim() ? workspaceKeyInput.trim() : undefined,
          selectedModel: workspaceModel,
        }
      );
      await load();
      await onStatusChanged();
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setTestingWorkspace(false);
    }
  };

  const handleRemoveWorkspace = async () => {
    setFeedback(null);
    try {
      await api.del('/api/settings/ai/workspace');
      setWorkspaceKeyInput('');
      await load();
      await onStatusChanged();
      setFeedback({ type: 'ok', text: 'Workspace-managed Gemini API key removed.' });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    }
  };

  const personalStatus: AIConnectionStatus | 'TESTING' = testingPersonal
    ? 'TESTING'
    : data?.personalConfig.connectionStatus ?? 'NOT_CONFIGURED';
  const workspaceStatus: AIConnectionStatus | 'TESTING' = testingWorkspace
    ? 'TESTING'
    : data?.workspaceConfig.connectionStatus ?? 'NOT_CONFIGURED';

  const models = data?.models ?? [];
  // Single-member workspaces don't need the personal/workspace split — one
  // workspace-scoped key covers interactive and scheduled AI jobs.
  const isSingleMember = (data?.memberCount ?? 0) > 0 && (data?.memberCount ?? 0) <= 1;

  return (
    <div className="space-y-6">
      <div className="surface-card rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[var(--accent-cyan)]" />
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Gemini AI Provider &amp; API Key Configuration (BYOK)
              </h2>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Connect your own Google Gemini API key. Keys are encrypted at rest on the server and never exposed to the browser or shared across users.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="AI Provider"
              value={providerChoice}
              onChange={(e) => setProviderChoice(e.target.value as 'gemini')}
              className="app-input px-3 py-1.5 rounded-lg text-xs"
            >
              <option value="gemini">Google Gemini (Official SDK)</option>
            </select>
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noopener noreferrer"
              className="btn-accent-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium"
            >
              <span>Manage Keys in Google AI Studio</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Active Credential Resolution Banner */}
        <div className="surface-inset p-4 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            {data?.hasUsableKey ? (
              <CheckCircle2 className="w-4 h-4 text-[var(--status-success-text)] shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-[var(--status-warning-text)] shrink-0" />
            )}
            <div>
              <div className="text-[var(--text-primary)] font-medium">
                {data?.hasUsableKey
                  ? data.effectiveScope === 'personal'
                    ? 'Active Credentials: Using Your Personal Gemini API Key'
                    : 'Active Credentials: Using Workspace-Managed Gemini API Key'
                  : 'No Usable Gemini API Key Configured'}
              </div>
              <div className="text-[var(--text-muted)] mt-0.5">
                {data?.requireWorkspaceKey
                  ? 'Workspace policy enforces the workspace-managed key for all members.'
                  : 'Precedence: Your personal key is used first; workspace-managed key acts as optional team fallback.'}
              </div>
            </div>
          </div>
          {data?.hasUsableKey && (
            <div className="font-mono text-[var(--text-secondary)]">
              <span>{data.effectiveModel}</span> ·{' '}
              <span className={statusColorClass(data.effectiveStatus)}>
                {formatStatusLabel(data.effectiveStatus)}
              </span>
            </div>
          )}
        </div>

        {feedback && (
          <div
            className={`px-4 py-2.5 rounded-xl text-xs ${
              feedback.type === 'ok' ? 'banner-success' : 'banner-error'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {isSingleMember && data?.personalConfig.configured && (
          <div className="px-4 py-3 rounded-xl banner-warning text-xs flex flex-wrap items-center justify-between gap-3">
            <span>
              A personal API key is still saved and takes precedence over the workspace key.
              Remove it so the key below is used for everything.
            </span>
            <button
              type="button"
              onClick={handleRemovePersonal}
              className="btn-accent-subtle px-3 py-1 rounded-lg font-medium cursor-pointer shrink-0"
            >
              Remove Personal Key
            </button>
          </div>
        )}

        <div className={`grid grid-cols-1 ${isSingleMember ? '' : 'lg:grid-cols-2'} gap-6`}>
          {/* Personal API Key Panel */}
          {!isSingleMember && (
          <form onSubmit={handleSavePersonal} className="surface-inset p-5 rounded-xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Personal Gemini API Key</h3>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Private to your account. Never visible to other users or admins.
                </p>
              </div>
              <span className={`text-xs font-medium ${statusColorClass(personalStatus)}`}>
                {formatStatusLabel(personalStatus)}
              </span>
            </div>

            {data?.personalConfig.configured && (
              <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)]">
                <span>
                  Stored Key: <span className="font-mono text-[var(--accent-cyan)]">{data.personalConfig.maskedKey}</span>
                </span>
                <span className="text-[var(--text-muted)]">
                  {data.personalConfig.lastVerifiedAt
                    ? `Verified ${new Date(data.personalConfig.lastVerifiedAt).toLocaleString()}`
                    : 'Not yet verified'}
                </span>
              </div>
            )}

            {data?.personalConfig.lastErrorMessage && (
              <div className="text-[11px] text-[var(--status-error-text)]">{data.personalConfig.lastErrorMessage}</div>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">
                  {data?.personalConfig.configured ? 'Replace Personal API Key (optional)' : 'Personal Gemini API Key'}
                </label>
                <div className="relative">
                  <input
                    type={showPersonalKey ? 'text' : 'password'}
                    autoComplete="off"
                    value={personalKeyInput}
                    onChange={(e) => setPersonalKeyInput(e.target.value)}
                    placeholder={data?.personalConfig.configured ? 'Enter new key to rotate' : 'AIza...'}
                    className="app-input w-full pr-10 px-3 py-2 rounded-lg font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPersonalKey((v) => !v)}
                    aria-label={showPersonalKey ? 'Hide personal API key' : 'Show personal API key'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {showPersonalKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Selected Model</label>
                <select
                  value={personalModel}
                  onChange={(e) => setPersonalModel(e.target.value)}
                  className="app-input w-full px-3 py-2 rounded-lg"
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} (~${m.inputCostPer1MTokensUsd}/1M in · ${m.outputCostPer1MTokensUsd}/1M out)
                    </option>
                  ))}
                </select>
                {models.find((m) => m.id === personalModel) && (
                  <p className="text-[11px] text-[var(--text-muted)] mt-1">
                    {models.find((m) => m.id === personalModel)?.description}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={savingPersonal}
                className="btn-primary px-3.5 py-2 rounded-lg text-xs cursor-pointer"
              >
                {savingPersonal ? 'Saving...' : data?.personalConfig.configured ? 'Update Key & Model' : 'Save Key'}
              </button>
              <button
                type="button"
                disabled={testingPersonal || (!personalKeyInput.trim() && !data?.personalConfig.configured)}
                onClick={handleTestPersonal}
                className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer"
              >
                <Plug className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                <span>{testingPersonal ? 'Testing...' : 'Test Connection'}</span>
              </button>
              {data?.personalConfig.configured && (
                <button
                  type="button"
                  onClick={handleRemovePersonal}
                  className="btn-danger inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs cursor-pointer ml-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              )}
            </div>
          </form>
          )}

          {/* Workspace-Managed API Key Panel */}
          <form onSubmit={handleSaveWorkspace} className="surface-inset p-5 rounded-xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  {isSingleMember ? 'Gemini API Key' : 'Workspace-Managed Gemini API Key'}
                </h3>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {isSingleMember
                    ? 'Your Gemini key — encrypted at rest and used for all AI features, including scheduled autonomous jobs.'
                    : 'Shared team key managed by workspace owners & admins; also used for scheduled autonomous jobs.'}
                </p>
              </div>
              <span className={`text-xs font-medium ${statusColorClass(workspaceStatus)}`}>
                {formatStatusLabel(workspaceStatus)}
              </span>
            </div>

            {data?.workspaceConfig.configured && (
              <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)]">
                <span>
                  Stored Key: <span className="font-mono text-[var(--accent-teal-hover)]">{data.workspaceConfig.maskedKey}</span>
                </span>
                <span className="text-[var(--text-muted)]">
                  {data.workspaceConfig.lastVerifiedAt
                    ? `Verified ${new Date(data.workspaceConfig.lastVerifiedAt).toLocaleString()}`
                    : 'Not yet verified'}
                </span>
              </div>
            )}

            {data?.workspaceConfig.lastErrorMessage && (
              <div className="text-[11px] text-[var(--status-error-text)]">{data.workspaceConfig.lastErrorMessage}</div>
            )}

            {data?.canManageWorkspaceKey ? (
              <>
                <div className="space-y-3 text-xs">
                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1">
                      {data.workspaceConfig.configured ? 'Replace Workspace API Key (optional)' : 'Workspace Gemini API Key'}
                    </label>
                    <div className="relative">
                      <input
                        type={showWorkspaceKey ? 'text' : 'password'}
                        autoComplete="off"
                        value={workspaceKeyInput}
                        onChange={(e) => setWorkspaceKeyInput(e.target.value)}
                        placeholder={data.workspaceConfig.configured ? 'Enter new workspace key' : 'AIza...'}
                        className="app-input w-full pr-10 px-3 py-2 rounded-lg font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowWorkspaceKey((v) => !v)}
                        aria-label={showWorkspaceKey ? 'Hide workspace API key' : 'Show workspace API key'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        {showWorkspaceKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1">
                      {isSingleMember ? 'Default Model' : 'Workspace Default Model'}
                    </label>
                    <select
                      value={workspaceModel}
                      onChange={(e) => setWorkspaceModel(e.target.value)}
                      className="app-input w-full px-3 py-2 rounded-lg"
                    >
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {!isSingleMember && (
                    <label className="inline-flex items-center gap-2 text-[var(--text-secondary)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={requireWorkspaceKey}
                        onChange={(e) => setRequireWorkspaceKey(e.target.checked)}
                        className="accent-[#45D9E0]"
                      />
                      <span>Require workspace-managed key (ignore member personal keys)</span>
                    </label>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={savingWorkspace}
                    className="btn-primary px-3.5 py-2 rounded-lg text-xs cursor-pointer"
                  >
                    {savingWorkspace ? 'Saving...' : isSingleMember ? 'Save Settings' : 'Save Workspace Settings'}
                  </button>
                  <button
                    type="button"
                    disabled={testingWorkspace || (!workspaceKeyInput.trim() && !data.workspaceConfig.configured)}
                    onClick={handleTestWorkspace}
                    className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer"
                  >
                    <Plug className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                    <span>{testingWorkspace ? 'Testing...' : 'Test Connection'}</span>
                  </button>
                  {data.workspaceConfig.configured && (
                    <button
                      type="button"
                      onClick={handleRemoveWorkspace}
                      className="btn-danger inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs cursor-pointer ml-auto"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="text-xs text-[var(--text-muted)] space-y-2 py-2">
                <p>Only workspace owners and admins can configure or test the workspace-managed Gemini key.</p>
                <p className="text-[var(--text-secondary)]">
                  Selected Workspace Model: <span className="font-mono text-[var(--accent-cyan)]">{data?.workspaceConfig.selectedModel}</span>
                </p>
              </div>
            )}
          </form>
        </div>

        {/* BYOK Usage & Estimated Cost Visibility */}
        {data?.usageSummary && (
          <div className="surface-inset p-5 rounded-xl space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                30-Day BYOK Usage &amp; Estimated Cost Visibility
              </h3>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">{data.usageSummary.costDisclaimer}</p>
            </div>

            {(() => {
              const personal = data.usageSummary.personal;
              const ws = data.usageSummary.workspace;
              const byFeature = data.usageSummary.byFeature || [];
              const featureCallBars: KpiSeriesPoint[] = byFeature.map((f) => ({
                label: f.feature,
                value: Number(f.calls || 0),
              }));
              const featureCostBars: KpiSeriesPoint[] = byFeature.map((f) => ({
                label: f.feature,
                value: Number(f.estimatedCostUsd || 0),
              }));

              return (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 items-stretch">
                  <KpiCard
                    title="Your Personal Calls"
                    value={personal.calls}
                    visualization={ws.calls > 0 ? 'progress' : 'none'}
                    progress={ws.calls > 0 ? { value: personal.calls, max: ws.calls, label: 'Share' } : null}
                    comparisonLabel={`~$${Number(personal.estimatedCostUsd || 0).toFixed(4)} est.`}
                    chartColor="cyan"
                  />
                  <KpiCard
                    title="Your Personal Tokens"
                    value={Number(personal.totalTokens || 0)}
                    visualization={ws.totalTokens > 0 ? 'progress' : 'none'}
                    progress={
                      ws.totalTokens > 0
                        ? { value: Number(personal.totalTokens || 0), max: Number(ws.totalTokens || 0), label: 'Share' }
                        : null
                    }
                    comparisonLabel={`${Number(ws.totalTokens || 0).toLocaleString()} workspace`}
                    chartColor="teal"
                  />
                  <KpiCard
                    title="Workspace AI Calls"
                    value={ws.calls}
                    visualization={featureCallBars.length >= 2 ? 'bar' : 'none'}
                    series={featureCallBars}
                    comparisonLabel={`${byFeature.length} feature/model row(s)`}
                    chartColor="cyan"
                  />
                  <KpiCard
                    title="Est. 30d Workspace Spend"
                    value={`$${Number(ws.estimatedCostUsd || 0).toFixed(4)}`}
                    visualization={featureCostBars.some((b) => b.value > 0) ? 'bar' : 'none'}
                    series={featureCostBars}
                    comparisonLabel="Based on logged tokens"
                    chartColor="teal"
                  />
                </div>
              );
            })()}

            {data.usageSummary.byFeature.length > 0 && (() => {
              const maxTokens = Math.max(
                ...data.usageSummary.byFeature.map((r) => Number(r.totalTokens || 0)),
                1
              );
              return (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)]">
                      <tr>
                        <th className="py-2 pr-4 font-medium">Feature / Agent</th>
                        <th className="py-2 px-3 font-medium">Model</th>
                        <th className="py-2 px-3 font-medium">Key Scope</th>
                        <th className="py-2 px-3 font-medium w-40">Token Share</th>
                        <th className="py-2 px-3 text-right font-medium">Requests</th>
                        <th className="py-2 px-3 text-right font-medium">Tokens</th>
                        <th className="py-2 pl-3 text-right font-medium">Est. Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {data.usageSummary.byFeature.map((row, idx) => {
                        const tok = Number(row.totalTokens || 0);
                        const barPct = Math.max(tok > 0 ? 4 : 0, (tok / maxTokens) * 100);
                        return (
                          <tr key={idx} className="hover:bg-[var(--bg-hover)]/35">
                            <td className="py-2 pr-4 font-mono text-[var(--text-primary)]">{row.feature}</td>
                            <td className="py-2 px-3 font-mono text-[var(--accent-cyan)]">{row.model}</td>
                            <td className="py-2 px-3 text-[var(--text-secondary)] capitalize">{row.keyScope}</td>
                            <td className="py-2 px-3">
                              <div className="h-1.5 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                                <div
                                  className="h-full rounded-sm bg-[var(--accent-cyan)]"
                                  style={{ width: `${barPct}%` }}
                                />
                              </div>
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums text-[var(--text-secondary)]">{row.calls}</td>
                            <td className="py-2 px-3 text-right tabular-nums text-[var(--text-secondary)]">
                              {tok.toLocaleString()}
                            </td>
                            <td className="py-2 pl-3 text-right tabular-nums font-mono text-[var(--status-success-text)]">
                              ~${Number(row.estimatedCostUsd || 0).toFixed(4)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
};
