// Completion at reference positions: only the accepted kinds (spec §16), local names before full
// paths (spec §4), display names as detail and filter text, then the keywords valid there. Value
// positions of closed sets offer their values, those of open sets their known values; declaration
// keywords also come as snippets. Inside `properties` the well-known keys of the element's kind
// and their values are offered (spec §5).

import { WELL_KNOWN_PROPERTIES, wellKnownProperty } from "@c4visual/model";
import {
  type AstNode,
  type AstNodeDescription,
  AstUtils,
  GrammarAST,
  type IndexManager,
  type LangiumDocuments,
  type ReferenceInfo,
  type Stream,
  stream,
} from "langium";
import {
  type CompletionAcceptor,
  type CompletionContext,
  type CompletionProviderOptions,
  type CompletionValueItem,
  DefaultCompletionProvider,
  type NextFeature,
} from "langium/lsp";
import * as ast from "../generated/ast.js";
import { compareStrings, keywordOfType } from "../names.js";
import { wellKnownKindOf } from "../property-values.js";
import { referencePosition } from "../reference-positions.js";
import { isLocalDescription } from "../scope-computation.js";
import { preferredDeclaration } from "../scope-levels.js";
import type { C4visualScopeProvider } from "../scope-provider.js";
import { sourceFileArea } from "../source-files.js";
import {
  completionTemplates,
  DECLARATION_TEMPLATES,
  declarationPlaceAt,
  type PlaceholderText,
  type TemplatePlace,
  templateSnippet,
} from "../templates.js";
import { closedValueSet, openValueSet } from "../value-checks.js";
import { workspaceFilePath } from "../workspace-session.js";
import { declarationInfo, displayNameOf, type HoverFormatter } from "./hover.js";
import type { C4visualLspServices } from "./lsp-module.js";

/**
 * The keywords a template can start with (`completionTemplates`): each template's first word,
 * and the word after `local`.
 */
const TEMPLATE_WORDS: ReadonlySet<string> = new Set(
  DECLARATION_TEMPLATES.flatMap(({ keyword }) => {
    const [first, second] = keyword.split(" ");
    return first === "local" && second !== undefined ? [first, second] : [first ?? ""];
  }),
);

/** A `CompletionList` of the language server protocol. */
type CompletionList = Awaited<ReturnType<DefaultCompletionProvider["getCompletion"]>>;

/** A `CompletionItem` of the language server protocol. */
type CompletionItem = NonNullable<CompletionList>["items"][number];

/** A reference candidate with its scope level (0 = innermost). */
interface RankedDescription extends AstNodeDescription {
  readonly level: number;
}

/** LSP `CompletionItemKind.EnumMember`: a value of a closed set. */
const VALUE_KIND = 20;
/** LSP `CompletionItemKind.Value`: a known value of an open set, a suggestion only. */
const KNOWN_VALUE_KIND = 12;
/** LSP `CompletionItemKind.Property`: a well-known property key. */
const PROPERTY_KIND = 10;
/** LSP `CompletionItemKind.Snippet`. */
const SNIPPET_KIND = 15;
/** LSP `InsertTextFormat.Snippet`. */
const SNIPPET_FORMAT = 2;

/** The `trigger schedule "<text>"` form as a snippet. */
const SCHEDULE_SNIPPET = 'schedule "$1"';

/**
 * Langium's completion with the language's own rules:
 *
 * - **References** offer the names visible at the position (`C4visualScopeProvider.scopeLevels`)
 *   whose target is an accepted kind of the position (spec §16, `referencePosition`): a name is
 *   offered once, by the declaration it resolves to, so a name that resolves to a wrong-kind
 *   declaration is not offered. Local names (system parts, department-scoped names) come before
 *   full paths; within a level the order is by name (code units). A full path is not offered when a
 *   shorter name at an inner level resolves to the same declaration (inside `einkauf`, `tabelle`
 *   but not `einkauf.tabelle`). `detail` is the declaration keyword, `labelDetails.description`
 *   the display name, and the display name also matches what was typed (`filterText`), so
 *   `Materialst` finds `material`. The documentation is the hover.
 * - **Keywords** follow the names: those the grammar accepts there, without punctuation,
 *   and at the top level of a department file only `department`, of a catalog file every
 *   declaration but `department` (C4V-FILE-002).
 * - **Values** of a closed set (`closedValueSet`: process `category`, `trigger`, asset `kind`,
 *   `level`; spec 1.1 field `type`, measure `aggregation`, `overTime`, `direction`, `snapshot`;
 *   spec 1.2 schema `dialect`, table `kind`, column `history`) at its value position, in the
 *   model's order, instead of the soft keyword `manual`.
 *   Open sets (`openValueSet`: system `category`, `protocol`, `format`) offer their known values
 *   the same way, as suggestions (kind `Value`): `manual` only where it is one (`protocol`,
 *   C4V-IF-002), not as the grammar's soft keyword at `category` and `format`.
 * - **Snippets:** a client with snippet support also gets the declaration templates that fit the
 *   position (`@c4visual/dsl/templates`, the editor's „Bausteine“) as snippets right after
 *   their keyword (`system ${1:id} "${2:Name}" {…}`, the placeholders' words from
 *   `placeholderText`): `measure` twice (from data, as a formula), `local` once per local
 *   declaration, after a written `local` the rest; `trigger schedule` as `schedule "$1"`. The item
 *   names its template in `data.template`.
 * - **Properties** (spec §5): at a key inside `properties`, the well-known keys of the element's
 *   kind that the block does not set yet, in table order (`WELL_KNOWN_PROPERTIES`); at the value
 *   of a well-known key with values, those values as strings: the workspace's own
 *   `propertyScale` of the key when a catalog file declares one, else the built-in values. Other
 *   kinds and free keys get nothing: properties are free text.
 * - **Field paths** (spec 1.1): after `->` the fields of the object the segment before
 *   references, also for a hop not written yet (`placedHop`).
 * - Steps and lanes carry BPMN ids, which are not names of the language: never offered as names.
 *   After a document's `describes <process> step` (spec 1.6) the process's step ids come as strings.
 *
 * `sortText` encodes the rank and the list comes in that order, so every client shows the same.
 */
export class C4visualCompletionProvider extends DefaultCompletionProvider {
  override readonly completionOptions: CompletionProviderOptions = { triggerCharacters: ["."] };
  readonly #scopes: C4visualScopeProvider;
  readonly #indexManager: IndexManager;
  readonly #documents: LangiumDocuments;
  readonly #format: HoverFormatter;
  readonly #placeholderText: PlaceholderText;
  /** `#atTopLevel` of the last context: every keyword of a context asks. */
  #topLevel: { readonly context: CompletionContext; readonly value: boolean } | undefined;
  /** The last context whose set values were offered: its every value feature asks. */
  #valuesOffered: CompletionContext | undefined;
  /** The last context whose property keys or values were offered: `ID` and `STRING` both ask. */
  #propertiesOffered: CompletionContext | undefined;
  /** The declaration place of the last context with snippets: every keyword of a context asks. */
  #snippetPlace:
    | {
        readonly context: CompletionContext;
        readonly place: TemplatePlace | undefined;
        readonly afterLocal: boolean;
      }
    | undefined;

  constructor(
    services: C4visualLspServices,
    format: HoverFormatter,
    placeholderText: PlaceholderText = () => "",
  ) {
    super(services);
    this.#placeholderText = placeholderText;
    this.#scopes = services.references.ScopeProvider;
    this.#indexManager = services.shared.workspace.IndexManager;
    this.#documents = services.shared.workspace.LangiumDocuments;
    this.#format = format;
  }

  override async getCompletion(
    ...args: Parameters<DefaultCompletionProvider["getCompletion"]>
  ): Promise<CompletionList> {
    const list = await super.getCompletion(...args);
    if (list === undefined) return list;
    return { ...list, items: [...list.items].sort(compareItems) };
  }

  /**
   * Langium keeps one item per kind, label and detail; two templates with one keyword (`measure`
   * from data and as a formula) are two items, told apart by their `data.template`.
   */
  protected override deduplicateItems(items: CompletionItem[]): CompletionItem[] {
    return stream(items)
      .distinct((item) => `${item.kind}_${item.label}_${item.detail}_${templateOf(item)}`)
      .toArray();
  }

  protected override getReferenceCandidates(
    refInfo: ReferenceInfo,
    context: CompletionContext,
  ): Stream<AstNodeDescription> {
    const container = placedHop(refInfo.container, context.tokenOffset);
    const position = referencePosition(container);
    const referenceType = this.astReflection.getReferenceType(refInfo);
    const names = new Set<string>();
    const declarations = new Set<string>();
    const ranked: RankedDescription[] = [];
    for (const [level, descriptions] of this.#scopes
      .scopeLevels(container, referenceType)
      .entries()) {
      for (const description of resolvingDescriptions(descriptions, position?.accepts)) {
        // A name resolves in its first level; a declaration is offered by its first name.
        if (names.has(description.name)) continue;
        names.add(description.name);
        const declaration = `${description.documentUri.toString()}#${description.path}`;
        if (declarations.has(declaration)) continue;
        declarations.add(declaration);
        const kind = keywordOfType(description.type);
        if (position?.catalogOnly && isLocalDescription(description)) continue;
        if (position === undefined || (kind !== undefined && position.accepts.includes(kind))) {
          ranked.push({ ...description, level });
        }
      }
    }
    return stream(ranked.sort((a, b) => a.level - b.level || compareStrings(a.name, b.name)));
  }

  protected override createReferenceCompletionItem(
    nodeDescription: AstNodeDescription,
    refInfo: ReferenceInfo,
    context: CompletionContext,
  ): CompletionValueItem {
    const item = super.createReferenceCompletionItem(nodeDescription, refInfo, context);
    const level = (nodeDescription as Partial<RankedDescription>).level ?? 0;
    const node = nodeDescription.node;
    const info = node === undefined ? undefined : declarationInfo(node, this.#indexManager);
    const displayName = node === undefined ? undefined : displayNameOf(node, this.#indexManager);
    return {
      ...item,
      detail: keywordOfType(nodeDescription.type) ?? nodeDescription.type,
      sortText: `0${level}${nodeDescription.name}`,
      ...(displayName === undefined
        ? {}
        : {
            labelDetails: { description: displayName },
            filterText: `${nodeDescription.name} ${displayName}`,
          }),
      documentation:
        info === undefined ? undefined : { kind: "markdown", value: this.#format(info) },
    };
  }

  /**
   * Langium accepts an item whose label matches what was typed; a reference item is also accepted
   * when its display name matches (`Materialst` → `material`).
   */
  protected override fillCompletionItem(
    context: CompletionContext,
    item: CompletionValueItem,
  ): CompletionItem | undefined {
    const filled = super.fillCompletionItem(context, item);
    const displayName = item.labelDetails?.description;
    if (filled !== undefined || displayName === undefined || item.textEdit !== undefined) {
      return filled;
    }
    if (!("nodeDescription" in item)) return undefined;
    const typed = context.textDocument.getText().slice(context.tokenOffset, context.offset);
    if (!this.fuzzyMatcher.match(typed, displayName)) return undefined;
    // Langium matches the typed text against its second argument: the typed text matches itself.
    const textEdit = this.buildCompletionTextEdit(context, typed, item.nodeDescription.name);
    return textEdit === undefined
      ? undefined
      : super.fillCompletionItem(context, { ...item, textEdit });
  }

  /**
   * At the value of a value set: its values (a closed set) or known values (an open set), once
   * per context, instead of the grammar's.
   */
  protected override completionFor(
    context: CompletionContext,
    next: NextFeature,
    acceptor: CompletionAcceptor,
  ): ReturnType<DefaultCompletionProvider["completionFor"]> {
    const entryFeature = propertyEntryFeature(next.feature);
    if (isDescribedStepFeature(next.feature)) {
      this.#completeDescribedStep(context, acceptor);
      return;
    }
    if (entryFeature !== undefined) {
      if (this.#propertiesOffered !== context) {
        this.#propertiesOffered = context;
        this.#completeProperty(context, entryFeature, acceptor);
      }
      return;
    }
    const set =
      context.node === undefined || !isValueFeature(next.feature)
        ? undefined
        : valueSetAt(context.node);
    if (set === undefined) return super.completionFor(context, next, acceptor);
    if (this.#valuesOffered === context) return;
    this.#valuesOffered = context;
    for (const [index, value] of set.values.entries()) {
      const snippet = value === "schedule" && this.#snippets;
      acceptor(context, {
        label: value,
        kind: set.kind,
        sortText: `0${String(index).padStart(2, "0")}`,
        ...(snippet ? { insertText: SCHEDULE_SNIPPET, insertTextFormat: SNIPPET_FORMAT } : {}),
      });
    }
  }

  protected override completionForKeyword(
    context: CompletionContext,
    keyword: GrammarAST.Keyword,
    acceptor: CompletionAcceptor,
  ): void {
    if (!this.filterKeyword(context, keyword)) return;
    acceptor(context, {
      label: keyword.value,
      kind: this.getKeywordCompletionItemKind(keyword),
      sortText: `1${keyword.value}`,
    });
    // No template starts with most keywords: they need neither the place nor the token before.
    if (!this.#snippets || !TEMPLATE_WORDS.has(keyword.value)) return;
    const { place, afterLocal } = this.#placeOf(context);
    for (const [index, { template, skip }] of completionTemplates(
      place,
      keyword.value,
      afterLocal,
    ).entries()) {
      acceptor(context, {
        label: skip === "" ? template.keyword : keyword.value,
        kind: SNIPPET_KIND,
        // Right after its keyword: a space sorts before every letter (`site`, `site …`, `sites`).
        sortText: `1${keyword.value} snippet${index}`,
        insertText: templateSnippet(template, this.#placeholderText, skip),
        insertTextFormat: SNIPPET_FORMAT,
        data: { template: template.id },
      });
    }
  }

  /**
   * Inside `properties` of a system, module, interface, capability, asset or process: the well-known keys
   * the block does not set yet (`feature` `key`), or the values of the well-known key written
   * before the position (`feature` `value`).
   */
  #completeProperty(
    context: CompletionContext,
    feature: "key" | "value",
    acceptor: CompletionAcceptor,
  ): void {
    let owner: AstNode | undefined = context.node;
    let block: ast.PropertiesStatement | undefined;
    while (owner !== undefined && wellKnownKindOf(owner) === undefined) {
      if (ast.isPropertiesStatement(owner)) {
        // The block's own element: a step's `properties` are not its process's.
        block = owner;
        owner = owner.$container;
        break;
      }
      owner = owner.$container;
    }
    const kind = owner === undefined ? undefined : wellKnownKindOf(owner);
    if (kind === undefined) return;
    if (feature === "key") {
      const written = new Set(block?.entries.map((entry) => entry.key));
      let index = 0;
      for (const property of WELL_KNOWN_PROPERTIES) {
        const kinds: readonly string[] = property.kinds;
        if (!kinds.includes(kind) || written.has(property.key)) continue;
        acceptor(context, {
          label: property.key,
          kind: PROPERTY_KIND,
          sortText: `0${String(index++).padStart(2, "0")}`,
        });
      }
      return;
    }
    const key = this.#tokenBefore(context);
    const property = key === undefined ? undefined : wellKnownProperty(key, kind);
    if (property === undefined) return;
    const values = this.#scaleValues(property.key) ?? property.values ?? [];
    for (const [index, value] of values.entries()) {
      acceptor(context, {
        label: JSON.stringify(value),
        kind: VALUE_KIND,
        sortText: `0${String(index).padStart(2, "0")}`,
      });
    }
  }

  /**
   * After `describes <process> step` (spec 1.6): the ids of the process's steps in quotes, in written
   * order, with their display names. Tasks that only the drawing has are not known here.
   */
  #completeDescribedStep(context: CompletionContext, acceptor: CompletionAcceptor): void {
    const line = AstUtils.getContainerOfType(context.node, ast.isDescribesStatement);
    const process = line?.target?.ref;
    if (!ast.isProcess(process)) return;
    for (const [index, step] of process.steps.entries()) {
      if (typeof step.name !== "string" || step.name === "") continue;
      acceptor(context, {
        label: JSON.stringify(step.name),
        kind: VALUE_KIND,
        sortText: `0${String(index).padStart(3, "0")}`,
        ...(step.displayName === undefined
          ? {}
          : { labelDetails: { description: step.displayName } }),
      });
    }
  }

  /**
   * The declaration place at the context's position and whether `local` stands before it: once
   * per context, which scans the text to the cursor and lexes it.
   */
  #placeOf(context: CompletionContext): { place: TemplatePlace | undefined; afterLocal: boolean } {
    if (this.#snippetPlace?.context === context) return this.#snippetPlace;
    const file = workspaceFilePath(context.document.uri) ?? "";
    const text = context.textDocument.getText();
    const { place } = declarationPlaceAt(file, text, context.tokenOffset);
    this.#snippetPlace = { context, place, afterLocal: this.#tokenBefore(context) === "local" };
    return this.#snippetPlace;
  }

  /** The text of the token before the context's token: a property key, without its quotes. */
  #tokenBefore(context: CompletionContext): string | undefined {
    let before: string | undefined;
    for (const token of this.lexer.tokenize(context.textDocument.getText()).tokens) {
      if (token.startOffset >= context.tokenOffset) break;
      before = token.image;
    }
    if (before === undefined) return undefined;
    if (!before.startsWith('"')) return before;
    try {
      const text: unknown = JSON.parse(before);
      return typeof text === "string" ? text : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * The values of the workspace's `propertyScale` of `property`: the first declaration in the
   * catalog files, by path then position (the one the merge keeps), each value once.
   */
  #scaleValues(property: string): readonly string[] | undefined {
    const documents = this.#documents.all
      .toArray()
      .flatMap((document) => {
        const file = workspaceFilePath(document.uri);
        return file !== undefined && sourceFileArea(file).area === "catalog"
          ? [{ file, document }]
          : [];
      })
      .sort((a, b) => compareStrings(a.file, b.file));
    for (const { document } of documents) {
      const root = document.parseResult.value;
      if (!ast.isSourceFile(root)) continue;
      for (const declaration of root.declarations) {
        if (ast.isPropertyScale(declaration) && declaration.property === property) {
          return [...new Set(declaration.values)];
        }
      }
    }
    return undefined;
  }

  /** Whether the client accepts snippets (LSP `completionItem.snippetSupport`). */
  get #snippets(): boolean {
    return this.clientCapabilities?.completionItem?.snippetSupport === true;
  }

  /**
   * Whether the context's token is outside every block: no unclosed `{` before it. Counted on the
   * tokens, because the parser's recovery ends an unfinished declaration at its last valid token.
   */
  #atTopLevel(context: CompletionContext): boolean {
    if (this.#topLevel?.context === context) return this.#topLevel.value;
    let depth = 0;
    for (const token of this.lexer.tokenize(context.textDocument.getText()).tokens) {
      if (token.startOffset >= context.tokenOffset) break;
      if (token.image === "{") depth++;
      else if (token.image === "}") depth = Math.max(0, depth - 1);
    }
    this.#topLevel = { context, value: depth === 0 };
    return depth === 0;
  }

  protected override filterKeyword(
    context: CompletionContext,
    keyword: GrammarAST.Keyword,
  ): boolean {
    if (!super.filterKeyword(context, keyword)) return false;
    if (isIdentifierKeyword(keyword)) return false;
    const file = workspaceFilePath(context.document.uri);
    const area = file === undefined ? "other" : sourceFileArea(file).area;
    // `describes … step` is a department's form, `describes interface` the catalog's (spec 1.6).
    const rule = AstUtils.getContainerOfType(keyword, GrammarAST.isParserRule)?.name;
    if (rule === "DescribesStatement" && keyword.value === "step" && area === "catalog")
      return false;
    if (rule === "DescribesInterfaceStatement" && keyword.value === "interface") {
      if (area === "department") return false;
    }
    if (!this.#atTopLevel(context)) return true;
    if (area === "department") return keyword.value === "department";
    if (area === "catalog") return keyword.value !== "department";
    return true;
  }
}

/**
 * The description each name of one scope level resolves to, in the level's order: the first of
 * the name, or, when the level has the name in several namespaces, the one of a kind the position
 * accepts (`preferredDeclaration`, as the linker: a field beside its group of the same id at
 * `from`).
 */
function resolvingDescriptions(
  level: readonly AstNodeDescription[],
  accepts: readonly string[] | undefined,
): AstNodeDescription[] {
  const byName = new Map<string, AstNodeDescription[]>();
  for (const description of level) {
    const named = byName.get(description.name);
    if (named === undefined) byName.set(description.name, [description]);
    else named.push(description);
  }
  const resolving: AstNodeDescription[] = [];
  for (const named of byName.values()) {
    const found = preferredDeclaration(named, (description) => description.type, accepts);
    if (found !== undefined) resolving.push(found);
  }
  return resolving;
}

/**
 * The `->` hop that completion is asked for, placed in its path (spec 1.1). Langium
 * completes a hop on a synthetic node outside its path's `hops`: after `->` its container is the
 * path, whose start would then be the segment before; with a typed prefix (`-> da`) its container
 * is the hop being typed. The latter is the hop itself, the former gets the index of the hops
 * written before the completed token (`tokenOffset`): after `a -> b -> ` the fields of what `b`
 * references come. Other nodes as they are.
 */
function placedHop(node: AstNode, tokenOffset: number): AstNode {
  if (!ast.isPathHop(node) || node.$containerIndex !== undefined) return node;
  const path: unknown = node.$container;
  if (ast.isPathHop(path)) return path;
  if (!ast.isFieldPath(path) || path.hops.includes(node)) return node;
  const before = path.hops.filter(
    (hop) => (hop.$cstNode?.end ?? tokenOffset + 1) <= tokenOffset,
  ).length;
  return { ...node, $containerIndex: before } as ast.PathHop;
}

/**
 * Whether `keyword` is one of the identifier and value rules (`Id`, `Value`): a soft keyword
 * (spec §2) or a keyword accepted as a value. Never offered as a keyword there: at an id the
 * position takes a name, at a value the set's values come instead (`completionFor`).
 */
function isIdentifierKeyword(keyword: GrammarAST.Keyword): boolean {
  const rule = AstUtils.getContainerOfType(keyword, GrammarAST.isParserRule)?.name;
  return rule === "Id" || rule === "Value";
}

/**
 * Whether `feature` completes the value of a value statement: the `value` assignment itself
 * (`level`'s number, `trigger schedule`) or the `Value` rule it calls (an identifier, `manual`).
 */
function isValueFeature(feature: GrammarAST.AbstractElement): boolean {
  return (
    AstUtils.getContainerOfType(feature, GrammarAST.isAssignment)?.feature === "value" ||
    AstUtils.getContainerOfType(feature, GrammarAST.isParserRule)?.name === "Value"
  );
}

/** `key` or `value` when `feature` completes that part of a `properties` entry. */
function propertyEntryFeature(feature: GrammarAST.AbstractElement): "key" | "value" | undefined {
  if (AstUtils.getContainerOfType(feature, GrammarAST.isParserRule)?.name !== "PropertyEntry") {
    return undefined;
  }
  const name = AstUtils.getContainerOfType(feature, GrammarAST.isAssignment)?.feature;
  return name === "key" || name === "value" ? name : undefined;
}

/** Whether `feature` completes the step id of a document's `describes` (spec 1.6). */
function isDescribedStepFeature(feature: GrammarAST.AbstractElement): boolean {
  return AstUtils.getContainerOfType(feature, GrammarAST.isAssignment)?.feature === "step";
}

/** The values offered at a value position and the kind of their items. */
interface OfferedValues {
  readonly values: readonly string[];
  readonly kind: typeof VALUE_KIND | typeof KNOWN_VALUE_KIND;
}

/** The values completion offers at the value of `node` and their item kind, if it has a set. */
function valueSetAt(node: AstNode): OfferedValues | undefined {
  const closed = closedValueSet(node);
  if (closed !== undefined) return { values: closed.values, kind: VALUE_KIND };
  const open = openValueSet(node);
  return open === undefined ? undefined : { values: open.known, kind: KNOWN_VALUE_KIND };
}

/** The declaration template a snippet item inserts (`data.template`), if any. */
function templateOf(item: CompletionItem): string {
  const data: unknown = item.data;
  return typeof data === "object" && data !== null && "template" in data
    ? String(data.template)
    : "";
}

/** By `sortText` (the rank), then label, in code units: the order of the returned list. */
function compareItems(a: CompletionItem, b: CompletionItem): number {
  return compareStrings(a.sortText ?? "", b.sortText ?? "") || compareStrings(a.label, b.label);
}
