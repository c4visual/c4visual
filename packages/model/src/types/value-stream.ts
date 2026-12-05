import type { ValueStreamKey } from "../keys";
import type { ElementBase } from "./common";

/**
 * `valueStream` (spec §13, spec 1.3, ADR-0043): an end-to-end flow of the company, such as
 * Order-to-Cash, cut into ordered stages. Key `valueStream:<id>`. Declared only in catalog files
 * (C4V-FILE-002 elsewhere), never `local`; its stages are elements of their own with a `parent`.
 */
export interface ValueStream extends ElementBase<"valueStream", "valueStream"> {}

/**
 * `stage` inside a value stream (spec 1.3): key `stage:<stream>.<stage>`. The written order is the
 * stage order: `order` is the stage's position among its stream's stages (0 first), so reordering
 * stages is a change of the stage, not only of its provenance.
 */
export interface Stage extends ElementBase<"stage", "stage"> {
  /** The value stream. */
  readonly parent: ValueStreamKey;
  /** Position in the value stream's written order, from 0. */
  readonly order: number;
}
