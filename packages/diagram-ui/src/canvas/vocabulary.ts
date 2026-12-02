/**
 * The view-graph vocabulary as the canvas reads it: edge kinds, journey step numbers and the
 * capability fields of `@c4visual/views`, and the display texts of labels and kinds.
 */
import type { CoverageStatus, ElementKind } from "@c4visual/model";
import type { EdgeKind, ViewEdge, ViewLabel, ViewNode } from "@c4visual/views";

/** Edge kinds the canvas draws: those of `@c4visual/views` (`EDGE_KINDS`). */
export type CanvasEdgeKind = EdgeKind;

/** Capability coverage (`CoverageStatus`): no supporting system, exactly one, several. */
export const COVERAGES = ["gap", "single", "overlap"] as const satisfies readonly CoverageStatus[];
export type Coverage = CoverageStatus;

/** Translation function of the `ui` namespace (`useTranslation("ui").t`). */
export type Translate = (key: string, options?: Readonly<Record<string, unknown>>) => string;

/** The 1-based journey step numbers an edge stands for (`edge.details.steps`), sorted. */
export function edgeSteps(edge: Pick<ViewEdge, "details">): readonly number[] {
  const steps = edge.details.steps ?? [];
  return steps.filter((step) => Number.isInteger(step)).sort((a, b) => a - b);
}

/** A capability's coverage (`node.details.coverage`), if the graph provides it. */
export function nodeCoverage(node: ViewNode): Coverage | undefined {
  return node.details.coverage;
}

/** Number of systems supporting a capability (`node.details.supportedBy`), if provided. */
export function supportedByCount(node: ViewNode): number | undefined {
  return node.details.supportedBy?.length;
}

/** Display text of a view label: an element name as it is, an i18n key translated. */
export function labelText(label: ViewLabel, t: Translate): string {
  return "text" in label ? label.text : t(label.key, label.params);
}

/**
 * A card's title: the element's name, a generated title (the lineage diagram's business names), or
 * a summary node's generated title ("Führt 5 Stammdaten-Objekte"; `node.label` is empty there).
 */
export function nodeTitle(
  node: Pick<ViewNode, "label" | "summary" | "title">,
  t: Translate,
): string {
  if (node.title !== undefined) return labelText(node.title, t);
  return node.summary === undefined ? node.label : labelText(node.summary.label, t);
}

/** `enums.elementKind` keys that differ from the model's element kind. */
const ENUM_KIND: Readonly<Partial<Record<ElementKind, string>>> = { attributeGroup: "group" };

/** The element kind's display name (`enums.elementKind`). */
export function kindLabel(kind: string, t: Translate): string {
  return t(`elementKind.${ENUM_KIND[kind as ElementKind] ?? kind}`, { ns: "enums" });
}

/** Joins class names, skipping empty values. */
export function cx(...classes: readonly (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}
