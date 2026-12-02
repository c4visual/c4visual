import type { DataKey, FieldKey, MeasureKey, OrgKey } from "../keys";
import type { ElementBase } from "./common";
import type {
  FilterOperator,
  MeasureAggregation,
  MeasureDirection,
  OverTimeAggregation,
} from "./values";

/**
 * A field path (spec 1.1, ADR-0040 §4): the keys of its fields in order, from the start field to
 * the field it ends at, one per `->` hop (`time rechnung.kunde -> branche` →
 * `["field:rechnung.kunde", "field:kunde.branche"]`). The header segment of a line's
 * `<line>.<header> -> <field>` names no field and is left out: it is the same path as
 * `<header>.<field>`. Never empty. A segment that names nothing (C4V-REF-001) stays as a key no
 * element has (`field:<text>`); `fieldPathReach` reads a path that resolves.
 */
export type DataPath = readonly FieldKey[];

/**
 * A `where` filter of a measure (spec 1.1): the path to a `code` or `boolean` field, `in` or
 * `notIn` (`not in`) a list of values as written (codes, or `true` and `false`). Repeated filters
 * are ANDed.
 */
export interface MeasureFilter {
  readonly path: DataPath;
  readonly operator: FilterOperator;
  /** The values in source order, as written (without quotes). */
  readonly values: readonly string[];
}

/** An arithmetic operator of a `formula` (spec 1.1). */
export type FormulaOperator = "+" | "-" | "*" | "/";

/**
 * A `formula` (spec 1.1, ADR-0040 §5) as plain data: a number as written (`{ number: "90" }`, an
 * integer or a decimal with a point), a measure (`{ measure: "measure:nettoumsatz" }`), or an
 * operation: operands joined by operators of one precedence level, `operators[i]` between
 * `operands[i]` and `operands[i + 1]` (`a + b - c` is one operation). `*` and `/` bind before
 * `+` and `-`, so `a + b * c` is `a` plus the operation `b * c`; written parentheses become a
 * nested operation (`(a + b) * c`), and parentheses around a single operand or a whole formula
 * leave no trace. A measure that names nothing (C4V-REF-001) stays as `measure:<text>`, a key no
 * element has. The data nests only as deep as the written parentheses, at most 32 levels
 * (C4V-SYN-007), so a hostile file cannot make it deep.
 */
export type MeasureFormula =
  | { readonly number: string }
  | { readonly measure: MeasureKey }
  | {
      readonly operands: readonly MeasureFormula[];
      readonly operators: readonly FormulaOperator[];
    };

/**
 * `measure` (spec §12, spec 1.1): a KPI (Kennzahl) declared in a department block. Key
 * `measure:<id>` (measure ids are global, as process ids); never `local`, never in the catalog
 * (ADR-0040). Only the display name is required: `description` is its definition (C4V-KPI-001
 * asks for one).
 */
export interface Measure extends ElementBase<"measure", "measure"> {
  /** The declaring department: the owner of the measure. */
  readonly department: OrgKey;
  /** The unit of the result (`unit "EUR"`), as written. */
  readonly unit?: string;
  /** Which way the number gets better. */
  readonly direction?: MeasureDirection;
  /**
   * The `target` statement as free text (`target "≥ 95 %"`), never checked against data. Not
   * named `target`: in the diff that name is an interface's endpoint reference (`diff.ts`).
   */
  readonly targetValue?: string;
  /** Other names the business uses, in source order (C4V-KPI-008 compares them too). */
  readonly aliases: readonly string[];
  /** Pitfalls of reading the number (`caveat`), in source order. */
  readonly caveats: readonly string[];
  /** Example questions the measure answers (`question`), in source order. */
  readonly questions: readonly string[];
  /**
   * The data the measure is computed from (`from`): a field (`field:rechnungsposition.nettowert`),
   * or a whole transactionData or masterData (`data:kundenauftrag`, for `count` and `distinct`).
   * A text that names nothing (C4V-REF-001) stays as `data:<text>`, a key no element has. Absent,
   * and no `formula` either: the measure is linked to no data yet (C4V-KPI-002).
   */
  readonly from?: FieldKey | DataKey;
  /** How the records are aggregated (`aggregation`); absent when not written or unknown. */
  readonly aggregation?: MeasureAggregation;
  /**
   * The time field the measure is reported over, a field path ending at it: `time` as written,
   * else, in a compiled model, the only date field (`date`, `datetime`) of its transactionData
   * (`withMeasureTimes`). Absent when neither names one (C4V-KPI-007).
   */
  readonly time?: DataPath;
  /** How the measure is aggregated over time (`overTime`); absent when not written or unknown. */
  readonly overTime?: OverTimeAggregation;
  /** The breakdowns (`by`), field paths in source order. */
  readonly by: readonly DataPath[];
  /** The filters (`where`), in source order; they are ANDed. */
  readonly where: readonly MeasureFilter[];
  /**
   * The field that holds the result's unit row by row (`unit <path>`), a field path; absent with
   * a literal `unit` or none. At most one of `unit` and `unitPath` is present.
   */
  readonly unitPath?: DataPath;
  /**
   * The arithmetic over other measures the measure is computed from (`formula`); absent without
   * one. A formula measure takes its data from its operands: with `from` too it is C4V-KPI-014,
   * a cycle through its operands C4V-KPI-005.
   */
  readonly formula?: MeasureFormula;
}
