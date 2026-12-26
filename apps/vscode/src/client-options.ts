/**
 * Where the extension starts language servers and with which options: one language
 * client per checkout root, a folder that holds `c4visual.json`. Only `vscode` at run time (the
 * `LanguageClient` itself is `extension.ts`'s), so the tests check the options against a stand-in.
 */
import * as vscode from "vscode";
import type { LanguageClientOptions } from "vscode-languageclient/node";
import { LANGUAGE_ID } from "./index";
import { uiLocale } from "./locale";
import { isInNestedRoot, outermostRoots, ownedPatterns, PATHS_IGNORE_CASE } from "./nested-roots";
import { isSkippedFolder, type ServerInitOptions, WORKSPACE_SCHEME } from "./protocol";
import { checkoutPath, uriConverters } from "./uri-converters";

/** The workspace settings file that marks a checkout root (spec §3, `WORKSPACE_CONFIG_FILE`). */
export const WORKSPACE_CONFIG_FILE = "c4visual.json";

/** `findFiles` for the roots: every `c4visual.json`, none inside `node_modules`. */
export const ROOT_SEARCH = {
  include: `**/${WORKSPACE_CONFIG_FILE}`,
  exclude: "**/node_modules/**",
} as const;

/**
 * The files whose changes the server follows, relative to the root: the workspace files of
 * `FolderWorkspace` (`**\/*.c4v`, `**\/*.bpmn`, `c4visual.json` at the root) and the texts of
 * documents (`.md` below `catalog/` and `departments/`, so a README elsewhere sends nothing). Their
 * watchers report changes only; the watcher of `CREATE_DELETE_PATTERN` reports them created and
 * deleted.
 */
export const FILE_EVENT_PATTERNS = [
  "**/*.{c4v,bpmn}",
  WORKSPACE_CONFIG_FILE,
  "{catalog,departments}/**/*.md",
] as const;

/**
 * Every path created or deleted under the root: VS Code reports a created, deleted or
 * renamed folder, not its files, so the server reads the checkout again on a folder's event, and a
 * glob of file names would miss it. No change events: a changed file that is no workspace file
 * sends none. The server registers no watcher of its own (Langium's would watch every file of the
 * VS Code workspace, for every root), so these four watchers are its only file events.
 */
export const CREATE_DELETE_PATTERN = "**/*";

/** The checkout roots: the folders of the given `c4visual.json` files, unique, sorted by URI. */
export function checkoutRoots(configFiles: readonly vscode.Uri[]): vscode.Uri[] {
  const roots = new Map<string, vscode.Uri>();
  for (const file of configFiles) {
    const root = vscode.Uri.joinPath(file, "..");
    roots.set(root.toString(), root);
  }
  return [...roots.keys()].sort().map((key) => roots.get(key) as vscode.Uri);
}

/** Every checkout root in the open folders (`vscode.workspace.findFiles`). */
export async function findCheckoutRoots(): Promise<vscode.Uri[]> {
  return checkoutRoots(await vscode.workspace.findFiles(ROOT_SEARCH.include, ROOT_SEARCH.exclude));
}

/**
 * The checkout roots inside `root` as paths relative to it, the outermost ones only (a root
 * inside a nested root is that one's business), sorted. Each belongs to its own client.
 */
export function nestedRoots(
  root: vscode.Uri,
  roots: readonly vscode.Uri[],
  ignoreCase = PATHS_IGNORE_CASE,
): string[] {
  return outermostRoots(
    roots.flatMap((other) => {
      const path = checkoutPath(root, other, [], ignoreCase);
      return path === undefined ? [] : [path.replace(/\/+$/, "")];
    }),
    ignoreCase,
  );
}

/**
 * True for a file event the server has no use for: in a `nested` root (a watcher's glob cannot
 * leave a folder out) or inside `node_modules` or a dot-folder (`.git`, whose lock files come and
 * go with every git command), which `FolderWorkspace` never reads. `uri` is the event's, already
 * converted: `c4visual:/<path>` inside the root, a nested root's paths passed through.
 */
function droppedFileEvent(
  root: vscode.Uri,
  uri: vscode.Uri,
  nested: readonly string[],
  ignoreCase: boolean,
): boolean {
  if (uri.scheme === WORKSPACE_SCHEME) {
    return uri.path.replace(/^\/+/, "").split("/").slice(0, -1).some(isSkippedFolder);
  }
  const path = checkoutPath(root, uri, [], ignoreCase);
  return path !== undefined && isInNestedRoot(path, nested, ignoreCase);
}

/** The client's name, also its output channel's: `C4visual (<folder name>)`. */
export function clientName(root: vscode.Uri): string {
  const name = root.path.replace(/\/+$/, "").split("/").at(-1) ?? "";
  return name === "" ? "C4visual" : `C4visual (${name})`;
}

export interface CheckoutClient {
  readonly options: LanguageClientOptions;
  /** The file watchers of `synchronize.fileEvents`; the caller disposes them with the client. */
  readonly watchers: readonly vscode.FileSystemWatcher[];
}

/**
 * The options of the language client for the checkout at `root`: `.c4v` documents on disk under
 * the root (an open buffer reaches the server and wins over the file), the file events of
 * `FILE_EVENT_PATTERNS` (changed) and `CREATE_DELETE_PATTERN` (created and deleted), the URI
 * converters `file:///<root>/<path>` ↔ `c4visual:/<path>`, and the root and the UI language
 * (`uiLocale(language)`, `vscode.env.language`) as `initializationOptions`. `roots` are every checkout
 * root the extension serves: those inside `root` (`nestedRoots`) are left out of the selector
 * (`ownedPatterns`), the converters and the file events, so a document or file there
 * reaches its own root's server only. `roots` is required: a caller that dropped it would leave
 * every nested root to the outer client too. `ignoreCase` (default `PATHS_IGNORE_CASE`: not on
 * Linux) leaves a nested root out in any case of its folders, as VS Code matches a selector's base
 * folder.
 */
export function checkoutClientOptions(
  root: vscode.Uri,
  language: string,
  roots: readonly vscode.Uri[],
  ignoreCase = PATHS_IGNORE_CASE,
): CheckoutClient {
  const nested = nestedRoots(root, roots, ignoreCase);
  const watchers = [
    // Changes only: the last watcher reports these files created and deleted.
    ...FILE_EVENT_PATTERNS.map((pattern) =>
      vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(root, pattern),
        true,
        false,
        true,
      ),
    ),
    vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(root, CREATE_DELETE_PATTERN),
      false,
      true,
      false,
    ),
  ];
  const initializationOptions: ServerInitOptions = {
    root: root.fsPath,
    locale: uiLocale(language),
  };
  return {
    watchers,
    options: {
      documentSelector: ownedPatterns(nested, ignoreCase).map(({ base, pattern }) => ({
        scheme: "file",
        language: LANGUAGE_ID,
        pattern: {
          baseUri: (base === "" ? root : vscode.Uri.joinPath(root, ...base.split("/"))).toString(),
          pattern,
        },
      })),
      synchronize: { fileEvents: watchers },
      middleware: {
        workspace: {
          didChangeWatchedFile(event, next) {
            return droppedFileEvent(root, vscode.Uri.parse(event.uri), nested, ignoreCase)
              ? Promise.resolve()
              : next(event);
          },
        },
      },
      uriConverters: uriConverters(root, nested, ignoreCase),
      initializationOptions,
    },
  };
}
