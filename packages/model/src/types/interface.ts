import type { DataKey, LandscapeKey, OrgKey } from "../keys";
import type { ElementBase } from "./common";
import type { Trigger } from "./values";

/**
 * `interface` (Schnittstelle, spec §9): data exchange between two elements. Key
 * `interface:<id>`, or `interface:<department>.<id>` when `local`.
 */
export interface Interface extends ElementBase<"interface", "interface"> {
  /** System, module, container, component, asset or actor. */
  readonly source: LandscapeKey;
  readonly target: LandscapeKey;
  /** Declared with `<->`: data flows both ways. */
  readonly bidirectional: boolean;
  /** Open set, see `KNOWN_INTERFACE_PROTOCOLS`. `manual`: a person moves the data. */
  readonly protocol?: string;
  /** Open set, see `KNOWN_DATA_FORMATS`. */
  readonly format?: string;
  readonly trigger?: Trigger;
  /** Integration system the data passes through without changing hands. */
  readonly middleware?: LandscapeKey;
  /** Master data, attribute groups or transaction data (C4V-IF-001 when empty). */
  readonly carries: readonly DataKey[];
  /** Accountable department. Defaults to the declaring one when `local`. */
  readonly owner?: OrgKey;
}
