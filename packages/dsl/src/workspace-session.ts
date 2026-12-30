import { compareDiagnostics } from "@c4visual/model";
import {
  type AstNode,
  AstUtils,
  type Disposable,
  DocumentState,
  type LangiumDocument,
  type LangiumSharedCoreServices,
  type ParseResult,
  URI,
} from "langium";
import { type C4visualServices, createC4visualServices } from "./c4visual-module.js";
import type { Diagnostic } from "./diagnostic.js";
import type { SourceFile } from "./generated/ast.js";
import { C4visualLanguageMetaData } from "./generated/module.js";
import {
  C4visualDocumentBuilder,
  C4visualDocumentFactory,
  C4visualIndexManager,
} from "./incremental-build.js";
import type { LinkedWorkspace } from "./link.js";
import { linkingDiagnostics, maySyntaxErrorNeedLinks } from "./linking-checks.js";
import { compareStrings } from "./names.js";
import type { ParsedFile } from "./parse.js";
import { C4visualScopeProvider } from "./scope-provider.js";
import { syntaxDiagnostics } from "./syntax-errors.js";

/** URI scheme of workspace documents: `c4visual:/catalog/systems.c4v` (as in `linkWorkspace`). */
export const WORKSPACE_URI_SCHEME = "c4visual";

/** `.c4v` files: the only ones this package reads (spec §3). */
const SOURCE_EXTENSION = ".c4v";

/** The document URI of a workspace-relative path: `catalog/systems.c4v` → `c4visual:/catalog/systems.c4v`. */
export function workspaceDocumentUri(file: string): URI {
  return URI.from({ scheme: WORKSPACE_URI_SCHEME, path: `/${file}` });
}

/** The workspace-relative path of a workspace document URI, or `undefined` for other URIs. */
export function workspaceFilePath(uri: URI): string | undefined {
  return uri.scheme === WORKSPACE_URI_SCHEME && uri.path.startsWith("/")
    ? uri.path.slice(1)
    : undefined;
}

export interface WorkspaceSessionOptions {
  /**
   * The shared services to work on, e.g. those of a language server. They need the C4visual
   * language registered and `C4visualSharedModule` injected; their build options stay as they
   * are. Default: fresh services from `createC4visualServices()` that update without Langium's
   * validation.
   */
  readonly shared?: LangiumSharedCoreServices;
}

/**
 * A change of workspace files. Paths that do not end in `.c4v` are skipped, and so are paths
 * outside the session's limit (`WorkspaceSession.limitTo`).
 */
export interface WorkspaceChange {
  /** New or changed files: workspace-relative POSIX path → content (the last entry of a path wins). */
  readonly upsert?: Iterable<readonly [file: string, text: string]>;
  /** Paths of deleted files; unknown paths are skipped. A path must not be upserted as well. */
  readonly delete?: Iterable<string>;
}

export interface WorkspaceLinkResult {
  /** All `.c4v` documents of the workspace, linked: what `linkWorkspace` returns for their texts. */
  readonly linked: LinkedWorkspace;
  /**
   * The paths of the files that were (re-)parsed or relinked since the previous result, sorted;
   * the others keep their `ParsedFile` (the same object as before).
   */
  readonly relinked: readonly string[];
}

/** The files of a workspace after `WorkspaceSession.updateUnlinked`. */
export interface UnlinkedWorkspace {
  /**
   * As `LinkedWorkspace.files`, but the `diagnostics` of a file are only sure to hold its syntax errors
   * (`isSyntaxError`): the other checks need links.
   */
  readonly files: readonly ParsedFile[];
}

export type WorkspaceLinkListener = (result: WorkspaceLinkResult) => void;

/**
 * One workspace, kept linked across changes: an update re-parses the changed files and relinks
 * only the files the change affects, and `linked` stays equal to `linkWorkspace` of the current
 * texts. Calls to `load` and `update` run one after another.
 */
export interface WorkspaceSession {
  readonly shared: LangiumSharedCoreServices;
  readonly services: C4visualServices;
  /** Replaces the workspace with `files`: upserts them and deletes every other `.c4v` file. */
  load(files: Iterable<readonly [file: string, text: string]>): Promise<WorkspaceLinkResult>;
  /** Applies a change and returns the workspace linked after it. */
  update(change: WorkspaceChange): Promise<WorkspaceLinkResult>;
  /**
   * Applies a change and leaves the files it affects unlinked: a reference is resolved when its `ref` is read, and
   * answers what `update` would have linked. For a list of changes of which most readers need little
   * (`planOperation` after each of many operations, #870); the next `update` links everything.
   *
   * The result holds until the next change. After it `files` throws, and so does every reference of a file that was
   * parsed anew, so nobody gets an answer about an older state. `onLinked` listeners are not called.
   */
  updateUnlinked(change: WorkspaceChange): Promise<UnlinkedWorkspace>;
  /**
   * Limits the workspace to the paths `includes` accepts (default: every `.c4v` path), e.g. the
   * files of the workspace layout (spec §3). `load` and `update` skip another path, and a
   * `c4visual:/` document of one that another caller builds on the shared services (a language
   * server's open buffer or file event) is no workspace document: it is not in `linked`, and it
   * exports nothing, so no reference of the workspace reaches its declarations. Call it before
   * the first `load` or `update` and before the shared services build a document.
   */
  limitTo(includes: (file: string) => boolean): void;
  /**
   * Calls `listener` after every build of the shared services that leaves all workspace documents
   * linked: this session's updates and builds by other callers (a language server's
   * `DocumentBuilder.update` or `build`). Listeners run inside the build and must not throw.
   */
  onLinked(listener: WorkspaceLinkListener): Disposable;
  /** Stops listening to the shared services' builds. */
  dispose(): void;
}

/**
 * Creates a workspace session (spec §14 step 2, incremental). Workspace documents have the URI
 * `c4visual:/<path>` (`workspaceDocumentUri`); other documents of the shared services are not part
 * of the workspace. A document a language server has open (`TextDocuments`) is read from there,
 * not from the texts given to `update`.
 */
export function createWorkspaceSession(options: WorkspaceSessionOptions = {}): WorkspaceSession {
  if (options.shared !== undefined) return new Session(options.shared);
  const { shared } = createC4visualServices();
  // Linking checks and the engine report the diagnostics; Langium's own validation is not used.
  shared.workspace.DocumentBuilder.updateBuildOptions = { validation: false };
  return new Session(shared);
}

interface CachedFile {
  readonly parseResult: ParseResult;
  readonly syntax: readonly Diagnostic[];
  readonly parsed: ParsedFile;
}

class Session implements WorkspaceSession {
  readonly shared: LangiumSharedCoreServices;
  readonly services: C4visualServices;
  readonly #factory: C4visualDocumentFactory;
  readonly #listeners = new Set<WorkspaceLinkListener>();
  /** Per syntax tree: whether its syntax errors need links (`maySyntaxErrorNeedLinks`). */
  readonly #needsLinks = new WeakMap<ParseResult, boolean>();
  readonly #subscriptions: Disposable[];
  /** By document URI: the last `ParsedFile` and what it was computed from. */
  readonly #files = new Map<string, CachedFile>();
  /** Documents linked since the last result, by URI. */
  readonly #linkedSince = new Set<string>();
  #last: WorkspaceLinkResult | undefined;
  /** Ends the result of the last `updateUnlinked`. */
  #endUnlinked: () => void = () => {};
  #queue: Promise<unknown> = Promise.resolve();
  /** The `.c4v` paths of the workspace (`limitTo`). */
  #includes: (file: string) => boolean = () => true;

  constructor(shared: LangiumSharedCoreServices) {
    this.shared = shared;
    this.services = c4visualServicesOf(shared);
    this.#factory = shared.workspace.LangiumDocumentFactory as C4visualDocumentFactory;
    // `c4visualServicesOf` checked that the builder is a `C4visualDocumentBuilder`.
    const builder = shared.workspace.DocumentBuilder as C4visualDocumentBuilder;
    this.#subscriptions = [
      builder.onDocumentPhase(DocumentState.Linked, (document) => {
        if (workspaceFilePath(document.uri) !== undefined) {
          this.#linkedSince.add(document.uri.toString());
        }
      }),
      // Every build, also one that links no document (another caller deletes a file nothing
      // depends on): Langium's `onBuildPhase` skips a phase without documents.
      builder.onBuilt(() => {
        // The changes of `updateUnlinked` are reported with the next `update`.
        if (!builder.linkWhenRead) this.#publish();
      }),
    ];
  }

  load(files: Iterable<readonly [file: string, text: string]>): Promise<WorkspaceLinkResult> {
    const upsert = new Map(files);
    return this.#enqueue(() =>
      this.#apply(
        upsert,
        this.#documents()
          .map(({ file }) => file)
          .filter((file) => !upsert.has(file)),
      ),
    );
  }

  update(change: WorkspaceChange): Promise<WorkspaceLinkResult> {
    const upsert = new Map(change.upsert ?? []);
    const deleted = [...new Set(change.delete ?? [])];
    const both = deleted.find((file) => upsert.has(file));
    if (both !== undefined) {
      return Promise.reject(new Error(`${both} is both upserted and deleted`));
    }
    return this.#enqueue(() => this.#apply(upsert, deleted));
  }

  updateUnlinked(change: WorkspaceChange): Promise<UnlinkedWorkspace> {
    const upsert = new Map(change.upsert ?? []);
    const deleted = [...new Set(change.delete ?? [])];
    const both = deleted.find((file) => upsert.has(file));
    if (both !== undefined) {
      return Promise.reject(new Error(`${both} is both upserted and deleted`));
    }
    return this.#enqueue(async () => {
      const trees = new Map(
        this.#documents().map(({ file, document }) => [file, document.parseResult]),
      );
      await this.#build(upsert, deleted, true);
      const documents = this.#documents();
      for (const { file, document } of documents) {
        if (trees.get(file) === document.parseResult) trees.delete(file);
      }
      for (const { value } of trees.values()) closeReferences(value);
      const files = documents.map(({ file, document }) => this.#unlinkedFile(file, document));
      let ended = false;
      this.#endUnlinked = () => {
        ended = true;
      };
      return {
        get files() {
          if (ended) throw new Error("the files of an unlinked workspace were read after a change");
          return files;
        },
      };
    });
  }

  /** The file of a document after `updateUnlinked`: the known one while the document is still linked. */
  #unlinkedFile(file: string, document: LangiumDocument<SourceFile>): ParsedFile {
    const cached = this.#files.get(document.uri.toString());
    const { parseResult } = document;
    const reparsed = cached === undefined || cached.parseResult !== parseResult;
    if (!reparsed && document.state >= DocumentState.IndexedReferences) return cached.parsed;
    const syntax = reparsed
      ? syntaxDiagnostics(this.services.parser, parseResult, file, document.textDocument.getText())
      : cached.syntax;
    let needsLinks = this.#needsLinks.get(parseResult);
    if (needsLinks === undefined) {
      needsLinks = maySyntaxErrorNeedLinks(document);
      this.#needsLinks.set(parseResult, needsLinks);
    }
    const diagnostics = needsLinks
      ? [
          ...syntax,
          ...linkingDiagnostics(document, file, this.services.references.ScopeProvider),
        ].sort(compareDiagnostics)
      : syntax;
    return { file, ast: parseResult.value, diagnostics };
  }

  limitTo(includes: (file: string) => boolean): void {
    this.#includes = includes;
    // `c4visualServicesOf` checked that the index manager is a `C4visualIndexManager`.
    (this.shared.workspace.IndexManager as C4visualIndexManager).limitExports((uri) => {
      const file = workspaceFilePath(uri);
      return file === undefined || includes(file);
    });
  }

  /** `true` for a `.c4v` path of the workspace. */
  #isSource(file: string): boolean {
    return file.endsWith(SOURCE_EXTENSION) && this.#includes(file);
  }

  onLinked(listener: WorkspaceLinkListener): Disposable {
    const wrapped: WorkspaceLinkListener = (result) => listener(result);
    this.#listeners.add(wrapped);
    return { dispose: () => this.#listeners.delete(wrapped) };
  }

  dispose(): void {
    for (const subscription of this.#subscriptions) subscription.dispose();
    this.#listeners.clear();
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #apply(
    upsert: ReadonlyMap<string, string>,
    deleted: readonly string[],
  ): Promise<WorkspaceLinkResult> {
    await this.#build(upsert, deleted);
    if (this.#last === undefined) throw new Error("the workspace is not linked after an update");
    return this.#last;
  }

  /** Has the shared services build the change, and with `linkWhenRead` leave the affected documents unlinked. */
  async #build(
    upsert: ReadonlyMap<string, string>,
    deleted: readonly string[],
    linkWhenRead = false,
  ): Promise<void> {
    this.#endUnlinked();
    // `c4visualServicesOf` checked that the builder is a `C4visualDocumentBuilder`.
    const builder = this.shared.workspace.DocumentBuilder as C4visualDocumentBuilder;
    const documents = this.shared.workspace.LangiumDocuments;
    const changed: URI[] = [];
    const removed: URI[] = [];
    for (const [file, text] of upsert) {
      if (!this.#isSource(file)) continue;
      const uri = workspaceDocumentUri(file);
      const document = documents.getDocument(uri);
      const current =
        this.#factory.heldText(uri) ??
        (document !== undefined && document.state >= DocumentState.Parsed
          ? document.textDocument.getText()
          : undefined);
      this.#factory.holdText(uri, text);
      if (document === undefined || current !== text) changed.push(uri);
    }
    for (const file of deleted) {
      if (!this.#isSource(file)) continue;
      const uri = workspaceDocumentUri(file);
      this.#factory.releaseText(uri);
      if (documents.hasDocument(uri)) removed.push(uri);
    }

    // The workspace lock cancels a running write when another one starts (a language server's
    // update): then that build picks up these documents too, and this update runs again.
    for (;;) {
      let completed = false;
      await this.shared.workspace.WorkspaceLock.write(async (token) => {
        // Inside the lock, so that no build of another caller runs with it.
        builder.linkWhenRead = linkWhenRead;
        try {
          await builder.update(changed, removed, token);
        } finally {
          builder.linkWhenRead = false;
        }
        completed = true;
      });
      if (completed) break;
    }
  }

  /** Computes the current result and passes it to the listeners, if every document is linked. */
  #publish(): void {
    const result = this.#result();
    if (result === undefined) return;
    this.#last = result;
    for (const listener of [...this.#listeners]) listener(result);
  }

  #result(): WorkspaceLinkResult | undefined {
    const documents = this.#documents();
    if (documents.some(({ document }) => document.state < DocumentState.IndexedReferences)) {
      return undefined;
    }
    const scopes = this.services.references.ScopeProvider;
    const relinked: string[] = [];
    const files: ParsedFile[] = [];
    const current = new Set<string>();
    for (const { file, document } of documents) {
      const key = document.uri.toString();
      current.add(key);
      const cached = this.#files.get(key);
      const reparsed = cached === undefined || cached.parseResult !== document.parseResult;
      if (!reparsed && !this.#linkedSince.has(key)) {
        files.push(cached.parsed);
        continue;
      }
      const syntax = reparsed
        ? syntaxDiagnostics(
            this.services.parser,
            document.parseResult,
            file,
            document.textDocument.getText(),
          )
        : cached.syntax;
      const parsed: ParsedFile = {
        file,
        ast: document.parseResult.value,
        diagnostics: [...syntax, ...linkingDiagnostics(document, file, scopes)].sort(
          compareDiagnostics,
        ),
      };
      this.#files.set(key, { parseResult: document.parseResult, syntax, parsed });
      relinked.push(file);
      files.push(parsed);
    }
    for (const key of this.#files.keys()) if (!current.has(key)) this.#files.delete(key);
    this.#linkedSince.clear();
    return {
      linked: {
        files,
        diagnostics: files.flatMap((file) => file.diagnostics).sort(compareDiagnostics),
      },
      relinked,
    };
  }

  /** The workspace documents, sorted by path. */
  #documents(): { file: string; document: LangiumDocument<SourceFile> }[] {
    return this.shared.workspace.LangiumDocuments.all
      .map((document) => ({
        file: workspaceFilePath(document.uri),
        document: document as LangiumDocument<SourceFile>,
      }))
      .filter(
        (entry): entry is { file: string; document: LangiumDocument<SourceFile> } =>
          entry.file !== undefined && this.#isSource(entry.file),
      )
      .toArray()
      .sort((a, b) => compareStrings(a.file, b.file));
  }
}

/** Every reference of a syntax tree that is no longer the workspace's throws when it is read. */
function closeReferences(root: AstNode): void {
  const read = () => {
    throw new Error("a reference was read after its file was parsed anew");
  };
  for (const node of AstUtils.streamAst(root)) {
    for (const { reference } of AstUtils.streamReferences(node))
      Object.defineProperty(reference, "ref", { get: read });
  }
}

/** The C4visual language services of `shared`; throws if they are missing or not incremental. */
function c4visualServicesOf(shared: LangiumSharedCoreServices): C4visualServices {
  const services = shared.ServiceRegistry.all.find(
    (candidate) => candidate.LanguageMetaData.languageId === C4visualLanguageMetaData.languageId,
  );
  if (
    services === undefined ||
    !(services.references.ScopeProvider instanceof C4visualScopeProvider)
  ) {
    throw new Error("the shared services have no C4visual language services");
  }
  const workspace = shared.workspace;
  if (
    !(workspace.IndexManager instanceof C4visualIndexManager) ||
    !(workspace.DocumentBuilder instanceof C4visualDocumentBuilder) ||
    !(workspace.LangiumDocumentFactory instanceof C4visualDocumentFactory)
  ) {
    throw new Error("the shared services lack C4visualSharedModule");
  }
  return services as C4visualServices;
}
