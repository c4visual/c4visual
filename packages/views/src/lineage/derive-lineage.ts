import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type DataPath,
  type Diagnostic,
  dateDimensionColumn,
  type ElementKey,
  type FieldKey,
  type JoinPath,
  joinPaths,
  type LandscapeKey,
  type Measure,
  type MeasureKey,
  orgCodeColumn,
  type PhysicalTable,
  type Report,
  type ReportKey,
  type SchemaKey,
  type SemanticMeasure,
  type SemanticModel,
  semanticModel,
  systemOf,
  tableColumns,
} from "@c4visual/model";
import { AUDIENCE_PRESETS, type AudiencePreset } from "../audience";
import { compareStrings } from "../compare";
import { ViewRequestError } from "../errors";
import { GraphBuilder, legendOf, maxSeverity } from "../graph-builder";
import { categoryOf, elementStatus, nodeDetails } from "../semantics";
import { tableBusinessLabel } from "../tables/business-names";
import { dslPath } from "../tables/labels";
import { deriveLoadTable, type LoadTableRow } from "../tables/load-table";
import {
  DATA_MODEL_COLOR_PROPERTY,
  type LegendEntry,
  LINEAGE_LEGEND_WITHOUT_INTERFACE,
  LINEAGE_STAGES,
  type LineageRequest,
  type LineageStage,
  type ViewEdge,
  type ViewGraph,
  type ViewLabel,
  type ViewNode,
  type ViewNodeDetails,
  type ViewPropertyBucket,
  type ViewPropertyFacet,
} from "../types";

/** The lane of a stage (`ViewNode.parent` of its cards). */
export function lineageGroupId(stage: LineageStage): string {
  return `group:lineage:${stage}`;
}

/** The collapsed card of the KPIs not yet traced to a source (`ViewLineage.collapsed`). */
export const LINEAGE_UNTRACED_ID = "lineage:untraced";

/** The card kinds in the legend in the lanes' order: Tabelle, Kennzahl, Bericht. */
const LEGEND_KINDS: readonly string[] = ["table", "measure", "report"];

/**
 * The lineage diagram's legend: the card kinds in the lanes' order, the
 * grey card „nicht bis zur Quelle belegt“ (the only context cards are the untraced KPIs), and a
 * load without an interface its own entry „ohne Schnittstelle“ after the line kinds.
 */
function lineageLegend(entries: readonly LegendEntry[], withoutInterface: boolean): LegendEntry[] {
  const kinds = entries
    .filter((entry) => entry.facet === "kind")
    .sort((a, b) => LEGEND_KINDS.indexOf(a.value) - LEGEND_KINDS.indexOf(b.value));
  const legend = [...kinds, ...entries.filter((entry) => entry.facet !== "kind")].map(
    (entry): LegendEntry =>
      entry.facet === "emphasis" && entry.value === "context"
        ? { ...entry, label: { key: "views.lineage.untraced.kpi" } }
        : entry,
  );
  if (!withoutInterface) return legend;
  const after = legend.findLastIndex((entry) => entry.facet === "edge") + 1;
  legend.splice(after, 0, {
    facet: "edge",
    value: LINEAGE_LEGEND_WITHOUT_INTERFACE,
    label: { key: "views.lineage.load.noInterface" },
  });
  return legend;
}

/** Between the columns or fields of one label („NET_AMOUNT, COST_AMOUNT“), as the data model diagram joins roles. */
const SEPARATOR = ", ";

/** The most DWH tables loading from DWH tables a walk follows back (as the physical model's lineage depth). */
const MAX_DWH_DEPTH = 16;

/** The most formula levels a traced KPI's operands are followed down. */
const MAX_FORMULA_DEPTH = 32;

/** One column a KPI reads from a table: its physical name and the field's name. */
interface ReadColumn {
  readonly column: SchemaKey;
  readonly physical: string;
  readonly business: string;
}

/**
 * The lineage diagram („Approve, untraced KPIs collapsed“): where the numbers of a KPI or a report
 * come from, in four lanes (`LINEAGE_STAGES`), derived from the physical layer of the business
 * model (`semanticModel(model).physical`), the loads and their interfaces
 * (`deriveLoadTable`, the reading of C4V-SRC-005) and the join paths (`joinPaths`); nothing
 * is declared (ADR-0015).
 *
 * - **Kennzahlen:** for a report its KPIs; for a KPI itself. A KPI reaching a source column
 *   (`coverage.sourced`) is traced („bis zur Quelle belegt“) and drawn with its tables; the
 *   others are one grey card „n Kennzahlen noch nicht bis zur Quelle belegt“ with their names
 *   (`expandUntraced`: one card each, „nicht bis zur Quelle belegt“), joined only to the report.
 *   A KPI focus is always its own card.
 * - **DWH-Tabellen:** what a traced KPI reads: the DWH columns of its `from` field (a formula's
 *   operands', followed down), the date dimension of its `time` and the dimension tables of its
 *   breakdowns, each through a derivable join of the DWH layer from a table that stores its data;
 *   then the DWH tables those load from. A `basisFor` line from each table to each KPI it feeds,
 *   labelled with the columns the table gives the drawn KPIs.
 * - **Quelltabellen:** the source tables the drawn DWH tables load from, a `loadedInto` line each,
 *   labelled with the interfaces and their rhythm; a load no interface carries is the warning
 *   line „ohne Schnittstelle“ (its finding C4V-SRC-005 stays on the DWH table). A KPI whose value
 *   has only source storage gets a direct `basisFor` line from its source table.
 * - **Berichte:** for a report itself; for a KPI the reports that show it. A `shownIn` line from
 *   each drawn KPI (and the collapsed card) to its reports.
 *
 * Expert cards show physical names, „Fakt · mart“ and the id; Management and Key users the
 * business names („Ausgangsrechnung · ERP“, „Rechnungsposition · DWH“) and the grain line. Findings go to
 * the table (also a column's), KPI or report they are about. Labels show for every audience: the
 * columns and loads are what the view is about. Deterministic: every list follows stable keys.
 *
 * @throws ViewRequestError `focusRequired` without a focus, `focusNotFound` for one not in the
 *   model, `focusKind` for one that is neither a KPI nor a report.
 */
export function deriveLineage(
  model: CompanyModel,
  request: LineageRequest,
  diagnostics: readonly Diagnostic[],
): ViewGraph {
  const focus = focusOf(model, request);
  const view = new Lineage(model, AUDIENCE_PRESETS[request.audience], request);
  view.draw(focus);
  const graph = view.build(diagnostics);
  return request.colorBy === "system"
    ? colorBySystem(graph, model, (key) => view.tableSystem(key))
    : graph;
}

function focusOf(model: CompanyModel, request: LineageRequest): Measure | Report {
  const key = request.focus;
  if (key === undefined) throw new ViewRequestError("focusRequired");
  const element = model.elements[key];
  if (element === undefined) throw new ViewRequestError("focusNotFound", key);
  if (element.kind !== "measure" && element.kind !== "report")
    throw new ViewRequestError("focusKind", key);
  return element;
}

class Lineage {
  private readonly graph = new GraphBuilder("lineage");
  private readonly semantic: SemanticModel;
  private readonly sourced: ReadonlySet<MeasureKey>;
  private readonly measures: ReadonlyMap<MeasureKey, SemanticMeasure>;
  private readonly order = new Map<LineageStage, string[]>(
    LINEAGE_STAGES.map((stage) => [stage, []]),
  );
  /** Per table, per KPI it feeds: the columns read, in reading order. */
  private readonly feeds = new Map<SchemaKey, Map<MeasureKey, ReadColumn[]>>();
  /** The loads drawn: `loadedInto` lines whose load no interface carries (whole or part). */
  private readonly uncovered = new Set<string>();
  private untraced: MeasureKey[] = [];
  private collapsed: string | undefined;
  private readonly technical: boolean;

  constructor(
    private readonly model: CompanyModel,
    private readonly preset: AudiencePreset,
    private readonly request: LineageRequest,
  ) {
    this.semantic = semanticModel(model);
    this.sourced = new Set(this.semantic.physical.coverage.sourced);
    this.measures = new Map(this.semantic.measures.map((entry) => [entry.measure, entry]));
    this.technical = preset.technicalDetails;
  }

  draw(focus: Measure | Report): void {
    for (const stage of LINEAGE_STAGES) {
      this.graph.ensureGroup({
        id: lineageGroupId(stage),
        kind: "stage",
        label: { key: `views.lineage.group.${stage}` },
      });
    }
    const traced: MeasureKey[] = [];
    if (focus.kind === "report") {
      this.addReport(focus, "focus");
      const kpis = unique(focus.measures).filter((key) => this.model.elements[key] !== undefined);
      for (const key of kpis) (this.sourced.has(key) ? traced : this.untraced).push(key);
      for (const key of traced) this.addMeasure(key, true);
      this.addUntraced([focus.key]);
      for (const key of traced) this.shownIn(key, focus.key);
    } else {
      const isTraced = this.sourced.has(focus.key);
      this.addMeasure(focus.key, isTraced, "focus");
      if (isTraced) traced.push(focus.key);
      else this.untraced.push(focus.key);
      const reports = this.reportsOf(focus.key);
      for (const report of reports) {
        this.addReport(report);
        this.shownIn(focus.key, report.key);
      }
    }
    for (const key of traced) this.readTables(key);
    this.addFeeds();
    this.addLoads();
  }

  build(diagnostics: readonly Diagnostic[]): ViewGraph {
    const built = this.graph.build({
      diagnostics,
      resolve: (target) => this.resolve(target),
      summarizeFindings: this.preset.summarizeFindings,
      findingDetails: !this.preset.technicalDetails && !this.preset.summarizeFindings,
    });
    // A load no interface carries is the warning line; its finding is the table's badge.
    const edges = built.edges.map(
      (edge): ViewEdge =>
        this.uncovered.has(edge.id)
          ? { ...edge, severity: maxSeverity([edge.severity ?? "info", "warning"]) ?? "warning" }
          : edge,
    );
    const order = LINEAGE_STAGES.flatMap((stage) => this.order.get(stage) ?? []);
    return {
      ...built,
      edges,
      legend: lineageLegend(
        legendOf(built.nodes, edges, built.groups),
        edges.some((edge) => this.uncovered.has(edge.id)),
      ),
      lineage: {
        focus: this.request.focus as ElementKey,
        order,
        untraced: this.untraced,
        ...(this.collapsed === undefined ? {} : { collapsed: this.collapsed }),
      },
    };
  }

  // --- Cards ---------------------------------------------------------------------------------

  private place(stage: LineageStage, id: string): void {
    this.order.get(stage)?.push(id);
  }

  private addReport(report: Report, emphasis?: "focus"): void {
    if (this.graph.hasNode(report.key)) return;
    const base = nodeDetails(report, this.preset);
    const meta =
      report.trigger?.kind === "schedule"
        ? { key: "views.lineage.meta.report", params: { rhythm: report.trigger.schedule } }
        : undefined;
    this.graph.addNode({
      id: report.key,
      element: report.key,
      kind: "report",
      label: report.name,
      parent: lineageGroupId("report"),
      status: elementStatus(report),
      ...(emphasis === undefined ? {} : { emphasis }),
      details: withMeta(base, meta),
    });
    this.place("report", report.key);
  }

  private addMeasure(key: MeasureKey, traced: boolean, emphasis?: "focus" | "context"): void {
    const measure = this.model.elements[key];
    if (measure?.kind !== "measure" || this.graph.hasNode(key)) return;
    this.graph.addNode({
      id: key,
      element: key,
      kind: "measure",
      label: measure.name,
      parent: lineageGroupId("measure"),
      status: elementStatus(measure),
      ...(emphasis === undefined ? {} : { emphasis }),
      details: withMeta(nodeDetails(measure, this.preset), {
        key: traced ? "views.lineage.traced" : "views.lineage.untraced.kpi",
      }),
    });
    this.place("measure", key);
  }

  /**
   * The untraced KPIs of a report: one grey card (the collapsed card) joined to the report, or
   * with `expandUntraced` one grey card each.
   */
  private addUntraced(reports: readonly ReportKey[]): void {
    if (this.untraced.length === 0) return;
    if (this.request.expandUntraced === true) {
      for (const key of this.untraced) {
        this.addMeasure(key, false, "context");
        for (const report of reports) this.shownIn(key, report);
      }
      return;
    }
    const names = this.untraced.map((key) => this.nameOf(key));
    const [focus] = reports;
    if (focus === undefined) return;
    this.graph.addNode({
      id: LINEAGE_UNTRACED_ID,
      element: focus,
      kind: "measure",
      label: "",
      parent: lineageGroupId("measure"),
      status: [],
      emphasis: "context",
      title: { key: "views.lineage.untraced.title", params: { count: this.untraced.length } },
      details: { meta: { text: names.join(SEPARATOR) } },
    });
    this.place("measure", LINEAGE_UNTRACED_ID);
    this.collapsed = LINEAGE_UNTRACED_ID;
    for (const report of reports) {
      this.graph.addEdge({
        id: `edge:shownIn:${LINEAGE_UNTRACED_ID}|${report}`,
        kind: "shownIn",
        source: LINEAGE_UNTRACED_ID,
        target: report,
        elements: [...this.untraced, report].sort(compareElementKeys),
      });
    }
  }

  private addTable(key: SchemaKey, stage: "source" | "dwh"): boolean {
    if (this.graph.hasNode(key)) return true;
    const table = this.model.elements[key];
    if (table?.kind !== "table") return false;
    const schema = this.model.elements[table.parent];
    // The business name, shared with the physical tables and their pages.
    const business = tableBusinessLabel(this.model, key);
    const meta = this.technical
      ? schema?.kind === "schema"
        ? { key: `views.lineage.meta.${this.roleOf(table)}`, params: { schema: schema.name } }
        : undefined
      : this.grainLine(table);
    this.graph.addNode({
      id: key,
      element: key,
      kind: "table",
      label: table.name,
      parent: lineageGroupId(stage),
      status: elementStatus(table),
      ...(this.technical || business === undefined ? {} : { title: business }),
      // An Expert reads a table by its path in the namespace `schema:` („erp_dbo.rechnungskopf“).
      details: withMeta(
        { ...nodeDetails(table, this.preset), ...(this.technical ? { id: dslPath(key) } : {}) },
        meta,
      ),
    });
    this.place(stage, key);
    return true;
  }

  /** The table's role word for its Expert meta line: `source`, `fact`, `dimension`, `date`, `dwh`. */
  private roleOf(table: PhysicalTable): string {
    if (table.tableKind === "date") return "date";
    return this.semantic.physical.tables.find((entry) => entry.table === table.key)?.role ?? "dwh";
  }

  tableSystem(key: SchemaKey): LandscapeKey | undefined {
    return this.semantic.physical.tables.find((entry) => entry.table === key)?.system;
  }

  /**
   * A Management or Key-user table card's grain line: the held record's grain, else one row per
   * held data („Eine Zeile je Kunde“, „… und Zeitraum“ for a table with validity columns), per
   * day for the date dimension, per org unit for an org table.
   */
  private grainLine(table: PhysicalTable): ViewLabel | undefined {
    const [held] = table.holds.filter((data) => this.model.elements[data] !== undefined);
    const historized = tableColumns(this.model, table).some(
      (column) => column.history !== undefined,
    );
    if (held !== undefined) {
      const element = this.model.elements[held];
      if (element?.kind === "transactionData" && element.grain !== undefined)
        return { text: element.grain };
      return {
        key: historized ? "views.lineage.grain.dataHistory" : "views.lineage.grain.data",
        params: { data: this.nameOf(held) },
      };
    }
    if (table.tableKind === "date") return { key: "views.lineage.grain.date" };
    const [org] = table.holdsOrg;
    return org === undefined ? undefined : { key: `views.lineage.grain.${org}` };
  }

  // --- What a KPI reads ----------------------------------------------------------------------

  /** The tables a traced KPI reads, in reading order: its value, its time, its breakdowns. */
  private readTables(key: MeasureKey): void {
    for (const read of this.valueColumns(key, new Set(), 0))
      this.feed(read.table, key, read.column, read.stage);
    const measure = this.model.elements[key];
    const semantic = this.measures.get(key);
    if (
      measure?.kind !== "measure" ||
      semantic?.fact === undefined ||
      measure.formula !== undefined
    )
      return;
    const origin = this.originOf(key);
    if (origin === undefined || (origin.field !== undefined && origin.dwhColumns.length === 0))
      return;
    const factTables = new Set(origin.dwhTables.map((entry) => entry.table));
    if (factTables.size === 0) return;
    if (measure.time !== undefined) {
      for (const { table: join } of this.joins(semantic.fact, measure.time, factTables)) {
        const table = this.model.elements[join];
        if (table?.kind !== "table") continue;
        const column = dateDimensionColumn(this.model, table);
        const field = measure.time.at(-1);
        if (column !== undefined) this.feed(join, key, this.readColumn(column.key, field));
      }
    }
    const roles = this.semantic.facts.find((fact) => fact.fact === semantic.fact)?.roles ?? [];
    for (const breakdown of semantic.breakdowns) {
      if (breakdown.dimension === undefined) continue;
      // The fact's role the breakdown goes through: the longest that starts its path.
      const role = roles
        .filter(
          (entry) =>
            entry.dimension === breakdown.dimension && startsWith(breakdown.path, entry.path),
        )
        .sort((a, b) => b.path.length - a.path.length)[0];
      if (role === undefined) continue;
      const end = breakdown.path.at(-1);
      for (const { table: join, paths } of this.joins(semantic.fact, role.path, factTables)) {
        const table = this.model.elements[join];
        if (table?.kind !== "table" || end === undefined) continue;
        if (breakdown.path.length > role.path.length) {
          const column = this.storingColumn(end, join);
          if (column !== undefined) this.feed(join, key, this.readColumn(column, end));
          continue;
        }
        // A breakdown by the dimension itself (its path ends at the role's field): the dimension
        // table's columns of this role's joins, from every fact table that reaches it (a
        // master-data dimension's columns map the object's own fields, never the fact's
        // reference field; a table that also holds an org unit keeps its code column for an
        // org role). Else an org dimension's code column or the column storing the field.
        const joined = unique(paths.flatMap((path) => joinColumns(path, join)));
        const fallback =
          (isOrgDimension(breakdown.dimension)
            ? orgCodeColumn(this.model, table)?.key
            : undefined) ?? this.storingColumn(end, join);
        const columns = joined.length > 0 ? joined : fallback === undefined ? [] : [fallback];
        for (const entry of columns) this.feed(join, key, this.readColumn(entry, end));
      }
    }
  }

  /**
   * Where the KPI's value comes from. Follow formula operands to their leaves and prefer DWH
   * storage when it exists for that value. A record count reads a whole table.
   */
  private valueColumns(
    key: MeasureKey,
    seen: Set<MeasureKey>,
    depth: number,
  ): { table: SchemaKey; column: ReadColumn; stage: "source" | "dwh" }[] {
    if (seen.has(key) || depth > MAX_FORMULA_DEPTH) return [];
    seen.add(key);
    const semantic = this.measures.get(key);
    if (semantic === undefined) return [];
    if (semantic.operands.length > 0)
      return semantic.operands.flatMap((operand) => this.valueColumns(operand, seen, depth + 1));
    const origin = this.originOf(key);
    if (origin === undefined) return [];
    if (origin.field !== undefined) {
      const stage = origin.dwhColumns.length > 0 ? "dwh" : "source";
      const columns = stage === "dwh" ? origin.dwhColumns : origin.sourceColumns;
      return columns.map((entry) => ({
        stage,
        table: entry.table,
        column: this.readColumn(entry.column, origin.field),
      }));
    }
    const stage = origin.dwhTables.length > 0 ? "dwh" : "source";
    const tables = stage === "dwh" ? origin.dwhTables : origin.sourceTables;
    return tables.map((entry) => ({
      stage,
      table: entry.table,
      column: { column: entry.table, physical: "", business: "" },
    }));
  }

  private originOf(key: MeasureKey) {
    return this.semantic.physical.measures.find((entry) => entry.measure === key);
  }

  /**
   * The DWH tables a derivable join of the DWH layer reaches from one of `factTables`, each with
   * every such join path to it (one per fact table), in the join paths' order.
   */
  private joins(
    fact: DataKey,
    role: DataPath,
    factTables: ReadonlySet<SchemaKey>,
  ): { table: SchemaKey; paths: JoinPath[] }[] {
    const found = new Map<SchemaKey, JoinPath[]>();
    for (const join of joinPaths(this.model, { fact, role }).joins) {
      if (
        join.layer === "dwh" &&
        join.derivable &&
        join.table !== undefined &&
        factTables.has(join.factTable) &&
        join.role.length === role.length &&
        join.role.every((field, index) => field === role[index])
      )
        found.set(join.table, [...(found.get(join.table) ?? []), join]);
    }
    return [...found].map(([table, paths]) => ({ table, paths }));
  }

  /** The non-`references` column of `table` that stores `field` (the physical model's storage). */
  private storingColumn(field: FieldKey, table: SchemaKey): SchemaKey | undefined {
    return this.semantic.physical.storage.fields
      .find((entry) => entry.field === field)
      ?.columns.find((entry) => entry.table === table)?.column;
  }

  private readColumn(column: SchemaKey, field: FieldKey | DataKey | undefined): ReadColumn {
    return {
      column,
      physical: this.model.elements[column]?.name ?? column,
      business: field === undefined ? "" : this.nameOf(field),
    };
  }

  private feed(
    table: SchemaKey,
    measure: MeasureKey,
    column: ReadColumn,
    stage: "source" | "dwh" = "dwh",
  ): void {
    if (!this.addTable(table, stage)) return;
    const byMeasure = this.feeds.get(table) ?? new Map<MeasureKey, ReadColumn[]>();
    const columns = byMeasure.get(measure) ?? [];
    if (!columns.some((entry) => entry.column === column.column)) columns.push(column);
    byMeasure.set(measure, columns);
    this.feeds.set(table, byMeasure);
  }

  /**
   * One `basisFor` line per table and KPI. Its label names the columns the table gives every
   * drawn KPI („a bundle out of one table names its columns joined by „, ““), so the lines
   * out of one table share it; the line's own columns are in its `elements`.
   */
  private addFeeds(): void {
    for (const [table, byMeasure] of this.feeds) {
      const all = [...byMeasure.values()].flat();
      const words = unique(
        all
          .map((entry) => (this.technical ? entry.physical : entry.business))
          .filter((word) => word !== ""),
      );
      for (const [measure, columns] of byMeasure) {
        const own = columns.map((entry) => entry.column).filter((column) => column !== table);
        this.graph.addEdge({
          id: `edge:basisFor:${table}|${measure}`,
          kind: "basisFor",
          source: table,
          target: measure,
          elements: unique([table, measure, ...own]).sort(compareElementKeys),
          ...(words.length === 0 ? {} : { label: { text: words.join(SEPARATOR) } }),
        });
      }
    }
  }

  // --- Loads ---------------------------------------------------------------------------------

  /**
   * The loads into the drawn DWH tables, followed back through DWH tables (bounded): each source
   * or DWH table they load from, and a `loadedInto` line labelled with its interfaces.
   */
  private addLoads(): void {
    const loads = deriveLoadTable(this.model, this.semantic);
    const into = new Map<SchemaKey, LoadTableRow[]>();
    for (const row of loads.rows) into.set(row.into, [...(into.get(row.into) ?? []), row]);
    const dwh = [...(this.order.get("dwh") ?? [])] as SchemaKey[];
    const seen = new Set<SchemaKey>(dwh);
    let level = dwh;
    for (let depth = 0; depth < MAX_DWH_DEPTH && level.length > 0; depth++) {
      const next: SchemaKey[] = [];
      for (const table of level) {
        const rows = [...(into.get(table) ?? [])].sort(
          (a, b) =>
            compareStrings(this.nameOf(a.from), this.nameOf(b.from)) ||
            compareElementKeys(a.from, b.from),
        );
        for (const row of rows) {
          const stage = this.isSource(row.from) ? "source" : "dwh";
          if (!this.addTable(row.from, stage)) continue;
          this.loadedInto(row);
          if (stage === "dwh" && !seen.has(row.from)) {
            seen.add(row.from);
            next.push(row.from);
          }
        }
      }
      level = next;
    }
  }

  private isSource(table: SchemaKey): boolean {
    return this.semantic.physical.tables.find((entry) => entry.table === table)?.role === "source";
  }

  private loadedInto(row: LoadTableRow): void {
    const id = `edge:loadedInto:${row.from}|${row.into}`;
    if (this.graph.hasEdge(id)) return;
    const label = this.loadLabel(row);
    if (row.uncovered.length > 0) this.uncovered.add(id);
    this.graph.addEdge({
      id,
      kind: "loadedInto",
      source: row.from,
      target: row.into,
      elements: unique([row.from, row.into, ...row.interfaces.map((entry) => entry.interface)]),
      ...(label === undefined ? {} : { label }),
    });
  }

  /**
   * A load's label: Expert the interfaces and their rhythm („erp_bi · nächtlich“), the others
   * the rhythm in words („nächtlich geladen“); „ohne Schnittstelle“ when no interface carries
   * it; none for a load within one system.
   */
  private loadLabel(row: LoadTableRow): ViewLabel | undefined {
    if (row.interfaces.length === 0)
      return row.uncovered.length > 0 ? { key: "views.lineage.load.noInterface" } : undefined;
    const schedules = unique(
      row.interfaces.flatMap((entry) =>
        entry.trigger?.kind === "schedule" ? [entry.trigger.schedule] : [],
      ),
    );
    if (this.technical) {
      return {
        text: row.interfaces
          .map((entry) => {
            const id = this.model.elements[entry.interface]?.id ?? entry.interface;
            return entry.trigger?.kind === "schedule" ? `${id} · ${entry.trigger.schedule}` : id;
          })
          .join(SEPARATOR),
      };
    }
    return schedules.length === 0
      ? { key: "views.lineage.load.loaded" }
      : { key: "views.lineage.load.scheduled", params: { rhythm: schedules.join(SEPARATOR) } };
  }

  // --- Reports -------------------------------------------------------------------------------

  private reportsOf(measure: MeasureKey): Report[] {
    return Object.values(this.model.elements)
      .filter((element): element is Report => element?.kind === "report")
      .filter((report) => report.measures.includes(measure))
      .sort((a, b) => compareElementKeys(a.key, b.key));
  }

  private shownIn(measure: MeasureKey, report: ReportKey): void {
    if (!this.graph.hasNode(measure) || !this.graph.hasNode(report)) return;
    this.graph.addEdge({
      id: `edge:shownIn:${measure}|${report}`,
      kind: "shownIn",
      source: measure,
      target: report,
      elements: [measure, report].sort(compareElementKeys),
    });
  }

  // --- Helpers -------------------------------------------------------------------------------

  private nameOf(key: ElementKey): string {
    return this.model.elements[key]?.name ?? key;
  }

  /** A finding goes to its table (a column's too), KPI or report, when drawn. */
  private resolve(target: ElementKey): string | undefined {
    if (this.graph.hasNode(target)) return target;
    const element = this.model.elements[target];
    if (element?.kind === "column" && this.graph.hasNode(element.parent)) return element.parent;
    return undefined;
  }
}

function withMeta(details: ViewNodeDetails, meta: ViewLabel | undefined): ViewNodeDetails {
  return meta === undefined ? details : { ...details, meta };
}

/** The columns of `table` the last step of a join path joins on (its pairs' right side). */
function joinColumns(path: JoinPath, table: SchemaKey): SchemaKey[] {
  const last = path.steps.at(-1);
  if (last === undefined || last.to !== table) return [];
  return unique(last.pairs.map((pair) => pair.to));
}

/** `true` for an org dimension (`site`, `legalEntity`), never a Stammdaten object's key. */
function isOrgDimension(dimension: string | undefined): boolean {
  return dimension === "site" || dimension === "legalEntity";
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function startsWith(path: DataPath, prefix: DataPath): boolean {
  return prefix.length <= path.length && prefix.every((field, index) => path[index] === field);
}

/**
 * The graph with every table and report card's system (`propertyFacet`) and the buckets of the
 * legend: the systems by key, then „nicht angegeben“. Coloured with the data model's property
 * (`DATA_MODEL_COLOR_PROPERTY`), so a colour profile colours a system once for both diagrams
 * (ADR-0039); each facet carries its system's level or kind (`category`), by which
 * „Standard“ colours the card. KPIs stay plain.
 */
function colorBySystem(
  graph: ViewGraph,
  model: CompanyModel,
  tableSystem: (key: SchemaKey) => LandscapeKey | undefined,
): ViewGraph {
  const facetOf = (node: ViewNode): ViewPropertyFacet | undefined => {
    let system: LandscapeKey | undefined;
    if (node.kind === "table") {
      system = tableSystem(node.element as SchemaKey);
    } else if (node.kind === "report") {
      const report = model.elements[node.element];
      const declared = report?.kind === "report" ? report.system : undefined;
      system =
        declared === undefined || model.elements[declared] === undefined
          ? undefined
          : systemOf(model, declared);
    } else return undefined;
    if (system === undefined) return { label: { key: "views.heatmap.property.unset" } };
    const element = model.elements[system];
    const category = element === undefined ? undefined : categoryOf(model, element);
    return {
      value: system,
      label: { text: element?.name ?? system },
      ...(category === undefined ? {} : { category }),
    };
  };
  const byBucket = new Map<string, { facet: ViewPropertyFacet; items: string[] }>();
  const nodes = graph.nodes.map((node): ViewNode => {
    const facet = facetOf(node);
    if (facet === undefined) return node;
    const key = facet.value ?? "\u0002unset";
    const entry = byBucket.get(key) ?? { facet, items: [] };
    entry.items.push(node.id);
    byBucket.set(key, entry);
    return { ...node, propertyFacet: facet };
  });
  // The systems in the order the diagram draws them (the designs legend: ERP, CRM,
  // Berichtsplattform), left to right and top to bottom; „nicht angegeben“ last.
  const rank = new Map((graph.lineage?.order ?? []).map((id, index) => [id, index]));
  const first = (items: readonly string[]) =>
    Math.min(...items.map((id) => rank.get(id) ?? Number.MAX_SAFE_INTEGER));
  const buckets: ViewPropertyBucket[] = [...byBucket.values()]
    .sort(
      (a, b) =>
        Number(a.facet.value === undefined) - Number(b.facet.value === undefined) ||
        first(a.items) - first(b.items) ||
        compareStrings(a.facet.value ?? "", b.facet.value ?? ""),
    )
    .map(({ facet, items }) => ({
      ...(facet.value === undefined ? {} : { value: facet.value }),
      label: facet.label,
      ...(facet.category === undefined ? {} : { category: facet.category }),
      items: items.sort(compareStrings),
    }));
  return {
    ...graph,
    nodes,
    propertyColoring: {
      property: DATA_MODEL_COLOR_PROPERTY,
      label: { key: "views.lineage.colorBy.system" },
      scale: [],
      buckets,
    },
  };
}
