import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRatioPct, computeSeriesChangePct, formatCompactNumber } from '../src/client/utils/kpiMetrics.ts';
import { resolveCardIcon } from '../src/client/components/KpiCard.tsx';

test('kpiMetrics: computeSeriesChangePct avoids fake deltas on empty or single-point series', () => {
  assert.equal(computeSeriesChangePct([]), null);
  assert.equal(computeSeriesChangePct(null), null);
  assert.equal(computeSeriesChangePct([{ label: '2026-12-06', value: 100 }]), null);
  assert.equal(
    computeSeriesChangePct([
      { label: '2026-12-05', value: 0 },
      { label: '2026-12-06', value: 50 },
    ]),
    null
  );
});

test('kpiMetrics: computeSeriesChangePct computes accurate half-over-half and step percentages', () => {
  assert.equal(
    computeSeriesChangePct([
      { label: 'd1', value: 100 },
      { label: 'd2', value: 125 },
    ]),
    25
  );
  assert.equal(
    computeSeriesChangePct([
      { label: 'd1', value: 100 },
      { label: 'd2', value: 100 },
      { label: 'd3', value: 80 },
      { label: 'd4', value: 80 },
    ]),
    -20
  );
});

test('kpiMetrics: computeRatioPct and formatCompactNumber clamp and format deterministically', () => {
  assert.equal(computeRatioPct(5, 0), null);
  assert.equal(computeRatioPct(3, 4), 75);
  assert.equal(computeRatioPct(15, 10), 100);
  assert.equal(formatCompactNumber(1_500_000), '1.5M');
});

test('KpiCard: resolveCardIcon accurately resolves contextual icon based on metric title', () => {
  const DummyCustomIcon = () => null;
  assert.equal(resolveCardIcon('Custom Title', DummyCustomIcon), DummyCustomIcon);
  assert.notEqual(resolveCardIcon('Total Page Reach'), null);
  assert.notEqual(resolveCardIcon('Active Facebook Pages'), null);
  assert.notEqual(resolveCardIcon('New Inbound Leads'), null);
  assert.notEqual(resolveCardIcon('Incoming Comments'), null);
  assert.notEqual(resolveCardIcon('Publishing Failures'), null);
  assert.notEqual(resolveCardIcon('AI Token Usage'), null);
});

