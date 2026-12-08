import { getResources, locales } from "@c4visual/i18n";
import {
  DSL_RESERVED_WORDS,
  FIELD_TYPES,
  type FieldType,
  type FieldValue,
  ISA_LEVELS,
  type IsaLevel,
  KNOWN_DATA_FORMATS,
  KNOWN_INTERFACE_PROTOCOLS,
  KNOWN_SYSTEM_CATEGORIES,
  MEASURE_DIRECTIONS,
  type MeasureDirection,
  TRIGGER_KINDS,
  type Trigger,
  type WellKnownProperty,
  type WellKnownPropertyKey,
  wellKnownValue,
} from "@c4visual/model";

// Cell values of an imported row (ADR-0032): how a cell's text becomes a field's value.
// Every function is pure; a value that does not fit is `undefined` (the caller's `invalid_value`).

/**
 * A name as the import compares it (ADR-0032 "Matching"): Unicode NFC, trimmed, inner whitespace
 * collapsed to one space, lowercased. No transliteration and no fuzzy matching: "Mueller" and
 * "Müller" are two names.
 */
export function normalizedName(name: string): string {
  return name.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
}

// Where Excel may start a cell when it opens a CSV file, and what it runs as a formula there
// (ADR-0032, update of 2026-12-08): the start of the field and, since an Excel whose list
// separator is `,` splits this `;` file at commas and takes a quote in the middle of a line as
// plain text, also the place after every `,`, tab, CR and LF inside the field; from there past
// whitespace and double quotes, then any apostrophes, then `=`, `+`, `-` or `@`. The apostrophes
// count so that a value which itself holds `'=` there round-trips (`'=x` → `''=x`).
// `packages/views/src/tables/csv.ts` repeats the rule (`guardCsvFormula`): change them together.

/** What Excel runs as a formula at the start of a cell. */
const FORMULA_CHARACTERS: ReadonlySet<string> = new Set(["=", "+", "-", "@"]);

/** What ends a cell for an Excel that splits at commas: the next cell starts behind it. */
const CELL_BREAKS: ReadonlySet<string> = new Set([",", "\t", "\r", "\n"]);

const WHITESPACE = /\s/u;

/** A place of a text where a cell could start like a formula. */
interface FormulaStart {
  /** The index of the first apostrophe there, or of the formula character without one. */
  readonly at: number;
  /** The apostrophes in front of the formula character. */
  readonly apostrophes: number;
}

/**
 * The formula starts of `text`, in one pass over it (a regular expression for the rule takes
 * time quadratic in a run of tabs or line breaks, which are both a cell break and whitespace).
 */
function formulaStarts(text: string): FormulaStart[] {
  const starts: FormulaStart[] = [];
  // Whether only whitespace and double quotes stand between the last cell break (or the start
  // of the text) and here.
  let atCellStart = true;
  let index = 0;
  while (index < text.length) {
    const character = text.charAt(index);
    if (atCellStart && (character === "'" || FORMULA_CHARACTERS.has(character))) {
      let end = index;
      while (text.charAt(end) === "'") end += 1;
      if (FORMULA_CHARACTERS.has(text.charAt(end))) {
        starts.push({ at: index, apostrophes: end - index });
      }
      atCellStart = false;
      // On behind the apostrophes, or behind the formula character that had none.
      index = end > index ? end : index + 1;
      continue;
    }
    if (CELL_BREAKS.has(character)) atCellStart = true;
    else if (character !== '"' && !WHITESPACE.test(character)) atCellStart = false;
    index += 1;
  }
  return starts;
}

/**
 * The template's formula guard (CSV injection): an apostrophe in front of every place of a text
 * where a cell of Excel could start like a formula (the start, and after a `,`, tab or line break
 * inside it), which {@link cellValue} drops again. A `.csv` guards every such place, since Excel
 * would run it; an `.xlsx` writes inline strings, which are never formulas, and only guards a
 * place that already has an apostrophe before the formula character (`'=x` → `''=x`), so the
 * reader's drop leaves it as it was.
 */
export function guardFormula(text: string, format: "csv" | "xlsx"): string {
  let guarded = "";
  let from = 0;
  for (const start of formulaStarts(text)) {
    if (format === "xlsx" && start.apostrophes === 0) continue;
    guarded += `${text.slice(from, start.at)}'`;
    from = start.at;
  }
  return guarded + text.slice(from);
}

/** The inverse of {@link guardFormula}: one apostrophe before every formula start dropped. */
export function unguardFormula(text: string): string {
  let value = "";
  let from = 0;
  for (const start of formulaStarts(text)) {
    if (start.apostrophes === 0) continue;
    value += text.slice(from, start.at);
    from = start.at + 1;
  }
  return value + text.slice(from);
}

/**
 * A cell's text as a value: trimmed, the template's formula guard dropped (`'=x` → `=x`,
 * `a, '-b` → `a, -b`, also when Excel kept the apostrophe of an opened CSV file in a workbook
 * saved from it); `undefined` for an empty cell (it leaves the value).
 */
export function cellValue(text: string | undefined): string | undefined {
  const value = unguardFormula(text?.trim() ?? "");
  return value === "" ? undefined : value;
}

/** A label or value as cells are compared to it: NFC, lowercased, without whitespace. */
function wordKey(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/\s+/gu, "");
}

/**
 * Per `value` key: the word key of every value, alias and de and en label (`enums:<key>`) → its
 * built-in value.
 */
const VALUE_WORDS = new Map<string, ReadonlyMap<string, string>>();

function valueWords(property: WellKnownProperty): ReadonlyMap<string, string> {
  const cached = VALUE_WORDS.get(property.key);
  if (cached !== undefined) return cached;
  const words = new Map<string, string>();
  for (const [alias, value] of Object.entries(property.aliases ?? {}))
    words.set(wordKey(alias), value);
  for (const value of property.values ?? []) words.set(wordKey(value), value);
  for (const locale of locales) {
    const labels = (
      getResources(locale, "enums") as Readonly<Record<string, Readonly<Record<string, string>>>>
    )[property.key];
    for (const value of property.values ?? []) {
      const label = labels?.[value];
      if (label !== undefined) words.set(wordKey(label), value);
    }
  }
  VALUE_WORDS.set(property.key, words);
  return words;
}

/** `31.12.2028` or `1.2.2028`: a German date. */
const GERMAN_DATE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/u;

/**
 * A date cell of a workbook arrives as its serial number (the readers ignore styles, ADR-0032):
 * days since 1899-12-30 in the 1900 date system, since 1904-01-01 in the 1904 date system
 * (`WorkbookSheets.date1904`, `DATE_1904_OFFSET` days later). Read from five digits on
 * (1927-05-18), so a bare year (`2028`) is no date, up to 9999-12-31.
 */
const SERIAL_EPOCH = Date.UTC(1899, 11, 30);
const FIRST_SERIAL = 10_000;
const LAST_SERIAL = 2_958_465;
/** 1904-01-01 as a 1900-system serial: the days a 1904-system serial is behind. */
const DATE_1904_OFFSET = 1462;

/**
 * `184.000` or `1.250.000`: one to three digits, then groups of three after points. Typed as
 * text, ambiguous between a German thousands separator and decimals, so a number column takes
 * neither reading; a workbook's number cell (`numberCell`) is its value, never ambiguous.
 */
const THOUSANDS_POINTS = /^\d{1,3}(\.\d{3})+$/u;

/**
 * A cell of a well-known property (spec §5) as the value the import writes, `undefined` when it
 * does not fit (`invalid_value`):
 *
 * - a `value` key takes a built-in value or an alias as written (`active`, `hoch`), or the
 *   value's de or en word, or the value in another case (`Aktiv`, `End of life`, `SaaS`; case and
 *   spaces do not count) as that value;
 * - a date takes `YYYY-MM-DD`, or `DD.MM.YYYY` or a workbook's date cell (its serial number,
 *   `47118`) as that date, counted from 1904-01-01 in a workbook of the 1904 date system
 *   (`date1904`);
 * - a whole number takes digits (a spreadsheet's `12.0` as `12`), a number digits with decimals
 *   after a point or a comma (`1250,50` as `1250.50`); neither takes groups of three digits
 *   after points (`184.000`, `1.250.000`) typed as text: a German reader means thousands, the
 *   DSL would read decimals, so the cell does not fit instead of being off by a factor of a
 *   thousand. A workbook's number cell (`numberCell`, `ImportRow.numeric`) is its value in the
 *   shortest form, so its point is the decimal point and `0.125` is taken;
 * - text is taken as it is.
 *
 * With `ownScale` (the workspace declares a `propertyScale` of the key) every text is taken as it
 * is: the scale's words are the company's own, and a value outside them is C4V-VAL-003.
 */
export function wellKnownCell(
  property: WellKnownProperty,
  text: string,
  ownScale: boolean,
  numberCell = false,
  date1904 = false,
): string | undefined {
  if (ownScale || property.type === "text") return text;
  if (
    !numberCell &&
    (property.type === "integer" || property.type === "number") &&
    THOUSANDS_POINTS.test(text)
  ) {
    return undefined;
  }
  const direct = wellKnownValue(property, text);
  if (direct !== undefined) return property.type === "value" ? text : direct;
  switch (property.type) {
    case "value":
      return valueWords(property).get(wordKey(text));
    case "date": {
      const cell = /^\d{5,7}$/u.test(text) ? Number(text) : 0;
      const serial = date1904 ? cell + DATE_1904_OFFSET : cell;
      if (cell >= FIRST_SERIAL && serial <= LAST_SERIAL) {
        return new Date(SERIAL_EPOCH + serial * 86_400_000).toISOString().slice(0, 10);
      }
      const match = GERMAN_DATE.exec(text);
      if (match === null) return undefined;
      const iso = `${match[3]}-${(match[2] as string).padStart(2, "0")}-${(match[1] as string).padStart(2, "0")}`;
      return wellKnownValue(property, iso);
    }
    case "integer":
      return /^\d+\.0$/u.test(text) ? text.slice(0, text.indexOf(".")) : undefined;
    case "number":
      return /^\d+,\d+$/u.test(text) ? text.replace(",", ".") : undefined;
  }
}

/**
 * Whether two texts of a well-known property mean the same: equal as written, or (without a scale
 * of the workspace's own) the same built-in value, so `hoch` equals `high`.
 */
export function sameWellKnownValue(
  property: WellKnownProperty,
  a: string,
  b: string,
  ownScale: boolean,
): boolean {
  if (a === b) return true;
  if (ownScale || property.type !== "value") return false;
  const meaning = wellKnownValue(property, a);
  return meaning !== undefined && meaning === wellKnownValue(property, b);
}

/**
 * The cell the template writes for a well-known property's text: the built-in value's word in
 * `locale` (`enums:<key>.<value>`) for a `value` key without a scale of the workspace's own, else
 * the text as written. `wellKnownCell` reads it back as the same value.
 */
export function wellKnownTemplateCell(
  property: WellKnownProperty & { readonly key: WellKnownPropertyKey },
  text: string,
  ownScale: boolean,
  locale: (typeof locales)[number],
): string {
  if (ownScale || property.type !== "value") return text;
  const value = wellKnownValue(property, text);
  if (value === undefined) return text;
  const labels = (
    getResources(locale, "enums") as Readonly<Record<string, Readonly<Record<string, string>>>>
  )[property.key];
  return labels?.[value] ?? text;
}

/** What ends a list item: `,`, `;` or a line break. */
function isListSeparator(char: string): boolean {
  return char === "," || char === ";" || char === "\n";
}

/** The index of the next separator from `from`, or the cell's length. */
function listItemEnd(value: string, from: number): number {
  let index = from;
  while (index < value.length && !isListSeparator(value.charAt(index))) index += 1;
  return index;
}

/** Whitespace around a list item that is no separator (a line break ends the item). */
const LIST_SPACE = /[^\S\n]/u;

function skipListSpace(value: string, from: number): number {
  let index = from;
  while (index < value.length && LIST_SPACE.test(value.charAt(index))) index += 1;
  return index;
}

/**
 * The quoted list item that starts at `from` (after whitespace), and where it ends: `"…"` with
 * `""` for a quote inside, followed by a separator or the cell's end. `undefined` when the item is
 * not written that way (no opening quote, no closing one, or text after it): its quotes are then
 * plain text.
 */
function quotedListItem(
  value: string,
  from: number,
): { readonly item: string; readonly end: number } | undefined {
  let index = skipListSpace(value, from);
  if (value.charAt(index) !== '"') return undefined;
  index += 1;
  let item = "";
  for (;;) {
    const quote = value.indexOf('"', index);
    if (quote < 0) return undefined;
    item += value.slice(index, quote);
    index = quote + 1;
    if (value.charAt(index) !== '"') break;
    item += '"';
    index += 1;
  }
  const end = skipListSpace(value, index);
  return end === value.length || isListSeparator(value.charAt(end)) ? { item, end } : undefined;
}

/**
 * The items of a list cell (`tags`, `sites`, `carries`, "Pflege", `attributes`): split at `,`, `;`
 * and line breaks, trimmed, empty items dropped, each item once, in cell order. An item in double
 * quotes is taken as written, so it may hold a separator or outer spaces
 * (`"Länge, Breite", Gewicht` is two items; `""` inside is one quote), which is how
 * {@link listCell} writes such an item (ADR-0032 update 2026-11-14). A quote anywhere else
 * is plain text (`19" Rack`, or an opening quote that is never closed).
 */
export function listItems(value: string): string[] {
  const items: string[] = [];
  let index = 0;
  while (index < value.length) {
    const quoted = quotedListItem(value, index);
    if (quoted !== undefined) {
      items.push(quoted.item);
      index = quoted.end + 1;
      continue;
    }
    const end = listItemEnd(value, index);
    items.push(value.slice(index, end).trim());
    index = end + 1;
  }
  return [...new Set(items.filter((item) => item !== ""))];
}

/** One list item: in double quotes when {@link listItems} would not read it back as it is. */
function listItem(item: string): string {
  const plain =
    !item.startsWith('"') && item === item.trim() && listItemEnd(item, 0) === item.length;
  return plain ? item : `"${item.replaceAll('"', '""')}"`;
}

/**
 * A list cell as the template writes it, the inverse of {@link listItems}: the items joined with
 * `, `. An item that holds `,`, `;` or a line break, starts with a double quote or has outer
 * spaces is written in double quotes with a quote inside doubled; every other item as it is.
 */
export function listCell(items: readonly string[]): string {
  return items.map(listItem).join(", ");
}

/** `existing` with the items of `items` it lacks appended, in their order (ADR-0032 union). */
export function union<T>(existing: readonly T[], items: readonly T[]): T[] {
  const result = [...existing];
  for (const item of items) if (!result.includes(item)) result.push(item);
  return result;
}

const TRUE_WORDS = new Set(["ja", "j", "yes", "y", "true", "wahr", "x", "1"]);
const FALSE_WORDS = new Set(["nein", "n", "no", "false", "falsch", "0", "-"]);

/** A yes/no cell (Excel's `TRUE`/`FALSE` included). */
export function booleanValue(value: string): boolean | undefined {
  const word = value.toLowerCase();
  if (TRUE_WORDS.has(word)) return true;
  if (FALSE_WORDS.has(word)) return false;
  return undefined;
}

/** An ISA-95 level 0–4. */
export function levelValue(value: string): IsaLevel | undefined {
  const level = Number(value);
  return ISA_LEVELS.find((candidate) => candidate === level);
}

const RESERVED = new Set<string>(DSL_RESERVED_WORDS);

/** A DSL identifier that is no reserved word (spec §2): what an ID cell must hold. */
export function isImportId(value: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/u.test(value) && !RESERVED.has(value);
}

/** The value set of an enum field and its labels in both languages (`enums` of `packages/i18n`). */
type EnumName = "systemCategory" | "protocol" | "format" | "trigger";

const KNOWN: Readonly<Record<Exclude<EnumName, "trigger">, readonly string[]>> = {
  systemCategory: KNOWN_SYSTEM_CATEGORIES,
  protocol: KNOWN_INTERFACE_PROTOCOLS,
  format: KNOWN_DATA_FORMATS,
};

function labelIndex(name: EnumName, values: readonly string[]): ReadonlyMap<string, string> {
  const index = new Map<string, string>();
  for (const value of values) index.set(normalizedName(value), value);
  for (const locale of locales) {
    const labels = getResources(locale, "enums")[name] as Readonly<Record<string, string>>;
    for (const value of values) {
      const label = labels[value];
      if (label !== undefined && !index.has(normalizedName(label))) {
        index.set(normalizedName(label), value);
      }
    }
  }
  return index;
}

/** The keywords the grammar's `Value` takes besides an `Id` (spec §2). */
const VALUE_KEYWORDS = new Set(["manual", "count", "site", "legalEntity"]);

const INDEXES = {
  systemCategory: labelIndex("systemCategory", KNOWN.systemCategory),
  protocol: labelIndex("protocol", KNOWN.protocol),
  format: labelIndex("format", KNOWN.format),
  trigger: labelIndex("trigger", TRIGGER_KINDS),
};

/**
 * An open DSL value (`category`, `protocol`, `format`): a known value by its id or its de or en
 * label, case-insensitive (`ERP`, `Lagerverwaltung (WMS)` → `wms`), else the cell as written when
 * it is a DSL value (an identifier that is no reserved word, or `manual`, `count`, `site` or `legalEntity`).
 */
export function openValue(name: Exclude<EnumName, "trigger">, value: string): string | undefined {
  const known = INDEXES[name].get(normalizedName(value));
  if (known !== undefined) return known;
  if (VALUE_KEYWORDS.has(value) || isImportId(value)) return value;
  return undefined;
}

/**
 * An interface trigger (spec §9): a kind by its id or label (`event`, `Bei Bedarf`), or a schedule
 * with its text after a colon (`schedule: alle 15 Minuten`, `Zeitgesteuert: täglich 6 Uhr`).
 */
export function triggerValue(value: string): Trigger | undefined {
  const colon = value.indexOf(":");
  const head = colon < 0 ? value : value.slice(0, colon);
  const kind = INDEXES.trigger.get(normalizedName(head));
  if (kind === undefined) return undefined;
  if (kind === "schedule") {
    const schedule = colon < 0 ? "" : value.slice(colon + 1).trim();
    return schedule === "" ? undefined : { kind, schedule };
  }
  return colon < 0 ? { kind: kind as "event" | "manual" | "ondemand" } : undefined;
}

/** A trigger as a cell shows it, for the preview's old → new. */
export function triggerText(trigger: Trigger): string {
  return trigger.kind === "schedule" ? `schedule: ${trigger.schedule}` : trigger.kind;
}

/** A matrix cell (ADR-0032): L (leading; also `führend`) or C (consumer; also `K`, `Konsument`). */
export function matrixMarker(value: string): "leading" | "consumer" | undefined {
  const word = normalizedName(value);
  if (word === "l" || word === "führend" || word === "leading") return "leading";
  if (word === "c" || word === "k" || word === "konsument" || word === "consumer")
    return "consumer";
  return undefined;
}

/** A Stammdaten sheet's data kind: the words of `import.template.dataKind` in de and en, the keywords. */
const DATA_KINDS: ReadonlyMap<string, "masterData" | "transactionData"> = new Map(
  (["masterData", "transactionData"] as const).flatMap((kind) =>
    [
      kind,
      ...locales.map((locale) => getResources(locale, "ui").import.template.dataKind[kind]),
    ].map((word) => [dataKindKey(word), kind] as const),
  ),
);

function dataKindKey(word: string): string {
  return word.normalize("NFC").toLowerCase().replace(/\s+/gu, "");
}

/**
 * The "Art" cell of a Stammdaten sheet row (ADR-0032 update 2026-11-14): Stammdaten or
 * Bewegungsdaten, case- and space-insensitive; `undefined` for another word.
 */
export function dataKindValue(value: string): "masterData" | "transactionData" | undefined {
  return DATA_KINDS.get(dataKindKey(value));
}

/** A KPI's direction by the word key of its value and of its de and en word. */
const DIRECTIONS: ReadonlyMap<string, MeasureDirection> = new Map(
  MEASURE_DIRECTIONS.flatMap((direction) =>
    [
      direction,
      ...locales.map((locale) => getResources(locale, "enums").measureDirection[direction]),
    ].map((word) => [wordKey(word), direction] as const),
  ),
);

/**
 * A KPI's `direction` cell (the Kennzahlenhandbuch, ADR-0032 update 2026-11-28): `up` or `down`,
 * or the value's de or en word (`enums:measureDirection`: „Höher ist besser“, "Lower is better"),
 * case- and space-insensitive, as the well-known property columns read values; `undefined` for
 * another text.
 */
export function directionValue(value: string): MeasureDirection | undefined {
  return DIRECTIONS.get(wordKey(value));
}

/** The word the template writes for a KPI's `direction`: the value's word in the locale. */
export function directionTemplateCell(
  direction: MeasureDirection,
  locale: (typeof locales)[number],
): string {
  return getResources(locale, "enums").measureDirection[direction];
}

/** A field's type by the word key of its value and of its de and en word. */
const FIELD_TYPE_WORDS: ReadonlyMap<string, FieldType> = new Map(
  FIELD_TYPES.flatMap((type) =>
    [type, ...locales.map((locale) => getResources(locale, "enums").fieldType[type])].map(
      (word) => [wordKey(word), type] as const,
    ),
  ),
);

/**
 * A field's `type` cell (the fields sheet, ADR-0032 update 2026-11-28): a value of
 * `FIELD_TYPES` (`amount`, `legalEntity`) or its de or en word (`enums:fieldType`: „Betrag“,
 * "Date and time"), case- and space-insensitive; `undefined` for another text.
 */
export function fieldTypeValue(value: string): FieldType | undefined {
  return FIELD_TYPE_WORDS.get(wordKey(value));
}

/** The word the template writes for a field's `type`: the value's word in the locale. */
export function fieldTypeTemplateCell(type: FieldType, locale: (typeof locales)[number]): string {
  return getResources(locale, "enums").fieldType[type];
}

/**
 * One item of a field's code list cell: `<code> = <label>` (split at the first `=`, both
 * sides trimmed) or the code alone; `undefined` for an item without a code (`= Maschinenbau`).
 * A code that itself holds `=` cannot be written in the sheet (the editor declares it).
 */
export function fieldValueItem(item: string): FieldValue | undefined {
  const equals = item.indexOf("=");
  const code = (equals < 0 ? item : item.slice(0, equals)).trim();
  const label = equals < 0 ? "" : item.slice(equals + 1).trim();
  if (code === "") return undefined;
  return label === "" ? { code } : { code, label };
}

/** A code list item as the template writes it and {@link fieldValueItem} reads it back. */
export function fieldValueText(value: FieldValue): string {
  return value.label === undefined ? value.code : `${value.code} = ${value.label}`;
}
