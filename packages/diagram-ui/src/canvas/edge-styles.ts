/**
 * How edges look: the table from edge kind to line style, and the rules for colour, dashes and
 * arrowheads (docs/design/README.md, Diagrams). Connectors are 1.5px `connector` lines; arrowheads
 * only for real flows; dashes only for manual transfer (blue, info) and risk (orange, warning, e.g.
 * a manual handover / Medienbruch); red only for errors.
 */
import type { ViewEdge } from "@c4visual/views";
import { type CanvasEdgeKind, edgeSteps } from "./vocabulary";

/** How an edge kind is drawn. */
export interface EdgeKindStyle {
  /**
   * Arrowhead for a real flow: data moves to the target (`end`) or out of it (`start`: a leading
   * system is where its data comes from; data edges point from the data to the system). `none`:
   * a relation, not a flow. Bidirectional flows get both heads.
   */
  readonly arrow: "end" | "start" | "none";
  /** A risk by its kind (manual handover / Medienbruch): dashed orange whatever its status. */
  readonly risk?: boolean;
}

const RELATION: EdgeKindStyle = { arrow: "none" };

/**
 * Edge kind → line style: the one table to extend for new edge kinds. Interfaces and consumed data
 * flow to the target, a leading system is the source of its data, a manual handover (Medienbruch)
 * is a risk; process, origin, relationship and maintains are relations (generic style). The data
 * model's references, lines to their headers and related records point to what they reference
 * ("arrows labelled with the role"). The lineage diagram's loads, the tables a KPI reads and
 * the reports a KPI is shown in flow to the target. The process map's follow-ups and hand-off
 * hints point to the process that follows; a hint is solid too (dashes stay manual transfer's):
 * its card says it is a hint.
 */
export const EDGE_KIND_STYLES = {
  interface: { arrow: "end" },
  uses: RELATION,
  leading: { arrow: "start" },
  consumes: { arrow: "end" },
  handover: { arrow: "end", risk: true },
  process: RELATION,
  origin: RELATION,
  relationship: RELATION,
  maintains: RELATION,
  reference: { arrow: "end" },
  partOf: { arrow: "end" },
  relatedFact: { arrow: "end" },
  loadedInto: { arrow: "end" },
  basisFor: { arrow: "end" },
  shownIn: { arrow: "end" },
  followUp: { arrow: "end" },
  handOffHint: { arrow: "end" },
} as const satisfies Readonly<Record<CanvasEdgeKind, EdgeKindStyle>>;

/** Style of edges whose kind is not in the table. */
export const GENERIC_EDGE_STYLE: EdgeKindStyle = RELATION;

export function edgeKindStyle(kind: string): EdgeKindStyle {
  return Object.hasOwn(EDGE_KIND_STYLES, kind)
    ? EDGE_KIND_STYLES[kind as CanvasEdgeKind]
    : GENERIC_EDGE_STYLE;
}

/** React Flow edge type of a kind: the kind itself, `generic` for kinds not in the table. */
export function edgeTypeOf(kind: string): string {
  return Object.hasOwn(EDGE_KIND_STYLES, kind) ? kind : "generic";
}

/** Line colour: neutral, manual (info), risk (warning), error. */
export type EdgeTone = "connector" | "info" | "warning" | "error";

export type Stroke = EdgeTone | "selected";

/** Stroke per tone, as design tokens. */
export const STROKE: Readonly<Record<Stroke, string>> = {
  connector: "var(--c4v-connector)",
  info: "var(--c4v-info-line)",
  warning: "var(--c4v-warning-line)",
  error: "var(--c4v-error-line)",
  selected: "var(--c4v-accent)",
};

/** The one dash pattern (manual and risk edges). */
export const DASH = "6 6";

/** What decides an edge's look besides its kind. */
export type EdgeFacts = Pick<ViewEdge, "severity" | "status" | "bidirectional" | "details"> &
  Pick<Partial<ViewEdge>, "bundle">;

export function edgeTone(edge: EdgeFacts, style: EdgeKindStyle): EdgeTone {
  if (edge.severity === "error") return "error";
  if (style.risk || edge.severity === "warning") return "warning";
  if (edge.status.includes("manual")) return "info";
  return "connector";
}

export function isDashed(tone: EdgeTone): boolean {
  return tone === "info" || tone === "warning";
}

/**
 * Journey edges with step numbers are sequence flows: they get a head even if their kind has none.
 * A bundled edge (`edge.bundle`, and the lines of one look between two boxes since
 * 2026-11-16) stands for edges in either direction: no head.
 */
export function edgeArrows(
  edge: EdgeFacts,
  style: EdgeKindStyle,
): { readonly start: boolean; readonly end: boolean } {
  if (edge.bundle !== undefined) return { start: false, end: false };
  const arrow = style.arrow === "none" && edgeSteps(edge).length > 0 ? "end" : style.arrow;
  if (arrow === "none") return { start: false, end: false };
  return {
    start: arrow === "start" || edge.bidirectional,
    end: arrow === "end" || edge.bidirectional,
  };
}
