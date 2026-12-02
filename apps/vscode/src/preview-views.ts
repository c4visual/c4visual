/**
 * The language server's half of the preview: `c4v/view` answers the view of a
 * declaration from the server's newest compile, which it already holds. `previewTarget` of
 * `@c4visual/views` picks the view (audience Expert, as the web editor's "Vorschau" for an
 * Expert), `deriveView` and `layoutView` (elkjs, in this Node process) draw it, and
 * `elementDetails` gives the list under the canvas. The extension and its webview get the laid-out
 * graph and the lists and only render them.
 */
import type { CompileResult } from "@c4visual/engine";
import {
  type CompanyModel,
  type ElementKey,
  isElementKey,
  type ModelElement,
  parseElementKey,
} from "@c4visual/model";
import {
  deriveView,
  elementDetails,
  itemElement,
  layoutView,
  previewTarget,
  type ViewGraph,
} from "@c4visual/views";
import {
  CHECKOUT_REF,
  PREVIEW_AUDIENCE,
  PREVIEW_FACTS,
  type PreviewFact,
  type PreviewGraph,
  readCollapsed,
} from "./protocol";

function elementOf(model: CompanyModel, key: string): ModelElement | undefined {
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  return Object.hasOwn(elements, key) ? elements[key] : undefined;
}

/**
 * The name the meta line gives an element: parts after their system ("ERP · Vertrieb"), an
 * attribute group after its object; the DSL path when the model lacks it. As the web editor's
 * `qualifiedName` (apps/web/src/features/views/names.ts; an app does not import an app).
 */
export function qualifiedName(model: CompanyModel, key: string): string {
  const element = elementOf(model, key);
  if (element === undefined) return parseElementKey(key as ElementKey)?.path ?? key;
  if (element.kind === "module" || element.kind === "container" || element.kind === "component") {
    const parent = elementOf(model, element.parent);
    if (parent !== undefined) return `${qualifiedName(model, parent.key)} · ${element.name}`;
  }
  if (element.kind === "attributeGroup") {
    const parent = elementOf(model, element.parent);
    if (parent !== undefined) return `${parent.name} · ${element.name}`;
  }
  return element.name;
}

/**
 * The first details of every element `graph` draws and of `key` (`PreviewGraph.facts`), element
 * values as their names (as the web editor's preview: no links).
 */
export function previewFacts(
  model: CompanyModel,
  graph: ViewGraph,
  key: string,
): Readonly<Record<string, readonly PreviewFact[]>> {
  const items = [...graph.nodes, ...graph.groups, ...graph.edges].map((item) =>
    itemElement(graph, item.id),
  );
  const facts: Record<string, readonly PreviewFact[]> = {};
  for (const element of [key, ...items]) {
    if (element === undefined || Object.hasOwn(facts, element)) continue;
    const details = elementDetails(model, element);
    if (details === undefined) continue;
    facts[element] = details.slice(0, PREVIEW_FACTS).map((fact) => ({
      name: fact.name,
      ...(fact.property === undefined ? {} : { property: fact.property }),
      values: fact.values.map((value) =>
        value.kind === "element" ? { kind: "text", text: qualifiedName(model, value.key) } : value,
      ),
    }));
  }
  return facts;
}

/** A compile of the server, numbered: `PreviewGraph.version`. */
export interface NumberedCompile {
  readonly version: number;
  readonly result: CompileResult;
}

/**
 * Answers `c4v/view` requests. The last laid-out graph and its lists are kept per compile and
 * request, so moving the cursor between declarations of one view (a system and its modules) runs
 * ELK once. A landscape's request takes the collapsed groups of the params
 * (`ViewParams.collapsed`), so they are part of the cached request too.
 */
export class PreviewViews {
  private cached:
    | {
        readonly version: number;
        readonly request: string;
        readonly graph: Promise<{
          readonly graph: ViewGraph;
          readonly facts: PreviewGraph["facts"];
        }>;
      }
    | undefined;

  /**
   * The view of `key` in `compile`, a landscape with the groups `collapsed` names drawn collapsed
   * (`readCollapsed`: anything else draws none); `null` when the compile lacks the key (an id
   * being typed, a file that does not parse) or the view does not derive: the preview keeps what
   * it shows.
   */
  async view(
    compile: NumberedCompile | undefined,
    key: unknown,
    collapsed?: unknown,
  ): Promise<PreviewGraph | null> {
    if (compile === undefined || !isElementKey(key)) return null;
    const { version, result } = compile;
    const picked = previewTarget(result.model, key, {
      audience: PREVIEW_AUDIENCE,
      ref: CHECKOUT_REF,
    });
    if (picked === undefined) return null;
    const groups = readCollapsed(collapsed);
    const target =
      groups === undefined || picked.request.type !== "landscape"
        ? picked
        : { ...picked, request: { ...picked.request, collapsed: groups } };
    const request = JSON.stringify(target.request);
    if (this.cached?.version !== version || this.cached.request !== request) {
      const graph = (async () => {
        const laidOut = await layoutView(
          deriveView(result.model, target.request, result.diagnostics, {
            stepSequences: result.stepSequences,
          }),
        );
        return { graph: laidOut, facts: previewFacts(result.model, laidOut, target.key) };
      })();
      this.cached = { version, request, graph };
    }
    const { graph } = this.cached;
    let laidOut: { readonly graph: ViewGraph; readonly facts: PreviewGraph["facts"] };
    try {
      laidOut = await graph;
    } catch {
      // `ViewRequestError` (a focus the view cannot show) or a failed layout.
      if (this.cached?.graph === graph) this.cached = undefined;
      return null;
    }
    return {
      version,
      target,
      ...(target.focus === undefined
        ? {}
        : { focusName: qualifiedName(result.model, target.focus) }),
      graph: laidOut.graph,
      facts: laidOut.facts,
    };
  }
}
