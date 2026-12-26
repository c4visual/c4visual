import { compareRefs } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import type { McpCompiled, McpContext, McpFile, McpFileListing, McpRef } from "@c4visual/mcp";
import { isDocumentPath } from "@c4visual/model";
import {
  type GitWorkspace,
  toFileSet,
  WorkspaceError,
  type WorkspaceFileInfo,
} from "@c4visual/workspace";
import { listManagedRefs, resolveRef } from "./git-refs";
import { withOverlay } from "./mcp-overlay";
import { readCommitContent, type WorkspaceContent } from "./workspace";

export interface GitMcpContextOptions {
  /** The repository (`GitWorkspace.open` with `nonBare`: bare, a clone or its `.git` folder). */
  readonly workspace: GitWorkspace;
  /**
   * The folder of each commit's tree that holds the workspace (`OpenedFolder.folder`):
   * the tools read its files by their paths in it. Absent or `""`: the whole tree.
   */
  readonly folder?: string;
  /** The ref the tools read without `ref`: `--ref` as given (any revision git understands). */
  readonly defaultRef: string;
  /** Language of diagnostic messages and kind labels in tool outputs. */
  readonly locale: Locale;
  /** Receives unexpected errors of a tool call (the client only sees `internal_error`). */
  readonly onError?: (error: unknown, tool: string) => void;
}

/** Commits whose content and compile result stay in memory, the most recently used ones. */
const CACHED_COMMITS = 16;

/**
 * The `McpContext` of `c4visual mcp --ref <rev>`: the refs of a local git repository.
 *
 * - **No authentication, everything allowed**, as for a folder (`folderMcpContext`): the stdio
 *   server runs as the local user, who can read the repository anyway (ADR-0008).
 * - **Refs:** `listRefs` lists the managed refs of ADR-0004, as the server does: the branches
 *   `main`, `scenario/<slug>` and `proposal/<id>` and the tags `snapshot/<slug>` (`refKind` of
 *   `@c4visual/api-contract`), each with its commit and committer date, sorted with `compareRefs`:
 *   one `for-each-ref` (and one `cat-file --batch` for the annotated tags) per call, never a git
 *   process per commit (`listManagedRefs` over `GitWorkspace.listRefHeads`).
 *   A snapshot carries `snapshot { createdAt, createdBy, note? }` from its annotated tag:
 *   the tagger's date and name and the note of the tag message; a lightweight tag has none.
 *   A clone's remote-tracking `main`, `scenario/*` and `proposal/*` are listed under their short
 *   names; a local branch of the same name wins, then `origin` (`listManagedRefs`). Other
 *   branches and tags are not listed. The tools take any revision git understands as `ref`
 *   (`resolveRef`): a listed name, `HEAD`, `origin/main`, a commit id, …
 * - **Always current:** every tool call resolves its ref again, so a commit or a moved branch
 *   shows up in the next answer. A commit's files and compile result are kept (a commit never
 *   changes), for the 16 most recently used commits.
 * - `compileOverlay` lays the `validate_dsl` files over the commit's files in memory; nothing is
 *   written. `listFiles` lists the commit's workspace files with their blob sizes, as the server
 *   does (`GitWorkspace.listFiles`: `ls-tree -l`, no blob read); `readFile` answers from
 *   the commit's kept workspace files (`GitWorkspace.readFiles`), the text of a document by reading
 *   its one blob.
 * - **A folder** (`folder`): every tool reads that folder of the commit's tree, by the
 *   paths in it. A commit without the folder (from before it was added, or after it moved) reads
 *   as an empty workspace; `c4visual mcp --ref` refuses to start when the default ref has none.
 */
export function gitMcpContext(options: GitMcpContextOptions): McpContext {
  const { workspace } = options;
  const folder = options.folder ?? "";
  const commits = new CommitCache(workspace, folder);

  /** The commit `ref` points to now, or `undefined` if there is none. */
  const resolve = async (ref: string): Promise<string | undefined> =>
    (await resolveRef(workspace, ref)) ?? undefined;

  return {
    locale: options.locale,
    defaultRef: options.defaultRef,
    authorize: () => true,
    async listRefs(): Promise<readonly McpRef[]> {
      const refs: McpRef[] = await listManagedRefs(workspace);
      return refs.sort(compareRefs);
    },
    async compiled(ref): Promise<McpCompiled | undefined> {
      const commit = await resolve(ref);
      if (commit === undefined) return undefined;
      return { ref, commit, result: await commits.compiled(commit) };
    },
    async compileOverlay(ref, files, deleted = []): Promise<McpCompiled | undefined> {
      const commit = await resolve(ref);
      if (commit === undefined) return undefined;
      const merged = withOverlay(await commits.content(commit), files, deleted);
      return { ref, commit, result: await compile(merged.files, merged.documents) };
    },
    async listFiles(ref): Promise<McpFileListing | undefined> {
      const commit = await resolve(ref);
      if (commit === undefined) return undefined;
      const none = (): WorkspaceFileInfo[] => [];
      return { ref, commit, files: await orEmpty(workspace.listFiles(commit, { folder }), none) };
    },
    async readFile(ref, path): Promise<McpFile | undefined> {
      const commit = await resolve(ref);
      if (commit === undefined) return undefined;
      const { files, documents } = await commits.content(commit);
      if (!isDocumentPath(path)) return { ref, commit, content: files.get(path) ?? null };
      const document = documents.find((file) => file.path === path);
      if (document === undefined) return { ref, commit, content: null };
      const { unreadable } = document;
      if (unreadable === "encoding" || unreadable === "size") {
        return { ref, commit, content: null, unreadable };
      }
      return { ref, commit, content: await workspace.readFile(commit, path, { folder }) };
    },
    ...(options.onError === undefined ? {} : { onError: options.onError }),
  };
}

/**
 * `read`, or `empty()` when it fails because the commit's tree has no folder there (`not-found`
 * with `details.path`; a missing commit has no `path`).
 */
async function orEmpty<T>(read: Promise<T>, empty: () => T): Promise<T> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof WorkspaceError && error.code === "not-found" && "path" in error.details) {
      return empty();
    }
    throw error;
  }
}

interface CommitEntry {
  readonly content: Promise<WorkspaceContent>;
  result?: Promise<CompileResult>;
}

/** The content and compile results of the most recently used commits. A failure is not kept. */
class CommitCache {
  private readonly entries = new Map<string, CommitEntry>();

  constructor(
    private readonly workspace: GitWorkspace,
    private readonly folder: string,
  ) {}

  content(commit: string): Promise<WorkspaceContent> {
    return this.entry(commit).content;
  }

  compiled(commit: string): Promise<CompileResult> {
    const entry = this.entry(commit);
    if (entry.result === undefined) {
      const result = entry.content.then(({ files, documents }) => compile(files, documents));
      entry.result = result;
      result.catch(() => {
        if (entry.result === result) delete entry.result;
      });
    }
    return entry.result;
  }

  private entry(commit: string): CommitEntry {
    const known = this.entries.get(commit);
    if (known !== undefined) {
      // Most recently used last: `Map` keeps insertion order.
      this.entries.delete(commit);
      this.entries.set(commit, known);
      return known;
    }
    const content = readCommitContent(this.workspace, commit, this.folder);
    const empty = (): WorkspaceContent => ({ files: toFileSet([]), documents: [] });
    const entry: CommitEntry = { content: orEmpty(content, empty) };
    entry.content.catch(() => {
      if (this.entries.get(commit) === entry) this.entries.delete(commit);
    });
    this.entries.set(commit, entry);
    while (this.entries.size > CACHED_COMMITS) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return entry;
  }
}
