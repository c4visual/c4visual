// A stand-in for the `vscode` module (the Vitest alias in vitest.config.ts): the parts the client
// options use. `Uri` is `vscode-uri`, the library VS Code's own `Uri` was published as, so parsing,
// encoding (`file:///c%3A/…`) and `fsPath` behave as in VS Code. Tests set `env.language` and
// `workspace.findFiles`, read the watchers they created and fire their events (`fire`) and the
// open folders' change (`workspaceFoldersChanged`), and say what is on disk for
// `workspace.fs.stat` (`onDisk`, `statted`).
import { URI, Utils } from "vscode-uri";

export const Uri = {
  parse: (value: string, strict?: boolean) => URI.parse(value, strict),
  file: (path: string) => URI.file(path),
  from: (components: {
    scheme: string;
    authority?: string;
    path?: string;
    query?: string;
    fragment?: string;
  }) => URI.from(components),
  joinPath: (base: URI, ...segments: string[]) => Utils.joinPath(base, ...segments),
};

export class RelativePattern {
  readonly baseUri: URI;
  readonly pattern: string;

  constructor(base: URI | string, pattern: string) {
    this.baseUri = typeof base === "string" ? URI.file(base) : base;
    this.pattern = pattern;
  }
}

/** An event of the stand-in: listeners in order, each removed by its disposable. */
class StubEvent<T> {
  private readonly listeners = new Set<(value: T) => void>();

  readonly event = (listener: (value: T) => void) => {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  };

  fire(value: T): void {
    for (const listener of [...this.listeners]) listener(value);
  }

  get size(): number {
    return this.listeners.size;
  }
}

type WatcherEvent = "create" | "change" | "delete";

/**
 * A watcher of `workspace.createFileSystemWatcher`: its pattern, the kinds of events it ignores,
 * whether it was disposed, and `fire` for the events VS Code would report (ignored kinds and a
 * disposed watcher report nothing).
 */
export interface StubWatcher {
  readonly globPattern: RelativePattern | string;
  readonly ignored: readonly WatcherEvent[];
  disposed: boolean;
  dispose(): void;
  onDidCreate(listener: (uri: URI) => void): { dispose(): void };
  onDidChange(listener: (uri: URI) => void): { dispose(): void };
  onDidDelete(listener: (uri: URI) => void): { dispose(): void };
  fire(kind: WatcherEvent, uri: URI): void;
}

export const created: StubWatcher[] = [];

/** `vscode.FileType`: a link to a folder is `SymbolicLink | Directory`. */
export const FileType = { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 } as const;

/** What `workspace.fs.stat` finds: a URI (as a string) and its `FileType`; any other is not there. */
export const onDisk = new Map<string, number>();

/** Every URI `workspace.fs.stat` was asked for, in order. */
export const statted: string[] = [];

const workspaceFolders = new StubEvent<unknown>();

/** Reports a change of the open folders to `onDidChangeWorkspaceFolders`. */
export function workspaceFoldersChanged(): void {
  workspaceFolders.fire({ added: [], removed: [] });
}

/** How many listeners `onDidChangeWorkspaceFolders` has. */
export function workspaceFolderListeners(): number {
  return workspaceFolders.size;
}

export const workspace = {
  findFiles: async (_include: string, _exclude?: string): Promise<URI[]> => [],
  createFileSystemWatcher(
    globPattern: RelativePattern | string,
    ignoreCreate = false,
    ignoreChange = false,
    ignoreDelete = false,
  ): StubWatcher {
    const events = {
      create: new StubEvent<URI>(),
      change: new StubEvent<URI>(),
      delete: new StubEvent<URI>(),
    };
    const ignored = (
      [
        ["create", ignoreCreate],
        ["change", ignoreChange],
        ["delete", ignoreDelete],
      ] as const
    ).flatMap(([kind, ignore]) => (ignore ? [kind] : []));
    const watcher: StubWatcher = {
      globPattern,
      ignored,
      disposed: false,
      dispose() {
        watcher.disposed = true;
      },
      onDidCreate: events.create.event,
      onDidChange: events.change.event,
      onDidDelete: events.delete.event,
      fire(kind, uri) {
        if (!watcher.disposed && !ignored.includes(kind)) events[kind].fire(uri);
      },
    };
    created.push(watcher);
    return watcher;
  },
  onDidChangeWorkspaceFolders: workspaceFolders.event,
  fs: {
    /** As VS Code's: the entry's type, or a rejection for a path that is not there. */
    async stat(uri: URI): Promise<{ type: number; ctime: number; mtime: number; size: number }> {
      statted.push(uri.toString());
      const type = onDisk.get(uri.toString());
      if (type === undefined) throw new Error(`FileNotFound: ${uri.toString()}`);
      return { type, ctime: 0, mtime: 0, size: 0 };
    },
  },
};

export const env = { language: "en" };
