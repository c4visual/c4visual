// Hover and completion documentation: what a declaration is (spec §4/§5), rendered by a formatter
// that the editor's worker injects (with `packages/i18n` in the UI language; dsl has no texts).

import { dialectOfTechnology, type ElementKey, SQL_DIALECTS } from "@c4visual/model";
import {
  type AstNode,
  AstUtils,
  type IndexManager,
  type LangiumDocument,
  type Reference,
} from "langium";
import { AstNodeHoverProvider } from "langium/lsp";
import * as ast from "../generated/ast.js";
import {
  compareStrings,
  declarationKeyword,
  elementKeyOf,
  isIdentifier,
  isKeyedDeclaration,
  referenceKey,
  scopingDepartment,
} from "../names.js";
import { workspaceFilePath } from "../workspace-session.js";
import type { C4visualLspServices } from "./lsp-module.js";

/** What a hover (and a completion item's documentation) tells about a keyed declaration. */
export interface DeclarationInfo {
  /** The display name; the id where a declaration has none (a department contribution). */
  readonly name: string;
  /** The declaration keyword (`system`, `group`, `masterData`, `role`, …), see `declarationKeyword`. */
  readonly kind: string;
  /** The model key (`element:erp.pps`, `role:vertrieb.innendienst`). */
  readonly key: ElementKey;
  /**
   * The owning department of a system, Stammdaten object or interface as the model has it: the
   * first `owner` statement, else the declaring department of a `local` one (spec §5). `name` is
   * the department's display name; it is absent when the reference does not resolve (then `key`
   * is its text in the `org` namespace, as in the model).
   */
  readonly owner?: { readonly key: ElementKey; readonly name?: string };
  /** The first `description` statement (a measure's definition). */
  readonly description?: string;
  /**
   * What the kind adds (spec 1.1): a measure's unit and aggregation, a report's tool and
   * KPIs, a field's type, key flag, reference and the leading system of its group (the origin of
   * transaction data). Spec 1.2: a schema's, table's or column's physical name, a schema's
   * system and dialect, a table's `holds`, `loadsFrom` and dbt model, a column's key and surrogate
   * flags, datatype, mapped field with its meaning, foreign key and validity role. Spec 1.4: a
   * value stream's or a stage's own `expects` and `avoids`. Absent when the declaration states
   * none of them.
   */
  readonly facts?: readonly HoverFact[];
  /** The workspace path of the declaring file (`catalog/systems.c4v`), else its document URI. */
  readonly file: string;
}

/**
 * The facts a hover adds for measures, reports and fields (spec 1.1) and for schemas, tables and
 * columns (spec 1.2), and documents (spec 1.6). Each kind lists its own in a fixed order (`kindFacts`).
 */
export const HOVER_FACT_NAMES = [
  "unit",
  "aggregation",
  "tool",
  "measures",
  "type",
  "keyField",
  "references",
  "leading",
  "origin",
  "physicalName",
  "system",
  "dialect",
  "holds",
  "loadsFrom",
  "dbt",
  "keyColumn",
  "surrogate",
  "datatype",
  "maps",
  "meaning",
  "history",
  "expects",
  "avoids",
  "documentKind",
  "text",
  "describes",
] as const;

export type HoverFactName = (typeof HOVER_FACT_NAMES)[number];

/**
 * A value of a hover fact: free text (`unit "EUR"`), a DSL value or path as written (`sum`,
 * `rechnung.waehrung`), or a declaration by its key and display name (unresolved references are
 * left out).
 */
export type HoverValue =
  | { readonly text: string }
  | { readonly code: string }
  | { readonly key: ElementKey; readonly name?: string };

/**
 * One kind-specific line of a hover; the flags `keyField`, `keyColumn` and `surrogate` have no
 * values (the flag itself).
 */
export interface HoverFact {
  readonly name: HoverFactName;
  readonly values: readonly HoverValue[];
}

/**
 * The DSL statement each fact comes from: the default formatter's label (dsl has no texts). The
 * physical name is the display names' path, the meaning the mapped field's `description`.
 */
const FACT_STATEMENT: Readonly<Record<HoverFactName, string>> = {
  unit: "unit",
  aggregation: "aggregation",
  tool: "system",
  measures: "measures",
  type: "type",
  keyField: "key",
  references: "references",
  leading: "leading",
  origin: "origin",
  physicalName: "name",
  system: "system",
  dialect: "dialect",
  holds: "holds",
  loadsFrom: "loadsFrom",
  dbt: "dbt",
  keyColumn: "key",
  surrogate: "surrogate",
  datatype: "datatype",
  maps: "maps",
  meaning: "description",
  history: "history",
  expects: "expects",
  avoids: "avoids",
  documentKind: "kind",
  text: "file",
  describes: "describes",
};

/** Renders a declaration's hover as Markdown, e.g. with `hoverMarkdown` and i18n labels. */
export type HoverFormatter = (info: DeclarationInfo) => string;

/** The words `hoverMarkdown` puts before its lines; the worker passes them in the UI language. */
export interface HoverLabels {
  readonly key: string;
  readonly owner: string;
  readonly file: string;
  /** The words before the kind's facts (`ui:editor.hover.facts.<name>`). */
  readonly facts: Readonly<Record<HoverFactName, string>>;
  /** Renders a declaration keyword, e.g. `system` as "System"; default: the keyword as code. */
  readonly kind?: (keyword: string) => string;
}

/**
 * The hover Markdown of a declaration: the display name in bold with its kind, the description,
 * then the kind's facts, key, owner and file, one per line. Without `labels` the lines carry no
 * words (dsl has no texts), which is the default formatter of `createC4visualLspServices`; a fact
 * is then named by its DSL statement (`` `aggregation` `sum` ``). Free text (names, description,
 * a unit literal, file) is escaped.
 */
export function hoverMarkdown(info: DeclarationInfo, labels?: HoverLabels): string {
  const kind =
    labels?.kind === undefined ? code(info.kind) : escapeMarkdown(labels.kind(info.kind));
  const line = (label: string | undefined, value: string): string =>
    label === undefined ? value : `${escapeMarkdown(label)}: ${value}`;
  const owner =
    info.owner === undefined
      ? []
      : [
          line(
            labels?.owner,
            info.owner.name === undefined
              ? code(info.owner.key)
              : `${escapeMarkdown(info.owner.name)} ${code(info.owner.key)}`,
          ),
        ];
  const kindFacts = (info.facts ?? []).map((fact) => {
    const values = fact.values.map(valueMarkdown).join(", ");
    const label =
      labels === undefined
        ? code(FACT_STATEMENT[fact.name])
        : escapeMarkdown(labels.facts[fact.name]);
    if (values === "") return label;
    return labels === undefined ? `${label} ${values}` : `${label}: ${values}`;
  });
  const facts = [
    ...kindFacts,
    line(labels?.key, code(info.key)),
    ...owner,
    line(labels?.file, escapeMarkdown(info.file)),
  ];
  return [
    `**${escapeMarkdown(info.name)}** ${kind}`,
    ...(info.description === undefined ? [] : [escapeMarkdown(info.description)]),
    facts.join("  \n"),
  ].join("\n\n");
}

/**
 * Escapes CommonMark: a backslash before every ASCII punctuation character that Markdown could
 * read as syntax, and hard line breaks for the text's own line breaks.
 */
export function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!<>|~&]/g, "\\$&").replace(/\r?\n/g, "  \n");
}

/**
 * A code span. Keys hold no backticks; a physical name or a datatype is free text and may, so its
 * span is fenced by one backtick more than its longest run, with a space inside (CommonMark).
 * Every line terminator becomes a space: a line break could end the span's paragraph, and the
 * text after it would be read as Markdown.
 */
function code(free: string): string {
  const text = free.replace(LINE_TERMINATOR, " ");
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  if (longest === 0) return `\`${text}\``;
  const fence = "`".repeat(longest + 1);
  return `${fence} ${text} ${fence}`;
}

/** `\r\n` as one, and every other line terminator of CommonMark and JavaScript. */
const LINE_TERMINATOR = /\r\n|[\n\r\u2028\u2029]/g;

/** A fact's value: free text escaped, a DSL value as code, a declaration as an owner is. */
function valueMarkdown(value: HoverValue): string {
  if ("text" in value) return escapeMarkdown(value.text);
  if ("code" in value) return code(value.code);
  return value.name === undefined
    ? code(value.key)
    : `${escapeMarkdown(value.name)} ${code(value.key)}`;
}

/**
 * The facts of a keyed declaration, or `undefined` for other nodes (steps and lanes carry BPMN
 * ids, not keys, and get no hover).
 */
export function declarationInfo(
  node: AstNode,
  indexManager: IndexManager,
): DeclarationInfo | undefined {
  const key = elementKeyOf(node);
  const kind = declarationKeyword(node);
  if (key === undefined || kind === undefined || !isKeyedDeclaration(node)) return undefined;
  const description = "statements" in node ? firstDescription(node.statements) : undefined;
  const owner = ownerOf(node, indexManager);
  const facts = kindFacts(node, indexManager);
  return {
    name: displayNameOf(node, indexManager) ?? node.name,
    kind,
    key,
    ...(owner === undefined ? {} : { owner }),
    ...(description === undefined ? {} : { description }),
    ...(facts.length === 0 ? {} : { facts }),
    file: documentFile(AstUtils.getDocument(node)),
  };
}

/**
 * The facts of a measure (unit, aggregation), a report (tool, KPIs) or a field (type, key flag,
 * reference, the leading systems of its group or the origin of its transaction data), in
 * `HOVER_FACT_NAMES` order, each from its first statement (the KPIs from every `measures`);
 * a fact without a value is left out. Schemas, tables and columns: `physicalFacts`. A value
 * stream's or a stage's own target (spec 1.4): `expects` and `avoids`, categories then systems,
 * from every line.
 */
function kindFacts(node: AstNode, indexManager: IndexManager): HoverFact[] {
  const facts: HoverFact[] = [];
  const add = (name: HoverFactName, values: readonly HoverValue[]): void => {
    if (values.length > 0) facts.push({ name, values });
  };
  const declarations = (references: readonly (Reference | undefined)[]) =>
    declarationValues(references, indexManager);
  if (ast.isMeasure(node)) {
    const unit = node.statements.find(ast.isUnitStatement);
    if (unit !== undefined) add("unit", unitValues(unit.value, unit.path?.$cstNode?.text));
    const aggregation = node.statements.find(ast.isAggregationStatement)?.value;
    if (typeof aggregation === "string") add("aggregation", [{ code: aggregation }]);
  } else if (ast.isReport(node)) {
    add("tool", declarations([node.statements.find(ast.isSystemStatement)?.target]));
    add(
      "measures",
      declarations(
        node.statements.filter(ast.isMeasuresStatement).flatMap((statement) => statement.targets),
      ),
    );
  } else if (ast.isDataField(node)) {
    const type = node.statements.find(ast.isTypeStatement)?.value;
    if (typeof type === "string") add("type", [{ code: type }]);
    if (node.statements.some(ast.isFieldKeyStatement)) facts.push({ name: "keyField", values: [] });
    add("references", declarations([node.statements.find(ast.isReferencesStatement)?.target]));
    const record = node.$container;
    if (ast.isTransactionData(record)) {
      add("origin", declarations([record.statements.find(ast.isOriginStatement)?.target]));
    } else {
      // The field's group, or the implicit group of a masterData without groups.
      add(
        "leading",
        declarations(
          (record.statements as readonly AstNode[])
            .filter(ast.isLeadingStatement)
            .map((statement) => statement.target),
        ),
      );
    }
  } else if (ast.isSchema(node) || ast.isTable(node) || ast.isColumn(node)) {
    facts.push(...physicalFacts(node, indexManager));
  } else if (ast.isValueStream(node) || ast.isStage(node)) {
    // The target (spec 1.4): the categories as written, then the systems, of every line.
    const statements = node.statements as readonly AstNode[];
    const target = (
      name: "expects" | "avoids",
      lines: readonly (ast.ExpectsStatement | ast.AvoidsStatement)[],
    ): void =>
      add(name, [
        ...lines.flatMap((line) =>
          line.values.filter((value) => value !== "").map((value) => ({ code: value })),
        ),
        ...declarations(lines.flatMap((line) => line.targets)),
      ]);
    target("expects", statements.filter(ast.isExpectsStatement));
    target("avoids", statements.filter(ast.isAvoidsStatement));
  }
  if (ast.isDocument(node)) {
    // Spec 1.6: its kind, where its text is, and what it describes (a step as written).
    const kind = node.statements.find(ast.isKindStatement)?.value;
    if (typeof kind === "string") add("documentKind", [{ code: kind }]);
    const text =
      node.statements.find(ast.isFileStatement)?.value ??
      node.statements.find(ast.isUrlStatement)?.value;
    if (typeof text === "string") add("text", [{ text }]);
    add(
      "describes",
      declarations(
        node.statements.flatMap((line) =>
          ast.isDescribesStatement(line) || ast.isDescribesInterfaceStatement(line)
            ? [line.target]
            : [],
        ),
      ),
    );
  }
  return facts;
}

/**
 * The facts of a schema, a table or a column (spec 1.2), in this order: the physical name
 * (`physicalName`); a schema's `system` and the `dialect` in effect (its own, else the one its
 * container's `technology` names, as `schemaDialect` in the model); a table's `holds` (the data,
 * then `site` or `legalEntity` as written), `loadsFrom` (every statement's tables, each once) and
 * `dbt` model; a column's `keyColumn` and `surrogate` flags, `datatype`, the field its `maps` path
 * ends at with that field's `description` as its `meaning`, the column its `references` names and
 * its `history` role. Each from its first statement, except `holds` and `loadsFrom`.
 */
function physicalFacts(
  node: ast.Schema | ast.Table | ast.Column,
  indexManager: IndexManager,
): HoverFact[] {
  const facts: HoverFact[] = [];
  const add = (name: HoverFactName, values: readonly HoverValue[]): void => {
    if (values.length > 0) facts.push({ name, values });
  };
  const declarations = (references: readonly (Reference | undefined)[]) =>
    declarationValues(references, indexManager);
  const name = physicalName(node);
  if (name !== undefined) add("physicalName", [{ code: name }]);
  if (ast.isSchema(node)) {
    const system = node.statements.find(ast.isSystemStatement)?.target;
    add("system", declarations([system]));
    const dialect = schemaDialectOf(node, system?.ref);
    if (dialect !== undefined) add("dialect", [{ code: dialect }]);
  } else if (ast.isTable(node)) {
    const holds = node.statements.filter(ast.isHoldsStatement);
    add("holds", [
      ...declarations(holds.flatMap((statement) => statement.targets)),
      ...holds.flatMap((statement) => statement.org.map((org) => ({ code: org }))),
    ]);
    add(
      "loadsFrom",
      declarations(
        node.statements.filter(ast.isLoadsFromStatement).flatMap((statement) => statement.targets),
      ),
    );
    const dbt = node.statements.find(ast.isDbtStatement)?.value;
    if (typeof dbt === "string") add("dbt", [{ code: dbt }]);
  } else {
    if (node.statements.some(ast.isColumnKeyStatement)) {
      facts.push({ name: "keyColumn", values: [] });
    }
    if (node.statements.some(ast.isSurrogateStatement)) {
      facts.push({ name: "surrogate", values: [] });
    }
    const datatype = node.statements.find(ast.isDatatypeStatement)?.value;
    if (typeof datatype === "string") add("datatype", [{ code: datatype }]);
    const end = mappedField(node.statements.find(ast.isMapsStatement)?.path);
    add("maps", declarations([end]));
    const field = end?.ref;
    const meaning =
      field !== undefined && ast.isDataField(field)
        ? firstDescription(field.statements)
        : undefined;
    if (meaning !== undefined) add("meaning", [{ text: meaning }]);
    add(
      "references",
      declarations([node.statements.find(ast.isColumnReferencesStatement)?.target]),
    );
    const history = node.statements.find(ast.isHistoryStatement)?.value;
    if (typeof history === "string") add("history", [{ code: history }]);
  }
  return facts;
}

/**
 * The physical name of a schema, table or column: the display names from the schema down, after
 * the schema's `database` when it states one (`ERPDB.dbo.RECHNUNGSKOPF.RECHNUNG_NR`).
 * `undefined` while a display name is missing (an unfinished declaration).
 */
function physicalName(node: ast.Schema | ast.Table | ast.Column): string | undefined {
  const chain: readonly (ast.Schema | ast.Table | ast.Column)[] = ast.isColumn(node)
    ? [node.$container.$container, node.$container, node]
    : ast.isTable(node)
      ? [node.$container, node]
      : [node];
  const names = chain.map((part) => part.displayName);
  if (!names.every((name) => typeof name === "string")) return undefined;
  const schema = chain[0];
  const database =
    schema !== undefined && ast.isSchema(schema)
      ? schema.statements.find(ast.isDatabaseStatement)?.value
      : undefined;
  return [...(typeof database === "string" ? [database] : []), ...names].join(".");
}

/**
 * The dialect in effect for a schema (ADR-0042 §9, `schemaDialect` in the model): its own
 * `dialect` when it is one of `SQL_DIALECTS`, else the one the `technology` of the container its
 * `system` names gives.
 */
function schemaDialectOf(schema: ast.Schema, system: AstNode | undefined): string | undefined {
  const own = schema.statements.find(ast.isDialectStatement)?.value;
  const dialects: readonly string[] = SQL_DIALECTS;
  if (typeof own === "string" && dialects.includes(own)) return own;
  if (system === undefined || !ast.isContainer(system)) return undefined;
  const technology = system.statements.find(ast.isTechnologyStatement)?.value;
  return dialectOfTechnology(typeof technology === "string" ? technology : undefined);
}

/**
 * The reference to the field a `maps` path ends at: its last `->` hop, else its start when that
 * names a field (a `<line>.<header>` start names no field). A path the parser recovered without
 * its start (`maps ->`, the field not typed yet) names none.
 */
function mappedField(path: ast.FieldPath | undefined): Reference | undefined {
  if (path === undefined) return undefined;
  const last = path.hops[path.hops.length - 1];
  if (last !== undefined) return last.target;
  const start = path.start?.ref;
  return start !== undefined && ast.isDataField(start) ? path.start : undefined;
}

/** A literal unit as text, a path unit as written (whitespace collapsed). */
function unitValues(literal: string | undefined, path: string | undefined): HoverValue[] {
  if (typeof literal === "string") return [{ text: literal }];
  return path === undefined ? [] : [{ code: path.replace(/\s+/g, " ").trim() }];
}

/** The declarations of the resolved references by key and display name, each once, in order. */
function declarationValues(
  references: readonly (Reference | undefined)[],
  indexManager: IndexManager,
): HoverValue[] {
  const values: HoverValue[] = [];
  const seen = new Set<string>();
  for (const reference of references) {
    const target = reference?.ref;
    const key = reference === undefined ? undefined : referenceKey(reference);
    if (target === undefined || key === undefined || seen.has(key)) continue;
    seen.add(key);
    const name = displayNameOf(target, indexManager);
    values.push(name === undefined ? { key } : { key, name });
  }
  return values;
}

function firstDescription(statements: readonly AstNode[]): string | undefined {
  const value = statements.find(ast.isDescriptionStatement)?.value;
  return typeof value === "string" ? value : undefined;
}

/**
 * The model's `owner` (`ownerOf` in the model builder), with the department's display name; of a
 * measure, a report or a document its declaring department (the model's `department`).
 */
function ownerOf(node: AstNode, indexManager: IndexManager): DeclarationInfo["owner"] {
  if (ast.isMeasure(node) || ast.isReport(node) || ast.isDocument(node)) {
    const block = node.$container;
    if (!ast.isDepartment(block) || !isIdentifier(block.name)) return undefined;
    const key: ElementKey = `org:${block.name}`;
    const name = departmentName(block.name, indexManager);
    return name === undefined ? { key } : { key, name };
  }
  if (!ast.isSystem(node) && !ast.isMasterData(node) && !ast.isInterface(node)) return undefined;
  // Error recovery leaves the reference of a lone `owner` out: the model then falls back to the
  // scoping department too (`firstKey`).
  const reference = node.statements.find(ast.isOwnerStatement)?.target;
  if (reference !== undefined) {
    const target = reference.ref;
    const key = referenceKey(reference);
    if (target !== undefined && key !== undefined) {
      const name = displayNameOf(target, indexManager);
      return name === undefined ? { key } : { key, name };
    }
    const text = reference.$refText.replace(/\s+/g, "");
    return PATH.test(text) ? { key: `org:${text}` } : undefined;
  }
  const department = scopingDepartment(node);
  if (department === undefined || !isIdentifier(department.name)) return undefined;
  const name = departmentName(department.name, indexManager);
  const key: ElementKey = `org:${department.name}`;
  return name === undefined ? { key } : { key, name };
}

/** A dot path of identifiers (spec §2), as reference text (as in the model builder). */
const PATH = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

/**
 * The display name of department `id`: of its first block in path order that has one (the
 * declaration; contributions have none).
 */
function departmentName(id: string, indexManager: IndexManager): string | undefined {
  return indexManager
    .allElements("Department")
    .filter((description) => description.name === id)
    .toArray()
    .sort(
      (a, b) =>
        compareStrings(a.documentUri.path, b.documentUri.path) ||
        (a.selectionSegment?.offset ?? 0) - (b.selectionSegment?.offset ?? 0),
    )
    .map((description) =>
      description.node === undefined ? undefined : ownDisplayName(description.node),
    )
    .find((name) => name !== undefined);
}

/**
 * The display name of a declaration; of a department, the one of its declaring block
 * (`departmentName`), so a contribution is named like the department it adds to.
 */
export function displayNameOf(node: AstNode, indexManager: IndexManager): string | undefined {
  return ast.isDepartment(node) && isIdentifier(node.name)
    ? departmentName(node.name, indexManager)
    : ownDisplayName(node);
}

function ownDisplayName(node: AstNode): string | undefined {
  return "displayName" in node && typeof node.displayName === "string"
    ? node.displayName
    : undefined;
}

function documentFile(document: LangiumDocument): string {
  return workspaceFilePath(document.uri) ?? document.uri.toString();
}

/**
 * Hover on a declaration's identifier or on a reference (per dot-path segment, through
 * `C4visualReferences`): the declaration's facts (`declarationInfo`) rendered by the injected
 * formatter. Nothing for BPMN ids (steps, lanes), keywords and unresolved references.
 */
export class C4visualHoverProvider extends AstNodeHoverProvider {
  readonly #indexManager: IndexManager;
  readonly #format: HoverFormatter;

  constructor(services: C4visualLspServices, format: HoverFormatter) {
    super(services);
    this.#indexManager = services.shared.workspace.IndexManager;
    this.#format = format;
  }

  protected override getAstNodeHoverContent(node: AstNode): string | undefined {
    const info = declarationInfo(node, this.#indexManager);
    return info === undefined ? undefined : this.#format(info);
  }
}
