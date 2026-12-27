// What removing a step, a process or a document does to the documents of the workspace (ADR-0049 §3, #562):
// the `describes` lines that go, the documents that lose their last one, and the texts nobody names any more.

import {
  type DocumentKey,
  type EditFailure,
  isDocumentPath,
  type LastLineAnswer,
  type ProcessKey,
} from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { resolveRelativePath } from "../../model-builder.js";
import { compareStrings, elementKeyOf, referenceKey } from "../../names.js";
import { type DeclarationMatch, statementsOf } from "../declarations.js";
import { editFailure } from "../failure.js";
import { removeNodes } from "../primitives.js";
import type { FileEdits } from "../text-edit.js";
import { isDepartmentFile } from "./department.js";
import type { PlanHints } from "./index.js";

type Workspace = Pick<LinkedWorkspace, "files">;

export type DescribesLine = ast.DescribesStatement | ast.DescribesInterfaceStatement;

/** The `describes` lines of a document, in written order. */
export function describesLines(document: ast.Document): DescribesLine[] {
  return statementsOf(
    document,
    (node): node is DescribesLine =>
      ast.isDescribesStatement(node) || ast.isDescribesInterfaceStatement(node),
  );
}

/** The key a line names; `undefined` for one that resolves to nothing, or that the parser left without a target. */
export function targetKey(line: DescribesLine): string | undefined {
  const target: DescribesLine["target"] | undefined = line.target;
  return target === undefined ? undefined : referenceKey(target);
}

/** What goes from the documents of a department when a step or a process does. */
export interface LostLines {
  /** The lines to remove, by file: only of documents that stay. */
  readonly lines: ReadonlyMap<string, readonly AstNode[]>;
  /** The documents that go as the person decided. */
  readonly removed: readonly DeclarationMatch<ast.Document>[];
}

/**
 * The `describes` lines of the department's documents that name `process`, all of them (`step` absent) or those of
 * one step. A document whose every line goes stays or goes as `answer` says; without an answer for it the
 * refusal `documents_unanswered` (`{ documents }`, sorted) names every such document. A document that keeps a line
 * is never asked about, and an answer for it is ignored.
 */
export function lostLines(
  linked: Workspace,
  department: string,
  process: ProcessKey,
  step: string | undefined,
  answer: LastLineAnswer,
): LostLines | EditFailure {
  const keep = new Set(answer.keepDocuments);
  const remove = new Set(answer.removeDocuments);
  const lines = new Map<string, AstNode[]>();
  const removed: DeclarationMatch<ast.Document>[] = [];
  const unanswered = new Set<DocumentKey>();
  for (const { file, node } of documentsOf(linked)) {
    if (!isDepartmentFile(file, department)) continue;
    if (!ast.isDepartment(node.$container) || node.$container.name !== department) continue;
    const all = describesLines(node);
    const gone = all.filter(
      (line) =>
        ast.isDescribesStatement(line) &&
        targetKey(line) === process &&
        (step === undefined || line.step === step),
    );
    if (gone.length === 0) continue;
    const key = elementKeyOf(node) as DocumentKey | undefined;
    if (gone.length === all.length && key !== undefined && !keep.has(key)) {
      if (remove.has(key)) {
        removed.push({ file, node });
        continue;
      }
      unanswered.add(key);
    }
    lines.set(file, [...(lines.get(file) ?? []), ...gone]);
  }
  if (unanswered.size > 0) {
    return editFailure("documents_unanswered", {
      documents: [...unanswered].sort(compareStrings),
    });
  }
  return { lines, removed };
}

/**
 * The edits that remove whole declarations, by file, all of one file together: two that stand next to each other share
 * the blank line between them, and separate removals would overlap there.
 */
export function wholeRemovals(gone: readonly DeclarationMatch<AstNode>[]): FileEdits[] {
  return [...new Set(gone.map(({ file }) => file))].map((file) => ({
    file,
    edits: removeNodes(
      gone.filter((match) => match.file === file).map(({ node }) => node),
      { leadingComments: true, blankLines: "collapse" },
    ),
  }));
}

/**
 * The Markdown files of `gone` (documents that go, or that name another text from now on) that no document names
 * afterwards. Only files the workspace has (`hints.workspacePaths`), and only below `catalog/` or a department's
 * folder. `kept`: a text one of them names from now on.
 */
export function unusedTexts(
  linked: Workspace,
  gone: readonly DeclarationMatch<ast.Document>[],
  hints: PlanHints,
  kept?: string,
): string[] {
  const paths = hints.workspacePaths;
  if (paths === undefined) return [];
  const candidates = new Set<string>();
  for (const { file, node } of gone) {
    for (const path of textsOf(file, node)) {
      if (path !== kept && isDocumentPath(path) && paths.has(path) && isOwnFolder(path, file)) {
        candidates.add(path);
      }
    }
  }
  if (candidates.size === 0) return [];
  const nodes = new Set<AstNode>(gone.map(({ node }) => node));
  for (const { file, node } of documentsOf(linked)) {
    if (nodes.has(node)) continue;
    for (const path of textsOf(file, node)) candidates.delete(path);
  }
  return [...candidates];
}

/** `path` lies in the area (`catalog/`, `departments/<id>/`) of the declaring file. */
function isOwnFolder(path: string, file: string): boolean {
  const area = /^(?:catalog|departments\/[^/]+)\//.exec(file)?.[0];
  return area !== undefined && path.startsWith(area);
}

/** Every path a document's `file` statements name (one; more are C4V-SYN-002). */
function textsOf(file: string, document: ast.Document): string[] {
  return statementsOf(document, ast.isFileStatement).map(({ value }) =>
    resolveRelativePath(file, value),
  );
}

/** Every document the workspace declares, in a department block or at the top level, by file and position. */
function* documentsOf(linked: Workspace): Generator<DeclarationMatch<ast.Document>> {
  for (const { file, ast: root } of linked.files) {
    for (const declaration of root.declarations) {
      if (ast.isDocument(declaration)) yield { file, node: declaration };
      if (!ast.isDepartment(declaration)) continue;
      for (const node of declaration.documents) yield { file, node };
    }
  }
}
