import { describe, expect, it } from 'vitest';
import {
  ALL_WORKLOAD_PRESETS,
  getWorkloadPreset,
  isWorkloadPresetName,
  runConflictBenchmark,
  WORKLOAD_PRESETS,
} from '../src/index.js';

describe('workload presets', () => {
  it('exposes all 3 expected presets via WORKLOAD_PRESETS and ALL_WORKLOAD_PRESETS', () => {
    expect(ALL_WORKLOAD_PRESETS).toEqual([
      'collaborative-editor',
      'mobile-field-inspector',
      'inventory-pos',
    ]);
    expect(Object.keys(WORKLOAD_PRESETS)).toEqual([...ALL_WORKLOAD_PRESETS]);
    expect(isWorkloadPresetName('collaborative-editor')).toBe(true);
    expect(isWorkloadPresetName('unknown-preset')).toBe(false);
  });

  it('returns defensive copies from getWorkloadPreset', () => {
    const copy = getWorkloadPreset('collaborative-editor');
    const originalOps = WORKLOAD_PRESETS['collaborative-editor'].config.opCount;
    copy.config.opCount = 9999;

    expect(WORKLOAD_PRESETS['collaborative-editor'].config.opCount).toBe(originalOps);
    expect(getWorkloadPreset('collaborative-editor').config.opCount).toBe(originalOps);
  });

  it('throws RangeError for unknown preset names', () => {
    expect(() => getWorkloadPreset('nonexistent')).toThrow(RangeError);
  });

  it('runs collaborative-editor preset with rapid overlapping edits and moderate skew', () => {
    const preset = getWorkloadPreset('collaborative-editor');
    const report = runConflictBenchmark({ ...preset.config, seed: 42, strategy: 'field-level-merge' });

    expect(preset.config.opCount).toBeGreaterThanOrEqual(120);
    expect(preset.config.maxClockSkewMs).toBeGreaterThan(0);
    expect(preset.config.maxClockSkewMs).toBeLessThan(10000);
    expect(report.totalOps).toBe(preset.config.opCount);
    expect(report.conflictsDetected).toBeGreaterThan(0);
    expect(report.replicasConverged).toBe(true);
  });

  it('runs mobile-field-inspector preset with high drop rate, large skew, and coalescing enabled', () => {
    const preset = getWorkloadPreset('mobile-field-inspector');
    const report = runConflictBenchmark({ ...preset.config, seed: 42, strategy: 'field-level-merge' });

    expect(preset.config.coalesce).toBe(true);
    expect(preset.config.dropRate).toBeGreaterThanOrEqual(0.3);
    expect(preset.config.partitionRate).toBeGreaterThanOrEqual(0.5);
    expect(preset.config.maxClockSkewMs).toBeGreaterThanOrEqual(10000);
    expect(report.coalescedOps).toBeGreaterThan(0);
    expect(report.droppedOps).toBeGreaterThan(0);
    expect(report.replicasConverged).toBe(true);
  });

  it('runs inventory-pos preset with tight SKU concurrency, low skew, and high duplicate risk', () => {
    const preset = getWorkloadPreset('inventory-pos');
    const report = runConflictBenchmark({ ...preset.config, seed: 42, strategy: 'field-level-merge' });

    expect(preset.config.recordCount).toBeLessThanOrEqual(2);
    expect(preset.config.maxClockSkewMs).toBeLessThanOrEqual(1000);
    expect(preset.config.duplicateRate).toBeGreaterThanOrEqual(0.4);
    expect(report.duplicateDeliveries).toBeGreaterThan(0);
    expect(report.conflictsDetected).toBeGreaterThan(0);
    expect(report.replicasConverged).toBe(true);
  });
});
