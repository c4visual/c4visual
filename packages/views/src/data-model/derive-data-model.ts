import {
  ancestorsOf,
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type Diagnostic,
  type ElementKey,
  elementsOfKind,
  type FieldKey,
  type LandscapeKey,
  masterDataLineage,
  type OrgKey,
  type SemanticFact,
  semanticModel,
  systemOf,
} from "@c4visual/model";
import { AUDIENCE_PRESETS, type AudiencePreset } from "../audience";
import { compareStrings } from "../compare";
import { ViewRequestError } from "../errors";
import { GraphBuilder } from "../graph-builder";
import { categoryOf, elementStatus, nodeDetails } from "../semantics";
import {
  DATA_MODEL_COLOR_PROPERTY,
  type DataModelRequest,
  type Emphasis,
  type ViewGraph,
  type ViewLabel,
  type ViewNode,
  type ViewPropertyBucket,
  type ViewPropertyFacet,
} from "../types";

/** The group of the records no process step writes (`views.dataModel.group.noProcess`). */
export const NO_PROCESS_GROUP = "group:noProcess";

/** Between the fields of one role path („Rechnungsempfänger → Branche“), as the bus matrix. */
const PATH_SEPARATOR = " → ";
/** Between the roles of one reference („Auftraggeber, Warenempfänger“), as the bus matrix. */
const ROLE_SEPARATOR = ", ";

/**
 * The data model diagram, derived
 * from the business model (`semanticModel`) and never declared (ADR-0015):
 *
 * - **Overview** (no focus): a node per record (transaction data with fields, its headers and the
 *   records its fields reference) and per Stammdaten object it reaches. The records stand in the
 *   group of the department whose steps write the topmost header most often (a tie: the first by process
 *   key, then step order);
 *   a line stands in its header's group, so header and lines stay together; records no step
 *   writes stand in `noProcess`. Each field that references a Stammdaten object is a `reference`
 *   edge from the object (record or Stammdaten) that holds it, one edge per pair labelled with
 *   its roles (the fields' names); a line points to its header (`partOf`), a field that
 *   references other transaction data is a `relatedFact` edge. A line's roles through its
 *   header's fields are the header's edges.
 * - **Star** (`focus` = a record): the record in the middle with its KPIs inside it, every
 *   Stammdaten object it reaches around it (one `reference` edge each, labelled with every role
 *   path, its header's fields included), its header and lines (`partOf`) and related records
 *   (`relatedFact`). Laid out centred (`contextArrangement`).
 * - **„Einfärben nach“** (`colorBy: "leadingSystem"`): a record by its origin's system, a
 *   Stammdaten object by its groups' leading system („gemischt“ when they differ), as
 *   `propertyFacet`s and `propertyColoring` the renderer colours with the profiles (ADR-0039).
 *
 * Org dimensions (Werk, Gesellschaft) and time are no Stammdaten objects: the bus matrix shows
 * them, the diagram does not. Edge labels show for every audience: the roles are what the view
 * is about. Findings go to the record, object or KPI they are about (a field's to its record or
 * object). Deterministic: every list is sorted by stable keys.
 *
 * @throws ViewRequestError `focusNotFound` for a focus not in the model, `focusKind` for one that
 *   is no transaction data.
 */
export function deriveDataModel(
  model: CompanyModel,
  request: DataModelRequest,
  diagnostics: readonly Diagnostic[],
): ViewGraph {
  const focus = focusRecord(model, request);
  const view = new DataModel(model, AUDIENCE_PRESETS[request.audience], request.measures !== false);
  if (focus === undefined) view.overview();
  else view.star(focus);
  const graph = view.build(diagnostics);
  return request.colorBy === "leadingSystem" ? colorByLeadingSystem(graph, model) : graph;
}

function focusRecord(model: CompanyModel, request: DataModelRequest): DataKey | undefined {
  const key = request.focus;
  if (key === undefined) return undefined;
  const element = model.elements[key];
  if (element === undefined) throw new ViewRequestError("focusNotFound", key);
  if (element.kind !== "transactionData") throw new ViewRequestError("focusKind", key);
  return element.key;
}

/** One reference between two drawn objects: the fields (or role paths) behind it. */
interface Reference {
  readonly source: DataKey;
  readonly target: DataKey;
  /** The fields behind it (for `elements`). */
  readonly fields: Set<FieldKey>;
  /** One label per role, keyed by its path (sorted by that key). */
  readonly roles: Map<string, string>;
}

class DataModel {
  private readonly graph = new GraphBuilder("dataModel");
  private readonly facts: ReadonlyMap<DataKey, SemanticFact>;
  private readonly references = new Map<string, Reference>();
  private readonly relatedFacts = new Map<
    string,
    { source: DataKey; target: DataKey; fields: Map<FieldKey, string> }
  >();

  constructor(
    private readonly model: CompanyModel,
    private readonly preset: AudiencePreset,
    private readonly withMeasures: boolean,
  ) {
    this.facts = new Map(semanticModel(model).facts.map((fact) => [fact.fact, fact]));
  }

  overview(): void {
    const records = new Set<DataKey>();
    for (const fact of this.facts.values()) {
      for (const key of ancestorsOf(this.model, fact.fact)) records.add(key);
      for (const related of fact.relatedFacts) records.add(related.fact);
    }
    const sorted = [...records].sort(compareElementKeys);
    const areas = this.areas(sorted);
    for (const key of sorted) {
      const group = this.areaGroup(areas.get(key));
      this.addRecord(key, group, this.facts.has(key) ? undefined : "context");
    }
    for (const key of sorted) {
      const header = this.headerOf(key);
      if (header !== undefined) this.partOf(key, header);
      const fact = this.facts.get(key);
      if (fact === undefined) continue;
      for (const role of fact.roles) {
        // A role through a header's field is the header's own edge (ADR-0040 §4).
        if (this.fieldParent(role.path[0]) !== key) continue;
        this.hops(role.path);
      }
      for (const related of fact.relatedFacts) {
        const [field] = related.path;
        if (field === undefined || this.fieldParent(field) !== key) continue;
        this.relatedFact(key, related.fact, field);
      }
    }
    this.addReferences();
    this.addRelatedFacts();
  }

  star(focus: DataKey): void {
    this.addRecord(focus, undefined, "focus");
    const fact = this.facts.get(focus);
    // Its KPIs stand inside the record's card.
    for (const measure of this.withMeasures ? (fact?.measures ?? []) : []) {
      if (this.model.elements[measure] === undefined || this.graph.hasNode(measure)) continue;
      this.graph.addNode({ ...this.nodeOf(measure), parent: focus });
    }
    const header = this.headerOf(focus);
    if (header !== undefined) {
      this.addRecord(header);
      this.partOf(focus, header);
    }
    for (const line of this.linesOf(focus)) {
      this.addRecord(line);
      this.partOf(line, focus);
    }
    for (const role of fact?.roles ?? []) {
      // Org dimensions (Werk, Gesellschaft) are no Stammdaten objects.
      if (role.dimension === "site" || role.dimension === "legalEntity") continue;
      const dimension = role.dimension;
      if (this.model.elements[dimension]?.kind !== "masterData") continue;
      // A parent-child hop back into the object is its hierarchy, not one more role.
      if (role.path.length > 1 && this.fieldParent(role.path.at(-1)) === dimension) continue;
      this.addObject(dimension);
      this.reference(focus, dimension, role.path);
    }
    for (const related of fact?.relatedFacts ?? []) {
      const [field] = related.path;
      if (field === undefined || related.fact === focus) continue;
      this.addRecord(related.fact);
      this.relatedFact(focus, related.fact, field);
    }
    this.addReferences();
    this.addRelatedFacts();
  }

  build(diagnostics: readonly Diagnostic[]): ViewGraph {
    return this.graph.build({
      diagnostics,
      resolve: (target) => this.resolve(target),
      summarizeFindings: this.preset.summarizeFindings,
      findingDetails: !this.preset.technicalDetails && !this.preset.summarizeFindings,
    });
  }

  /**
   * The group of each record: the department whose process steps write the record's topmost
   * header most often, a tie going to the department of the first of them (process key, then
   * step order); without a writer of the header, the same over the records under it; else
   * `noProcess`. Every record under one header shares the header's group, so header and lines
   * stay together.
   */
  private areas(records: readonly DataKey[]): Map<DataKey, OrgKey | undefined> {
    const families = new Map<DataKey, DataKey[]>();
    for (const key of records) {
      const chain = ancestorsOf(this.model, key);
      const root = chain[chain.length - 1] as DataKey;
      families.set(root, [...(families.get(root) ?? []), key]);
    }
    const writers = this.writers();
    const areas = new Map<DataKey, OrgKey | undefined>();
    for (const [root, members] of families) {
      const own = writers.get(root) ?? [];
      const steps =
        own.length > 0
          ? own
          : [...members].sort(compareElementKeys).flatMap((member) => writers.get(member) ?? []);
      const area = mostFrequent(steps);
      for (const member of members) areas.set(member, area);
    }
    return areas;
  }

  /**
   * The department of every step that writes each data key, in the order of the steps:
   * processes by key, then their steps in written order (as `SemanticFact.writtenBy`).
   */
  private writers(): Map<DataKey, OrgKey[]> {
    const writers = new Map<DataKey, OrgKey[]>();
    const processes = [...elementsOfKind(this.model, "process")].sort((a, b) =>
      compareElementKeys(a.key, b.key),
    );
    for (const process of processes) {
      if (this.model.elements[process.department] === undefined) continue;
      for (const step of process.steps) {
        for (const data of new Set(step.writes))
          writers.set(data, [...(writers.get(data) ?? []), process.department]);
      }
    }
    return writers;
  }

  private addRecord(key: DataKey, parent?: string, emphasis?: Emphasis): void {
    if (this.graph.hasNode(key)) {
      this.graph.emphasize(key, emphasis);
      return;
    }
    if (this.model.elements[key] === undefined) return;
    this.graph.addNode({
      ...this.nodeOf(key),
      ...(parent === undefined ? {} : { parent }),
      ...(emphasis === undefined ? {} : { emphasis }),
    });
  }

  /** The group of an area: its department's, or `noProcess` for records no step writes. */
  private areaGroup(department: OrgKey | undefined): string {
    const element = department === undefined ? undefined : this.model.elements[department];
    return this.graph.ensureGroup(
      department === undefined || element === undefined
        ? {
            id: NO_PROCESS_GROUP,
            kind: "noProcess",
            label: { key: "views.dataModel.group.noProcess" },
          }
        : {
            id: `group:${department}`,
            kind: "department",
            element: department,
            label: { text: element.name },
          },
    );
  }

  private addObject(key: DataKey): void {
    if (this.graph.hasNode(key) || this.model.elements[key] === undefined) return;
    this.graph.addNode(this.nodeOf(key));
  }

  private nodeOf(key: ElementKey): Parameters<GraphBuilder["addNode"]>[0] {
    const element = this.model.elements[key];
    if (element === undefined) throw new Error(`Missing element ${key}`);
    const details = nodeDetails(element, this.preset);
    return {
      id: key,
      element: key,
      kind: element.kind,
      label: element.name,
      status: elementStatus(element),
      // A record's grain is its card's meta line.
      details:
        element.kind === "transactionData" && element.grain !== undefined
          ? { ...details, grain: element.grain }
          : details,
    };
  }

  /** Each hop of a role path between Stammdaten objects (and from its record) is a reference. */
  private hops(path: readonly FieldKey[]): void {
    for (const field of path) {
      const element = this.model.elements[field];
      const target =
        element?.kind === "field" && element.references !== undefined
          ? this.model.elements[element.references]
          : undefined;
      if (element?.kind !== "field" || target?.kind !== "masterData") continue;
      if (target.key === element.parent) continue;
      this.addObject(target.key);
      if (!this.graph.hasNode(element.parent)) this.addObject(element.parent);
      this.reference(element.parent, target.key, [field]);
    }
  }

  private reference(source: DataKey, target: DataKey, path: readonly FieldKey[]): void {
    if (source === target) return;
    const id = `edge:reference:${source}|${target}`;
    const entry = this.references.get(id) ?? {
      source,
      target,
      fields: new Set<FieldKey>(),
      roles: new Map<string, string>(),
    };
    for (const field of path) entry.fields.add(field);
    entry.roles.set(path.join("\n"), path.map((field) => this.nameOf(field)).join(PATH_SEPARATOR));
    this.references.set(id, entry);
  }

  private addReferences(): void {
    for (const [id, entry] of [...this.references].sort(([a], [b]) => compareStrings(a, b))) {
      if (!this.graph.hasNode(entry.source) || !this.graph.hasNode(entry.target)) continue;
      const roles = [...entry.roles]
        .sort(([a], [b]) => compareStrings(a, b))
        .map(([, text]) => text);
      this.graph.addEdge({
        id,
        kind: "reference",
        source: entry.source,
        target: entry.target,
        elements: [entry.source, entry.target, ...entry.fields],
        label: { text: roles.join(ROLE_SEPARATOR) },
      });
    }
  }

  private partOf(line: DataKey, header: DataKey): void {
    if (!this.graph.hasNode(line) || !this.graph.hasNode(header) || line === header) return;
    this.graph.addEdge({
      id: `edge:partOf:${line}|${header}`,
      kind: "partOf",
      source: line,
      target: header,
      elements: [line, header],
    });
  }

  private relatedFact(source: DataKey, target: DataKey, field: FieldKey): void {
    if (source === target) return;
    const id = `edge:relatedFact:${source}|${target}`;
    const entry = this.relatedFacts.get(id) ?? { source, target, fields: new Map() };
    entry.fields.set(field, this.nameOf(field));
    this.relatedFacts.set(id, entry);
  }

  /** One `relatedFact` line per pair, labelled with every field's name (never a count). */
  private addRelatedFacts(): void {
    for (const [id, entry] of [...this.relatedFacts].sort(([a], [b]) => compareStrings(a, b))) {
      if (!this.graph.hasNode(entry.source) || !this.graph.hasNode(entry.target)) continue;
      const fields = [...entry.fields.keys()].sort(compareStrings);
      this.graph.addEdge({
        id,
        kind: "relatedFact",
        source: entry.source,
        target: entry.target,
        elements: [entry.source, entry.target, ...fields],
        label: { text: fields.map((field) => entry.fields.get(field)).join(ROLE_SEPARATOR) },
      });
    }
  }

  private headerOf(key: DataKey): DataKey | undefined {
    return ancestorsOf(this.model, key)[1];
  }

  private linesOf(header: DataKey): DataKey[] {
    return elementsOfKind(this.model, "transactionData")
      .filter((data) => data.partOf === header && data.key !== header)
      .map((data) => data.key)
      .sort(compareElementKeys);
  }

  private fieldParent(field: FieldKey | undefined): DataKey | undefined {
    const element = field === undefined ? undefined : this.model.elements[field];
    return element?.kind === "field" ? element.parent : undefined;
  }

  private nameOf(key: ElementKey): string {
    return this.model.elements[key]?.name ?? key;
  }

  /** A field's finding goes to its record or object, a group's to its object. */
  private resolve(target: ElementKey): string | undefined {
    const element = this.model.elements[target];
    const key = element?.kind === "field" ? element.parent : target;
    return this.graph.resolve(this.model, key, false);
  }
}

/** The value that occurs most often, a tie going to the one that occurs first; none for none. */
function mostFrequent<T>(values: readonly T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: T | undefined;
  for (const [value, count] of counts)
    if (best === undefined || count > (counts.get(best) ?? 0)) best = value;
  return best;
}

const UNSET: ViewLabel = { key: "views.heatmap.property.unset" };
const MIXED: ViewLabel = { key: "views.heatmap.property.mixed" };

/**
 * The values the data model colours by (`colorBy: "leadingSystem"`): every system some record is
 * created in or some Stammdaten group is led by, by key, each as the facet a card with it gets.
 * Administration · Farben lists these to pick a colour profile's colours (ADR-0039).
 */
export function dataModelColorValues(model: CompanyModel): readonly ViewPropertyFacet[] {
  const systems = new Set<LandscapeKey>();
  for (const record of elementsOfKind(model, "transactionData")) {
    const system = recordSystem(model, record.key);
    if (system !== undefined) systems.add(system);
  }
  for (const object of masterDataLineage(model)) {
    for (const group of object.groups)
      for (const leading of group.leading) systems.add(leading.system);
  }
  return [...systems].sort(compareElementKeys).map((system) => systemFacet(model, system));
}

/** A system's facet: its key, its name and its level or kind as the landscape draws it. */
function systemFacet(model: CompanyModel, system: LandscapeKey): ViewPropertyFacet {
  const element = model.elements[system];
  const category = element === undefined ? undefined : categoryOf(model, element);
  return {
    value: system,
    label: { text: element?.name ?? system },
    ...(category === undefined ? {} : { category }),
  };
}

/** The system a record is created in: its origin's, else its nearest header's (`factOrigin`). */
function recordSystem(model: CompanyModel, record: DataKey): LandscapeKey | undefined {
  for (const key of ancestorsOf(model, record)) {
    const element = model.elements[key];
    if (element?.kind === "transactionData" && element.origin !== undefined)
      return systemOf(model, element.origin);
  }
  return undefined;
}

/**
 * The graph with every record and Stammdaten card's leading system (`propertyFacet`) and the
 * buckets of the legend: the systems by key, then „gemischt“, then „nicht angegeben“. No value has
 * a rank; each facet carries its system's level or kind (`category`), by which „Standard“ colours
 * the card, and a saved profile can give each system its own palette colour (ADR-0039).
 */
function colorByLeadingSystem(graph: ViewGraph, model: CompanyModel): ViewGraph {
  const leading = new Map<DataKey, Set<LandscapeKey>>();
  for (const object of masterDataLineage(model)) {
    leading.set(
      object.object,
      new Set(object.groups.flatMap((group) => group.leading.map((entry) => entry.system))),
    );
  }
  const facetOf = (node: ViewNode): ViewPropertyFacet | undefined => {
    if (node.kind === "transactionData") {
      const system = recordSystem(model, node.element as DataKey);
      return system === undefined ? { label: UNSET } : systemFacet(model, system);
    }
    if (node.kind !== "masterData") return undefined;
    const systems = [...(leading.get(node.element as DataKey) ?? [])];
    if (systems.length === 0) return { label: UNSET };
    if (systems.length > 1) return { mixed: true, label: MIXED };
    return systemFacet(model, systems[0] as LandscapeKey);
  };
  const byBucket = new Map<string, { facet: ViewPropertyFacet; items: string[] }>();
  const nodes = graph.nodes.map((node): ViewNode => {
    const facet = facetOf(node);
    if (facet === undefined) return node;
    const key = facet.mixed
      ? "\u0001mixed"
      : facet.value === undefined
        ? "\u0002unset"
        : facet.value;
    const entry = byBucket.get(key) ?? { facet, items: [] };
    entry.items.push(node.id);
    byBucket.set(key, entry);
    return { ...node, propertyFacet: facet };
  });
  const tail = (facet: ViewPropertyFacet) => (facet.value !== undefined ? 0 : facet.mixed ? 1 : 2);
  const buckets: ViewPropertyBucket[] = [...byBucket.values()]
    .sort(
      (a, b) =>
        tail(a.facet) - tail(b.facet) || compareStrings(a.facet.value ?? "", b.facet.value ?? ""),
    )
    .map(({ facet, items }) => ({
      ...(facet.value === undefined ? {} : { value: facet.value }),
      ...(facet.mixed === true ? { mixed: true as const } : {}),
      label: facet.label,
      ...(facet.category === undefined ? {} : { category: facet.category }),
      items: items.sort(compareStrings),
    }));
  return {
    ...graph,
    nodes,
    propertyColoring: {
      property: DATA_MODEL_COLOR_PROPERTY,
      label: { key: "views.dataModel.colorBy.leadingSystem" },
      scale: [],
      buckets,
    },
  };
}
