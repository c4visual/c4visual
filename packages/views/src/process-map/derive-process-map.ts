import {
  activeProcesses,
  type CompanyModel,
  compareElementKeys,
  type Department,
  type Diagnostic,
  type ElementKey,
  elementsOfKind,
  handOffHintsOnStream,
  isCoreProcess,
  type OrderedValueStream,
  type OrgKey,
  type Process,
  type ProcessHandOffs,
  processHandOffs,
  processReviewStatus,
  propertyScaleOf,
  stageTarget,
  valueStreamsInOrder,
  wellKnownProperty,
  wellKnownValue,
} from "@c4visual/model";
import { AUDIENCE_PRESETS } from "../audience";
import { heatmapGrade } from "../capabilities/derive-heatmap";
import { compareStrings } from "../compare";
import { ViewRequestError } from "../errors";
import { GraphBuilder, legendOf } from "../graph-builder";
import { elementRefs } from "../nodes";
import {
  type LegendEntry,
  PROCESS_MAP_COLOR_PROPERTIES,
  type ProcessMapRequest,
  type ViewGraph,
  type ViewLabel,
  type ViewNode,
  type ViewProcessMap,
  type ViewProcessMapLane,
  type ViewProcessRelations,
  type ViewPropertyBucket,
  type ViewPropertyColoring,
  type ViewPropertyFacet,
  type ViewStageTarget,
} from "../types";

/**
 * The process map (ADR-0043 §9, spec 1.3), derived from the placements, follow-ups and hints of
 * `processHandOffs`: never declared (ADR-0015). Deterministic: rows, columns and cards follow the
 * stage order and keys, never the file system.
 */

/** The group of the management band above the rows. */
export const PROCESS_MAP_MANAGEMENT_ID = "group:managementBand";
/** The group of the support band below the rows. */
export const PROCESS_MAP_SUPPORT_ID = "group:supportBand";
/** The group of the row „Nicht zugeordnet“: core processes placed on no value stream. */
export const PROCESS_MAP_UNPLACED_ID = "group:unplaced";

/** The diagnostics the map shows as badges: the value-stream findings, at a process or stage. */
const MAP_CODE_PREFIX = "C4V-VS-";
/** The hand-off hint's finding: the map shows it as the card's hint count instead. */
const HINT_CODE = "C4V-VS-004";

/** A process on the map and the row it stands in. */
interface Card {
  readonly process: Process;
  readonly row: string;
  /** Its column (index into the stages) in a department row. */
  readonly column?: number;
}

export function deriveProcessMap(
  model: CompanyModel,
  request: ProcessMapRequest,
  diagnostics: readonly Diagnostic[],
): ViewGraph {
  const streams = valueStreamsInOrder(model);
  const stream = chosenStream(model, streams, request);
  const area = areaOf(model, request.area);
  if (stream === undefined) return emptyMap(request);
  const preset = AUDIENCE_PRESETS[request.audience];
  const focusStage = stageOf(model, stream, request.stage);
  const showHints = request.hints !== false && !preset.summarizeFindings;
  const handOffs = processHandOffs(model);
  const departments = new Map<OrgKey, Department>(
    elementsOfKind(model, "department").map((department) => [department.key, department]),
  );
  const inArea = (department: OrgKey) => area === undefined || area.has(department);
  const columnOf = new Map(stream.stages.map((stage, index) => [stage.key, index]));
  const streamKey = stream.valueStream.key;

  // Every process of the area in the cell, band or row it belongs on.
  const placed: Card[] = [];
  const management: Card[] = [];
  const support: Card[] = [];
  const unplaced: Card[] = [];
  for (const process of [...activeProcesses(model)].sort((a, b) =>
    compareElementKeys(a.key, b.key),
  )) {
    if (!inArea(process.department)) continue;
    const places = handOffs[process.key]?.places ?? [];
    const place = places.find((entry) => entry.valueStream === streamKey);
    // A process placed only on other value streams belongs to their maps.
    if (place === undefined && places.length > 0) continue;
    if (isCoreProcess(process)) {
      if (place === undefined) unplaced.push({ process, row: PROCESS_MAP_UNPLACED_ID });
      else
        placed.push({
          process,
          row: `group:${process.department}`,
          column: columnOf.get(place.stage) ?? 0,
        });
    } else if (process.category === "management") {
      management.push({ process, row: PROCESS_MAP_MANAGEMENT_ID });
    } else support.push({ process, row: PROCESS_MAP_SUPPORT_ID });
  }

  const rows = departmentRows(placed, departments, inArea);
  const builder = new GraphBuilder("processMap");
  for (const stage of stream.stages) {
    builder.ensureGroup({
      id: `group:${stage.key}`,
      kind: "valueStage",
      element: stage.key,
      label: { text: stage.name },
      ...(focusStage === undefined
        ? {}
        : { emphasis: stage.key === focusStage ? "focus" : "context" }),
      ...targetOfStage(model, stream, stage),
    });
  }
  const lanes: ViewProcessMapLane[] = [];
  const band = (
    cards: readonly Card[],
    id: string,
    kind: "managementBand" | "supportBand" | "unplaced",
  ) => {
    // The bands frame every map, also empty (the design draws them always); „Nicht zugeordnet“
    // only holds something.
    if (cards.length === 0 && kind === "unplaced") return;
    builder.ensureGroup({
      id,
      kind,
      label: { key: `views.processMap.group.${kind}` },
      ...(focusStage === undefined ? {} : { emphasis: "context" }),
    });
    lanes.push({ group: id, kind, depth: 0 });
  };
  band(management, PROCESS_MAP_MANAGEMENT_ID, "managementBand");
  for (const row of rows) {
    const department = departments.get(row.department) as Department;
    builder.ensureGroup({
      id: `group:${row.department}`,
      kind: "department",
      element: row.department,
      label: { text: department.name },
    });
    lanes.push({
      group: `group:${row.department}`,
      kind: "department",
      depth: row.depth,
      ...(row.partOf === undefined ? {} : { partOf: row.partOf }),
      ...(row.heading === true ? { heading: true as const } : {}),
      ...(row.titled === true ? { titled: true as const } : {}),
    });
  }
  band(unplaced, PROCESS_MAP_UNPLACED_ID, "unplaced");
  band(support, PROCESS_MAP_SUPPORT_ID, "supportBand");

  const cards = [...management, ...placed, ...unplaced, ...support];
  const drawn = new Set<string>(cards.map((card) => card.process.key));
  const columns: Record<string, number> = {};
  for (const card of cards) {
    const { process } = card;
    const focus =
      focusStage === undefined
        ? undefined
        : card.column !== undefined && card.column === columnOf.get(focusStage)
          ? "focus"
          : "context";
    builder.addNode({
      id: process.key,
      element: process.key,
      kind: "process",
      label: process.name,
      parent: card.row,
      status: [],
      ...(focus === undefined ? {} : { emphasis: focus }),
      details: preset.technicalDetails ? { id: process.key.slice("process:".length) } : {},
    });
    if (card.column !== undefined) columns[process.key] = card.column;
  }

  // The relations each drawn process highlights: its declared follow-ups and predecessors, and
  // the hints to processes placed on this value stream too.
  const relations: ViewProcessRelations[] = [];
  let hintCount = 0;
  for (const card of [...cards].sort((a, b) => compareElementKeys(a.process.key, b.process.key))) {
    const key = card.process.key;
    const own = handOffs[key] as ProcessHandOffs;
    const hints = showHints ? handOffHintsOnStream(handOffs, key, streamKey) : [];
    relations.push({
      process: key,
      predecessors: own.predecessors,
      followUps: own.followUps,
      hints: hints.map((hint) => ({ process: hint.process, data: hint.data })),
    });
    for (const next of own.followUps) {
      if (!drawn.has(next)) continue;
      builder.addEdge({
        id: `followUp:${key}->${next}`,
        kind: "followUp",
        source: key,
        target: next,
        elements: [key, next].sort(compareElementKeys),
      });
    }
    for (const hint of hints) {
      if (!drawn.has(hint.process)) continue;
      hintCount++;
      builder.addEdge({
        id: `handOffHint:${key}->${hint.process}`,
        kind: "handOffHint",
        source: key,
        target: hint.process,
        elements: [key, hint.process].sort(compareElementKeys),
        details: { carries: hint.data },
      });
    }
  }

  const built = builder.build({
    diagnostics: diagnostics.filter(
      (diagnostic) => diagnostic.code.startsWith(MAP_CODE_PREFIX) && diagnostic.code !== HINT_CODE,
    ),
    resolve: (target) => builder.resolve(model, target, false),
    summarizeFindings: preset.summarizeFindings,
    findingDetails: !preset.technicalDetails && !preset.summarizeFindings,
  });

  const related = new Set<ElementKey>();
  for (const relation of relations) {
    related.add(relation.process);
    for (const key of relation.predecessors) related.add(key);
    for (const key of relation.followUps) related.add(key);
    for (const hint of relation.hints) related.add(hint.process);
  }
  const reviewStatuses: Record<string, string> = {};
  for (const card of [...cards].sort((a, b) => compareElementKeys(a.process.key, b.process.key))) {
    const status = processReviewStatus(model, card.process);
    if (status !== undefined) reviewStatuses[card.process.key] = status;
  }
  const processDepartments: Record<string, OrgKey> = {};
  for (const key of [...related].sort(compareElementKeys)) {
    const process = model.elements[key];
    if (process?.kind === "process") processDepartments[key] = process.department;
  }
  const map: ViewProcessMap = {
    valueStream: streamKey,
    valueStreams: streams.map((entry) => entry.valueStream.key),
    stages: stream.stages.map((stage) => stage.key),
    lanes,
    columns,
    relations,
    hints: showHints,
    // The counts for every audience (#265: the page's facts line); Management sees no hints, so
    // its hint count is 0.
    counts: {
      stages: stream.stages.length,
      processes: placed.length + unplaced.length,
      departments: rows.filter((row) => row.heading !== true).length,
      hints: showHints ? hintCount : 0,
    },
    departments: processDepartments,
    refs: elementRefs(model, [
      ...streams.map((entry) => entry.valueStream.key),
      ...related,
      ...Object.values(processDepartments),
      ...rows.map((row) => row.department),
    ]),
    reviewStatuses,
  };
  const graph: ViewGraph = {
    ...built,
    legend: processMapLegend(legendOf(built.nodes, built.edges, built.groups)),
    processMap: map,
  };
  return colourProcessMap(graph, model, request, lanes);
}

const UNSET: ViewLabel = { key: "views.heatmap.property.unset" };
const NO_STATUS: ViewLabel = { key: "views.processMap.colour.noStatus" };

/**
 * „Einfärben nach“ of the process map (#402): every card (and band chip) gets the `propertyFacet`
 * of its process's review status, lifecycle or department, and the graph the
 * `propertyColoring` whose buckets the legend lists (only the values present). Values follow the
 * landscape's rules (`colorLandscape`): an authored `propertyScale` wins over the built-in values
 * and orders the buckets; a process without the property is „ohne Status“ (review status) or
 * „nicht angegeben“ (lifecycle), its bucket last. Departments are ordered as their rows, then by
 * key. The renderer colours the facets (ADR-0039); the graph carries no colour.
 */
function colourProcessMap(
  graph: ViewGraph,
  model: CompanyModel,
  request: ProcessMapRequest,
  lanes: readonly ViewProcessMapLane[],
): ViewGraph {
  const colorBy = request.colorBy ?? "standard";
  if (colorBy === "standard") return graph;
  const property = PROCESS_MAP_COLOR_PROPERTIES[colorBy];
  const byDepartment = colorBy === "department";
  const authored = byDepartment ? undefined : propertyScaleOf(model, property);
  const known = byDepartment ? undefined : wellKnownProperty(property, "process");
  const scale = byDepartment ? [] : (authored?.values ?? known?.values ?? []);
  const laneOrder = new Map<string, number>(
    lanes.flatMap((lane, index) =>
      lane.kind === "department" ? [[lane.group.slice("group:".length), index] as const] : [],
    ),
  );
  const rank = (value: string | undefined) => {
    if (value === undefined) return -1;
    return byDepartment ? (laneOrder.get(value) ?? -1) : scale.indexOf(value);
  };
  const facetOf = (node: ViewNode): ViewPropertyFacet | undefined => {
    const process = model.elements[node.element as ElementKey];
    if (process?.kind !== "process") return undefined;
    if (byDepartment) {
      const department = model.elements[process.department];
      return {
        value: process.department,
        label: { text: department?.name ?? process.department },
      };
    }
    const raw = Object.hasOwn(process.properties, property)
      ? process.properties[property]
      : undefined;
    const canonical =
      raw !== undefined && authored === undefined && known?.type === "value"
        ? wellKnownValue(known, raw)
        : undefined;
    const value = canonical ?? raw;
    if (value === undefined) return { label: colorBy === "reviewStatus" ? NO_STATUS : UNSET };
    const r = rank(value);
    return {
      value,
      label:
        canonical === undefined
          ? { text: value }
          : { key: `${property}.${canonical}`, params: { ns: "enums" } },
      ...(r < 0 ? {} : { grade: heatmapGrade(r, scale.length) }),
    };
  };
  const buckets = new Map<string, { facet: ViewPropertyFacet; items: string[] }>();
  const nodes = graph.nodes.map((node): ViewNode => {
    if (node.kind !== "process") return node;
    const facet = facetOf(node);
    if (facet === undefined) return node;
    const key = facet.value === undefined ? "unset" : `value:${facet.value}`;
    const entry = buckets.get(key) ?? { facet, items: [] };
    entry.items.push(node.id);
    buckets.set(key, entry);
    return { ...node, propertyFacet: facet };
  });
  const ordered: ViewPropertyBucket[] = [...buckets.values()]
    .map(({ facet, items }) => ({
      ...(facet.value === undefined ? {} : { value: facet.value }),
      ...(facet.grade === undefined ? {} : { grade: facet.grade }),
      label: facet.label,
      items: items.sort(compareStrings),
    }))
    .sort((a, b) => {
      if (a.value === undefined || b.value === undefined) {
        return (a.value === undefined ? 1 : 0) - (b.value === undefined ? 1 : 0);
      }
      const ar = rank(a.value);
      const br = rank(b.value);
      if (ar >= 0 && br >= 0) return ar - br;
      if (ar >= 0 || br >= 0) return ar < 0 ? 1 : -1;
      return compareStrings(a.value, b.value);
    });
  const coloring: ViewPropertyColoring = {
    property,
    label: byDepartment
      ? { key: "views.processMap.colour.department" }
      : { key: `wellKnownProperty.${property}`, params: { ns: "enums" } },
    scale: byDepartment ? ordered.flatMap((bucket) => bucket.value ?? []) : [...scale],
    buckets: ordered,
  };
  return { ...graph, nodes, propertyColoring: coloring };
}

/**
 * The map's legend: the card kind, the hint card where hints are drawn, focus and context of a
 * stage focus, the findings. A follow-up line is drawn only for a selection (the canvas's own
 * legend says so), so it has no entry.
 */
function processMapLegend(entries: readonly LegendEntry[]): LegendEntry[] {
  return entries.filter((entry) => entry.facet !== "edge" || entry.value === "handOffHint");
}

/** The value stream drawn: the request's, else the first; undefined when there is none. */
function chosenStream(
  model: CompanyModel,
  streams: readonly OrderedValueStream[],
  request: ProcessMapRequest,
): OrderedValueStream | undefined {
  if (request.valueStream === undefined) return streams[0];
  const element = model.elements[request.valueStream];
  if (element === undefined) throw new ViewRequestError("focusNotFound", request.valueStream);
  if (element.kind !== "valueStream") throw new ViewRequestError("focusKind", request.valueStream);
  return streams.find((entry) => entry.valueStream.key === request.valueStream);
}

/** The departments of an area: the department and every department below it (`partOf`). */
function areaOf(model: CompanyModel, key: OrgKey | undefined): ReadonlySet<OrgKey> | undefined {
  if (key === undefined) return undefined;
  const element = model.elements[key];
  if (element === undefined) throw new ViewRequestError("focusNotFound", key);
  if (element.kind !== "department") throw new ViewRequestError("focusKind", key);
  const area = new Set<OrgKey>([key]);
  const departments = elementsOfKind(model, "department");
  // Grow by parents until nothing joins: a cycle (C4V-ORG-001) ends it too.
  for (let grown = true; grown; ) {
    grown = false;
    for (const department of departments) {
      if (
        !area.has(department.key) &&
        department.partOf !== undefined &&
        area.has(department.partOf)
      ) {
        area.add(department.key);
        grown = true;
      }
    }
  }
  return area;
}

/**
 * The target of a stage head (spec 1.4) for its tooltip: its own `expects` or its stream's, the
 * `avoids` and guidelines of both (`stageTarget`), systems by name; none when there is nothing.
 */
function targetOfStage(
  model: CompanyModel,
  stream: OrderedValueStream,
  stage: OrderedValueStream["stages"][number],
): { readonly stageTarget?: ViewStageTarget } {
  const target = stageTarget(stream.valueStream, stage);
  const name = (key: ElementKey) => model.elements[key]?.name ?? key.slice(key.indexOf(":") + 1);
  const view: ViewStageTarget = {
    expectsCategories: target.expectsCategories,
    expectsSystems: target.expectsSystems.map(name),
    avoidsCategories: target.avoidsCategories,
    avoidsSystems: target.avoidsSystems.map(name),
    guidelines: target.guidelines,
  };
  return Object.values(view).some((list) => list.length > 0) ? { stageTarget: view } : {};
}

/** The focus stage, which must be one of the drawn value stream's. */
function stageOf(
  model: CompanyModel,
  stream: OrderedValueStream,
  key: ProcessMapRequest["stage"],
): ProcessMapRequest["stage"] {
  if (key === undefined) return undefined;
  const element = model.elements[key];
  if (element === undefined) throw new ViewRequestError("focusNotFound", key);
  if (element.kind !== "stage" || element.parent !== stream.valueStream.key)
    throw new ViewRequestError("focusKind", key);
  return key;
}

/** A department row: its depth in the drawn hierarchy and its drawn parent. */
interface Row {
  readonly department: OrgKey;
  readonly depth: number;
  readonly partOf?: OrgKey;
  /** A parent drawn only for its sub-departments. */
  readonly heading?: true;
  /** A top-level department with processes of its own: its row opens with its area's heading. */
  readonly titled?: true;
}

/**
 * The department rows top to bottom: every department with a placed process and the
 * departments above it in the area, a parent before its sub-departments; siblings by the first
 * stage their processes (and their sub-departments') stand on, then by key. So the rows run with
 * the value stream: who starts it on top. A parent without processes of its own is a heading
 * row (`heading`); a top-level department with processes of its own opens with that heading too
 * (`titled`), also without sub-departments, so every area starts alike (#255).
 *
 * A heading above all others (one root without processes of its own, a Geschäftsführung) gets no
 * row: it would look like one more group's heading, holding only the next row. The departments
 * below it are the map's top departments (depth 0), each group with its heading and its
 * sub-departments one indent in (#253), the level the area chips (`processMapAreas` in apps/web)
 * offer.
 */
function departmentRows(
  placed: readonly Card[],
  departments: ReadonlyMap<OrgKey, Department>,
  inArea: (department: OrgKey) => boolean,
): Row[] {
  const first = new Map<OrgKey, number>();
  const drawn = new Set<OrgKey>();
  for (const card of placed) {
    // The department and its parents in the area each start no later than this card.
    const seen = new Set<OrgKey>();
    for (
      let key: OrgKey | undefined = card.process.department;
      key !== undefined && !seen.has(key) && inArea(key) && departments.has(key);
      key = departments.get(key)?.partOf
    ) {
      seen.add(key);
      drawn.add(key);
      first.set(key, Math.min(first.get(key) ?? Number.MAX_SAFE_INTEGER, card.column ?? 0));
    }
  }
  const parentOf = (key: OrgKey) => {
    const parent = departments.get(key)?.partOf;
    return parent !== undefined && drawn.has(parent) && parent !== key ? parent : undefined;
  };
  const children = new Map<OrgKey | undefined, OrgKey[]>();
  for (const key of drawn) {
    const parent = parentOf(key);
    const list = children.get(parent) ?? [];
    list.push(key);
    children.set(parent, list);
  }
  const order = (a: OrgKey, b: OrgKey) =>
    (first.get(a) ?? 0) - (first.get(b) ?? 0) || compareStrings(a, b);
  const rows: Row[] = [];
  const visited = new Set<OrgKey>();
  // A parent without processes of its own is a heading row above its sub-departments.
  const owners = new Set(placed.map((card) => card.process.department));
  const roots = [...(children.get(undefined) ?? [])];
  const lone = roots[0];
  const lifted =
    roots.length === 1 &&
    lone !== undefined &&
    !owners.has(lone) &&
    (children.get(lone)?.length ?? 0) > 0
      ? lone
      : undefined;
  const visit = (key: OrgKey, depth: number) => {
    if (visited.has(key)) return;
    visited.add(key);
    if (key === lifted) {
      for (const child of [...(children.get(key) ?? [])].sort(order)) visit(child, depth);
      return;
    }
    const up = parentOf(key);
    const parent = up === lifted ? undefined : up;
    rows.push({
      department: key,
      depth,
      ...(parent === undefined ? {} : { partOf: parent }),
      ...(owners.has(key) ? {} : { heading: true as const }),
      ...(owners.has(key) && depth === 0 ? { titled: true as const } : {}),
    });
    for (const child of [...(children.get(key) ?? [])].sort(order)) visit(child, depth + 1);
  };
  for (const root of [...(children.get(undefined) ?? [])].sort(order)) visit(root, 0);
  // A cycle of parents (C4V-ORG-001) has no root: its departments still get a row.
  for (const key of [...drawn].sort(order)) visit(key, 0);
  return rows;
}

/** The map of a workspace without a value stream: nothing to draw. */
function emptyMap(request: ProcessMapRequest): ViewGraph {
  const preset = AUDIENCE_PRESETS[request.audience];
  return {
    type: "processMap",
    nodes: [],
    edges: [],
    groups: [],
    badges: [],
    legend: [],
    processMap: {
      valueStreams: [],
      stages: [],
      lanes: [],
      columns: {},
      relations: [],
      hints: false,
      ...(preset.summarizeFindings
        ? {}
        : { counts: { stages: 0, processes: 0, departments: 0, hints: 0 } }),
      departments: {},
      refs: {},
      reviewStatuses: {},
    },
  };
}
