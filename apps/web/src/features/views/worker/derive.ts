/**
 * The pure work of the view worker: derive a view graph from the compiled model and lay it out
 * with ELK, or only derive it for a page that reads its data and draws no diagram (`deriveOnly`).
 * Runs inside the Web Worker (`view.worker.ts`), and directly where there is no Worker (jsdom
 * tests). Same input, same graph and positions (root invariant 2), per language.
 */
import type { Locale } from "@c4visual/i18n";
import type { CompanyModel, Diagnostic, StepSequences } from "@c4visual/model";
import {
  contextArrangement,
  deriveView,
  layoutView,
  type ViewChanges,
  type ViewGraph,
  type ViewRequest,
} from "@c4visual/views";
import { diagnosticLabels, diagnosticMessage } from "../../diagnostics/render";
import { labelTextIn } from "./label-text";

/** What a derivation needs of one compiled commit: the views' model, findings and context. */
export interface DeriveInput {
  readonly model: CompanyModel;
  readonly diagnostics: readonly Diagnostic[];
  readonly stepSequences: StepSequences;
}

export interface DeriveOptions {
  /** A diff and its base model: the landscape shows the change overlay. */
  readonly changes?: ViewChanges;
  /**
   * The language the view is shown in: generated labels (heatmap buckets, edge counts,
   * badges, summary titles) get the room of their text in it. Without one, the room of their
   * nominal lengths, which covers every language.
   */
  readonly locale?: Locale;
  /**
   * Derive the graph without laying it out: no ELK run, no positions and no `layout`, and
   * `locale` is not needed. For a page that reads only the view-specific data (the process
   * editor reads `journey`: the tasks, their badges, the coverage), never for one that draws the
   * graph.
   */
  readonly deriveOnly?: boolean;
  /**
   * The canvas the diagram is drawn in, in px at zoom 1 (`LayoutViewOptions.width`, `height`):
   * the capability map chooses its value-chain columns by it and fills it; other
   * views ignore it.
   */
  readonly width?: number;
  readonly height?: number;
}

/**
 * Derives the view of `request` and lays it out (`deriveView` + `layoutView`); with `deriveOnly`,
 * only derives it.
 */
export async function deriveAndLayout(
  input: DeriveInput,
  request: ViewRequest,
  options: DeriveOptions = {},
): Promise<ViewGraph> {
  const { changes, locale, width, height } = options;
  let graph = deriveView(input.model, request, input.diagnostics, {
    stepSequences: input.stepSequences,
    ...(changes === undefined ? {} : { changes }),
  });
  if (options.deriveOnly === true) return graph;
  if (locale !== undefined && request.audience === "keyUser") {
    const labels = diagnosticLabels(input.model, "keyuser");
    graph = {
      ...graph,
      badges: graph.badges.map((badge) =>
        (badge.kind === "finding" || badge.kind === "findings") && badge.diagnostics !== undefined
          ? {
              ...badge,
              title: badge.diagnostics
                .map((diagnostic) => diagnosticMessage(locale, diagnostic, labels))
                .join("\n"),
            }
          : badge,
      ),
    };
  }
  // A system's context centred, every other view layered (`contextArrangement`).
  const arrangement = contextArrangement(request);
  return layoutView(graph, {
    ...(locale === undefined ? {} : { labelText: labelTextIn(locale) }),
    ...(arrangement === "centred" ? { arrangement } : {}),
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
  });
}
