/**
 * A small hand-built, laid-out view graph for the canvas tests: one node per drawn kind, every
 * edge style, badges and a legend. Positions are absolute, as `layoutView` returns them.
 */
import type { CanvasEdgeKind } from "@c4visual/diagram-ui";
import type {
  LegendEntry,
  ViewBadge,
  ViewEdge,
  ViewEdgeDetails,
  ViewGraph,
  ViewGroup,
  ViewNode,
  ViewNodeDetails,
} from "@c4visual/views";

type NodeSpec = Omit<ViewNode, "element" | "status" | "details"> & {
  readonly status?: ViewNode["status"];
  readonly details?: ViewNodeDetails;
};

function node(spec: NodeSpec): ViewNode {
  return {
    status: [],
    ...spec,
    element: spec.id as ViewNode["element"],
    details: spec.details ?? {},
  };
}

type EdgeSpec = Omit<
  ViewEdge,
  "id" | "kind" | "elements" | "bidirectional" | "status" | "details"
> & {
  readonly id?: string;
  /** Every kind of `@c4visual/views`, and one it does not know (generic style). */
  readonly kind: CanvasEdgeKind | "futureKind";
  readonly bidirectional?: boolean;
  readonly status?: ViewEdge["status"];
  readonly details?: ViewEdgeDetails;
};

function edge(spec: EdgeSpec): ViewEdge {
  return {
    id: spec.id ?? `edge:${spec.kind}:${spec.source}|${spec.target}`,
    elements: [],
    bidirectional: false,
    status: [],
    details: {},
    ...spec,
  } as unknown as ViewEdge;
}

const groups: ViewGroup[] = [
  {
    id: "group:external",
    kind: "external",
    category: "external",
    label: { key: "views.landscape.group.external" },
    layout: { x: 720, y: 0, width: 220, height: 160 },
  },
  {
    id: "group:level:isa4",
    kind: "level",
    category: "isa4",
    label: { key: "views.landscape.group.level.isa4" },
    layout: { x: 0, y: 0, width: 700, height: 220 },
  },
  {
    id: "group:level:ot",
    kind: "level",
    category: "ot",
    label: { key: "views.landscape.group.level.ot" },
    layout: { x: 0, y: 240, width: 700, height: 200 },
  },
  {
    id: "group:org:vertrieb",
    kind: "department",
    element: "org:vertrieb",
    label: { text: "Vertrieb" },
    layout: { x: 0, y: 460, width: 300, height: 120 },
  },
];

const nodes: ViewNode[] = [
  node({
    id: "capability:qualitaet",
    kind: "capability",
    label: "Qualitätsprüfung",
    details: { coverage: "gap", supportedBy: [] },
    layout: { x: 400, y: 480, width: 180, height: 56 },
  }),
  node({
    id: "data:material",
    kind: "masterData",
    label: "Materialstamm",
    layout: { x: 400, y: 280, width: 160, height: 56 },
  }),
  node({
    id: "element:erp",
    kind: "system",
    label: "ERP",
    parent: "group:level:isa4",
    category: "isa4",
    emphasis: "focus",
    details: { systemCategory: "erp", id: "erp" },
    layout: { x: 24, y: 40, width: 300, height: 160 },
  }),
  node({
    id: "element:erp.vertrieb",
    kind: "module",
    label: "Vertrieb (ERP)",
    parent: "element:erp",
    category: "isa4",
    layout: { x: 48, y: 100, width: 140, height: 56 },
  }),
  node({
    id: "element:kalkulation",
    kind: "system",
    label: "Kalkulation.xlsx",
    parent: "group:level:isa4",
    category: "isa4",
    status: ["local"],
    details: { systemCategory: "spreadsheet" },
    layout: { x: 400, y: 40, width: 160, height: 56 },
  }),
  node({
    id: "element:lieferant",
    kind: "actor",
    label: "Lieferant",
    parent: "group:external",
    category: "external",
    layout: { x: 744, y: 40, width: 160, height: 56 },
  }),
  node({
    id: "element:montage",
    kind: "zone",
    label: "Montage",
    parent: "group:level:ot",
    category: "ot",
    layout: { x: 24, y: 280, width: 300, height: 140 },
  }),
  node({
    id: "element:montage.sps",
    kind: "asset",
    label: "SPS Montage",
    parent: "element:montage",
    category: "ot",
    severity: "warning",
    details: { assetKind: "plc" },
    layout: { x: 48, y: 330, width: 140, height: 56 },
  }),
  node({
    id: "process:order-to-cash",
    kind: "process",
    label: "Order-to-Cash",
    parent: "group:org:vertrieb",
    layout: { x: 24, y: 500, width: 160, height: 56 },
  }),
];

const edges: ViewEdge[] = [
  edge({
    id: "edge:interface:preise",
    kind: "interface",
    source: "element:erp",
    target: "element:kalkulation",
    label: { text: "Preise" },
    status: ["manual"],
    layout: {
      points: [
        { x: 324, y: 68 },
        { x: 400, y: 68 },
      ],
      label: { x: 340, y: 52, width: 40, height: 16 },
    },
  }),
  edge({
    id: "edge:interface:edi",
    kind: "interface",
    source: "element:erp",
    target: "element:lieferant",
    bidirectional: true,
    label: { key: "views.landscape.edge.interfaces", params: { count: 2 } },
    layout: {
      points: [
        { x: 174, y: 40 },
        { x: 174, y: 20 },
        { x: 824, y: 20 },
        { x: 824, y: 40 },
      ],
    },
  }),
  edge({
    kind: "handover",
    source: "element:kalkulation",
    target: "element:erp",
    details: { steps: [2, 1] },
    layout: {
      points: [
        { x: 480, y: 96 },
        { x: 480, y: 180 },
        { x: 324, y: 180 },
      ],
    },
  }),
  edge({ kind: "leading", source: "data:material", target: "element:erp" }),
  edge({ kind: "consumes", source: "data:material", target: "element:kalkulation" }),
  edge({ kind: "uses", source: "group:org:vertrieb", target: "element:erp" }),
  edge({ kind: "process", source: "process:order-to-cash", target: "element:erp.vertrieb" }),
  edge({ kind: "maintains", source: "group:org:vertrieb", target: "data:material" }),
  edge({ kind: "futureKind", source: "capability:qualitaet", target: "element:erp" }),
].sort((a, b) => (a.id < b.id ? -1 : 1));

export const HANDOVER = "edge:handover:element:kalkulation|element:erp";

const badges: ViewBadge[] = [
  {
    id: "badge:element:montage.sps:C4V-OT-001",
    kind: "finding",
    target: "element:montage.sps",
    label: { key: "views.badge.finding", params: { code: "C4V-OT-001", count: 1 } },
    count: 1,
    code: "C4V-OT-001",
    severity: "warning",
  },
  {
    id: "badge:group:org:vertrieb:findings",
    kind: "findings",
    target: "group:org:vertrieb",
    label: { key: "views.badge.findings", params: { count: 2 } },
    count: 2,
    severity: "info",
    codes: ["C4V-SYS-001"],
  },
  {
    id: `badge:${HANDOVER}:C4V-PROC-001`,
    kind: "finding",
    target: HANDOVER,
    label: { key: "views.badge.finding", params: { code: "C4V-PROC-001", count: 1 } },
    count: 1,
    code: "C4V-PROC-001",
    severity: "warning",
  },
  {
    id: "badge:element:montage:collapsed",
    kind: "collapsed",
    target: "element:montage",
    label: { key: "views.badge.collapsed.asset", params: { count: 3 } },
    count: 3,
    elementKind: "asset",
  },
];

const legend: LegendEntry[] = (
  [
    ["kind", "system"],
    ["kind", "asset"],
    ["category", "external"],
    ["status", "local"],
    ["status", "manual"],
    ["emphasis", "focus"],
    ["edge", "interface"],
    ["edge", "handover"],
    ["step", "number"],
    ["severity", "warning"],
  ] as const
).map(([facet, value]) => ({ facet, value, label: { key: `views.legend.${facet}.${value}` } }));

export const GRAPH: ViewGraph = {
  type: "landscape",
  nodes,
  edges,
  groups,
  badges,
  legend,
  layout: { width: 940, height: 600 },
};
