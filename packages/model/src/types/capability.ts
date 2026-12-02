import type { CapabilityKey } from "../keys";
import type { ElementBase } from "./common";

/**
 * `capability` (Fähigkeit, spec §10). Ids are global even when nested, so the key is always
 * `capability:<id>`; nesting is expressed by `parent` (capability map L1 → L2 → L3).
 */
export interface Capability extends ElementBase<"capability", "capability"> {
  /** The enclosing capability; absent for top-level (L1) capabilities. */
  readonly parent?: CapabilityKey;
}
