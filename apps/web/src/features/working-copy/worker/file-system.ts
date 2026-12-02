/**
 * The language server's file system: the working copy in memory, under the workspace URIs
 * `c4visual:/<path>` (`workspaceDocumentUri` of `@c4visual/dsl`). Langium reads a document's text
 * from an open editor document first, then from the text the workspace session holds, then from
 * here; its workspace manager lists folders here. Nothing touches a disk or the network.
 */
import { workspaceDocumentUri, workspaceFilePath } from "@c4visual/dsl";
import type { C4visualLspContext } from "@c4visual/dsl/lsp";
import type { FileSet } from "@c4visual/model";
import type { WorkingCopyChange } from "./protocol";

/** Langium's `FileSystemProvider` (named through dsl, so apps/web needs no langium import). */
type FileSystemProvider = ReturnType<NonNullable<C4visualLspContext["fileSystemProvider"]>>;
type Uri = Parameters<FileSystemProvider["readFile"]>[0];
type FileSystemNode = Awaited<ReturnType<FileSystemProvider["stat"]>>;

/**
 * The workspace-relative path of a `c4visual:/` URI string (as LSP messages carry them), or
 * `undefined` for another scheme.
 */
export function workingCopyPath(uri: string): string | undefined {
  const scheme = "c4visual:/";
  if (!uri.startsWith(scheme)) return undefined;
  try {
    return decodeURIComponent(uri.slice(scheme.length).replace(/^\/+/, ""));
  } catch {
    return undefined;
  }
}

/** A working copy in memory, readable as a Langium file system. */
export class WorkingCopyFileSystem implements FileSystemProvider {
  #files = new Map<string, string>();

  /** Replaces every file (a `load`). */
  replace(files: FileSet): void {
    this.#files = new Map(files);
  }

  /** Applies a change: deletes first, then upserts (a path is never in both). */
  apply(change: WorkingCopyChange): void {
    for (const path of change.delete ?? []) this.#files.delete(path);
    for (const [path, content] of change.upsert ?? []) this.#files.set(path, content);
  }

  /** The text of a workspace path, or `undefined`. */
  text(path: string): string | undefined {
    return this.#files.get(path);
  }

  async stat(uri: Uri): Promise<FileSystemNode> {
    return this.statSync(uri);
  }

  statSync(uri: Uri): FileSystemNode {
    const path = this.#path(uri);
    if (path !== undefined && this.#files.has(path))
      return { isFile: true, isDirectory: false, uri };
    if (path !== undefined && this.#isDirectory(path)) {
      return { isFile: false, isDirectory: true, uri };
    }
    throw new Error(`no such file or directory: ${uri.toString()}`);
  }

  async exists(uri: Uri): Promise<boolean> {
    return this.existsSync(uri);
  }

  existsSync(uri: Uri): boolean {
    const path = this.#path(uri);
    return path !== undefined && (this.#files.has(path) || this.#isDirectory(path));
  }

  async readBinary(uri: Uri): Promise<Uint8Array> {
    return this.readBinarySync(uri);
  }

  readBinarySync(uri: Uri): Uint8Array {
    return new TextEncoder().encode(this.readFileSync(uri));
  }

  async readFile(uri: Uri): Promise<string> {
    return this.readFileSync(uri);
  }

  readFileSync(uri: Uri): string {
    const path = this.#path(uri);
    const text = path === undefined ? undefined : this.#files.get(path);
    if (text === undefined) throw new Error(`no such file: ${uri.toString()}`);
    return text;
  }

  async readDirectory(uri: Uri): Promise<FileSystemNode[]> {
    return this.readDirectorySync(uri);
  }

  /** The entries directly inside a folder, sorted by path (`c4visual:/` is the root). */
  readDirectorySync(uri: Uri): FileSystemNode[] {
    const folder = this.#path(uri);
    if (folder === undefined) return [];
    const prefix = folder === "" ? "" : `${folder}/`;
    const files = new Set<string>();
    const folders = new Set<string>();
    for (const path of this.#files.keys()) {
      if (!path.startsWith(prefix)) continue;
      const [name, ...rest] = path.slice(prefix.length).split("/");
      if (name === undefined || name === "") continue;
      (rest.length === 0 ? files : folders).add(`${prefix}${name}`);
    }
    return [
      ...[...folders].map((path) => ({ path, isFile: false })),
      ...[...files].map((path) => ({ path, isFile: true })),
    ]
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map(({ path, isFile }) => ({
        isFile,
        isDirectory: !isFile,
        uri: workspaceDocumentUri(path),
      }));
  }

  /** The workspace path of a `c4visual:/` URI (`""` for the root), else `undefined`. */
  #path(uri: Uri): string | undefined {
    return workspaceFilePath(uri)?.replace(/\/+$/, "");
  }

  #isDirectory(path: string): boolean {
    if (path === "") return true;
    const prefix = `${path}/`;
    for (const file of this.#files.keys()) if (file.startsWith(prefix)) return true;
    return false;
  }
}
