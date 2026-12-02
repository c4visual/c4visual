/**
 * The words of a table's free-text search (the interface catalogue, the KPI catalogue, the report
 * inventory): lower-cased, split at white space, empty ones dropped. A row passes when every word
 * occurs in its search text.
 */
export function searchWords(text: string | undefined): string[] {
  return (text ?? "")
    .toLowerCase()
    .split(/\s+/u)
    .filter((word) => word !== "");
}
