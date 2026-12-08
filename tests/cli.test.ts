import { describe, expect, it } from 'vitest';
import { runCli, type CliIo } from '../src/cli.js';
import type { SeedSweepReport, SimulationReport } from '../src/index.js';

function createBufferIo(): { io: CliIo; stdout: () => string; stderr: () => string } {
  let out = '';
  let err = '';
  return {
    io: {
      stdout: (text: string) => {
        out += text;
      },
      stderr: (text: string) => {
        err += text;
      },
    },
    stdout: () => out,
    stderr: () => err,
  };
}

describe('runCli', () => {
  it('prints usage for --help and version for --version', async () => {
    const helpBuf = createBufferIo();
    expect(await runCli(['--help'], helpBuf.io)).toBe(0);
    expect(helpBuf.stdout()).toContain('drift-conflict-bench simulate');

    const verBuf = createBufferIo();
    expect(await runCli(['--version'], verBuf.io)).toBe(0);
    expect(verBuf.stdout().trim()).toBe('0.1.0');
  });

  it('runs simulate --strategy all --format json and outputs 4 deterministic reports', async () => {
    const buf = createBufferIo();
    const code = await runCli(
      ['simulate', '--seed', '42', '--clients', '4', '--ops', '60', '--strategy', 'all', '--format', 'json'],
      buf.io,
    );

    expect(code).toBe(0);
    expect(buf.stderr()).toBe('');

    const parsed = JSON.parse(buf.stdout()) as SimulationReport[];
    expect(parsed).toHaveLength(4);
    expect(parsed.map((r) => r.strategy)).toEqual([
      'last-write-wins',
      'hybrid-logical-clock',
      'field-level-merge',
      'vector-clock-detect',
    ]);
    expect(parsed[0]?.totalOps).toBe(60);
  });

  it('runs simulate with --coalesce and markdown format', async () => {
    const buf = createBufferIo();
    const code = await runCli(
      [
        'simulate',
        '--seed',
        '42',
        '--ops',
        '50',
        '--strategy',
        'field-level-merge',
        '--skew-ms',
        '3000',
        '--drop-rate',
        '0.1',
        '--coalesce',
        '--format',
        'markdown',
      ],
      buf.io,
    );

    expect(code).toBe(0);
    expect(buf.stdout()).toContain('# Drift Sync Conflict Benchmark');
    expect(buf.stdout()).toContain('Coalesced Ops:');
  });

  it('returns exit code 2 for unknown commands or invalid flag values', async () => {
    const unknownCmd = createBufferIo();
    expect(await runCli(['unknown'], unknownCmd.io)).toBe(2);
    expect(unknownCmd.stderr()).toContain('Unknown command');

    const badDrop = createBufferIo();
    expect(await runCli(['simulate', '--drop-rate', '2.5'], badDrop.io)).toBe(2);
    expect(badDrop.stderr()).toContain('--drop-rate');
  });

  it('supports --preset with --runs and JSON sweep output', async () => {
    const buf = createBufferIo();
    const code = await runCli(
      [
        'simulate',
        '--preset',
        'mobile-field-inspector',
        '--runs',
        '5',
        '--strategy',
        'field-level-merge',
        '--format',
        'json',
      ],
      buf.io,
    );

    expect(code).toBe(0);
    expect(buf.stderr()).toBe('');

    const parsed = JSON.parse(buf.stdout()) as SeedSweepReport;
    expect(parsed.startSeed).toBe(42);
    expect(parsed.endSeed).toBe(46);
    expect(parsed.runs).toBe(5);
    expect(parsed.strategy).toBe('field-level-merge');
    expect(parsed.runSummaries).toHaveLength(5);
    expect(parsed.runSummaries[0]?.totalOps).toBe(100);
    expect(parsed.runSummaries[0]?.coalescedOps).toBeGreaterThan(0);
    expect(parsed.convergenceRate).toBeGreaterThanOrEqual(0);
    expect(parsed.convergenceRate).toBeLessThanOrEqual(1);
  });

  it('supports --preset with --strategy all and --runs in markdown output', async () => {
    const buf = createBufferIo();
    const code = await runCli(
      [
        'simulate',
        '--preset',
        'collaborative-editor',
        '--strategy',
        'all',
        '--runs',
        '3',
        '--format',
        'markdown',
      ],
      buf.io,
    );

    expect(code).toBe(0);
    expect(buf.stdout()).toContain('Monte Carlo Sweep Comparison');
    expect(buf.stdout()).toContain('`last-write-wins`');
    expect(buf.stdout()).toContain('`field-level-merge`');
    expect(buf.stdout()).toContain('`42..44`');
  });

  it('allows explicit CLI flags to override preset defaults', async () => {
    const buf = createBufferIo();
    const code = await runCli(
      [
        'simulate',
        '--preset',
        'inventory-pos',
        '--seed',
        '101',
        '--ops',
        '30',
        '--strategy',
        'field-level-merge',
        '--format',
        'json',
      ],
      buf.io,
    );

    expect(code).toBe(0);
    const parsed = JSON.parse(buf.stdout()) as SimulationReport;
    expect(parsed.seed).toBe(101);
    expect(parsed.totalOps).toBe(30);
    expect(Object.keys(parsed.finalReplicaStates)).toHaveLength(5);
  });

  it('returns exit code 2 for invalid --preset or --runs values', async () => {
    const badPreset = createBufferIo();
    expect(await runCli(['simulate', '--preset', 'invalid-preset'], badPreset.io)).toBe(2);
    expect(badPreset.stderr()).toContain('--preset');

    const badRunsZero = createBufferIo();
    expect(await runCli(['simulate', '--runs', '0'], badRunsZero.io)).toBe(2);
    expect(badRunsZero.stderr()).toContain('--runs');

    const badRunsFloat = createBufferIo();
    expect(await runCli(['simulate', '--runs=2.5'], badRunsFloat.io)).toBe(2);
    expect(badRunsFloat.stderr()).toContain('--runs');
  });
});
