import { generateBpmn, parseBpmn, stepOrder } from "@c4visual/bpmn";
import {
  type CompanyModel,
  caseFoldedPath,
  compareStrings,
  type Diagnostic,
  type EditFailure,
  type EditOperation,
  type ElementKey,
  elementsOfKind,
  type FileChangeSet,
  type FileSet,
  introducesErrors,
  isPortablePathSegment,
  isPortableWorkspacePath,
  isSafeWorkspacePath,
  type ModelElement,
  type OrgKey,
  type ProcessDescription,
  type ProcessDescriptionIssue,
  type ProcessDraftOpenPoint,
  type ProcessDraftSummary,
  type ProcessKey,
  parseElementKey,
} from "@c4visual/model";
import { type AppliedOperations, applyOperations } from "./apply-operations";
import { classifyFile } from "./classify";
import { type CompileResult, compile } from "./compile";
import { descriptionOfDslProcess } from "./process-diagram-description";

/** Trusted caller scope, not client-provided authorization. The server still authorizes final planned paths. */
export interface ProcessDraftOptions {
  readonly department: OrgKey;
  readonly bpmnPath?: string;
}
export interface ProcessDraftIssue {
  readonly reason:
    | "department_mismatch"
    | "invalid_path"
    | "path_exists"
    | "path_referenced"
    | "not_found"
    | "wrong_kind"
    | "foreign_reference"
    | "ambiguous_process"
    | "already_has_bpmn"
    | "missing_name"
    | "unsupported_performer"
    | "unreferenced_bpmn"
    | "introduced_errors"
    | "invalid_bpmn"
    | "incomplete_coverage";
  readonly path: string;
}
export type { ProcessDraftOpenPoint, ProcessDraftSummary } from "@c4visual/model";
export interface ProcessDraft {
  readonly ok: true;
  readonly process: ProcessKey;
  readonly description: ProcessDescription;
  readonly operations: readonly EditOperation[];
  readonly extraChanges: FileChangeSet;
  readonly applied: AppliedOperations;
  readonly openPoints: readonly ProcessDraftOpenPoint[];
  readonly summary: ProcessDraftSummary;
}
export type ProcessDraftRefusal =
  | {
      readonly ok: false;
      readonly reason: "invalid_description";
      readonly issues: readonly ProcessDescriptionIssue[];
    }
  | {
      readonly ok: false;
      readonly reason: "invalid_context";
      readonly issues: readonly ProcessDraftIssue[];
    }
  | {
      readonly ok: false;
      readonly reason: "operation_refused";
      readonly index: number;
      readonly failure: EditFailure;
    }
  | {
      readonly ok: false;
      readonly reason: "unsafe_result";
      readonly issues: readonly ProcessDraftIssue[];
      readonly introduced: readonly Diagnostic[];
    };
export type ProcessDraftResult = ProcessDraft | ProcessDraftRefusal;

/** New supported graph only. No architecture/SQL writes and no caller-supplied compiler result or extra files. */
export async function planProcessDraft(
  files: FileSet,
  description: ProcessDescription,
  options: ProcessDraftOptions,
): Promise<ProcessDraftResult> {
  const generated = generateBpmn(description);
  if (!generated.ok) return { ok: false, reason: "invalid_description", issues: generated.issues };
  const base = await compile(files);
  return plan(files, description, options, base, generated.xml, false);
}
/** Existing DSL-only process: linear order and metadata come exclusively from the actual current compile. */
export async function planProcessDiagram(
  files: FileSet,
  process: ProcessKey,
  options: ProcessDraftOptions,
): Promise<ProcessDraftResult> {
  const base = await compile(files);
  const derived = descriptionOfDslProcess(base.model, process, options.department);
  if (!derived.ok) return { ok: false, reason: "invalid_context", issues: derived.issues };
  const generated = generateBpmn(derived.description, derived.callActivities);
  if (!generated.ok) return { ok: false, reason: "invalid_description", issues: generated.issues };
  return plan(files, derived.description, options, base, generated.xml, true);
}
async function plan(
  files: FileSet,
  description: ProcessDescription,
  options: ProcessDraftOptions,
  base: CompileResult,
  xml: string,
  existing: boolean,
): Promise<ProcessDraftResult> {
  const process: ProcessKey = `process:${description.id}`;
  const path = options.bpmnPath ?? draftDiagramPath(description, files, base.model);
  const issues = contextIssues(files, description, options, base.model, path, existing);
  if (
    existing &&
    base.diagnostics.some(
      (d) => d.severity === "error" && d.code === "C4V-ID-001" && d.target === process,
    )
  )
    issues.push({ reason: "ambiguous_process", path: process });
  if (issues.length > 0)
    return { ok: false, reason: "invalid_context", issues: sortedIssues(issues) };
  const parsed = await parseBpmn(xml);
  if (!parsed.ok)
    return {
      ok: false,
      reason: "unsafe_result",
      issues: [{ reason: "invalid_bpmn", path }],
      introduced: [],
    };
  const order = new Map(stepOrder(parsed.document).map((id, index) => [id, index]));
  const tasks = description.nodes
    .filter((node) => node.kind === "task")
    .sort(
      (a, b) =>
        (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    );
  const operations: EditOperation[] = existing
    ? [{ op: "setProcessBpmn", process, bpmn: path }]
    : [
        {
          op: "addProcess",
          department: description.department,
          id: description.id,
          name: description.name,
          bpmn: path,
          steps: tasks.map(({ id, name }) => ({ id, name })),
        },
      ];
  for (const lane of description.lanes)
    operations.push({ op: "setLanePerformer", process, lane: lane.id, performer: lane.performer });
  if (!existing)
    for (const task of tasks) {
      const links = task.links;
      operations.push({
        op: "linkStep",
        process,
        step: task.id,
        ...(links?.system === undefined ? {} : { system: links.system }),
        ...(links?.reads === undefined ? {} : { reads: links.reads }),
        ...(links?.writes === undefined ? {} : { writes: links.writes }),
        ...(links?.via === undefined ? {} : { via: links.via }),
        ...(links?.manual === undefined ? {} : { manual: links.manual }),
      });
    }
  const extraChanges: FileChangeSet = { upsert: [{ path, content: xml }], delete: [] };
  const applied = await applyOperations(files, operations, {
    base,
    extraChanges,
    interview: { department: options.department },
  });
  if (!applied.ok)
    return {
      ok: false,
      reason: "operation_refused",
      index: applied.index,
      failure: applied.failure,
    };
  const unsafe = validateProcessDraftResult(applied, {
    department: options.department,
    generatedBpmnPaths: [path],
  });
  if (unsafe.length > 0)
    return { ok: false, reason: "unsafe_result", issues: unsafe, introduced: applied.introduced };
  // No approximation point: the analysis counts every reaching writer (ADR-0030).
  const openPoints: readonly ProcessDraftOpenPoint[] = [
    ...description.openPoints.map((point) => ({
      kind: "unsupported" as const,
      reason: point.reason,
      statement: point.statement,
    })),
  ];
  return {
    ok: true,
    process,
    description,
    operations,
    extraChanges,
    applied,
    openPoints,
    summary: {
      process,
      tasks: tasks.length,
      lanes: description.lanes.length,
      approximate: openPoints.some((point) => point.kind === "approximation"),
      openPoints,
    },
  };
}
/**
 * Where the diagram of a drafted process goes without a `bpmnPath`:
 * `departments/<id>/processes/<process id>.bpmn`. A process whose id is a Windows device name
 * (`aux`, `nul`, `prn`, `con`, `com1`, …) gets `<process id>-2.bpmn`, the suffix the web app
 * gives a taken path: Windows cannot check out `aux.bpmn`, and every write refuses such a path
 * (`isPortablePathSegment`). A path that is a case twin of a file of `files` or of a path
 * a process of `model` names (`caseFoldedPath`: process `O2C` beside `o2c.bpmn`) gets the next
 * suffix free in every spelling, as the web app's `newDiagramPath` does: every write refuses a
 * case twin. The very path taken as written stays refused (`path_exists`,
 * `path_referenced`), never renamed.
 */
function draftDiagramPath(
  description: ProcessDescription,
  files: FileSet,
  model: CompanyModel,
): string {
  /** Folded path → the spellings the files and the processes' `bpmn` paths have. */
  const spellings = new Map<string, Set<string>>();
  const named = elementsOfKind(model, "process").flatMap((process) =>
    process.bpmnFile === undefined ? [] : [process.bpmnFile],
  );
  for (const path of [...files.keys(), ...named]) {
    const folded = caseFoldedPath(path);
    const known = spellings.get(folded);
    if (known === undefined) spellings.set(folded, new Set([path]));
    else known.add(path);
  }
  const base = `departments/${description.department.slice(4)}/processes/${description.id}`;
  const first = isPortablePathSegment(`${description.id}.bpmn`) ? 1 : 2;
  const candidate = (suffix: number) => (suffix === 1 ? `${base}.bpmn` : `${base}-${suffix}.bpmn`);
  const twin = (path: string) =>
    [...(spellings.get(caseFoldedPath(path)) ?? [])].some((spelling) => spelling !== path);
  let suffix = first;
  while (
    suffix === first ? twin(candidate(suffix)) : spellings.has(caseFoldedPath(candidate(suffix)))
  )
    suffix++;
  return candidate(suffix);
}
/**
 * A path of the draft's department: a `.bpmn`, or (unless `bpmn`) a `.c4v` of it. A `written`
 * path must also be one Windows can check out (`isPortableWorkspacePath`: the write would
 * refuse `departments/con/…` or `…/aux.bpmn`); a deleted one need not.
 */
function scopedPath(path: string, department: OrgKey, bpmn = false, written = true): boolean {
  if (!isSafeWorkspacePath(path)) return false;
  if (written && !isPortableWorkspacePath(path)) return false;
  const kind = classifyFile(path);
  return (
    (kind.kind === "bpmn" || (!bpmn && kind.kind === "department")) &&
    `org:${kind.department}` === department
  );
}
/**
 * Reusable final safeguard: ordinary compile only reports a BPMN file no process names as info
 * (C4V-PR-008) and does not read it, so a compile without new errors is not this check.
 */
export function validateProcessDraftResult(
  applied: AppliedOperations,
  context: { readonly department: OrgKey; readonly generatedBpmnPaths: readonly string[] },
): readonly ProcessDraftIssue[] {
  const issues: ProcessDraftIssue[] = [];
  const deleted = new Set(applied.deleted);
  for (const path of [...applied.files.keys(), ...applied.deleted].sort())
    if (!scopedPath(path, context.department, false, !deleted.has(path)))
      issues.push({ reason: "invalid_path", path });
  for (const path of [...new Set(context.generatedBpmnPaths)].sort()) {
    if (!scopedPath(path, context.department, true)) issues.push({ reason: "invalid_path", path });
    const processes = elementsOfKind(applied.result.model, "process").filter(
      (process) => process.department === context.department && process.bpmnFile === path,
    );
    if (processes.length === 0) issues.push({ reason: "unreferenced_bpmn", path });
    for (const process of processes) {
      const coverage = applied.result.bpmnCoverage.find((item) => item.process === process.key);
      if (coverage === undefined) issues.push({ reason: "invalid_bpmn", path });
      else if (coverage.unmapped.length > 0) issues.push({ reason: "incomplete_coverage", path });
    }
  }
  if (introducesErrors(applied)) issues.push({ reason: "introduced_errors", path: "" });
  return sortedIssues(issues);
}
function contextIssues(
  files: FileSet,
  value: ProcessDescription,
  context: ProcessDraftOptions,
  model: CompanyModel,
  path: string,
  existing: boolean,
): ProcessDraftIssue[] {
  const issues: ProcessDraftIssue[] = [];
  const dept = parseElementKey(context.department);
  if (
    dept?.namespace !== "org" ||
    dept.segments.length !== 1 ||
    value.department !== context.department
  )
    issues.push({ reason: "department_mismatch", path: "department" });
  if (model.elements[value.department]?.kind !== "department")
    issues.push({ reason: "not_found", path: value.department });
  if (!scopedPath(path, context.department, true)) issues.push({ reason: "invalid_path", path });
  if (files.has(path)) issues.push({ reason: "path_exists", path });
  if (
    elementsOfKind(model, "process").some(
      (process) =>
        process.bpmnFile === path && (!existing || process.key !== `process:${value.id}`),
    )
  )
    issues.push({ reason: "path_referenced", path });
  const reference = (key: ElementKey, kinds: readonly ModelElement["kind"][]) => {
    const element = model.elements[key];
    if (element === undefined) issues.push({ reason: "not_found", path: key });
    else if (!kinds.includes(element.kind)) issues.push({ reason: "wrong_kind", path: key });
    else {
      // Another department's existing role may perform a lane, read-only (ADR-0017, 2026-11-11);
      // its other declarations (local systems, data) stay out of reach.
      const source = classifyFile(element.provenance.file);
      if (
        element.kind !== "role" &&
        source.kind === "department" &&
        `org:${source.department}` !== context.department
      )
        issues.push({ reason: "foreign_reference", path: key });
    }
  };
  for (const lane of value.lanes)
    reference(lane.performer, lane.performer === value.department ? ["department"] : ["role"]);
  for (const node of value.nodes)
    if (node.kind === "task") {
      if (node.links?.system !== undefined) reference(node.links.system, ["system", "module"]);
      for (const key of [...(node.links?.reads ?? []), ...(node.links?.writes ?? [])])
        reference(key, ["masterData", "attributeGroup", "transactionData"]);
      for (const key of node.links?.via ?? []) reference(key, ["interface"]);
    }
  return issues;
}

function sortedIssues(issues: readonly ProcessDraftIssue[]): readonly ProcessDraftIssue[] {
  return [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()].sort(
    (a, b) => {
      const left = `${a.path}\u0000${a.reason}`;
      const right = `${b.path}\u0000${b.reason}`;
      return compareStrings(left, right);
    },
  );
}
