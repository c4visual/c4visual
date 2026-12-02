/**
 * What the extension and its language server agree on (the language server and the preview's requests).
 * Pure and without imports at run time: both bundles take it, and the extension's bundle stays free
 * of the language packages.
 */
import type { Locale } from "@c4visual/i18n";
import type { FactName, PreviewTarget, ViewGraph } from "@c4visual/views";

/**
 * The URI scheme of workspace documents on the language server: `c4visual:/catalog/systems.c4v`
 * (`WORKSPACE_URI_SCHEME` of `@c4visual/dsl`, named again here so the extension needs no dsl). The
 * client's URI converters map `file:///<root>/<path>` to it and back.
 */
export const WORKSPACE_SCHEME = "c4visual";

/**
 * A folder `FolderWorkspace` never reads: `node_modules` or a dot-folder (`.git`, `.vscode`).
 * The client drops file events inside one, the server ignores them.
 */
export function isSkippedFolder(name: string): boolean {
  return name.startsWith(".") || name === "node_modules";
}

/**
 * How long the server waits after a change (a buffer edit, a file event) for the next one before
 * it compiles (ms): the web editor's `UPDATE_DEBOUNCE_MS`. A compile of a whole workspace, not of
 * the changed file only, so keystrokes coalesce. The parser is shared between new service sets,
 * and a session builds its services once, so a session update stays cheap.
 */
export const UPDATE_DEBOUNCE_MS = 150;

/** The client's `initializationOptions`: which checkout the server reads and in what language. */
export interface ServerInitOptions {
  /** The checkout's root folder (the folder holding `c4visual.json`) as a file system path. */
  readonly root?: string;
  /** The language of diagnostics, hover labels and rename refusals (`uiLocale`). */
  readonly locale?: Locale;
}

/** `initializationOptions` as the server reads them: unknown fields and wrong types dropped. */
export function readInitOptions(value: unknown): ServerInitOptions {
  if (typeof value !== "object" || value === null) return {};
  const { root, locale } = value as Record<string, unknown>;
  return {
    ...(typeof root === "string" && root !== "" ? { root } : {}),
    ...(locale === "de" || locale === "en" ? { locale } : {}),
  };
}

/**
 * The declaration at a position (`DECLARATION_AT_REQUEST` of `@c4visual/dsl/lsp`, spelled out here
 * so the extension needs no dsl; a test compares them). Params: LSP `TextDocumentPositionParams`;
 * result: `{ key, kind, range }` or `null`.
 */
export const DECLARATION_AT_REQUEST = "c4v/declarationAt";

/**
 * The key of a `c4v/declarationAt` answer, or `undefined` for `null` and anything that is no
 * declaration: a cancelled or failed request's error object can arrive as a result (the dsl's
 * server throws it instead, and this guard stays, as the web client's `isDeclarationAt`).
 * The server checks the key again when the preview asks for its view.
 */
export function declarationKey(answer: unknown): string | undefined {
  if (typeof answer !== "object" || answer === null) return undefined;
  const { key, kind } = answer as { key?: unknown; kind?: unknown };
  return typeof key === "string" && key !== "" && typeof kind === "string" ? key : undefined;
}

/**
 * The preview's view of a declaration: the server picks it with `previewTarget`
 * (audience Expert) on its newest compile, derives and lays it out. Params: `ViewParams`; result:
 * `PreviewGraph`, or `null` while that compile lacks the key (still being typed) or its view does
 * not derive: the preview keeps what it shows.
 */
export const VIEW_REQUEST = "c4v/view";

/** After every compile the server tells the client, so a preview asks for its view again. */
export const MODEL_CHANGED_NOTIFICATION = "c4v/modelChanged";

/** The audience mode of the preview's views: Experts edit `.c4v` files. */
export const PREVIEW_AUDIENCE = "expert";

/** The `ref` of the preview's view requests: the checkout on disk with its open buffers. */
export const CHECKOUT_REF = "checkout";

export interface ViewParams {
  /** The declaration's key (`c4v/declarationAt`), the pinned one or the one the cursor is in. */
  readonly key: string;
  /**
   * The groups of a landscape drawn collapsed (`ViewGroup.id`s, `LandscapeRequest.collapsed`): the
   * preview's own state for the declaration, toggled by a group's chevron. Absent: none, the
   * landscape is drawn expanded. Ignored by every other view.
   */
  readonly collapsed?: readonly string[];
}

/** At most this many collapsed group ids in a `c4v/view` request; a longer list is ignored. */
export const MAX_COLLAPSED_GROUPS = 1000;

/**
 * `ViewParams.collapsed` as the server reads it: the distinct ids sorted (one cache entry and one
 * view per set, whatever the order), `undefined` for no group, an empty list, a list with anything
 * but non-empty strings or one longer than `MAX_COLLAPSED_GROUPS`.
 */
export function readCollapsed(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_COLLAPSED_GROUPS) {
    return undefined;
  }
  if (!value.every((id): id is string => typeof id === "string" && id !== "")) return undefined;
  return [...new Set(value)].sort();
}

/**
 * The groups to draw collapsed once the chevron of `group` was pressed on `graph`: the set asked
 * for so far (`stored`, also when its answer has not arrived yet), without ids `graph` has no
 * group for, with `group` added or taken out, sorted (the rule of the web app's
 * `toggledCollapsed`, without its URL form). The stored set, not `graph`, is the start: two
 * presses before the first answer then both count. `undefined` when `graph` has no group
 * `group` can collapse.
 */
export function toggledGroups(
  graph: Pick<ViewGraph, "groups">,
  stored: readonly string[],
  group: string,
): readonly string[] | undefined {
  if (!graph.groups.some((candidate) => candidate.id === group && candidate.collapsible === true)) {
    return undefined;
  }
  const known = new Set(graph.groups.map((candidate) => candidate.id));
  const collapsed = stored.filter((id) => known.has(id));
  return (
    collapsed.includes(group) ? collapsed.filter((id) => id !== group) : [...collapsed, group]
  ).sort();
}

/** The answer of `c4v/view`. */
export interface PreviewGraph {
  /** The compile the view is from: it counts up with every compile of the server. */
  readonly version: number;
  /** What `previewTarget` picked: the view, its focus and the item to select. */
  readonly target: PreviewTarget;
  /** The focus's name for the meta line ("Systemkontext CRM"), parts after their system. */
  readonly focusName?: string;
  /** The view graph, laid out (`deriveView` + `layoutView`). */
  readonly graph: ViewGraph;
  /**
   * The list under the canvas ("Auswahl" and the first `PREVIEW_FACTS` details, `elementDetails`
   * of `@c4visual/views`) for every element the graph draws and the declaration itself, by key: a
   * click on the canvas selects another item. Element values come as their names.
   */
  readonly facts: Readonly<Record<string, readonly PreviewFact[]>>;
}

/** How many details the list under the canvas shows, as the web editor's preview (design). */
export const PREVIEW_FACTS = 6;

/** A fact's value: text (element values as their names, `mono` for DSL text) or an enum value. */
export type PreviewFactValue =
  | { readonly kind: "text"; readonly text: string; readonly mono?: boolean }
  /** Labelled `enums:<set>.<value>` in the webview's language. */
  | { readonly kind: "enum"; readonly set: string; readonly value: string | number };

/** A detail of the list: labelled `explore.element.fact.<name>`; a `property` by its key. */
export interface PreviewFact {
  readonly name: FactName | "property";
  readonly property?: string;
  readonly values: readonly PreviewFactValue[];
}

export interface ModelChangedParams {
  /** The version of the new compile (`PreviewGraph.version`). */
  readonly version: number;
}
