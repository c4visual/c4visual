// The schema operations (ADR-0022 update 2026-11-29, ADR-0042): physical
// schemas, their tables and columns, written by Experts and admins ("IT only": a schema lives
// only in `catalog/`, ADR-0042 §1). `addSchema` declares a schema in its catalog file,
// `addTable` a table with its columns, `addColumn` a column; the three setters change one
// statement each from a closed list (`SCHEMA_FIELDS`, `TABLE_FIELDS`, `COLUMN_FIELDS`). Every
// reference (`system`, `holds`, `loadsFrom`, `references`, each segment of `maps`) is written
// with `referenceText` (invariant 3); a physical name is the quoted display name, as given.

import {
  type AddColumn,
  type AddSchema,
  type AddTable,
  COLUMN_FIELDS,
  type DataPath,
  type EditFailure,
  type ElementKey,
  HISTORY_ROLES,
  type NewColumn,
  parseElementKey,
  SCHEMA_FIELDS,
  type SchemaKey,
  type SetColumnField,
  type SetSchemaField,
  type SetTableField,
  SQL_DIALECTS,
  TABLE_FIELDS,
  TABLE_KINDS,
  type TableHolding,
} from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { compareStrings, isIdentifier, referenceKey, scopingDepartment } from "../../names.js";
import {
  type ReferencePosition,
  SCHEMA_SYSTEM,
  statementPosition,
} from "../../reference-positions.js";
import { type DeclarationMatch, findDeclaration, statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import { type InsertAnchor, insertStatement, removeNodes, replaceValue } from "../primitives.js";
import type { ReferenceType } from "../reference-text.js";
import { reservedWords } from "../rename.js";
import { blockSnippet, type Snippet } from "../snippet.js";
import { sourceTextOf, spanOf } from "../source-text.js";
import { suggestId } from "../suggest-id.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import { type CatalogPlace, catalogInsertion, newId } from "./add-catalog.js";
import { descriptionLine } from "./add-local.js";
import { isCatalogFile } from "./catalog-file.js";
import { pathReferenceText, samePath, writtenPath } from "./field-path.js";
import { anchorIn, type Guard } from "./kpi.js";
import { listEdits, repeatedEdits, scalar } from "./metadata.js";
import { checkedReference } from "./reference.js";
import { lineEdits } from "./set-measure-field.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/** The order the example writes a schema's statements in (spec 1.2), before its tables. */
const SCHEMA_ORDER: readonly Guard[] = [
  ast.isDescriptionStatement,
  ast.isSystemStatement,
  ast.isDatabaseStatement,
  ast.isLandingStatement,
  ast.isDialectStatement,
  ast.isCaveatStatement,
  ast.isTagsStatement,
  ast.isUrlStatement,
  ast.isPropertiesStatement,
];

/** The order a table's statements go in (the example's), before its columns. */
const TABLE_ORDER: readonly Guard[] = [
  ast.isDescriptionStatement,
  ast.isHoldsStatement,
  ast.isKindStatement,
  ast.isLoadsFromStatement,
  ast.isDbtStatement,
  ast.isCaveatStatement,
  ast.isTagsStatement,
  ast.isUrlStatement,
  ast.isPropertiesStatement,
];

/**
 * The order the example writes a column's statements in (`key  surrogate  datatype "INT"`,
 * `references … maps …`, `datatype "DATE"  history from`, a `caveat` last).
 */
const COLUMN_ORDER: readonly Guard[] = [
  ast.isDescriptionStatement,
  ast.isColumnKeyStatement,
  ast.isSurrogateStatement,
  ast.isColumnReferencesStatement,
  ast.isDatatypeStatement,
  ast.isMapsStatement,
  ast.isHistoryStatement,
  ast.isCaveatStatement,
  ast.isTagsStatement,
  ast.isUrlStatement,
  ast.isPropertiesStatement,
];

/** The separator between the statements of a one-line column (the example's two spaces). */
const ONE_LINE_SEPARATOR = "  ";

// ── addSchema ───────────────────────────────────────────────────────────────────────────────

/**
 * Declares `schema <id> "<name>" { … }` (spec 1.2, ADR-0042 §1) with `description`, `system`,
 * `database`, `landing`, `dialect` and one `caveat` per item in the example's order, in
 * `operation.file`, else in `catalog/schemas/<system>.c4v` (the system's top-level id: the
 * example's `catalog/schemas/erp.c4v` for `erp.db`, a choice, not a rule), beside its id
 * neighbour among the file's schemas (`catalogDeclarationEdits`), at the end of a file without
 * one; a missing file is created. A `file` that is no `catalog/**\/*.c4v` path fails with
 * `not_found` (`{ file }`).
 *
 * The id is `operation.id`, else `suggestId` of the system's top-level id and the name
 * (`erp_dbo`, prefix `schema`); taken are the schema ids (`id_taken`, `invalid_id` as for
 * `addSystem`). `system` must be a system or container (`SCHEMA_SYSTEM`; `not_found`,
 * `wrong_kind` `{ element }`) of the catalog (`depends_on_local` `{ element, local }`: a schema
 * is never `local`), `dialect` one of `SQL_DIALECTS` (`wrong_kind` `{ dialect }`). Two blocks
 * for the same system, database and schema (C4V-SRC-014) are the gate's. Not idempotent.
 */
export function planAddSchema(linked: Workspace, operation: AddSchema): PlanResult {
  if (operation.file !== undefined && !isCatalogFile(operation.file)) {
    return editFailure("not_found", { file: operation.file });
  }
  const system = parseElementKey(operation.system);
  if (system === undefined || system.namespace !== "element") {
    return editFailure("wrong_kind", { element: operation.system });
  }
  const top = system.segments[0] ?? "";
  const file = operation.file ?? `catalog/schemas/${top}.c4v`;
  const root = linked.files.find((candidate) => candidate.file === file)?.ast;
  const place: CatalogPlace = { file, root, site: root ?? linked.files[0]?.ast };
  const id = newId(
    linked,
    "schema",
    { id: operation.id, name: `${top} ${operation.name}` },
    "schema",
  );
  if (isEditFailure(id)) return id;
  const declaring = `schema:${id}` as const;
  if (place.site === undefined) return editFailure("not_found", { element: operation.system });

  const body: Snippet[] = [];
  const description = descriptionLine(operation.description);
  if (description !== undefined) body.push(description);
  const systemText = catalogReference(
    linked,
    { node: place.site, type: "ArchitectureElement" },
    operation.system,
    SCHEMA_SYSTEM,
    declaring,
  );
  if (isEditFailure(systemText)) return systemText;
  body.push(`system ${systemText}`);
  if (operation.database !== undefined) {
    body.push(`database ${stringLiteral(operation.database)}`);
  }
  if (operation.landing !== undefined) body.push(landingLine(operation.landing));
  if (operation.dialect !== undefined) {
    const dialect = closedValue("dialect", operation.dialect, SQL_DIALECTS);
    if (isEditFailure(dialect)) return dialect;
    body.push(`dialect ${dialect}`);
  }
  for (const caveat of unique(operation.caveats)) body.push(`caveat ${stringLiteral(caveat)}`);

  return catalogInsertion(
    place,
    { type: "Schema", id },
    blockSnippet(`schema ${id} ${stringLiteral(operation.name)} {`, body),
  );
}

// ── addTable, addColumn ─────────────────────────────────────────────────────────────────────

/**
 * Declares `table <id> "<name>"` in the schema `operation.schema`, **with its columns** (ADR-0022
 * update 2026-11-29: a new table with its columns is one operation): brace-less without
 * statements and columns, else a block with `description`, one `holds` per item, `kind`,
 * `loadsFrom`, `dbt`, one `caveat` per item, then the columns in the given order (each as
 * `addColumn` writes it). It goes beside its id neighbour among the schema's tables (after the
 * one with the greatest smaller id, else before the one with the smallest, as declarations are
 * placed), else after the schema's statements; the table's place never moves another line.
 *
 * Ids: `operation.id`, else `suggestId(name)` (prefix `table`), unique among the schema's tables;
 * a column's likewise among the table's columns (prefix `column`). References are written from
 * the schema with `referenceText` and checked against spec §16 (`holds` data, `loadsFrom`
 * tables, `references` a column; `not_found`, `wrong_kind` `{ element }`) and against the catalog
 * (`depends_on_local`); a `maps` path as `setMeasureField`'s `time` (`pathReferenceText`).
 * Refusals: `not_found` (`{ element }`) for a schema that is not declared in a catalog file,
 * `wrong_kind` (`{ kind }`, `{ history }`) for a value outside its closed set. What a schema's
 * rules check (C4V-SRC-002, -008, -013, -017, -019 …) is the gate's. Not idempotent.
 */
export function planAddTable(linked: Workspace, operation: AddTable): PlanResult {
  const match = catalogDeclaration(linked, operation.schema, ast.isSchema);
  if (isEditFailure(match)) return match;
  const schema = match.node;
  const id = childId(
    operation.id,
    operation.name,
    schema.tables.map((table) => table.name),
    "table",
    (taken) => `${operation.schema}.${taken}`,
  );
  if (isEditFailure(id)) return id;
  const declaring = `${operation.schema}.${id}` as SchemaKey;

  const body: Snippet[] = [];
  const description = descriptionLine(operation.description);
  if (description !== undefined) body.push(description);
  for (const holding of unique(operation.holds)) {
    const text = holdingText(linked, schema, holding, declaring);
    if (isEditFailure(text)) return text;
    body.push(`holds ${text}`);
  }
  if (operation.kind !== undefined) {
    const kind = closedValue("kind", operation.kind, TABLE_KINDS);
    if (isEditFailure(kind)) return kind;
    body.push(`kind ${kind}`);
  }
  const loads = references(linked, schema, operation.loadsFrom ?? [], LOADS_FROM, declaring);
  if (isEditFailure(loads)) return loads;
  if (loads.length > 0) body.push(`loadsFrom ${loads.join(", ")}`);
  if (operation.dbt !== undefined) body.push(`dbt ${stringLiteral(operation.dbt)}`);
  for (const caveat of unique(operation.caveats)) body.push(`caveat ${stringLiteral(caveat)}`);
  const taken: string[] = [];
  for (const column of operation.columns ?? []) {
    const columnId = childId(column.id, column.name, taken, "column", (name) => {
      return `${declaring}.${name}`;
    });
    if (isEditFailure(columnId)) return columnId;
    taken.push(columnId);
    const snippet = columnSnippet(linked, schema, column, columnId, declaring);
    if (isEditFailure(snippet)) return snippet;
    body.push(snippet);
  }

  const header = `table ${id} ${stringLiteral(operation.name)}`;
  const snippet = body.length === 0 ? header : blockSnippet(`${header} {`, body);
  const edits = insertStatement(schema, snippet, tableAnchor(schema, id), {
    multilineBlock: true,
  });
  return createWorkspaceEdit({ files: [{ file: match.file, edits }] });
}

/**
 * Declares `column <id> "<name>"` in the table `operation.table`, after its last column, else
 * after its statements (a brace-less table gets a block). One line in the example's order
 * (`column nummer "RECHNUNG_NR" { key  datatype "NVARCHAR(10)"  maps rechnung.nummer }`,
 * brace-less without statements), a block when it has a `description` or a `caveat`. Ids,
 * references and refusals as for the columns of `addTable`; `not_found` (`{ element }`) for a
 * table that is not declared in a catalog file. Not idempotent.
 */
export function planAddColumn(linked: Workspace, operation: AddColumn): PlanResult {
  const match = catalogDeclaration(linked, operation.table, ast.isTable);
  if (isEditFailure(match)) return match;
  const table = match.node;
  const id = childId(
    operation.id,
    operation.name,
    table.columns.map((column) => column.name),
    "column",
    (taken) => `${operation.table}.${taken}`,
  );
  if (isEditFailure(id)) return id;
  const snippet = columnSnippet(linked, table, operation, id, `${operation.table}.${id}`);
  if (isEditFailure(snippet)) return snippet;
  const last = table.columns.at(-1);
  const edits = insertStatement(table, snippet, last === undefined ? "end" : { after: last }, {
    multilineBlock: true,
  });
  return createWorkspaceEdit({ files: [{ file: match.file, edits }] });
}

/** The text of a new column: one line, or a block with a `description` or `caveat`. */
function columnSnippet(
  linked: Workspace,
  site: AstNode,
  column: NewColumn,
  id: string,
  declaring: string,
): Snippet | EditFailure {
  const parts: string[] = [];
  if (column.key === true) parts.push("key");
  if (column.surrogate === true) parts.push("surrogate");
  if (column.references !== undefined) {
    const text = catalogReference(
      linked,
      { node: site, type: "PhysicalElement" },
      column.references,
      REFERENCES,
      declaring as SchemaKey,
    );
    if (isEditFailure(text)) return text;
    parts.push(`references ${text}`);
  }
  if (column.datatype !== undefined) parts.push(`datatype ${stringLiteral(column.datatype)}`);
  if (column.maps !== undefined) {
    const text = mapsText(linked, site, column.maps, declaring as SchemaKey);
    if (isEditFailure(text)) return text;
    parts.push(`maps ${text}`);
  }
  if (column.history !== undefined) {
    const history = closedValue("history", column.history, HISTORY_ROLES);
    if (isEditFailure(history)) return history;
    parts.push(`history ${history}`);
  }
  const header = `column ${id} ${stringLiteral(column.name)}`;
  const description = descriptionLine(column.description);
  const caveats = unique(column.caveats).map((caveat) => `caveat ${stringLiteral(caveat)}`);
  if (description === undefined && caveats.length === 0) {
    return parts.length === 0 ? header : `${header} { ${parts.join(ONE_LINE_SEPARATOR)} }`;
  }
  return blockSnippet(`${header} {`, [
    ...(description === undefined ? [] : [description]),
    ...parts,
    ...caveats,
  ]);
}

/**
 * Where a new table goes in its schema: after the table with the greatest smaller id, else before
 * the one with the smallest id (`compareStrings`, ties by position), else after the schema's
 * last child.
 */
function tableAnchor(schema: ast.Schema, id: string): InsertAnchor {
  const tables = schema.tables
    .filter((table) => table.$cstNode !== undefined)
    .sort((a, b) => compareStrings(a.name, b.name) || spanOf(a).start - spanOf(b).start);
  const after = tables.filter((table) => compareStrings(table.name, id) < 0).at(-1);
  if (after !== undefined) return { after };
  const before = tables[0];
  return before === undefined ? "end" : { before };
}

/**
 * The id of a new table or column: `given` if it is an identifier, no reserved word and free
 * among `siblings` (else `invalid_id` or `id_taken` with `element`, the key that has it, and a
 * `suggestion`), without one `suggestId(name)`.
 */
function childId(
  given: string | undefined,
  name: string,
  siblings: readonly string[],
  prefix: "table" | "column",
  keyOf: (id: string) => string,
): string | EditFailure {
  const taken = new Set(siblings);
  const isTaken = (candidate: string) => taken.has(candidate);
  const id = given ?? suggestId(name, isTaken, prefix);
  const invalid = !isIdentifier(id) || reservedWords().has(id);
  if (!invalid && !isTaken(id)) return id;
  return editFailure(invalid ? "invalid_id" : "id_taken", {
    id,
    ...(invalid ? {} : { element: keyOf(id) }),
    suggestion: suggestId(id, isTaken, prefix),
  });
}

// ── setSchemaField, setTableField, setColumnField ───────────────────────────────────────────

/**
 * Sets the one field of `operation` (`SCHEMA_FIELDS`) on a catalog schema: `database`,
 * `landing` and `dialect` replace the value of the field's first statement or insert one in the
 * example's order (`description`, `system`, `database`, `landing`, `dialect`, `caveat`), before
 * the schema's tables; `caveats` is one statement per item (kept ones keep their text). `null`
 * and the empty list remove every statement of the field; the same value is no edit.
 * Refusals: `not_found` (`{ element }`) for a schema that is not declared in a catalog file,
 * `wrong_kind` (`{ element, fields }`) for none or several fields, (`{ dialect }`) for a
 * dialect outside `SQL_DIALECTS`. Idempotent.
 */
export function planSetSchemaField(linked: Workspace, operation: SetSchemaField): PlanResult {
  const match = catalogDeclaration(linked, operation.schema, ast.isSchema);
  if (isEditFailure(match)) return match;
  const field = onlyField(operation, SCHEMA_FIELDS, operation.schema);
  if (isEditFailure(field)) return field;
  const node = match.node;
  const anchor = (guard: Guard) => anchorIn(node, SCHEMA_ORDER, guard);
  let edits: TextEdit[] | EditFailure;
  switch (field) {
    case "database": {
      const statements = statementsOf(node, ast.isDatabaseStatement);
      const value = operation.database ?? null;
      edits = scalar(
        node,
        statements,
        "value",
        value === null ? null : stringLiteral(value),
        "database",
        statements[0]?.value === value,
        anchor(ast.isDatabaseStatement),
      );
      break;
    }
    case "landing": {
      const statements = statementsOf(node, ast.isLandingStatement);
      const landing = operation.landing ?? null;
      const [first] = statements;
      if (landing === null) edits = removeNodes(statements);
      else if (first === undefined) {
        edits = insertStatement(node, landingLine(landing), anchor(ast.isLandingStatement));
      } else {
        edits = [
          ...(first.database === landing.database
            ? []
            : replaceValue(first, "database", stringLiteral(landing.database))),
          ...(first.schema === landing.schema
            ? []
            : replaceValue(first, "schema", stringLiteral(landing.schema))),
        ];
      }
      break;
    }
    case "dialect": {
      const value = operation.dialect ?? null;
      const checked = value === null ? null : closedValue("dialect", value, SQL_DIALECTS);
      if (isEditFailure(checked)) return checked;
      const statements = statementsOf(node, ast.isDialectStatement);
      edits = scalar(
        node,
        statements,
        "value",
        checked,
        "dialect",
        statements[0]?.value === value,
        anchor(ast.isDialectStatement),
      );
      break;
    }
    case "caveats":
      edits = caveatEdits(node, operation.caveats, anchor(ast.isCaveatStatement));
      break;
  }
  return edited(match, edits);
}

/**
 * Sets the one field of `operation` (`TABLE_FIELDS`) on a table of a catalog schema, with
 * `setSchemaField`'s rules in the order `description`, `holds`, `kind`, `loadsFrom`, `dbt`,
 * `caveat`, before the table's columns. `holds` is one statement per item: a statement whose
 * data (or org dimension) the list holds stays as written, the others go, new ones follow the
 * last kept one. `loadsFrom` replaces the list in its first statement (kept items keep their
 * spelling) and removes the others. References as for `addTable`; refusals as `setSchemaField`,
 * and (`{ kind }`) for a kind outside `TABLE_KINDS`. Idempotent.
 */
export function planSetTableField(linked: Workspace, operation: SetTableField): PlanResult {
  const match = catalogDeclaration(linked, operation.table, ast.isTable);
  if (isEditFailure(match)) return match;
  const field = onlyField(operation, TABLE_FIELDS, operation.table);
  if (isEditFailure(field)) return field;
  const node = match.node;
  const anchor = (guard: Guard) => anchorIn(node, TABLE_ORDER, guard);
  let edits: TextEdit[] | EditFailure;
  switch (field) {
    case "holds":
      edits = lineEdits(
        node,
        statementsOf(node, ast.isHoldsStatement),
        unique(operation.holds),
        heldBy,
        (holding) => holding,
        (holding) => {
          const text = holdingText(linked, node, holding, operation.table);
          return isEditFailure(text) ? text : `holds ${text}`;
        },
        anchor(ast.isHoldsStatement),
      );
      break;
    case "loadsFrom": {
      const keys = unique(operation.loadsFrom);
      const texts = references(linked, node, keys, LOADS_FROM, operation.table);
      if (isEditFailure(texts)) return texts;
      edits = listEdits(
        node,
        statementsOf(node, ast.isLoadsFromStatement),
        keys,
        texts,
        "loadsFrom",
        anchor(ast.isLoadsFromStatement),
      );
      break;
    }
    case "dbt": {
      const statements = statementsOf(node, ast.isDbtStatement);
      const value = operation.dbt ?? null;
      edits = scalar(
        node,
        statements,
        "value",
        value === null ? null : stringLiteral(value),
        "dbt",
        statements[0]?.value === value,
        anchor(ast.isDbtStatement),
      );
      break;
    }
    case "kind": {
      const value = operation.kind ?? null;
      const checked = value === null ? null : closedValue("kind", value, TABLE_KINDS);
      if (isEditFailure(checked)) return checked;
      const statements = statementsOf(node, ast.isKindStatement);
      edits = scalar(
        node,
        statements,
        "value",
        checked,
        "kind",
        statements[0]?.value === value,
        anchor(ast.isKindStatement),
      );
      break;
    }
    case "caveats":
      edits = caveatEdits(node, operation.caveats, anchor(ast.isCaveatStatement));
      break;
  }
  return edited(match, edits);
}

/**
 * Sets the one field of `operation` (`COLUMN_FIELDS`) on a column of a catalog schema, with
 * `setSchemaField`'s rules in the example's order (`key`, `surrogate`, `references`, `datatype`,
 * `maps`, `history`, `caveat`); in a one-line column a statement stays on the line. The flags
 * `key` and `surrogate`: `true` adds the statement if it is missing, `false` removes every one.
 * `maps` is written as `setMeasureField`'s `time` (`pathReferenceText`), and the same keys,
 * however written now, are no edit; `references` names a column (`checkedReference`, spec §16;
 * whether it is a key column of an allowed table is C4V-SRC-019, the gate's). Refusals as
 * `setSchemaField`, and (`{ history }`) for a value outside `HISTORY_ROLES`. Idempotent.
 */
export function planSetColumnField(linked: Workspace, operation: SetColumnField): PlanResult {
  const match = catalogDeclaration(linked, operation.column, ast.isColumn);
  if (isEditFailure(match)) return match;
  const field = onlyField(operation, COLUMN_FIELDS, operation.column);
  if (isEditFailure(field)) return field;
  const node = match.node;
  const anchor = (guard: Guard) => anchorIn(node, COLUMN_ORDER, guard);
  let edits: TextEdit[] | EditFailure;
  switch (field) {
    case "key":
    case "surrogate": {
      const guard = field === "key" ? ast.isColumnKeyStatement : ast.isSurrogateStatement;
      const statements = statementsOf<ast.ColumnKeyStatement | ast.SurrogateStatement>(node, guard);
      if (operation[field] === false) edits = removeColumnStatements(node, statements);
      else edits = statements.length > 0 ? [] : insertStatement(node, field, anchor(guard));
      break;
    }
    case "datatype": {
      const statements = statementsOf(node, ast.isDatatypeStatement);
      const value = operation.datatype ?? null;
      edits =
        value === null
          ? removeColumnStatements(node, statements)
          : scalar(
              node,
              statements,
              "value",
              stringLiteral(value),
              "datatype",
              statements[0]?.value === value,
              anchor(ast.isDatatypeStatement),
            );
      break;
    }
    case "maps": {
      const statements = statementsOf(node, ast.isMapsStatement);
      const path = operation.maps ?? null;
      if (path === null) {
        edits = removeColumnStatements(node, statements);
        break;
      }
      const text = mapsText(linked, node, path, operation.column);
      if (isEditFailure(text)) return text;
      edits = scalar(
        node,
        statements,
        "path",
        text,
        "maps",
        samePath(writtenPath(statements[0]?.path), path),
        anchor(ast.isMapsStatement),
      );
      break;
    }
    case "references": {
      const statements = statementsOf(node, ast.isColumnReferencesStatement);
      const key = operation.references ?? null;
      if (key === null) {
        edits = removeColumnStatements(node, statements);
        break;
      }
      const text = catalogReference(
        linked,
        { node, type: "PhysicalElement" },
        key,
        REFERENCES,
        operation.column,
      );
      if (isEditFailure(text)) return text;
      const current = statements[0]?.target;
      edits = scalar(
        node,
        statements,
        "target",
        text,
        "references",
        current !== undefined && referenceKey(current) === key,
        anchor(ast.isColumnReferencesStatement),
      );
      break;
    }
    case "history": {
      const value = operation.history ?? null;
      const checked = value === null ? null : closedValue("history", value, HISTORY_ROLES);
      if (isEditFailure(checked)) return checked;
      const statements = statementsOf(node, ast.isHistoryStatement);
      edits =
        checked === null
          ? removeColumnStatements(node, statements)
          : scalar(
              node,
              statements,
              "value",
              checked,
              "history",
              statements[0]?.value === value,
              anchor(ast.isHistoryStatement),
            );
      break;
    }
    case "caveats":
      edits = caveatEdits(node, operation.caveats, anchor(ast.isCaveatStatement), true);
      break;
  }
  return edited(match, isEditFailure(edits) ? edits : oneLineInsert(node, edits));
}

// ── One-line columns ────────────────────────────────────────────────────────────────────────

/**
 * Keeps a one-line column (`column a "A" { key  datatype "X" }`) in the example's spacing when a
 * setter edits it: a statement goes in with `ONE_LINE_SEPARATOR` to its neighbour (the shared
 * `insertStatement` writes one space). Any other column is untouched.
 */
function oneLineInsert(node: AstNode, edits: TextEdit[]): TextEdit[] {
  const source = sourceTextOf(node);
  const span = spanOf(node);
  if (source.lineAt(span.start) !== source.lineAt(span.end)) return edits;
  return edits.map((edit) => {
    const { start, end } = edit.range;
    if (start.line !== end.line || start.character !== end.character) return edit;
    if (/^ \S.*\S$/.test(edit.newText)) {
      return { ...edit, newText: ONE_LINE_SEPARATOR + edit.newText.slice(1) };
    }
    if (/^\S.* $/.test(edit.newText)) {
      return { ...edit, newText: edit.newText.slice(0, -1) + ONE_LINE_SEPARATOR };
    }
    return edit;
  });
}

/** `removeNodes` for statements of a column, without a double space or an empty `{ }` left. */
function removeColumnStatements(column: ast.Column, removed: readonly AstNode[]): TextEdit[] {
  if (removed.length === 0) return [];
  const source = sourceTextOf(column);
  const span = spanOf(column);
  const all = [...column.statements].sort((a, b) => spanOf(a).start - spanOf(b).start);
  if (source.lineAt(span.start) !== source.lineAt(span.end)) return removeNodes(removed);
  const gone = new Set<AstNode>(removed);
  const open = source.text.lastIndexOf("{", spanOf(all[0] as AstNode).start);
  if (open < 0) return removeNodes(removed);
  if (all.every((statement) => gone.has(statement))) {
    // Only statements sit between the braces: the column is written without them.
    let rest = source.text.slice(open + 1, span.end - 1);
    for (const statement of [...all].reverse()) {
      const { start, end } = spanOf(statement);
      rest = rest.slice(0, start - open - 1) + rest.slice(end - open - 1);
    }
    if (rest.trim() !== "") return removeNodes(removed);
    return [{ range: source.rangeOf(source.skipSpacesBack(open), span.end), newText: "" }];
  }
  // A trailing run of removed statements takes the spaces before it, any other the ones after.
  let trailing = all.length;
  while (trailing > 0 && gone.has(all[trailing - 1] as AstNode)) trailing -= 1;
  const edits: TextEdit[] = [];
  all.forEach((statement, index) => {
    if (!gone.has(statement) || index >= trailing) return;
    const { start, end } = spanOf(statement);
    edits.push({ range: source.rangeOf(start, source.skipSpaces(end)), newText: "" });
  });
  if (trailing < all.length) {
    const first = spanOf(all[trailing] as AstNode);
    const last = spanOf(all[all.length - 1] as AstNode);
    edits.push({
      range: source.rangeOf(source.skipSpacesBack(first.start), last.end),
      newText: "",
    });
  }
  return edits;
}

// ── Shared ──────────────────────────────────────────────────────────────────────────────────

const LOADS_FROM = statementPosition("LoadsFromStatement");
const REFERENCES = statementPosition("ColumnReferencesStatement");
const HOLDS = statementPosition("HoldsStatement");

/**
 * The declaration of a schema, table or column key (the first, the one the merge keeps), if it is
 * of `guard`'s type and declared in a catalog file (ADR-0042 §1: schemas only in `catalog/`, so
 * every plan stays there); `not_found` (`{ element }`) otherwise.
 */
function catalogDeclaration<T extends ast.Schema | ast.Table | ast.Column>(
  linked: Workspace,
  key: SchemaKey,
  guard: (node: unknown) => node is T,
): DeclarationMatch<T> | EditFailure {
  const match = findDeclaration(linked, key);
  if (match === undefined || !guard(match.node) || !isCatalogFile(match.file)) {
    return editFailure("not_found", { element: key });
  }
  return { file: match.file, node: match.node };
}

/** The one field of `fields` that `operation` sets; `wrong_kind` for none or several. */
function onlyField<F extends string>(
  operation: Readonly<Partial<Record<F, unknown>>>,
  fields: readonly F[],
  element: SchemaKey,
): F | EditFailure {
  const present = fields.filter((field) => operation[field] !== undefined);
  const [field] = present;
  if (field === undefined || present.length > 1) {
    return editFailure("wrong_kind", { element, fields: present });
  }
  return field;
}

/**
 * The reference text for `key` at `site` (`checkedReference`: `not_found`, `wrong_kind` by the
 * position's kinds, `shadowed_reference`); a department-scoped target (a `local` element or its
 * part) is `depends_on_local` (`{ element: declaring, local }`): the catalog never depends on a
 * department's elements.
 */
function catalogReference(
  linked: Workspace,
  site: { readonly node: AstNode; readonly type: ReferenceType },
  key: ElementKey,
  position: ReferencePosition,
  declaring: ElementKey,
): string | EditFailure {
  const text = checkedReference(linked, site, key, position);
  if (isEditFailure(text)) return text;
  return isLocal(linked, key)
    ? editFailure("depends_on_local", { element: declaring, local: key })
    : text;
}

/** The reference texts of `keys` (tables of `loadsFrom`), each once, in the given order. */
function references(
  linked: Workspace,
  node: AstNode,
  keys: readonly SchemaKey[],
  position: ReferencePosition,
  declaring: SchemaKey,
): string[] | EditFailure {
  const texts: string[] = [];
  for (const key of unique(keys)) {
    const text = catalogReference(
      linked,
      { node, type: "PhysicalElement" },
      key,
      position,
      declaring,
    );
    if (isEditFailure(text)) return text;
    texts.push(text);
  }
  return texts;
}

/** What `holds` writes for a holding: the org dimension's keyword, or the data's reference text. */
function holdingText(
  linked: Workspace,
  node: AstNode,
  holding: TableHolding,
  declaring: SchemaKey,
): string | EditFailure {
  if (holding === "site" || holding === "legalEntity") return holding;
  return catalogReference(linked, { node, type: "DataElement" }, holding, HOLDS, declaring);
}

/** The holding of a `holds` statement: its data key or org keyword; `undefined` when unresolved. */
function heldBy(statement: ast.HoldsStatement): string | undefined {
  const [org] = statement.org;
  if (org !== undefined) return org;
  const [target] = statement.targets;
  return target === undefined ? undefined : referenceKey(target);
}

/** A `maps` path (`pathReferenceText`); a department-scoped field in it is `depends_on_local`. */
function mapsText(
  linked: Workspace,
  node: AstNode,
  path: DataPath,
  declaring: SchemaKey,
): string | EditFailure {
  const text = pathReferenceText(linked, node, path);
  if (isEditFailure(text)) return text;
  const local = path.find((key) => isLocal(linked, key));
  return local === undefined
    ? text
    : editFailure("depends_on_local", { element: declaring, local });
}

/** `true` for a declared key that a department scopes (a `local` element or one of its parts). */
function isLocal(linked: Workspace, key: ElementKey): boolean {
  const declaration = findDeclaration(linked, key);
  return declaration !== undefined && scopingDepartment(declaration.node) !== undefined;
}

/** `landing "<database>" "<schema>"`. */
function landingLine(landing: { readonly database: string; readonly schema: string }): string {
  return `landing ${stringLiteral(landing.database)} ${stringLiteral(landing.schema)}`;
}

/** A value of a closed set, written bare; `wrong_kind` (`{ <field>: value }`) outside it. */
function closedValue(
  field: string,
  value: string,
  allowed: readonly string[],
): string | EditFailure {
  return allowed.includes(value) ? value : editFailure("wrong_kind", { [field]: value });
}

/** The `caveat` statements of a schema, table or column: one per item (`repeatedEdits`). */
function caveatEdits(
  node: AstNode,
  caveats: readonly string[] | undefined,
  anchor: InsertAnchor,
  multilineBlock = false,
): TextEdit[] {
  return repeatedEdits(
    node,
    statementsOf(node, ast.isCaveatStatement),
    "caveat",
    unique(caveats),
    anchor,
    { multilineBlock },
  );
}

/** The plan of one declaration's edits, or the failure. */
function edited(match: DeclarationMatch, edits: TextEdit[] | EditFailure): PlanResult {
  if (isEditFailure(edits)) return edits;
  return createWorkspaceEdit({ files: [{ file: match.file, edits }] });
}

/** The items once each, in their first order. */
function unique<T>(items: readonly T[] | undefined): T[] {
  return [...new Set(items ?? [])];
}
