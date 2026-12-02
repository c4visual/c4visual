/**
 * The language client's URI converters for one checkout: VS Code's
 * `file:///<root>/<path>` ↔ the language server's `c4visual:/<path>` (`workspaceDocumentUri` of
 * `@c4visual/dsl`), so `dsl` keeps its workspace URIs and the server never sees a disk path. Every
 * other URI passes through unchanged, also the root folder itself: the server's workspace manager
 * then finds no `c4visual:/` folder to load, the compiler's session holds the workspace. So do the
 * paths of a nested checkout root, in both directions: they belong to its own client.
 */
import * as vscode from "vscode";
import { isInNestedRoot, PATHS_IGNORE_CASE, startsWithPath } from "./nested-roots";
import { WORKSPACE_SCHEME } from "./protocol";

export interface UriConverters {
  /** VS Code → server (`uriConverters.code2Protocol`). */
  code2Protocol(uri: vscode.Uri): string;
  /** Server → VS Code (`uriConverters.protocol2Code`). */
  protocol2Code(value: string): vscode.Uri;
}

/**
 * A URI path for comparing: the drive letter in lower case (VS Code writes `/c:/…` from a parsed
 * `file:///c%3A/…`, `/C:/…` from `Uri.file("C:\…")`), no trailing slash.
 */
function comparable(path: string): string {
  return path.replace(/^\/([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}:`);
}

function withoutTrailingSlash(path: string): string {
  return path.replace(/\/+$/, "");
}

/**
 * The workspace-relative POSIX path of `uri` (decoded, as `Uri.path` is), or `undefined` when it is
 * not strictly inside `root`: another scheme or authority (a UNC server), another folder, the root
 * itself, or one of the `nested` roots (paths relative to `root`) or a path inside one. With
 * `ignoreCase` (default `PATHS_IGNORE_CASE`: not on Linux) the root's folders and the nested
 * roots match in any case, as VS Code's document selector matches a pattern's base; the
 * relative path keeps the case of `uri`.
 */
export function checkoutPath(
  root: vscode.Uri,
  uri: vscode.Uri,
  nested: readonly string[] = [],
  ignoreCase = PATHS_IGNORE_CASE,
): string | undefined {
  if (uri.scheme !== root.scheme) return undefined;
  if (uri.authority.toLowerCase() !== root.authority.toLowerCase()) return undefined;
  const prefix = `${comparable(withoutTrailingSlash(root.path))}/`;
  const path = comparable(uri.path);
  if (!startsWithPath(path, prefix, ignoreCase)) return undefined;
  const relative = path.slice(prefix.length);
  if (relative === "" || isInNestedRoot(relative, nested, ignoreCase)) return undefined;
  return relative;
}

/**
 * The converters for the checkout at `root` (the folder holding `c4visual.json`); `nested` are the
 * checkout roots inside it (paths relative to `root`, `nestedRoots`), whose paths pass through;
 * `ignoreCase` as `checkoutPath`'s.
 */
export function uriConverters(
  root: vscode.Uri,
  nested: readonly string[] = [],
  ignoreCase = PATHS_IGNORE_CASE,
): UriConverters {
  const rootPath = withoutTrailingSlash(root.path);
  return {
    code2Protocol(uri) {
      const path = checkoutPath(root, uri, nested, ignoreCase);
      if (path === undefined) return uri.toString();
      return vscode.Uri.from({ scheme: WORKSPACE_SCHEME, path: `/${path}` }).toString();
    },
    protocol2Code(value) {
      const uri = vscode.Uri.parse(value);
      if (uri.scheme !== WORKSPACE_SCHEME) return uri;
      const path = uri.path.replace(/^\/+/, "");
      if (isInNestedRoot(path, nested, ignoreCase)) return uri;
      return vscode.Uri.from({
        scheme: root.scheme,
        authority: root.authority,
        path: `${rootPath}/${path}`,
      });
    },
  };
}
