import type { LandscapeKey, ValueStreamKey } from "../keys";
import type { ElementBase } from "./common";

/**
 * The target of a value stream or a stage (spec 1.4, ADR-0043 update 2026-12-12): the systems and
 * system categories its steps should run in (`expects`), those they should not (`avoids`), and
 * free-text guidelines for readers and the AI (`guideline`, never measured). Each list in written
 * order, each entry once; repeated lines add up. A stage's `expects` (categories and systems
 * together) replaces its stream's for that stage; `avoids` adds up (`stageTarget`).
 */
export interface ValueStreamTarget {
  /** `expects category`: the system categories (`category` of a system), as written. */
  readonly expectsCategories: readonly string[];
  /** `expects system`: the systems. */
  readonly expectsSystems: readonly LandscapeKey[];
  /** `avoids category`: the system categories. */
  readonly avoidsCategories: readonly string[];
  /** `avoids system`: the systems. */
  readonly avoidsSystems: readonly LandscapeKey[];
  /** `guideline`: the texts, in written order. */
  readonly guidelines: readonly string[];
}

/**
 * `valueStream` (spec §13, spec 1.3, ADR-0043): an end-to-end flow of the company, such as
 * Order-to-Cash, cut into ordered stages. Key `valueStream:<id>`. Declared only in catalog files
 * (C4V-FILE-002 elsewhere), never `local`; its stages are elements of their own with a `parent`.
 */
export interface ValueStream extends ElementBase<"valueStream", "valueStream">, ValueStreamTarget {}

/**
 * `stage` inside a value stream (spec 1.3): key `stage:<stream>.<stage>`. The written order is the
 * stage order: `order` is the stage's position among its stream's stages (0 first), so reordering
 * stages is a change of the stage, not only of its provenance.
 */
export interface Stage extends ElementBase<"stage", "stage">, ValueStreamTarget {
  /** The value stream. */
  readonly parent: ValueStreamKey;
  /** Position in the value stream's written order, from 0. */
  readonly order: number;
}
