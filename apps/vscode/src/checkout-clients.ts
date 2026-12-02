/**
 * The language clients of the open checkout roots, kept in step with the workspace: a
 * `c4visual.json` that appears gets a client (also one that arrives inside a folder copied in from
 * outside VS Code), one that goes stops its client, and a root whose set of nested roots
 * changed gets a new client, since its selector, converters and file events are fixed when
 * it starts. No `vscode-languageclient` here: `extension.ts` hands in how a client
 * starts and stops, so the tests run the bookkeeping on stand-ins.
 */
import * as vscode from "vscode";
import { nestedRoots, ROOT_SEARCH, WORKSPACE_CONFIG_FILE } from "./client-options";
import { PATHS_IGNORE_CASE } from "./nested-roots";
import { checkoutPath } from "./uri-converters";

/** How the extension makes, starts and stops the client of one root. */
export interface CheckoutClientHost<T> {
  /** The checkout roots of the open workspace now (`findCheckoutRoots`). */
  findRoots(): Promise<readonly vscode.Uri[]>;
  /** A new, not yet started client for `root`; `roots` are every root it is started among. */
  create(root: vscode.Uri, roots: readonly vscode.Uri[]): T;
  start(client: T): Promise<void>;
  /**
   * Stops the client and frees what belongs to it (its watchers, the preview's tie). A stop that
   * rejects holds up nothing: the client is no longer listed and the other clients still stop.
   */
  stop(client: T): Promise<void>;
}

/** A running client and the root it serves. */
export interface RootClient<T> {
  readonly root: vscode.Uri;
  readonly client: T;
}

interface Entry<T> extends RootClient<T> {
  /** `nestedRoots(root, roots)` at its start, joined: a change needs a new client. */
  readonly nested: string;
}

/**
 * One client per checkout root. `refresh` looks for the roots again and starts, stops and
 * restarts clients to match; `restart` stops every client first. Calls run one after the other,
 * and the requests that arrive while one runs share one more run, so a burst of file events (a
 * `git checkout`) looks for the roots twice at most. After `stopAll` nothing starts again.
 */
export class CheckoutClients<T> {
  private entries: Entry<T>[] = [];
  private queue: Promise<void> = Promise.resolve();
  private waiting: Promise<void> | undefined;
  private stopped = false;

  constructor(private readonly host: CheckoutClientHost<T>) {}

  /** The running clients, sorted by root. */
  get running(): readonly RootClient<T>[] {
    return this.entries;
  }

  /** Looks for the roots again and starts and stops clients to match. */
  refresh(): Promise<void> {
    if (this.waiting !== undefined) return this.waiting;
    const run = this.enqueue(() => {
      this.waiting = undefined;
      return this.sync();
    });
    this.waiting = run;
    return run;
  }

  /** Stops every client, looks for the roots again and starts them anew. */
  restart(): Promise<void> {
    return this.enqueue(async () => {
      const stopping = this.entries;
      this.entries = [];
      await this.stopEntries(stopping);
      await this.sync();
    });
  }

  /** Stops every client for good (`deactivate`). */
  stopAll(): Promise<void> {
    this.stopped = true;
    return this.enqueue(async () => {
      const stopping = this.entries;
      this.entries = [];
      await this.stopEntries(stopping);
    });
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.queue.then(task);
    // A failed run (a client that did not start) does not block the next one.
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async sync(): Promise<void> {
    if (this.stopped) return;
    const roots = await this.host.findRoots();
    if (this.stopped) return;
    const wanted = new Map(roots.map((root) => [root.toString(), root]));
    const keep: Entry<T>[] = [];
    const gone: Entry<T>[] = [];
    for (const entry of this.entries) {
      const root = wanted.get(entry.root.toString());
      if (root !== undefined && nestedKey(root, roots) === entry.nested) keep.push(entry);
      else gone.push(entry);
    }
    // Stop first, so a restarted root never has two servers at once.
    this.entries = keep;
    await this.stopEntries(gone);
    const kept = new Set(keep.map((entry) => entry.root.toString()));
    const added = [...wanted.keys()]
      .filter((key) => !kept.has(key))
      .map((key): Entry<T> => {
        const root = wanted.get(key) as vscode.Uri;
        return { root, client: this.host.create(root, roots), nested: nestedKey(root, roots) };
      });
    this.entries = [...keep, ...added].sort((a, b) =>
      a.root.toString() < b.root.toString() ? -1 : 1,
    );
    await Promise.all(added.map(({ client }) => this.host.start(client)));
  }

  /** Stops every client of `entries`; one that fails to stop keeps none of the others running. */
  private async stopEntries(entries: readonly Entry<T>[]): Promise<void> {
    await Promise.allSettled(entries.map(({ client }) => this.host.stop(client)));
  }
}

/**
 * The running client whose checkout holds `uri`: the innermost root. Roots compare as the URI
 * converters compare (`checkoutPath`: a drive letter or a UNC server in any case, and the root's
 * folders without case where `ignoreCase`), so the preview asks the server that serves the document.
 */
export function clientAt<T>(
  running: readonly RootClient<T>[],
  uri: vscode.Uri,
  ignoreCase = PATHS_IGNORE_CASE,
): T | undefined {
  let found: { readonly client: T; readonly length: number } | undefined;
  for (const { root, client } of running) {
    if (checkoutPath(root, uri, [], ignoreCase) === undefined) continue;
    const length = root.path.replace(/\/+$/, "").length;
    if (found === undefined || length > found.length) found = { client, length };
  }
  return found?.client;
}

/** What `stopLanguageClient` needs of a `LanguageClient`, its `State` values among them. */
export interface StoppableClient<S> {
  readonly state: S;
  start(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * Stops a language client in whatever state it is: one still starting is first awaited (its
 * start cannot be stopped), and only a running one is stopped, since `stop()` throws in any other
 * state (a client whose server did not start). A stop that fails (the 2 s timeout) is ignored: the
 * client has written it to its output channel and counts as stopped.
 */
export async function stopLanguageClient<S>(
  client: StoppableClient<S>,
  states: { readonly starting: S; readonly running: S },
): Promise<void> {
  if (client.state === states.starting) await client.start().catch(() => undefined);
  if (client.state !== states.running) return;
  await client.stop().catch(() => undefined);
}

function nestedKey(root: vscode.Uri, roots: readonly vscode.Uri[]): string {
  return nestedRoots(root, roots).join("\n");
}

function inNodeModules(uri: vscode.Uri): boolean {
  return uri.path.split("/").includes("node_modules");
}

function isConfigFile(uri: vscode.Uri): boolean {
  return uri.path.endsWith(`/${WORKSPACE_CONFIG_FILE}`);
}

/**
 * True when `uri` is `root` or a folder that holds it: the root's `c4visual.json` lies strictly
 * inside `uri`. `checkoutPath` compares as the converters do, so a drive letter or a UNC server
 * in another case (the watcher's `/C:/…` against `findFiles`' `/c:/…`) still matches.
 */
function holds(uri: vscode.Uri, root: vscode.Uri): boolean {
  return checkoutPath(uri, vscode.Uri.joinPath(root, WORKSPACE_CONFIG_FILE)) !== undefined;
}

/**
 * How long a created folder waits for the next one before the roots are looked for again (ms). A
 * folder copied or cloned into the workspace arrives as a burst of folder events (one per folder VS
 * Code reports), and the burst gets one lookup, after its last folder.
 */
export const FOLDER_CREATE_DEBOUNCE_MS = 250;

/**
 * True for a created path that may bring a root: outside `node_modules`, where
 * `findFiles` looks for none, and outside `.git`, which VS Code's `files.exclude` hides from
 * `findFiles` and git fills with folders (refs, logs). A created `c4visual.json` is the config
 * watcher's business.
 */
function mayBringRoot(uri: vscode.Uri): boolean {
  const segments = uri.path.split("/");
  return !segments.includes("node_modules") && !segments.includes(".git") && !isConfigFile(uri);
}

/** True when `uri` is a folder on disk now (also a link to one); false when it is gone again. */
async function isFolder(uri: vscode.Uri): Promise<boolean> {
  try {
    const { type } = await vscode.workspace.fs.stat(uri);
    return (type & vscode.FileType.Directory) !== 0;
  } catch {
    return false;
  }
}

/**
 * Calls `changed` when the checkout roots may have changed: a `c4visual.json` created or
 * deleted outside `node_modules` (`ROOT_SEARCH`), a deleted folder that held one of the `roots()`
 * (VS Code reports a deleted folder, not its files), a created folder (below) and the open
 * folders changing (`onDidChangeWorkspaceFolders`). The caller disposes what it returns.
 *
 * A created folder: a checkout folder moved, copied or cloned into the workspace from
 * outside VS Code may raise only its folder's event, not one for its `c4visual.json`. One `stat`
 * per created path (`mayBringRoot`) tells a folder from a file; a folder calls `changed` once the
 * creates have paused for `FOLDER_CREATE_DEBOUNCE_MS`, so a file costs a `stat` and no lookup of
 * the roots, and a burst of folders costs one. The lookup (`findFiles`) finds the root at any
 * depth of the new folder.
 */
export function watchCheckoutRoots(
  changed: () => void,
  roots: () => readonly vscode.Uri[],
): vscode.Disposable[] {
  const configs = vscode.workspace.createFileSystemWatcher(ROOT_SEARCH.include, false, true, false);
  const paths = vscode.workspace.createFileSystemWatcher("**/*", false, true, false);
  const onConfig = (uri: vscode.Uri) => {
    if (!inNodeModules(uri) && isConfigFile(uri)) changed();
  };
  let disposed = false;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const onCreate = async (uri: vscode.Uri) => {
    if (!mayBringRoot(uri) || !(await isFolder(uri)) || disposed) return;
    clearTimeout(waiting);
    waiting = setTimeout(() => {
      waiting = undefined;
      changed();
    }, FOLDER_CREATE_DEBOUNCE_MS);
  };
  return [
    configs,
    paths,
    configs.onDidCreate(onConfig),
    configs.onDidDelete(onConfig),
    paths.onDidCreate((uri) => {
      void onCreate(uri);
    }),
    paths.onDidDelete((uri) => {
      if (roots().some((root) => holds(uri, root))) changed();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => changed()),
    {
      dispose() {
        disposed = true;
        clearTimeout(waiting);
      },
    },
  ];
}
