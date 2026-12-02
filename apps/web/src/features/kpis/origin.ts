/**
 * „Woher kommt die Zahl?“ on the KPI page: the hops of a KPI's
 * origin chain, field → leading system → the steps that write it → the reports that show it. The
 * chain is the derived business model's (`SemanticMeasure.origin`, ADR-0040 §7):
 * this module arranges it for the page and decides nothing about the data (no React).
 *
 * On a ref that declares physical tables the chain goes
 * on to the column, between the writing steps and the reports: „Gespeichert in“ (the source
 * columns that store the KPI's field, the leading or origin system first) and „Im DWH“ (the DWH
 * columns, each with the source columns it is loaded from, the interfaces that carry the loads on
 * its way and the caveats of its table and column). Both read the physical layer
 * (`SemanticPhysical`) and the loads (`tableLoads`); a KPI that counts
 * whole records reads the tables that store its data instead of columns.
 */
import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type Diagnostic,
  type ElementKey,
  type FieldKey,
  type InterfaceKey,
  type LandscapeKey,
  type MeasureKey,
  type MeasurePhysicalOrigin,
  type ReportKey,
  type SchemaKey,
  type SemanticMeasure,
  type SemanticPhysical,
  systemOf,
  type TableLineage,
  type TableLoad,
  type Trigger,
  tableLoads,
  tableSystem,
  type WritingStep,
} from "@c4visual/model";

/** One row of the chain, in the order the page shows them. */
export type OriginHop =
  /** The field the KPI aggregates (or, for `count`/`distinct` of whole records, the data). */
  | {
      readonly kind: "field";
      readonly field?: FieldKey;
      readonly data?: DataKey;
      /** The attribute group of master data, when it is not the object itself. */
      readonly group?: DataKey;
    }
  /**
   * The system the number comes from: the group's leading systems (master data, `leading`) or
   * where the records are created (transaction data, `origin`). Empty when none is declared.
   */
  | {
      readonly kind: "system";
      readonly role: "leading" | "origin";
      readonly systems: readonly LandscapeKey[];
    }
  /** The process steps that write the data (or its header), by process, then step order. */
  | {
      readonly kind: "steps";
      readonly steps: readonly WritingStep[];
      /** The KPI's data: a step may write its header instead (`WritingStep.data`). */
      readonly data: DataKey;
    }
  /**
   * „Gespeichert in“: the source columns that store the KPI's field (for a count of whole records
   * the source tables that store its data), the leading or origin system first.
   */
  | { readonly kind: "stored"; readonly places: readonly PhysicalPlace[] }
  /** „Im DWH“: the DWH columns (or tables) that store it, each with how it is loaded. */
  | { readonly kind: "dwh"; readonly places: readonly DwhPlace[] }
  /** A formula's KPIs: each has its own chain on its page. */
  | { readonly kind: "operands"; readonly measures: readonly MeasureKey[] }
  /** The reports that show the KPI, by key. */
  | { readonly kind: "reports"; readonly reports: readonly ReportKey[] };

/** A column (or a whole table) of the physical layer and where it lies. */
export interface PhysicalPlace {
  /** The column; absent when the place is a whole table (a KPI that counts records). */
  readonly column?: SchemaKey;
  readonly table: SchemaKey;
  /** The table's system at system level (`tableSystem`); absent if none resolves. */
  readonly system?: LandscapeKey;
  /** The container the table's schema names, when that is not the system itself. */
  readonly container?: LandscapeKey;
}

/** An interface that carries a load on a DWH place's way, with its rhythm. */
export interface PlaceInterface {
  readonly interface: InterfaceKey;
  readonly trigger?: Trigger;
}

/** A DWH column (or table) and how it is loaded. */
export interface DwhPlace extends PhysicalPlace {
  /** The source columns (or tables) its value is loaded from, by key. */
  readonly from: readonly PhysicalPlace[];
  /** The interfaces that carry the loads between systems on its way, by key. */
  readonly interfaces: readonly PlaceInterface[];
  /** A load between systems on its way carries data no interface brings (C4V-SRC-005). */
  readonly withoutInterface: boolean;
  /** The caveats of its table, then of its column, as written. */
  readonly caveats: readonly string[];
}

export interface OriginChain {
  /** `data`: the KPI names its data; `formula`: it is computed from KPIs; `none`: neither yet. */
  readonly linked: "data" | "formula" | "none";
  readonly hops: readonly OriginHop[];
  /**
   * The findings on the chain's field, data, attribute group and reports (a KPI's own findings
   * are the page's „Befunde“), in the order of `diagnostics`.
   */
  readonly findings: readonly Diagnostic[];
}

/**
 * The origin chain of one measure of the derived model. With `physical` (the model's
 * `SemanticPhysical`) and a model that declares a table, a KPI on data also reads „Gespeichert
 * in“ and „Im DWH“.
 */
export function originChain(
  model: CompanyModel,
  measure: SemanticMeasure,
  diagnostics: readonly Diagnostic[],
  physical?: SemanticPhysical,
): OriginChain {
  const { origin } = measure;
  const reports: OriginHop = { kind: "reports", reports: origin.reports };
  const element = model.elements[measure.measure];
  const formula = element?.kind === "measure" && element.formula !== undefined;
  let linked: OriginChain["linked"] = "none";
  const hops: OriginHop[] = [];
  if (origin.data !== undefined) {
    linked = "data";
    const masterData = model.elements[origin.data]?.kind === "masterData";
    hops.push({
      kind: "field",
      ...(origin.field === undefined ? {} : { field: origin.field }),
      data: origin.data,
      ...(origin.group === undefined || origin.group === origin.data
        ? {}
        : { group: origin.group }),
    });
    hops.push(
      masterData
        ? { kind: "system", role: "leading", systems: origin.leading }
        : {
            kind: "system",
            role: "origin",
            systems: origin.origin === undefined ? [] : [origin.origin],
          },
    );
    hops.push({ kind: "steps", steps: origin.writtenBy, data: origin.data });
    const stored = physical?.measures.find((entry) => entry.measure === measure.measure);
    if (physical !== undefined && physical.tables.length > 0 && stored !== undefined) {
      hops.push(...physicalHops(model, physical, stored));
    }
  } else if (formula) {
    linked = "formula";
    hops.push({ kind: "operands", measures: measure.operands });
  }
  hops.push(reports);
  const targets = new Set<ElementKey>(origin.reports);
  for (const key of [origin.field, origin.data, origin.group])
    if (key !== undefined) targets.add(key);
  const findings = diagnostics.filter(
    (diagnostic) => diagnostic.target !== undefined && targets.has(diagnostic.target),
  );
  return { linked, hops, findings };
}

// ---------------------------------------------------------------------------------------------
// Down to the column

/** The most columns or tables one DWH place's way visits (the model caps its own walks). */
const MAX_WAY = 256;

/** „Gespeichert in“ and „Im DWH“ of a measure's physical origin. */
function physicalHops(
  model: CompanyModel,
  physical: SemanticPhysical,
  origin: MeasurePhysicalOrigin,
): OriginHop[] {
  const loads = new Map<string, TableLoad>(
    tableLoads(model).map((load) => [`${load.table} ${load.from}`, load]),
  );
  const tables = new Map(physical.tables.map((entry) => [entry.table, entry]));
  if (origin.field !== undefined) {
    const lineage = new Map(physical.columns.map((entry) => [entry.column, entry]));
    return [
      {
        kind: "stored",
        places: origin.sourceColumns.map((column) => placeOf(model, column.table, column.column)),
      },
      {
        kind: "dwh",
        places: origin.dwhColumns.map((column) => {
          // The column's way back: each column it is loaded from, as far as those are DWH columns.
          const edges: [SchemaKey, SchemaKey][] = [];
          const seen = new Set<SchemaKey>([column.column]);
          const queue: SchemaKey[] = [column.column];
          for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
            const step = lineage.get(next);
            if (step === undefined) continue;
            for (const source of step.sources) {
              const from = model.elements[source];
              if (from?.kind !== "column") continue;
              edges.push(...loadsBetween(tables, step.table, from.parent));
              if (!seen.has(source) && seen.size < MAX_WAY) {
                seen.add(source);
                queue.push(source);
              }
            }
          }
          const from = (lineage.get(column.column)?.origins ?? []).flatMap((key) => {
            const element = model.elements[key];
            return element?.kind === "column" ? [placeOf(model, element.parent, key)] : [];
          });
          return dwhPlace(model, placeOf(model, column.table, column.column), from, edges, loads);
        }),
      },
    ];
  }
  return [
    { kind: "stored", places: origin.sourceTables.map((table) => placeOf(model, table.table)) },
    {
      kind: "dwh",
      places: origin.dwhTables.map((table) => {
        const way = [table.table, ...(tables.get(table.table)?.sources ?? [])].slice(0, MAX_WAY);
        const edges = way.flatMap((into) =>
          (tables.get(into)?.loadsFrom ?? []).map((from): [SchemaKey, SchemaKey] => [into, from]),
        );
        const from = way
          .slice(1)
          .filter((key) => tables.get(key)?.role === "source")
          .map((key) => placeOf(model, key));
        return dwhPlace(model, placeOf(model, table.table), from, edges, loads);
      }),
    },
  ];
}

/**
 * The direct loads (loading table, source table) on the way from `into` to `source`. A column's
 * lineage names the columns of the nearest tables that store its field (`loadLevels`: the fewest
 * loads), so a table between that stores none (a staging table) is skipped and `source` may lie
 * several loads away. The way is that shortest one, found breadth-first over `loadsFrom` (each
 * table's loads in key order, so of equally short ways the first by key); a longer or alternative
 * way is not the lineage's and never counts. A direct load is the way itself; without a way
 * (bounded by `MAX_WAY`), the pair.
 */
function loadsBetween(
  tables: ReadonlyMap<SchemaKey, TableLineage>,
  into: SchemaKey,
  source: SchemaKey,
): [SchemaKey, SchemaKey][] {
  const via = new Map<SchemaKey, SchemaKey>([[into, into]]);
  const queue: SchemaKey[] = [into];
  for (let table = queue.shift(); table !== undefined; table = queue.shift()) {
    if (table === source) break;
    for (const from of [...(tables.get(table)?.loadsFrom ?? [])].sort(compareElementKeys)) {
      // The starting table is not a source and is outside the search budget.
      if (via.has(from) || via.size > MAX_WAY) continue;
      via.set(from, table);
      queue.push(from);
    }
  }
  if (!via.has(source) || source === into) return [[into, source]];
  const edges: [SchemaKey, SchemaKey][] = [];
  for (let from = source; from !== into; ) {
    const table = via.get(from) as SchemaKey;
    edges.push([table, from]);
    from = table;
  }
  return edges.reverse();
}

/** A DWH place with the interfaces and caveats of its way (`edges`: loading table, source table). */
function dwhPlace(
  model: CompanyModel,
  place: PhysicalPlace,
  from: readonly PhysicalPlace[],
  edges: readonly (readonly [SchemaKey, SchemaKey])[],
  loads: ReadonlyMap<string, TableLoad>,
): DwhPlace {
  const interfaces = new Set<InterfaceKey>();
  let withoutInterface = false;
  for (const [into, source] of edges) {
    const load = loads.get(`${into} ${source}`);
    if (load === undefined) continue;
    for (const key of load.interfaces) interfaces.add(key);
    if (load.uncovered.length > 0) withoutInterface = true;
  }
  const table = model.elements[place.table];
  const column = place.column === undefined ? undefined : model.elements[place.column];
  return {
    ...place,
    from,
    interfaces: [...interfaces].sort().map((key): PlaceInterface => {
      const element = model.elements[key];
      return element?.kind === "interface" && element.trigger !== undefined
        ? { interface: key, trigger: element.trigger }
        : { interface: key };
    }),
    withoutInterface,
    caveats: [
      ...(table?.kind === "table" ? table.caveats : []),
      ...(column?.kind === "column" ? column.caveats : []),
    ],
  };
}

/** A table (and a column of it) with its system and, when it is another, its schema's container. */
function placeOf(model: CompanyModel, key: SchemaKey, column?: SchemaKey): PhysicalPlace {
  const table = model.elements[key];
  const system = table?.kind === "table" ? tableSystem(model, table) : undefined;
  const schema = table?.kind === "table" ? model.elements[table.parent] : undefined;
  const named = schema?.kind === "schema" ? schema.system : undefined;
  const container =
    named !== undefined && model.elements[named] !== undefined && systemOf(model, named) !== named
      ? named
      : undefined;
  return {
    ...(column === undefined ? {} : { column }),
    table: key,
    ...(system === undefined ? {} : { system }),
    ...(container === undefined ? {} : { container }),
  };
}
