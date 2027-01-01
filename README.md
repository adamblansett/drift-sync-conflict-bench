# @adamblansett/drift-sync-conflict-bench

Zero-dependency deterministic offline-first sync fault injector and conflict-resolution benchmark (`last-write-wins`, `hybrid-logical-clock`, `field-level-merge`, `vector-clock-detect`) with a built-in CLI (`drift-conflict-bench`).

> **Important Benchmark Disclaimer (Test Persistence & Conflicts Thoroughly):**
> `drift-sync-conflict-bench` is a deterministic offline-first sync benchmark and fault injector provided **"as is"**, without warranty of any kind, under the MIT License. Benchmark results do not guarantee data consistency or production suitability; test conflict resolution and data persistence thoroughly in staging before production use.
> **AI & Automated Output Notice:** AI models and automated tools can make mistakes—outputs may be inaccurate, incomplete, outdated, or hallucinated and do not constitute financial, investment, accounting, tax, legal, or other professional advice. Always verify results independently with a qualified professional before acting or relying on them.
> **No Liability (Use at Your Own Risk):** Neither the author nor any contributors shall be held liable for any direct, indirect, incidental, consequential, financial, or other damages, losses, penalties, or decisions arising from the use of or reliance on this software or its outputs.

## Features

- **Zero runtime dependencies** (`dependencies: {}`, ESM + full `.d.ts` declarations, Node >= 20)
- **Deterministic Seeded Fault Injection**: Mulberry32 PRNG (`createPrng`) driving out-of-order delivery, packet drops (`dropRate`), network partitions, physical client clock skew (`maxClockSkewMs`), and duplicate ACK-loss retries
- **4 Conflict Resolution Strategies**: `last-write-wins`, `hybrid-logical-clock`, `field-level-merge`, and `vector-clock-detect`
- **3 Realistic Workload Presets**: `collaborative-editor`, `mobile-field-inspector`, and `inventory-pos` (`WORKLOAD_PRESETS`, `getWorkloadPreset`)
- **Multi-Seed Monte Carlo Sweeps**: `runSeedSweep(baseConfig, runs)` aggregates `meanLostUpdates`, `maxLostUpdates`, `meanConflicts`, `convergenceRate`, and per-run summaries across `seed..seed+runs-1`
- **Outbox Mutation Coalescing**: Optional `coalesce` mode collapses consecutive pending edits per `(client, record)` before network dispatch
- **Side-by-Side Strategy Comparison**: `compareStrategies(baseConfig)` runs all 4 strategies over the exact same seeded fault trace

## Installation

```bash
npm install @adamblansett/drift-sync-conflict-bench
```

Or run the CLI directly:

```bash
npx @adamblansett/drift-sync-conflict-bench simulate --seed 42 --clients 4 --ops 80 --strategy all
```

## 60-Second Quickstart

### CLI

```bash
# Compare all 4 strategies on the exact same seeded fault trace
drift-conflict-bench simulate --seed 42 --clients 4 --ops 80 --strategy all --skew-ms 5000 --drop-rate 0.15

# Run a built-in workload preset across a 20-seed Monte Carlo sweep
drift-conflict-bench simulate --preset mobile-field-inspector --runs 20 --strategy field-level-merge

# Compare all 4 strategies across a 10-seed sweep on the collaborative-editor preset
drift-conflict-bench simulate --preset collaborative-editor --runs 10 --strategy all

# Run a single strategy with outbox coalescing and JSON output
drift-conflict-bench simulate --preset mobile-field-inspector --runs 5 --strategy field-level-merge --format json
```

### Programmatic API

```ts
import {
  compareStrategies,
  formatSimulationMarkdown,
  formatSweepMarkdown,
  getWorkloadPreset,
  runConflictBenchmark,
  runSeedSweep,
} from '@adamblansett/drift-sync-conflict-bench';

// 1. Single seeded benchmark
const report = runConflictBenchmark({
  seed: 42,
  clientCount: 4,
  opCount: 80,
  strategy: 'field-level-merge',
  maxClockSkewMs: 5000,
  dropRate: 0.15,
  coalesce: true,
});

console.log(report.lostUpdates, report.replicasConverged);

// 2. Compare all 4 strategies on the same fault trace
const comparison = compareStrategies({
  seed: 42,
  clientCount: 4,
  opCount: 80,
  maxClockSkewMs: 5000,
  dropRate: 0.15,
});

console.log(formatSimulationMarkdown(comparison));

// 3. Multi-seed Monte Carlo sweep using a built-in workload preset
const preset = getWorkloadPreset('mobile-field-inspector');
const sweep = runSeedSweep(
  {
    ...preset.config,
    seed: 100,
    strategy: 'field-level-merge',
  },
  25,
);

console.log(
  sweep.meanLostUpdates,
  sweep.maxLostUpdates,
  sweep.meanConflicts,
  sweep.convergenceRate,
);
console.log(formatSweepMarkdown(sweep));
```

## Workload Presets

| Preset (`--preset`) | Profile | Clients | Ops | Records | Skew (`ms`) | Drop Rate | Partition Rate | Duplicate Rate | Coalesce |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| `collaborative-editor` | Many rapid overlapping edits, moderate clock skew | 6 | 160 | 3 | 2500 | 0.08 | 0.25 | 0.10 | No |
| `mobile-field-inspector` | High drop rate, frequent partitions, large skew | 4 | 100 | 4 | 15000 | 0.35 | 0.65 | 0.20 | Yes |
| `inventory-pos` | Tight concurrency on shared SKUs, low skew, high duplicates | 5 | 120 | 2 | 500 | 0.15 | 0.30 | 0.55 | No |

Any CLI flag (such as `--ops`, `--clients`, `--skew-ms`, `--drop-rate`, or `--coalesce`) overrides the selected preset's default for that parameter.

## Conflict Strategy Comparison

| Strategy | Clock-Skew Safe | Disjoint-Field Merge | Auto-Converges | Trade-off |
| --- | :---: | :---: | :---: | --- |
| `last-write-wins` | No | No | Yes | Skewed wall clocks & whole-record overwrites cause silent lost updates |
| `hybrid-logical-clock` | Yes | No | Yes | Immune to clock skew on causal chains, but whole-record overwrites still drop concurrent disjoint fields |
| `field-level-merge` | Yes | Yes | Yes | Merges disjoint fields per-field using HLC; only concurrent same-field writes overwrite |
| `vector-clock-detect` | Yes | N/A (flags siblings) | No (until resolved) | Zero silent lost updates; detects true causal concurrency and preserves siblings for app/manual merge |

## Documentation & Policies

- [Changelog](./CHANGELOG.md)
- [Contributing Guide](./CONTRIBUTING.md)
- [Security Policy](./SECURITY.md)

## Related Projects

- [`@adamblansett/offline-sync-web`](https://github.com/adamblansett/offline-sync-web) — Zero-dependency offline-first mutation outbox, coalescing, backoff, and deterministic conflict resolution for web apps
- [`flutter-offline-first-starter`](https://github.com/adamblansett/flutter-offline-first-starter) — Offline-first Flutter architecture starter with local persistence and sync queue patterns

## License

MIT © 2026 Adam Blansett
