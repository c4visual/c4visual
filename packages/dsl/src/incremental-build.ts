// Incremental builds of one linked workspace: which documents a change relinks, and where
// a changed document's text comes from. The workspace session (`workspace-session.ts`) drives
// these services; a language server built on the same shared services gets the same behaviour.

import {
  type AstNode,
  type AstNodeDescription,
  AstUtils,
  type BuildOptions,
  type Cancellation,
  DefaultDocumentBuilder,
  DefaultIndexManager,
  DefaultLangiumDocumentFactory,
  type Disposable,
  DocumentState,
  isReference,
  type LangiumDocument,
  type LangiumSharedCoreServices,
  type Module,
  type PartialLangiumSharedCoreServices,
  type TextDocument,
  type URI,
} from "langium";
import * as ast from "./generated/ast.js";
import { enclosingDepartment, isIdentifier } from "./names.js";
import { referencePosition, refusedKind } from "./reference-positions.js";
import type { C4visualDescription } from "./scope-computation.js";
import { headerText } from "./scope-levels.js";

/** One exported symbol for comparing a document's exports before and after a change. */
interface ExportSignature {
  readonly name: string;
  /** Master data or transaction data: an object whose record a field path walks (spec §4). */
  readonly record: boolean;
  /** Everything about the symbol that resolution and the linking checks look at. */
  readonly signature: string;
}

/** How the exports changed since the last build (`C4visualIndexManager.takeChangedNames`). */
export interface ChangedNames {
  /** The names (full dot paths) whose exported symbols were added, removed or changed. */
  readonly names: ReadonlySet<string>;
  /**
   * `true` if one of them is master data or transaction data (also one whose `partOf` header
   * changed): a record level or a `->` hop may now walk other objects (spec §4).
   */
  readonly records: boolean;
}

/**
 * The index manager, plus a record of how the exported symbols of each document changed since the
 * last build. Langium relinks a document only if one of its references points into a changed
 * document (`isAffected`) or does not resolve; it decides that before the changed documents are
 * parsed again, so it cannot know their new names. Resolution here is ordered by path (spec §4):
 * a duplicate id declared in an earlier file takes over references that point elsewhere, and a
 * department-local declaration shadows a global one. `takeChangedNames` therefore tells the
 * document builder which names were added or removed once all changed documents are indexed.
 */
export class C4visualIndexManager extends DefaultIndexManager {
  /** The export signatures of each indexed document, by URI. */
  readonly #signatures = new Map<string, readonly ExportSignature[]>();
  /** The signatures each document had before the changes since the last `takeChangedNames`. */
  readonly #previous = new Map<string, readonly ExportSignature[]>();
  /** Which documents export their symbols (`limitExports`). */
  #exports: (uri: URI) => boolean = () => true;
  /** The indexed documents that export nothing, by URI. */
  readonly #silent = new Set<string>();

  /**
   * Limits the exports to the documents `exports` accepts (default: every document). Another
   * document is still built and linked against the others (an editor's buffer of a file outside
   * the workspace layout, spec §3), but it exports nothing: no reference reaches its
   * declarations and no change of it relinks a document. Call it before the first build: a
   * document indexed earlier keeps what it exported until it is indexed again.
   */
  limitExports(exports: (uri: URI) => boolean): void {
    this.#exports = exports;
  }

  /** `true` if `uri` is a document whose symbols are exported (`limitExports`). */
  exports(uri: URI): boolean {
    return this.#exports(uri);
  }

  override removeContent(uri: URI): void {
    this.#remember(uri.toString());
    this.#signatures.delete(uri.toString());
    this.#silent.delete(uri.toString());
    super.removeContent(uri);
  }

  override async updateContent(
    document: LangiumDocument,
    cancelToken?: Cancellation.CancellationToken,
  ): Promise<void> {
    const key = document.uri.toString();
    if (this.#exports(document.uri)) this.#silent.delete(key);
    else this.#silent.add(key);
    await super.updateContent(document, cancelToken);
    this.#remember(key);
    this.#signatures.set(
      key,
      signaturesOf(this.#silent.has(key) ? [] : (this.symbolIndex.get(key) ?? [])),
    );
  }

  protected override getFileDescriptions(uri: string, nodeType?: string): AstNodeDescription[] {
    return this.#silent.has(uri) ? [] : super.getFileDescriptions(uri, nodeType);
  }

  /**
   * The names (full dot paths) whose exported symbols were added, removed or changed since the
   * last call, in any document, and whether one is an object with a record; resets the record. A
   * moved or renamed file changes all its names.
   */
  takeChangedNames(): ChangedNames {
    const names = new Set<string>();
    let records = false;
    for (const [key, before] of this.#previous) {
      for (const changed of changedSignatures(before, this.#signatures.get(key) ?? [])) {
        names.add(changed.name);
        records ||= changed.record;
      }
    }
    this.#previous.clear();
    return { names, records };
  }

  /**
   * Whether a linked document has to be relinked because the exports of `names` changed: a
   * reference that may resolve to one of them now (by its text, or relative to its department), a
   * department whose id is one of them (C4V-ID-002/003 go to its first block and look for top-level
   * elements and data objects of that id), a field path's hop or a field's `unit` whose id ends one of them (spec
   * 1.1), a field path's start whose `<line>` (the `header` level) is one of them, or a reference
   * finding whose suggestion depends on every visible name (C4V-REF-001, C4V-REF-002). When an
   * object with a record changed (`records`: added, removed, or another `partOf` header), also
   * every `->` hop and every field's `unit`: they resolve among the fields of an object
   * and of its header chain (`recordFields`), which may lie in files the document holds no
   * reference into. Anything that is not a `.c4v` source file is not affected.
   */
  isAffectedByNames(document: LangiumDocument, changed: ChangedNames): boolean {
    const { names, records } = changed;
    const root = document.parseResult.value;
    if (names.size === 0 || !ast.isSourceFile(root)) return false;
    for (const declaration of root.declarations) {
      if (ast.isDepartment(declaration) && names.has(declaration.name)) return true;
    }
    for (const node of AstUtils.streamAst(root)) {
      if (records && walksRecords(node)) return true;
      for (const { reference, container } of AstUtils.streamReferences(node)) {
        if (!isReference(reference)) continue;
        const text = reference.$refText;
        if (names.has(text)) return true;
        // A field path's hop and a field's `unit` name a field by its id among the fields of an
        // object and of its header chain (spec 1.1), which may lie in files not referred into.
        if (walksRecords(container) && endsWithSegment(names, text)) return true;
        const department = enclosingDepartment(container)?.name;
        const named = (name: string) =>
          names.has(name) || (isIdentifier(department) && names.has(`${department}.${name}`));
        if (named(text)) return true;
        // A field path's start `<line>.<header id>` resolves through the data `<line>` names
        // (the `header` level, spec §4), also a department-local one in another file.
        const line = ast.isFieldPath(container) ? headerText(text)?.line : undefined;
        if (line !== undefined && named(line)) return true;
        const target = reference.ref;
        if (target === undefined) return true;
        const position = referencePosition(container);
        if (position !== undefined && refusedKind(position, target) !== undefined) return true;
      }
    }
    return false;
  }

  #remember(key: string): void {
    if (!this.#previous.has(key)) this.#previous.set(key, this.#signatures.get(key) ?? []);
  }
}

/** `true` if a name of `names` ends with the segment `id` (`kunde.kundengruppe` for `kundengruppe`). */
function endsWithSegment(names: ReadonlySet<string>, id: string): boolean {
  for (const name of names) if (name.endsWith(`.${id}`)) return true;
  return false;
}

/**
 * `true` for a node whose reference resolves among the fields of an object and its `partOf` chain
 * (`recordFields`): a `->` hop (`path` level) and a field's `unit` (`record` level).
 */
function walksRecords(node: AstNode): boolean {
  return ast.isPathHop(node) || ast.isFieldUnitStatement(node);
}

/**
 * The signatures of a document's exports, in index order. Each carries its place among the
 * exports of the same name in the document, and a field the place of its object: of duplicates
 * (C4V-ID-001) references resolve to the first, so swapping two changes what they reach.
 */
function signaturesOf(descriptions: readonly AstNodeDescription[]): ExportSignature[] {
  const counts = new Map<string, number>();
  const places = descriptions.map((description) => {
    const place = counts.get(description.name) ?? 0;
    counts.set(description.name, place + 1);
    return place;
  });
  const objectPlaces = new Map<AstNode, number>();
  descriptions.forEach((description, index) => {
    if (description.node !== undefined) objectPlaces.set(description.node, places[index] ?? 0);
  });
  return descriptions.map((description, index) => {
    const object = recordOf(description.node);
    const objectPlace = object === undefined ? "" : String(objectPlaces.get(object) ?? "");
    return signatureOf(description, `${places[index] ?? 0}/${objectPlace}`);
  });
}

/** The object whose record holds `node`, if it is a field (also one in an attribute group). */
function recordOf(node: AstNode | undefined): AstNode | undefined {
  if (!ast.isDataField(node)) return undefined;
  const owner = node.$container;
  return ast.isAttributeGroup(owner) ? owner.$container : owner;
}

function signatureOf(description: AstNodeDescription, place: string): ExportSignature {
  const { department = "", processOf = "" } = description as C4visualDescription;
  // Findings about a department id go to its first block with a display name (C4V-ID-002/003).
  const node = description.node;
  const declared = ast.isDepartment(node) && node.displayName !== undefined ? "declared" : "";
  // A line's header (its first `partOf`, the one resolution reads) decides which fields a hop
  // through the line reaches, without changing a name.
  const header = ast.isTransactionData(node)
    ? (node.statements.find(ast.isHeaderStatement)?.target?.$refText ?? "")
    : "";
  return {
    name: description.name,
    record: ast.isMasterData(node) || ast.isTransactionData(node),
    signature: [
      description.name,
      description.type,
      department,
      processOf,
      declared,
      header,
      place,
    ].join("\u0000"),
  };
}

/** The signatures that `before` and `after` do not have equally often. */
function changedSignatures(
  before: readonly ExportSignature[],
  after: readonly ExportSignature[],
): ExportSignature[] {
  const counts = new Map<string, { entry: ExportSignature; count: number }>();
  const count = (entry: ExportSignature, delta: number): void => {
    const current = counts.get(entry.signature) ?? { entry, count: 0 };
    counts.set(entry.signature, { entry: current.entry, count: current.count + delta });
  };
  for (const entry of before) count(entry, 1);
  for (const entry of after) count(entry, -1);
  return [...counts.values()].filter(({ count }) => count !== 0).map(({ entry }) => entry);
}

/**
 * Langium's document builder with one more step: once every document of a build is indexed, the
 * linked documents that the changed exports affect (`C4visualIndexManager.isAffectedByNames`) are
 * reset and linked in the same build. A build that only adds documents (`build`) relinks the
 * affected ones too. Without a `C4visualIndexManager` it relinks every document (invariant 2:
 * relink everything when in doubt). `onBuilt` reports the end of every build.
 */
export class C4visualDocumentBuilder extends DefaultDocumentBuilder {
  readonly #builtListeners: ((documents: readonly LangiumDocument[]) => void)[] = [];

  /**
   * Calls `listener` at the end of every completed build (`build` or `update`) with the documents
   * it built, also of a build that builds none (an update that only deletes a document nothing
   * depends on). Langium's `onBuildPhase` skips a phase without documents. A cancelled build does
   * not end; listeners run inside the build and must not throw.
   */
  onBuilt(listener: (documents: readonly LangiumDocument[]) => void): Disposable {
    this.#builtListeners.push(listener);
    return {
      dispose: () => {
        const index = this.#builtListeners.indexOf(listener);
        if (index >= 0) this.#builtListeners.splice(index, 1);
      },
    };
  }

  /**
   * While `true`, a build leaves the documents it touches unlinked: Langium resolves a reference of such a document when
   * somebody reads its `ref`, with the scopes and the index as they are then. The next build drops what was resolved
   * that way, and the first build with `false` links them all. Only the session's `updateUnlinked` sets it.
   */
  linkWhenRead = false;
  /** The documents the last build left unlinked. */
  readonly #unlinked = new Set<LangiumDocument>();

  protected override shouldLink(document: LangiumDocument): boolean {
    return !this.linkWhenRead && super.shouldLink(document);
  }

  // Langium 4.4's `buildDocuments`, with `relinkAffected` after indexing.
  protected override async buildDocuments(
    documents: LangiumDocument[],
    options: BuildOptions,
    cancelToken: Cancellation.CancellationToken,
  ): Promise<void> {
    const building = [...documents];
    this.prepareBuild(building, options);
    await this.runCancelable(building, DocumentState.Parsed, cancelToken, (document) =>
      this.langiumDocumentFactory.update(document, cancelToken),
    );
    await this.runCancelable(building, DocumentState.IndexedContent, cancelToken, (document) =>
      this.indexManager.updateContent(document, cancelToken),
    );
    this.relinkAffected(building, options);
    // References read since the last build answered for the workspace as it was then.
    for (const document of this.#unlinked)
      this.serviceRegistry.getServices(document.uri).references.Linker.unlink(document);
    this.#unlinked.clear();
    if (this.linkWhenRead) for (const document of building) this.#unlinked.add(document);
    await this.runCancelable(
      building,
      DocumentState.ComputedScopes,
      cancelToken,
      async (document) => {
        const scopeComputation = this.serviceRegistry.getServices(document.uri).references
          .ScopeComputation;
        document.localSymbols = await scopeComputation.collectLocalSymbols(document, cancelToken);
      },
    );
    const toBeLinked = building.filter((document) => this.shouldLink(document));
    await this.runCancelable(toBeLinked, DocumentState.Linked, cancelToken, (document) =>
      this.serviceRegistry.getServices(document.uri).references.Linker.link(document, cancelToken),
    );
    await this.runCancelable(toBeLinked, DocumentState.IndexedReferences, cancelToken, (document) =>
      this.indexManager.updateReferences(document, cancelToken),
    );
    const toBeValidated = building.filter((document) => {
      if (this.shouldValidate(document)) return true;
      this.markAsCompleted(document);
      return false;
    });
    await this.runCancelable(
      toBeValidated,
      DocumentState.Validated,
      cancelToken,
      async (document) => {
        await this.validate(document, cancelToken);
        this.markAsCompleted(document);
      },
    );
    for (const listener of [...this.#builtListeners]) listener(building);
  }

  /** A URI with a held text (`C4visualDocumentFactory`) is a file, without a file system. */
  protected override async findChangedUris(changed: URI): Promise<URI[]> {
    const factory = this.langiumDocumentFactory;
    if (factory instanceof C4visualDocumentFactory && factory.heldText(changed) !== undefined) {
      return [changed];
    }
    return super.findChangedUris(changed);
  }

  /** Resets the linked documents that the changed exports affect and adds them to `building`. */
  protected relinkAffected(building: LangiumDocument[], options: BuildOptions): void {
    const index = this.indexManager;
    const changed = index instanceof C4visualIndexManager ? index.takeChangedNames() : undefined;
    if (changed?.names.size === 0) return;
    const inBuild = new Set(building);
    const reset = this.langiumDocuments.all
      .filter((document) => document.state >= DocumentState.Linked)
      .filter(
        (document) =>
          changed === undefined ||
          (index instanceof C4visualIndexManager && index.isAffectedByNames(document, changed)),
      )
      .toArray();
    for (const document of reset) this.resetToState(document, DocumentState.ComputedScopes);
    // Resetting drops the build state; without it a document would skip validation.
    this.prepareBuild(reset, options);
    building.push(...reset.filter((document) => !inBuild.has(document)));
  }
}

/**
 * Langium's document factory, plus texts held for documents without an open text document (a
 * language server's `TextDocuments`), so `DocumentBuilder.update` can re-parse a changed document
 * without a file system. Order: the open text document, then the held text, then the file system.
 */
export class C4visualDocumentFactory extends DefaultLangiumDocumentFactory {
  readonly #texts = new Map<string, string>();

  /** The held text of `uri`, if any. */
  heldText(uri: URI): string | undefined {
    return this.#texts.get(uri.toString());
  }

  /** Holds `text` as the content of `uri` for the next (re-)parse. */
  holdText(uri: URI, text: string): void {
    this.#texts.set(uri.toString(), text);
  }

  releaseText(uri: URI): void {
    this.#texts.delete(uri.toString());
  }

  protected override async getInitialText(
    uri: URI,
    cancellationToken: Cancellation.CancellationToken,
  ): Promise<string> {
    return this.#texts.get(uri.toString()) ?? super.getInitialText(uri, cancellationToken);
  }

  protected override async getUpdatedText(
    document: LangiumDocument,
    textDocument: TextDocument | undefined,
    cancellationToken: Cancellation.CancellationToken,
  ): Promise<string> {
    if (textDocument !== undefined) return textDocument.getText();
    return (
      this.#texts.get(document.uri.toString()) ??
      super.getUpdatedText(document, textDocument, cancellationToken)
    );
  }
}

/**
 * Shared services for incremental builds: `C4visualIndexManager`, `C4visualDocumentBuilder` and
 * `C4visualDocumentFactory`. `createC4visualServices` injects it; shared services of a language
 * server inject it after `C4visualGeneratedSharedModule` so a workspace session can run on them.
 */
export const C4visualSharedModule: Module<
  LangiumSharedCoreServices,
  PartialLangiumSharedCoreServices
> = {
  workspace: {
    IndexManager: (services) => new C4visualIndexManager(services),
    DocumentBuilder: (services) => new C4visualDocumentBuilder(services),
    LangiumDocumentFactory: (services) => new C4visualDocumentFactory(services),
  },
};
