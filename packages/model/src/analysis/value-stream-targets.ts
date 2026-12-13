// The targets of value streams (spec 1.4, ADR-0043 update 2026-12-12): which systems or system
// categories a stage's steps should run in (`expects`), which they should not (`avoids`), and how a
// step's system fits. C4V-VS-010 and the maturity score's „Zielbild“ dimension read them here.
// Pure and deterministic: every list keeps the written order, each entry once.

import type { LandscapeKey, StageKey, ValueStreamKey } from "../keys";
import type { CompanyModel } from "../model";
import type { Stage, ValueStream, ValueStreamTarget } from "../types/value-stream";
import type { OrderedValueStream } from "./process-handoffs";
import { systemOf } from "./system-of";

/** The target that holds on one stage: its own `expects`, else its stream's; both `avoids`. */
export interface StageTarget {
  readonly valueStream: ValueStreamKey;
  readonly stage: StageKey;
  /** The stage's `expects category`, or its stream's when the stage expects nothing. */
  readonly expectsCategories: readonly string[];
  /** The stage's `expects system`, or its stream's when the stage expects nothing. */
  readonly expectsSystems: readonly LandscapeKey[];
  /** The stream's `avoids category`, then the stage's, each once. */
  readonly avoidsCategories: readonly string[];
  /** The stream's `avoids system`, then the stage's, each once. */
  readonly avoidsSystems: readonly LandscapeKey[];
  /** The stream's guidelines, then the stage's. */
  readonly guidelines: readonly string[];
}

/**
 * How a step's system fits the target of its stage:
 * - `avoided`: the system, or its category, is avoided (on the stage or its stream);
 * - `outside`: the stage expects systems or categories and the system is none of them, nor of one;
 * - `local`: expected (or nothing is expected), but the system is `local` (shadow IT);
 * - `expected`: the system, or its category, is expected;
 * - `free`: nothing is expected and nothing avoided matches.
 * Only `expected` and `free` are hits of the „Zielbild“ dimension; C4V-VS-010 reports `avoided`
 * and `outside`.
 */
export type TargetFit = "avoided" | "outside" | "local" | "expected" | "free";

/** What `targetFit` found for one step's system. */
export interface TargetFitResult {
  readonly fit: TargetFit;
  /** The step's system, modules collapsed to their system (`systemOf`). */
  readonly system: LandscapeKey;
  /**
   * `avoided`: the avoided entries the system matches, its key first, then its category;
   * otherwise empty.
   */
  readonly avoidedSystems: readonly LandscapeKey[];
  readonly avoidedCategories: readonly string[];
}

/** True when a value stream or a stage declares `expects` or `avoids` (guidelines do not count). */
export function declaresTarget(target: ValueStreamTarget): boolean {
  return (
    target.expectsCategories.length > 0 ||
    target.expectsSystems.length > 0 ||
    target.avoidsCategories.length > 0 ||
    target.avoidsSystems.length > 0
  );
}

/** True when the stream or one of its stages declares `expects` or `avoids`. */
export function valueStreamHasTarget(stream: OrderedValueStream): boolean {
  return declaresTarget(stream.valueStream) || stream.stages.some(declaresTarget);
}

/**
 * The target on `stage` of `stream`: the stage's `expects` replaces the stream's when the stage
 * expects anything (categories or systems); `avoids` and the guidelines add up, the stream's
 * first.
 */
export function stageTarget(stream: ValueStream, stage: Stage): StageTarget {
  const own = stage.expectsCategories.length > 0 || stage.expectsSystems.length > 0;
  return {
    valueStream: stream.key,
    stage: stage.key,
    expectsCategories: own ? stage.expectsCategories : stream.expectsCategories,
    expectsSystems: own ? stage.expectsSystems : stream.expectsSystems,
    avoidsCategories: unique([...stream.avoidsCategories, ...stage.avoidsCategories]),
    avoidsSystems: unique([...stream.avoidsSystems, ...stage.avoidsSystems]),
    guidelines: unique([...stream.guidelines, ...stage.guidelines]),
  };
}

/**
 * How the system `key` (a step's `system`; a module counts as its system) fits `target`, or
 * `undefined` when the key does not resolve (a REF error). Avoided wins over expected: a system
 * expected by name but of an avoided category is `avoided`.
 */
export function targetFit(
  model: CompanyModel,
  target: StageTarget,
  key: LandscapeKey,
): TargetFitResult | undefined {
  if (model.elements[key] === undefined) return undefined;
  const system = systemOf(model, key);
  const element = model.elements[system];
  if (element === undefined) return undefined;
  const category = element.kind === "system" ? element.category : undefined;
  const avoidedSystems = target.avoidsSystems.filter((entry) => entry === system);
  const avoidedCategories =
    category === undefined ? [] : target.avoidsCategories.filter((entry) => entry === category);
  const none = { avoidedSystems: [], avoidedCategories: [] };
  if (avoidedSystems.length > 0 || avoidedCategories.length > 0) {
    return { fit: "avoided", system, avoidedSystems, avoidedCategories };
  }
  const expects = target.expectsCategories.length > 0 || target.expectsSystems.length > 0;
  const expected =
    target.expectsSystems.includes(system) ||
    (category !== undefined && target.expectsCategories.includes(category));
  if (expects && !expected) return { fit: "outside", system, ...none };
  if (element.provenance.local === true) return { fit: "local", system, ...none };
  return { fit: expected ? "expected" : "free", system, ...none };
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}
