import { type CompileResult, compile } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import type { McpCompiled, McpContext, McpFile, McpFileListing, McpRef } from "@c4visual/mcp";
import { type FileSet, FolderWorkspace, toFileSet } from "@c4visual/workspace";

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
 * - **Always current:** every tool call reads the folder again and recompiles when a file
 *   changed, so edits made while the server runs show up in the next answer. An unchanged folder
 *   reuses the last compile.
 * - `compileOverlay` lays the `validate_dsl` files over the folder in memory; nothing is written.
 * - `listFiles` and `readFile` answer from the folder's `FileSet` (`FolderWorkspace.readFiles`):
 *   the workspace files the model is compiled from, read again on every call.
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
      const base = await folder.read();
      // An overlay file replaces the folder's file of the same path; new paths are added. The
      // merged set is sorted by path again, like every `FileSet`.
      return { ref, result: await compile(toFileSet(new Map([...base, ...files]))) };
    },
    async listFiles(ref): Promise<McpFileListing | undefined> {
      if (ref !== FOLDER_REF) return undefined;
      const files = [...(await folder.read())].map(([path, content]) => ({
        path,
        size: Buffer.byteLength(content, "utf8"),
      }));
      return { ref, files };
    },
    async readFile(ref, path): Promise<McpFile | undefined> {
      if (ref !== FOLDER_REF) return undefined;
      return { ref, content: (await folder.read()).get(path) ?? null };
    },
    ...(options.onError === undefined ? {} : { onError: options.onError }),
  };
}

/** Compiles a folder, reusing the last result while no file changed. */
class FolderCompiler {
  private readonly workspace: FolderWorkspace;
  private latest: { readonly files: FileSet; readonly result: Promise<CompileResult> } | undefined;

  constructor(root: string) {
    this.workspace = new FolderWorkspace(root);
  }

  read(): Promise<FileSet> {
    return this.workspace.readFiles();
  }

  async compiled(): Promise<CompileResult> {
    const files = await this.read();
    const latest = this.latest;
    if (latest !== undefined && sameFiles(latest.files, files)) return latest.result;
    const result = compile(files);
    const entry = { files, result };
    this.latest = entry;
    // A failed compile is not cached: the next call tries again.
    result.catch(() => {
      if (this.latest === entry) this.latest = undefined;
    });
    return result;
  }
}

function sameFiles(a: FileSet, b: FileSet): boolean {
  if (a.size !== b.size) return false;
  for (const [path, content] of a) if (b.get(path) !== content) return false;
  return true;
}
