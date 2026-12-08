# Contributing

Thank you for your interest in contributing to `@adamblansett/drift-sync-conflict-bench`!

## Development Setup

Requirements:
- Node.js `>=20.0.0`
- npm

Clone the repository and install dependencies:

```bash
git clone https://github.com/adamblansett/drift-sync-conflict-bench.git
cd drift-sync-conflict-bench
npm install
```

## Verification Checks

Before opening a pull request, ensure all checks pass cleanly:

```bash
npm run lint
npm run typecheck
npm run build
npm test
```

## Guidelines

- **Zero runtime dependencies**: Keep `dependencies: {}` in `package.json`.
- **Strict determinism**: All simulation behavior must remain 100% deterministic for a given seed and configuration via `createPrng` — never use `Math.random()` or wall-clock `Date.now()` inside simulation paths.
- **TypeScript strictness**: Code must pass `tsc --noEmit` (`strict: true`, `noUncheckedIndexedAccess: true`) and ESLint (`no-explicit-any`, `consistent-type-imports`).
- **Tests**: Add or update Vitest tests under `tests/` for any new strategies, presets, fault models, or CLI flags.
- **Documentation**: Update `README.md` and `CHANGELOG.md` when adding public APIs or CLI options.
