import {
  API_ERROR_STATUS,
  type InvalidImportDetails,
  type InvalidImportReason,
  type PayloadTooLargeDetails,
} from "@c4visual/api-contract";

/**
 * The limits of reading a file (the server's `UploadConfig`): `maxBytes` caps the file and the
 * uncompressed workbook parts the reader inflates; `maxFiles` is only reported in
 * `PayloadTooLargeDetails`, as for uploads.
 */
export interface ImportReadLimits {
  readonly maxBytes: number;
  readonly maxFiles: number;
}

/**
 * The server's default limits (`C4V_UPLOAD_MAX_MB` 20, `C4V_UPLOAD_MAX_FILES` 2000), which the
 * `c4visual import` command reads with: the same file is refused or read alike.
 */
export const DEFAULT_IMPORT_READ_LIMITS: ImportReadLimits = {
  maxBytes: 20 * 1024 * 1024,
  maxFiles: 2000,
};

/** The codes an import refuses a file with: 422 `invalid_import`, 413 `payload_too_large`. */
export type ImportErrorCode = "invalid_import" | "payload_too_large";

/**
 * A refused file (ADR-0032): the API's error code, its HTTP status and details
 * (`InvalidImportDetails`, `PayloadTooLargeDetails`). The server answers it as an API problem of
 * the same code; the CLI prints its reason. `message` is English developer text.
 */
export class ImportError extends Error {
  readonly code: ImportErrorCode;
  readonly statusCode: number;
  readonly details: InvalidImportDetails | PayloadTooLargeDetails;

  constructor(
    code: ImportErrorCode,
    message: string,
    details: InvalidImportDetails | PayloadTooLargeDetails,
  ) {
    super(message);
    this.name = "ImportError";
    this.code = code;
    this.statusCode = API_ERROR_STATUS[code];
    this.details = details;
  }
}

/** `invalid_import` with its reason (422, `InvalidImportDetails`). */
export function invalidImport(
  reason: InvalidImportReason,
  message: string,
  extra: Omit<InvalidImportDetails, "reason"> = {},
): ImportError {
  return new ImportError("invalid_import", message, { reason, ...extra });
}

/** 413 `payload_too_large` for a file (or its inflated parts) over `maxBytes`, as for uploads. */
export function tooLarge(limits: ImportReadLimits): ImportError {
  const details: PayloadTooLargeDetails = {
    limit: "maxBytes",
    maxBytes: limits.maxBytes,
    maxFiles: limits.maxFiles,
  };
  return new ImportError(
    "payload_too_large",
    `The upload exceeds ${limits.maxBytes} bytes`,
    details,
  );
}
