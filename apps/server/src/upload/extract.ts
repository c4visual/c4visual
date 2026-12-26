import {
  isWorkspaceFilePath,
  type PayloadTooLargeDetails,
  type SkippedDocumentReason,
  type UploadRequest,
} from "@c4visual/api-contract";
import { inflateZipEntry, readZipDirectory, type ZipEntry, ZipFormatError } from "@c4visual/import";
import {
  documentFileOf,
  isDocumentPath,
  isPortableWorkspacePath,
  isSafeRelativePath,
  isSafeWorkspacePath,
  MAX_DOCUMENT_BYTES,
} from "@c4visual/model";
import { type FileSet, toStoredText } from "@c4visual/workspace";
import type { UploadConfig } from "../config.ts";
import { ApiProblem } from "../errors.ts";

/** An upload unpacked and checked: what will be laid over the branch. */
export interface ExtractedUpload {
  /**
   * The workspace files (`isWorkspaceFilePath`, spec §3) by path, sorted: UTF-8 text without a
   * BOM and with LF line endings, exactly as git will store and return it.
   */
  readonly files: FileSet;
  /**
   * Uploaded paths outside the workspace layout and the documents of `skippedDocuments`, sorted; not
   * committed.
   */
  readonly ignored: readonly string[];
  /**
   * The texts of documents that cannot be stored, sorted by path: left out with the reason, so an
   * upload that worked before spec 1.6, which ignored them, still does (ADR-0049).
   */
  readonly skippedDocuments: readonly SkippedDocument[];
}

/** A document's text an upload leaves out, and why. */
export interface SkippedDocument {
  readonly path: string;
  readonly reason: SkippedDocumentReason;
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

/**
 * 422 `invalid_upload` `no-workspace-files`. When the upload did hold texts of documents and none of
 * them can be stored, `details.skippedDocuments` names each with its reason, as the preview does.
 */
function noWorkspaceFiles(skippedDocuments: readonly SkippedDocument[]): ApiProblem {
  const reason: InvalidUploadReason = "no-workspace-files";
  return skippedDocuments.length === 0
    ? invalid(
        reason,
        "The upload has no workspace file (c4visual.json, catalog/**/*.c4v, departments/<id>/**)",
      )
    : new ApiProblem("invalid_upload", "The upload has no file that can be stored", {
        reason,
        skippedDocuments,
      });
}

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
 * layout are only listed in `ignored`. A Markdown file of the layout (the text of a document) that
 * breaks one of these rules or is larger than 1 MiB is left out alone (`skippedDocuments`); an upload
 * of nothing else is refused with that list in the details.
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
  const skippedDocuments: SkippedDocument[] = [];
  for (const [path, content] of entries) {
    if (typeof content === "string") files.set(path, content);
    else {
      ignored.push(path);
      if (content !== null) skippedDocuments.push({ path, reason: content.skipped });
    }
  }
  skippedDocuments.sort((a, b) => byPath(a.path, b.path));
  if (files.size === 0) throw noWorkspaceFiles(skippedDocuments);
  return {
    files: new Map([...files].sort(([a], [b]) => byPath(a, b))),
    ignored: ignored.sort(byPath),
    skippedDocuments,
  };
}

/**
 * What an entry of the upload gives: its text, `null` for a file outside the workspace layout, or
 * why a document's text is left out.
 */
type Entry = string | null | { readonly skipped: SkippedDocumentReason };

/**
 * How many times `maxBytes` the documents of a zip may hold before they are read: the ones that cannot
 * be stored are left out and do not count against the limit, but each is inflated once to find out.
 */
const DOCUMENT_WORK = 5;

/** Paths with what each gives. */
type Entries = ReadonlyArray<readonly [string, Entry]>;

/** A document's name the server refuses to write. */
function isRefusedDocumentName(path: string): boolean {
  return isDocumentPath(path) && !(isSafeWorkspacePath(path) && isPortableWorkspacePath(path));
}

/** The entry of a document's stored text: the text, or `size` above the limit. */
function documentEntry(path: string, text: string): Entry {
  return documentFileOf(path, text).unreadable === "size" ? { skipped: "size" } : text;
}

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
    if (isRefusedDocumentName(file.path)) return [file.path, { skipped: "name" }] as const;
    if (!isWorkspacePath(file.path)) return [file.path, null] as const;
    if (isDocumentPath(file.path)) {
      if (!file.content.isWellFormed()) return [file.path, { skipped: "encoding" }] as const;
      const entry = documentEntry(file.path, toStoredText(file.content));
      if (typeof entry !== "string") return [file.path, entry] as const;
    }
    // JSON strings may hold lone surrogates, which have no UTF-8 encoding.
    if (!file.content.isWellFormed()) {
      throw invalid("not-utf8", `${file.path} is not valid Unicode text`, file.path);
    }
    bytes += Buffer.byteLength(file.content, "utf8");
    if (bytes > limits.maxBytes) throw tooLarge(limits, "maxBytes");
    return [file.path, toStoredText(file.content)] as const;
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
  const entries: Array<readonly [string, Entry]> = [];
  const paths = new Set<string>();
  let bytes = 0;
  let documentBytes = 0;
  for (const entry of listed) {
    const { name } = entry;
    const path = name.startsWith(prefix) ? name.slice(prefix.length) : name;
    if (paths.has(path)) {
      throw invalid("duplicate-path", `Duplicate path in the zip: ${path}`, path);
    }
    paths.add(path);
    if (!name.startsWith(MACOS_METADATA) && isRefusedDocumentName(path)) {
      entries.push([path, { skipped: "name" }]);
      continue;
    }
    if (name.startsWith(MACOS_METADATA) || !isWorkspacePath(path)) {
      entries.push([path, null]);
      continue;
    }
    // A CRLF is stored as one byte and a BOM is dropped: anything larger cannot fit.
    if (isDocumentPath(path) && entry.size > 2 * MAX_DOCUMENT_BYTES + 3) {
      entries.push([path, { skipped: "size" }]);
      continue;
    }
    // A document counts once its text is kept (pass 2); here only against the work it makes.
    if (isDocumentPath(path)) {
      documentBytes += entry.size;
      if (documentBytes > DOCUMENT_WORK * limits.maxBytes) throw tooLarge(limits, "maxBytes");
    } else {
      bytes += entry.size;
      if (bytes > limits.maxBytes) throw tooLarge(limits, "maxBytes");
    }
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
        if (isDocumentPath(path)) {
          entries.push([path, { skipped: "encoding" }]);
          continue;
        }
        throw invalid("invalid-zip", `Unreadable zip entry: ${entry.name}`, path);
      }
      throw error;
    }
    let text: string;
    try {
      text = toStoredText(utf8.decode(content));
    } catch {
      if (isDocumentPath(path)) {
        entries.push([path, { skipped: "encoding" }]);
        continue;
      }
      throw invalid("not-utf8", `${path} is not valid UTF-8`, path);
    }
    const given = isDocumentPath(path) ? documentEntry(path, text) : text;
    if (isDocumentPath(path) && typeof given === "string") {
      bytes += entry.size;
      if (bytes > limits.maxBytes) throw tooLarge(limits, "maxBytes");
    }
    entries.push([path, given]);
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
