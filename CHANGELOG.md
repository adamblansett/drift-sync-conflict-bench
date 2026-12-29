# Changelog

All notable changes to `@adamblansett/drift-sync-conflict-bench` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-29

### Added

- Added `.github/workflows/publish-npm.yml` for Node 24 npm release publishing with OIDC Trusted Publishing (`id-token: write`, `npm >= 11.5.1` check), SLSA `--provenance` attestations, idempotent version checks, and optional `NPM_TOKEN` fallback.

### Changed

- Bumped package version to `0.2.0`.
- Updated CLI/SARIF reported version metadata to `0.2.0`.

## [0.1.0] - 2026-04-12

### Added
- **Deterministic Offline-First Sync Simulator (`runConflictBenchmark`, `compareStrategies`)**: Mulberry32 PRNG (`createPrng`) driving repeatable network partitions, packet drops (`dropRate`), out-of-order jitter, physical clock skew (`maxClockSkewMs`), duplicate ACK-loss retries (`duplicateRate`), and optional client outbox coalescing (`coalesce`).
- **Four Conflict Resolution Strategies**: `last-write-wins`, `hybrid-logical-clock`, `field-level-merge`, and `vector-clock-detect`.
- **Realistic Workload Presets (`WORKLOAD_PRESETS`, `getWorkloadPreset`)**: Built-in profiles for `'collaborative-editor'`, `'mobile-field-inspector'`, and `'inventory-pos'`.
- **Multi-Seed Monte Carlo Sweep (`runSeedSweep`)**: Executes `seed..seed+runs-1` deterministically and aggregates `meanLostUpdates`, `maxLostUpdates`, `meanConflicts`, `convergenceRate`, and per-run summaries, with `formatSweepMarkdown` and `formatSweepJson`.
- **CLI (`drift-conflict-bench`)**: `simulate` command supporting `--preset`, `--runs`, `--seed`, `--clients`, `--ops`, `--strategy`, `--skew-ms`, `--drop-rate`, `--coalesce`, and `--format markdown|json`.
- **Zero Runtime Dependencies**: Pure TypeScript ESM package targeting Node `>=20.0.0` with full `.d.ts` declarations.
