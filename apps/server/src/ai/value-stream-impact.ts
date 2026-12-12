// What a draft change proposal does to the value streams (#399, owner's decision of 2026-12-12):
// processes are shared across value streams (`stage` is per stream; `triggers`, `notTriggers` and
// step links are global), so a draft made for one stream can change others. For every value stream
// a changed process stands on, before or after, the maturity score of #396 before and after and
// the follow-ups and hand-off hints that appear or disappear there. Pure and deterministic: two
// compiles in, the same list out (streams in their order, the report's first; edges by key).

import {
  VALUE_STREAM_DRAFT_LIMITS,
  type ValueStreamImpact,
  type ValueStreamImpactFollowUp,
  type ValueStreamImpactHint,
} from "@c4visual/api-contract";
import type { CompileResult } from "@c4visual/engine";
import {
  compareElementKeys,
  type EditOperation,
  handOffHintsOnStream,
  type ProcessHandOffs,
  type ProcessKey,
  processHandOffs,
  type ValueStreamKey,
  valueStreamMaturities,
  valueStreamsInOrder,
} from "@c4visual/model";

/** The processes an operation changes: its `process`, and a follow-up's other end. */
export function changedProcesses(operations: readonly EditOperation[]): ProcessKey[] {
  const keys = new Set<ProcessKey>();
  for (const operation of operations) {
    const record = operation as unknown as Record<string, unknown>;
    for (const field of ["process", "followUp"]) {
      const value = record[field];
      if (typeof value === "string" && value.startsWith("process:")) keys.add(value as ProcessKey);
    }
  }
  return [...keys].sort(compareElementKeys);
}

/** The value streams an operation names itself (`addStage`, `setProcessStage`). */
function namedStreams(operations: readonly EditOperation[]): ValueStreamKey[] {
  return operations.flatMap((operation) =>
    operation.op === "addStage" || operation.op === "setProcessStage"
      ? [operation.valueStream as ValueStreamKey]
      : [],
  );
}

interface Side {
  readonly handOffs: Readonly<Record<ProcessKey, ProcessHandOffs>>;
  readonly scores: ReadonlyMap<string, number | null>;
}

function sideOf(compile: CompileResult): Side {
  return {
    handOffs: processHandOffs(compile.model),
    scores: new Map(
      valueStreamMaturities(compile.model, compile).map((maturity) => [
        maturity.valueStream,
        maturity.assessable ? maturity.score : null,
      ]),
    ),
  };
}

/** The processes placed on `stream` on one side. */
function placedOn(side: Side, stream: ValueStreamKey): ProcessKey[] {
  return (Object.keys(side.handOffs) as ProcessKey[]).filter((process) =>
    side.handOffs[process]?.places.some((place) => place.valueStream === stream),
  );
}

function edgeKey(edge: { readonly from: string; readonly to: string }): string {
  return `${edge.from}\u0000${edge.to}`;
}

function compareEdges(
  a: { readonly from: string; readonly to: string },
  b: { readonly from: string; readonly to: string },
): number {
  return (
    compareElementKeys(a.from as ProcessKey, b.from as ProcessKey) ||
    compareElementKeys(a.to as ProcessKey, b.to as ProcessKey)
  );
}

/** What is in `after` and not in `before` (added) and the other way round (removed), bounded. */
function difference<T extends { readonly from: string; readonly to: string }>(
  before: readonly T[],
  after: readonly T[],
): { added: T[]; removed: T[]; cut: number } {
  const had = new Set(before.map(edgeKey));
  const has = new Set(after.map(edgeKey));
  const added = after.filter((edge) => !had.has(edgeKey(edge))).sort(compareEdges);
  const removed = before.filter((edge) => !has.has(edgeKey(edge))).sort(compareEdges);
  const limit = VALUE_STREAM_DRAFT_LIMITS.impactEdges;
  return {
    added: added.slice(0, limit),
    removed: removed.slice(0, limit),
    cut: Math.max(0, added.length - limit) + Math.max(0, removed.length - limit),
  };
}

/** The follow-ups of the processes on `stream` (each from a process placed there). */
function followUpsOn(side: Side, stream: ValueStreamKey): ValueStreamImpactFollowUp[] {
  return placedOn(side, stream).flatMap((from) =>
    (side.handOffs[from]?.followUps ?? []).map((to) => ({ from, to })),
  );
}

/** The open hand-off hints on `stream` (`handOffHintsOnStream`). */
function hintsOn(side: Side, stream: ValueStreamKey): ValueStreamImpactHint[] {
  return placedOn(side, stream).flatMap((from) =>
    handOffHintsOnStream(side.handOffs, from, stream).map((hint) => ({
      from,
      to: hint.process,
      data: [...hint.data],
    })),
  );
}

/**
 * The impact of the operations planned from `before` to `after` on every value stream a changed
 * process stands on (before or after) or an operation names, `primary` (the report's stream)
 * first, then in the value streams' order. A stream whose score, follow-ups and hints all stay is
 * still listed when a changed process stands on it: the reviewer sees that it was considered.
 */
export function valueStreamImpact(
  before: CompileResult,
  after: CompileResult,
  primary: ValueStreamKey,
  operations: readonly EditOperation[],
): ValueStreamImpact[] {
  const old = sideOf(before);
  const now = sideOf(after);
  const streams = new Set<string>([primary, ...namedStreams(operations)]);
  for (const process of changedProcesses(operations)) {
    for (const side of [old, now])
      for (const place of side.handOffs[process]?.places ?? []) streams.add(place.valueStream);
  }
  const order = valueStreamsInOrder(after.model).map((entry) => entry.valueStream.key as string);
  const ordered = [
    primary,
    ...order.filter((key) => key !== primary && streams.has(key)),
  ] as ValueStreamKey[];
  return ordered
    .filter((stream) => now.scores.has(stream) || old.scores.has(stream))
    .map((stream) => ({
      valueStream: stream,
      primary: stream === primary,
      before: old.scores.get(stream) ?? null,
      after: now.scores.get(stream) ?? null,
      followUps: difference(followUpsOn(old, stream), followUpsOn(now, stream)),
      hints: difference(hintsOn(old, stream), hintsOn(now, stream)),
    }));
}
