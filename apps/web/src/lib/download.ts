/**
 * Saves a text the page built (a table as CSV) as a file: a `Blob`, an object URL and a click on
 * a download link, all in the browser. Nothing is sent to the server, so the file holds exactly
 * what the page shows. The text is written as UTF-8; a leading byte order mark stays.
 */
export function downloadText(fileName: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** A ref as part of a file name: `scenario/erp-2027` → `scenario-erp-2027`. */
export function fileNamePart(ref: string): string {
  return ref.replaceAll(/[^A-Za-z0-9._-]+/gu, "-").replaceAll(/^-+|-+$/gu, "");
}
