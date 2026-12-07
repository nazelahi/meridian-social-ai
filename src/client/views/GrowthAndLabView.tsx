import React, { useEffect, useState } from 'react';
import { Rocket, Radar, FlaskConical, Lightbulb, Sparkles, Play, CheckCircle2, Plus } from 'lucide-react';
import { ApiClient } from '../api.ts';
import { PageSummary } from './DashboardAndPages.tsx';
import { KpiCard } from '../components/KpiCard.tsx';
import { KpiSeriesPoint } from '../utils/kpiMetrics.ts';

function safeJsonParse(raw: any, fallback: any) {
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw || fallback;
  } catch {
    return fallback;
  }
}

export const GrowthAndLabView: React.FC<{
  api: ApiClient;
  pages: PageSummary[];
  selectedPageId: string;
}> = ({ api, pages, selectedPageId }) => {
  const [tab, setTab] = useState<'campaigns' | 'competitors' | 'experiments' | 'opportunities'>('campaigns');
  const [pageId, setPageId] = useState(selectedPageId !== 'all' ? selectedPageId : pages[0]?.id || '');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Campaigns state
  const [campaigns, setCampaigns] = useState<Array<Record<string, any>>>([]);
  const [campRecs, setCampRecs] = useState<Array<Record<string, any>>>([]);
  const [campGoal, setCampGoal] = useState('');
  const [campOffer, setCampOffer] = useState('');

  // Competitors state
  const [competitors, setCompetitors] = useState<Array<Record<string, any>>>([]);
  const [compReports, setCompReports] = useState<Array<Record<string, any>>>([]);
  const [compForm, setCompForm] = useState({ competitorName: '', facebookUrl: '', publicNotes: '' });

  // Experiments state
  const [experiments, setExperiments] = useState<Array<Record<string, any>>>([]);
  const [evaluatingId, setEvaluatingId] = useState<string | null>(null);
  const [evalForm, setEvalForm] = useState({ sampleA: '', sampleB: '', metricRateA: '', metricRateB: '' });
  const [expForm, setExpForm] = useState({
    title: '',
    hypothesis: '',
    variableTested: 'Opening Hook',
    targetMetric: 'Engagement Rate',
    variantALabel: 'Data-backed opening insight',
    variantBLabel: 'Direct customer question hook',
    startImmediately: true,
  });

  // Opportunities state
  const [opportunities, setOpportunities] = useState<Array<Record<string, any>>>([]);

  useEffect(() => {
    if (selectedPageId !== 'all') setPageId(selectedPageId);
    else if (!pageId && pages[0]?.id) setPageId(pages[0].id);
  }, [selectedPageId, pages]);

  const loadAll = async () => {
    const [cRes, compRes, eRes, oRes] = await Promise.all([
      api.get<{ campaigns: any[]; recommendations: any[] }>('/api/campaigns'),
      api.get<{ competitors: any[]; reports: any[] }>('/api/competitors'),
      api.get<{ experiments: any[] }>('/api/experiments'),
      api.get<{ opportunities: any[] }>('/api/opportunities'),
    ]);
    setCampaigns(cRes.campaigns);
    setCampRecs(cRes.recommendations);
    setCompetitors(compRes.competitors);
    setCompReports(compRes.reports);
    setExperiments(eRes.experiments);
    setOpportunities(oRes.opportunities);
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handlePlanCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pageId || !campGoal.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await api.post('/api/campaigns/plan', { pageId, goal: campGoal, productOrOffer: campOffer });
      setCampGoal('');
      setCampOffer('');
      await loadAll();
      setFeedback('AI Campaign Plan created in DRAFT status for review.');
    } catch (err: any) {
      setFeedback(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddCompetitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pageId || !compForm.competitorName.trim()) return;
    setFeedback(null);
    try {
      await api.post('/api/competitors', { pageId, ...compForm });
      setCompForm({ competitorName: '', facebookUrl: '', publicNotes: '' });
      await loadAll();
      setFeedback('Competitor saved for positioning monitoring.');
    } catch (err: any) {
      setFeedback(err.message);
    }
  };

  const handleAnalyzeCompetitors = async () => {
    if (!pageId) return;
    setBusy(true);
    setFeedback(null);
    try {
      await api.post('/api/competitors/analyze', { pageId });
      await loadAll();
      setFeedback('Competitor content-gap & differentiation report generated.');
    } catch (err: any) {
      setFeedback(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateExperiment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pageId || !expForm.title.trim()) return;
    setFeedback(null);
    try {
      await api.post('/api/experiments', {
        pageId,
        title: expForm.title,
        hypothesis: expForm.hypothesis || 'Question hooks lift comment engagement rate.',
        variableTested: expForm.variableTested,
        targetMetric: expForm.targetMetric,
        variantA: { label: expForm.variantALabel },
        variantB: { label: expForm.variantBLabel },
        startImmediately: expForm.startImmediately,
      });
      setExpForm({ ...expForm, title: '', hypothesis: '' });
      await loadAll();
      setFeedback('Experiment created.');
    } catch (err: any) {
      setFeedback(err.message);
    }
  };

  const handleDetectOpportunities = async () => {
    if (!pageId) return;
    setBusy(true);
    setFeedback(null);
    try {
      await api.post('/api/opportunities/detect', { pageId });
      await loadAll();
      setFeedback('Business growth opportunities refreshed from workspace signals.');
    } catch (err: any) {
      setFeedback(err.message);
    } finally {
      setBusy(false);
    }
  };

  const totalAttrLeads = campaigns.reduce((sum, c) => sum + Number(c.attributed_leads || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Growth, Campaigns &amp; Experimentation Lab</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            AI campaign planning, observable competitor gaps, controlled content experiments, and business opportunity detection.
          </p>
        </div>

        <select
          aria-label="Growth Lab Page Filter"
          value={pageId}
          onChange={(e) => setPageId(e.target.value)}
          className="app-input px-3 py-2 rounded-lg text-xs"
        >
          {pages.map((p) => (
            <option key={p.id} value={p.id}>
              {p.page_name}
            </option>
          ))}
        </select>
      </div>

      {(() => {
        const activeCampaigns = campaigns.filter((c) => c.status === 'ACTIVE').length;
        const campLeadBars: KpiSeriesPoint[] = campaigns.map((c) => ({
          label: c.name,
          value: Number(c.attributed_leads || 0),
        }));
        const avgOppScore =
          compReports.length > 0
            ? Math.round(
                compReports.reduce((sum, r) => sum + Number(r.opportunity_score || 0), 0) / compReports.length
              )
            : 0;
        const runningExps = experiments.filter((e) => e.status === 'RUNNING').length;
        const completedExps = experiments.filter((e) => e.status === 'COMPLETED').length;

        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-stretch">
            <KpiCard
              title="Active Campaigns"
              value={activeCampaigns}
              visualization={campaigns.length > 0 ? 'ring' : 'none'}
              progress={campaigns.length > 0 ? { value: activeCampaigns, max: campaigns.length } : null}
              comparisonLabel={`${campaigns.length} total planned`}
              chartColor="cyan"
            />
            <KpiCard
              title="Campaign Attributed Leads"
              value={totalAttrLeads}
              visualization={campLeadBars.some((b) => b.value > 0) ? 'bar' : 'none'}
              series={campLeadBars}
              comparisonLabel={campaigns.length > 0 ? 'Across campaigns' : 'No campaigns yet'}
              chartColor="teal"
            />
            <KpiCard
              title="Competitor Opportunity"
              value={compReports.length > 0 ? avgOppScore : 0}
              unit={compReports.length > 0 ? '/100' : undefined}
              empty={compReports.length === 0}
              emptyMessage="No gap reports yet"
              visualization={compReports.length > 0 ? 'ring' : 'none'}
              progress={compReports.length > 0 ? { value: avgOppScore, max: 100 } : null}
              comparisonLabel={`${competitors.length} competitor(s)`}
              chartColor="cyan"
            />
            <KpiCard
              title="Experiments & Opportunities"
              value={runningExps}
              unit="running"
              visualization={experiments.length > 0 ? 'progress' : 'none'}
              progress={
                experiments.length > 0
                  ? { value: completedExps, max: experiments.length, label: 'Completed' }
                  : null
              }
              comparisonLabel={`${opportunities.length} growth opp(s)`}
              chartColor="teal"
            />
          </div>
        );
      })()}

      <div className="segmented-track flex flex-wrap gap-1.5 p-1 rounded-xl w-fit">
        {[
          { id: 'campaigns', label: 'Campaigns', icon: Rocket },
          { id: 'competitors', label: 'Competitor Radar', icon: Radar },
          { id: 'experiments', label: 'A/B Experiments', icon: FlaskConical },
          { id: 'opportunities', label: 'Business Opportunities', icon: Lightbulb },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as any)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                active ? 'segmented-item-active' : 'segmented-item-idle'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {feedback && (
        <div className="px-4 py-3 rounded-xl banner-info text-xs">
          {feedback}
        </div>
      )}

      {tab === 'campaigns' && (
        <div className="space-y-6">
          <form onSubmit={handlePlanCampaign} className="surface-card rounded-2xl p-6 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-5">
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Campaign Goal</label>
              <input
                required
                value={campGoal}
                onChange={(e) => setCampGoal(e.target.value)}
                placeholder="Drive Q4 demo inquiries from engineering managers"
                className="app-input w-full px-3 py-2 rounded-lg text-sm"
              />
            </div>
            <div className="md:col-span-4">
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Product / Offer (optional)</label>
              <input
                value={campOffer}
                onChange={(e) => setCampOffer(e.target.value)}
                placeholder="Enterprise Diagnostic Audit"
                className="app-input w-full px-3 py-2 rounded-lg text-sm"
              />
            </div>
            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={busy || !pageId}
                className="btn-primary w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{busy ? 'Planning...' : 'Generate AI Campaign Plan'}</span>
              </button>
            </div>
          </form>

          {campaigns.length > 0 && totalAttrLeads > 0 && (
            <div className="surface-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--text-primary)]">Lead Attribution Share by Campaign</span>
                <span className="font-mono tabular-nums text-[var(--accent-teal-hover)]">
                  {totalAttrLeads} attributed leads
                </span>
              </div>
              <div className="space-y-2">
                {campaigns.map((c) => {
                  const leads = Number(c.attributed_leads || 0);
                  const pct = totalAttrLeads > 0 ? Math.round((leads / totalAttrLeads) * 100) : 0;
                  return (
                    <div key={c.id} className="flex items-center gap-3 text-xs">
                      <span className="text-[var(--text-secondary)] truncate w-44 shrink-0">{c.name}</span>
                      <div className="flex-1 h-2 rounded-sm bg-[var(--bg-inset)] overflow-hidden">
                        <div
                          className="h-full rounded-sm bg-[var(--accent-teal)]"
                          style={{ width: leads > 0 ? `${Math.max(4, pct)}%` : '0%' }}
                        />
                      </div>
                      <span className="font-mono tabular-nums text-[var(--text-primary)] w-16 text-right">
                        {leads} ({pct}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-4">
            {campaigns.map((c) => {
              const themes = safeJsonParse(c.key_themes_json, []) as string[];
              const recs = campRecs.filter((r) => r.campaign_id === c.id);
              const leads = Number(c.attributed_leads || 0);
              return (
                <div key={c.id} className="surface-card rounded-2xl p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="text-xs text-[var(--text-muted)]">
                        <span className="text-[var(--accent-cyan)] font-medium">{c.page_name}</span> ·{' '}
                        <span className="font-mono text-[var(--text-primary)]">{c.status}</span> ·{' '}
                        <span className="tabular-nums font-mono">{leads} attributed leads</span> · {c.start_date} to {c.end_date}
                      </div>
                      <h3 className="text-lg font-semibold text-[var(--text-primary)] mt-1">{c.name}</h3>
                      <p className="text-xs text-[var(--text-secondary)] mt-1">
                        Objective: {c.objective} · Audience: {c.target_audience}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {c.status === 'DRAFT' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.patch(`/api/campaigns/${c.id}`, { status: 'ACTIVE' });
                            await loadAll();
                          }}
                          className="btn-success inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Activate
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await api.post(`/api/campaigns/${c.id}/optimize`);
                          await loadAll();
                        }}
                        className="btn-secondary px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                      >
                        AI Optimize Ideas
                      </button>
                    </div>
                  </div>
                  {themes.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {themes.map((th, idx) => (
                        <span
                          key={idx}
                          className="surface-inset px-2.5 py-1 rounded-md text-[11px] text-[var(--text-secondary)]"
                        >
                          {th}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="text-xs text-[var(--accent-teal-hover)]">
                    Lead Strategy: {c.lead_capture_plan} · Guardrail: {c.budget_note}
                  </div>
                  {recs.length > 0 && (
                    <div className="pt-3 border-t border-[var(--border-subtle)] grid grid-cols-1 md:grid-cols-2 gap-3">
                      {recs.map((r) => (
                        <div key={r.id} className="surface-inset p-3 rounded-xl text-xs space-y-1">
                          <div className="font-mono text-[var(--accent-cyan)]">{r.recommendation_type}</div>
                          <div className="text-[var(--text-primary)]">{r.proposed_change}</div>
                          <div className="text-[var(--text-muted)]">{r.rationale}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {campaigns.length === 0 && (
              <div className="surface-card rounded-2xl p-10 text-center text-sm text-[var(--text-muted)]">
                No campaigns planned yet. Enter a campaign goal above to generate a structured multi-week plan.
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'competitors' && (
        <div className="space-y-6">
          <form onSubmit={handleAddCompetitor} className="surface-card rounded-2xl p-6 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-3">
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Competitor Page Name</label>
              <input
                required
                value={compForm.competitorName}
                onChange={(e) => setCompForm({ ...compForm, competitorName: e.target.value })}
                placeholder="Apex Automation Labs"
                className="app-input w-full px-3 py-2 rounded-lg text-xs"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Public Facebook URL (optional)</label>
              <input
                value={compForm.facebookUrl}
                onChange={(e) => setCompForm({ ...compForm, facebookUrl: e.target.value })}
                placeholder="https://facebook.com/..."
                className="app-input w-full px-3 py-2 rounded-lg text-xs"
              />
            </div>
            <div className="md:col-span-4">
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Observed Public Positioning &amp; Themes</label>
              <input
                value={compForm.publicNotes}
                onChange={(e) => setCompForm({ ...compForm, publicNotes: e.target.value })}
                placeholder="Posts short product demos 3x/week, heavy promo focus"
                className="app-input w-full px-3 py-2 rounded-lg text-xs"
              />
            </div>
            <div className="md:col-span-2 flex gap-2">
              <button type="submit" className="btn-primary flex-1 px-3 py-2 rounded-lg text-xs cursor-pointer">
                Add
              </button>
            </div>
          </form>

          <div className="flex justify-between items-center">
            <div className="text-xs text-[var(--text-muted)]">
              {competitors.length} competitor profile(s) tracked across workspace Pages
            </div>
            <button
              type="button"
              onClick={handleAnalyzeCompetitors}
              disabled={busy || !pageId}
              className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{busy ? 'Analyzing...' : 'Generate Gap Report'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="surface-card rounded-2xl p-6 space-y-3">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Tracked Competitors</h3>
              {competitors.map((c) => (
                <div key={c.id} className="surface-inset p-3.5 rounded-xl text-xs space-y-1">
                  <div className="font-medium text-[var(--text-primary)]">
                    {c.competitor_name} · <span className="text-[var(--accent-cyan)]">{c.page_name}</span>
                  </div>
                  <div className="text-[var(--text-secondary)]">{c.public_notes || 'No positioning notes added yet.'}</div>
                </div>
              ))}
              {competitors.length === 0 && (
                <p className="text-xs text-[var(--text-muted)]">No competitors added yet.</p>
              )}
            </div>

            <div className="surface-card rounded-2xl p-6 space-y-4">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Content Gaps &amp; Differentiation</h3>
              {compReports.map((r) => {
                const gaps = safeJsonParse(r.content_gaps_json, []) as Array<any>;
                const oppScore = Math.max(0, Math.min(100, Number(r.opportunity_score || 0)));
                return (
                  <div key={r.id} className="surface-inset p-4 rounded-xl text-xs space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--accent-cyan)] font-medium">{r.page_name}</span>
                      <span className="font-mono tabular-nums font-semibold text-[var(--accent-teal-hover)]">
                        Opportunity {oppScore}/100
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                      <div
                        className="h-full rounded-sm bg-[var(--accent-teal)]"
                        style={{ width: `${Math.max(5, oppScore)}%` }}
                      />
                    </div>
                    <p className="text-[var(--text-primary)]">{r.summary}</p>
                    {gaps.map((g, i) => (
                      <div key={i} className="text-[var(--text-secondary)]">
                        • <strong className="text-[var(--text-primary)]">{g.gap}:</strong> {g.whyItMatters}
                      </div>
                    ))}
                    <div className="text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)]">{r.data_caveat}</div>
                  </div>
                );
              })}
              {compReports.length === 0 && <p className="text-xs text-[var(--text-muted)]">No competitor gap reports yet.</p>}
            </div>
          </div>
        </div>
      )}

      {tab === 'experiments' && (
        <div className="space-y-6">
          <form onSubmit={handleCreateExperiment} className="surface-card rounded-2xl p-6 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-4">
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Experiment Title</label>
              <input
                required
                value={expForm.title}
                onChange={(e) => setExpForm({ ...expForm, title: e.target.value })}
                placeholder="Question Hook vs Data Lead"
                className="app-input w-full px-3 py-2 rounded-lg text-xs"
              />
            </div>
            <div className="md:col-span-4">
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Hypothesis</label>
              <input
                value={expForm.hypothesis}
                onChange={(e) => setExpForm({ ...expForm, hypothesis: e.target.value })}
                placeholder="Direct buyer questions lift comment rate by 15%"
                className="app-input w-full px-3 py-2 rounded-lg text-xs"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs text-[var(--text-secondary)] mb-1">Variable</label>
              <input
                value={expForm.variableTested}
                onChange={(e) => setExpForm({ ...expForm, variableTested: e.target.value })}
                className="app-input w-full px-3 py-2 rounded-lg text-xs"
              />
            </div>
            <div className="md:col-span-2">
              <button type="submit" className="btn-primary w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> Start Test
              </button>
            </div>
          </form>

          <div className="space-y-4">
            {experiments.map((ex) => {
              const varA = safeJsonParse(ex.variant_a_json, {});
              const varB = safeJsonParse(ex.variant_b_json, {});
              const rateA = Number(ex.metric_rate_a ?? 0);
              const rateB = Number(ex.metric_rate_b ?? 0);
              const sampA = Number(ex.sample_a ?? 0);
              const sampB = Number(ex.sample_b ?? 0);
              const hasMetrics = ex.status === 'COMPLETED' && (rateA > 0 || rateB > 0 || sampA > 0 || sampB > 0);
              const maxRate = Math.max(1, rateA, rateB);
              return (
                <div key={ex.id} className="surface-card rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1 text-xs">
                      <div className="text-[var(--text-muted)]">
                        <span className="text-[var(--accent-cyan)] font-medium">{ex.page_name}</span> · Variable: {ex.variable_tested} ·{' '}
                        <span className="font-mono text-[var(--text-primary)]">{ex.status}</span>
                      </div>
                      <div className="text-base font-semibold text-[var(--text-primary)]">{ex.title}</div>
                      <div className="text-[var(--text-secondary)]">Hypothesis: {ex.hypothesis}</div>
                      {ex.confidence_note && (
                        <div className="text-[var(--status-warning-text)]">{ex.confidence_note}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {ex.status === 'RUNNING' && (
                        evaluatingId === ex.id ? (
                          <div className="flex flex-wrap items-end gap-2">
                            <div>
                              <label className="block text-[10px] text-[var(--text-muted)] mb-0.5">Samples A</label>
                              <input
                                type="number"
                                min="0"
                                value={evalForm.sampleA}
                                onChange={(e) => setEvalForm((f) => ({ ...f, sampleA: e.target.value }))}
                                className="app-input w-20 px-2 py-1 rounded-lg text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[var(--text-muted)] mb-0.5">Samples B</label>
                              <input
                                type="number"
                                min="0"
                                value={evalForm.sampleB}
                                onChange={(e) => setEvalForm((f) => ({ ...f, sampleB: e.target.value }))}
                                className="app-input w-20 px-2 py-1 rounded-lg text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[var(--text-muted)] mb-0.5">Rate A %</label>
                              <input
                                type="number"
                                step="0.1"
                                value={evalForm.metricRateA}
                                onChange={(e) => setEvalForm((f) => ({ ...f, metricRateA: e.target.value }))}
                                className="app-input w-20 px-2 py-1 rounded-lg text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[var(--text-muted)] mb-0.5">Rate B %</label>
                              <input
                                type="number"
                                step="0.1"
                                value={evalForm.metricRateB}
                                onChange={(e) => setEvalForm((f) => ({ ...f, metricRateB: e.target.value }))}
                                className="app-input w-20 px-2 py-1 rounded-lg text-xs"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={async () => {
                                await api.patch(`/api/experiments/${ex.id}`, {
                                  nextStatus: 'COMPLETED',
                                  sampleA: Number(evalForm.sampleA) || 0,
                                  sampleB: Number(evalForm.sampleB) || 0,
                                  metricRateA: Number(evalForm.metricRateA) || 0,
                                  metricRateB: Number(evalForm.metricRateB) || 0,
                                });
                                setEvaluatingId(null);
                                setEvalForm({ sampleA: '', sampleB: '', metricRateA: '', metricRateB: '' });
                                await loadAll();
                              }}
                              className="btn-success inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5" /> Submit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEvaluatingId(null);
                                setEvalForm({ sampleA: '', sampleB: '', metricRateA: '', metricRateB: '' });
                              }}
                              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setEvaluatingId(ex.id)}
                            className="btn-success inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" /> Complete &amp; Evaluate
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  {/* Variant A vs Variant B Visual Comparison Strip */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div
                      className={`surface-inset rounded-xl p-3.5 space-y-2 border ${
                        ex.winning_variant === 'A' ? 'border-[var(--accent-teal)]' : 'border-[var(--border-subtle)]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-[var(--accent-cyan)]">
                          Variant A {ex.winning_variant === 'A' ? '· Winner' : ''}
                        </span>
                        {hasMetrics && (
                          <span className="font-mono tabular-nums text-[var(--text-primary)]">
                            {rateA.toFixed(1)}% ({sampA} samples)
                          </span>
                        )}
                      </div>
                      <div className="text-[var(--text-secondary)]">{varA.label || 'Control / Variant A'}</div>
                      {hasMetrics && (
                        <div className="h-1.5 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                          <div
                            className="h-full rounded-sm bg-[var(--accent-cyan)]"
                            style={{ width: `${Math.max(5, Math.round((rateA / maxRate) * 100))}%` }}
                          />
                        </div>
                      )}
                    </div>

                    <div
                      className={`surface-inset rounded-xl p-3.5 space-y-2 border ${
                        ex.winning_variant === 'B' ? 'border-[var(--accent-teal)]' : 'border-[var(--border-subtle)]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-[var(--accent-teal-hover)]">
                          Variant B {ex.winning_variant === 'B' ? '· Winner' : ''}
                        </span>
                        {hasMetrics && (
                          <span className="font-mono tabular-nums text-[var(--text-primary)]">
                            {rateB.toFixed(1)}% ({sampB} samples)
                          </span>
                        )}
                      </div>
                      <div className="text-[var(--text-secondary)]">{varB.label || 'Challenger / Variant B'}</div>
                      {hasMetrics && (
                        <div className="h-1.5 w-full rounded-sm bg-[var(--bg-card)] overflow-hidden">
                          <div
                            className="h-full rounded-sm bg-[var(--accent-teal)]"
                            style={{ width: `${Math.max(5, Math.round((rateB / maxRate) * 100))}%` }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {experiments.length === 0 && (
              <div className="surface-card rounded-2xl p-10 text-center text-sm text-[var(--text-muted)]">
                No controlled experiments created yet. Overlap protection blocks two running tests on the same Page.
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'opportunities' && (
        <div className="space-y-6">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleDetectOpportunities}
              disabled={busy || !pageId}
              className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{busy ? 'Scanning Signals...' : 'Detect Business Opportunities'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {opportunities.map((opp) => {
              const conf = Math.max(0, Math.min(100, Number(opp.confidence_score || 0)));
              return (
                <div key={opp.id} className="surface-card rounded-2xl p-5 space-y-3 text-xs">
                  <div className="flex justify-between text-[var(--text-muted)]">
                    <span className="text-[var(--accent-cyan)] font-medium">
                      {opp.page_name} · {opp.opportunity_type}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-[var(--accent-teal-hover)]">
                      Confidence {conf}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-sm bg-[var(--bg-inset)] overflow-hidden">
                    <div
                      className="h-full rounded-sm bg-[var(--accent-teal)]"
                      style={{ width: `${Math.max(5, conf)}%` }}
                    />
                  </div>
                  <div className="text-base font-semibold text-[var(--text-primary)]">{opp.title}</div>
                  <p className="text-[var(--text-secondary)]">{opp.evidence_summary}</p>
                  <div className="pt-2 border-t border-[var(--border-subtle)] text-[var(--status-info-text)]">
                    Suggested Offer / Post: {opp.suggested_offer_or_post}
                  </div>
                </div>
              );
            })}
            {opportunities.length === 0 && (
              <div className="md:col-span-2 surface-card rounded-2xl p-10 text-center text-sm text-[var(--text-muted)]">
                Click "Detect Business Opportunities" to synthesize buying signals, recurring questions, and momentum trends.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
