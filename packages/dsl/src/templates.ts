/**
 * `@c4visual/dsl/templates`: the declaration templates („Bausteine“) and the
 * place a position is in. One catalogue for the editor's „Bausteine“ panel and the language
 * server's completion, so both offer the same snippets at the same place: a template fits a place
 * (`templatesAt`), and the place of a position is read from the text alone
 * (`declarationPlaceAt`), without Langium, so the editor's main thread reads it as the worker's
 * completion does. Plain data and string scanning; it imports only `source-files.ts`.
 *
 * A template's lines hold tab stops: `${n:key}` a placeholder whose text the caller gives
 * (`placeholderText`: the UI language's words in the panel and the web editor's completion, empty
 * in a language server without UI strings), `${n:=value}` a DSL value written as it is (`up`,
 * `sum`, `erp`), `${n}` a mirror of an earlier stop. The completion and the panel insert the
 * rendered text with Monaco's snippet session (LSP `InsertTextFormat.Snippet`).
 */

// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the lines hold snippet tab stops.

import { sourceFileArea } from "./source-files.js";

/** The panel's seven groups, in their fixed order. */
export const TEMPLATE_GROUPS = [
  "systems",
  "interfaces",
  "processes",
  "masterData",
  "measures",
  "sources",
  "organization",
] as const;

export type TemplateGroup = (typeof TEMPLATE_GROUPS)[number];

/**
 * Where a declaration may stand (spec §3, the grammar): the top level of a catalog or a
 * department file, or inside the block of a declaration that holds declarations.
 */
export const TEMPLATE_PLACES = [
  /** The top level of a file in `catalog/`. */
  "catalog",
  /** The top level of a file in `departments/<id>/`. */
  "departmentFile",
  /**
   * The top level of a `.c4v` file elsewhere, where no placement rules apply (spec §3): what fits
   * a catalog or a department file.
   */
  "otherFile",
  /** Inside a `department` block (a declaration or a contribution). */
  "department",
  "system",
  "container",
  "company",
  "masterData",
  "group",
  "transactionData",
  "schema",
  "table",
  "process",
  "capability",
  /** Inside a `valueStream` block (spec 1.3): its stages. */
  "valueStream",
] as const;

export type TemplatePlace = (typeof TEMPLATE_PLACES)[number];

/** How a placeholder reads: a role of the editor's token colours (E-1). */
export type PlaceholderRole =
  /** A declared id. */
  | "id"
  /** Text inside quotes. */
  | "text"
  /** A value of a value set or a number, written as it is. */
  | "value"
  /** A reference to a system, part, actor, OT element, the organisation, a role or process. */
  | "architecture"
  /** A reference to Stammdaten, transaction data, a field, a KPI or report. */
  | "data"
  /** A reference to a schema, table or column. */
  | "physical";

/**
 * The placeholder keys and their roles. The UI's words for them are
 * `editor.blocks.placeholders.<key>` (`@c4visual/i18n`); a key's text is what the panel shows and
 * the snippet pre-selects at the tab stop.
 */
export const PLACEHOLDER_ROLES = {
  id: "id",
  zoneId: "id",
  assetId: "id",
  name: "text",
  description: "text",
  measureDescription: "text",
  localSystemDescription: "text",
  vendor: "text",
  technology: "text",
  keyLabel: "text",
  unit: "text",
  schedule: "text",
  city: "text",
  datatype: "text",
  schemaName: "text",
  tableName: "text",
  columnName: "text",
  scaleLow: "text",
  scaleMedium: "text",
  scaleHigh: "text",
  documentFile: "text",
  department: "architecture",
  system: "architecture",
  source: "architecture",
  target: "architecture",
  site: "architecture",
  role: "architecture",
  recipient: "architecture",
  process: "architecture",
  data: "data",
  dataField: "data",
  dataDate: "data",
  measureA: "data",
  measureB: "data",
  measures: "data",
} as const satisfies Record<string, PlaceholderRole>;

export type PlaceholderKey = keyof typeof PLACEHOLDER_ROLES;

export const PLACEHOLDER_KEYS = Object.keys(PLACEHOLDER_ROLES) as readonly PlaceholderKey[];

/** One declaration template („Baustein“). */
export interface DeclarationTemplate {
  /** Stable id; the UI's name and line are `editor.blocks.templates.<id>.{name,line}`. */
  readonly id: string;
  readonly group: TemplateGroup;
  /** The words the template starts with: `system`, `local system`, `measure`. */
  readonly keyword: string;
  /** Where it may stand. */
  readonly places: readonly TemplatePlace[];
  /** The text, one entry per line, with tab stops (see the module's comment); `\t` indents. */
  readonly lines: readonly string[];
}

/**
 * Every declaration keyword has at least one template (spec §3, the grammar's declarations):
 * `test/templates.test.ts` checks that every one is covered and that each template parses once
 * its tab stops are filled. The order inside a group is the panel's.
 */
export const DECLARATION_TEMPLATES: readonly DeclarationTemplate[] = [
  // ── Systeme ──
  {
    id: "system",
    group: "systems",
    keyword: "system",
    places: ["catalog"],
    lines: [
      'system ${1:id} "${2:name}" {',
      "\tcategory ${3:=erp}",
      '\tvendor "${4:vendor}"',
      "\towner ${5:department}",
      "}",
    ],
  },
  {
    id: "localSystem",
    group: "systems",
    keyword: "local system",
    places: ["department"],
    lines: [
      'local system ${1:id} "${2:name}" {',
      "\tcategory ${3:=spreadsheet}",
      '\tdescription "${4:localSystemDescription}"',
      "}",
    ],
  },
  {
    id: "module",
    group: "systems",
    keyword: "module",
    places: ["system"],
    lines: ['module ${1:id} "${2:name}" {', '\tdescription "${3:description}"', "}"],
  },
  {
    id: "container",
    group: "systems",
    keyword: "container",
    places: ["system"],
    lines: ['container ${1:id} "${2:name}" {', '\ttechnology "${3:technology}"', "}"],
  },
  {
    id: "component",
    group: "systems",
    keyword: "component",
    places: ["container"],
    lines: ['component ${1:id} "${2:name}" {', '\ttechnology "${3:technology}"', "}"],
  },
  {
    id: "zoneAndAsset",
    group: "systems",
    keyword: "zone",
    places: ["catalog"],
    lines: [
      'zone ${1:zoneId} "${2:name}" {',
      "\tlevel ${3:=2}",
      "}",
      "",
      'asset ${4:assetId} "${5:name}" {',
      "\tzone ${1}",
      "\tkind ${6:=machine}",
      "}",
    ],
  },
  {
    id: "asset",
    group: "systems",
    keyword: "asset",
    places: ["catalog"],
    lines: ['asset ${1:id} "${2:name}" {', "\tkind ${3:=machine}", "}"],
  },
  {
    id: "propertyScale",
    group: "systems",
    keyword: "propertyScale",
    places: ["catalog"],
    lines: [
      'propertyScale ${1:=criticality} "${2:scaleLow}", "${3:scaleMedium}", "${4:scaleHigh}"',
    ],
  },
  {
    id: "systemGuide",
    group: "systems",
    keyword: "document",
    places: ["catalog"],
    lines: [
      'document ${1:id} "${2:name}" {',
      "\tkind ${3:=system_guide}",
      '\tfile "${4:documentFile}"',
      "\tdescribes ${5:system}",
      "}",
    ],
  },
  // ── Schnittstellen ──
  {
    id: "interface",
    group: "interfaces",
    keyword: "interface",
    places: ["catalog"],
    lines: [
      'interface ${1:id} ${2:source} -> ${3:target} "${4:name}" {',
      "\tprotocol ${5:=rest}",
      "\tformat ${6:=json}",
      "\ttrigger ${7:=event}",
      "\tcarries ${8:data}",
      "}",
    ],
  },
  {
    id: "localInterface",
    group: "interfaces",
    keyword: "local interface",
    places: ["department"],
    lines: [
      'local interface ${1:id} ${2:source} -> ${3:target} "${4:name}" {',
      "\tformat ${5:=xlsx}",
      "\ttrigger ${6:=manual}",
      "}",
    ],
  },
  // ── Prozesse ──
  {
    id: "process",
    group: "processes",
    keyword: "process",
    places: ["department"],
    lines: [
      'process ${1:id} "${2:name}" {',
      "\tlane ${3:id} {",
      "\t\trole ${4:role}",
      "\t}",
      '\tstep ${5:id} "${6:name}" {',
      "\t\tsystem ${7:system}",
      "\t}",
      "}",
    ],
  },
  {
    id: "lane",
    group: "processes",
    keyword: "lane",
    places: ["process"],
    lines: ["lane ${1:id} {", "\trole ${2:role}", "}"],
  },
  {
    id: "step",
    group: "processes",
    keyword: "step",
    places: ["process"],
    lines: ['step ${1:id} "${2:name}" {', "\tsystem ${3:system}", "}"],
  },
  {
    id: "document",
    group: "processes",
    keyword: "document",
    places: ["department"],
    lines: [
      'document ${1:id} "${2:name}" {',
      "\tkind ${3:=work_instruction}",
      '\tfile "${4:documentFile}"',
      "\tdescribes ${5:process}",
      "}",
    ],
  },
  {
    id: "capability",
    group: "processes",
    keyword: "capability",
    places: ["catalog", "capability"],
    lines: ['capability ${1:id} "${2:name}" {', '\tdescription "${3:description}"', "}"],
  },
  {
    id: "valueStream",
    group: "processes",
    keyword: "valueStream",
    places: ["catalog"],
    lines: ['valueStream ${1:id} "${2:name}" {', '\tstage ${3:id} "${4:name}"', "}"],
  },
  {
    id: "stage",
    group: "processes",
    keyword: "stage",
    places: ["valueStream"],
    lines: ['stage ${1:id} "${2:name}"'],
  },
  // ── Stammdaten ──
  {
    id: "masterData",
    group: "masterData",
    keyword: "masterData",
    places: ["catalog"],
    lines: [
      'masterData ${1:id} "${2:name}" {',
      '\tkey "${3:keyLabel}"',
      '\tgroup ${4:id} "${5:name}" {',
      "\t\tleading ${6:system}",
      "\t\tmaintainedBy ${7:department}",
      "\t}",
      "}",
    ],
  },
  {
    id: "transactionData",
    group: "masterData",
    keyword: "transactionData",
    places: ["catalog"],
    lines: [
      'transactionData ${1:id} "${2:name}" {',
      "\torigin ${3:system}",
      '\tfield ${4:id} "${5:name}" {',
      "\t\tkey",
      "\t\ttype ${6:=text}",
      "\t}",
      "}",
    ],
  },
  {
    id: "localMasterData",
    group: "masterData",
    keyword: "local masterData",
    places: ["department"],
    lines: ['local masterData ${1:id} "${2:name}" {', "\tleading ${3:system}", "}"],
  },
  {
    id: "localTransactionData",
    group: "masterData",
    keyword: "local transactionData",
    places: ["department"],
    lines: ['local transactionData ${1:id} "${2:name}" {', "\torigin ${3:system}", "}"],
  },
  {
    id: "group",
    group: "masterData",
    keyword: "group",
    places: ["masterData"],
    lines: ['group ${1:id} "${2:name}" {', "\tleading ${3:system}", "}"],
  },
  {
    id: "field",
    group: "masterData",
    keyword: "field",
    places: ["masterData", "group", "transactionData"],
    lines: ['field ${1:id} "${2:name}" {', "\ttype ${3:=text}", "}"],
  },
  // ── Kennzahlen und Berichte ──
  {
    id: "measureFromData",
    group: "measures",
    keyword: "measure",
    places: ["department"],
    lines: [
      'measure ${1:id} "${2:name}" {',
      '\tdescription "${3:measureDescription}"',
      '\tunit "${4:unit}"',
      "\tdirection ${5:=up}",
      "\tfrom ${6:dataField}",
      "\taggregation ${7:=sum}",
      "\ttime ${8:dataDate}",
      "}",
    ],
  },
  {
    id: "measureFormula",
    group: "measures",
    keyword: "measure",
    places: ["department"],
    lines: [
      'measure ${1:id} "${2:name}" {',
      '\tdescription "${3:measureDescription}"',
      '\tunit "${4:unit}"',
      "\tdirection ${5:=up}",
      "\tformula ${6:measureA} / ${7:measureB}",
      "}",
    ],
  },
  {
    id: "report",
    group: "measures",
    keyword: "report",
    places: ["department"],
    lines: [
      'report ${1:id} "${2:name}" {',
      "\tsystem ${3:system}",
      "\tmeasures ${4:measures}",
      "\trecipients ${5:recipient}",
      '\ttrigger schedule "${6:schedule}"',
      "}",
    ],
  },
  // ── Datenquellen ──
  {
    id: "schemaWithTable",
    group: "sources",
    keyword: "schema",
    places: ["catalog"],
    lines: [
      'schema ${1:id} "${2:schemaName}" {',
      "\tsystem ${3:system}",
      '\ttable ${4:id} "${5:tableName}" {',
      "\t\tholds ${6:data}",
      '\t\tcolumn ${7:id} "${8:columnName}" { key  datatype "${9:datatype}"  maps ${10:dataField} }',
      "\t}",
      "}",
    ],
  },
  {
    id: "table",
    group: "sources",
    keyword: "table",
    places: ["schema"],
    lines: ['table ${1:id} "${2:tableName}" {', "\tholds ${3:data}", "}"],
  },
  {
    id: "column",
    group: "sources",
    keyword: "column",
    places: ["table"],
    lines: ['column ${1:id} "${2:columnName}" { datatype "${3:datatype}"  maps ${4:dataField} }'],
  },
  // ── Organisation ──
  {
    id: "company",
    group: "organization",
    keyword: "company",
    places: ["catalog"],
    lines: [
      'company ${1:id} "${2:name}" {',
      '\tlegalEntity ${3:id} "${4:name}"',
      '\tsite ${5:id} "${6:name}" {',
      '\t\tcity "${7:city}"',
      "\t}",
      "}",
    ],
  },
  {
    id: "legalEntity",
    group: "organization",
    keyword: "legalEntity",
    places: ["company"],
    lines: ['legalEntity ${1:id} "${2:name}"'],
  },
  {
    id: "site",
    group: "organization",
    keyword: "site",
    places: ["company"],
    lines: ['site ${1:id} "${2:name}" {', '\tcity "${3:city}"', "}"],
  },
  {
    id: "actor",
    group: "organization",
    keyword: "actor",
    places: ["catalog"],
    lines: ['actor ${1:id} "${2:name}" {', "\tuses ${3:system}", "}"],
  },
  {
    id: "department",
    group: "organization",
    keyword: "department",
    places: ["departmentFile"],
    lines: ['department ${1:id} "${2:name}" {', '\tdescription "${3:description}"', "}"],
  },
  {
    id: "role",
    group: "organization",
    keyword: "role",
    places: ["department"],
    lines: ['role ${1:id} "${2:name}" {', "\tcount ${3:=1}", "}"],
  },
];

/**
 * The groups whose main declaration has one home (`templatesAt` leaves it out elsewhere): their
 * note says where it belongs also when other templates of the group fit (the design: „Prozesse
 * selbst stehen in einer Abteilungsdatei.“ under „Fähigkeit“). A group with no fitting template
 * always has its note.
 */
export const GROUP_HOMES: Readonly<Partial<Record<TemplateGroup, string>>> = {
  processes: "process",
  measures: "measureFromData",
  sources: "schemaWithTable",
};

/** The keywords a template may start with: every declaration of the grammar, and `local`. */
export const DECLARATION_KEYWORDS: readonly string[] = [
  "actor",
  "asset",
  "capability",
  "column",
  "company",
  "component",
  "container",
  "department",
  "document",
  "field",
  "group",
  "interface",
  "lane",
  "legalEntity",
  "masterData",
  "measure",
  "module",
  "process",
  "propertyScale",
  "report",
  "role",
  "schema",
  "site",
  "stage",
  "step",
  "system",
  "table",
  "transactionData",
  "valueStream",
  "zone",
];

/** Words of a template's fixed text that are values, not keywords (`trigger schedule "…"`). */
const FIXED_VALUES: ReadonlySet<string> = new Set(["schedule"]);

/** What kind of file a position is in, from its path (spec §3). */
export type FileKind = "catalog" | "department" | "other" | "none";

/** The block around a position: the keyword that opened it and the declared id, when written. */
export interface PlaceBlock {
  /** The declaration keyword (`department`, `system`, …), `properties`, or `""` for another. */
  readonly keyword: string;
  readonly name?: string;
}

/** Where a position is: the file's kind and the innermost block around it. */
export interface DeclarationPlace {
  readonly file: FileKind;
  /** How many blocks are open around the position: a new line's indent there. */
  readonly depth: number;
  /** `undefined` at the top level. */
  readonly block?: PlaceBlock;
  /** The place templates are offered for, or `undefined` where no declaration may stand. */
  readonly place?: TemplatePlace;
}

/** The kind of `path`'s file: a `.c4v` file in `catalog/`, in a department folder, elsewhere. */
export function fileKindOf(path: string): FileKind {
  if (!path.endsWith(".c4v")) return "none";
  const area = sourceFileArea(path).area;
  return area === "catalog" ? "catalog" : area === "department" ? "department" : "other";
}

/** The blocks whose keyword is a place of its own (`TEMPLATE_PLACES`). */
const BLOCK_PLACES: Readonly<Record<string, TemplatePlace>> = {
  department: "department",
  system: "system",
  container: "container",
  company: "company",
  masterData: "masterData",
  group: "group",
  transactionData: "transactionData",
  schema: "schema",
  table: "table",
  process: "process",
  capability: "capability",
  valueStream: "valueStream",
};

/** A token of the scanner: a word, `{`, `}`, `->`, `<->`, `.`, a string or another character. */
interface Token {
  readonly kind: "word" | "open" | "close" | "arrow" | "dot" | "string" | "other";
  readonly text: string;
}

/**
 * The tokens of `text` before `end`: comments and whitespace skipped, a string or a text block as
 * one token (also when it is not closed before `end`).
 */
function scan(text: string, end: number): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  const limit = Math.min(end, text.length);
  while (index < limit) {
    const char = text[index] ?? "";
    const next = text[index + 1] ?? "";
    if (char === "/" && next === "/") {
      const line = text.indexOf("\n", index);
      index = line < 0 ? limit : line + 1;
    } else if (char === "/" && next === "*") {
      const close = text.indexOf("*/", index + 2);
      index = close < 0 ? limit : close + 2;
    } else if (text.startsWith('"""', index)) {
      const close = text.indexOf('"""', index + 3);
      index = close < 0 ? limit : close + 3;
      tokens.push({ kind: "string", text: '"""' });
    } else if (char === '"') {
      let at = index + 1;
      while (at < text.length && text[at] !== '"' && text[at] !== "\n") {
        at += text[at] === "\\" ? 2 : 1;
      }
      index = at + 1;
      tokens.push({ kind: "string", text: '"' });
    } else if (/[A-Za-z_]/.test(char)) {
      let at = index + 1;
      while (at < limit && /[A-Za-z0-9_]/.test(text[at] ?? "")) at++;
      tokens.push({ kind: "word", text: text.slice(index, at) });
      index = at;
    } else if (char === "{") {
      tokens.push({ kind: "open", text: char });
      index++;
    } else if (char === "}") {
      tokens.push({ kind: "close", text: char });
      index++;
    } else if (char === "-" && next === ">") {
      tokens.push({ kind: "arrow", text: "->" });
      index += 2;
    } else if (char === "<" && text.startsWith("<->", index)) {
      tokens.push({ kind: "arrow", text: "<->" });
      index += 3;
    } else if (char === ".") {
      tokens.push({ kind: "dot", text: char });
      index++;
    } else if (/\s/.test(char)) {
      index++;
    } else {
      tokens.push({ kind: "other", text: char });
      index++;
    }
  }
  return tokens;
}

/** The index of the first token of the qualified name that ends at `last` (`a.b.c`). */
function pathStart(tokens: readonly Token[], last: number): number {
  let at = last;
  while (tokens[at - 1]?.kind === "dot" && tokens[at - 2]?.kind === "word") at -= 2;
  return at;
}

/**
 * The block a `{` at `open` opens, read backwards from it: `properties {`, `<keyword> <id>
 * ["…"] {` (also after `local`), `interface <id> <a> -> <b> "…" {`, a relationship `a -> b
 * ["…"] {`, else a block of no keyword.
 */
function blockOf(tokens: readonly Token[], open: number): PlaceBlock {
  let at = open - 1;
  if (tokens[at]?.kind === "word" && tokens[at]?.text === "properties") {
    return { keyword: "properties" };
  }
  if (tokens[at]?.kind === "string") at--;
  const last = tokens[at];
  const before = tokens[at - 1];
  if (
    last?.kind === "word" &&
    before?.kind === "word" &&
    DECLARATION_KEYWORDS.includes(before.text)
  ) {
    return { keyword: before.text, name: last.text };
  }
  // `interface <id> <source> -> <target> "…"` (the endpoints may be paths).
  if (last?.kind === "word") {
    const target = pathStart(tokens, at);
    if (tokens[target - 1]?.kind === "arrow" && tokens[target - 2]?.kind === "word") {
      const source = pathStart(tokens, target - 2);
      const id = tokens[source - 1];
      const keyword = tokens[source - 2];
      if (id?.kind === "word" && keyword?.kind === "word" && keyword.text === "interface") {
        return { keyword: "interface", name: id.text };
      }
    }
  }
  return { keyword: "" };
}

/**
 * The place of `offset` in the file `path` with the text `text`: the file's kind and the innermost
 * block whose `{` comes before it and is not closed before it, read from the text alone (an
 * unfinished file too). Strings and comments do not count.
 */
export function declarationPlaceAt(path: string, text: string, offset: number): DeclarationPlace {
  const file = fileKindOf(path);
  if (file === "none") return { file, depth: 0 };
  const tokens = scan(text, offset);
  const stack: PlaceBlock[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token.kind === "open") stack.push(blockOf(tokens, index));
    else if (token.kind === "close") stack.pop();
  }
  const block = stack.at(-1);
  const depth = stack.length;
  if (block === undefined) {
    const place =
      file === "catalog" ? "catalog" : file === "department" ? "departmentFile" : "otherFile";
    return { file, depth, place };
  }
  const place = BLOCK_PLACES[block.keyword];
  return place === undefined ? { file, depth, block } : { file, depth, block, place };
}

/** The templates that fit `place`, in the catalogue's order; none where no declaration stands. */
export function templatesAt(place: TemplatePlace | undefined): DeclarationTemplate[] {
  if (place === undefined) return [];
  const places: readonly TemplatePlace[] =
    place === "otherFile" ? ["catalog", "departmentFile"] : [place];
  return DECLARATION_TEMPLATES.filter((template) =>
    template.places.some((fits) => places.includes(fits)),
  );
}

/**
 * The templates the completion offers for the declaration keyword `keyword` at `place`: those
 * starting with it, or after a written `local` (`afterLocal`) those starting with `local
 * <keyword>`, whose text then starts at the keyword.
 */
export function completionTemplates(
  place: TemplatePlace | undefined,
  keyword: string,
  afterLocal: boolean,
): { readonly template: DeclarationTemplate; readonly skip: string }[] {
  return templatesAt(place).flatMap((template) => {
    if (afterLocal) {
      return template.keyword === `local ${keyword}` ? [{ template, skip: "local " }] : [];
    }
    return template.keyword.split(" ")[0] === keyword ? [{ template, skip: "" }] : [];
  });
}

/** One part of a template line: fixed text or a tab stop. */
export type TemplatePart =
  | { readonly text: string }
  | {
      readonly stop: number;
      /** The placeholder key; `undefined` for a DSL value (`value`) or a mirror. */
      readonly key?: PlaceholderKey;
      /** A DSL value written as it is (`up`). */
      readonly value?: string;
      /** A repeat of an earlier stop (`${1}`): it shows that stop's text. */
      readonly mirror?: boolean;
    };

const STOP = /\$\{(\d+)(?::(=?)([^}]*))?\}/g;

/** The parts of one template line. */
export function templateParts(line: string): TemplatePart[] {
  const parts: TemplatePart[] = [];
  let index = 0;
  for (const match of line.matchAll(STOP)) {
    if (match.index > index) parts.push({ text: line.slice(index, match.index) });
    const stop = Number(match[1]);
    const body = match[3];
    if (body === undefined) parts.push({ stop, mirror: true });
    else if (match[2] === "=") parts.push({ stop, value: body });
    else parts.push({ stop, key: body as PlaceholderKey });
    index = match.index + match[0].length;
  }
  if (index < line.length) parts.push({ text: line.slice(index) });
  return parts;
}

/** The text of a placeholder: the UI's word for `key`, or `""` (an empty tab stop). */
export type PlaceholderText = (key: PlaceholderKey) => string;

/** Escapes `$`, `}` and `\` for a snippet placeholder (LSP snippet grammar). */
function escapeSnippet(text: string): string {
  return text.replace(/[$}\\]/g, (char) => `\\${char}`);
}

/**
 * The template as an LSP or Monaco snippet: placeholders with their text (`${1:Name}`, or `$1`
 * when the text is empty), values as written (`${3:up}`), mirrors as `$1`; `skip` leaves out the
 * text's start (`local `).
 */
export function templateSnippet(
  template: DeclarationTemplate,
  text: PlaceholderText = () => "",
  skip = "",
): string {
  const lines = template.lines.map((line) =>
    templateParts(line)
      .map((part) => {
        if ("text" in part) return part.text.replace(/[$\\]/g, (char) => `\\${char}`);
        if (part.mirror === true) return `$${part.stop}`;
        const placeholder = part.value ?? (part.key === undefined ? "" : text(part.key));
        return placeholder === ""
          ? `$${part.stop}`
          : `\${${part.stop}:${escapeSnippet(placeholder)}}`;
      })
      .join(""),
  );
  const snippet = lines.join("\n");
  return snippet.startsWith(skip) ? snippet.slice(skip.length) : snippet;
}

/**
 * The template's text with every tab stop filled: a placeholder by `fill(key, stop)`, a value as
 * written, a mirror as its stop's text. The tests parse it; the panel shows it.
 */
export function templateText(
  template: DeclarationTemplate,
  fill: (key: PlaceholderKey, stop: number) => string,
): string {
  const filled = new Map<number, string>();
  return template.lines
    .map((line) =>
      templateParts(line)
        .map((part) => {
          if ("text" in part) return part.text;
          if (part.mirror === true) return filled.get(part.stop) ?? "";
          const value = part.value ?? (part.key === undefined ? "" : fill(part.key, part.stop));
          filled.set(part.stop, value);
          return value;
        })
        .join(""),
    )
    .join("\n");
}

/** The role of a piece of a template's text, a token role of the editor's colours (E-1). */
export type TemplateTokenRole =
  "declarationKeyword" | "attributeKeyword" | "fixedValue" | "string" | "operator" | "plain";

/** A piece of a template line's fixed text with its role. */
export interface TemplateToken {
  readonly text: string;
  readonly role: TemplateTokenRole;
}

/** A part of a template line for display: a token of fixed text or a tab stop. */
export type TemplateLinePart = TemplateToken | Exclude<TemplatePart, { readonly text: string }>;

/**
 * One template line for display (the panel's hover card): its fixed text as tokens with their
 * roles, its tab stops as they are. The first word is a declaration keyword (after `local`) when
 * the line declares something, i.e. its first tab stop is an id (`step ${1:id} …`, not the
 * statement `system ${7:system}`); other words are attribute keywords (`schedule` a value),
 * quotes strings, `{ } -> , /` operators.
 */
export function templateLine(line: string): TemplateLinePart[] {
  const parts = templateParts(line);
  const firstStop = parts.find((part) => !("text" in part));
  const declares = firstStop !== undefined && !("text" in firstStop) && firstStop.key === "id";
  const result: TemplateLinePart[] = [];
  let first = true;
  for (const part of parts) {
    if (!("text" in part)) {
      result.push(part);
      first = false;
      continue;
    }
    for (const match of part.text.matchAll(/[A-Za-z_][A-Za-z0-9_]*|"|<->|->|[{},/]|\s+|./g)) {
      const piece = match[0];
      if (/^\s+$/.test(piece)) {
        result.push({ text: piece, role: "plain" });
      } else if (/^[A-Za-z_]/.test(piece)) {
        const declaration =
          first && declares && (piece === "local" || DECLARATION_KEYWORDS.includes(piece));
        result.push({
          text: piece,
          role: declaration
            ? "declarationKeyword"
            : FIXED_VALUES.has(piece)
              ? "fixedValue"
              : "attributeKeyword",
        });
        if (piece !== "local") first = false;
      } else {
        result.push({ text: piece, role: piece === '"' ? "string" : "operator" });
        first = false;
      }
    }
  }
  return result;
}
