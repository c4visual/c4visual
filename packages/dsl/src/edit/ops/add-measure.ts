// `addMeasure` and `addReport` (ADR-0022 update 2026-11-28, ADR-0040, spec §12): a department's
// KPI (Kennzahl) or report (Bericht), declared in its block in a file of its own folder (ADR-0040:
// "Only in department folders"; never the catalog), without writing DSL: the KPI forms, the
// import's `measures` sheet and the interview.

import type { AddMeasure, AddReport, EditFailure, ElementKey } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isIdentifier, referenceKey } from "../../names.js";
import { REPORT_SYSTEM, statementPosition } from "../../reference-positions.js";
import { findDeclarations } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral, textLiteral } from "../literals.js";
import { insertStatement } from "../primitives.js";
import type { ReferenceType } from "../reference-text.js";
import { reservedWords } from "../rename.js";
import {
  blockSnippet,
  prefixed,
  type Snippet,
  type SnippetLine,
  snippetLines,
} from "../snippet.js";
import { suggestId } from "../suggest-id.js";
import { createWorkspaceEdit } from "../text-edit.js";
import { type DepartmentDeclarationKind, separatedDeclarationPlace } from "./declaration-place.js";
import { departmentBlocks, isDepartmentFile } from "./department.js";
import {
  aliasesOf,
  firstValue,
  isMeasureDirection,
  repeatedValues,
  sameList,
  takenIds,
  targetKeys,
} from "./kpi.js";
import { checkedReference } from "./reference.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/**
 * Declares `measure <id> "<name>"` in the department (spec §12): brace-less without statements,
 * else with `description`, `aliases`, `unit`, `direction`, `target`, then one `caveat` and one
 * `question` per item, in the example's order (a list item once; an empty list writes nothing; a
 * description with line breaks becomes a `"""` text block). It goes beside its id neighbour among
 * the department's measures in its declaration block (never a contribution), else after the
 * nearest earlier kind in that block (processes, local interfaces, …), separated by blank lines as `addProcess`.
 *
 * The id is `operation.id`, else `suggestId(name, taken, "measure")`; taken are the ids of every
 * measure in the workspace (measure ids are global, spec §4). **Idempotent:** when the id (without
 * `id`: one of the suggestions up to the first free one, `name`, `name_2`, …) names a measure of
 * this department with this display name that already holds every given field, the plan is empty.
 * Otherwise a taken `id` fails with `id_taken`, a reserved or non-identifier one with
 * `invalid_id` (`{ id, suggestion }`), and without `id` the next free suggestion is used.
 *
 * Failures: the department's (`departmentBlocks`: `wrong_kind`, `not_found` also without a
 * declaration block, `not_department_owned` outside its folder), `wrong_kind` (`{ direction }`)
 * for a direction outside `up`, `down`.
 */
export function planAddMeasure(linked: Workspace, operation: AddMeasure): PlanResult {
  if (operation.direction !== undefined && !isMeasureDirection(operation.direction)) {
    return editFailure("wrong_kind", { direction: operation.direction });
  }
  const id = newId(linked, operation, "measure", ast.isMeasure, (node) =>
    holdsMeasure(node, operation),
  );
  if (isEditFailure(id) || id === undefined) return id ?? createWorkspaceEdit();
  const body: Snippet[] = [];
  if (operation.description !== undefined) {
    body.push(prefixed("description ", textLiteral(operation.description)));
  }
  const aliases = unique(operation.aliases);
  if (aliases.length > 0) body.push(`aliases ${aliases.map(stringLiteral).join(", ")}`);
  if (operation.unit !== undefined) body.push(`unit ${stringLiteral(operation.unit)}`);
  if (operation.direction !== undefined) body.push(`direction ${operation.direction}`);
  if (operation.target !== undefined) body.push(`target ${stringLiteral(operation.target)}`);
  for (const caveat of unique(operation.caveats)) body.push(`caveat ${stringLiteral(caveat)}`);
  for (const question of unique(operation.questions)) {
    body.push(`question ${stringLiteral(question)}`);
  }
  return declare(linked, operation, "measure", id.id, () => body);
}

/**
 * Declares `report <id> "<name>"` in the department (spec §12), as `addMeasure` declares a
 * measure (place, ids, idempotence, failures): brace-less without statements, else with
 * `description`, `aliases`, `system`, `measures`, `recipients` and `trigger schedule "…"` in the
 * example's order. References are written from the block the report goes into (`referenceText`):
 * `system` a system, also a `local` one of the department (C4V-KPI-010), `measures` measures of
 * any department, `recipients` departments, roles and actors (a role of the department by its
 * bare id). They fail with `not_found` or `wrong_kind` (by spec §16) or `shadowed_reference`
 * (`{ element }`).
 */
export function planAddReport(linked: Workspace, operation: AddReport): PlanResult {
  const id = newId(linked, operation, "report", ast.isReport, (node) =>
    holdsReport(node, operation),
  );
  if (isEditFailure(id) || id === undefined) return id ?? createWorkspaceEdit();
  return declare(linked, operation, "report", id.id, (site) => {
    const body: Snippet[] = [];
    if (operation.description !== undefined) {
      body.push(prefixed("description ", textLiteral(operation.description)));
    }
    const aliases = unique(operation.aliases);
    if (aliases.length > 0) body.push(`aliases ${aliases.map(stringLiteral).join(", ")}`);
    const references: readonly {
      readonly keyword: string;
      readonly keys: readonly ElementKey[];
      readonly type: ReferenceType;
      readonly position: ReturnType<typeof statementPosition>;
    }[] = [
      {
        keyword: "system",
        keys: operation.system === undefined ? [] : [operation.system],
        type: "ArchitectureElement",
        position: REPORT_SYSTEM,
      },
      {
        keyword: "measures",
        keys: unique(operation.measures),
        type: "Measure",
        position: statementPosition("MeasuresStatement"),
      },
      {
        keyword: "recipients",
        keys: unique(operation.recipients),
        type: "Performer",
        position: statementPosition("RecipientsStatement"),
      },
    ];
    for (const { keyword, keys, type, position } of references) {
      if (keys.length === 0) continue;
      const texts: string[] = [];
      for (const key of keys) {
        const text = checkedReference(linked, { node: site, type }, key, position);
        if (isEditFailure(text)) return text;
        texts.push(text);
      }
      body.push(`${keyword} ${texts.join(", ")}`);
    }
    if (operation.schedule !== undefined) {
      body.push(`trigger schedule ${stringLiteral(operation.schedule)}`);
    }
    return body;
  });
}

/**
 * The id of the new declaration (`{ id }`), `undefined` when the department already declares it
 * as the operation describes (`holds`: the plan is empty), or the refusal.
 */
function newId(
  linked: Workspace,
  operation: AddMeasure | AddReport,
  prefix: "measure" | "report",
  guard: (node: unknown) => node is ast.Measure | ast.Report,
  holds: (node: ast.Measure | ast.Report) => boolean,
): { readonly id: string } | EditFailure | undefined {
  const department = departmentBlocks(linked, operation.department);
  if (isEditFailure(department)) return department;
  if (department.declaration === undefined) {
    return editFailure("not_found", { element: operation.department });
  }
  const taken = takenIds(linked, guard);
  const applied = (id: string) => {
    const existing = findDeclarations(linked, `${prefix}:${id}`)[0];
    return (
      existing !== undefined &&
      guard(existing.node) &&
      ast.isDepartment(existing.node.$container) &&
      existing.node.$container.name === department.id &&
      isDepartmentFile(existing.file, department.id) &&
      existing.node.displayName === operation.name &&
      holds(existing.node)
    );
  };
  // The ids a plan of this operation would have taken: the given one, else the suggestions up
  // to the first free one (`name`, `name_2`, …).
  const base = suggestId(operation.name, new Set(), prefix);
  const candidates =
    operation.id === undefined ? [base, ...takenSuffixes(base, taken)] : [operation.id];
  if (candidates.some(applied)) return undefined;
  const id = operation.id ?? suggestId(operation.name, taken, prefix);
  if (taken.has(id) || reservedWords().has(id) || !isIdentifier(id)) {
    return editFailure(!isIdentifier(id) || reservedWords().has(id) ? "invalid_id" : "id_taken", {
      id,
      suggestion: suggestId(id, taken, prefix),
    });
  }
  return { id };
}

/** `<base>_2`, `<base>_3`, … while taken, as `suggestId` counts. */
function takenSuffixes(base: string, taken: ReadonlySet<string>): string[] {
  const ids: string[] = [];
  for (let suffix = 2; taken.has(`${base}_${suffix}`); suffix++) ids.push(`${base}_${suffix}`);
  return ids;
}

/** Inserts `<kind> <id> "<name>"` with the body `bodyAt(site)` at its place in the department. */
function declare(
  linked: Workspace,
  operation: AddMeasure | AddReport,
  kind: DepartmentDeclarationKind,
  id: string,
  bodyAt: (site: ast.Department) => Snippet[] | EditFailure,
): PlanResult {
  const department = departmentBlocks(linked, operation.department);
  if (isEditFailure(department)) return department;
  const { declaration } = department;
  if (declaration === undefined) return editFailure("not_found", { element: operation.department });
  const { block, anchor, blankLineBefore, blankLineAfter } = separatedDeclarationPlace(
    { ...department, blocks: [declaration] },
    declaration,
    kind,
    id,
  );
  const body = bodyAt(block.node);
  if (isEditFailure(body)) return body;
  const header = `${kind} ${id} ${stringLiteral(operation.name)}`;
  const snippet: Snippet = body.length === 0 ? header : blockSnippet(`${header} {`, body);
  const lines: readonly SnippetLine[] = [
    ...(blankLineBefore ? [{ depth: 0, text: "" }] : []),
    ...snippetLines(snippet),
    ...(blankLineAfter ? [{ depth: 0, text: "" }] : []),
  ];
  return createWorkspaceEdit({
    files: [{ file: block.file, edits: insertStatement(block.node, lines, anchor) }],
  });
}

/** `true` if the measure already holds every field the operation gives. */
function holdsMeasure(node: ast.Measure | ast.Report, operation: AddMeasure): boolean {
  if (!ast.isMeasure(node)) return false;
  const scalars: readonly [string | undefined, (node: unknown) => boolean][] = [
    [operation.unit, ast.isUnitStatement],
    [operation.direction, ast.isDirectionStatement],
    [operation.target, ast.isTargetStatement],
  ];
  return (
    holdsDescription(node, operation.description) &&
    scalars.every(([value, guard]) => value === undefined || firstValue(node, guard) === value) &&
    holdsList(aliasesOf(node), operation.aliases) &&
    holdsList(repeatedValues(node, ast.isCaveatStatement), operation.caveats) &&
    holdsList(repeatedValues(node, ast.isQuestionStatement), operation.questions)
  );
}

/** `true` if the report already holds every field the operation gives. */
function holdsReport(node: ast.Measure | ast.Report, operation: AddReport): boolean {
  if (!ast.isReport(node)) return false;
  const [system] = node.statements.filter(ast.isSystemStatement);
  const [trigger] = node.statements.filter(ast.isTriggerStatement);
  return (
    holdsDescription(node, operation.description) &&
    holdsList(aliasesOf(node), operation.aliases) &&
    (operation.system === undefined ||
      (system !== undefined && referenceKey(system.target) === operation.system)) &&
    holdsList(targetKeys(node, ast.isMeasuresStatement), operation.measures) &&
    holdsList(targetKeys(node, ast.isRecipientsStatement), operation.recipients) &&
    (operation.schedule === undefined ||
      (trigger?.value === "schedule" && trigger.schedule === operation.schedule))
  );
}

function holdsDescription(node: ast.Measure | ast.Report, description: string | undefined) {
  return (
    description === undefined ||
    firstValue(node, ast.isDescriptionStatement) === description.replace(/\r\n?/g, "\n")
  );
}

function holdsList<T>(current: readonly (T | undefined)[], given: readonly T[] | undefined) {
  return given === undefined || given.length === 0 || sameList(current, unique(given));
}

/** The items once each, in their first order. */
function unique<T>(items: readonly T[] | undefined): T[] {
  return [...new Set(items ?? [])];
}
