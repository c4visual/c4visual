import { type CompileResult, compile } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import type { McpCompiled, McpContext, McpFile, McpFileListing, McpRef } from "@c4visual/mcp";
import { compareStrings, contentIdOf, type DocumentList, isDocumentPath } from "@c4visual/model";
import { type FileSet, FolderWorkspace } from "@c4visual/workspace";
import { withOverlay } from "./mcp-overlay";
import { readFolderContent, type WorkspaceContent } from "./workspace";

/** The one ref of a folder workspace (`McpRefKind` `folder`), also the default ref. */
export const FOLDER_REF = "workspace";

export interface FolderMcpContextOptions {
  /** Absolute path of the workspace folder. */
  readonly root: string;
  /** Language of diagnostic messages and kind labels in tool outputs. */
  readonly locale: Locale;
  /** Receives unexpected errors of a tool call (the client only sees `internal_error`). */
  readonly onError?: (error: unknown, tool: string) => void;
}

/**
 * The `McpContext` of `c4visual mcp`: one ref, `workspace` (kind `folder`), read from a local
 * folder.
 *
 * - **No authentication, everything allowed:** `authorize` answers `true` for every tool and ref.
 *   The stdio server runs as the local user who started it and reads only what that user can read
 *   anyway; roles and department scope belong to `apps/server` (ADR-0008).
 * - **Always current:** every tool call reads the folder again and recompiles when a file or the
 *   text of a document changed, so edits made while the server runs show up in the next answer. An
 *   unchanged folder reuses the last compile.
 * - `compileOverlay` lays the `validate_dsl` files over the folder in memory; nothing is written.
 * - `listFiles` and `readFile` answer from the folder's `FileSet` (`FolderWorkspace.readFiles`):
 *   the workspace files the model is compiled from, read again on every call. The texts of documents
 *   are listed beside them without being read; `readFile` reads the one asked for.
 */
export function folderMcpContext(options: FolderMcpContextOptions): McpContext {
  const folder = new FolderCompiler(options.root);
  const refs: readonly McpRef[] = [{ name: FOLDER_REF, kind: "folder" }];
  return {
    locale: options.locale,
    defaultRef: FOLDER_REF,
    authorize: () => true,
    listRefs: async () => refs,
    async compiled(ref): Promise<McpCompiled | undefined> {
      if (ref !== FOLDER_REF) return undefined;
      return { ref, result: await folder.compiled() };
    },
    async compileOverlay(ref, files): Promise<McpCompiled | undefined> {
      if (ref !== FOLDER_REF) return undefined;
      const merged = withOverlay(await folder.read(), files);
      return { ref, result: await compile(merged.files, merged.documents) };
    },
    async listFiles(ref): Promise<McpFileListing | undefined> {
      if (ref !== FOLDER_REF) return undefined;
      const [files, documents] = await Promise.all([
        folder.workspace.readFiles(),
        folder.workspace.listDocuments(),
      ]);
      const sizes = [...files].map(([path, content]) => ({
        path,
        size: Buffer.byteLength(content, "utf8"),
      }));
      return {
        ref,
        files: [...sizes, ...documents].sort((a, b) => compareStrings(a.path, b.path)),
      };
    },
    async readFile(ref, path): Promise<McpFile | undefined> {
      if (ref !== FOLDER_REF) return undefined;
      const { workspace } = folder;
      if (!isDocumentPath(path)) {
        return { ref, content: (await workspace.readFiles()).get(path) ?? null };
      }
      const document = await workspace.readDocument(path, contentIdOf);
      if (document?.unreadable !== undefined) {
        return { ref, content: null, unreadable: document.unreadable };
      }
      return { ref, content: (await workspace.readDocumentText(path)) ?? null };
    },
    ...(options.onError === undefined ? {} : { onError: options.onError }),
  };
}

/** Compiles a folder, reusing the last result while no file and no document changed. */
class FolderCompiler {
  readonly workspace: FolderWorkspace;
  private latest:
    | { readonly content: WorkspaceContent; readonly result: Promise<CompileResult> }
    | undefined;

  constructor(root: string) {
    this.workspace = new FolderWorkspace(root);
  }

  read(): Promise<WorkspaceContent> {
    return readFolderContent(this.workspace);
  }

  async compiled(): Promise<CompileResult> {
    const content = await this.read();
    const latest = this.latest;
    if (latest !== undefined && sameContent(latest.content, content)) return latest.result;
    const result = compile(content.files, content.documents);
    const entry = { content, result };
    this.latest = entry;
    // A failed compile is not cached: the next call tries again.
    result.catch(() => {
      if (this.latest === entry) this.latest = undefined;
    });
    return result;
  }
}

function sameContent(a: WorkspaceContent, b: WorkspaceContent): boolean {
  return sameFiles(a.files, b.files) && sameDocuments(a.documents, b.documents);
}

/** The same texts, by what a compile sees of them. Both lists are sorted by path. */
function sameDocuments(a: DocumentList, b: DocumentList): boolean {
  if (a.length !== b.length) return false;
  return a.every((file, index) => {
    const other = b[index];
    return (
      file.path === other?.path && file.id === other.id && file.unreadable === other.unreadable
    );
  });
}

function sameFiles(a: FileSet, b: FileSet): boolean {
  if (a.size !== b.size) return false;
  for (const [path, content] of a) if (b.get(path) !== content) return false;
  return true;
}
