/**
 * What the user picked, turned into the body of the stage route (`UploadRequest`): one zip archive
 * (its entries carry the workspace paths), or `.c4v`/`.bpmn` files placed into one folder of the
 * workspace (the browser only knows their names).
 */
import {
  isSafeRelativePath,
  isWorkspaceFilePath,
  type UploadRequest,
} from "@c4visual/api-contract";

/** File types the picker offers. */
export const UPLOAD_ACCEPT = ".c4v,.bpmn,.zip";

export type UploadSelection =
  | { readonly kind: "none" }
  | { readonly kind: "zip"; readonly file: File }
  | { readonly kind: "files"; readonly files: readonly File[] }
  /** A zip together with other files, or several zips. */
  | { readonly kind: "mixed" };

function isZip(file: File): boolean {
  return file.name.toLowerCase().endsWith(".zip");
}

export function classifySelection(files: readonly File[]): UploadSelection {
  if (files.length === 0) return { kind: "none" };
  const zips = files.filter(isZip);
  if (zips.length === 0) return { kind: "files", files };
  const [zip] = zips;
  return zips.length === 1 && files.length === 1 && zip !== undefined
    ? { kind: "zip", file: zip }
    : { kind: "mixed" };
}

/**
 * The folder as a workspace path: backslashes become `/`, surrounding slashes and blanks go.
 * `""` is the workspace root; `undefined` means the folder is not a safe relative path.
 */
export function normalizeFolder(folder: string): string | undefined {
  const path = folder
    .trim()
    .replaceAll("\\", "/")
    .replace(/^\/+|\/+$/g, "");
  if (path === "") return "";
  return isSafeRelativePath(path) ? path : undefined;
}

/** Where a picked file lands in the workspace. */
export function uploadPath(folder: string, name: string): string {
  return folder === "" ? name : `${folder}/${name}`;
}

export interface PlannedFile {
  readonly path: string;
  /** False for paths outside the workspace layout: the server ignores them. */
  readonly inWorkspace: boolean;
}

/** The workspace paths of single files in `folder` (normalized), in the picked order. */
export function plannedFiles(files: readonly File[], folder: string): readonly PlannedFile[] {
  return files.map((file) => {
    const path = uploadPath(folder, file.name);
    return { path, inWorkspace: isWorkspaceFilePath(path) };
  });
}

/** The first path that occurs twice, if any. */
export function duplicatePath(paths: readonly string[]): string | undefined {
  const seen = new Set<string>();
  for (const path of paths) {
    if (seen.has(path)) return path;
    seen.add(path);
  }
  return undefined;
}

/** Standard base64 of bytes, in chunks (spreading a large array overflows the call stack). */
export function toBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = "";
  for (let start = 0; start < bytes.length; start += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + CHUNK));
  }
  return btoa(binary);
}

/** Reads the picked files into the stage body. `folder` must be normalized. */
export async function readUploadRequest(
  selection: UploadSelection,
  folder: string,
): Promise<UploadRequest> {
  if (selection.kind === "zip") {
    const bytes = new Uint8Array(await selection.file.arrayBuffer());
    return { kind: "zip", data: toBase64(bytes) };
  }
  if (selection.kind !== "files") throw new TypeError(`Nothing to upload: ${selection.kind}`);
  const files = await Promise.all(
    selection.files.map(async (file) => ({
      path: uploadPath(folder, file.name),
      content: await file.text(),
    })),
  );
  return { kind: "files", files };
}
