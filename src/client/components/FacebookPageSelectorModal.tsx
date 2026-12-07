import React, { useEffect, useMemo, useState } from 'react';
import { Check, CheckSquare, RefreshCw, Search, ShieldAlert, Sparkles, Square, X } from 'lucide-react';
import { ApiClient } from '../api.ts';
import { DiscoveredMetaPageDTO } from '../../shared/types.ts';

interface FacebookPageSelectorModalProps {
  api: ApiClient;
  connectionId: string;
  onClose: () => void;
  onConnected: (connectedCount: number) => Promise<void>;
  onReauthorize: (connectionId: string, includeBusiness?: boolean) => Promise<void>;
}

export const FacebookPageSelectorModal: React.FC<FacebookPageSelectorModalProps> = ({
  api,
  connectionId,
  onClose,
  onConnected,
  onReauthorize,
}) => {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [connectionMeta, setConnectionMeta] = useState<{
    id: string;
    metaUserName: string;
    profilePictureUrl: string | null;
    status: string;
    grantedScopes: string[];
    declinedScopes: string[];
  } | null>(null);
  const [pages, setPages] = useState<DiscoveredMetaPageDTO[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const loadPages = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{
        connection: NonNullable<typeof connectionMeta>;
        pages: DiscoveredMetaPageDTO[];
      }>(`/api/integrations/meta/connections/${encodeURIComponent(connectionId)}/pages`);
      setConnectionMeta(res.connection);
      setPages(res.pages || []);
      // Pre-select newly discovered unconnected pages if there are any; otherwise keep existing selection empty until toggled
      const unconnected = (res.pages || []).filter((p) => !p.alreadyConnected).map((p) => p.metaPageId);
      setSelectedIds(new Set(unconnected));
    } catch (err: any) {
      setError(err?.message || 'Unable to load authorized Facebook Pages.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPages();
  }, [connectionId]);

  const filteredPages = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return pages;
    return pages.filter(
      (p) =>
        p.pageName.toLowerCase().includes(q) ||
        p.metaPageId.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [pages, search]);

  const togglePage = (metaPageId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(metaPageId)) next.delete(metaPageId);
      else next.add(metaPageId);
      return next;
    });
  };

  const handleSelectAll = () => {
    setSelectedIds(new Set(filteredPages.map((p) => p.metaPageId)));
  };

  const handleSelectUnconnected = () => {
    setSelectedIds(new Set(filteredPages.filter((p) => !p.alreadyConnected).map((p) => p.metaPageId)));
  };

  const handleClear = () => {
    setSelectedIds(new Set());
  };

  const handleConnectSelected = async (connectAll = false) => {
    setSubmitting(true);
    setError(null);
    try {
      const payload = connectAll
        ? { connectAll: true }
        : { metaPageIds: Array.from(selectedIds) };
      const res = await api.post<{ connectedPages: Array<{ id: string }> }>(
        `/api/integrations/meta/connections/${encodeURIComponent(connectionId)}/pages/connect`,
        payload
      );
      await onConnected(res.connectedPages?.length || 0);
    } catch (err: any) {
      setError(err?.message || 'Failed to connect selected Facebook Pages.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="fb-page-selector-title"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="surface-elevated rounded-2xl w-full max-w-3xl max-h-[88vh] flex flex-col border border-[var(--border-strong)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[var(--border-default)] flex items-start justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {connectionMeta?.profilePictureUrl ? (
              <img
                src={connectionMeta.profilePictureUrl}
                alt={connectionMeta.metaUserName}
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-full object-cover border border-[var(--border-strong)] shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-[var(--bg-inset)] border border-[var(--border-strong)] flex items-center justify-center text-sm font-semibold text-[var(--accent-cyan)] shrink-0">
                {(connectionMeta?.metaUserName || 'FB').slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <h2 id="fb-page-selector-title" className="text-base font-semibold text-[var(--text-primary)] truncate">
                Select Facebook Pages to Connect
              </h2>
              <p className="text-xs text-[var(--text-muted)] truncate">
                {connectionMeta
                  ? `Signed in as ${connectionMeta.metaUserName} · Choose one, multiple, or all authorized Pages`
                  : 'Loading Facebook account...'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Page selector"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {error && (
            <div className="px-4 py-3 rounded-xl banner-error text-xs flex items-center justify-between gap-3">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadPages()}
                className="underline font-medium shrink-0 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {connectionMeta && connectionMeta.declinedScopes.length > 0 && (
            <div className="px-4 py-3 rounded-xl banner-warning text-xs flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Some permissions were declined</div>
                  <div className="opacity-90 mt-0.5">
                    Declined: <span className="font-mono">{connectionMeta.declinedScopes.join(', ')}</span>. Affected features remain disabled until granted.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void onReauthorize(connectionMeta.id)}
                className="btn-accent-subtle px-3 py-1.5 rounded-lg font-medium cursor-pointer shrink-0"
              >
                Reauthorize Missing Permissions
              </button>
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-sm text-[var(--text-muted)] flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-[var(--accent-cyan)]" />
              <span>Loading authorized Facebook Pages...</span>
            </div>
          ) : pages.length === 0 ? (
            <div className="surface-inset rounded-xl p-6 text-center space-y-3">
              <div className="text-sm font-semibold text-[var(--text-primary)]">No Eligible Facebook Pages Found</div>
              <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto leading-relaxed">
                Meta did not return any managed Facebook Pages for this account. Make sure you hold an Admin or Editor role on at least one Facebook Page and granted <span className="font-mono text-[var(--accent-cyan)]">pages_show_list</span>.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => void onReauthorize(connectionId, false)}
                  className="btn-primary px-3.5 py-2 rounded-lg text-xs cursor-pointer"
                >
                  Reauthorize Facebook Access
                </button>
                <button
                  type="button"
                  onClick={() => void onReauthorize(connectionId, true)}
                  className="btn-secondary px-3.5 py-2 rounded-lg text-xs cursor-pointer"
                >
                  Include Business Portfolio Pages
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={`Filter ${pages.length} authorized Page(s)...`}
                    className="app-input w-full pl-8 pr-3 py-1.5 rounded-lg text-xs"
                  />
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={handleSelectAll}
                    className="btn-secondary px-2.5 py-1.5 rounded-lg cursor-pointer"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectUnconnected}
                    className="btn-secondary px-2.5 py-1.5 rounded-lg cursor-pointer"
                  >
                    Select New
                  </button>
                  <button
                    type="button"
                    onClick={handleClear}
                    className="btn-secondary px-2.5 py-1.5 rounded-lg cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                {filteredPages.map((pg) => {
                  const isChecked = selectedIds.has(pg.metaPageId);
                  return (
                    <div
                      key={pg.metaPageId}
                      onClick={() => togglePage(pg.metaPageId)}
                      role="checkbox"
                      aria-checked={isChecked}
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === ' ' || e.key === 'Enter') {
                          e.preventDefault();
                          togglePage(pg.metaPageId);
                        }
                      }}
                      className={`p-4 rounded-xl border transition-colors cursor-pointer flex items-start justify-between gap-4 ${
                        isChecked
                          ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]'
                          : 'surface-card hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="mt-1 text-[var(--accent-cyan)] shrink-0">
                          {isChecked ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-[var(--text-muted)]" />}
                        </div>
                        {pg.pictureUrl ? (
                          <img
                            src={pg.pictureUrl}
                            alt={pg.pageName}
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 rounded-xl object-cover border border-[var(--border-default)] shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-xl bg-[var(--bg-inset)] border border-[var(--border-default)] flex items-center justify-center text-xs font-semibold text-[var(--accent-cyan)] shrink-0">
                            {pg.pageName.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[var(--text-primary)]">{pg.pageName}</span>
                            {pg.alreadyConnected ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-[var(--status-success-bg)] text-[var(--status-success-text)]">
                                <Check className="w-3 h-3" />
                                Connected
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-[var(--bg-inset)] text-[var(--accent-cyan)] border border-[var(--border-default)]">
                                Available
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[var(--text-muted)] mt-0.5">
                            {pg.category} · ID: <span className="font-mono">{pg.metaPageId}</span> ·{' '}
                            <span className="tabular-nums">{pg.followersCount.toLocaleString()} followers</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-2">
                            {pg.availableFeatures.slice(0, 5).map((feat) => (
                              <span
                                key={feat.featureId}
                                className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                                  feat.available
                                    ? 'bg-[var(--bg-inset)] border-[var(--border-default)] text-[var(--accent-teal-hover)]'
                                    : 'bg-[var(--bg-inset)] border-[var(--border-subtle)] text-[var(--text-muted)] opacity-75'
                                }`}
                              >
                                {feat.label}: {feat.available ? 'Ready' : `Needs ${feat.missingScopes.join(', ')}`}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-inset)]/60">
          <div className="text-xs text-[var(--text-muted)]">
            {pages.length > 0 ? `${selectedIds.size} of ${pages.length} Page(s) selected` : 'No Pages selected yet'}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary px-4 py-2 rounded-lg text-xs cursor-pointer"
            >
              Skip for Now
            </button>
            {pages.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={submitting || selectedIds.size === 0}
                  onClick={() => void handleConnectSelected(false)}
                  className="btn-primary px-4 py-2 rounded-lg text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{submitting ? 'Connecting...' : `Connect Selected (${selectedIds.size})`}</span>
                </button>
                {selectedIds.size < pages.length && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleConnectSelected(true)}
                    className="btn-accent-subtle px-3.5 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-50"
                  >
                    Connect All ({pages.length})
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
