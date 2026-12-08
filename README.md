# @adamblansett/drift-sync-conflict-bench

Zero-dependency deterministic offline-first sync fault injector and conflict-resolution benchmark (`last-write-wins`, `hybrid-logical-clock`, `field-level-merge`, `vector-clock-detect`) with a built-in CLI (`drift-conflict-bench`).

## Features

- **Zero runtime dependencies** (`dependencies: {}`, ESM + full `.d.ts` declarations, Node >= 20)
- **Deterministic Seeded Fault Injection**: Mulberry32 PRNG (`createPrng`) driving out-of-order delivery, packet drops (`dropRate`), network partitions, physical client clock skew (`maxClockSkewMs`), and duplicate ACK-loss retries
- **4 Conflict Resolution Strategies**: `last-write-wins`, `hybrid-logical-clock`, `field-level-merge`, and `vector-clock-detect`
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

# Run a single strategy with outbox coalescing and JSON output
drift-conflict-bench simulate --seed 42 --strategy field-level-merge --coalesce --format json
```

### Programmatic API

```ts
import {
  compareStrategies,
  formatSimulationMarkdown,
  runConflictBenchmark,
} from '@adamblansett/drift-sync-conflict-bench';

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

const comparison = compareStrategies({
  seed: 42,
  clientCount: 4,
  opCount: 80,
  maxClockSkewMs: 5000,
  dropRate: 0.15,
});

console.log(formatSimulationMarkdown(comparison));
```

## Conflict Strategy Comparison

| Strategy | Clock-Skew Safe | Disjoint-Field Merge | Auto-Converges | Trade-off |
| --- | :---: | :---: | :---: | --- |
| `last-write-wins` | No | No | Yes | Skewed wall clocks & whole-record overwrites cause silent lost updates |
| `hybrid-logical-clock` | Yes | No | Yes | Immune to clock skew on causal chains, but whole-record overwrites still drop concurrent disjoint fields |
| `field-level-merge` | Yes | Yes | Yes | Merges disjoint fields per-field using HLC; only concurrent same-field writes overwrite |
| `vector-clock-detect` | Yes | N/A (flags siblings) | No (until resolved) | Zero silent lost updates; detects true causal concurrency and preserves siblings for app/manual merge |

## Related Projects

- [`@adamblansett/offline-sync-web`](https://github.com/adamblansett/offline-sync-web) — Zero-dependency offline-first mutation outbox, coalescing, backoff, and deterministic conflict resolution for web apps
- [`flutter-offline-first-starter`](https://github.com/adamblansett/flutter-offline-first-starter) — Offline-first Flutter architecture starter with local persistence and sync queue patterns

## License

MIT © 2026 Adam Blansett
