import type { CapabilityKey, LandscapeKey, OrgKey } from "../keys";
import type { Provenance } from "../source";
import type { CommonAttributes, ElementBase, Usage } from "./common";
import type { AssetKind, IsaLevel } from "./values";

/**
 * `actor` (spec §6): an external person or organization (customer, supplier, carrier).
 * Key `element:<id>`.
 */
export interface Actor extends ElementBase<"actor", "element"> {
  readonly uses: readonly Usage[];
}

/**
 * `system` (spec §7). Key `element:<id>`, or `element:<department>.<id>` when declared `local`.
 * Its parts (modules, containers, components) are elements of their own with a `parent`.
 */
export interface System extends ElementBase<"system", "element"> {
  /** Open set, see `KNOWN_SYSTEM_CATEGORIES`. */
  readonly category?: string;
  readonly vendor?: string;
  /** Accountable department. Defaults to the declaring department for `local` systems. */
  readonly owner?: OrgKey;
  /** Declared, or the default for the category (`defaultSystemLevel`). */
  readonly level: IsaLevel;
  readonly sites: readonly OrgKey[];
  readonly supports: readonly CapabilityKey[];
  /** Operated by a third party; no owner required. */
  readonly external: boolean;
  /** `->` statements relating the system's own parts, in source order. */
  readonly relationships: readonly Relationship[];
}

/** A functional part of a system (FiBu, PPS), the way KeyUsers think. Key `element:erp.pps`. */
export interface Module extends ElementBase<"module", "element"> {
  /** The system. */
  readonly parent: LandscapeKey;
  readonly supports: readonly CapabilityKey[];
}

/** A technical part of a system (C4 level 2). Key `element:erp.app`. */
export interface Container extends ElementBase<"container", "element"> {
  /** The system. */
  readonly parent: LandscapeKey;
  readonly technology?: string;
}

/** A technical part of a container (C4 level 3). Key `element:erp.app.api`. */
export interface Component extends ElementBase<"component", "element"> {
  /** The container. */
  readonly parent: LandscapeKey;
  readonly technology?: string;
}

/**
 * `<part> -> <part> "label"` inside a system block: technical internals. Integration between
 * systems is always an `Interface`.
 */
export interface Relationship extends CommonAttributes {
  readonly source: LandscapeKey;
  readonly target: LandscapeKey;
  readonly label?: string;
  readonly technology?: string;
  readonly provenance: Provenance;
}

/** `zone` (spec §11): a network/security zone (IEC 62443) at a site. Key `element:<id>`. */
export interface Zone extends ElementBase<"zone", "element"> {
  readonly site?: OrgKey;
  /** The highest ISA-95 level inside the zone. */
  readonly level?: IsaLevel;
}

/** `asset` (spec §11): shop-floor equipment. Key `element:<id>`. */
export interface Asset extends ElementBase<"asset", "element"> {
  /** The DSL `kind` statement (`kind` itself is the element discriminator). */
  readonly assetKind?: AssetKind;
  readonly zone?: LandscapeKey;
  /** Declared, or the default for the kind (`defaultAssetLevel`). */
  readonly level?: IsaLevel;
  readonly vendor?: string;
}

/** Elements of namespace `element`. */
export type LandscapeElement = Actor | System | Module | Container | Component | Zone | Asset;
