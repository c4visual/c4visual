import nodePath from "node:path";

/** The `node:path` functions the CLI uses; tests pass `path.win32` or `path.posix`. */
export type PathApi = Pick<typeof nodePath, "isAbsolute" | "join" | "relative" | "resolve" | "sep">;

/**
 * The absolute OS path of a folder or file argument, resolved against `cwd`. On Windows both `\`
 * and `/` separate segments, and drive letters and UNC paths work; absent means `cwd`.
 *
 * Windows only: a trailing `"` is dropped. `cmd.exe` turns `"C:\my ws\"` into `C:\my ws"` (the
 * `\"` escapes the quote), and `"` cannot occur in Windows file names anyway.
 */
export function resolveArgument(cwd: string, arg: string | undefined, path: PathApi = nodePath) {
  const value = arg ?? ".";
  const cleaned = path.sep === "\\" && value.endsWith('"') ? value.slice(0, -1) : value;
  return path.resolve(cwd, cleaned === "" ? "." : cleaned);
}

/** The OS path of a workspace file (a POSIX path relative to the workspace root). */
export function workspaceFilePath(root: string, file: string, path: PathApi = nodePath): string {
  return path.join(root, ...file.split("/"));
}

/**
 * How the CLI prints a path: relative to `cwd` when it is inside it, absolute otherwise, with `/`
 * as separator on every platform, so output and CI logs look the same on Windows and Linux.
 */
export function displayPath(cwd: string, absolute: string, path: PathApi = nodePath): string {
  const relative = path.relative(cwd, absolute);
  const inside =
    relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  const shown = relative === "" ? "." : inside ? relative : absolute;
  return path.sep === "\\" ? shown.replaceAll("\\", "/") : shown;
}

/** Quotes a path for a command the user may copy (`c4visual validate "my folder"`). */
export function shellArgument(value: string): string {
  return /^[\w./:@+-]+$/.test(value) ? value : `"${value.replaceAll('"', '\\"')}"`;
}
