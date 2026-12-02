import { IMPORT_LIMITS, type PreviewImportRequest } from "@c4visual/api-contract";
import { toBase64 } from "../upload/files";

/** What the file picker offers: ".xlsx, .xls, .ods oder .csv". The server decides what it can read. */
export const IMPORT_ACCEPT = ".xlsx,.xls,.ods,.csv";

/** The formats the import reads (ADR-0032). */
export type ImportFormat = "xlsx" | "xls" | "ods" | "csv";

/**
 * The format a file name announces, by its extension; `undefined` for any other file, which the
 * dialog still sends: the server answers `invalid_import` `unsupported_format` for it.
 */
export function importFormat(name: string): ImportFormat | undefined {
  const lower = name.toLowerCase();
  if (lower.endsWith(".xlsx")) return "xlsx";
  if (lower.endsWith(".xls")) return "xls";
  if (lower.endsWith(".ods")) return "ods";
  if (lower.endsWith(".csv")) return "csv";
  return undefined;
}

/**
 * The file's name as a request carries it: at most `IMPORT_LIMITS.fileName` characters, cut at
 * the front so the extension (which names a CSV file) stays.
 */
export function requestFileName(name: string): string {
  return name.length <= IMPORT_LIMITS.fileName ? name : name.slice(-IMPORT_LIMITS.fileName);
}

/** The `file` of every import request: its name and its bytes in base64. */
export async function readImportFile(file: File): Promise<PreviewImportRequest["file"]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { name: requestFileName(file.name), data: toBase64(bytes) };
}
