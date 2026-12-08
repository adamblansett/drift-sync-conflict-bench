import { describe, expect, it } from 'vitest';
import {
  ALL_STRATEGIES,
  compareStrategies,
  formatSimulationJson,
  formatSimulationMarkdown,
  runConflictBenchmark,
} from '../src/index.js';

describe('runConflictBenchmark', () => {
  it('is strictly deterministic for identical seeds and config', () => {
    const first = runConflictBenchmark({
      seed: 42,
      clientCount: 4,
      opCount: 80,
      strategy: 'field-level-merge',
      maxClockSkewMs: 5000,
      dropRate: 0.15,
    });
    const second = runConflictBenchmark({
      seed: 42,
      clientCount: 4,
      opCount: 80,
      strategy: 'field-level-merge',
      maxClockSkewMs: 5000,
      dropRate: 0.15,
    });

    expect(first).toEqual(second);
  });

  it('produces different fault traces for different seeds', () => {
    const a = runConflictBenchmark({ seed: 101, opCount: 60 });
    const b = runConflictBenchmark({ seed: 202, opCount: 60 });

    expect(a.finalReplicaStates).not.toEqual(b.finalReplicaStates);
  });

  it('loses causally newer updates under skewed wall-clock LWW while HLC preserves them', () => {
    const base = {
      seed: 42,
      clientCount: 2,
      opCount: 60,
      recordCount: 2,
      maxClockSkewMs: 8000,
      dropRate: 0,
      partitionRate: 0,
      duplicateRate: 0,
    };

    const lww = runConflictBenchmark({ ...base, strategy: 'last-write-wins' });
    const hlc = runConflictBenchmark({ ...base, strategy: 'hybrid-logical-clock' });

    expect(lww.lostUpdates).toBeGreaterThan(0);
    expect(hlc.lostUpdates).toBeLessThan(lww.lostUpdates);
    expect(lww.replicasConverged).toBe(true);
    expect(hlc.replicasConverged).toBe(true);
  });

  it('preserves concurrent disjoint-field updates with field-level-merge better than record-level LWW and HLC', () => {
    const [lww, hlc, fieldMerge] = compareStrategies({
      seed: 42,
      clientCount: 4,
      opCount: 80,
      maxClockSkewMs: 5000,
      dropRate: 0.15,
      partitionRate: 0.45,
    });

    expect(lww).toBeDefined();
    expect(hlc).toBeDefined();
    expect(fieldMerge).toBeDefined();

    expect(fieldMerge!.lostUpdates).toBeLessThan(lww!.lostUpdates);
    expect(fieldMerge!.lostUpdates).toBeLessThanOrEqual(hlc!.lostUpdates);
    expect(fieldMerge!.replicasConverged).toBe(true);
  });

  it('handles packet drops and duplicate retry deliveries idempotently while converging', () => {
    const report = runConflictBenchmark({
      seed: 77,
      clientCount: 4,
      opCount: 70,
      strategy: 'field-level-merge',
      dropRate: 0.25,
      duplicateRate: 0.3,
      maxRetries: 6,
      coalesce: false,
    });

    expect(report.droppedOps).toBeGreaterThan(0);
    expect(report.duplicateDeliveries).toBeGreaterThan(0);
    expect(report.deliveredOps).toBe(report.totalOps);
    expect(report.replicasConverged).toBe(true);
  });

  it('leaves ops undelivered when dropRate is 1 and retries are exhausted', () => {
    const report = runConflictBenchmark({
      seed: 42,
      clientCount: 3,
      opCount: 20,
      strategy: 'field-level-merge',
      dropRate: 1,
      maxRetries: 0,
    });

    expect(report.deliveredOps).toBe(0);
    expect(report.droppedOps).toBe(report.totalOps);
  });

  it('reduces transmitted ops via client outbox coalescing when enabled', () => {
    const uncoalesced = runConflictBenchmark({
      seed: 42,
      clientCount: 4,
      opCount: 80,
      strategy: 'field-level-merge',
      dropRate: 0,
      coalesce: false,
    });
    const coalesced = runConflictBenchmark({
      seed: 42,
      clientCount: 4,
      opCount: 80,
      strategy: 'field-level-merge',
      dropRate: 0,
      coalesce: true,
    });

    expect(uncoalesced.coalescedOps).toBe(0);
    expect(coalesced.coalescedOps).toBeGreaterThan(0);
    expect(coalesced.deliveredOps).toBe(coalesced.totalOps - coalesced.coalescedOps);
    expect(coalesced.deliveredOps).toBeLessThan(uncoalesced.deliveredOps);
    expect(coalesced.replicasConverged).toBe(true);
  });

  it('flags concurrent conflicts without silent data loss under vector-clock-detect', () => {
    const report = runConflictBenchmark({
      seed: 42,
      clientCount: 4,
      opCount: 80,
      strategy: 'vector-clock-detect',
      partitionRate: 0.5,
      dropRate: 0.1,
    });

    expect(report.conflictsDetected).toBeGreaterThan(0);
    expect(report.lostUpdates).toBe(0);
    expect(report.replicasConverged).toBe(false);
  });

  it('converges with zero conflicts and zero lost updates for a single client', () => {
    const report = runConflictBenchmark({
      seed: 12,
      clientCount: 1,
      opCount: 30,
      strategy: 'vector-clock-detect',
      dropRate: 0.1,
    });

    expect(report.conflictsDetected).toBe(0);
    expect(report.lostUpdates).toBe(0);
    expect(report.replicasConverged).toBe(true);
  });

  it('handles zero operations cleanly across all replicas', () => {
    const report = runConflictBenchmark({
      seed: 42,
      clientCount: 3,
      opCount: 0,
    });

    expect(report.totalOps).toBe(0);
    expect(report.deliveredOps).toBe(0);
    expect(report.conflictsDetected).toBe(0);
    expect(report.lostUpdates).toBe(0);
    expect(report.replicasConverged).toBe(true);
    expect(Object.keys(report.finalReplicaStates)).toHaveLength(3);
  });

  it('validates invalid simulation configuration parameters', () => {
    expect(() => runConflictBenchmark({ clientCount: 0 })).toThrow(RangeError);
    expect(() => runConflictBenchmark({ dropRate: 1.5 })).toThrow(RangeError);
    expect(() => runConflictBenchmark({ maxClockSkewMs: -10 })).toThrow(RangeError);
  });
});

describe('compareStrategies & formatters', () => {
  it('runs all 4 strategies against the exact same seeded fault trace', () => {
    const reports = compareStrategies({
      seed: 42,
      clientCount: 4,
      opCount: 60,
      maxClockSkewMs: 5000,
      dropRate: 0.15,
      coalesce: true,
    });

    expect(reports).toHaveLength(4);
    expect(reports.map((r) => r.strategy)).toEqual([...ALL_STRATEGIES]);

    const first = reports[0]!;
    for (const report of reports) {
      expect(report.seed).toBe(first.seed);
      expect(report.totalOps).toBe(first.totalOps);
      expect(report.coalescedOps).toBe(first.coalescedOps);
      expect(report.deliveredOps).toBe(first.deliveredOps);
      expect(report.droppedOps).toBe(first.droppedOps);
      expect(report.duplicateDeliveries).toBe(first.duplicateDeliveries);
    }
  });

  it('formats single and comparison reports as Markdown and JSON', () => {
    const single = runConflictBenchmark({ seed: 42, opCount: 30 });
    const comparison = compareStrategies({ seed: 42, opCount: 30 });

    const singleMd = formatSimulationMarkdown(single);
    expect(singleMd).toContain('# Drift Sync Conflict Benchmark');
    expect(singleMd).toContain('`field-level-merge`');

    const compMd = formatSimulationMarkdown(comparison);
    expect(compMd).toContain('Strategy Comparison');
    expect(compMd).toContain('`last-write-wins`');
    expect(compMd).toContain('`vector-clock-detect`');

    expect(JSON.parse(formatSimulationJson(single))).toEqual(single);
    expect(JSON.parse(formatSimulationJson(comparison))).toEqual(comparison);
  });
});
