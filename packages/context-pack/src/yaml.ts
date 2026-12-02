/**
 * The YAML writer of the dbt export ("The YAML writer", ADR-0042 §11):
 * hand-written, no dependency, pure. Mappings keep the key order the caller gives, sequences their
 * order; every string is workspace text and is written double-quoted with escapes and with the
 * Jinja openers `{{`, `{%` and `{#` escaped, so YAML 1.1 readers (PyYAML in dbt) read back exactly
 * the text and `dbt parse` never renders it. Generated filter templates (`yamlTemplate`) are the
 * one exemption: their text is the export's own, only their code literals come from the workspace.
 * The same value gives the same bytes (invariant 2).
 */

import type { SqlDialect } from "@c4visual/model";
import { sqlStringLiteral } from "./sql";

/** A value the writer writes: workspace text, a number, a flag, a token, a template or a node. */
export type YamlValue =
  | string
  | number
  | boolean
  | YamlPlain
  | YamlTemplate
  | YamlMapping
  | readonly YamlValue[];

/** One mapping entry; an entry whose value is `undefined` is left out. */
export type YamlEntry = readonly [key: string, value: YamlValue | undefined];

/** A mapping with its keys in the caller's order (never a JS object, which reorders `"1"`). */
export class YamlMapping {
  readonly entries: readonly (readonly [key: string, value: YamlValue])[];

  constructor(entries: readonly YamlEntry[]) {
    const seen = new Set<string>();
    const kept: (readonly [string, YamlValue])[] = [];
    for (const [key, value] of entries) {
      if (seen.has(key)) throw new Error(`YAML mapping: duplicate key ${JSON.stringify(key)}`);
      seen.add(key);
      if (value !== undefined) kept.push([key, value]);
    }
    this.entries = kept;
  }
}

/** A token of the export's own vocabulary (`primary`, `sum`, `day`), written without quotes. */
export class YamlPlain {
  /** The text as written: the token, or its quoted form when a reader would not read it back. */
  readonly text: string;

  constructor(token: string) {
    this.text = isPlainSafe(token) ? token : quote(escapeJinja(token));
  }
}

/**
 * A generated Jinja template (a MetricFlow `filter`, `{{ Dimension('…') }} = '…'`): its static
 * text is the export's own and stays as written; each `sqlLiteral` is a workspace code, SQL-quoted
 * and Jinja-escaped; each `templateName` an identifier. Written double-quoted like every string.
 */
export class YamlTemplate {
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }
}

/**
 * A workspace code inside a template: the dialect's string literal (`sqlStringLiteral`; `'`
 * doubled in standard SQL) with the Jinja openers escaped.
 */
export class SqlLiteral {
  readonly text: string;

  constructor(value: string, dialect?: SqlDialect) {
    this.text = escapeJinja(sqlStringLiteral(value, dialect));
  }
}

/** A generated name inside a template (an entity path such as `kunde__branche`). */
export class TemplateName {
  readonly text: string;

  constructor(name: string) {
    if (!IDENTIFIER.test(name)) {
      throw new RangeError(`YAML template: ${JSON.stringify(name)} is no identifier`);
    }
    this.text = name;
  }
}

/** What the document carries besides its value. */
export interface YamlDocumentOptions {
  /** Comment lines before the value (`# …`); a line break in one starts another line. */
  readonly comments?: readonly string[];
}

/** A mapping of `entries`, in their order; `undefined` values are left out, a key twice throws. */
export function yamlMap(entries: readonly YamlEntry[]): YamlMapping {
  return new YamlMapping(entries);
}

/** A token written without quotes; one a YAML 1.1 reader would misread is quoted instead. */
export function yamlPlain(token: string): YamlPlain {
  return new YamlPlain(token);
}

/** A workspace code literal for `yamlTemplate`, in `dialect` (standard SQL when unknown). */
export function sqlLiteral(value: string, dialect?: SqlDialect): SqlLiteral {
  return new SqlLiteral(value, dialect);
}

/** A generated identifier for `yamlTemplate` (`[A-Za-z_][A-Za-z0-9_]*`); anything else throws. */
export function templateName(name: string): TemplateName {
  return new TemplateName(name);
}

/**
 * A generated template, as a tagged template literal: the literal text is the export's own, every
 * interpolation a `sqlLiteral` or a `templateName`.
 *
 * ```ts
 * yamlTemplate`{{ Dimension('${templateName(path)}') }} = ${sqlLiteral(code)}`
 * ```
 */
export function yamlTemplate(
  strings: TemplateStringsArray,
  ...parts: readonly (SqlLiteral | TemplateName)[]
): YamlTemplate {
  let text = cooked(strings, 0);
  parts.forEach((part, index) => {
    if (!(part instanceof SqlLiteral || part instanceof TemplateName)) {
      throw new TypeError("YAML template: interpolate sqlLiteral() or templateName() only");
    }
    text += part.text + cooked(strings, index + 1);
  });
  return new YamlTemplate(text);
}

/**
 * Generated templates one after another (a filter's `IN` list of any length): each was built by
 * `yamlTemplate`, so the text stays the export's own and its workspace codes literals.
 */
export function yamlTemplateConcat(parts: readonly YamlTemplate[]): YamlTemplate {
  let text = "";
  for (const part of parts) {
    if (!(part instanceof YamlTemplate)) {
      throw new TypeError("YAML template: concatenate yamlTemplate() results only");
    }
    text += part.text;
  }
  return new YamlTemplate(text);
}

/** The YAML text of `value`: comments first, two-space indentation, one final newline. */
export function yamlDocument(value: YamlValue, options: YamlDocumentOptions = {}): string {
  const lines: string[] = [];
  for (const comment of options.comments ?? []) {
    for (const line of comment.split(LINE_BREAK)) {
      lines.push(line === "" ? "#" : `# ${escapeText(line, false)}`);
    }
  }
  writeNode(value, 0, lines);
  return `${lines.join("\n")}\n`;
}

/** An identifier: ASCII letters, digits and `_`, not starting with a digit (the DSL's ID). */
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The words YAML 1.1 reads as booleans or nulls (PyYAML, so dbt), in any case. */
const YAML_11_WORDS = new Set(["y", "n", "yes", "no", "true", "false", "on", "off", "null"]);

/** YAML's line breaks: YAML 1.1 also breaks at NEL, LS and PS. */
const LINE_BREAK = /\r\n|[\n\r\u0085\u2028\u2029]/;

/** The Jinja openers: an expression, a statement, a comment. */
const JINJA_OPENER = /\{([{%#])/g;

/** YAML 1.2 caps an implicit key at 1024 characters; YAML 1.1 readers do too. */
const MAX_KEY_LENGTH = 1024;

/**
 * Whether `text` reads back as itself when written plain: an identifier (never a number, which
 * starts with a digit, `-`, `+` or `.`) that is no YAML 1.1 boolean or null.
 */
function isPlainSafe(text: string): boolean {
  return IDENTIFIER.test(text) && !YAML_11_WORDS.has(text.toLowerCase());
}

/**
 * `text` with every Jinja opener written as an expression that renders it (`{{ '{{' }}`), so dbt's
 * renderer gives back the text. Scanning from the left, `{{{` escapes its first two braces.
 */
function escapeJinja(text: string): string {
  return text.replace(JINJA_OPENER, (opener) => `{{ '${opener}' }}`);
}

function cooked(strings: TemplateStringsArray, index: number): string {
  const text = strings[index];
  if (text === undefined) throw new TypeError("YAML template: invalid escape in its text");
  return text;
}

function writeNode(value: YamlValue, indent: number, lines: string[]): void {
  const pad = " ".repeat(indent);
  if (value instanceof YamlMapping && value.entries.length > 0) {
    for (const [key, child] of value.entries) {
      const head = `${pad}${writeKey(key)}:`;
      if (isBlock(child)) {
        lines.push(head);
        writeNode(child, indent + 2, lines);
      } else {
        lines.push(`${head} ${writeScalar(child)}`);
      }
    }
  } else if (isSequence(value) && value.length > 0) {
    for (const item of value) {
      if (isBlock(item)) {
        // The item's first line, written two deeper, takes the dash in its indentation.
        const first = lines.length;
        writeNode(item, indent + 2, lines);
        lines[first] = `${pad}- ${(lines[first] ?? "").slice(indent + 2)}`;
      } else {
        lines.push(`${pad}- ${writeScalar(item)}`);
      }
    }
  } else {
    lines.push(pad + writeScalar(value));
  }
}

function isSequence(value: YamlValue): value is readonly YamlValue[] {
  return Array.isArray(value);
}

/** A non-empty mapping or sequence: written as a block below its key or dash. */
function isBlock(value: YamlValue): boolean {
  return (
    (value instanceof YamlMapping && value.entries.length > 0) ||
    (isSequence(value) && value.length > 0)
  );
}

function writeKey(key: string): string {
  // dbt renders the values of a mapping, never its keys: a key needs no Jinja escape.
  const text = isPlainSafe(key) ? key : quote(key);
  if (text.length > MAX_KEY_LENGTH) {
    throw new RangeError(`YAML mapping: key longer than ${MAX_KEY_LENGTH} characters`);
  }
  return text;
}

function writeScalar(value: YamlValue): string {
  if (typeof value === "string") return quote(escapeJinja(value));
  if (typeof value === "number") return writeNumber(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof YamlPlain) return value.text;
  if (value instanceof YamlTemplate) return quote(value.text);
  if (value instanceof YamlMapping) return "{}";
  return "[]";
}

/**
 * A finite number. YAML 1.1 reads `1e+21` as a string but `1.0e+21` as a float, so a shortest form
 * with an exponent gets `.0` on a mantissa without a dot.
 */
function writeNumber(value: number): string {
  const text = Object.is(value, -0) ? "0" : String(value);
  if (/^-?\d+(\.\d+)?$/.test(text)) return text;
  const exponent = /^(-?\d+)(\.\d+)?(e[+-]\d+)$/.exec(text);
  if (exponent) return `${exponent[1]}${exponent[2] ?? ".0"}${exponent[3]}`;
  throw new RangeError(`YAML number: ${text} has no YAML 1.1 form`);
}

/** `text` double-quoted, every character a YAML reader would not keep as written escaped. */
function quote(text: string): string {
  return `"${escapeText(text, true)}"`;
}

/**
 * `text` with the characters YAML does not print escaped (C0 and C1 controls, DEL, the line
 * breaks NEL, LS and PS, the byte order mark, U+FFFE and U+FFFF; a lone surrogate becomes U+FFFD). In a quoted
 * scalar also `"` and `\`. The escapes are the ones YAML 1.1 and PyYAML know.
 */
function escapeText(text: string, quoted: boolean): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0xd800 && code <= 0xdfff) {
      out += "\uFFFD"; // libyaml (dbt's CSafeLoader) refuses a surrogate escape
      continue;
    }
    if (quoted && (char === '"' || char === "\\")) out += `\\${char}`;
    else out += SHORT_ESCAPES.get(code) ?? (printable(code) ? char : hexEscape(code));
  }
  return out;
}

const SHORT_ESCAPES = new Map<number, string>([
  [0x00, "\\0"],
  [0x07, "\\a"],
  [0x08, "\\b"],
  [0x09, "\\t"],
  [0x0a, "\\n"],
  [0x0b, "\\v"],
  [0x0c, "\\f"],
  [0x0d, "\\r"],
  [0x1b, "\\e"],
  [0x85, "\\N"],
  [0x2028, "\\L"],
  [0x2029, "\\P"],
]);

/** YAML's printable set without the line breaks and the byte order mark. */
function printable(code: number): boolean {
  return (
    (code >= 0x20 && code <= 0x7e) ||
    (code >= 0xa0 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd && code !== 0xfeff) ||
    code >= 0x10000
  );
}

function hexEscape(code: number): string {
  const hex = code.toString(16).toUpperCase();
  return code <= 0xff ? `\\x${hex.padStart(2, "0")}` : `\\u${hex.padStart(4, "0")}`;
}
