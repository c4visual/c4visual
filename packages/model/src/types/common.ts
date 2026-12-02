import type { ElementKey, LandscapeKey, Namespace } from "../keys";
import type { Provenance } from "../source";

/**
 * Attributes every element block may contain (spec §5). Lists are always present (possibly
 * empty); absent scalars are omitted, never `null`.
 */
export interface CommonAttributes {
  /** Plain text; text blocks arrive with their common indentation stripped. */
  readonly description?: string;
  readonly tags: readonly string[];
  readonly url?: string;
  /**
   * Portfolio and compliance data (lifecycle, cost, criticality, …) until those become typed
   * attributes (ADR-0009). In source order. Keys are free text, so look them up with
   * `Object.hasOwn`, never with `in`.
   */
  readonly properties: Readonly<Record<string, string>>;
}

/** Fields shared by every element that has a key. */
export interface ElementBase<K extends string, N extends Namespace> extends CommonAttributes {
  /** Discriminator, see `ElementKind`. */
  readonly kind: K;
  readonly key: ElementKey<N>;
  /** The declared identifier: the last segment of the key path. */
  readonly id: string;
  /** Display name, free Unicode text. */
  readonly name: string;
  readonly provenance: Provenance;
}

/** One target of a `uses` statement (spec §12): `uses dms "Verträge ablegen"`. */
export interface Usage {
  /** System, module, container or asset. */
  readonly target: LandscapeKey;
  /** The statement's optional purpose text; it applies to every target of the statement. */
  readonly purpose?: string;
}
