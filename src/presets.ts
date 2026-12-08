import type { ConflictStrategy, SimulationConfig } from './simulator.js';

/**
 * Supported realistic offline-first workload preset identifiers.
 */
export type WorkloadPresetName =
  | 'collaborative-editor'
  | 'mobile-field-inspector'
  | 'inventory-pos';

/**
 * Canonical ordered list of supported workload preset names.
 */
export const ALL_WORKLOAD_PRESETS: readonly WorkloadPresetName[] = [
  'collaborative-editor',
  'mobile-field-inspector',
  'inventory-pos',
] as const;

/**
 * Preconfigured workload and fault-injection profile for `runConflictBenchmark` and `runSeedSweep`.
 */
export interface WorkloadPreset {
  readonly name: WorkloadPresetName;
  readonly description: string;
  readonly recommendedStrategy: ConflictStrategy;
  readonly config: Omit<SimulationConfig, 'seed' | 'strategy'>;
}

/**
 * Built-in realistic workload presets modeling common offline-first sync topologies.
 */
export const WORKLOAD_PRESETS: Readonly<Record<WorkloadPresetName, WorkloadPreset>> = {
  'collaborative-editor': {
    name: 'collaborative-editor',
    description:
      'Many small rapid edits across overlapping document fields with moderate physical clock skew.',
    recommendedStrategy: 'field-level-merge',
    config: {
      clientCount: 6,
      opCount: 160,
      recordCount: 3,
      maxClockSkewMs: 2500,
      dropRate: 0.08,
      partitionRate: 0.25,
      duplicateRate: 0.1,
      maxRetries: 5,
      coalesce: false,
    },
  },
  'mobile-field-inspector': {
    name: 'mobile-field-inspector',
    description:
      'High packet drop rate, frequent offline partitions, and large clock skew; outbox coalescing recommended.',
    recommendedStrategy: 'field-level-merge',
    config: {
      clientCount: 4,
      opCount: 100,
      recordCount: 4,
      maxClockSkewMs: 15000,
      dropRate: 0.35,
      partitionRate: 0.65,
      duplicateRate: 0.2,
      maxRetries: 8,
      coalesce: true,
    },
  },
  'inventory-pos': {
    name: 'inventory-pos',
    description:
      'Tight concurrency across shared SKU records with low clock skew and high duplicate retry risk.',
    recommendedStrategy: 'vector-clock-detect',
    config: {
      clientCount: 5,
      opCount: 120,
      recordCount: 2,
      maxClockSkewMs: 500,
      dropRate: 0.15,
      partitionRate: 0.3,
      duplicateRate: 0.55,
      maxRetries: 6,
      coalesce: false,
    },
  },
};

/**
 * Type guard verifying whether a string matches a built-in workload preset name.
 */
export function isWorkloadPresetName(value: string): value is WorkloadPresetName {
  return Object.prototype.hasOwnProperty.call(WORKLOAD_PRESETS, value);
}

/**
 * Retrieves a defensive copy of a built-in workload preset by name.
 * Throws a `RangeError` if the preset name is unknown.
 */
export function getWorkloadPreset(name: string): WorkloadPreset {
  if (!isWorkloadPresetName(name)) {
    throw new RangeError(
      `Unknown workload preset: "${name}" (expected one of: ${ALL_WORKLOAD_PRESETS.join(', ')}).`,
    );
  }
  const preset = WORKLOAD_PRESETS[name];
  return {
    ...preset,
    config: { ...preset.config },
  };
}
