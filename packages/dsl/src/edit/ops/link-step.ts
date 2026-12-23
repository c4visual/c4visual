// `linkStep` (ADR-0022, spec §13): links a process step to its system, data, interfaces and
// performer and to the process that describes it (`calls`), creating the step if it is missing. BPMN stays untouched (ADR-0006).

import type { EditFailure, ElementKey, LinkStep } from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { referenceKey } from "../../names.js";
import { statementPosition } from "../../reference-positions.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import {
  bracesOf,
  expandDeclaration,
  type InsertAnchor,
  insertAfterValue,
  insertStatement,
  removeNodes,
  removeValue,
  replaceListItems,
  replaceNodes,
  replaceValue,
  valueTexts,
} from "../primitives.js";
import type { ReferenceType } from "../reference-text.js";
import { blockSnippet, type SnippetLine } from "../snippet.js";
import { sourceTextOf } from "../source-text.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import type { PlanHints } from "./index.js";
import { bpmnIdText, hasBpmn, processToEdit } from "./process.js";
import { checkedReference } from "./reference.js";

/**
 * The step `operation.step` of the process (the first step with that id; a BPMN id or, without
 * BPMN, the DSL id) gets the present fields; absent fields stay as they are:
 * - `name`: replaces, inserts or (`null`, a blank name) removes the display name.
 * - `system`, `performer` (the step's `role`), `calls` (spec 1.5): replace the first statement's
 *   target (kept when it already names the key), else insert a statement; `null` removes every
 *   statement. `calls` names a process of any department; a loop, the step's own process and an
 *   archived one are not refused here (findings, ADR-0048 §5).
 * - `reads`, `writes`, `via`: the list replaces the old one. Items that stay keep their text and
 *   place, only the differing part of the first statement changes, repeated statements go; an
 *   empty list removes them.
 * - `manual`: `true` inserts `manual` if missing, `false` removes it.
 * New statements go in the order `system`, `manual`, `reads`, `writes`, `via`, `role`, `calls`
 * among the statements that stay; a brace-less step is expanded.
 *
 * A missing step is created: with BPMN at the place the step order hints (`hints.stepOrder`:
 * after the closest preceding step of the BPMN flow, else before the closest following one), else
 * after the last step; without BPMN after the last step, and only with a `name` (else `name_required`
 * with `{ process, step }`). An id outside the identifier syntax is written as a string
 * (`step "sid-4F2A-91C3"`).
 *
 * References are written with `referenceText` and must be of a kind the position accepts (spec
 * §16), else `not_found`, `wrong_kind` or `shadowed_reference` (`{ element }`). `not_found`
 * (`{ element }`) also for an undeclared process.
 */
export function planLinkStep(
  linked: Pick<LinkedWorkspace, "files">,
  operation: LinkStep,
  hints: PlanHints,
): PlanResult {
  const match = processToEdit(linked, operation.process);
  if (isEditFailure(match)) return match;
  const { file, node: process } = match;
  const step = process.steps.find((candidate) => candidate.name === operation.step);
  const change = statementChanges(linked, step ?? process, step, operation);
  if (isEditFailure(change)) return change;
  if (step === undefined) {
    const created = createdStep(process, operation, change, hints);
    if (isEditFailure(created)) return created;
    return createWorkspaceEdit({ files: [{ file, edits: created }] });
  }
  const edits = [
    ...nameEdits(step, operation.name),
    ...change.edits,
    ...statementEdits(step, change),
  ];
  return createWorkspaceEdit({ files: [{ file, edits }] });
}

/** What the fields change in a step's statements. */
interface StatementChange {
  /** Replaced values. */
  readonly edits: TextEdit[];
  /** The statements that go (removed together by `removeNodes`, so neighbours never overlap). */
  readonly removed: Set<AstNode>;
  /** New statements and their place in the order of `STATEMENT_RANKS`. */
  readonly added: { readonly rank: number; readonly text: string }[];
}

/** A step's single-target statements: `system`, `role` and `calls`. */
type SingleStatement = ast.SystemStatement | ast.RoleStatement | ast.CallsStatement;
/** A step's list statements: `reads`, `writes` and `via`. */
type ListStatement = ast.ReadsStatement | ast.WritesStatement | ast.ViaStatement;

/** Where a new statement goes among a step's statements (the order of the spec's example). */
const STATEMENT_RANKS = {
  description: 0,
  system: 1,
  manual: 2,
  reads: 3,
  writes: 4,
  via: 5,
  role: 6,
  calls: 7,
  other: 8,
} as const;

function rankOf(statement: AstNode): number {
  if (ast.isDescriptionStatement(statement)) return STATEMENT_RANKS.description;
  if (ast.isSystemStatement(statement)) return STATEMENT_RANKS.system;
  if (ast.isManualStatement(statement)) return STATEMENT_RANKS.manual;
  if (ast.isReadsStatement(statement)) return STATEMENT_RANKS.reads;
  if (ast.isWritesStatement(statement)) return STATEMENT_RANKS.writes;
  if (ast.isViaStatement(statement)) return STATEMENT_RANKS.via;
  if (ast.isRoleStatement(statement)) return STATEMENT_RANKS.role;
  if (ast.isCallsStatement(statement)) return STATEMENT_RANKS.calls;
  return STATEMENT_RANKS.other;
}

/**
 * The changes of every present field. `site` is the step, or the process a new step goes into
 * (resolution depends only on the enclosing department).
 */
function statementChanges(
  linked: Pick<LinkedWorkspace, "files">,
  site: AstNode,
  step: ast.Step | undefined,
  operation: LinkStep,
): StatementChange | EditFailure {
  const statements = step?.statements ?? [];
  const change: StatementChange = { edits: [], removed: new Set(), added: [] };
  const failure =
    (operation.system === undefined
      ? undefined
      : setSingle(linked, site, statements.filter(ast.isSystemStatement), operation.system, {
          keyword: "system",
          type: "ArchitectureElement",
          change,
        })) ??
    (operation.reads === undefined
      ? undefined
      : setList(linked, site, statements.filter(ast.isReadsStatement), operation.reads, {
          keyword: "reads",
          type: "DataElement",
          change,
        })) ??
    (operation.writes === undefined
      ? undefined
      : setList(linked, site, statements.filter(ast.isWritesStatement), operation.writes, {
          keyword: "writes",
          type: "DataElement",
          change,
        })) ??
    (operation.via === undefined
      ? undefined
      : setList(linked, site, statements.filter(ast.isViaStatement), operation.via, {
          keyword: "via",
          type: "Interface",
          change,
        })) ??
    (operation.performer === undefined
      ? undefined
      : setSingle(linked, site, statements.filter(ast.isRoleStatement), operation.performer, {
          keyword: "role",
          type: "Performer",
          change,
        })) ??
    (operation.calls === undefined
      ? undefined
      : setSingle(linked, site, statements.filter(ast.isCallsStatement), operation.calls, {
          keyword: "calls",
          type: "Process",
          change,
        }));
  if (failure !== undefined) return failure;
  if (operation.manual !== undefined) {
    const manual = statements.filter(ast.isManualStatement);
    if (!operation.manual) remove(change, manual);
    else if (manual.length === 0) {
      change.added.push({ rank: STATEMENT_RANKS.manual, text: "manual" });
    }
  }
  return change;
}

interface StatementKind {
  readonly keyword: "system" | "role" | "calls" | "reads" | "writes" | "via";
  readonly type: ReferenceType;
  readonly change: StatementChange;
}

const POSITION_TYPES = {
  system: "SystemStatement",
  role: "RoleStatement",
  calls: "CallsStatement",
  reads: "ReadsStatement",
  writes: "WritesStatement",
  via: "ViaStatement",
} as const;

/** The reference text for `key` in a statement of `kind`, checked against spec §16. */
function reference(
  linked: Pick<LinkedWorkspace, "files">,
  site: AstNode,
  key: ElementKey,
  kind: StatementKind,
): string | EditFailure {
  const position = statementPosition(POSITION_TYPES[kind.keyword], "step");
  return checkedReference(linked, { node: site, type: kind.type }, key, position);
}

/** `system`, `role` or `calls`: one target; `null` removes every statement. */
function setSingle(
  linked: Pick<LinkedWorkspace, "files">,
  site: AstNode,
  existing: readonly SingleStatement[],
  key: ElementKey | null,
  kind: StatementKind,
): EditFailure | undefined {
  const { change } = kind;
  if (key === null) {
    remove(change, existing);
    return undefined;
  }
  const text = reference(linked, site, key, kind);
  if (isEditFailure(text)) return text;
  const [first] = existing;
  if (first === undefined) {
    change.added.push({ rank: STATEMENT_RANKS[kind.keyword], text: `${kind.keyword} ${text}` });
  } else if (first.target === undefined || referenceKey(first.target) !== key) {
    change.edits.push(...replaceValue(first, "target", text));
  }
  return undefined;
}

/** `reads`, `writes` or `via`: the list replaces the old one. */
function setList(
  linked: Pick<LinkedWorkspace, "files">,
  site: AstNode,
  existing: readonly ListStatement[],
  keys: readonly ElementKey[],
  kind: StatementKind,
): EditFailure | undefined {
  const { change } = kind;
  const wanted = [...new Set(keys)];
  // The keys written now, and the text each one is written with first (kept as the author wrote it).
  const current: (ElementKey | undefined)[] = [];
  const written = new Map<ElementKey, string>();
  for (const statement of existing) {
    const texts = valueTexts(statement, "targets");
    statement.targets.forEach((target, index) => {
      const key = referenceKey(target);
      current.push(key);
      const text = texts[index];
      if (key !== undefined && text !== undefined && !written.has(key)) written.set(key, text);
    });
  }
  const texts: string[] = [];
  for (const key of wanted) {
    const text = reference(linked, site, key, kind);
    if (isEditFailure(text)) return text;
    texts.push(written.get(key) ?? text);
  }
  if (current.length === wanted.length && current.every((key, index) => key === wanted[index])) {
    return undefined;
  }
  const [first, ...repeats] = existing;
  if (wanted.length === 0) {
    remove(change, existing);
  } else if (first === undefined) {
    change.added.push({
      rank: STATEMENT_RANKS[kind.keyword],
      text: `${kind.keyword} ${texts.join(", ")}`,
    });
  } else {
    change.edits.push(...replaceListItems(first, "targets", texts));
    remove(change, repeats);
  }
  return undefined;
}

function remove(change: StatementChange, statements: readonly AstNode[]): void {
  for (const statement of statements) change.removed.add(statement);
}

/** The display name: replaced, inserted after the id, or removed (`null`, blank). */
function nameEdits(step: ast.Step, name: string | null | undefined): TextEdit[] {
  if (name === undefined) return [];
  if (name === null || name.trim() === "") {
    return step.displayName === undefined ? [] : removeValue(step, "displayName");
  }
  if (step.displayName === name) return [];
  return step.displayName === undefined
    ? insertAfterValue(step, "name", stringLiteral(name))
    : replaceValue(step, "displayName", stringLiteral(name));
}

/**
 * The removed and new statements of an existing step: a brace-less step gets a block with all
 * new ones; otherwise each goes after the last staying statement that comes before it in the
 * order, else before the first staying one. When no statement stays, the new ones take the place
 * of the last removed one (`replaceNodes`, so no insertion lands inside a removal, as next to a
 * `}` on the same line), else they go into the empty block.
 */
function statementEdits(step: ast.Step, change: StatementChange): TextEdit[] {
  const removed = step.statements.filter((statement) => change.removed.has(statement));
  const added = [...change.added].sort((a, b) => a.rank - b.rank);
  if (added.length === 0) return removeNodes(removed);
  if (bracesOf(step) === undefined) return expandDeclaration(step, lines(added));
  const kept = step.statements.filter((statement) => !change.removed.has(statement));
  if (kept.length === 0) {
    if (removed.length > 0) {
      // A one-line block stays on its line (`{ manual }` → `{ system erp reads b }`).
      const texts = added.map(({ text }) => text);
      return replaceNodes(
        removed,
        isOneLineBlock(step) ? [texts.join(" ")] : texts,
        removed.at(-1),
      );
    }
    const [only] = added;
    return insertStatement(step, added.length === 1 && only ? only.text : lines(added), "start");
  }
  return [
    ...removeNodes(removed),
    ...added.flatMap(({ rank, text }) => {
      const after = kept.filter((statement) => rankOf(statement) <= rank).at(-1);
      const before = kept.find((statement) => rankOf(statement) > rank);
      const anchor: InsertAnchor = after !== undefined ? { after } : { before: before as AstNode };
      return insertStatement(step, text, anchor);
    }),
  ];
}

/** `true` for a block whose braces share a line (`step Task_D { manual }`). */
function isOneLineBlock(node: AstNode): boolean {
  const braces = bracesOf(node);
  if (braces === undefined) return false;
  const source = sourceTextOf(node);
  return source.lineAt(braces.open.offset) === source.lineAt(braces.close.offset);
}

function lines(added: readonly { readonly text: string }[]): SnippetLine[] {
  return added.map(({ text }) => ({ depth: 0, text }));
}

/** The edits that declare a missing step in the process. */
function createdStep(
  process: ast.Process,
  operation: LinkStep,
  change: StatementChange,
  hints: PlanHints,
): TextEdit[] | EditFailure {
  const withBpmn = hasBpmn(process);
  const name =
    operation.name === undefined || operation.name === null || operation.name.trim() === ""
      ? undefined
      : operation.name;
  if (operation.step === "") {
    return editFailure("not_found", { process: operation.process, step: operation.step });
  }
  if (!withBpmn && name === undefined) {
    return editFailure("name_required", { process: operation.process, step: operation.step });
  }
  const header = `step ${bpmnIdText(operation.step)}${name === undefined ? "" : ` ${stringLiteral(name)}`}`;
  const body = [...change.added].sort((a, b) => a.rank - b.rank).map(({ text }) => text);
  const snippet = body.length === 0 ? header : blockSnippet(`${header} {`, body);
  const order = withBpmn ? hints.stepOrder?.[operation.process] : undefined;
  return insertStatement(process, snippet, newStepAnchor(process, operation.step, order));
}

/**
 * Where a new step goes: by the hinted BPMN step order after the closest preceding step that is
 * declared, else before the closest following one; else after the last step, the last lane or
 * the last child.
 */
function newStepAnchor(
  process: ast.Process,
  id: string,
  order: readonly string[] | undefined,
): InsertAnchor {
  const place = order?.indexOf(id) ?? -1;
  if (order !== undefined && place >= 0) {
    let after: { step: ast.Step; place: number } | undefined;
    let before: { step: ast.Step; place: number } | undefined;
    for (const step of process.steps) {
      const at = order.indexOf(step.name);
      if (at < 0 || at === place) continue;
      if (at < place && (after === undefined || at > after.place)) after = { step, place: at };
      if (at > place && (before === undefined || at < before.place)) before = { step, place: at };
    }
    if (after !== undefined) return { after: after.step };
    if (before !== undefined) return { before: before.step };
  }
  const last = process.steps.at(-1) ?? process.lanes.at(-1);
  return last === undefined ? "end" : { after: last };
}
