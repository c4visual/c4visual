import {
  type CompanyModel,
  currencyCode,
  type Diagnostic,
  fiscalYearStartMonth,
  type SourcePosition,
  type SourceRange,
} from "@c4visual/model";
import { WORKSPACE_CONFIG_FILE } from "./classify";

/** The DSL versions this engine compiles (`dslVersion` in `c4visual.json`, spec §3). */
export const SUPPORTED_DSL_VERSIONS: readonly string[] = ["0"];

/** Diagnostic code for a missing or unsupported `dslVersion` (spec §15). */
export const UNSUPPORTED_DSL_VERSION = "C4V-FILE-005";

/**
 * C4V-FILE-005 if the workspace settings do not name a supported DSL version, else `undefined`.
 *
 * `config` is the content of `c4visual.json`, `undefined` if the workspace has none. The version
 * must be a JSON string listed in `SUPPORTED_DSL_VERSIONS`, or the same version written as a JSON
 * number (`"dslVersion": 0`: the message could not show the difference to `"0"`). A
 * missing file, malformed JSON, a root that is not an object, a missing `dslVersion` or any other
 * value are all the same finding: the engine cannot know which language the files are written in.
 *
 * Params: `file` (`c4visual.json`), `dslVersion` (the value as written: the string itself, the
 * JSON text of any other value, `""` when there is none) and `supported` (list). The source is the
 * `"dslVersion"` key, or the start of the file when the key is missing; without a file there is
 * no source.
 */
export function checkDslVersion(config: string | undefined): Diagnostic | undefined {
  if (config === undefined) return unsupported("");
  const text = config.charCodeAt(0) === BYTE_ORDER_MARK ? config.slice(1) : config;
  const root = parseJson(text);
  if (!isObject(root)) return unsupported("", text);
  if (!Object.hasOwn(root, "dslVersion")) return unsupported("", text);
  const version = root.dslVersion;
  if (typeof version === "string" && SUPPORTED_DSL_VERSIONS.includes(version)) return undefined;
  if (typeof version === "number" && SUPPORTED_DSL_VERSIONS.includes(String(version))) {
    return undefined;
  }
  return unsupported(
    typeof version === "string" ? version : JSON.stringify(version),
    text,
    keyRange(text, "dslVersion"),
  );
}

/**
 * `currency` of the workspace settings (spec §3) as its ISO 4217 code (`eur` → `EUR`): the
 * currency of the well-known property `cost_per_year`. `undefined` without a file, without the
 * member, and for a value that is not three letters (the model then has no `currency`, and
 * `currencyOf` answers EUR).
 */
export function workspaceCurrency(config: string | undefined): string | undefined {
  if (config === undefined) return undefined;
  const root = parseJson(config.charCodeAt(0) === BYTE_ORDER_MARK ? config.slice(1) : config);
  return isObject(root) && Object.hasOwn(root, "currency")
    ? currencyCode(root.currency)
    : undefined;
}

/**
 * `fiscalYearStart` of the workspace settings (spec §3, spec 1.1) as its month, 1 (January) to 12:
 * the start of the fiscal year the KPIs are reported in. `undefined` without a file, without the
 * member, and for a value that is no whole number from 1 to 12 (the model then has no
 * `fiscalYearStart`, and `fiscalYearStartOf` answers January).
 */
export function workspaceFiscalYearStart(config: string | undefined): number | undefined {
  if (config === undefined) return undefined;
  const root = parseJson(config.charCodeAt(0) === BYTE_ORDER_MARK ? config.slice(1) : config);
  return isObject(root) && Object.hasOwn(root, "fiscalYearStart")
    ? fiscalYearStartMonth(root.fiscalYearStart)
    : undefined;
}

/**
 * The model's members from the workspace settings (spec §3): `currency` and `fiscalYearStart`,
 * each only when `c4visual.json` names a valid one.
 */
export function workspaceSettings(
  config: string | undefined,
): Pick<CompanyModel, "currency" | "fiscalYearStart"> {
  const currency = workspaceCurrency(config);
  const fiscalYearStart = workspaceFiscalYearStart(config);
  return {
    ...(currency === undefined ? {} : { currency }),
    ...(fiscalYearStart === undefined ? {} : { fiscalYearStart }),
  };
}

function unsupported(dslVersion: string, text?: string, range?: SourceRange): Diagnostic {
  return {
    code: UNSUPPORTED_DSL_VERSION,
    severity: "error",
    params: { file: WORKSPACE_CONFIG_FILE, dslVersion, supported: SUPPORTED_DSL_VERSIONS },
    ...(text === undefined
      ? {}
      : { source: { file: WORKSPACE_CONFIG_FILE, range: range ?? START_OF_FILE } }),
  };
}

/** U+FEFF, which some Windows editors write at the start of UTF-8 files. */
const BYTE_ORDER_MARK = 0xfeff;

const START_OF_FILE: SourceRange = {
  start: { line: 0, character: 0 },
  end: { line: 0, character: 0 },
};

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The range of the last member name `key` of the root object (the one `JSON.parse` keeps), quotes
 * included. `text` must be valid JSON with an object at the root.
 */
function keyRange(text: string, key: string): SourceRange | undefined {
  let depth = 0;
  let expectKey = false;
  let found: SourceRange | undefined;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === "\\") i++;
      }
      if (depth === 1 && expectKey && JSON.parse(text.slice(start, i + 1)) === key) {
        found = { start: positionAt(text, start), end: positionAt(text, i + 1) };
      }
      expectKey = false;
    } else if (char === "{" || char === "[") {
      depth++;
      expectKey = char === "{" && depth === 1;
    } else if (char === "}" || char === "]") {
      depth--;
    } else if (char === ",") {
      expectKey = depth === 1;
    }
  }
  return found;
}

/** Zero-based line and UTF-16 character of `offset`, as in LSP. */
function positionAt(text: string, offset: number): SourcePosition {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  let line = 0;
  for (let i = text.indexOf("\n"); i >= 0 && i < offset; i = text.indexOf("\n", i + 1)) line++;
  return { line, character: offset - lineStart };
}
