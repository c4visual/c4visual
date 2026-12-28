import { createHash } from "node:crypto";
import {
  checkFileChanges,
  type FileChanges,
  type FileChangesLimits,
  INTERVIEW_DRAFT_MAX_OPERATIONS,
  type InterviewDocumentPoint,
  InterviewDraftPreview,
  InterviewOperationsSchema,
  ProcessDescriptionSchema,
} from "@c4visual/api-contract";
import type {
  AppliedOperations,
  ApplyResult,
  CompileResult,
  ProcessDraftResult,
} from "@c4visual/engine";
import {
  allElements,
  type CompanyModel,
  type Diagnostic,
  type DocumentKey,
  type DocumentList,
  type DocumentTarget,
  type FileSet,
  fieldHolderDepartments,
  fieldOperationDepartments,
  type InterviewOperation,
  isCatalogOperationKind,
  isDocumentFinding,
  isDocumentOperationKind,
  isElementKey,
  isSafeWorkspacePath,
  type KeyUserFieldOperation,
  keyUserFieldOperation,
  MEASURE_DATA_LINK_FIELDS,
  type ModelElement,
  type OrgKey,
  type ProcessDescription,
  type ProcessDraftSummary,
  type ProcessKey,
  parseElementKey,
  type StepSequences,
} from "@c4visual/model";
import { authorizeChange, exceptionAllows, type Principal } from "../auth/permissions.ts";
import { ApiProblem } from "../errors.ts";
import type { CompilePool, SessionAdmission } from "../model/compile-pool.ts";
import { maintainedByOfPlan } from "../write/maintained-by.ts";
import { modelReviewStatusChanges } from "../write/review-status-log.ts";
import {
  addsOnly,
  changedTextPoints,
  droppedLinePoint,
  isDocumentLink,
  isDocumentPoint,
  isDroppedLine,
  missingPart,
  ownPlaces,
  placesOperation,
  previewDocuments,
} from "./interview-document-links.ts";
import type {
  InterviewDocumentPlaces,
  InterviewProcessBinding,
  InterviewSessionContent,
  InterviewSessionOpenPoint,
} from "./session-types.ts";

/** JSONB may reorder object keys. Intent hashes must preserve array order, not object insertion order. */
export function draftIntentHash(value: unknown): string {
  const canonical = (item: unknown): string => {
    if (Array.isArray(item)) return `[${item.map(canonical).join(",")}]`;
    if (typeof item === "object" && item !== null)
      return `{${Object.keys(item)
        .sort()
        .filter((key) => Reflect.get(item, key) !== undefined)
        .map((key) => `${JSON.stringify(key)}:${canonical(Reflect.get(item, key))}`)
        .join(",")}}`;
    return JSON.stringify(item) ?? "null";
  };
  return createHash("sha256").update(canonical(value)).digest("hex");
}
export const ownDraftPath = (path: string, department: OrgKey) =>
  isSafeWorkspacePath(path) &&
  path.startsWith(`departments/${department.slice(4)}/`) &&
  (path.endsWith(".c4v") || path.endsWith(".bpmn"));
const refuse = (reason: string) =>
  new ApiProblem("conflict", "Draft cannot be safely replayed", { reason });
/** Whether an operation names a document as what it changes, whatever its kind. */
function namesDocument(operation: InterviewOperation): boolean {
  return Object.values(operation).some((value) => isElementKey(value, "document"));
}
/** The `reason` of an operation the interview may not plan: see {@link outsideInterview}. */
export const OUTSIDE_INTERVIEW = "outside_interview";
/**
 * An operation of the intent whose target, reference, path or diagram lies outside this
 * interview: a refusal of that operation (`reason` {@link OUTSIDE_INTERVIEW}, `index` its place
 * in the whole intent when one operation is to blame, `batchIndex` its place in the request's own
 * batch), never a lost permission. A bare `forbidden` stays the live authority's.
 */
function outside(message: string, index?: number, batchIndex?: number): ApiProblem {
  return new ApiProblem("forbidden", message, {
    reason: OUTSIDE_INTERVIEW,
    ...(index === undefined ? {} : { index }),
    ...(batchIndex === undefined ? {} : { batchIndex }),
  });
}
const CALLED_PROCESS = "A step's called process is not part of the interview";
const DOCUMENTS_OUTSIDE = "Documents are not part of the interview";
/**
 * Refuses a `linkStep` with `calls` (key or `null`; ADR-0022 update 2026-12-23): the interview
 * neither asks about nor writes a step's called process, on the manual route and a replayed
 * intent alike. The batch checks its operations before it routes them, because the redraw of a
 * generated diagram copies the fields it knows and would drop this one without a word.
 */
export function refuseCalledProcess(
  operation: InterviewOperation,
  index: number,
  batchIndex?: number,
): void {
  if (operation.op === "linkStep" && operation.calls !== undefined)
    throw outside(CALLED_PROCESS, index, batchIndex);
}
/** Each step that calls a process, as one text per process, step and called process. */
function calledProcesses(model: CompanyModel, department: OrgKey): Set<string> {
  return new Set(
    allElements(model).flatMap((element) =>
      element.kind === "process" && element.department === department
        ? element.steps.flatMap((step) =>
            step.calls === undefined ? [] : [JSON.stringify([element.key, step.id, step.calls])],
          )
        : [],
    ),
  );
}
/** Whether `error` is an operation the interview may not plan ({@link outside}). */
export function outsideInterview(error: unknown): error is ApiProblem {
  return (
    error instanceof ApiProblem &&
    error.code === "forbidden" &&
    typeof error.details === "object" &&
    error.details !== null &&
    Reflect.get(error.details, "reason") === OUTSIDE_INTERVIEW
  );
}
/** A diagram path the interview's own process may name: a `.bpmn` in the department's folder. */
const ownDiagram = (path: string, department: OrgKey) =>
  ownDraftPath(path, department) && path.endsWith(".bpmn");
export function overlayDraft(base: FileSet, applied: AppliedOperations): FileSet {
  const files = new Map([...base, ...applied.files]);
  for (const path of applied.deleted) files.delete(path);
  return files;
}
function appliedOrThrow(
  result: ApplyResult,
  placeOf: (index: number) => number = (index) => index,
): AppliedOperations {
  if (!result.ok)
    throw new ApiProblem("invalid_edit", "Draft operation was refused", {
      index: placeOf(result.index),
      ...result.failure,
    });
  return result;
}
/**
 * The operations with `reviewStatus "draft"` on every `addProcess` (ADR-0017 update
 * 2026-12-12): every process an interview creates starts as a draft, whatever the draft step
 * sent. Written into the intent itself, never applied at planning time, so a stored intent,
 * also one stored before the rule, replays to the plan it was confirmed with (#420).
 */
export function asDraftProcesses(
  operations: readonly InterviewOperation[],
): readonly InterviewOperation[] {
  return operations.map((operation) =>
    operation.op === "addProcess" ? { ...operation, reviewStatus: "draft" } : operation,
  );
}
/** Without what a client says about documents that stay: only the server's own answer is stored (ADR-0049 §3). */
function withoutAnswers(operations: readonly InterviewOperation[]): InterviewOperation[] {
  return operations.map((operation) => {
    if (operation.op !== "removeStep") return operation;
    const { keepDocuments: _given, ...rest } = operation;
    return rest;
  });
}
/** What the department's documents say, one text per declaration and per `describes` line. */
function documentStatements(model: CompanyModel, department: OrgKey): Set<string> {
  return new Set(
    allElements(model).flatMap((element) =>
      element.kind === "document" && element.department === department
        ? [
            JSON.stringify([
              element.key,
              element.name,
              element.documentKind,
              element.file,
              element.url,
            ]),
            ...element.describes.map(({ target, step }) =>
              JSON.stringify([element.key, target, step]),
            ),
          ]
        : [],
    ),
  );
}
function generatedOrThrow(result: ProcessDraftResult, offset = 0) {
  if (result.ok) return { ...result, operations: asDraftProcesses(result.operations) };
  if (result.reason === "operation_refused")
    throw new ApiProblem("invalid_edit", "Process operation was refused", {
      index: offset + result.index,
      ...result.failure,
    });
  if (result.reason === "unsafe_result" && result.introduced.some((d) => d.severity === "error"))
    throw new ApiProblem("compile_errors", "Process draft introduced errors", {
      introduced: result.introduced,
    });
  throw refuse(result.reason);
}
function validateBindings(
  content: InterviewSessionContent,
  original: FileSet,
  base: FileSet,
  department: OrgKey,
): InterviewProcessBinding[] {
  const bindings = [...(content.draft?.processes ?? [])].sort((a, b) => a.start - b.start);
  const paths = new Set<string>();
  const processes = new Set<ProcessKey>();
  let end = 0;
  for (const binding of bindings) {
    if (
      !Number.isSafeInteger(binding.start) ||
      !Number.isSafeInteger(binding.count) ||
      binding.start < end ||
      binding.count < 1 ||
      binding.start + binding.count > content.operations.length
    )
      throw refuse("invalid_process_binding");
    const segment = content.operations.slice(binding.start, binding.start + binding.count);
    const first = segment[0];
    // A generated segment declares its process; a drawn one names the DSL-only process's
    // new diagram and sets its lanes, so its links stay in the earlier DSL operations.
    const drawn = first?.op === "setProcessBpmn";
    if (
      first === undefined ||
      (first.op === "addProcess"
        ? `process:${first.id}` !== binding.process ||
          first.department !== department ||
          first.bpmn !== binding.path
        : first.op !== "setProcessBpmn" ||
          first.process !== binding.process ||
          first.bpmn !== binding.path) ||
      binding.process !== `process:${binding.description.id}` ||
      binding.description.department !== department ||
      draftIntentHash(segment) !== binding.operationsHash
    )
      throw refuse("invalid_process_binding");
    if (
      segment
        .slice(1)
        .some(
          (op) =>
            (op.op !== "setLanePerformer" && (drawn || op.op !== "linkStep")) ||
            op.process !== binding.process,
        )
    )
      throw refuse("invalid_process_binding");
    if (
      !ownDraftPath(binding.path, department) ||
      !binding.path.endsWith(".bpmn") ||
      paths.has(binding.path) ||
      processes.has(binding.process) ||
      original.has(binding.path) ||
      base.has(binding.path)
    )
      throw refuse("generated_path_taken");
    if (!ProcessDescriptionSchema.safeParse(binding.description).success)
      throw refuse("invalid_process_binding");
    paths.add(binding.path);
    processes.add(binding.process);
    end = binding.start + binding.count;
  }
  if (
    content.generatedBpmn.length !== paths.size ||
    new Set(content.generatedBpmn.map((file) => file.path)).size !== paths.size ||
    content.generatedBpmn.some((file) => !paths.has(file.path))
  )
    throw refuse("unowned_generated_artifact");
  return bindings;
}
const REFERENCE_FIELDS = new Set([
  "department",
  "element",
  "role",
  "by",
  "target",
  "source",
  "middleware",
  "group",
  "local",
  "process",
  "performer",
  "partOf",
  "system",
  "carries",
  "reads",
  "writes",
  "via",
  "sites",
  "capabilities",
  "usedBy",
  "measures",
  "recipients",
  "measure",
  "report",
  "valueStream",
  "stage",
  "followUp",
]);
const TARGET_FIELDS = new Set([
  "department",
  "element",
  "role",
  "by",
  "local",
  "process",
  "measure",
  "report",
]);
/**
 * Another department's existing, reviewed element of `kind` in its own folder: a role a step,
 * lane or report recipient may name (ADR-0017, 2026-11-11), a KPI a report may list (2026-11-28),
 * the department itself, which a report may name as a recipient, or a process a process of this
 * department may name as its follow-up (2026-12-06).
 */
function foreignDepartmentElement(
  element: ModelElement,
  kind: "role" | "measure" | "department" | "process",
): boolean {
  return (
    element.kind === kind &&
    (kind !== "department" || element.key === element.provenance.department) &&
    !element.provenance.local &&
    element.provenance.department !== undefined &&
    ownDraftPath(element.provenance.file, element.provenance.department)
  );
}
/**
 * Whether a key-user field operation (ADR-0041) targets data of the interview's department, on
 * `model` (the compile of the files planned on, never the draft's result, as the key-user forms): a
 * catalog group or object it maintains, catalog transaction data its own steps write
 * (`fieldOperationDepartments`), or the department's own local data and its fields.
 */
export function interviewFieldTarget(
  model: CompanyModel,
  operation: KeyUserFieldOperation,
  department: OrgKey,
): boolean {
  const key = operation.op === "addField" ? operation.data : operation.element;
  const element = (model.elements as Readonly<Record<string, ModelElement | undefined>>)[key];
  if (element !== undefined && ownDraftPath(element.provenance.file, department))
    return operation.op === "addField"
      ? ["masterData", "attributeGroup", "transactionData"].includes(element.kind)
      : element.kind === "field";
  const departments =
    operation.op === "addField"
      ? fieldHolderDepartments(model, operation.data)
      : fieldOperationDepartments(model, operation);
  return departments.includes(department.slice(4));
}
/** Where the interview puts a document; `at`: asked for by this request, at that place of its operations. */
interface PlacedDocument extends InterviewDocumentPlaces {
  readonly at?: number;
}
/** Match the existing interview tools' reference scope for the manual API too. Text is never
 * interpreted as a key; only named reference fields of the strict operation vocabulary are read. */
function scopedOperation(
  operation: InterviewOperation,
  model: CompanyModel,
  department: OrgKey,
  index: number,
  /** The documents the interview reads (ADR-0017, 2026-12-28); none in every other interview. */
  chosen: ReadonlySet<string>,
): void {
  if (operation.op === "promoteLocal" || operation.op === "mapLocal")
    throw outside("Catalog promotion and mapping belong to Expert review", index);
  // Deleting, archiving and restoring a process (ADR-0022 update 2026-12-06) are the process
  // page's and the editor's.
  if (operation.op === "removeProcess")
    throw outside("Deleting a process belongs to the process page, not the interview", index);
  if (operation.op === "archiveProcess" || operation.op === "restoreProcess")
    throw outside("Archiving a process belongs to the process page, not the interview", index);
  // One document operation is open (ADR-0022 update 2026-12-28): where a document the interview reads belongs,
  // to processes of this department and their steps. Its text, name, kind and file stay, and none is ever made or
  // deleted; a document stays for the department when its step goes.
  if (isDocumentOperationKind(operation.op)) {
    if (!isDocumentLink(operation) || !chosen.has(operation.document))
      throw outside(DOCUMENTS_OUTSIDE, index);
    if (operation.kind !== undefined || operation.file !== undefined || operation.url !== undefined)
      throw outside(DOCUMENTS_OUTSIDE, index);
    for (const { target } of operation.describes) {
      const element = model.elements[target];
      if (
        !target.startsWith("process:") ||
        (element !== undefined && (element.kind !== "process" || element.department !== department))
      )
        throw outside("A document belongs to processes of this department only", index);
    }
    return;
  }
  if (operation.op === "removeStep" && operation.removeDocuments !== undefined)
    throw outside("An interview does not delete a document", index);
  // ADR-0017 update 2026-12-12 (#402): the interview marks its processes „Entwurf“ or „In
  // Abstimmung“ at most; „Abgestimmt“ and „Überarbeitung nötig“ are a review's verdict.
  if (
    operation.op === "setProcessReviewStatus" &&
    operation.status !== "draft" &&
    operation.status !== "in_review"
  )
    throw outside("An interview proposes the status draft or in_review only", index);
  // A KPI's data links are the Expert's modelling (ADR-0017, 2026-11-28): the interview drafts
  // only the business statements, on the manual route and a replayed intent alike.
  if (
    operation.op === "setMeasureField" &&
    MEASURE_DATA_LINK_FIELDS.some(
      (key) => (operation as unknown as Record<string, unknown>)[key] !== undefined,
    )
  )
    throw outside("A KPI's data links belong to Experts", index);
  refuseCalledProcess(operation, index);
  if (isCatalogOperationKind(operation.op)) {
    // ADR-0041: the one catalog change an interview plans beside `setMaintainedBy` is a
    // key user's field operation on the department's data; its planned path is checked again.
    const field = keyUserFieldOperation(operation);
    if (field === undefined) throw outside("Catalog operations belong to Experts", index);
    if (!interviewFieldTarget(model, field, department))
      throw outside("The field's data is outside this interview", index);
    return;
  }
  const visit = (value: unknown, field: string) => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, field);
      return;
    }
    if (typeof value === "string" && REFERENCE_FIELDS.has(field) && isElementKey(value)) {
      if (field === "department" && value !== department)
        throw outside("Mutation department is outside this interview", index);
      const element = model.elements[value];
      if (element === undefined) return; // Real sequential planning resolves same-draft creates.
      // Another department's existing role may perform a step or lane or receive a report, the
      // department itself may receive a report, its KPI may be listed in a report, and its
      // process may be a process's follow-up, read-only: none is ever a target, and nothing else
      // of that department is a reference (ADR-0017, 2026-11-11, 2026-11-28, 2026-11-29 and
      // 2026-12-06).
      if (
        ((field === "performer" || field === "recipients") &&
          foreignDepartmentElement(element, "role")) ||
        (field === "recipients" && foreignDepartmentElement(element, "department")) ||
        (field === "measures" && foreignDepartmentElement(element, "measure")) ||
        (field === "followUp" && foreignDepartmentElement(element, "process"))
      )
        return;
      const own = element.key === department || ownDraftPath(element.provenance.file, department);
      const catalog =
        isSafeWorkspacePath(element.provenance.file) &&
        element.provenance.file.startsWith("catalog/") &&
        element.provenance.department === undefined;
      const target =
        TARGET_FIELDS.has(field) || (operation.op === "setMaintainedBy" && field === "group");
      if (
        (!own && !catalog) ||
        (target && !own && !(operation.op === "setMaintainedBy" && field === "group" && catalog))
      )
        throw outside("Operation target/reference is outside this interview", index);
      return;
    }
    if (typeof value === "object" && value !== null)
      for (const key of Object.keys(value)) visit(Reflect.get(value, key), key);
  };
  visit(operation, "");
}
export interface DraftPlanOptions {
  readonly sessionId: string;
  /** How a pool task waits for `sessionId`; `refuse` unless a participant preview. */
  readonly admission?: SessionAdmission;
  readonly department: OrgKey;
  readonly original: FileSet;
  readonly base: FileSet;
  /** The base's Markdown files: no operation of an interview changes them (ADR-0049). */
  readonly baseDocuments: DocumentList;
  readonly baseCommit: string | null;
  readonly content: InterviewSessionContent;
  readonly change?:
    | { readonly operations: readonly InterviewOperation[] }
    | { readonly description: ProcessDescription }
    | { readonly diagram: ProcessKey };
  readonly signal?: AbortSignal;
  /** Trusted deterministic confirmation/submit replay; never a request payload option. */
  readonly singleTask?: boolean;
  /** Fresh session/login/grants check before admission and after each worker wait. */
  readonly check: () => Promise<Principal>;
}
export interface PlannedInterviewDraft {
  readonly content: InterviewSessionContent;
  readonly files: FileSet;
  readonly compiled: CompileResult;
  /** Real worker output retained for the trusted confirmed proposal's staged write/gate. */
  readonly applied: AppliedOperations;
  readonly baseCompiled: CompileResult;
}
export class InterviewDraftPlanner {
  readonly pool: CompilePool;
  readonly limits: FileChangesLimits;
  constructor(pool: CompilePool, limits: FileChangesLimits) {
    this.pool = pool;
    this.limits = limits;
  }
  plan(input: DraftPlanOptions): Promise<PlannedInterviewDraft> {
    return this.run(input);
  }
  /** Read-only verification of a durable consent at its pinned base. This does not authorize
   * new Git content: that remains behind createInterview's live actor and execution admission. */
  verifyStored(
    input: Omit<DraftPlanOptions, "change" | "singleTask" | "check"> & {
      readonly verifyStored: () => Promise<void>;
    },
  ): Promise<PlannedInterviewDraft> {
    return this.run({ ...input, singleTask: true });
  }
  private async run(
    input:
      | DraftPlanOptions
      | (Omit<DraftPlanOptions, "change" | "check"> & {
          readonly change?: never;
          readonly verifyStored: () => Promise<void>;
        }),
  ): Promise<PlannedInterviewDraft> {
    const boundary = () => ("verifyStored" in input ? input.verifyStored() : input.check());
    const { sessionId, department, original, base, content, signal } = input;
    const documents = input.baseDocuments;
    const admission = input.admission ?? "refuse";
    let operations = [...content.operations];
    const read = content.documents ?? [];
    const chosen = new Set<string>(read.map(({ document }) => document));
    /** Where an operation of the request stands in the stored intent followed by the request's operations. */
    let positions: readonly number[] | undefined;
    const placeOf = (index: number) => positions?.[index] ?? index;
    let bindings = validateBindings(content, original, base, department);
    let artifacts = [...content.generatedBpmn];
    const worker = async <T>(run: () => Promise<T>) => {
      await boundary();
      if (signal?.aborted) throw refuse("interrupted");
      const result = await run();
      await boundary();
      if (signal?.aborted) throw refuse("interrupted");
      return result;
    };
    const verifyIntent = () => {
      if (operations.length > INTERVIEW_DRAFT_MAX_OPERATIONS)
        throw new ApiProblem("payload_too_large", "Interview draft exceeds 200 operations", {
          limit: INTERVIEW_DRAFT_MAX_OPERATIONS,
        });
      if (operations.length > 0 && !InterviewOperationsSchema.safeParse(operations).success)
        throw refuse("invalid_stored_intent");
      for (const [at, op] of operations.entries()) {
        const index = placeOf(at);
        if (
          op.op === "writeDepartmentText" &&
          (!ownDraftPath(op.path, department) || !op.path.endsWith(".c4v"))
        )
          throw outside("Fallback path is outside this interview", index);
        if (op.op === "writeDepartmentText" && op.mode === "create" && original.has(op.path))
          throw new ApiProblem("invalid_edit", "Original base files cannot be replaced", {
            index,
            reason: "file_exists",
            params: { file: op.path },
          });
        if (op.op === "setMaintainedBy" && op.department !== department)
          throw outside("Only this department's maintenance may change", index);
        if (
          (op.op === "setProcessBpmn" && op.bpmn !== null && !ownDiagram(op.bpmn, department)) ||
          (op.op === "addProcess" && op.bpmn !== undefined && !ownDiagram(op.bpmn, department))
        )
          throw outside("Process diagram is outside this interview", index);
      }
    };
    if (input.singleTask && input.change !== undefined)
      throw new TypeError("Single-task replay accepts existing intent only");
    if (input.singleTask) verifyIntent();
    const replayExtras: FileChanges = { upsert: artifacts, delete: [] };
    if (input.singleTask && artifacts.length) {
      const problem = checkFileChanges(replayExtras, this.limits);
      if (problem) throw new ApiProblem(problem.code, problem.message, problem.details);
    }
    const replay = input.singleTask
      ? await worker(() =>
          this.pool.replayInterviewOperations(
            sessionId,
            base,
            operations,
            { interview: { department }, documents, extraChanges: replayExtras },
            signal,
            admission,
          ),
        )
      : undefined;
    const baseCompiled =
      replay?.base ??
      (await worker(() =>
        this.pool.compileInterview(sessionId, base, documents, signal, admission),
      ));
    if (baseCompiled.model.elements[department]?.kind !== "department")
      throw refuse("department_missing");
    const verifyOperations = () => {
      verifyIntent();
      for (const [index, operation] of operations.entries())
        scopedOperation(operation, baseCompiled.model, department, placeOf(index), chosen);
    };
    // Where the documents belong is planned last, on the processes as the rest of the draft leaves them
    // (`interview-document-links.ts`), so the change goes in before it. A confirmed intent replays as it is.
    const stored = operations.length;
    const links = new Map<string, PlacedDocument>();
    if (!input.singleTask) {
      for (const place of content.documentPlaces ?? []) links.set(place.document, place);
      operations = operations.filter((operation) => !isDocumentLink(operation));
    }
    verifyOperations();
    if (input.change && "operations" in input.change) {
      const given = withoutAnswers(asDraftProcesses(input.change.operations));
      const places = operations.map((_, index) => index);
      for (const [index, operation] of given.entries()) {
        // Nothing else about a document either, such as its description: only the forms change that.
        if (!isDocumentLink(operation) && namesDocument(operation))
          throw outside(DOCUMENTS_OUTSIDE, stored + index);
        // Checked before it replaces what the draft had for the document.
        if (isDocumentOperationKind(operation.op))
          scopedOperation(operation, baseCompiled.model, department, stored + index, chosen);
        if (isDocumentLink(operation))
          links.set(operation.document, {
            document: operation.document,
            places: ownPlaces(baseCompiled.model, operation.document, operation.describes),
            at: stored + index,
          });
        else {
          operations.push(operation);
          places.push(stored + index);
        }
      }
      positions = places;
    }
    if (input.change && "description" in input.change) {
      const description = ProcessDescriptionSchema.parse(input.change.description);
      if (description.department !== department)
        throw outside("Process belongs to another department");
      const existing = bindings.find((binding) => binding.process === `process:${description.id}`);
      const start = existing?.start ?? operations.length;
      const prefix = operations.slice(0, start);
      const prefixPaths = new Set(
        bindings.filter((binding) => binding.start < start).map((binding) => binding.path),
      );
      const prefixExtras = {
        upsert: artifacts.filter((file) => prefixPaths.has(file.path)),
        delete: [],
      };
      const prefixApplied = appliedOrThrow(
        await worker(() =>
          this.pool.applyInterviewOperations(
            sessionId,
            base,
            prefix,
            { interview: { department }, documents, extraChanges: prefixExtras },
            signal,
            admission,
          ),
        ),
      );
      const generated = generatedOrThrow(
        await worker(() =>
          this.pool.planInterviewProcess(
            sessionId,
            overlayDraft(base, prefixApplied),
            description,
            { department, ...(existing ? { bpmnPath: existing.path } : {}) },
            signal,
            admission,
          ),
        ),
        start,
      );
      const file = generated.extraChanges.upsert[0];
      if (
        generated.extraChanges.upsert.length !== 1 ||
        generated.extraChanges.delete.length !== 0 ||
        file === undefined ||
        original.has(file.path) ||
        base.has(file.path)
      )
        throw refuse("generated_path_taken");
      const count = existing?.count ?? 0;
      operations = [
        ...operations.slice(0, start),
        ...generated.operations,
        ...operations.slice(start + count),
      ];
      const delta = generated.operations.length - count;
      bindings = bindings
        .filter((binding) => binding !== existing)
        .map((binding) => ({
          ...binding,
          start: binding.start >= start + count ? binding.start + delta : binding.start,
        }));
      bindings.push({
        process: generated.process,
        path: file.path,
        start,
        count: generated.operations.length,
        operationsHash: draftIntentHash(generated.operations),
        description: generated.description,
      });
      bindings.sort((a, b) => a.start - b.start);
      artifacts = [...artifacts.filter((artifact) => artifact.path !== file.path), file].sort(
        (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
      );
    }
    if (input.change && "diagram" in input.change) {
      // A DSL-only process: the diagram follows the steps the whole draft gives it, so it
      // is planned on the complete current intent and appended as its own drawn segment.
      const process = input.change.diagram;
      if (bindings.some((binding) => binding.process === process))
        throw new ApiProblem("conflict", "Process already has a generated diagram", {
          reason: "already_has_bpmn",
        });
      const current = appliedOrThrow(
        await worker(() =>
          this.pool.applyInterviewOperations(
            sessionId,
            base,
            operations,
            {
              interview: { department },
              documents,
              extraChanges: { upsert: artifacts, delete: [] },
            },
            signal,
            admission,
          ),
        ),
      );
      const start = operations.length;
      const generated = generatedOrThrow(
        await worker(() =>
          this.pool.planInterviewProcessDiagram(
            sessionId,
            overlayDraft(base, current),
            process,
            { department },
            signal,
            admission,
          ),
        ),
        start,
      );
      const file = generated.extraChanges.upsert[0];
      if (
        generated.process !== process ||
        generated.extraChanges.upsert.length !== 1 ||
        generated.extraChanges.delete.length !== 0 ||
        file === undefined ||
        original.has(file.path) ||
        base.has(file.path)
      )
        throw refuse("generated_path_taken");
      operations.push(...generated.operations);
      bindings.push({
        process,
        path: file.path,
        start,
        count: generated.operations.length,
        operationsHash: draftIntentHash(generated.operations),
        description: generated.description,
      });
      artifacts = [...artifacts, file].sort((a, b) =>
        a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
      );
    }
    /** The places this plan drops, named for the person. */
    const dropped: InterviewDocumentPoint[] = [];
    const processOperations = operations;
    const processPlaces = positions ?? operations.map((_, index) => index);
    /** The places as the last operations, beside the lines the documents have in `model`. */
    const place = (model: CompanyModel) => {
      const kept = placed.filter(
        ({ document, places }) => ownPlaces(baseCompiled.model, document, places).length > 0,
      );
      operations = [...processOperations, ...kept.map((entry) => placesOperation(model, entry))];
      positions = [
        ...processPlaces,
        ...kept.map(({ at }, index) => at ?? processOperations.length + index),
      ];
    };
    /** Drops the places `gone` finds without their process or step; one just asked for is refused instead. */
    const settle = (gone: (place: DocumentTarget) => ReturnType<typeof missingPart>) => {
      placed = placed.flatMap((entry) => {
        const document = read.find((item) => item.document === entry.document);
        const places = entry.places.filter((target) => {
          const reason = gone(target);
          if (reason === undefined || document === undefined) return true;
          if (entry.at !== undefined)
            throw new ApiProblem("invalid_edit", "The document's process or step is not there", {
              index: entry.at,
              reason: "not_found",
              params: {
                element: target.target,
                ...(target.step === undefined ? {} : { step: target.step }),
              },
            });
          dropped.push(
            droppedLinePoint(reason, document, target, [
              content.draft?.preview,
              baseCompiled.model,
            ]),
          );
          return false;
        });
        return places.length === 0 && entry.at === undefined ? [] : [{ ...entry, places }];
      });
    };
    let placed: readonly PlacedDocument[] = [];
    if (!input.singleTask) {
      placed = [...links.values()]
        // A document `main` no longer has is told below (`changedTextPoints`), its places go with it.
        .filter(
          ({ document, at }) =>
            at !== undefined || baseCompiled.model.elements[document]?.kind === "document",
        )
        .sort((a, b) => (a.document < b.document ? -1 : 1));
      // A process that went to another department on `main` meanwhile is gone for this interview.
      settle(({ target }) => {
        const process = baseCompiled.model.elements[target];
        return process !== undefined &&
          (process.kind !== "process" || process.department !== department)
          ? "process_gone"
          : undefined;
      });
      place(baseCompiled.model);
    }
    verifyOperations();
    const extras: FileChanges = { upsert: artifacts, delete: [] };
    if (artifacts.length) {
      const problem = checkFileChanges(extras, this.limits);
      if (problem) throw new ApiProblem(problem.code, problem.message, problem.details);
    }
    const apply = () =>
      worker(() =>
        this.pool.applyInterviewOperations(
          sessionId,
          base,
          operations,
          { interview: { department }, documents, extraChanges: extras },
          signal,
          admission,
        ),
      );
    let result = replay?.applied ?? (await apply());
    if (input.singleTask) {
      if (result.ok)
        for (const [index, operation] of operations.entries())
          if (
            isDocumentLink(operation) &&
            !addsOnly(
              operation,
              baseCompiled,
              result.result,
              department,
              "verifyStored" in input ? undefined : (content.documentPlaces ?? []),
            )
          )
            throw new ApiProblem("invalid_edit", "The document got another place on main", {
              index,
              reason: "unsupported_operation",
              params: { op: operation.op },
            });
    } else if (placed.length > 0) {
      const lost = (compiled: CompileResult) =>
        placed.some(({ places }) =>
          places.some((target) => missingPart(compiled, department, target) !== undefined),
        );
      if (result.ok ? lost(result.result) : result.index >= processOperations.length) {
        // Seldom: a step a document names is gone. The processes alone say which, and which lines of `main`
        // went with a step the draft takes away; then the rest is planned again.
        operations = processOperations;
        positions = processPlaces;
        const { result: compiled } = appliedOrThrow(await apply(), placeOf);
        settle((target) => missingPart(compiled, department, target));
        place(compiled.model);
        result = await apply();
      }
    }
    const applied = appliedOrThrow(result, placeOf);
    // With the answer "it stays" for each document that lost its last line (ADR-0049 §3): stored in the intent, so it
    // is confirmed, replayed and shown in the review by the document's name.
    operations = [...applied.operations];
    const paths = [
      ...new Set([
        ...applied.edits.flatMap((edit) => [
          ...edit.files.map((item) => item.file),
          ...edit.creates.map((item) => item.file),
          ...edit.deletes,
        ]),
        ...applied.files.keys(),
        ...applied.deleted,
        ...artifacts.map((file) => file.path),
      ]),
    ].sort();
    const maintenance = maintainedByOfPlan(
      operations,
      applied,
      artifacts.map((file) => file.path),
      { model: baseCompiled.model },
    );
    const own = new Set([department.slice(4)]);
    for (const path of paths)
      if (
        !ownDraftPath(path, department) &&
        !maintenance.some((item) => item.path === path && exceptionAllows(item, own))
      )
        throw outside("Planned path is outside this interview");
    // An own process names only a diagram of the department's own folder, whichever operation
    // or free text made it name one: another department's diagram would reach the preview and
    // the provider through its steps. A diagram the base already gave the process stays.
    const named = new Map(
      allElements(baseCompiled.model).flatMap((element) =>
        element.kind === "process" ? [[element.key, element.bpmnFile] as const] : [],
      ),
    );
    for (const element of allElements(applied.result.model))
      if (
        element.kind === "process" &&
        (element.department === department || ownDraftPath(element.provenance.file, department)) &&
        element.bpmnFile !== undefined &&
        !ownDiagram(element.bpmnFile, department) &&
        named.get(element.key) !== element.bpmnFile
      )
        throw outside("Process diagram is outside this interview");
    // Whatever wrote it (an operation or free text, #424): an own process ends up „Entwurf“ or
    // „In Abstimmung“ at most and keeps its status (ADR-0017 update 2026-12-12).
    for (const change of modelReviewStatusChanges(
      baseCompiled.model,
      applied.result.model,
      applied.renamedKeys,
    )) {
      const element = applied.result.model.elements[change.process];
      if (element?.kind !== "process" || element.department !== department) continue;
      if (change.new !== "draft" && change.new !== "in_review")
        throw outside("An interview proposes the status draft or in_review only");
    }
    // Free text could declare a step with `calls` as well: only the ones the base has may stand.
    const known = calledProcesses(baseCompiled.model, department);
    for (const called of calledProcesses(applied.result.model, department))
      if (!known.has(called)) throw outside(CALLED_PROCESS);
    // Nor does it declare or change a document; a step that goes only takes lines away.
    // The lines the interview adds to the documents it reads are the one exception, checked above.
    const stated = documentStatements(baseCompiled.model, department);
    for (const operation of operations)
      if (isDocumentLink(operation))
        for (const { target, step } of operation.describes)
          stated.add(JSON.stringify([operation.document, target, step]));
    for (const statement of documentStatements(applied.result.model, department))
      if (!stated.has(statement)) throw outside(DOCUMENTS_OUTSIDE);
    if ("verifyStored" in input) await input.verifyStored();
    else {
      const principal = await input.check();
      const permission = authorizeChange(principal, {
        action: "propose",
        target: "main",
        paths,
        transport: "interview",
        maintainedBy: maintenance,
      });
      if (!permission.allowed)
        throw new ApiProblem("forbidden", "Live interview access changed", {
          reason: permission.reason,
        });
    }
    const changes: FileChanges = {
      upsert: [...applied.files].map(([path, content]) => ({ path, content })),
      delete: [...applied.deleted],
    };
    if (changes.upsert.length || changes.delete.length) {
      const problem = checkFileChanges(changes, this.limits);
      if (problem) throw new ApiProblem(problem.code, problem.message, problem.details);
    }
    const introduced = applied.introduced.filter((d) => d.severity === "error");
    if (introduced.length)
      throw new ApiProblem("compile_errors", "Draft introduces errors", {
        introduced: introduced
          .filter((d) => d.source !== undefined && ownDraftPath(d.source.file, department))
          .map((d) => ({
            code: d.code,
            severity: d.severity,
            params: {},
            ...(d.source === undefined ? {} : { source: d.source }),
          })),
      });
    const files = overlayDraft(base, applied);
    for (const artifact of artifacts) {
      const own = allElements(applied.result.model).filter(
        (element) =>
          element.kind === "process" &&
          element.department === department &&
          element.bpmnFile === artifact.path,
      );
      if (own.length === 0) throw refuse("unreferenced_bpmn");
      for (const process of own) {
        const coverage = applied.result.bpmnCoverage.find((item) => item.process === process.key);
        if (coverage === undefined || coverage.unmapped.length > 0)
          throw refuse("incomplete_bpmn_coverage");
      }
    }
    const processSummaries: ProcessDraftSummary[] = bindings.map((binding) => {
      const process = applied.result.model.elements[binding.process];
      if (
        process?.kind !== "process" ||
        process.department !== department ||
        process.bpmnFile !== binding.path
      )
        throw refuse("process_binding_changed");
      const described = binding.description.nodes.filter((node) => node.kind === "task");
      if (
        described.length !== process.steps.length ||
        described.some((node) => !process.steps.some((step) => step.id === node.id))
      )
        throw refuse("process_binding_changed");
      // The analysis counts every reaching writer, so a draft adds no approximation point of its
      // own; `approximate` stays for summaries stored by older versions (ADR-0030).
      const openPoints: ProcessDraftSummary["openPoints"] = [
        ...binding.description.openPoints.map((point) => ({
          kind: "unsupported" as const,
          ...point,
        })),
      ];
      // The binding's own drawn lane labels name its `setLanePerformer` summaries. A
      // replay of a summary stored before them keeps that older representation, so a frozen
      // consent's result hash stays the same.
      const stored = content.draft?.processSummaries.find(
        (summary) => summary.process === process.key,
      );
      const laneNames =
        input.change === undefined && stored !== undefined && stored.laneNames === undefined
          ? undefined
          : binding.description.lanes
              .filter((lane) => lane.name.trim() !== "")
              .map(({ id, name }) => ({ id, name }));
      return {
        process: process.key,
        tasks: process.steps.length,
        lanes: binding.description.lanes.length,
        ...(laneNames === undefined ? {} : { laneNames }),
        approximate: openPoints.some((point) => point.kind === "approximation"),
        openPoints,
      };
    });
    // Retire only the exact multiset previously owned by our typed process summaries.
    // Unexamined general statements/points remain; matching text is never interpreted or resolved.
    const previousOwned = new Map<string, number>();
    for (const point of content.draft?.processSummaries.flatMap((summary) => summary.openPoints) ??
      []) {
      const hash = draftIntentHash(point);
      previousOwned.set(hash, (previousOwned.get(hash) ?? 0) + 1);
    }
    const unrelated = content.openPoints.filter((point) => {
      const hash = draftIntentHash(point);
      const count = previousOwned.get(hash) ?? 0;
      if (count === 0) return true;
      previousOwned.set(hash, count - 1);
      return false;
    });
    // What the documents have to say: a dropped line until its document gets another place, and a text `main`
    // changed since the conversation read it.
    const replaced = new Set(
      [...links.values()].flatMap(({ document, at }) => (at === undefined ? [] : [document])),
    );
    const documentPoints: InterviewDocumentPoint[] = [
      ...content.openPoints
        .filter(isDroppedLine)
        .filter(({ document }) => !replaced.has(document as DocumentKey)),
      ...dropped,
      ...changedTextPoints(baseCompiled.model, read),
    ];
    const openPoints: InterviewSessionOpenPoint[] = [
      ...unrelated.filter((point) => !isDocumentPoint(point)),
      ...processSummaries.flatMap((summary) => summary.openPoints),
      ...new Map(documentPoints.map((point) => [draftIntentHash(point), point])).values(),
    ];
    const preview = compiledDraftPreview(
      input.baseCommit,
      department,
      files,
      applied.result,
      applied.planHash,
      // A pre-#1021 frozen intent must replay byte-for-byte. New drafts always receive the
      // metadata; historical intents without it retain that exact older representation.
      "verifyStored" in input && content.draft?.preview.findings === undefined
        ? undefined
        : scopedInterviewFindings(department, baseCompiled, applied),
      // Same rule for the earlier names of renamed own elements: a stored intent without them
      // replays without them.
      "verifyStored" in input && content.draft?.preview.previousNames === undefined
        ? undefined
        : renamedOwnElements(department, baseCompiled, applied.result),
      // Same rule for the processes whose diagram the interview generated.
      "verifyStored" in input && content.draft?.preview.generated === undefined
        ? undefined
        : generatedProcesses(bindings),
      content.documents === undefined
        ? undefined
        : previewDocuments(applied.result.model, content.documents),
    );
    if (Buffer.byteLength(JSON.stringify(preview), "utf8") > this.limits.maxBytes)
      throw new ApiProblem(
        "payload_too_large",
        "Compiled interview preview exceeds configured capacity",
      );
    return {
      files,
      compiled: applied.result,
      applied,
      baseCompiled,
      content: {
        ...content,
        operations,
        generatedBpmn: artifacts,
        summaries: applied.summaries,
        openPoints,
        ...(input.singleTask || content.documents === undefined
          ? {}
          : {
              documentPlaces: placed
                .filter(({ places }) => places.length > 0)
                .map(({ document, places }) => ({ document, places })),
            }),
        planHash: applied.planHash,
        draft: { preview, processes: bindings, processSummaries },
      },
    };
  }
}
export function compiledDraftPreview(
  baseCommit: string | null,
  department: OrgKey,
  files: FileSet,
  compiled: CompileResult,
  planHash: string | null,
  findings?: InterviewDraftPreview["findings"],
  previousNames?: InterviewDraftPreview["previousNames"],
  generated?: InterviewDraftPreview["generated"],
  /** Only for an interview that reads documents: they and what each is about. */
  documents?: InterviewDraftPreview["documents"],
): InterviewDraftPreview {
  // A process whose diagram lies outside the department (one the base already had) shows no
  // step names and no step sequence: both may come from that diagram.
  const foreignDiagram = (element: ModelElement) =>
    element.kind === "process" &&
    element.bpmnFile !== undefined &&
    !ownDiagram(element.bpmnFile, department);
  const elements = allElements(compiled.model)
    .filter(
      (element) =>
        // No document as an element (ADR-0049): the interview works with none.
        element.kind !== "document" &&
        (element.key === department || ownDraftPath(element.provenance.file, department)),
    )
    .map((element) =>
      element.kind === "process" && foreignDiagram(element)
        ? { ...element, steps: element.steps.map(({ name: _name, ...step }) => step) }
        : element,
    );
  const keys = new Set(elements.map((element) => element.key));
  // The catalog's fields only of the data the department maintains or writes (ADR-0041).
  const catalog = allElements(compiled.model)
    .filter(
      (element) =>
        isSafeWorkspacePath(element.provenance.file) &&
        element.provenance.file.startsWith("catalog/") &&
        element.kind !== "document" &&
        // No physical layer leaves through the interview.
        parseElementKey(element.key)?.namespace !== "schema" &&
        (element.kind !== "field" ||
          fieldHolderDepartments(compiled.model, element.group ?? element.parent).includes(
            department.slice(4),
          )),
    )
    .map(({ key, kind, name }) => ({ key, kind, name }));
  // Other departments' KPIs as key, kind, name and aliases only, so the interview names an
  // existing one instead of a duplicate (C4V-KPI-008) (ADR-0017, 2026-11-28).
  const foreignMeasures = allElements(compiled.model).flatMap((element) =>
    element.kind === "measure" &&
    element.department !== department &&
    foreignDepartmentElement(element, "measure")
      ? [
          {
            key: element.key,
            kind: element.kind,
            name: element.name,
            ...(element.aliases.length ? { aliases: [...element.aliases] } : {}),
          },
        ]
      : [],
  );
  // Other departments as key, kind and name only, so the interview names a department a report
  // goes to as that department (ADR-0017).
  const foreignDepartments = allElements(compiled.model)
    .filter(
      (element) => element.key !== department && foreignDepartmentElement(element, "department"),
    )
    .map(({ key, kind, name }) => ({ key, kind, name }));
  // Other departments' processes as key, kind, name and the stages they sit on only, so the
  // interview names an existing process as a follow-up (ADR-0017, 2026-12-06): no step, lane,
  // diagram, data, follow-up or finding.
  const foreignProcesses = allElements(compiled.model).flatMap((element) =>
    element.kind === "process" &&
    element.department !== department &&
    foreignDepartmentElement(element, "process")
      ? [
          {
            key: element.key,
            kind: element.kind,
            name: element.name,
            ...(element.stages.length ? { stages: [...element.stages] } : {}),
          },
        ]
      : [],
  );
  const processes = elements.filter((element) => element.kind === "process");
  // Another department's role that an own step or lane names as its performer, or an own report
  // as a recipient: key, kind and name only, so the participant sees its name (ADR-0017,
  // 2026-11-11 and 2026-11-28).
  const performers = new Set<string>([
    ...processes.flatMap((process) => [
      ...process.lanes.map((lane) => lane.performer),
      ...process.steps.flatMap((step) => (step.performer === undefined ? [] : [step.performer])),
    ]),
    ...elements.flatMap((element) => (element.kind === "report" ? element.recipients : [])),
  ]);
  const foreignRoles = allElements(compiled.model)
    .filter(
      (element) =>
        element.kind === "role" &&
        performers.has(element.key) &&
        !keys.has(element.key) &&
        foreignDepartmentElement(element, "role"),
    )
    .map(({ key, kind, name }) => ({ key, kind, name }));
  const stepSequences: StepSequences = Object.fromEntries(
    processes.flatMap((process) => {
      const sequence = compiled.stepSequences[process.key];
      if (sequence === undefined || foreignDiagram(process)) return [];
      // Not the names of the drawn tasks nobody linked: they serve the documents, which the interview does
      // not work with, and this goes to the provider (ADR-0017, ADR-0049 §8).
      const { tasks: _, ...told } = sequence;
      return [[process.key, told]];
    }),
  );
  const bpmn = processes.flatMap((process) => {
    const path = process.bpmnFile;
    if (path === undefined || !ownDraftPath(path, department) || !path.endsWith(".bpmn")) return [];
    const content = files.get(path);
    return content === undefined ? [] : [{ process: process.key, path, content }];
  });
  const diagnostics = compiled.diagnostics
    .filter(
      (d) =>
        // None about documents: the interview works with none (ADR-0049 §8).
        !isDocumentFinding(d) &&
        ((d.source !== undefined && ownDraftPath(d.source.file, department)) ||
          (d.target !== undefined && keys.has(d.target))),
    )
    .map((d) => ({
      code: d.code,
      severity: d.severity,
      ...(d.source !== undefined && ownDraftPath(d.source.file, department)
        ? { path: d.source.file }
        : {}),
    }));
  return InterviewDraftPreview.parse({
    baseCommit,
    planHash,
    department,
    elements,
    catalog: [
      ...catalog,
      ...foreignDepartments,
      ...foreignRoles,
      ...foreignMeasures,
      ...foreignProcesses,
    ],
    stepSequences,
    diagnostics,
    ...(findings === undefined ? {} : { findings }),
    ...(previousNames === undefined ? {} : { previousNames }),
    ...(generated === undefined ? {} : { generated }),
    ...(documents === undefined ? {} : { documents }),
    bpmn,
  });
}

/**
 * The base names of own elements the draft renames (a rename keeps the key, so steps and lanes
 * follow it): what the confirmation summary names as "heißt jetzt" (the participant's own
 * department only, nothing of another one). `undefined` when nothing is renamed.
 */
export function renamedOwnElements(
  department: OrgKey,
  base: CompileResult,
  draft: CompileResult,
): InterviewDraftPreview["previousNames"] {
  const own = (element: { readonly key: string; readonly provenance: { readonly file: string } }) =>
    element.key === department || ownDraftPath(element.provenance.file, department);
  const after = new Map(allElements(draft.model).map((element) => [element.key, element.name]));
  const renamed = allElements(base.model)
    .filter(own)
    .flatMap((element) => {
      const next = after.get(element.key);
      return next !== undefined && next !== element.name
        ? [[element.key, element.name] as const]
        : [];
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return renamed.length === 0 ? undefined : Object.fromEntries(renamed);
}

/**
 * The processes whose diagram this interview generated (described or drawn, its bindings), sorted:
 * a correction may rename their steps, never those of a diagram drawn before the interview.
 * `undefined` when there is none.
 */
export function generatedProcesses(
  bindings: readonly { readonly process: ProcessKey }[],
): InterviewDraftPreview["generated"] {
  const keys = [...new Set(bindings.map((binding) => binding.process))].sort();
  return keys.length === 0 ? undefined : keys;
}

/** No compiler/prose work runs on the HTTP thread: this projects the worker's actual results. */
function scopedInterviewFindings(
  department: OrgKey,
  base: CompileResult,
  applied: AppliedOperations,
): NonNullable<InterviewDraftPreview["findings"]> {
  // Without the documents, as the preview's elements.
  const all = [...allElements(base.model), ...allElements(applied.result.model)].filter(
    (element) => element.kind !== "document",
  );
  const own = all.filter(
    (element) => element.key === department || ownDraftPath(element.provenance.file, department),
  );
  const catalog = all.filter(
    (element) =>
      isSafeWorkspacePath(element.provenance.file) &&
      element.provenance.file.startsWith("catalog/"),
  );
  const ownKeys = new Set<string>(own.map((element) => element.key));
  const allowedKeys = new Set<string>([...own, ...catalog].map((element) => element.key));
  const names = Object.fromEntries([...catalog, ...own].map(({ key, name }) => [key, name]));
  // As in the preview's elements: no step names of a process whose diagram lies outside the
  // department (in the base or the draft), since they may come from that diagram.
  const foreignDiagrams = new Set(
    own.flatMap((element) =>
      element.kind === "process" &&
      element.bpmnFile !== undefined &&
      !ownDiagram(element.bpmnFile, department)
        ? [element.key]
        : [],
    ),
  );
  const steps = Object.fromEntries(
    own
      .filter((element) => element.kind === "process")
      .filter((process) => !foreignDiagrams.has(process.key))
      .map((process) => [
        process.key,
        Object.fromEntries(
          process.steps.flatMap((step) => (step.name === undefined ? [] : [[step.id, step.name]])),
        ),
      ]),
  );
  // These existing domain messages contain names/counts/step IDs, not file paths or DSL fragments.
  const safeCodes = new Set([
    "C4V-CAP-001",
    "C4V-IF-001",
    "C4V-IF-002",
    "C4V-IF-003",
    "C4V-LOC-001",
    "C4V-LOC-002",
    "C4V-MD-001",
    "C4V-MD-002",
    "C4V-MD-003",
    "C4V-MD-004",
    "C4V-PR-003",
    "C4V-PR-004",
    "C4V-PR-005",
    "C4V-SYS-001",
    "C4V-SYS-002",
  ]);
  const scoped = (diagnostics: readonly Diagnostic[]) =>
    diagnostics
      .filter(
        (d) =>
          // Without the findings about documents, as the elements above.
          !isDocumentFinding(d) &&
          ((d.source !== undefined && ownDraftPath(d.source.file, department)) ||
            (d.target !== undefined && ownKeys.has(d.target))),
      )
      .map((d) => {
        const safe =
          safeCodes.has(d.code) &&
          Object.values(d.params).every((value) =>
            (Array.isArray(value) ? value : [value]).every(
              (item) => typeof item !== "string" || !isElementKey(item) || allowedKeys.has(item),
            ),
          );
        return {
          code: d.code,
          severity: d.severity,
          ...(safe ? { params: d.params } : {}),
          ...(d.target !== undefined && allowedKeys.has(d.target) ? { target: d.target } : {}),
        };
      });
  const current = scoped(applied.result.diagnostics),
    introduced = scoped(applied.introduced),
    resolved = scoped(applied.resolved);
  const referenced = new Set<string>();
  for (const finding of [...current, ...introduced, ...resolved]) {
    if (finding.target !== undefined) referenced.add(finding.target);
    for (const value of Object.values(finding.params ?? {}))
      for (const item of Array.isArray(value) ? value : [value])
        if (typeof item === "string" && isElementKey(item)) referenced.add(item);
  }
  // Unrelated catalog additions/renames must not make the same displayed result look changed.
  return {
    current,
    introduced,
    resolved,
    names: Object.fromEntries(Object.entries(names).filter(([key]) => referenced.has(key))),
    steps: Object.fromEntries(Object.entries(steps).filter(([key]) => referenced.has(key))),
  };
}
