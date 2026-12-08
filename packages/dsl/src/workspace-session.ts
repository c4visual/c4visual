import { compareDiagnostics } from "@c4visual/model";
import {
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
import { linkingDiagnostics } from "./linking-checks.js";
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
  readonly #subscriptions: Disposable[];
  /** By document URI: the last `ParsedFile` and what it was computed from. */
  readonly #files = new Map<string, CachedFile>();
  /** Documents linked since the last result, by URI. */
  readonly #linkedSince = new Set<string>();
  #last: WorkspaceLinkResult | undefined;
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
        this.#publish();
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

  #enqueue(task: () => Promise<WorkspaceLinkResult>): Promise<WorkspaceLinkResult> {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #apply(
    upsert: ReadonlyMap<string, string>,
    deleted: readonly string[],
  ): Promise<WorkspaceLinkResult> {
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
        await this.shared.workspace.DocumentBuilder.update(changed, removed, token);
        completed = true;
      });
      if (completed) break;
    }
    if (this.#last === undefined) throw new Error("the workspace is not linked after an update");
    return this.#last;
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
