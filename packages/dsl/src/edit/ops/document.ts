// The document operations (ADR-0022 update 2026-12-27, ADR-0049, spec §13): a department's work instructions
// and test cases, the catalog's guides to systems. A planner writes the declaration only; the text is a file
// of its own that comes with the operation (`AddDocument`).

import {
  type AddDocument,
  CATALOG_DOCUMENT_KINDS,
  DEPARTMENT_DOCUMENT_KINDS,
  DOCUMENT_FIELDS,
  type DocumentKey,
  type DocumentKind,
  type DocumentTarget,
  type EditFailure,
  isDocumentPath,
  isPortableWorkspacePath,
  isSafeWorkspacePath,
  type RemoveDocument,
  type RenameDocument,
  type SetDocumentField,
} from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { resolveRelativePath } from "../../model-builder.js";
import { compareStrings, isIdentifier } from "../../names.js";
import { describesPosition } from "../../reference-positions.js";
import {
  childrenOf,
  type DeclarationMatch,
  findDeclaration,
  findDeclarations,
  statementsOf,
} from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import {
  type InsertAnchor,
  insertDeclaration,
  insertStatement,
  removeNodes,
  replaceNodes,
  replaceValue,
} from "../primitives.js";
import { reservedWords } from "../rename.js";
import { blockSnippet, type SnippetLine } from "../snippet.js";
import { sourceTextOf, spanOf } from "../source-text.js";
import { suggestId } from "../suggest-id.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import { DEFAULT_CATALOG_FILES, isCatalogFile, takenTopLevelIds } from "./catalog-file.js";
import { departmentBlocks, isDepartmentFile } from "./department.js";
import {
  type DescribesLine,
  describesLines,
  REMOVE_WHOLE,
  targetKey,
  unusedTexts,
} from "./document-lines.js";
import type { PlanHints } from "./index.js";
import { anchorIn, type Guard } from "./kpi.js";
import { hasStep } from "./process.js";
import { checkedReference } from "./reference.js";
import { lineEdits } from "./set-measure-field.js";
import { relativePath } from "./set-process-bpmn.js";
import { declarationToEdit } from "./target.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/** The order the example writes a document's statements in (spec §13). */
const DOCUMENT_ORDER: readonly Guard[] = [
  ast.isKindStatement,
  ast.isDescriptionStatement,
  ast.isFileStatement,
  ast.isUrlStatement,
  isDescribesLine,
  ast.isTagsStatement,
  ast.isPropertiesStatement,
];

function isDescribesLine(node: unknown): node is DescribesLine {
  return ast.isDescribesStatement(node) || ast.isDescribesInterfaceStatement(node);
}

/** Where a new document goes: the edits that insert its lines, and the node its references resolve from. */
interface Place {
  readonly file: string;
  /** The department block, or the root of a catalog file. */
  readonly site: AstNode;
  readonly insert: (lines: readonly SnippetLine[]) => TextEdit[];
}

/**
 * Declares a document (`AddDocument` says where). Its body is in the example's order: `kind`, `file` (written
 * relative to the `.c4v` file) or `url`, then one `describes` line per target, each target once.
 *
 * The id is `operation.id`, else `suggestId(name, taken, "document")`; taken are the documents of the department, in
 * the catalog the catalog's.
 *
 * Failures: `wrong_kind` for none or both of `file` and `url` (`{ fields }`), for a `kind` that does not fit the
 * place (`{ kind }`) and for a target `describes` does not accept there (`{ element }`: a process of another
 * department, a `local` system, a step in the catalog); `not_found` for an undeclared target (`{ element }`), a step
 * the process does not have (`{ element, step }`) and a `file` that is no Markdown file below the document's
 * own folder (`{ file }`); `id_taken` and `invalid_id` (`{ id, suggestion }`); the department's
 * (`departmentBlocks`, `not_found` without a declaration block).
 */
export function planAddDocument(
  linked: Workspace,
  operation: AddDocument,
  hints: PlanHints,
): PlanResult {
  const { file, url, kind } = operation;
  if ((file === undefined) === (url === undefined)) {
    return editFailure("wrong_kind", { fields: file === undefined ? [] : ["file", "url"] });
  }
  const targets = uniqueTargets(operation.describes ?? []);
  const place = placeOf(linked, operation, targets[0]);
  if (isEditFailure(place)) return place;
  const department = departmentOf(place.site);
  if (!fitsPlace(kind, department)) return editFailure("wrong_kind", { kind });
  if (file !== undefined && !isOwnText(file, department)) return editFailure("not_found", { file });

  const taken = takenDocumentIds(linked, operation);
  const id = operation.id ?? suggestId(operation.name, taken, "document");
  if (taken.has(id) || reservedWords().has(id) || !isIdentifier(id)) {
    return editFailure(!isIdentifier(id) || reservedWords().has(id) ? "invalid_id" : "id_taken", {
      id,
      suggestion: suggestId(id, taken, "document"),
    });
  }

  const describes: string[] = [];
  for (const target of targets) {
    const line = describesText(linked, place.site, target, hints);
    if (isEditFailure(line)) return line;
    describes.push(line);
  }
  const lines = blockSnippet(`document ${id} ${stringLiteral(operation.name)} {`, [
    `kind ${kind}`,
    file === undefined
      ? `url ${stringLiteral(url ?? "")}`
      : `file ${stringLiteral(relativePath(place.file, file))}`,
    ...describes,
  ]);
  return createWorkspaceEdit({ files: [{ file: place.file, edits: place.insert(lines) }] });
}

/** Sets the display name; no edit for the same one. Refusals as `documentToEdit`. */
export function planRenameDocument(linked: Workspace, operation: RenameDocument): PlanResult {
  const match = documentToEdit(linked, operation.document);
  if (isEditFailure(match)) return match;
  const { file, node } = match;
  if (node.displayName === operation.name) return createWorkspaceEdit();
  const edits = replaceValue(node, "displayName", stringLiteral(operation.name));
  return createWorkspaceEdit({ files: [{ file, edits }] });
}

/**
 * Sets the one field of `operation` on a document (`DOCUMENT_FIELDS`):
 *
 * - `kind` replaces the value of its statement.
 * - `file` and `url` each replace their own value, or take the place of the other's statement; every
 *   further statement of the two goes, so exactly one is left. The Markdown file the document named before is
 *   deleted when no document names it any more.
 * - `describes`: a line whose target the list holds stays as written (`lineEdits`), the others go, and
 *   new ones follow the last one that stays. The declaration itself does not move.
 *
 * `wrong_kind` (`{ element, fields }`) for none or several fields, the others as `planAddDocument` and
 * `documentToEdit`. Idempotent.
 */
export function planSetDocumentField(
  linked: Workspace,
  operation: SetDocumentField,
  hints: PlanHints,
): PlanResult {
  const match = documentToEdit(linked, operation.document);
  if (isEditFailure(match)) return match;
  const { node } = match;
  const present = DOCUMENT_FIELDS.filter((field) => operation[field] !== undefined);
  if (present.length !== 1) {
    return editFailure("wrong_kind", { element: operation.document, fields: present });
  }
  const department = departmentOf(node);
  const only = (edits: TextEdit[]) => createWorkspaceEdit({ files: [{ file: match.file, edits }] });
  if (operation.kind !== undefined) {
    if (!fitsPlace(operation.kind, department)) {
      return editFailure("wrong_kind", { kind: operation.kind });
    }
    const [statement] = statementsOf(node, ast.isKindStatement);
    if (statement === undefined) {
      return only(insertStatement(node, `kind ${operation.kind}`, "start"));
    }
    return only(replaceValue(statement, "value", operation.kind));
  }
  if (operation.describes !== undefined) {
    const edits = describesEdits(linked, node, operation.describes, hints);
    return isEditFailure(edits) ? edits : only(edits);
  }
  if (operation.file !== undefined && !isOwnText(operation.file, department)) {
    return editFailure("not_found", { file: operation.file });
  }
  const edits = textEdits(match, operation);
  return createWorkspaceEdit({
    files: [{ file: match.file, edits }],
    deletes: unusedTexts(linked, [match], hints, operation.file),
  });
}

/**
 * Removes every copy of the document's declaration with its comments and one adjacent blank line, and its Markdown
 * file when the workspace has it and no other document names it. Refusals as `documentToEdit`.
 */
export function planRemoveDocument(
  linked: Workspace,
  operation: RemoveDocument,
  hints: PlanHints,
): PlanResult {
  const first = documentToEdit(linked, operation.document);
  if (isEditFailure(first)) return first;
  const copies = findDeclarations(linked, operation.document).filter(
    (match): match is DeclarationMatch<ast.Document> => ast.isDocument(match.node),
  );
  const files = [...new Set(copies.map(({ file }) => file))].map((file) => ({
    file,
    edits: removeNodes(
      copies.filter((copy) => copy.file === file).map(({ node }) => node),
      REMOVE_WHOLE,
    ),
  }));
  return createWorkspaceEdit({ files, deletes: unusedTexts(linked, copies, hints) });
}

/**
 * The declaration of a document key (the first, the one the merge keeps), in a department's block in that
 * department's folder or at the top level of a catalog file. `not_found` for an undeclared key,
 * `not_department_owned` for one in the wrong place (C4V-FILE-001, -002): its text would lie elsewhere too.
 */
function documentToEdit(
  linked: Workspace,
  key: DocumentKey,
): DeclarationMatch<ast.Document> | EditFailure {
  const match = declarationToEdit(linked, key);
  if (match === undefined || !ast.isDocument(match.node)) {
    return editFailure("not_found", { element: key });
  }
  const department = departmentOf(match.node);
  const inPlace =
    department === undefined ? isCatalogFile(match.file) : isDepartmentFile(match.file, department);
  if (!inPlace) return editFailure("not_department_owned", { element: key });
  return { file: match.file, node: match.node };
}

/** The id of the department whose block holds the node (or is it); `undefined` at the top level. */
function departmentOf(node: AstNode): string | undefined {
  const holder = ast.isDocument(node) ? node.$container : node;
  return ast.isDepartment(holder) ? holder.name : undefined;
}

function fitsPlace(kind: DocumentKind, department: string | undefined): boolean {
  const kinds: readonly DocumentKind[] =
    department === undefined ? CATALOG_DOCUMENT_KINDS : DEPARTMENT_DOCUMENT_KINDS;
  return kinds.includes(kind);
}

/** Whether `file` may be the text of a document there (C4V-DOC-001: `.md`, below its own folder). */
function isOwnText(file: string, department: string | undefined): boolean {
  const folder = department === undefined ? "catalog/" : `departments/${department}/`;
  return (
    isSafeWorkspacePath(file) &&
    isPortableWorkspacePath(file) &&
    isDocumentPath(file) &&
    file.startsWith(folder)
  );
}

function takenDocumentIds(linked: Workspace, operation: AddDocument): ReadonlySet<string> {
  if (operation.department === undefined) {
    return new Set(takenTopLevelIds(linked, "document").keys());
  }
  const blocks = departmentBlocks(linked, operation.department);
  if (isEditFailure(blocks)) return new Set();
  return new Set(blocks.blocks.flatMap(({ node }) => node.documents.map(({ name }) => name)));
}

/** See `AddDocument`: beside what the first target names, else before the first declaration. */
function placeOf(
  linked: Workspace,
  operation: AddDocument,
  first: DocumentTarget | undefined,
): Place | EditFailure {
  if (operation.department === undefined) return catalogPlace(linked, first);
  const department = departmentBlocks(linked, operation.department);
  if (isEditFailure(department)) return department;
  const { declaration } = department;
  if (declaration === undefined) {
    return editFailure("not_found", { element: operation.department });
  }
  if (first !== undefined) {
    const process = findDeclaration(linked, first.target);
    if (process === undefined) return editFailure("not_found", { element: first.target });
    const block = department.blocks.find(({ node }) => node === process.node.$container);
    if (!ast.isProcess(process.node) || block === undefined) {
      return editFailure("wrong_kind", { element: first.target });
    }
    return departmentPlace(block, { after: process.node });
  }
  const next = childrenOf(declaration.node).find(isDeclaration);
  if (next !== undefined) return departmentPlace(declaration, { before: next });
  const last = childrenOf(declaration.node).at(-1);
  return departmentPlace(declaration, last === undefined ? "end" : { after: last });
}

/** What a department block declares, as against what it says about itself (`site`, `uses`, …). */
function isDeclaration(node: AstNode): boolean {
  return (
    ast.isRole(node) ||
    ast.isProcess(node) ||
    ast.isMeasure(node) ||
    ast.isReport(node) ||
    ast.isDocument(node) ||
    ast.isSystem(node) ||
    ast.isInterface(node)
  );
}

/** A place in a department block, with the blank lines `addProcess` writes. */
function departmentPlace(block: DeclarationMatch<ast.Department>, anchor: InsertAnchor): Place {
  const after = typeof anchor === "object" && "after" in anchor ? anchor.after : undefined;
  const blank = { depth: 0, text: "" };
  const before =
    after !== undefined && sourceTextOf(after).restOfLine(spanOf(after).end) !== "code"
      ? [blank]
      : [];
  const behind = typeof anchor === "object" && "before" in anchor ? [blank] : [];
  return {
    file: block.file,
    site: block.node,
    insert: (lines) => insertStatement(block.node, [...before, ...lines, ...behind], anchor),
  };
}

function catalogPlace(linked: Workspace, first: DocumentTarget | undefined): Place | EditFailure {
  if (first === undefined) {
    const files = linked.files
      .filter(({ file }) => isCatalogFile(file))
      .sort((a, b) => compareStrings(a.file, b.file));
    const chosen =
      files.find(({ ast: root }) => root.declarations.some(ast.isSystem)) ??
      files.find(({ ast: root }) => root.declarations.length > 0);
    const before = chosen?.ast.declarations[0];
    // Only a catalog without any declaration: there is nothing yet that a guide could be about.
    if (chosen === undefined || before === undefined) {
      return editFailure("not_found", { file: DEFAULT_CATALOG_FILES.system });
    }
    return {
      file: chosen.file,
      site: chosen.ast,
      insert: (lines) => insertDeclaration({ before }, lines),
    };
  }
  const match = findDeclaration(linked, first.target);
  if (match === undefined) return editFailure("not_found", { element: first.target });
  let after: AstNode = match.node;
  while (ast.isModule(after)) after = after.$container;
  const root = after.$container;
  if (
    !isCatalogFile(match.file) ||
    !ast.isSourceFile(root) ||
    !(ast.isSystem(after) || ast.isInterface(after))
  ) {
    return editFailure("wrong_kind", { element: first.target });
  }
  return {
    file: match.file,
    site: root,
    insert: (lines) => insertDeclaration({ after }, lines),
  };
}

/** A target's identity in a list: each target once. */
function targetIdentity({ target, step }: DocumentTarget): string {
  return JSON.stringify([target, step ?? null]);
}

function uniqueTargets(targets: readonly DocumentTarget[]): DocumentTarget[] {
  return [...new Map(targets.map((target) => [targetIdentity(target), target])).values()];
}

/** The `describes` line of a target, written from `site`, or why there is none. */
function describesText(
  linked: Workspace,
  site: AstNode,
  { target, step }: DocumentTarget,
  hints: PlanHints,
): string | EditFailure {
  const isInterface = target.startsWith("interface:");
  const position = describesPosition(site, isInterface ? "interface" : "element");
  const match = findDeclaration(linked, target);
  if (match === undefined) return editFailure("not_found", { element: target });
  const department = departmentOf(site);
  // A process of another department, a `local` element, a step of a system: `describes` relates none of them.
  const accepted =
    department === undefined
      ? step === undefined && isCatalogFile(match.file) && !isLocal(match.node)
      : ast.isProcess(match.node) && match.node.$container.name === department;
  if (!accepted) return editFailure("wrong_kind", { element: target });
  const type = isInterface ? "Interface" : "DescribedElement";
  const text = checkedReference(linked, { node: site, type }, target, position);
  if (isEditFailure(text)) return text;
  if (step === undefined) return isInterface ? `describes interface ${text}` : `describes ${text}`;
  if (ast.isProcess(match.node) && hasStep(match.node, step, hints) === false) {
    return editFailure("not_found", { element: target, step });
  }
  return `describes ${text} step ${stringLiteral(step)}`;
}

/** `true` inside a department block: a catalog document describes nothing there. */
function isLocal(node: AstNode): boolean {
  let current: AstNode | undefined = node;
  while (current !== undefined && !ast.isDepartment(current)) current = current.$container;
  return current !== undefined;
}

function describesEdits(
  linked: Workspace,
  node: ast.Document,
  targets: readonly DocumentTarget[],
  hints: PlanHints,
): TextEdit[] | EditFailure {
  return lineEdits(
    node,
    describesLines(node),
    uniqueTargets(targets),
    (line) => {
      const key = targetKey(line);
      if (key === undefined) return undefined;
      const step = ast.isDescribesStatement(line) ? line.step : undefined;
      return targetIdentity({
        target: key as DocumentTarget["target"],
        ...(step === undefined ? {} : { step }),
      });
    },
    targetIdentity,
    (target) => describesText(linked, node.$container, target, hints),
    anchorIn(node, DOCUMENT_ORDER, isDescribesLine),
  );
}

/** The edits that leave the one statement `file` or `url` with the operation's value. */
function textEdits(
  { file, node }: DeclarationMatch<ast.Document>,
  operation: SetDocumentField,
): TextEdit[] {
  const files = statementsOf(node, ast.isFileStatement);
  const urls = statementsOf(node, ast.isUrlStatement);
  const wanted = operation.file;
  const own: readonly (ast.FileStatement | ast.UrlStatement)[] =
    wanted === undefined ? urls : files;
  const others: readonly AstNode[] = wanted === undefined ? files : urls;
  const literal =
    wanted === undefined
      ? stringLiteral(operation.url ?? "")
      : stringLiteral(relativePath(file, wanted));
  const [first, ...rest] = own;
  if (first === undefined) {
    const line = `${wanted === undefined ? "url" : "file"} ${literal}`;
    if (others.length > 0) return replaceNodes(others, [line]);
    const guard = wanted === undefined ? ast.isUrlStatement : ast.isFileStatement;
    return insertStatement(node, line, anchorIn(node, DOCUMENT_ORDER, guard));
  }
  const same =
    wanted === undefined
      ? first.value === operation.url
      : resolveRelativePath(file, first.value) === wanted;
  return [
    ...(same ? [] : replaceValue(first, "value", literal)),
    ...removeNodes([...rest, ...others]),
  ];
}
