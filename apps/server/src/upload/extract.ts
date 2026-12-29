import {
  isWorkspaceFilePath,
  type PayloadTooLargeDetails,
  type SkippedDocumentReason,
  type UploadRequest,
} from "@c4visual/api-contract";
import { inflateZipEntry, readZipDirectory, type ZipEntry, ZipFormatError } from "@c4visual/import";
import {
  caseSpellings,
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
 * breaks one of these rules, is larger than 1 MiB or differs only in letter case from another file of the upload or of
 * `branch`, the paths it will be laid over, is left out alone (`skippedDocuments`); an upload of nothing else is
 * refused with that list in the details.
 *
 * A zip whose entries all sit in one top-level folder (as when the workspace folder itself was
 * zipped) and that has no workspace file outside it is read relative to that folder.
 *
 * @throws ApiProblem
 */
export function extractUpload(
  request: UploadRequest,
  limits: UploadConfig,
  branch: readonly string[] = [],
): ExtractedUpload {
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
  for (const path of documentTwins([...files.keys()].sort(byPath), branch)) {
    files.delete(path);
    ignored.push(path);
    skippedDocuments.push({ path, reason: "name" });
  }
  skippedDocuments.sort((a, b) => byPath(a.path, b.path));
  if (files.size === 0) throw noWorkspaceFiles(skippedDocuments);
  return {
    files: new Map([...files].sort(([a], [b]) => byPath(a, b))),
    ignored: ignored.sort(byPath),
    skippedDocuments,
  };
}

/** The documents of `paths` whose path differs only in letter case from another of them or from one of `branch`. */
function documentTwins(paths: readonly string[], branch: readonly string[]): string[] {
  const documents = paths.filter(isDocumentPath);
  if (documents.length === 0) return [];
  const spellings = caseSpellings(branch);
  for (const path of paths) if (!isDocumentPath(path)) spellings.add(path);
  return documents.filter((path) => {
    if (spellings.hasTwin(path)) return true;
    spellings.add(path);
    return false;
  });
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

/**
 * What becomes of a file that cannot be stored: the text of a document is left out with `reason`, every other file
 * refuses the upload with `problem` (ADR-0049).
 */
function refused(path: string, reason: SkippedDocumentReason, problem: () => ApiProblem): Entry {
  if (isDocumentPath(path)) return { skipped: reason };
  throw problem();
}

/** What the place and the name alone say of an entry; `undefined` for a file whose text is needed. */
function entryOfPath(path: string): Entry | undefined {
  if (!isDocumentPath(path) && !isWorkspaceFilePath(path)) return null;
  // isSafeRelativePath allows `.git` segments (a zipped clone has them); git does not, and
  // isSafeWorkspacePath refuses `.git` and its NTFS/HFS+ aliases as git does.
  if (!isSafeWorkspacePath(path)) {
    return refused(path, "name", () =>
      invalid("unsafe-path", `Unsupported path in the upload: ${path}`, path),
    );
  }
  // A workspace file is written into the repository: Windows must be able to check it out
  // (no device name, none of < > " | ? *, no dot or space at the end of a name).
  if (!isPortableWorkspacePath(path)) {
    return refused(path, "name", () =>
      invalid("unsafe-path", `Windows cannot check out this path of the upload: ${path}`, path),
    );
  }
  return undefined;
}

/** The entry of a workspace file by its stored text: that text, or `size` for a document above the limit. */
function entryOfText(path: string, text: string): Entry {
  const isTooLarge = isDocumentPath(path) && documentFileOf(path, text).unreadable === "size";
  return isTooLarge ? { skipped: "size" } : text;
}

function fromFiles(
  files: ReadonlyArray<{ readonly path: string; readonly content: string }>,
  limits: UploadConfig,
): Entries {
  if (files.length > limits.maxFiles) throw tooLarge(limits, "maxFiles");
  let bytes = 0;
  return files.map((file) => {
    const { path, content } = file;
    const place = entryOfPath(path);
    if (place !== undefined) return [path, place] as const;
    // JSON strings may hold lone surrogates, which have no UTF-8 encoding. The web app sends a document that is not
    // UTF-8 as one (`UploadFile`).
    if (!content.isWellFormed()) {
      const problem = () => invalid("not-utf8", `${path} is not valid Unicode text`, path);
      return [path, refused(path, "encoding", problem)] as const;
    }
    const entry = entryOfText(path, toStoredText(content));
    if (typeof entry === "string") {
      bytes += Buffer.byteLength(content, "utf8");
      if (bytes > limits.maxBytes) throw tooLarge(limits, "maxBytes");
    }
    return [path, entry] as const;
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
    const place = name.startsWith(MACOS_METADATA) ? null : entryOfPath(path);
    if (place !== undefined) {
      entries.push([path, place]);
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
      if (!(error instanceof ZipFormatError)) throw error;
      const problem = () => invalid("invalid-zip", `Unreadable zip entry: ${entry.name}`, path);
      entries.push([path, refused(path, "encoding", problem)]);
      continue;
    }
    let text: string;
    try {
      text = toStoredText(utf8.decode(content));
    } catch {
      const problem = () => invalid("not-utf8", `${path} is not valid UTF-8`, path);
      entries.push([path, refused(path, "encoding", problem)]);
      continue;
    }
    const given = entryOfText(path, text);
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
