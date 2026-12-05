import type { CompanyModel, Diagnostic } from "@c4visual/model";
import { AUDIENCE_PRESETS } from "./audience";
import { bundleEdges } from "./bundle-edges";
import { deriveHeatmap } from "./capabilities/derive-heatmap";
import { baseRequest, overlayChanges } from "./changes";
import { deriveDataModel } from "./data-model/derive-data-model";
import { ViewRequestError } from "./errors";
import { deriveJourney } from "./journey/derive-journey";
import { cardEmptyGroups, collapseGroups } from "./landscape/collapse";
import { deriveLandscape, LEADING_DATA_SUMMARY_ID } from "./landscape/derive-landscape";
import { neighbourhood } from "./landscape/neighbourhood";
import { colorLandscape } from "./landscape/property-coloring";
import { deriveLineage } from "./lineage/derive-lineage";
import { deriveMasterDataMap } from "./master-data/derive-master-data-map";
import { deriveProcessMap } from "./process-map/derive-process-map";
import type {
  Audience,
  LandscapeRequest,
  ViewChanges,
  ViewContext,
  ViewEdge,
  ViewGraph,
  ViewRequest,
} from "./types";

/**
 * Derives the view graph for a request from a compiled model (ADR-0015: views are derived, not
 * declared). Pure and deterministic: the same model, diagnostics, request and context give a
 * deep-equal graph. Positions are added by `layoutView`.
 *
 * @param diagnostics The compile's findings; those with a `target` in the view become badges and
 *   set the `severity` of the node, edge or group they are about.
 * @param context The BPMN step order per process (process journey), as the process rules get it;
 *   without it, processes run in their written step order. With `changes` (a diff and its base
 *   model), the landscape, the process journey and the Stammdaten map mark what the comparison
 *   added, changed and removed, removed elements as ghosts (`overlayChanges`); the capability
 *   heatmap, the data model and the lineage diagram ignore it (no approved look marks a tile; none
 *   marks the data model diagram either).
 * @throws ViewRequestError if the request cannot be derived (missing or unsuitable focus).
 */
export function deriveView(
  model: CompanyModel,
  request: ViewRequest,
  diagnostics: readonly Diagnostic[] = [],
  context: ViewContext = {},
): ViewGraph {
  const graph = deriveGraph(model, request, diagnostics, context);
  // Several relations between the same two boxes are one line (cleaner lines, 2026-11-16).
  // The data model's edges are already one per pair, labelled with their roles, which a count
  // would replace: it skips the bundling and keeps its labels for every audience.
  // So does the lineage diagram: its lines name the columns and loads. The process map's lines
  // are relations between cards, each drawn on its own for a selection.
  if (request.type === "dataModel" || request.type === "lineage" || request.type === "processMap")
    return graph;
  return withEdgeLabels(bundleEdges(graph, model), request.audience);
}

function deriveGraph(
  model: CompanyModel,
  request: ViewRequest,
  diagnostics: readonly Diagnostic[],
  context: ViewContext,
): ViewGraph {
  switch (request.type) {
    case "landscape": {
      const graph = deriveLandscape(model, request, diagnostics);
      const compared =
        context.changes === undefined
          ? graph
          : compareLandscape(graph, model, request, context.changes);
      // Collapsed groups fold the finished graph, ghosts and change marks included.
      const nearby = neighbourhood(compared, model, request);
      // A group without cards is a compact card, never an empty frame (2026-11-17).
      const collapsed = cardEmptyGroups(collapseGroups(nearby, model, request));
      return colorLandscape(collapsed, nearby, model, request, context.changes?.base);
    }
    case "processJourney": {
      const graph = deriveJourney(model, request, diagnostics, context);
      const { changes } = context;
      if (changes === undefined) return graph;
      const sequences = changes.stepSequences;
      return compareWith(graph, model, changes, () =>
        deriveJourney(
          changes.base,
          baseRequest(request, changes.diff),
          [],
          sequences === undefined ? {} : { stepSequences: sequences },
        ),
      );
    }
    case "masterDataMap": {
      const graph = deriveMasterDataMap(model, request, diagnostics);
      const { changes } = context;
      if (changes === undefined) return graph;
      return compareWith(graph, model, changes, () =>
        deriveMasterDataMap(changes.base, baseRequest(request, changes.diff), []),
      );
    }
    case "capabilityHeatmap":
      return deriveHeatmap(model, request, diagnostics);
    case "dataModel":
      return deriveDataModel(model, request, diagnostics);
    case "lineage":
      return deriveLineage(model, request, diagnostics);
    case "processMap":
      return deriveProcessMap(model, request, diagnostics);
    default:
      throw new ViewRequestError("unsupportedType");
  }
}

/**
 * The landscape with the change overlay; the base's view of the same request places the ghosts.
 * The base folds the Stammdaten a hub leads exactly when the head does, so a comparison
 * that crosses `LEADING_DATA_SUMMARY_MIN` still pairs the base's nodes and edges with the head's.
 */
function compareLandscape(
  graph: ViewGraph,
  model: CompanyModel,
  request: LandscapeRequest,
  changes: ViewChanges,
): ViewGraph {
  const foldLeadingData = graph.nodes.some((node) => node.id === LEADING_DATA_SUMMARY_ID);
  return compareWith(graph, model, changes, () =>
    deriveLandscape(changes.base, baseRequest(request, changes.diff), [], { foldLeadingData }),
  );
}

/**
 * `graph` with the change overlay, placed by the base's view of the same request (`deriveBase`,
 * without findings). A base without such a view (a focus the comparison added) draws no ghosts.
 */
function compareWith(
  graph: ViewGraph,
  model: CompanyModel,
  changes: ViewChanges,
  deriveBase: () => ViewGraph,
): ViewGraph {
  let base: ViewGraph | undefined;
  try {
    base = deriveBase();
  } catch (error) {
    if (!(error instanceof ViewRequestError)) throw error;
  }
  return overlayChanges(graph, base, model, changes);
}

/**
 * Where the audience hides edge labels that hold text only (`AudiencePreset.edgeTextLabels`), marks
 * every edge whose label row would show its label alone, without journey steps or badges, as
 * `labelOnDemand`. Runs on the finished graph (after the change overlay), so the rule sees every
 * badge and step the canvas draws at the edge. A bundled edge's count is always drawn: it is what
 * the overview of collapsed groups shows.
 */
function withEdgeLabels(graph: ViewGraph, audience: Audience): ViewGraph {
  if (AUDIENCE_PRESETS[audience].edgeTextLabels) return graph;
  const badged = new Set(graph.badges.map((badge) => badge.target));
  const textOnly = (edge: ViewEdge) =>
    edge.label !== undefined &&
    edge.bundle === undefined &&
    (edge.details.steps ?? []).length === 0 &&
    !badged.has(edge.id);
  if (!graph.edges.some(textOnly)) return graph;
  const edges = graph.edges.map((edge) =>
    textOnly(edge) ? { ...edge, labelOnDemand: true as const } : edge,
  );
  return { ...graph, edges };
}
