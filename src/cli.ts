#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ALL_WORKLOAD_PRESETS,
  getWorkloadPreset,
  isWorkloadPresetName,
  type WorkloadPresetName,
} from './presets.js';
import {
  ALL_STRATEGIES,
  compareStrategies,
  formatSimulationJson,
  formatSimulationMarkdown,
  formatSweepJson,
  formatSweepMarkdown,
  runConflictBenchmark,
  runSeedSweep,
  type ConflictStrategy,
  type SimulationConfig,
} from './simulator.js';

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

type OutputFormat = 'markdown' | 'json';
type StrategyArg = ConflictStrategy | 'all';

const CLI_VERSION = '0.1.0';

const USAGE = `Usage:
  drift-conflict-bench simulate [--preset ${ALL_WORKLOAD_PRESETS.join('|')}] [--seed 42] [--runs 1] [--clients 4] [--ops 80] [--strategy field-level-merge|last-write-wins|hybrid-logical-clock|vector-clock-detect|all] [--skew-ms 5000] [--drop-rate 0.15] [--coalesce] [--format markdown|json]
  drift-conflict-bench --help
  drift-conflict-bench --version`;

function defaultIo(): CliIo {
  return {
    stdout: (text: string) => {
      process.stdout.write(text);
    },
    stderr: (text: string) => {
      process.stderr.write(text);
    },
  };
}

function isStrategyArg(value: string): value is StrategyArg {
  return value === 'all' || (ALL_STRATEGIES as readonly string[]).includes(value);
}

function isOutputFormat(value: string): value is OutputFormat {
  return value === 'markdown' || value === 'json';
}

function parseIntegerArg(flag: string, raw: string, min: number): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < min) {
    throw new Error(`Invalid value for ${flag}: "${raw}" (expected integer >= ${min}).`);
  }
  return num;
}

function parseFiniteIntegerArg(flag: string, raw: string): number {
  const num = Number(raw);
  if (!Number.isInteger(num)) {
    throw new Error(`Invalid value for ${flag}: "${raw}" (expected integer).`);
  }
  return num;
}

function parseUnitFloatArg(flag: string, raw: string): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 1) {
    throw new Error(`Invalid value for ${flag}: "${raw}" (expected number in [0, 1]).`);
  }
  return num;
}

interface ParsedSimulateOptions {
  preset?: WorkloadPresetName;
  seed?: number;
  runs: number;
  clientCount?: number;
  opCount?: number;
  strategy: StrategyArg;
  maxClockSkewMs?: number;
  dropRate?: number;
  coalesce?: boolean;
  format: OutputFormat;
}

function parseSimulateArgs(args: readonly string[]): ParsedSimulateOptions {
  const options: ParsedSimulateOptions = {
    runs: 1,
    strategy: 'field-level-merge',
    format: 'markdown',
  };

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === undefined) continue;

    let flag = token;
    let inlineValue: string | undefined;
    const eqIndex = token.indexOf('=');
    if (token.startsWith('--') && eqIndex !== -1) {
      flag = token.slice(0, eqIndex);
      inlineValue = token.slice(eqIndex + 1);
    }

    const consumeValue = (): string => {
      if (inlineValue !== undefined) {
        return inlineValue;
      }
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`Missing value for ${flag}.`);
      }
      i += 1;
      return next;
    };

    switch (flag) {
      case '--preset': {
        const val = consumeValue();
        if (!isWorkloadPresetName(val)) {
          throw new Error(
            `Invalid value for --preset: "${val}" (expected one of: ${ALL_WORKLOAD_PRESETS.join(', ')}).`,
          );
        }
        options.preset = val;
        break;
      }
      case '--seed':
        options.seed = parseFiniteIntegerArg('--seed', consumeValue());
        break;
      case '--runs':
        options.runs = parseIntegerArg('--runs', consumeValue(), 1);
        break;
      case '--clients':
        options.clientCount = parseIntegerArg('--clients', consumeValue(), 1);
        break;
      case '--ops':
        options.opCount = parseIntegerArg('--ops', consumeValue(), 0);
        break;
      case '--strategy': {
        const val = consumeValue();
        if (!isStrategyArg(val)) {
          throw new Error(
            `Invalid value for --strategy: "${val}" (expected one of: ${ALL_STRATEGIES.join(', ')}, all).`,
          );
        }
        options.strategy = val;
        break;
      }
      case '--skew-ms':
        options.maxClockSkewMs = parseIntegerArg('--skew-ms', consumeValue(), 0);
        break;
      case '--drop-rate':
        options.dropRate = parseUnitFloatArg('--drop-rate', consumeValue());
        break;
      case '--coalesce':
        if (inlineValue !== undefined) {
          if (inlineValue === 'true') {
            options.coalesce = true;
          } else if (inlineValue === 'false') {
            options.coalesce = false;
          } else {
            throw new Error(`Invalid boolean for --coalesce: "${inlineValue}".`);
          }
        } else {
          options.coalesce = true;
        }
        break;
      case '--format': {
        const val = consumeValue();
        if (!isOutputFormat(val)) {
          throw new Error(`Invalid value for --format: "${val}" (expected markdown or json).`);
        }
        options.format = val;
        break;
      }
      default:
        throw new Error(`Unknown option: "${flag}".`);
    }
  }

  return options;
}

function buildSimulationBaseConfig(
  options: ParsedSimulateOptions,
): Omit<SimulationConfig, 'strategy'> {
  const presetConfig = options.preset ? getWorkloadPreset(options.preset).config : {};
  const baseConfig: Omit<SimulationConfig, 'strategy'> = { ...presetConfig };

  if (options.seed !== undefined) {
    baseConfig.seed = options.seed;
  }
  if (options.clientCount !== undefined) {
    baseConfig.clientCount = options.clientCount;
  }
  if (options.opCount !== undefined) {
    baseConfig.opCount = options.opCount;
  }
  if (options.maxClockSkewMs !== undefined) {
    baseConfig.maxClockSkewMs = options.maxClockSkewMs;
  }
  if (options.dropRate !== undefined) {
    baseConfig.dropRate = options.dropRate;
  }
  if (options.coalesce !== undefined) {
    baseConfig.coalesce = options.coalesce;
  }

  return baseConfig;
}

/**
 * Executes the `drift-conflict-bench` CLI with the provided arguments and I/O streams.
 */
export async function runCli(
  argv: readonly string[],
  io: CliIo = defaultIo(),
): Promise<number> {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    io.stdout(`${USAGE}\n`);
    return 0;
  }

  if (argv.includes('--version') || argv.includes('-v')) {
    io.stdout(`${CLI_VERSION}\n`);
    return 0;
  }

  const command = argv[0];
  if (command !== 'simulate') {
    io.stderr(`Unknown command: "${command ?? ''}".\n${USAGE}\n`);
    return 2;
  }

  let options: ParsedSimulateOptions;
  try {
    options = parseSimulateArgs(argv.slice(1));
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    io.stderr(`${msg}\n${USAGE}\n`);
    return 2;
  }

  const baseConfig = buildSimulationBaseConfig(options);

  if (options.runs > 1) {
    const sweepResult =
      options.strategy === 'all'
        ? ALL_STRATEGIES.map((strategy) =>
            runSeedSweep({ ...baseConfig, strategy }, options.runs),
          )
        : runSeedSweep({ ...baseConfig, strategy: options.strategy }, options.runs);

    const rendered =
      options.format === 'json'
        ? formatSweepJson(sweepResult)
        : formatSweepMarkdown(sweepResult);
    io.stdout(`${rendered}\n`);
    return 0;
  }

  const result =
    options.strategy === 'all'
      ? compareStrategies(baseConfig)
      : runConflictBenchmark({ ...baseConfig, strategy: options.strategy });

  const rendered =
    options.format === 'json' ? formatSimulationJson(result) : formatSimulationMarkdown(result);
  io.stdout(`${rendered}\n`);
  return 0;
}

function isExecutedAsEntrypoint(): boolean {
  const scriptPath = process.argv[1];
  if (!scriptPath) {
    return false;
  }
  try {
    const realScript = realpathSync(path.resolve(scriptPath));
    return pathToFileURL(realScript).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isExecutedAsEntrypoint()) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`Fatal error: ${msg}\n`);
      process.exitCode = 1;
    });
}
