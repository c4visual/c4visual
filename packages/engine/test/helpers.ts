import { readdirSync, readFileSync, statSync } from "node:fs";
import {
  type Diagnostic,
  type DocumentList,
  documentFileOf,
  documentList,
  type FileSet,
  isDocumentPath,
  type SourceRange,
} from "@c4visual/model";

/** `examples/muster-fertigung`, the golden fixture (root CLAUDE.md). */
export const EXAMPLE = new URL("../../../examples/muster-fertigung/", import.meta.url);

/**
 * Every file of the example workspace (README included), as the workspace package would read it:
 * POSIX paths relative to the root, in path order.
 */
export function readExample(): FileSet {
  const paths = readdirSync(EXAMPLE, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => statSync(new URL(name, EXAMPLE)).isFile())
    .sort();
  return new Map(paths.map((path) => [path, readFileSync(new URL(path, EXAMPLE), "utf8")]));
}

/** The list of the Markdown files among `files`, as a host gives it to a compile (spec 1.6). */
export function documentsOf(files: FileSet): DocumentList {
  return documentList(
    [...files]
      .filter(([path]) => isDocumentPath(path))
      .map(([path, text]) => documentFileOf(path, text.replaceAll("\r\n", "\n"))),
  );
}

/** The content of an example file. */
export function exampleFile(path: string): string {
  return readFileSync(new URL(path, EXAMPLE), "utf8");
}

/** A FileSet from an object literal, with a valid `c4visual.json` unless `config` is given. */
export function fileSet(
  files: Readonly<Record<string, string>>,
  config: string | null = `{ "dslVersion": "0" }`,
): FileSet {
  const entries = Object.entries(files);
  return new Map(config === null ? entries : [["c4visual.json", config], ...entries]);
}

/** `line:character-line:character` (zero-based), for compact range assertions. */
export function at(range: SourceRange): string {
  return `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`;
}

/** A JSON copy with every source range written as `at(range)`. */
export function compactRanges(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, item: unknown) => (isRange(item) ? at(item) : item)),
  );
}

function isRange(value: unknown): value is SourceRange {
  return (
    typeof value === "object" &&
    value !== null &&
    "start" in value &&
    "end" in value &&
    Object.keys(value).length === 2
  );
}

/** `"<severity> <code> <target> @<file>:<range>"` per diagnostic, for compact assertions. */
export function summary(diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.map(
    (d) =>
      `${d.severity} ${d.code} ${d.target ?? "-"} @${d.source === undefined ? "-" : `${d.source.file}:${at(d.source.range)}`}`,
  );
}

/** The same entries in another order: reversed, then every other one moved to the end. */
export function reordered(files: FileSet): FileSet {
  const reversed = [...files].reverse();
  return new Map([
    ...reversed.filter((_, i) => i % 2 === 1),
    ...reversed.filter((_, i) => i % 2 === 0),
  ]);
}
