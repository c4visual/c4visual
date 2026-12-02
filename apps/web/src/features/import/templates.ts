import { ROUTES as API, ApiError, type ImportSheetKind, routeUrl } from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import { ApiRequestError } from "../../lib/api";

// The links "Vorlage herunterladen (.xlsx · .csv)" of the import dialog: the
// template of the open ref, filled with its catalog, headers in the UI language. The server
// answers the file as an attachment (`importTemplate`, every reading role), so a plain same-origin
// link downloads it with the session cookie.

/** The two template downloads of step 1: "Vorlage herunterladen (.xlsx · .csv)". */
export type TemplateFormat = "xlsx" | "csv";

/**
 * The URL of a template filled with the catalog of `ref`, headers in `locale`: the `.xlsx`
 * with its four content sheets and "Anleitung", or the `.csv` of one content kind (`content`, which the
 * `.xlsx` ignores). Built on the contract's `importTemplate` route.
 */
export function templateUrl(
  ref: string,
  format: TemplateFormat,
  content: ImportSheetKind,
  locale: Locale,
): string {
  const query = format === "csv" ? { format, content, locale } : { format, locale };
  return routeUrl(API.importTemplate, { params: { ref }, query });
}

/**
 * The URL of the starter capability map: an `.xlsx` with one sheet "Fähigkeiten", a
 * capability map for a machine builder without supporting systems, names and IDs in `locale`.
 * The same file for every ref; the route answers it under the open one.
 */
export function starterUrl(ref: string, locale: Locale): string {
  return routeUrl(API.importTemplate, {
    params: { ref },
    query: { format: "xlsx", locale, starter: "capabilities" },
  });
}

/** The starter map's file name when the answer names none (the route always does). */
const STARTER_FALLBACK_NAME = "capabilities.xlsx";

/**
 * The starter capability map as a `File`, for "Standard-Fähigkeitenlandkarte für die Fertigung
 * hinzufügen" on an empty capability map: the import dialog plans it as if the Expert had
 * picked the downloaded file. Named as the download (`Content-Disposition`). A refusal is the
 * route's `ApiRequestError`; no answer is `network_error`.
 */
export async function fetchStarterFile(ref: string, locale: Locale): Promise<File> {
  const url = starterUrl(ref, locale);
  let response: Response;
  try {
    response = await fetch(url, { credentials: "same-origin" });
  } catch {
    throw new ApiRequestError("network_error", 0, `GET ${url} failed`);
  }
  if (!response.ok) {
    const error = ApiError.safeParse(await response.json().catch(() => undefined));
    if (error.success) {
      const { code, message, details } = error.data;
      throw new ApiRequestError(code, response.status, message, details);
    }
    throw new ApiRequestError("invalid_response", response.status, `GET ${url}`);
  }
  const disposition = response.headers.get("content-disposition") ?? "";
  const name = /filename="([^"]+)"/u.exec(disposition)?.[1] ?? STARTER_FALLBACK_NAME;
  const type = response.headers.get("content-type") ?? "";
  return new File([await response.arrayBuffer()], name, type === "" ? {} : { type });
}
