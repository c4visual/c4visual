/**
 * The language server's file system: the checkout as read from disk, in memory,
 * under the workspace URIs `c4visual:/<path>`. Langium reads a document's text from an open buffer
 * first, then from the text the compiler's session holds, then from here. Folders list nothing:
 * the compiler loads the workspace into the session, so Langium's workspace manager, whatever
 * folders the client names, loads no document of its own.
 */
import type { C4visualLspContext } from "@c4visual/dsl/lsp";
import { WORKSPACE_SCHEME } from "./protocol";

/** Langium's `FileSystemProvider` (named through dsl, so apps/vscode needs no langium import). */
type FileSystemProvider = ReturnType<NonNullable<C4visualLspContext["fileSystemProvider"]>>;
type Uri = Parameters<FileSystemProvider["readFile"]>[0];
type FileSystemNode = Awaited<ReturnType<FileSystemProvider["stat"]>>;

/**
 * The workspace-relative path of a `c4visual:/` URI string (as LSP messages carry it, encoded), or
 * `undefined` for another scheme or a malformed escape.
 */
export function checkoutUriPath(uri: string): string | undefined {
  const prefix = `${WORKSPACE_SCHEME}:`;
  if (!uri.startsWith(prefix)) return undefined;
  try {
    return decodeURIComponent(uri.slice(prefix.length).replace(/^\/+/, ""));
  } catch {
    return undefined;
  }
}

/** The checkout's files in memory, readable as a Langium file system. */
export class CheckoutFileSystem implements FileSystemProvider {
  #files = new Map<string, string>();

  /** Replaces every file (the first read of the checkout). */
  replace(files: ReadonlyMap<string, string>): void {
    this.#files = new Map(files);
  }

  /** Sets (`text`) or removes (`undefined`) one file. */
  set(path: string, text: string | undefined): void {
    if (text === undefined) this.#files.delete(path);
    else this.#files.set(path, text);
  }

  /** The text of a workspace path, or `undefined`. */
  text(path: string): string | undefined {
    return this.#files.get(path);
  }

  /** Every workspace path, in the order they were added. */
  paths(): string[] {
    return [...this.#files.keys()];
  }

  async stat(uri: Uri): Promise<FileSystemNode> {
    return this.statSync(uri);
  }

  statSync(uri: Uri): FileSystemNode {
    if (this.#text(uri) !== undefined) return { isFile: true, isDirectory: false, uri };
    throw new Error(`no such file: ${uri.toString()}`);
  }

  async exists(uri: Uri): Promise<boolean> {
    return this.existsSync(uri);
  }

  existsSync(uri: Uri): boolean {
    return this.#text(uri) !== undefined;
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
    const text = this.#text(uri);
    if (text === undefined) throw new Error(`no such file: ${uri.toString()}`);
    return text;
  }

  async readDirectory(uri: Uri): Promise<FileSystemNode[]> {
    return this.readDirectorySync(uri);
  }

  /** Lists nothing (see the module comment). */
  readDirectorySync(_uri: Uri): FileSystemNode[] {
    return [];
  }

  #text(uri: Uri): string | undefined {
    if (uri.scheme !== WORKSPACE_SCHEME) return undefined;
    return this.#files.get(uri.path.replace(/^\/+/, ""));
  }
}
