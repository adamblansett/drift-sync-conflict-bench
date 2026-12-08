import { createPrng, type Prng } from './prng.js';

/**
 * Supported conflict resolution strategies evaluated by the benchmark.
 */
export type ConflictStrategy =
  | 'last-write-wins'
  | 'hybrid-logical-clock'
  | 'field-level-merge'
  | 'vector-clock-detect';

/**
 * All supported conflict resolution strategies in canonical comparison order.
 */
export const ALL_STRATEGIES: readonly ConflictStrategy[] = [
  'last-write-wins',
  'hybrid-logical-clock',
  'field-level-merge',
  'vector-clock-detect',
] as const;

/**
 * Primitive value stored in a simulated record field.
 */
export type RecordFieldValue = string | number | boolean;

/**
 * Field map representing a single replicated document/record.
 */
export type RecordState = Record<string, RecordFieldValue>;

/**
 * Hybrid Logical Clock timestamp used for causal ordering under physical clock skew.
 */
export interface HlcTimestamp {
  physicalMs: number;
  logical: number;
  nodeId: string;
}

/**
 * Per-record causal vector clock mapping client IDs to monotonic counters.
 */
export type VectorClock = Record<string, number>;

/**
 * Configuration options for running a conflict-resolution benchmark simulation.
 */
export interface SimulationConfig {
  /** Seed for deterministic fault and workload generation. Defaults to `42`. */
  seed?: number;
  /** Number of simulated offline replicas. Defaults to `4`. */
  clientCount?: number;
  /** Total client mutations generated before coalescing. Defaults to `80`. */
  opCount?: number;
  /** Number of shared records edited across replicas. Defaults to `min(4, max(2, clientCount))`. */
  recordCount?: number;
  /** Conflict resolution strategy to evaluate. Defaults to `'field-level-merge'`. */
  strategy?: ConflictStrategy;
  /** Maximum per-client physical clock skew in milliseconds (`+/-`). Defaults to `5000`. */
  maxClockSkewMs?: number;
  /** Packet drop probability per transmission attempt in `[0, 1]`. Defaults to `0.15`. */
  dropRate?: number;
  /** Probability of a network partition window occurring per sync round in `[0, 1]`. Defaults to `0.35`. */
  partitionRate?: number;
  /** Probability of a lost-ACK duplicate retry delivery in `[0, 1]`. Defaults to `0.15`. */
  duplicateRate?: number;
  /** Maximum retry attempts per dropped packet before giving up. Defaults to `5`. */
  maxRetries?: number;
  /** Enable client outbox mutation coalescing prior to network dispatch. Defaults to `false`. */
  coalesce?: boolean;
}

/**
 * Deterministic summary produced by `runConflictBenchmark`.
 */
export interface SimulationReport {
  seed: number;
  strategy: ConflictStrategy;
  totalOps: number;
  coalescedOps: number;
  deliveredOps: number;
  droppedOps: number;
  duplicateDeliveries: number;
  conflictsDetected: number;
  lostUpdates: number;
  replicasConverged: boolean;
  finalReplicaStates: Record<string, Record<string, RecordState>>;
}

/**
 * Per-seed summary included inside a `SeedSweepReport` (excludes large replica state snapshots).
 */
export type SeedSweepRunSummary = Omit<SimulationReport, 'finalReplicaStates'>;

/**
 * Aggregate Monte Carlo sweep statistics across consecutive seeds `startSeed..endSeed`.
 */
export interface SeedSweepReport {
  startSeed: number;
  endSeed: number;
  runs: number;
  strategy: ConflictStrategy;
  meanLostUpdates: number;
  maxLostUpdates: number;
  meanConflicts: number;
  convergenceRate: number;
  runSummaries: SeedSweepRunSummary[];
}

interface NormalizedConfig {
  seed: number;
  clientCount: number;
  opCount: number;
  recordCount: number;
  strategy: ConflictStrategy;
  maxClockSkewMs: number;
  dropRate: number;
  partitionRate: number;
  duplicateRate: number;
  maxRetries: number;
  coalesce: boolean;
}

interface RawMutation {
  seq: number;
  clientId: string;
  recordId: string;
  field: string;
  value: RecordFieldValue;
  wallTimeMs: number;
  skewedTimestampMs: number;
  hlc: HlcTimestamp;
  vectorClock: VectorClock;
  wireOpId: string;
}

interface WireOperation {
  opId: string;
  clientId: string;
  recordId: string;
  fields: Record<string, RecordFieldValue>;
  createWallTimeMs: number;
  flushTimeMs: number;
  wallTimeMs: number;
  skewedTimestampMs: number;
  hlc: HlcTimestamp;
  vectorClock: VectorClock;
  delivered: boolean;
  dropsForOp: number;
  duplicatesForOp: number;
  perReplicaDeliveries: ReadonlyArray<{
    targetClientId: string;
    arrivalTimeMs: number;
    tieOrder: number;
  }>;
  duplicateDeliveries: ReadonlyArray<{
    targetClientId: string;
    arrivalTimeMs: number;
    tieOrder: number;
  }>;
}

interface FaultTrace {
  config: Omit<NormalizedConfig, 'strategy'>;
  clientIds: readonly string[];
  recordIds: readonly string[];
  initialRecords: Record<string, RecordState>;
  rawMutations: readonly RawMutation[];
  wireOps: readonly WireOperation[];
  coalescedOps: number;
  droppedOps: number;
  deliveredOps: number;
  duplicateDeliveries: number;
}

interface ReplicaRuntime {
  clientId: string;
  records: Record<string, RecordState>;
  fieldWriters: Record<string, Record<string, string>>;
  recordLwwMeta: Record<string, { timestampMs: number; clientId: string }>;
  recordHlc: Record<string, HlcTimestamp>;
  fieldHlcs: Record<string, Record<string, HlcTimestamp>>;
  recordVcs: Record<string, VectorClock>;
  conflictSiblings: Record<string, Set<string>>;
  seenOpIds: Set<string>;
}

interface TimelineEvent {
  timeMs: number;
  tieOrder: number;
  kind: 'local-apply' | 'flush-snapshot' | 'remote-deliver' | 'duplicate-deliver';
  opId: string;
  targetClientId: string;
  rawMutation?: RawMutation;
}

const BASE_EPOCH_MS = 1_700_000_000_000;
const STATUS_VALUES = ['draft', 'in-review', 'approved', 'published'] as const;
const RECORD_FIELDS = ['title', 'status', 'priority', 'notes'] as const;

function normalizeConfig(config: SimulationConfig = {}): NormalizedConfig {
  const seed = config.seed ?? 42;
  const clientCount = config.clientCount ?? 4;
  const opCount = config.opCount ?? 80;
  const recordCount = config.recordCount ?? Math.max(2, Math.min(4, clientCount));
  const strategy = config.strategy ?? 'field-level-merge';
  const maxClockSkewMs = config.maxClockSkewMs ?? 5000;
  const dropRate = config.dropRate ?? 0.15;
  const partitionRate = config.partitionRate ?? 0.35;
  const duplicateRate = config.duplicateRate ?? 0.15;
  const maxRetries = config.maxRetries ?? 5;
  const coalesce = config.coalesce ?? false;

  if (!Number.isFinite(seed)) {
    throw new RangeError(`seed must be a finite number, received ${String(seed)}`);
  }
  if (!Number.isInteger(clientCount) || clientCount < 1) {
    throw new RangeError(`clientCount must be an integer >= 1, received ${String(clientCount)}`);
  }
  if (!Number.isInteger(opCount) || opCount < 0) {
    throw new RangeError(`opCount must be an integer >= 0, received ${String(opCount)}`);
  }
  if (!Number.isInteger(recordCount) || recordCount < 1) {
    throw new RangeError(`recordCount must be an integer >= 1, received ${String(recordCount)}`);
  }
  if (!ALL_STRATEGIES.includes(strategy)) {
    throw new RangeError(`Unsupported conflict strategy: ${String(strategy)}`);
  }
  if (!Number.isFinite(maxClockSkewMs) || maxClockSkewMs < 0) {
    throw new RangeError(
      `maxClockSkewMs must be a non-negative finite number, received ${String(maxClockSkewMs)}`,
    );
  }
  if (!Number.isFinite(dropRate) || dropRate < 0 || dropRate > 1) {
    throw new RangeError(`dropRate must be within [0, 1], received ${String(dropRate)}`);
  }
  if (!Number.isFinite(partitionRate) || partitionRate < 0 || partitionRate > 1) {
    throw new RangeError(`partitionRate must be within [0, 1], received ${String(partitionRate)}`);
  }
  if (!Number.isFinite(duplicateRate) || duplicateRate < 0 || duplicateRate > 1) {
    throw new RangeError(`duplicateRate must be within [0, 1], received ${String(duplicateRate)}`);
  }
  if (!Number.isInteger(maxRetries) || maxRetries < 0) {
    throw new RangeError(`maxRetries must be an integer >= 0, received ${String(maxRetries)}`);
  }

  return {
    seed: Math.trunc(seed),
    clientCount,
    opCount,
    recordCount,
    strategy,
    maxClockSkewMs,
    dropRate,
    partitionRate,
    duplicateRate,
    maxRetries,
    coalesce,
  };
}

function cloneRecordState(record: RecordState): RecordState {
  return { ...record };
}

function cloneVc(vc: VectorClock): VectorClock {
  return { ...vc };
}

function mergeVc(a: VectorClock, b: VectorClock): VectorClock {
  const merged: VectorClock = { ...a };
  for (const [node, count] of Object.entries(b)) {
    const existing = merged[node] ?? 0;
    if (count > existing) {
      merged[node] = count;
    }
  }
  return merged;
}

type VcRelation = 'equal' | 'after' | 'before' | 'concurrent';

/**
 * Compares vector clock `a` relative to `b`.
 * Returns `'after'` if `a > b`, `'before'` if `a < b`, `'equal'` if `a == b`, or `'concurrent'`.
 */
function compareVectorClocks(a: VectorClock, b: VectorClock): VcRelation {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  let aGreater = false;
  let bGreater = false;

  for (const key of keys) {
    const va = a[key] ?? 0;
    const vb = b[key] ?? 0;
    if (va > vb) {
      aGreater = true;
    } else if (vb > va) {
      bGreater = true;
    }
    if (aGreater && bGreater) {
      return 'concurrent';
    }
  }

  if (aGreater) {
    return 'after';
  }
  if (bGreater) {
    return 'before';
  }
  return 'equal';
}

function compareHlc(a: HlcTimestamp, b: HlcTimestamp): number {
  if (a.physicalMs !== b.physicalMs) {
    return a.physicalMs - b.physicalMs;
  }
  if (a.logical !== b.logical) {
    return a.logical - b.logical;
  }
  if (a.nodeId === b.nodeId) {
    return 0;
  }
  return a.nodeId < b.nodeId ? -1 : 1;
}

function tickHlcLocal(prev: HlcTimestamp, localWallClockMs: number, nodeId: string): HlcTimestamp {
  const physicalMs = Math.max(prev.physicalMs, localWallClockMs);
  const logical = physicalMs === prev.physicalMs ? prev.logical + 1 : 0;
  return { physicalMs, logical, nodeId };
}

function receiveHlc(
  local: HlcTimestamp,
  remote: HlcTimestamp,
  localWallClockMs: number,
  nodeId: string,
): HlcTimestamp {
  const physicalMs = Math.max(local.physicalMs, remote.physicalMs, localWallClockMs);
  let logical = 0;
  if (physicalMs === local.physicalMs && physicalMs === remote.physicalMs) {
    logical = Math.max(local.logical, remote.logical) + 1;
  } else if (physicalMs === local.physicalMs) {
    logical = local.logical + 1;
  } else if (physicalMs === remote.physicalMs) {
    logical = remote.logical + 1;
  }
  return { physicalMs, logical, nodeId };
}

function buildFieldValue(
  rng: Prng,
  field: string,
  seq: number,
  clientId: string,
): RecordFieldValue {
  switch (field) {
    case 'title':
      return `Title-${seq}-${clientId}`;
    case 'status':
      return rng.pick(STATUS_VALUES);
    case 'priority':
      return rng.int(1, 5);
    case 'notes':
    default:
      return `Note-${seq}-${clientId}`;
  }
}

function generateFaultTrace(config: Omit<NormalizedConfig, 'strategy'>): FaultTrace {
  const rng = createPrng(config.seed);
  const clientIds = Array.from({ length: config.clientCount }, (_, i) => `client-${i}`);
  const recordIds = Array.from({ length: config.recordCount }, (_, i) => `doc-${i}`);

  const initialRecords: Record<string, RecordState> = {};
  for (let i = 0; i < recordIds.length; i++) {
    const recordId = recordIds[i];
    if (!recordId) continue;
    initialRecords[recordId] = {
      title: `Doc ${i} initial`,
      status: 'draft',
      priority: 1,
      notes: 'baseline',
    };
  }

  const clientSkewsMs: Record<string, number> = {};
  for (let i = 0; i < clientIds.length; i++) {
    const cid = clientIds[i];
    if (!cid) continue;
    if (config.maxClockSkewMs === 0) {
      clientSkewsMs[cid] = 0;
    } else {
      const sign = i % 2 === 0 ? 1 : -1;
      const magnitude = Math.round((0.5 + rng.next() * 0.5) * config.maxClockSkewMs);
      clientSkewsMs[cid] = sign * magnitude;
    }
  }

  // Per-client causal clocks used during trace generation (independent of conflict strategy)
  const clientHlc: Record<string, HlcTimestamp> = {};
  const clientRecordVcs: Record<string, Record<string, VectorClock>> = {};
  const clientOutbox: Record<string, Map<string, WireOperation>> = {};
  const clientAllPendingOps: Record<string, WireOperation[]> = {};

  for (const cid of clientIds) {
    clientHlc[cid] = { physicalMs: BASE_EPOCH_MS + (clientSkewsMs[cid] ?? 0), logical: 0, nodeId: cid };
    clientRecordVcs[cid] = {};
    for (const rid of recordIds) {
      clientRecordVcs[cid][rid] = {};
    }
    clientOutbox[cid] = new Map<string, WireOperation>();
    clientAllPendingOps[cid] = [];
  }

  const rawMutations: RawMutation[] = [];
  const wireOps: WireOperation[] = [];
  const hubSyncedOps: WireOperation[] = [];

  let coalescedOps = 0;
  let currentWallTimeMs = BASE_EPOCH_MS;
  let opSeq = 0;
  let wireSeq = 0;
  let tieCounter = 0;

  // Partition tracking: clientId -> remaining rounds partitioned
  const partitionRemaining: Record<string, number> = {};
  for (const cid of clientIds) {
    partitionRemaining[cid] = 0;
  }

  const flushClientOutbox = (cid: string, flushTimeMs: number): WireOperation[] => {
    const flushed: WireOperation[] = [];
    if (config.coalesce) {
      const map = clientOutbox[cid];
      if (map) {
        for (const op of map.values()) {
          op.flushTimeMs = flushTimeMs;
          wireOps.push(op);
          flushed.push(op);
        }
        map.clear();
      }
    } else {
      const list = clientAllPendingOps[cid];
      if (list) {
        for (const op of list) {
          op.flushTimeMs = flushTimeMs;
          wireOps.push(op);
          flushed.push(op);
        }
        list.length = 0;
      }
    }
    return flushed;
  };

  while (opSeq < config.opCount) {
    // Decide partition state for this round
    if (config.clientCount >= 2 && config.partitionRate > 0) {
      const anyPartitioned = clientIds.some((cid) => (partitionRemaining[cid] ?? 0) > 0);
      if (!anyPartitioned && rng.chance(config.partitionRate)) {
        const partitionCount = Math.max(1, Math.min(Math.floor(config.clientCount / 2), 2));
        const picked = new Set<string>();
        while (picked.size < partitionCount) {
          picked.add(rng.pick(clientIds));
        }
        for (const cid of picked) {
          partitionRemaining[cid] = rng.int(1, 2);
        }
      }
    }

    // Each round, let a couple of clients run short offline bursts
    const activeBursts = Math.min(config.clientCount, rng.int(2, Math.max(2, config.clientCount)));
    for (let b = 0; b < activeBursts && opSeq < config.opCount; b++) {
      const cid = clientIds[(opSeq + b) % config.clientCount] ?? rng.pick(clientIds);
      const burstLength = Math.min(config.opCount - opSeq, rng.int(1, 3));
      let lastRecordId = rng.pick(recordIds);

      for (let step = 0; step < burstLength && opSeq < config.opCount; step++) {
        currentWallTimeMs += rng.int(25, 110);
        const recordId = step > 0 && rng.chance(0.65) ? lastRecordId : rng.pick(recordIds);
        lastRecordId = recordId;

        const field = rng.pick(RECORD_FIELDS);
        const value = buildFieldValue(rng, field, opSeq, cid);
        const skew = clientSkewsMs[cid] ?? 0;
        const skewedTimestampMs = currentWallTimeMs + skew;

        const prevHlc = clientHlc[cid];
        if (!prevHlc) {
          throw new Error(`Missing HLC state for ${cid}`);
        }
        const nextHlc = tickHlcLocal(prevHlc, skewedTimestampMs, cid);
        clientHlc[cid] = nextHlc;

        const vcMap = clientRecordVcs[cid];
        const existingVc = vcMap?.[recordId] ?? {};
        const nextVc = cloneVc(existingVc);
        nextVc[cid] = (nextVc[cid] ?? 0) + 1;
        if (vcMap) {
          vcMap[recordId] = nextVc;
        }

        const outboxMap = clientOutbox[cid];
        const existingPending = config.coalesce ? outboxMap?.get(recordId) : undefined;
        let wireOpId: string;

        if (config.coalesce && existingPending) {
          existingPending.fields[field] = value;
          existingPending.wallTimeMs = currentWallTimeMs;
          existingPending.skewedTimestampMs = skewedTimestampMs;
          existingPending.hlc = nextHlc;
          existingPending.vectorClock = cloneVc(nextVc);
          wireOpId = existingPending.opId;
          coalescedOps += 1;
        } else {
          wireOpId = `op-${wireSeq}`;
          wireSeq += 1;
          const wireOp: WireOperation = {
            opId: wireOpId,
            clientId: cid,
            recordId,
            fields: { [field]: value },
            createWallTimeMs: currentWallTimeMs,
            flushTimeMs: currentWallTimeMs,
            wallTimeMs: currentWallTimeMs,
            skewedTimestampMs,
            hlc: nextHlc,
            vectorClock: cloneVc(nextVc),
            delivered: false,
            dropsForOp: 0,
            duplicatesForOp: 0,
            perReplicaDeliveries: [],
            duplicateDeliveries: [],
          };
          if (config.coalesce) {
            outboxMap?.set(recordId, wireOp);
          } else {
            clientAllPendingOps[cid]?.push(wireOp);
          }
        }

        rawMutations.push({
          seq: opSeq,
          clientId: cid,
          recordId,
          field,
          value,
          wallTimeMs: currentWallTimeMs,
          skewedTimestampMs,
          hlc: nextHlc,
          vectorClock: cloneVc(nextVc),
          wireOpId,
        });

        opSeq += 1;
      }
    }

    // End-of-round sync for non-partitioned clients
    currentWallTimeMs += 20;
    const roundFlushTime = currentWallTimeMs;
    const newlyFlushed: WireOperation[] = [];

    for (const cid of clientIds) {
      const rem = partitionRemaining[cid] ?? 0;
      if (rem === 0) {
        const flushed = flushClientOutbox(cid, roundFlushTime);
        newlyFlushed.push(...flushed);
      }
    }

    // Assign packet faults and delivery arrivals for newly flushed ops
    for (const op of newlyFlushed) {
      const faulted = injectWireFaults(op, clientIds, roundFlushTime, config, rng, () => {
        tieCounter += 1;
        return tieCounter;
      });
      if (faulted.delivered) {
        hubSyncedOps.push(faulted);
      }
    }

    // Advance causal clocks on connected clients for ops they receive in this sync round
    for (const cid of clientIds) {
      if ((partitionRemaining[cid] ?? 0) > 0) {
        partitionRemaining[cid] = (partitionRemaining[cid] ?? 1) - 1;
        continue;
      }
      const skew = clientSkewsMs[cid] ?? 0;
      const syncWallClock = roundFlushTime + 150 + skew;
      for (const op of newlyFlushed) {
        if (!op.delivered || op.clientId === cid) continue;
        const curHlc = clientHlc[cid];
        if (curHlc) {
          clientHlc[cid] = receiveHlc(curHlc, op.hlc, syncWallClock, cid);
        }
        const vcMap = clientRecordVcs[cid];
        if (vcMap) {
          vcMap[op.recordId] = mergeVc(vcMap[op.recordId] ?? {}, op.vectorClock);
        }
      }
    }

    // Advance wall clock past connected-sync delivery window before next round
    currentWallTimeMs = roundFlushTime + 250;
  }

  // Partition recovery / final anti-entropy flush for any remaining outbox entries
  currentWallTimeMs += 50;
  const finalHealTime = currentWallTimeMs;
  const finalFlushed: WireOperation[] = [];
  for (const cid of clientIds) {
    const flushed = flushClientOutbox(cid, finalHealTime);
    finalFlushed.push(...flushed);
  }
  for (const op of finalFlushed) {
    injectWireFaults(op, clientIds, finalHealTime, config, rng, () => {
      tieCounter += 1;
      return tieCounter;
    });
  }

  let droppedOps = 0;
  let deliveredOps = 0;
  let duplicateDeliveries = 0;

  for (const op of wireOps) {
    droppedOps += op.dropsForOp;
    if (op.delivered) {
      deliveredOps += 1;
    }
    duplicateDeliveries += op.duplicatesForOp;
  }

  return {
    config,
    clientIds,
    recordIds,
    initialRecords,
    rawMutations,
    wireOps,
    coalescedOps,
    droppedOps,
    deliveredOps,
    duplicateDeliveries,
  };
}

function injectWireFaults(
  op: WireOperation,
  clientIds: readonly string[],
  flushTimeMs: number,
  config: Omit<NormalizedConfig, 'strategy'>,
  rng: Prng,
  nextTie: () => number,
): WireOperation {
  let drops = 0;
  let delivered = false;
  for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
    if (rng.chance(config.dropRate)) {
      drops += 1;
    } else {
      delivered = true;
      break;
    }
  }

  let duplicates = 0;
  if (delivered && (drops > 0 || rng.chance(config.duplicateRate))) {
    if (rng.chance(0.65)) {
      duplicates = 1;
    }
  }

  const deliveries: Array<{ targetClientId: string; arrivalTimeMs: number; tieOrder: number }> = [];
  const dupDeliveries: Array<{ targetClientId: string; arrivalTimeMs: number; tieOrder: number }> = [];

  if (delivered) {
    const peerIds = clientIds.filter((id) => id !== op.clientId);
    for (const targetClientId of peerIds) {
      // Out-of-order jitter within [5, 220]ms so connected rounds settle before next round
      // while concurrent ops in the same round arrive in differing orders per replica.
      const arrivalTimeMs = flushTimeMs + rng.int(5, 220);
      deliveries.push({
        targetClientId,
        arrivalTimeMs,
        tieOrder: nextTie(),
      });
    }

    if (duplicates > 0 && deliveries.length > 0) {
      const dupTargetDelivery = rng.pick(deliveries);
      dupDeliveries.push({
        targetClientId: dupTargetDelivery.targetClientId,
        arrivalTimeMs: dupTargetDelivery.arrivalTimeMs + rng.int(15, 100),
        tieOrder: nextTie(),
      });
    }
  }

  op.delivered = delivered;
  op.dropsForOp = drops;
  op.duplicatesForOp = duplicates;
  op.perReplicaDeliveries = deliveries;
  op.duplicateDeliveries = dupDeliveries;
  return op;
}

function createReplicas(
  clientIds: readonly string[],
  recordIds: readonly string[],
  initialRecords: Record<string, RecordState>,
): Record<string, ReplicaRuntime> {
  const replicas: Record<string, ReplicaRuntime> = {};
  for (const cid of clientIds) {
    const records: Record<string, RecordState> = {};
    const fieldWriters: Record<string, Record<string, string>> = {};
    const recordLwwMeta: Record<string, { timestampMs: number; clientId: string }> = {};
    const recordHlc: Record<string, HlcTimestamp> = {};
    const fieldHlcs: Record<string, Record<string, HlcTimestamp>> = {};
    const recordVcs: Record<string, VectorClock> = {};
    const conflictSiblings: Record<string, Set<string>> = {};

    for (const rid of recordIds) {
      const base = initialRecords[rid] ?? {};
      records[rid] = cloneRecordState(base);
      fieldWriters[rid] = {};
      for (const field of Object.keys(base)) {
        fieldWriters[rid][field] = '__init__';
      }
      recordLwwMeta[rid] = { timestampMs: 0, clientId: '' };
      recordHlc[rid] = { physicalMs: 0, logical: 0, nodeId: '' };
      fieldHlcs[rid] = {};
      recordVcs[rid] = {};
      conflictSiblings[rid] = new Set<string>();
    }

    replicas[cid] = {
      clientId: cid,
      records,
      fieldWriters,
      recordLwwMeta,
      recordHlc,
      fieldHlcs,
      recordVcs,
      conflictSiblings,
      seenOpIds: new Set<string>(),
    };
  }
  return replicas;
}

function compareLww(
  tsA: number,
  clientA: string,
  tsB: number,
  clientB: string,
): number {
  if (tsA !== tsB) {
    return tsA - tsB;
  }
  if (clientA === clientB) {
    return 0;
  }
  return clientA < clientB ? -1 : 1;
}

function applyRecordSnapshotToReplica(
  replica: ReplicaRuntime,
  recordId: string,
  snapshot: RecordState,
  snapshotWriters: Record<string, string>,
): void {
  replica.records[recordId] = cloneRecordState(snapshot);
  replica.fieldWriters[recordId] = { ...snapshotWriters };
}

function applyOpToReplica(
  replica: ReplicaRuntime,
  strategy: ConflictStrategy,
  opId: string,
  clientId: string,
  recordId: string,
  fields: Record<string, RecordFieldValue>,
  skewedTimestampMs: number,
  hlc: HlcTimestamp,
  vectorClock: VectorClock,
  snapshot?: { state: RecordState; writers: Record<string, string> },
): void {
  if (replica.seenOpIds.has(opId)) {
    return;
  }
  replica.seenOpIds.add(opId);

  const currentRecord = replica.records[recordId];
  const currentWriters = replica.fieldWriters[recordId];
  if (!currentRecord || !currentWriters) {
    return;
  }

  switch (strategy) {
    case 'last-write-wins': {
      const meta = replica.recordLwwMeta[recordId] ?? { timestampMs: 0, clientId: '' };
      if (compareLww(skewedTimestampMs, clientId, meta.timestampMs, meta.clientId) > 0) {
        replica.recordLwwMeta[recordId] = { timestampMs: skewedTimestampMs, clientId };
        if (snapshot) {
          applyRecordSnapshotToReplica(replica, recordId, snapshot.state, snapshot.writers);
        } else {
          for (const [f, val] of Object.entries(fields)) {
            currentRecord[f] = val;
            currentWriters[f] = opId;
          }
        }
      }
      break;
    }

    case 'hybrid-logical-clock': {
      const currentHlc = replica.recordHlc[recordId] ?? { physicalMs: 0, logical: 0, nodeId: '' };
      if (compareHlc(hlc, currentHlc) > 0) {
        replica.recordHlc[recordId] = hlc;
        if (snapshot) {
          applyRecordSnapshotToReplica(replica, recordId, snapshot.state, snapshot.writers);
        } else {
          for (const [f, val] of Object.entries(fields)) {
            currentRecord[f] = val;
            currentWriters[f] = opId;
          }
        }
      }
      break;
    }

    case 'field-level-merge': {
      const perFieldHlc = replica.fieldHlcs[recordId] ?? {};
      replica.fieldHlcs[recordId] = perFieldHlc;
      for (const [f, val] of Object.entries(fields)) {
        const existingFieldHlc = perFieldHlc[f] ?? { physicalMs: 0, logical: 0, nodeId: '' };
        if (compareHlc(hlc, existingFieldHlc) > 0) {
          perFieldHlc[f] = hlc;
          currentRecord[f] = val;
          currentWriters[f] = opId;
        }
      }
      break;
    }

    case 'vector-clock-detect': {
      const currentVc = replica.recordVcs[recordId] ?? {};
      const relation = compareVectorClocks(vectorClock, currentVc);
      if (relation === 'after') {
        for (const [f, val] of Object.entries(fields)) {
          currentRecord[f] = val;
          currentWriters[f] = opId;
        }
        replica.recordVcs[recordId] = mergeVc(currentVc, vectorClock);
      } else if (relation === 'concurrent') {
        // Flag conflict and preserve concurrent write as a sibling without overwriting active state
        replica.conflictSiblings[recordId]?.add(opId);
      }
      // 'before' | 'equal': causally superseded or already seen; ignore
      break;
    }
  }
}

function countConflicts(trace: FaultTrace, strategy: ConflictStrategy): number {
  let conflicts = 0;
  const seenByRecord: Record<string, WireOperation[]> = {};

  for (const op of trace.wireOps) {
    if (!op.delivered) continue;
    const priorOps = seenByRecord[op.recordId] ?? [];
    seenByRecord[op.recordId] = priorOps;

    let hasConflict = false;
    const opFields = Object.keys(op.fields);

    for (const prev of priorOps) {
      const vcRel = compareVectorClocks(op.vectorClock, prev.vectorClock);
      const isConcurrent = vcRel === 'concurrent';

      if (strategy === 'field-level-merge') {
        if (isConcurrent) {
          const overlaps = opFields.some((f) => Object.prototype.hasOwnProperty.call(prev.fields, f));
          if (overlaps) {
            hasConflict = true;
            break;
          }
        }
      } else if (strategy === 'last-write-wins') {
        const clockInversion =
          vcRel === 'after' &&
          compareLww(op.skewedTimestampMs, op.clientId, prev.skewedTimestampMs, prev.clientId) < 0;
        if (isConcurrent || clockInversion) {
          hasConflict = true;
          break;
        }
      } else {
        // hybrid-logical-clock and vector-clock-detect operate on record-level causal concurrency
        if (isConcurrent) {
          hasConflict = true;
          break;
        }
      }
    }

    if (hasConflict) {
      conflicts += 1;
    }
    priorOps.push(op);
  }

  return conflicts;
}

function areReplicasConverged(
  replicas: Record<string, ReplicaRuntime>,
  clientIds: readonly string[],
  recordIds: readonly string[],
): boolean {
  if (clientIds.length <= 1) {
    return true;
  }
  const firstClientId = clientIds[0];
  if (!firstClientId) {
    return true;
  }
  const reference = replicas[firstClientId];
  if (!reference) {
    return true;
  }

  for (let i = 1; i < clientIds.length; i++) {
    const cid = clientIds[i];
    if (!cid) continue;
    const replica = replicas[cid];
    if (!replica) return false;

    for (const rid of recordIds) {
      const refRec = reference.records[rid];
      const repRec = replica.records[rid];
      if (!refRec || !repRec) return false;

      const refKeys = Object.keys(refRec);
      const repKeys = Object.keys(repRec);
      if (refKeys.length !== repKeys.length) return false;

      for (const k of refKeys) {
        if (refRec[k] !== repRec[k]) {
          return false;
        }
      }
    }
  }

  return true;
}

function computeLostUpdates(
  trace: FaultTrace,
  strategy: ConflictStrategy,
  replicas: Record<string, ReplicaRuntime>,
  replicasConverged: boolean,
): number {
  // Collect all delivered wire writes per (recordId, field)
  const writesByField = new Map<string, WireOperation[]>();
  for (const op of trace.wireOps) {
    if (!op.delivered) continue;
    for (const field of Object.keys(op.fields)) {
      const key = `${op.recordId}::${field}`;
      const list = writesByField.get(key) ?? [];
      list.push(op);
      writesByField.set(key, list);
    }
  }

  let lost = 0;

  for (const [key, writes] of writesByField.entries()) {
    const sep = key.indexOf('::');
    const recordId = key.slice(0, sep);
    const field = key.slice(sep + 2);

    // Undominated heads: writes not causally superseded on this exact (recordId, field)
    const heads = writes.filter(
      (candidate) =>
        !writes.some(
          (other) =>
            other.opId !== candidate.opId &&
            compareVectorClocks(other.vectorClock, candidate.vectorClock) === 'after',
        ),
    );

    for (const head of heads) {
      if (strategy === 'vector-clock-detect') {
        // Preserved if any replica holds it as active OR in conflict siblings
        let preserved = false;
        for (const replica of Object.values(replicas)) {
          const activeWriter = replica.fieldWriters[recordId]?.[field];
          const inSiblings = replica.conflictSiblings[recordId]?.has(head.opId) ?? false;
          if (activeWriter === head.opId || inSiblings) {
            preserved = true;
            break;
          }
        }
        if (!preserved) {
          lost += 1;
        }
      } else if (replicasConverged) {
        const firstId = trace.clientIds[0];
        const firstReplica = firstId ? replicas[firstId] : undefined;
        const winnerOpId = firstReplica?.fieldWriters[recordId]?.[field];
        if (winnerOpId !== head.opId) {
          lost += 1;
        }
      } else {
        // If replicas failed to converge (e.g. maxRetries exhausted), check if all replicas lost it
        let survivedAnywhere = false;
        for (const replica of Object.values(replicas)) {
          if (replica.fieldWriters[recordId]?.[field] === head.opId) {
            survivedAnywhere = true;
            break;
          }
        }
        if (!survivedAnywhere) {
          lost += 1;
        }
      }
    }
  }

  return lost;
}

function executeTrace(trace: FaultTrace, strategy: ConflictStrategy): SimulationReport {
  const replicas = createReplicas(trace.clientIds, trace.recordIds, trace.initialRecords);
  const wireOpById = new Map<string, WireOperation>();
  for (const op of trace.wireOps) {
    wireOpById.set(op.opId, op);
  }

  const events: TimelineEvent[] = [];
  let seqTie = 0;

  for (const raw of trace.rawMutations) {
    seqTie += 1;
    events.push({
      timeMs: raw.wallTimeMs,
      tieOrder: seqTie,
      kind: 'local-apply',
      opId: raw.wireOpId,
      targetClientId: raw.clientId,
      rawMutation: raw,
    });
  }

  for (const op of trace.wireOps) {
    seqTie += 1;
    events.push({
      timeMs: op.flushTimeMs,
      tieOrder: seqTie,
      kind: 'flush-snapshot',
      opId: op.opId,
      targetClientId: op.clientId,
    });

    for (const del of op.perReplicaDeliveries) {
      events.push({
        timeMs: del.arrivalTimeMs,
        tieOrder: 1_000_000 + del.tieOrder,
        kind: 'remote-deliver',
        opId: op.opId,
        targetClientId: del.targetClientId,
      });
    }

    for (const dup of op.duplicateDeliveries) {
      events.push({
        timeMs: dup.arrivalTimeMs,
        tieOrder: 2_000_000 + dup.tieOrder,
        kind: 'duplicate-deliver',
        opId: op.opId,
        targetClientId: dup.targetClientId,
      });
    }
  }

  events.sort((a, b) => {
    if (a.timeMs !== b.timeMs) {
      return a.timeMs - b.timeMs;
    }
    return a.tieOrder - b.tieOrder;
  });

  const snapshots = new Map<string, { state: RecordState; writers: Record<string, string> }>();

  for (const event of events) {
    const replica = replicas[event.targetClientId];
    if (!replica) continue;

    if (event.kind === 'local-apply' && event.rawMutation) {
      const raw = event.rawMutation;
      const wireOp = wireOpById.get(raw.wireOpId);
      if (!wireOp) continue;

      // Mark opId seen only on the final coalesced step or allow local updates for coalesced ops
      replica.seenOpIds.delete(raw.wireOpId);
      const localSnapshotState = cloneRecordState(replica.records[raw.recordId] ?? {});
      localSnapshotState[raw.field] = raw.value;
      const localSnapshotWriters = { ...(replica.fieldWriters[raw.recordId] ?? {}) };
      localSnapshotWriters[raw.field] = raw.wireOpId;

      applyOpToReplica(
        replica,
        strategy,
        raw.wireOpId,
        raw.clientId,
        raw.recordId,
        { [raw.field]: raw.value },
        raw.skewedTimestampMs,
        raw.hlc,
        raw.vectorClock,
        { state: localSnapshotState, writers: localSnapshotWriters },
      );
    } else if (event.kind === 'flush-snapshot') {
      const wireOp = wireOpById.get(event.opId);
      if (!wireOp) continue;

      const baseRec = cloneRecordState(replica.records[wireOp.recordId] ?? {});
      const baseWriters = { ...(replica.fieldWriters[wireOp.recordId] ?? {}) };
      for (const [f, val] of Object.entries(wireOp.fields)) {
        baseRec[f] = val;
        baseWriters[f] = wireOp.opId;
      }
      snapshots.set(wireOp.opId, { state: baseRec, writers: baseWriters });
    } else if (event.kind === 'remote-deliver' || event.kind === 'duplicate-deliver') {
      const wireOp = wireOpById.get(event.opId);
      if (!wireOp) continue;
      applyOpToReplica(
        replica,
        strategy,
        wireOp.opId,
        wireOp.clientId,
        wireOp.recordId,
        wireOp.fields,
        wireOp.skewedTimestampMs,
        wireOp.hlc,
        wireOp.vectorClock,
        snapshots.get(wireOp.opId),
      );
    }
  }

  const finalReplicaStates: Record<string, Record<string, RecordState>> = {};
  for (const cid of trace.clientIds) {
    const rep = replicas[cid];
    const copiedRecords: Record<string, RecordState> = {};
    if (rep) {
      for (const rid of trace.recordIds) {
        copiedRecords[rid] = cloneRecordState(rep.records[rid] ?? {});
      }
    }
    finalReplicaStates[cid] = copiedRecords;
  }

  const replicasConverged = areReplicasConverged(replicas, trace.clientIds, trace.recordIds);
  const conflictsDetected = countConflicts(trace, strategy);
  const lostUpdates = computeLostUpdates(trace, strategy, replicas, replicasConverged);

  return {
    seed: trace.config.seed,
    strategy,
    totalOps: trace.rawMutations.length,
    coalescedOps: trace.coalescedOps,
    deliveredOps: trace.deliveredOps,
    droppedOps: trace.droppedOps,
    duplicateDeliveries: trace.duplicateDeliveries,
    conflictsDetected,
    lostUpdates,
    replicasConverged,
    finalReplicaStates,
  };
}

/**
 * Runs a deterministic offline-sync conflict benchmark for a single strategy.
 */
export function runConflictBenchmark(config: SimulationConfig = {}): SimulationReport {
  const normalized = normalizeConfig(config);
  const { strategy, ...traceConfig } = normalized;
  const trace = generateFaultTrace(traceConfig);
  return executeTrace(trace, strategy);
}

/**
 * Runs all 4 conflict resolution strategies on the exact same seeded fault trace
 * so lost updates, conflicts, and replica convergence can be compared side-by-side.
 */
export function compareStrategies(
  baseConfig: Omit<SimulationConfig, 'strategy'> = {},
): SimulationReport[] {
  const normalized = normalizeConfig(baseConfig);
  const { strategy: _ignored, ...traceConfig } = normalized;
  void _ignored;
  const trace = generateFaultTrace(traceConfig);
  return ALL_STRATEGIES.map((strategy) => executeTrace(trace, strategy));
}

/**
 * Runs a deterministic multi-seed Monte Carlo sweep across `seed..seed+runs-1`
 * and reports aggregate lost updates, conflicts, convergence rate, and per-run summaries.
 */
export function runSeedSweep(
  baseConfig: SimulationConfig = {},
  runs = 10,
): SeedSweepReport {
  if (!Number.isInteger(runs) || runs < 1) {
    throw new RangeError(`runs must be an integer >= 1, received ${String(runs)}`);
  }

  const normalized = normalizeConfig(baseConfig);
  const startSeed = normalized.seed;
  const runSummaries: SeedSweepRunSummary[] = [];

  let totalLostUpdates = 0;
  let maxLostUpdates = 0;
  let totalConflicts = 0;
  let convergedRuns = 0;

  for (let i = 0; i < runs; i++) {
    const seed = startSeed + i;
    const report = runConflictBenchmark({ ...normalized, seed });
    const { finalReplicaStates: _ignoredStates, ...summary } = report;
    void _ignoredStates;
    runSummaries.push(summary);

    totalLostUpdates += summary.lostUpdates;
    if (summary.lostUpdates > maxLostUpdates) {
      maxLostUpdates = summary.lostUpdates;
    }
    totalConflicts += summary.conflictsDetected;
    if (summary.replicasConverged) {
      convergedRuns += 1;
    }
  }

  return {
    startSeed,
    endSeed: startSeed + runs - 1,
    runs,
    strategy: normalized.strategy,
    meanLostUpdates: totalLostUpdates / runs,
    maxLostUpdates,
    meanConflicts: totalConflicts / runs,
    convergenceRate: convergedRuns / runs,
    runSummaries,
  };
}

function formatSingleMarkdown(report: SimulationReport): string {
  const clientIds = Object.keys(report.finalReplicaStates);
  const lines: string[] = [
    '# Drift Sync Conflict Benchmark',
    '',
    `- **Seed:** \`${report.seed}\``,
    `- **Strategy:** \`${report.strategy}\``,
    `- **Replicas:** ${clientIds.length}`,
    `- **Total Ops:** ${report.totalOps}`,
    `- **Coalesced Ops:** ${report.coalescedOps}`,
    `- **Delivered Ops:** ${report.deliveredOps}`,
    `- **Dropped Packet Attempts:** ${report.droppedOps}`,
    `- **Duplicate Deliveries (Idempotent):** ${report.duplicateDeliveries}`,
    `- **Conflicts Detected:** ${report.conflictsDetected}`,
    `- **Lost Updates:** ${report.lostUpdates}`,
    `- **Replicas Converged:** ${report.replicasConverged ? 'Yes' : 'No'}`,
  ];

  const firstClient = clientIds[0];
  const sampleRecords = firstClient ? report.finalReplicaStates[firstClient] : undefined;
  if (sampleRecords && Object.keys(sampleRecords).length > 0) {
    lines.push('', `## Sample Replica State (${firstClient})`, '');
    lines.push('| Record | Title | Status | Priority | Notes |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const [recordId, state] of Object.entries(sampleRecords)) {
      lines.push(
        `| ${recordId} | ${String(state['title'] ?? '')} | ${String(state['status'] ?? '')} | ${String(state['priority'] ?? '')} | ${String(state['notes'] ?? '')} |`,
      );
    }
  }

  return lines.join('\n');
}

function formatComparisonMarkdown(reports: readonly SimulationReport[]): string {
  if (reports.length === 0) {
    return '# Drift Sync Conflict Benchmark — Strategy Comparison\n\nNo simulation results.';
  }

  const first = reports[0];
  if (!first) {
    return '# Drift Sync Conflict Benchmark — Strategy Comparison\n\nNo simulation results.';
  }

  const clientCount = Object.keys(first.finalReplicaStates).length;
  const lines: string[] = [
    '# Drift Sync Conflict Benchmark — Strategy Comparison',
    '',
    `- **Seed:** \`${first.seed}\` | **Replicas:** ${clientCount} | **Total Ops:** ${first.totalOps} | **Coalesced:** ${first.coalescedOps} | **Delivered:** ${first.deliveredOps} | **Dropped Attempts:** ${first.droppedOps} | **Duplicates:** ${first.duplicateDeliveries}`,
    '',
    '| Strategy | Conflicts Detected | Lost Updates | Replicas Converged |',
    '| --- | ---: | ---: | :---: |',
  ];

  for (const report of reports) {
    lines.push(
      `| \`${report.strategy}\` | ${report.conflictsDetected} | ${report.lostUpdates} | ${report.replicasConverged ? 'Yes' : 'No'} |`,
    );
  }

  return lines.join('\n');
}

/**
 * Formats a single `SimulationReport` or a comparison array as human-readable Markdown.
 */
export function formatSimulationMarkdown(
  report: SimulationReport | readonly SimulationReport[],
): string {
  if (Array.isArray(report)) {
    return formatComparisonMarkdown(report);
  }
  return formatSingleMarkdown(report as SimulationReport);
}

/**
 * Formats a single `SimulationReport` or a comparison array as pretty-printed JSON.
 */
export function formatSimulationJson(
  report: SimulationReport | readonly SimulationReport[],
): string {
  return JSON.stringify(report, null, 2);
}

function formatSingleSweepMarkdown(sweep: SeedSweepReport): string {
  const lines: string[] = [
    '# Drift Sync Conflict Benchmark — Monte Carlo Sweep',
    '',
    `- **Seeds:** \`${sweep.startSeed}..${sweep.endSeed}\` (${sweep.runs} runs)`,
    `- **Strategy:** \`${sweep.strategy}\``,
    `- **Mean Lost Updates:** ${sweep.meanLostUpdates.toFixed(2)}`,
    `- **Max Lost Updates:** ${sweep.maxLostUpdates}`,
    `- **Mean Conflicts Detected:** ${sweep.meanConflicts.toFixed(2)}`,
    `- **Convergence Rate:** ${(sweep.convergenceRate * 100).toFixed(1)}% (${sweep.convergenceRate.toFixed(2)})`,
    '',
    '| Seed | Total Ops | Delivered | Dropped | Duplicates | Conflicts | Lost Updates | Converged |',
    '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |',
  ];

  for (const run of sweep.runSummaries) {
    lines.push(
      `| \`${run.seed}\` | ${run.totalOps} | ${run.deliveredOps} | ${run.droppedOps} | ${run.duplicateDeliveries} | ${run.conflictsDetected} | ${run.lostUpdates} | ${run.replicasConverged ? 'Yes' : 'No'} |`,
    );
  }

  return lines.join('\n');
}

function formatMultiSweepMarkdown(sweeps: readonly SeedSweepReport[]): string {
  if (sweeps.length === 0) {
    return '# Drift Sync Conflict Benchmark — Monte Carlo Sweep Comparison\n\nNo sweep results.';
  }

  const first = sweeps[0];
  if (!first) {
    return '# Drift Sync Conflict Benchmark — Monte Carlo Sweep Comparison\n\nNo sweep results.';
  }

  const lines: string[] = [
    '# Drift Sync Conflict Benchmark — Monte Carlo Sweep Comparison',
    '',
    `- **Seeds:** \`${first.startSeed}..${first.endSeed}\` (${first.runs} runs)`,
    '',
    '| Strategy | Mean Lost Updates | Max Lost Updates | Mean Conflicts | Convergence Rate |',
    '| --- | ---: | ---: | ---: | ---: |',
  ];

  for (const sweep of sweeps) {
    lines.push(
      `| \`${sweep.strategy}\` | ${sweep.meanLostUpdates.toFixed(2)} | ${sweep.maxLostUpdates} | ${sweep.meanConflicts.toFixed(2)} | ${(sweep.convergenceRate * 100).toFixed(1)}% |`,
    );
  }

  return lines.join('\n');
}

/**
 * Formats a single `SeedSweepReport` or a strategy-comparison sweep array as Markdown.
 */
export function formatSweepMarkdown(
  sweep: SeedSweepReport | readonly SeedSweepReport[],
): string {
  if (Array.isArray(sweep)) {
    return formatMultiSweepMarkdown(sweep);
  }
  return formatSingleSweepMarkdown(sweep as SeedSweepReport);
}

/**
 * Formats a single `SeedSweepReport` or a strategy-comparison sweep array as pretty-printed JSON.
 */
export function formatSweepJson(
  sweep: SeedSweepReport | readonly SeedSweepReport[],
): string {
  return JSON.stringify(sweep, null, 2);
}
