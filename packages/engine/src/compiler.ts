import { type BpmnFiles, type BpmnParseResult, parseBpmn } from "@c4visual/bpmn";
import {
  buildPartialModel,
  createWorkspaceSession,
  type LinkedWorkspace,
  type ParsedFile,
  type WorkspaceSession,
} from "@c4visual/dsl";
import type { DocumentList, FileSet, PartialModel } from "@c4visual/model";
import { classifyFile, WORKSPACE_CONFIG_FILE } from "./classify";
import { type CompileResult, classifyFiles, compileLinked, unsupportedVersion } from "./compile";
import { checkDslVersion } from "./workspace-config";

export interface CompilerOptions {
  /**
   * The workspace session that links the `.c4v` files, e.g. one on a language server's shared
   * services (`createWorkspaceSession({ shared })` of `@c4visual/dsl`). Default: a session of its
   * own. The compiler owns the session's workspace: `load` replaces it, and the compiler limits it
   * to the catalog and department files (`limitTo`), so a document those services build for a
   * file outside the layout is no part of a compile.
   */
  readonly session?: WorkspaceSession;
}

/** A change of workspace files, any `FileKind`. */
export interface CompilerChange {
  /** New or changed files: workspace-relative POSIX path → content (the last entry of a path wins). */
  readonly upsert?: Iterable<readonly [path: string, content: string]>;
  /** Paths of deleted files; unknown paths are skipped. A path must not be upserted as well. */
  readonly delete?: Iterable<string>;
  /** The whole new list of Markdown files (spec 1.6); absent: the list stays as it is. */
  readonly documents?: DocumentList;
}

/**
 * A workspace compiled incrementally: every result deep-equals `compile(files(), documents)` with
 * the list of documents given last, but a change
 * re-parses only the changed files. Calls to `load` and `update` run one after another.
 */
export interface Compiler {
  /** The workspace session that links the `.c4v` files (the given one or the compiler's own). */
  readonly session: WorkspaceSession;
  /** Replaces the workspace with `files` and compiles it. */
  load(files: FileSet, documents?: DocumentList): Promise<CompileResult>;
  /** Applies a change to the workspace and compiles it. */
  update(change: CompilerChange): Promise<CompileResult>;
  /** The current files of the workspace: a copy, as of the last completed `load` or `update`. */
  files(): FileSet;
}

/**
 * Creates an incremental compiler (architecture overview §4). Each `load` and `update` returns
 * what `compile` returns for the current files:
 *
 * - the session re-parses the changed `.c4v` files and relinks the files the change affects;
 * - only the files the session relinked get a new partial model, the others keep theirs;
 * - a BPMN file is parsed again only when its content changed;
 * - merge, BPMN step names, links, step order and rules run on the whole model, every time.
 *
 * An unsupported `dslVersion` gives the same single C4V-FILE-005 as `compile`; the session stays
 * up to date meanwhile. Pure apart from the state it keeps: no IO, no clock, no randomness.
 */
export function createCompiler(options: CompilerOptions = {}): Compiler {
  return new IncrementalCompiler(options.session ?? createWorkspaceSession());
}

interface CachedPartial {
  readonly parsed: ParsedFile;
  readonly partial: PartialModel;
}

interface CachedBpmn {
  readonly content: string;
  readonly result: BpmnParseResult;
}

/** `.c4v` files that the pipeline links: those of the catalog and the departments. */
function isSourceFile(path: string): boolean {
  const { kind } = classifyFile(path);
  return kind === "catalog" || kind === "department";
}

class IncrementalCompiler implements Compiler {
  readonly session: WorkspaceSession;
  #files: ReadonlyMap<string, string> = new Map();
  #documents: DocumentList | undefined;
  /** By `.c4v` path: the partial model of the `ParsedFile` the session gave last. */
  #partials = new Map<string, CachedPartial>();
  /** By `.bpmn` path: the parse result of the content it was parsed from. */
  readonly #bpmn = new Map<string, CachedBpmn>();
  #queue: Promise<unknown> = Promise.resolve();

  constructor(session: WorkspaceSession) {
    this.session = session;
    // On shared services another caller builds documents too (a language server's open buffer,
    // its file events): one of a file outside the layout is no part of the compile (C4V-FILE-006).
    session.limitTo(isSourceFile);
  }

  load(files: FileSet, documents?: DocumentList): Promise<CompileResult> {
    const next = new Map(files);
    return this.#enqueue(async () => {
      const linked = await this.session.load([...next].filter(([path]) => isSourceFile(path)));
      return this.#compile(next, documents, linked.linked);
    });
  }

  update(change: CompilerChange): Promise<CompileResult> {
    const upsert = new Map(change.upsert ?? []);
    const deleted = [...new Set(change.delete ?? [])];
    const both = deleted.find((path) => upsert.has(path));
    if (both !== undefined) {
      return Promise.reject(new Error(`${both} is both upserted and deleted`));
    }
    return this.#enqueue(async () => {
      const next = new Map(this.#files);
      for (const path of deleted) next.delete(path);
      for (const [path, content] of upsert) next.set(path, content);
      const linked = await this.session.update({
        upsert: [...upsert].filter(([path]) => isSourceFile(path)),
        delete: deleted.filter(isSourceFile),
      });
      return this.#compile(next, change.documents ?? this.#documents, linked.linked);
    });
  }

  files(): FileSet {
    return new Map(this.#files);
  }

  #enqueue(task: () => Promise<CompileResult>): Promise<CompileResult> {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #compile(
    files: ReadonlyMap<string, string>,
    documents: DocumentList | undefined,
    linked: LinkedWorkspace,
  ): Promise<CompileResult> {
    this.#files = files;
    this.#documents = documents;
    const input = classifyFiles(files, documents);
    for (const [path, cached] of this.#bpmn) {
      if (input.bpmnSources.get(path) !== cached.content) this.#bpmn.delete(path);
    }
    const versionError = checkDslVersion(files.get(WORKSPACE_CONFIG_FILE));
    if (versionError !== undefined) return unsupportedVersion(versionError, input.fileCounts);
    return compileLinked({
      linked,
      partials: this.#partialModels(linked.files),
      readBpmn: (paths) => this.#readBpmn(input.bpmnSources, paths),
      classified: input,
    });
  }

  /** One partial model per file; a file whose `ParsedFile` did not change keeps its model. */
  #partialModels(files: readonly ParsedFile[]): PartialModel[] {
    const next = new Map<string, CachedPartial>();
    const partials = files.map((parsed) => {
      const cached = this.#partials.get(parsed.file);
      const partial =
        cached !== undefined && cached.parsed === parsed
          ? cached.partial
          : buildPartialModel(parsed);
      next.set(parsed.file, { parsed, partial });
      return partial;
    });
    this.#partials = next;
    return partials;
  }

  /** `parseBpmnFiles(sources, paths)`, re-parsing only files whose content changed. */
  async #readBpmn(
    sources: ReadonlyMap<string, string>,
    paths: readonly string[],
  ): Promise<BpmnFiles> {
    const present = paths.filter((path) => sources.has(path));
    const results = await Promise.all(
      present.map(async (path): Promise<BpmnParseResult> => {
        const content = sources.get(path) ?? "";
        const cached = this.#bpmn.get(path);
        if (cached !== undefined && cached.content === content) return cached.result;
        const result = await parseBpmn(content);
        this.#bpmn.set(path, { content, result });
        return result;
      }),
    );
    return new Map(present.map((path, i) => [path, results[i] as BpmnParseResult]));
  }
}
