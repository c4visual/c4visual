import {
  type CompanyModel,
  currencyCode,
  type Diagnostic,
  fiscalYearStartMonth,
  type InstructionWarningSettings,
  type InstructionWarnings,
  isInstructionWarnings,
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

const INSTRUCTION_WARNINGS_KEY = "workInstructionWarnings";

/**
 * `workInstructionWarnings` of the workspace settings (spec §3, spec 1.7): who is told about missing
 * work instructions, departments by key and sorted. A value that is none of the three words counts as
 * not written; `undefined` when no valid choice is left.
 */
export function workspaceInstructionWarnings(
  config: string | undefined,
): InstructionWarningSettings | undefined {
  if (config === undefined) return undefined;
  const root = parseJson(config.charCodeAt(0) === BYTE_ORDER_MARK ? config.slice(1) : config);
  const setting = isObject(root) ? own(root, INSTRUCTION_WARNINGS_KEY) : undefined;
  if (!isObject(setting)) return undefined;
  const company = own(setting, "company");
  const written = own(setting, "departments");
  const departments = Object.entries(isObject(written) ? written : {})
    .filter((entry): entry is [string, InstructionWarnings] => isInstructionWarnings(entry[1]))
    .map(([id, choice]) => [`org:${id}`, choice] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  if (!isInstructionWarnings(company) && departments.length === 0) return undefined;
  return {
    ...(isInstructionWarnings(company) ? { company } : {}),
    ...(departments.length === 0 ? {} : { departments: Object.fromEntries(departments) }),
  };
}

/** New choices: the company's, and those of departments by id, `null` for "as the company". */
export interface InstructionWarningsEdit {
  readonly company?: InstructionWarnings;
  readonly departments?: ReadonlyMap<string, InstructionWarnings | null>;
}

/**
 * The text of `c4visual.json` with the choices of `edit`. Only the member `workInstructionWarnings` is
 * written, one line per department so that git merges changes of different ones; every other character
 * stays, and so does what the member holds beside the changed choices. The same text when nothing
 * changes; `undefined` when `text` is no JSON object.
 */
export function setInstructionWarnings(
  text: string,
  edit: InstructionWarningsEdit,
): string | undefined {
  if (text.charCodeAt(0) === BYTE_ORDER_MARK) {
    const rest = setInstructionWarnings(text.slice(1), edit);
    return rest === undefined ? undefined : text[0] + rest;
  }
  const root = parseJson(text);
  if (!isObject(root)) return undefined;
  const written = own(root, INSTRUCTION_WARNINGS_KEY);
  const before = isObject(written) ? written : {};
  const old = own(before, "departments");
  const departments = new Map(Object.entries(isObject(old) ? old : {}));
  let changed = false;
  for (const [id, choice] of edit.departments ?? []) {
    if (choice === null ? !departments.has(id) : departments.get(id) === choice) continue;
    changed = true;
    if (choice === null) departments.delete(id);
    else departments.set(id, choice);
  }
  const company = own(before, "company");
  // "automatic" is what a file without the choice says already.
  const newCompany = edit.company !== undefined && edit.company !== (company ?? "automatic");
  if (!changed && !newCompany) return text;
  const after = new Map(Object.entries(before));
  if (newCompany) after.set("company", edit.company);
  if (departments.size > 0) after.set("departments", Object.fromEntries(departments));
  else if (changed) after.delete("departments");
  return withMember(text, INSTRUCTION_WARNINGS_KEY, Object.fromEntries(after));
}

/** `text` with the root's member `key` set to `value`: the one `JSON.parse` reads, else a new last one. */
function withMember(text: string, key: string, value: unknown): string {
  const { members, close } = rootMembers(text);
  const [first] = members;
  // The white space before the first member: a line break and an indent, or a space on one line.
  const gap = first === undefined ? "\n  " : text.slice(text.indexOf("{") + 1, first.start);
  const indent = /\r?\n([ \t]*)$/.exec(gap)?.[1];
  const written =
    indent === undefined
      ? JSON.stringify(value)
      : JSON.stringify(value, null, indent || "  ").replaceAll(
          "\n",
          `${gap.includes("\r\n") ? "\r\n" : "\n"}${indent}`,
        );
  const existing = members.findLast((member) => member.key === key);
  if (existing !== undefined)
    return text.slice(0, existing.valueStart) + written + text.slice(existing.end);
  const member = `${JSON.stringify(key)}: ${written}`;
  const last = members.at(-1);
  return last === undefined
    ? `${text.slice(0, text.indexOf("{") + 1)}${gap}${member}\n${text.slice(close)}`
    : `${text.slice(0, last.end)},${gap || " "}${member}${text.slice(last.end)}`;
}

interface Member {
  readonly key: string;
  /** Offsets of its name, of its value and of the character after the value. */
  readonly start: number;
  readonly valueStart: number;
  readonly end: number;
}

/** The members of the root object of valid JSON as written, duplicates included, and its closing brace. */
function rootMembers(text: string): {
  readonly members: readonly Member[];
  readonly close: number;
} {
  const members: Member[] = [];
  let depth = 0;
  let name: { readonly key: string; readonly start: number } | undefined;
  let valueStart = -1;
  /** The offset after the last character that is no white space. */
  let end = 0;
  const finish = () => {
    if (name !== undefined) members.push({ ...name, valueStart, end });
    name = undefined;
    valueStart = -1;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i] as string;
    if (/\s/.test(char)) continue;
    if (depth === 1 && (char === "," || char === "}")) finish();
    if (depth === 1 && char === "}") return { members, close: i };
    if (depth === 1 && name !== undefined && valueStart === -1 && char !== ":") valueStart = i;
    const start = i;
    if (char === '"') {
      for (i++; text[i] !== '"'; i++) if (text[i] === "\\") i++;
      if (depth === 1 && name === undefined)
        name = { key: JSON.parse(text.slice(start, i + 1)) as string, start };
    } else if (char === "{" || char === "[") depth++;
    else if (char === "}" || char === "]") depth--;
    end = i + 1;
  }
  return { members, close: text.length };
}

function own(object: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

/**
 * The model's members from the workspace settings (spec §3): `currency`, `fiscalYearStart` and
 * `workInstructionWarnings`, each only when `c4visual.json` names a valid one.
 */
export function workspaceSettings(
  config: string | undefined,
): Pick<CompanyModel, "currency" | "fiscalYearStart" | "workInstructionWarnings"> {
  const currency = workspaceCurrency(config);
  const fiscalYearStart = workspaceFiscalYearStart(config);
  const workInstructionWarnings = workspaceInstructionWarnings(config);
  return {
    ...(currency === undefined ? {} : { currency }),
    ...(fiscalYearStart === undefined ? {} : { fiscalYearStart }),
    ...(workInstructionWarnings === undefined ? {} : { workInstructionWarnings }),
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
