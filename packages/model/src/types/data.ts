import type { DataKey, FieldKey, LandscapeKey, OrgKey } from "../keys";
import type { ElementBase } from "./common";
import type { FieldType, SnapshotKind } from "./values";

/**
 * The statements that describe one attribute group (spec §8, ADR-0005): on a `group`, or at
 * object level for the implicit group of a `masterData` without groups.
 */
export interface GroupFields {
  /**
   * `leading` systems or modules. Exactly one is valid: none is C4V-MD-001, more than one is
   * C4V-MD-002, so the model keeps every statement.
   */
  readonly leadingSystems: readonly LandscapeKey[];
  /** `maintainedBy`: departments that enter and maintain the data (Pflegeverantwortung). */
  readonly maintainedBy: readonly OrgKey[];
  /** `consumers`: systems, modules, containers or assets that use the data. */
  readonly consumers: readonly LandscapeKey[];
  /** `attributes`: informal field list for documentation and search. */
  readonly attributes: readonly string[];
}

/**
 * `masterData` (Stammdaten, spec §8). Key `data:<id>`, or `data:<department>.<id>` when `local`.
 * Explicit groups are `AttributeGroup` elements with this object as `parent`. Without groups the
 * object-level `GroupFields` describe one implicit group addressed by the object's own key;
 * object-level `leadingSystems`/`maintainedBy` next to groups is C4V-MD-005. Object-level
 * `consumers` mean "consumes at least one group".
 */
export interface MasterData extends ElementBase<"masterData", "data">, GroupFields {
  /** The DSL `key` statement, e.g. "Materialnummer" (`key` is the element key). */
  readonly businessKey?: string;
  /** Accountable department (Datenverantwortung). Defaults to the declaring one when `local`. */
  readonly owner?: OrgKey;
  /** Other names the business uses (`aliases`, spec 1.1), in source order. */
  readonly aliases: readonly string[];
  /** Pitfalls of reading the data (`caveat`, spec 1.1), in source order. */
  readonly caveats: readonly string[];
}

/** `group` (Sicht) of a master-data object. Key `data:material.dispo`. */
export interface AttributeGroup extends ElementBase<"attributeGroup", "data">, GroupFields {
  /** The master-data object. */
  readonly parent: DataKey;
}

/** `transactionData` (Bewegungsdaten: orders, deliveries, invoices). Key `data:<id>`. */
export interface TransactionData extends ElementBase<"transactionData", "data"> {
  /** System or module where records are created. */
  readonly origin?: LandscapeKey;
  /**
   * The grain's label (`grain "Eine Zeile je Rechnungsposition"`, spec 1.1). The grain itself is
   * the key fields (`DataField.keyField`) plus the header's, through `partOf`.
   */
  readonly grain?: string;
  /**
   * The header (`partOf rechnung`, spec 1.1): a line inherits the header's key and dimensions and
   * reaches the header's fields, never the other way. A transactionData key; may dangle after a
   * REF error, and a cycle is C4V-MD-007.
   */
  readonly partOf?: DataKey;
  /** `snapshot periodic` (spec 1.1): the records are snapshots, never summed over time. */
  readonly snapshot?: SnapshotKind;
  /** Other names the business uses (`aliases`, spec 1.1), in source order. */
  readonly aliases: readonly string[];
  /** Pitfalls of reading the data (`caveat`, spec 1.1), in source order. */
  readonly caveats: readonly string[];
}

/** Elements of namespace `data`. */
export type DataElement = MasterData | AttributeGroup | TransactionData;

/**
 * `field` (spec §8, spec 1.1): one field of a master-data object's record or of transaction data.
 * Keyed per object, `field:<object>.<field>` (`field:kunde.nummer`, a local object's
 * `field:einkauf.lieferantenbewertung.note`): a field id is unique across the object's groups
 * (C4V-ID-001), and a field keeps its key when it moves group or the object gets groups
 * (invariant 3, ADR-0040). Its own namespace, never a `DataElement`: `carries`, `reads` and
 * `writes` do not accept it (C4V-REF-002).
 */
export interface DataField extends ElementBase<"field", "field"> {
  /** The object whose record holds the field: a `masterData` or a `transactionData`. */
  readonly parent: DataKey;
  /**
   * The attribute group the field is declared in: its containment and its leading-system
   * context. Absent for a field of transaction data and of an object without groups (its
   * implicit group), and for an object-level field beside explicit groups (C4V-MD-006).
   */
  readonly group?: DataKey;
  /** Other names the business uses (`aliases`), in source order. */
  readonly aliases: readonly string[];
  /** Pitfalls of reading the field (`caveat`), in source order. */
  readonly caveats: readonly string[];
  /** What the field holds (`type`); absent when not written or outside `FIELD_TYPES`. */
  readonly type?: FieldType;
  /**
   * `true` for a key field (`key`): the key fields identify a record (several make a compound
   * key). The object's `key "…"` (`MasterData.businessKey`) stays its label (C4V-MD-009).
   */
  readonly keyField: boolean;
  /** The unit as a literal (`unit "EUR"`). */
  readonly unit?: string;
  /**
   * The field of the same record that holds the unit (`unit waehrung` → `field:rechnung.waehrung`):
   * a row-level unit. At most one of `unit` and `unitField` is present.
   */
  readonly unitField?: FieldKey;
  /** The declared code list (`value "<code>" "<label>"`), in source order; never records. */
  readonly values: readonly FieldValue[];
  /**
   * What the field references (`references`): a masterData (a dimension or a code table; the
   * field's own object makes a parent-child hierarchy) or a transactionData (a related fact).
   */
  readonly references?: DataKey;
}

/** One code of a field's code list: `value "MB" "Maschinenbau"`, or the code alone. */
export interface FieldValue {
  readonly code: string;
  readonly label?: string;
}
