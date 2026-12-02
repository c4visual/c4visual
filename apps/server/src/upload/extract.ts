import {
  isWorkspaceFilePath,
  type PayloadTooLargeDetails,
  type UploadRequest,
} from "@c4visual/api-contract";
import { inflateZipEntry, readZipDirectory, type ZipEntry, ZipFormatError } from "@c4visual/import";
import { isPortableWorkspacePath, isSafeRelativePath, isSafeWorkspacePath } from "@c4visual/model";
import type { FileSet } from "@c4visual/workspace";
import type { UploadConfig } from "../config.ts";
import { ApiProblem } from "../errors.ts";

/** An upload unpacked and checked: what will be laid over the branch. */
export interface ExtractedUpload {
  /**
   * The workspace files (`isWorkspaceFilePath`, spec §3) by path, sorted: UTF-8 text without a
   * BOM and with LF line endings, exactly as git will store and return it.
   */
  readonly files: FileSet;
  /** Uploaded paths outside the workspace layout, sorted; not committed. */
  readonly ignored: readonly string[];
}

/** Why an upload is unusable: `details.reason` of `invalid_upload`. */
export type InvalidUploadReason =
  /** Commit only: every uploaded file equals the branch's. */
  | "no-changes"
  | "invalid-zip"
  | "unsafe-path"
  | "duplicate-path"
  | "not-utf8"
  | "no-workspace-files";

/** Zip entries macOS adds for resource forks; never part of a workspace. */
const MACOS_METADATA = "__MACOSX/";

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** 422 `invalid_upload` with `details.reason` and, for a path reason, the path. */
export function invalid(reason: InvalidUploadReason, message: string, path?: string): ApiProblem {
  return new ApiProblem(
    "invalid_upload",
    message,
    path === undefined ? { reason } : { reason, path },
  );
}

/** 413 `payload_too_large` for a size check of an upload (also an imported file). */
export function tooLarge(limits: UploadConfig, limit: "maxBytes" | "maxFiles"): ApiProblem {
  const what = limit === "maxBytes" ? `${limits.maxBytes} bytes` : `${limits.maxFiles} files`;
  const details: PayloadTooLargeDetails = {
    limit,
    maxBytes: limits.maxBytes,
    maxFiles: limits.maxFiles,
  };
  return new ApiProblem("payload_too_large", `The upload exceeds ${what}`, details);
}

/** Text as git stores it: without a leading BOM (git reads drop it) and with LF line endings. */
function normalizeText(text: string): string {
  return (text.startsWith("\uFEFF") ? text.slice(1) : text).replaceAll("\r\n", "\n");
}

function byPath(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Unpacks and checks an upload (overview §7, §10): at most `maxFiles` entries and `maxBytes`
 * uncompressed bytes of workspace files (`payload_too_large`); every path relative and safe
 * (`isSafeRelativePath`, so zip entries can't climb out: zip-slip); workspace files also without a
 * segment that is `.git` or one of its NTFS/HFS+ aliases (`isSafeWorkspacePath`) and with
 * names Windows can check out (`isPortableWorkspacePath`: no device name such as `con` or
 * `aux.c4v`, none of `< > " | ? *`, no dot or space at the end of a name), while other entries may
 * sit in `.git/` or have such a name and are ignored; no duplicates; workspace files valid UTF-8; at
 * least one workspace file (`invalid_upload`, with `details.reason` and `path`). Files outside the
 * layout are only listed in `ignored`.
 *
 * A zip whose entries all sit in one top-level folder (as when the workspace folder itself was
 * zipped) and that has no workspace file outside it is read relative to that folder.
 *
 * @throws ApiProblem
 */
export function extractUpload(request: UploadRequest, limits: UploadConfig): ExtractedUpload {
  const entries =
    request.kind === "files" ? fromFiles(request.files, limits) : fromZip(request.data, limits);
  const files = new Map<string, string>();
  const ignored: string[] = [];
  for (const [path, content] of entries) {
    if (content === null) ignored.push(path);
    else files.set(path, content);
  }
  if (files.size === 0) {
    throw invalid(
      "no-workspace-files",
      "The upload has no workspace file (c4visual.json, catalog/**/*.c4v, departments/<id>/**)",
    );
  }
  return {
    files: new Map([...files].sort(([a], [b]) => byPath(a, b))),
    ignored: ignored.sort(byPath),
  };
}

/** Paths with their text, or `null` for files outside the workspace layout. */
type Entries = ReadonlyArray<readonly [string, string | null]>;

function isWorkspacePath(path: string): boolean {
  if (!isWorkspaceFilePath(path)) return false;
  // isSafeRelativePath allows `.git` segments (a zipped clone has them); git does not, and
  // isSafeWorkspacePath refuses `.git` and its NTFS/HFS+ aliases as git does.
  if (!isSafeWorkspacePath(path)) {
    throw invalid("unsafe-path", `Unsupported path in the upload: ${path}`, path);
  }
  // A workspace file is written into the repository: Windows must be able to check it out
  // (no device name, none of < > " | ? *, no dot or space at the end of a name).
  if (!isPortableWorkspacePath(path)) {
    throw invalid("unsafe-path", `Windows cannot check out this path of the upload: ${path}`, path);
  }
  return true;
}

function fromFiles(
  files: ReadonlyArray<{ readonly path: string; readonly content: string }>,
  limits: UploadConfig,
): Entries {
  if (files.length > limits.maxFiles) throw tooLarge(limits, "maxFiles");
  let bytes = 0;
  return files.map((file) => {
    if (!isWorkspacePath(file.path)) return [file.path, null] as const;
    // JSON strings may hold lone surrogates, which have no UTF-8 encoding.
    if (!file.content.isWellFormed()) {
      throw invalid("not-utf8", `${file.path} is not valid Unicode text`, file.path);
    }
    bytes += Buffer.byteLength(file.content, "utf8");
    if (bytes > limits.maxBytes) throw tooLarge(limits, "maxBytes");
    return [file.path, normalizeText(file.content)] as const;
  });
}

function fromZip(base64: string, limits: UploadConfig): Entries {
  const data = Buffer.from(base64, "base64");
  // Pass 1: the central directory only (nothing is inflated), stopped at the first file past
  // maxFiles. Its records must not share or overlap their data, so each byte of the zip is
  // inflated at most once.
  let directory: ZipEntry[];
  try {
    directory = readZipDirectory(data, {
      maxFiles: limits.maxFiles,
      tooMany: () => tooLarge(limits, "maxFiles"),
    });
  } catch (error) {
    if (error instanceof ZipFormatError) {
      throw invalid("invalid-zip", "The zip archive is unreadable");
    }
    throw error;
  }
  const listed = directory.filter((entry) => !entry.name.endsWith("/"));

  const names = new Set<string>();
  for (const { name } of listed) {
    if (!isSafeRelativePath(name)) {
      throw invalid("unsafe-path", `Unsafe path in the zip: ${JSON.stringify(name)}`, name);
    }
    if (names.has(name)) throw invalid("duplicate-path", `Duplicate zip entry: ${name}`, name);
    names.add(name);
  }

  const prefix = wrapperFolder(listed.map((entry) => entry.name));
  /** The entries to inflate, with their workspace paths. */
  const selected: Array<readonly [ZipEntry, string]> = [];
  const entries: Array<readonly [string, string | null]> = [];
  const paths = new Set<string>();
  let bytes = 0;
  for (const entry of listed) {
    const { name } = entry;
    const path = name.startsWith(prefix) ? name.slice(prefix.length) : name;
    if (paths.has(path)) {
      throw invalid("duplicate-path", `Duplicate path in the zip: ${path}`, path);
    }
    paths.add(path);
    if (name.startsWith(MACOS_METADATA) || !isWorkspacePath(path)) {
      entries.push([path, null]);
      continue;
    }
    bytes += entry.size;
    if (bytes > limits.maxBytes) throw tooLarge(limits, "maxBytes");
    selected.push([entry, path]);
  }

  // Pass 2: inflate the workspace files. Their declared sizes are within the limit, and each is
  // inflated no further than its declared size (one that is larger or smaller is refused), so a
  // zip that lies about them costs neither memory nor time beyond the limit.
  for (const [entry, path] of selected) {
    let content: Uint8Array;
    try {
      content = inflateZipEntry(data, entry);
    } catch (error) {
      if (error instanceof ZipFormatError) {
        throw invalid("invalid-zip", `Unreadable zip entry: ${entry.name}`, path);
      }
      throw error;
    }
    try {
      entries.push([path, normalizeText(utf8.decode(content))]);
    } catch {
      throw invalid("not-utf8", `${path} is not valid UTF-8`, path);
    }
  }
  return entries;
}

/**
 * `<folder>/` if every entry (macOS metadata aside) lies in that one top-level folder and none
 * of them is a workspace path as it stands; else `""`.
 */
function wrapperFolder(names: readonly string[]): string {
  const relevant = names.filter((name) => !name.startsWith(MACOS_METADATA));
  const [first] = relevant;
  if (first === undefined || !first.includes("/")) return "";
  const prefix = `${first.slice(0, first.indexOf("/"))}/`;
  if (!relevant.every((name) => name.startsWith(prefix))) return "";
  if (relevant.some((name) => isWorkspaceFilePath(name))) return "";
  return prefix;
}
