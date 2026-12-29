/** In-process interview tools. Never registered by createMcpServer; no provider or persistence. */
import {
  type ApiErrorCode,
  DocumentKeySchema,
  EditFailureSchema,
  EditOperationSchema,
  InterfaceTriggerSchema,
  InterviewLinkStepSchema,
  InterviewRemoveStepSchema,
  InterviewSetMeasureFieldSchema,
  InterviewSetProcessReviewStatusSchema,
  KeyUserAddFieldSchema,
  KeyUserSetFieldSchema,
  ProcessDescriptionSchema,
  WriteDepartmentTextSchema,
} from "@c4visual/api-contract";
import { closestAllowedValue, type PlannedDeclarations } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import {
  allElements,
  type CompanyModel,
  type Department,
  type Diagnostic,
  type DocumentKey,
  DSL_RESERVED_WORDS,
  type EditFailure,
  type EditOperationKind,
  type ElementKey,
  fieldHolderDepartments,
  fieldOperationDepartments,
  type InterviewOperation,
  isCatalogOperationKind,
  isDocumentFinding,
  isElementKey,
  isProcessDescriptionText,
  isSafeWorkspacePath,
  KNOWN_DATA_FORMATS,
  KNOWN_INTERFACE_PROTOCOLS,
  KNOWN_SYSTEM_CATEGORIES,
  keyUserFieldOperation,
  type Measure,
  type ModelElement,
  type OrgKey,
  PROCESS_DESCRIPTION_LIMITS,
  PROCESS_OPEN_POINT_REASONS,
  type Process,
  type ProcessDescription,
  type ProcessKey,
  type ProcessOpenPoint,
  type Role,
  textBytes,
} from "@c4visual/model";
import { z } from "zod";
import type { McpCompiled, McpContext } from "./context";
import { McpToolError, renderMcpMessage } from "./errors";
import { getFileTool } from "./tools/get-file";
import { listFilesTool } from "./tools/list-files";
import { searchElementsTool } from "./tools/search-elements";
import type { ToolCall, ToolDefinition } from "./tools/tool";

/** Engineering bounds, independent of provider tokens and the confirmed-submit operation limit. */
export const INTERVIEW_TOOL_LIMITS = {
  input: 64_000,
  output: 32_000,
  file: 16_000,
  files: 50,
  elements: 2_000,
  depth: 32,
  nodes: 10_000,
  issues: 16,
} as const;
export const INTERVIEW_DRAFT_TOOL_NAMES = [
  "search_elements",
  "list_files",
  "get_file",
  "draft_operation",
  "write_department_text",
  "draft_process",
  "draw_process_diagram",
  "draft_operations",
  "note_open_point",
  "resolve_open_point",
  "rename_process",
  "link_document",
] as const;
/** The most operations one `draft_operations` call applies together (one answer's changes). */
export const INTERVIEW_BATCH_OPERATIONS = 25;
export type InterviewDraftToolName = (typeof INTERVIEW_DRAFT_TOOL_NAMES)[number];

export type InterviewDraftOutcome =
  | {
      readonly ok: true;
      /** The places of documents this change took away with their step or process, by name. */
      readonly droppedLinks?: readonly {
        readonly document: string;
        readonly process?: string;
        readonly step?: string;
      }[];
    }
  /** `index`: the refused operation of a `draft_operations` batch. */
  | { readonly ok: false; readonly failure: EditFailure; readonly index?: number }
  /**
   * A refusal the host explains in its own fixed words (a drawn diagram, a role still referred
   * to, an open point that does not exist): never participant text or another department's data.
   */
  | {
      readonly ok: false;
      readonly refused: { readonly field: string; readonly reason: string };
      readonly index?: number;
    }
  | {
      readonly ok: false;
      readonly code: Extract<
        ApiErrorCode,
        | "compile_errors"
        | "ref_changed"
        | "forbidden"
        | "service_unavailable"
        | "payload_too_large"
        | "conflict"
      >;
      readonly introduced?: readonly Diagnostic[];
    };
/** Trusted server integration seam, not a session authorization or durable draft implementation. */
export interface InterviewDraftHost {
  readonly department: OrgKey;
  readonly locale: Locale;
  /**
   * The documents the interview starts from (ADR-0017 update 2026-12-28): `link_document` exists only
   * with them, so every other interview's tools stay as they are.
   */
  readonly documents?: readonly DocumentKey[];
  /** Recheck the live interview permission/fence on every call, before any snapshot or mutation. */
  authorize(): boolean | Promise<boolean>;
  /** Current validated draft model/files. The factory narrows this before reusing a reader. */
  snapshot(): Promise<{
    readonly compiled: McpCompiled;
    readonly files: ReadonlyMap<string, string>;
  }>;
  /** Atomically plan/compile the whole tentative draft and authorize EVERY actual planned path.
   * Refusals must leave it untouched; a grant/lease change must fence the final update. */
  applyOperation(operation: InterviewOperation): Promise<InterviewDraftOutcome>;
  /** Validate references, regenerate/preview atomically and authorize generated paths. */
  setProcess(description: ProcessDescription): Promise<InterviewDraftOutcome>;
  /** Generate the diagram of an own DSL-only process from its actual steps, with the same
   * validation, path authorization and replay as `setProcess`. */
  drawProcessDiagram(process: ProcessKey): Promise<InterviewDraftOutcome>;
  /** One answer's operations, planned in order and accepted together or not at all. */
  applyOperations(operations: readonly InterviewOperation[]): Promise<InterviewDraftOutcome>;
  /**
   * The keys each operation adds when planned in order on the draft the last `snapshot`
   * returned, as the planners allocate them (the engine's `plannedDeclarations`; the server runs
   * it in its compile pool). Nothing is applied. `draft_operations` asks it at most once per call.
   * Without planning capacity (an overloaded or closed pool) it answers `service_unavailable`,
   * like the other draft methods: the draft stays as it was and the call may be retried.
   */
  plannedDeclarations(
    operations: readonly InterviewOperation[],
  ): Promise<PlannedDeclarations | { readonly ok: false; readonly code: "service_unavailable" }>;
  /** Records an open point of the draft for the review. */
  noteOpenPoint(point: ProcessOpenPoint): Promise<InterviewDraftOutcome>;
  /** Removes the open point with exactly this statement (a process's or a noted one). */
  resolveOpenPoint(statement: string): Promise<InterviewDraftOutcome>;
}
const Issue = z.strictObject({
  field: z.string().max(256),
  reason: z.string().max(500),
  allowedValues: z.array(z.string().max(200)).max(32).optional(),
});
export const InterviewToolResultSchema = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), data: z.record(z.string(), z.unknown()) }),
  z.strictObject({
    ok: z.literal(false),
    error: z.strictObject({
      code: z.enum([
        "forbidden",
        "invalid_input",
        "planner_refused",
        "too_large",
        "not_found",
        "internal_error",
        "compile_errors",
        "ref_changed",
        "service_unavailable",
        "payload_too_large",
        "conflict",
      ]),
      issues: z.array(Issue).min(1).max(INTERVIEW_TOOL_LIMITS.issues),
    }),
  }),
]);
export type InterviewToolResult = z.infer<typeof InterviewToolResultSchema>;
export interface InterviewDraftTool {
  readonly name: InterviewDraftToolName;
  readonly description: string;
  readonly inputSchema: z.ZodType;
  readonly outputSchema: typeof InterviewToolResultSchema;
  run(input: unknown): Promise<InterviewToolResult>;
  /**
   * Several calls of this tool in a row, planned as one change instead of one each, with an answer for each in
   * their order. Only a tool that gains by it has this; the answers are those `run` would give.
   */
  runTogether?(inputs: readonly unknown[]): Promise<readonly InterviewToolResult[]>;
}
/**
 * The operations the interview drafts with, each with its form: the `shared` one of `EditOperationSchema`, or a
 * narrower one of its own. **An operation that is not named here never reaches the interview**, neither the schema
 * the provider gets nor what the draft accepts; adding one changes what the AI may propose (ADR-0017). The only others
 * are ADR-0041's two field operations in their key-user form (`DepartmentOperationSchema`).
 *
 * Named are the department operations, the KPI and report operations (ADR-0022 update 2026-11-28) and a process's place
 * and hand-offs (ADR-0017 update 2026-12-06) among them: a focus steers the questions, it grants nothing. Not named are
 * the catalog operations (ADR-0032), which are Experts' (ADR-0017: one department); `removeProcess`,
 * `archiveProcess` and `restoreProcess` (ADR-0022 updates 2026-12-06), which are the process page's and the editor's;
 * and the document operations (ADR-0022 update 2026-12-27).
 *
 * Forms of their own: `setMeasureField` (ADR-0017 update 2026-11-28: a KPI's business statements, never its data
 * links), `linkStep` (never `calls`, ADR-0022 update 2026-12-23), `removeStep` (never an answer for documents, update
 * 2026-12-27) and `setProcessReviewStatus` (`draft` or `in_review`, update 2026-12-12).
 */
const INTERVIEW_OPERATIONS: Readonly<Partial<Record<EditOperationKind, "shared" | z.ZodType>>> = {
  setDescription: "shared",
  ensureDepartment: "shared",
  addRole: "shared",
  updateRole: "shared",
  addUsage: "shared",
  removeUsage: "shared",
  addLocalSystem: "shared",
  addLocalInterface: "shared",
  addProcess: "shared",
  removeDeclaration: "shared",
  linkStep: InterviewLinkStepSchema,
  setLanePerformer: "shared",
  removeStep: InterviewRemoveStepSchema,
  setProcessBpmn: "shared",
  mapLocal: "shared",
  promoteLocal: "shared",
  setMaintainedBy: "shared",
  setDepartmentPartOf: "shared",
  setDepartmentSites: "shared",
  setProcessCategory: "shared",
  setProcessCapabilities: "shared",
  renameProcess: "shared",
  addMeasure: "shared",
  addReport: "shared",
  setMeasureField: InterviewSetMeasureFieldSchema,
  setReportField: "shared",
  setProcessStage: "shared",
  addFollowUp: "shared",
  removeFollowUp: "shared",
  declineHandOff: "shared",
  setProcessReviewStatus: InterviewSetProcessReviewStatusSchema,
};

function interviewForm(op: string): "shared" | z.ZodType | undefined {
  return Object.hasOwn(INTERVIEW_OPERATIONS, op)
    ? INTERVIEW_OPERATIONS[op as EditOperationKind]
    : undefined;
}

/**
 * The vocabulary the interview drafts with: `INTERVIEW_OPERATIONS` in the order of `EditOperationSchema`, plus
 * ADR-0041's two field operations in their key-user form: `addField` and `setElementField` on a field with only
 * what a key user sets. `operationAllowed` checks their target (data the department maintains or writes) and refuses
 * every other catalog operation.
 */
const DepartmentOperationSchema = z.discriminatedUnion("op", [
  ...EditOperationSchema.options.flatMap((option) => {
    const form = interviewForm(option.unwrap().shape.op.value);
    return form === undefined ? [] : [form === "shared" ? option : form];
  }),
  KeyUserAddFieldSchema,
  KeyUserSetFieldSchema,
] as unknown as typeof EditOperationSchema.options);
const SemanticInput = z.strictObject({ operation: DepartmentOperationSchema });
const BatchInput = z.strictObject({
  operations: z
    .array(DepartmentOperationSchema)
    .min(1)
    .max(INTERVIEW_BATCH_OPERATIONS)
    .describe(
      "Every operation of one answer, in order; later ones may use what earlier ones create. All are accepted together or none.",
    ),
});
const Statement = z
  .string()
  .refine(
    (value) => isProcessDescriptionText(value, PROCESS_DESCRIPTION_LIMITS.statement, true),
    "Expected nonempty plain text of at most 2,000 characters",
  );
const NoteInput = z.strictObject({
  statement: Statement.describe(
    "The open question or pending change in the participant's language, naming the process or element it concerns",
  ),
  reason: z
    .enum(PROCESS_OPEN_POINT_REASONS)
    .describe(
      "clarification for an open question; drawn_diagram for a change to a drawn diagram (a step renamed, added, removed or reordered); unknown_reference for an unknown performer or element",
    )
    .optional(),
});
const ResolveInput = z.strictObject({
  statement: Statement.describe(
    "The exact statement of an open point as currentDepartment.openPoints lists it",
  ),
});
const ProcessKeyInput = z
  .custom<ProcessKey>(
    (value) => typeof value === "string" && value.length <= 200 && isElementKey(value, "process"),
    "Expected an own process key such as process:order",
  )
  .describe("Key of an own process in this draft");
const RenameInput = z.strictObject({
  process: ProcessKeyInput,
  name: z
    .string()
    .refine(
      (value) => isProcessDescriptionText(value, PROCESS_DESCRIPTION_LIMITS.name),
      "Expected a nonempty one-line name of at most 200 characters",
    )
    .describe("The new business name, as the participant calls the process; no notes"),
});
const LinkDocumentInput = z.strictObject({
  document: DocumentKeySchema.describe("Key of a document in INTERVIEW DOCUMENTS"),
  describes: z
    .array(
      z.strictObject({
        process: ProcessKeyInput,
        step: z
          .string()
          .min(1)
          .max(200)
          .describe("The id of the step the document explains; left out: the process as a whole")
          .optional(),
      }),
    )
    .max(20)
    .describe(
      "Every place of the document; the list replaces what this interview gave it before. Empty leaves the document out",
    ),
});
const TextInput = z.strictObject({ operation: WriteDepartmentTextSchema });
const ProcessInput = z.strictObject({ description: ProcessDescriptionSchema });
const DiagramInput = z.strictObject({
  process: z
    .custom<ProcessKey>(
      (value) => typeof value === "string" && value.length <= 200 && isElementKey(value, "process"),
      "Expected an own process key such as process:order",
    )
    .describe("Key of an own process in this draft that has steps but no diagram yet"),
});
const reservedWords = new Set<string>(DSL_RESERVED_WORDS);
const triggerKinds = InterfaceTriggerSchema.options.flatMap((option) => {
  const discriminator = option.unwrap().shape.kind;
  return discriminator instanceof z.ZodEnum ? discriminator.options : [discriminator.value];
});
const RefFields = new Set([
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
  // A process's place and hand-offs (ADR-0043): the stage and value stream exist in the
  // catalog; a follow-up is an existing process, the own department's or another's (read-only).
  "valueStream",
  "stage",
  "followUp",
]);
const MutationFields = new Set(["element", "role", "by", "local", "process", "measure", "report"]);

function refused(
  code: Extract<InterviewToolResult, { ok: false }>["error"]["code"],
  field: string,
  reason: string,
): InterviewToolResult {
  return { ok: false, error: { code, issues: [{ field, reason }] } };
}
/** Count complete JSON before zod traverses it. No truncation, getters, toJSON or unbounded trees. */
function bounded(value: unknown, maximum: number): boolean {
  let nodes = 0;
  let size = 0;
  const seen = new Set<object>();
  const add = (amount: number) => {
    size += amount;
    return size <= maximum;
  };
  function string(item: string): boolean {
    // The raw length is a cheap lower bound, before scanning escapes or surrogate validity.
    if (item.length + 2 > maximum - size || !item.isWellFormed() || !add(2)) return false;
    for (let index = 0; index < item.length; index++) {
      const code = item.charCodeAt(index);
      const escaped = code === 0x22 || code === 0x5c || [8, 9, 10, 12, 13].includes(code);
      if (!add(escaped ? 2 : code < 0x20 ? 6 : 1)) return false;
    }
    return true;
  }
  function visit(item: unknown, depth: number): boolean {
    if (++nodes > INTERVIEW_TOOL_LIMITS.nodes || depth > INTERVIEW_TOOL_LIMITS.depth) return false;
    if (item === null) return add(4);
    if (typeof item === "boolean") return add(item ? 4 : 5);
    if (typeof item === "string") return string(item);
    if (typeof item === "number") return Number.isFinite(item) && add(String(item).length);
    if (typeof item !== "object" || seen.has(item)) return false;
    const array = Array.isArray(item);
    // JSON.stringify fills holes with null: cap length BEFORE descriptors/iteration/serialization.
    if (array && (item.length > INTERVIEW_TOOL_LIMITS.nodes || item.length > maximum)) return false;
    if (
      !array &&
      Object.getPrototypeOf(item) !== Object.prototype &&
      Object.getPrototypeOf(item) !== null
    )
      return false;
    seen.add(item);
    const descriptors = Object.getOwnPropertyDescriptors(item);
    const keys = Object.keys(descriptors);
    if (keys.length > INTERVIEW_TOOL_LIMITS.nodes || !add(2)) return false;
    if (array) {
      // Tool input is JSON, so sparse arrays and non-index properties have no valid wire form.
      if (keys.length !== item.length + 1 || !add(Math.max(0, item.length - 1))) return false;
      for (let index = 0; index < item.length; index++) {
        const descriptor = descriptors[index];
        if (!descriptor || !("value" in descriptor) || !visit(descriptor.value, depth + 1))
          return false;
      }
    } else {
      if (!add(Math.max(0, keys.length - 1))) return false;
      for (const key of keys) {
        const descriptor = descriptors[key];
        if (
          !descriptor ||
          !("value" in descriptor) ||
          !string(key) ||
          !add(1) ||
          !visit(descriptor.value, depth + 1)
        )
          return false;
      }
    }
    return true;
  }
  return visit(value, 0);
}
/** A draft_process lane's performer (`description.lanes.<n>.performer`). */
const LANE_PERFORMER_PATH = /^description\.lanes\.\d+\.performer$/;
/** The value at `path` of the raw tool input, read only through own data properties. */
function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let node = input;
  for (const segment of path) {
    if (typeof node !== "object" || node === null || typeof segment === "symbol") return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(node, segment);
    if (descriptor === undefined || !("value" in descriptor)) return undefined;
    node = descriptor.value;
  }
  return node;
}
/** A received value as a refusal names it: a string as written, anything else as JSON, bounded. */
function receivedText(value: unknown): string {
  const text = typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));
  return text.slice(0, 100);
}
/**
 * The refusal of a value outside a closed value set: the field, the value as sent and the
 * allowed values, in the reason and in `allowedValues`, so the model corrects it in the same
 * answer. The reason stays English like every interview tool reason (packages/mcp/CLAUDE.md); its
 * text is `ui:mcp.errors.interview.valueNotAllowed`.
 */
function valueIssue(
  field: string,
  value: unknown,
  values: readonly string[],
): z.infer<typeof Issue> {
  const allowed = values.slice(0, 32).map((item) => item.slice(0, 200));
  return {
    field,
    reason: renderMcpMessage(
      {
        key: "interview.valueNotAllowed",
        params: { field, value: receivedText(value), values: allowed },
      },
      "en",
    ).slice(0, 500),
    allowedValues: allowed,
  };
}
/**
 * The open value sets an interview operation writes (spec §7, §9): a local system's `category`, a
 * local interface's `protocol` and `format`. Any identifier is valid DSL there, but the known
 * values carry meaning: `protocol manual` is a Medienbruch (C4V-IF-002), a known `category` sets
 * the icon and the default level.
 */
const OPEN_VALUE_SETS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  addLocalSystem: { category: KNOWN_SYSTEM_CATEGORIES },
  addLocalInterface: { protocol: KNOWN_INTERFACE_PROTOCOLS, format: KNOWN_DATA_FORMATS },
};
/** The shortest open-set value checked: shorter ones are the domain's own words (`ftp`, `cpq`). */
const MIN_CHECKED_OPEN_VALUE = 4;
/** A refused open-set value and its memo (`<op>.<field>=<value>`). */
interface OpenValueIssue {
  readonly issue: z.infer<typeof Issue>;
  readonly memo: string;
}
/**
 * The refusal of an open-set value that is no known value but close to one, such as
 * `protocol manuell` for `manual`, which would lose its Medienbruch. Close is the compiler's rule for C4V-VAL-002 (`closestAllowedValue`), here also a value
 * that differs from a known one only in case (`Manual`); a value close to none (`hausintern`) or
 * shorter than four characters passes, the set stays open. `refused` is read only: every
 * operation of a call is checked against the values refused before the call, and the caller
 * records the memos of the issues it returns (`refusedOnce`).
 */
function openValueIssues(
  operation: InterviewOperation,
  prefix: string,
  refused: ReadonlySet<string>,
): OpenValueIssue[] {
  const found: OpenValueIssue[] = [];
  const sets = OPEN_VALUE_SETS[operation.op];
  if (sets === undefined) return found;
  for (const [name, known] of Object.entries(sets)) {
    const value = (operation as unknown as Readonly<Record<string, unknown>>)[name];
    if (typeof value !== "string" || value.length < MIN_CHECKED_OPEN_VALUE) continue;
    if (known.includes(value)) continue;
    const suggestion = closestAllowedValue(value, known);
    if (suggestion === undefined) continue;
    // Refused once: the same value sent again unchanged is the company's own word (spec §2).
    const memo = `${operation.op}.${name}=${value}`;
    if (refused.has(memo)) continue;
    const field = `${prefix}.${name}`;
    found.push({
      memo,
      issue: {
        field,
        reason: renderMcpMessage(
          {
            key: "interview.valueNotKnown",
            params: { field, value: receivedText(value), suggestion, values: known },
          },
          "en",
        ).slice(0, 500),
        allowedValues: [...known],
      },
    });
  }
  return found;
}
/**
 * The issues a call answers, at most `INTERVIEW_TOOL_LIMITS.issues`, with their memos recorded in
 * `refused`: only a value the call named counts as refused once, so a copy of it in another
 * operation of the call, or a near miss past the limit, is named again on the next call.
 */
function refusedOnce(found: readonly OpenValueIssue[], refused: Set<string>) {
  const answered = found.slice(0, INTERVIEW_TOOL_LIMITS.issues);
  for (const { memo } of answered) refused.add(memo);
  return answered.map(({ issue }) => issue);
}
function schemaIssues(
  error: z.ZodError,
  department: OrgKey,
  input: unknown,
): z.infer<typeof Issue>[] {
  const issues: z.infer<typeof Issue>[] = [];
  function add(issue: z.core.$ZodIssue, prefix: readonly PropertyKey[] = []) {
    const path = [...prefix, ...issue.path];
    const field = path.join(".").slice(0, 256);
    // A lane performer that is no role or department reference (null, omitted, a system, free
    // text), as sent for a step nobody named: the generic "Expected a bounded element reference"
    // would not help the agent keep the step. Name the department lane instead, once.
    if (issue.code === "invalid_union" && LANE_PERFORMER_PATH.test(field)) {
      if (issues.length < INTERVIEW_TOOL_LIMITS.issues && !issues.some((i) => i.field === field))
        issues.push({
          field,
          reason: `Expected a role key or exactly ${department}. When the participant does not know who performs these steps, use ${department} (the department lane) and add an openPoint with reason unknown_reference naming the unknown performer; keep the steps`,
          allowedValues: [department],
        });
    } else if (path.includes("trigger") && issues.length < INTERVIEW_TOOL_LIMITS.issues) {
      // A trigger object whose kind is no trigger kind names the kind it got.
      const kind = path.at(-1) === "kind" ? valueAt(input, path) : undefined;
      issues.push(
        typeof kind === "string"
          ? valueIssue(field, kind, triggerKinds)
          : {
              field,
              reason:
                "Expected a structured trigger object with a supported kind; schedule also requires schedule text",
              allowedValues: triggerKinds,
            },
      );
    } else if (issue.code === "invalid_union" && issue.errors.length) {
      for (const branch of issue.errors) for (const child of branch) add(child, path);
    } else if (issues.length < INTERVIEW_TOOL_LIMITS.issues) {
      // A value outside a closed set (process `category`, measure `aggregation`, a field `type`,
      // …: the model's lists, the compiler's C4V-VAL-001 sets) names the value it got.
      const values =
        issue.code === "invalid_value"
          ? issue.values
              .filter((v): v is string | number => typeof v === "string" || typeof v === "number")
              .map(String)
          : [];
      const sent = valueAt(input, path);
      issues.push(
        values.length && sent === undefined
          ? {
              field: field || "input",
              reason:
                `${field || "input"} is required. Allowed values: ${values.slice(0, 32).join(", ")}`.slice(
                  0,
                  500,
                ),
              allowedValues: values.slice(0, 32),
            }
          : values.length
            ? valueIssue(field || "input", sent, values)
            : { field: field || "input", reason: issue.message.slice(0, 500) },
      );
    }
  }
  for (const issue of error.issues) add(issue);
  return issues.length
    ? issues
    : [{ field: "input", reason: "Input does not match the strict tool schema" }];
}
/** What an accepted change took away from the documents, so the assistant places them again or says so. */
function droppedLinks(result: Extract<InterviewDraftOutcome, { ok: true }>) {
  return result.droppedLinks?.length ? { droppedLinks: result.droppedLinks } : {};
}
/** Expose only reason/field and a safe identifier suggestion, never arbitrary planner params. */
function plannerResult(
  result: InterviewDraftOutcome,
  op: InterviewOperation | undefined,
  ownPath: (path: string) => boolean,
  /** A `draft_operations` call: a refusal names `operations.<index>`. */
  batch = false,
): InterviewToolResult {
  if (result.ok)
    return {
      ok: true,
      data: {
        accepted: true,
        ...(op ? { op: op.op, freeText: op.op === "writeDepartmentText" } : { kind: "process" }),
        ...droppedLinks(result),
      },
    };
  const index = batch && "index" in result ? result.index : undefined;
  const prefix = index === undefined ? "operation" : `operations.${index}`;
  if ("refused" in result)
    return {
      ok: false,
      error: {
        code: "planner_refused",
        issues: [
          {
            field: result.refused.field.replace(/^operation(?=$|\.)/, prefix).slice(0, 256),
            reason: result.refused.reason.slice(0, 500),
          },
        ],
      },
    };
  if ("code" in result) {
    const reasons = {
      compile_errors:
        "Correct new compiler errors in the tentative draft; no draft update was accepted",
      ref_changed: "Draft revision changed; reload the current draft before retrying",
      forbidden: "Live interview permission or ownership changed; stop mutation",
      service_unavailable: "Draft service or compile capacity is unavailable; retry later",
      payload_too_large: "Reduce the tentative draft to the configured capacity before retrying",
      conflict: "Interview state changed; reload before retrying",
    } as const;
    const reason = reasons[result.code];
    if (!reason) throw new Error("Invalid host refusal code");
    const issues: z.infer<typeof Issue>[] = [{ field: "interview", reason }];
    if (result.code === "compile_errors") {
      // No raw message/params/foreign provenance from a whole-company compile. Only stable codes
      // located in own source are safe correction hints, not a complete diagnostic transcript.
      for (const diagnostic of result.introduced?.slice(0, INTERVIEW_TOOL_LIMITS.issues - 1) ??
        []) {
        if (
          !isDocumentFinding(diagnostic) &&
          diagnostic.source &&
          ownPath(diagnostic.source.file) &&
          /^C4V-[A-Z]+-[0-9]{3}$/.test(diagnostic.code)
        ) {
          issues.push({
            field: diagnostic.source.file.length <= 256 ? diagnostic.source.file : "operation",
            reason: diagnostic.code,
          });
        }
      }
    }
    return { ok: false, error: { code: result.code, issues } };
  }
  const failure = EditFailureSchema.parse(result.failure);
  const suggestion = failure.params.suggestion;
  const safe =
    typeof suggestion === "string" &&
    /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(suggestion) &&
    !reservedWords.has(suggestion);
  const field =
    failure.reason === "name_required"
      ? `${prefix}.name`
      : failure.reason === "invalid_id" || failure.reason === "id_taken"
        ? `${prefix}.id`
        : prefix;
  return {
    ok: false,
    error: {
      code: "planner_refused",
      issues: [{ field, reason: failure.reason, ...(safe ? { allowedValues: [suggestion] } : {}) }],
    },
  };
}

/** The key an operation declares with its explicit id, for the later operations of its batch. */
function declaredKey(operation: InterviewOperation, department: OrgKey): ElementKey | undefined {
  const id = "id" in operation ? operation.id : undefined;
  if (typeof id !== "string") return undefined;
  const scope = department.slice(4);
  switch (operation.op) {
    case "addRole":
      return `role:${scope}.${id}`;
    case "addProcess":
      return `process:${id}`;
    case "addLocalSystem":
      return `element:${scope}.${id}`;
    case "addLocalInterface":
      return `interface:${scope}.${id}`;
    // Measure and report ids are global (spec §4).
    case "addMeasure":
      return `measure:${id}`;
    case "addReport":
      return `report:${id}`;
    default:
      return undefined;
  }
}
/** The operations whose planner derives the new id from the name when `id` is absent. */
const ID_FROM_NAME = new Set<string>([
  "addRole",
  "addProcess",
  "addLocalSystem",
  "addLocalInterface",
  "addMeasure",
  "addReport",
]);
/** An operation that declares an element without an explicit `id`: only its planner knows the key. */
function derivesId(operation: InterviewOperation): boolean {
  const id = "id" in operation ? operation.id : undefined;
  return ID_FROM_NAME.has(operation.op) && typeof id !== "string";
}
/** `draft_process` takes the key of the process for its id as well (`process:order` for `order`), as every other tool names it. */
function withProcessId(input: unknown): unknown {
  if (typeof input !== "object" || input === null) return input;
  const { description } = input as { readonly description?: unknown };
  if (typeof description !== "object" || description === null) return input;
  const { id } = description as { readonly id?: unknown };
  return typeof id === "string" && id.startsWith("process:")
    ? { ...input, description: { ...description, id: id.slice("process:".length) } }
    : input;
}
export function createInterviewDraftTools(host: InterviewDraftHost): readonly InterviewDraftTool[] {
  if (
    !/^org:[A-Za-z_][A-Za-z0-9_]*$/.test(host.department) ||
    reservedWords.has(host.department.slice(4))
  )
    throw new Error("Invalid trusted interview department");
  const department = host.department;
  const documents: ReadonlySet<DocumentKey> = new Set(host.documents ?? []);
  /** Near misses of open value sets refused once; the same value sent again passes. */
  const refusedValues = new Set<string>();
  const prefix = `departments/${department.slice(4)}/`;
  const ownPath = (path: string, extension = ".c4v") =>
    isSafeWorkspacePath(path) && path.startsWith(prefix) && path.endsWith(extension);
  /** Another department's existing, reviewed element of its own folder. */
  const foreign = (element: ModelElement & { readonly department: OrgKey }): boolean =>
    !element.provenance.local &&
    element.provenance.department !== undefined &&
    element.provenance.department !== department &&
    element.department === element.provenance.department &&
    isSafeWorkspacePath(element.provenance.file) &&
    element.provenance.file.startsWith(`departments/${element.provenance.department.slice(4)}/`) &&
    element.provenance.file.endsWith(".c4v");
  /** Another department's role: a read-only performer and recipient (ADR-0017, 2026-11-11). */
  const foreignRole = (element: ModelElement): element is Role =>
    element.kind === "role" && foreign(element);
  /** Another department's KPI: read-only, a report may list it (ADR-0017, 2026-11-28). */
  const foreignMeasure = (element: ModelElement): element is Measure =>
    element.kind === "measure" && foreign(element);
  /**
   * Another department itself, declared in its own folder: read-only, a report may name it as a
   * recipient (ADR-0017).
   */
  const foreignDepartment = (element: ModelElement): element is Department =>
    element.kind === "department" &&
    element.key !== department &&
    foreign({ ...element, department: element.key });
  /**
   * Another department's process: read-only, a process of this department may name it as its
   * follow-up (ADR-0017 update 2026-12-06), never changed.
   */
  const foreignProcess = (element: ModelElement): element is Process =>
    element.kind === "process" && foreign(element);
  const departmentId = department.slice(4);
  async function scope() {
    const snapshot = await host.snapshot();
    const full = snapshot.compiled.result.model;
    const all = allElements(full);
    const elements = all.filter(
      (element) =>
        // No document as an element (ADR-0049): the interview works with none. The text of the
        // department's own `.c4v` files is read whole, as before.
        element.kind !== "document" &&
        (element.key === department ||
          ownPath(element.provenance.file) ||
          (isSafeWorkspacePath(element.provenance.file) &&
            element.provenance.file.startsWith("catalog/") &&
            element.provenance.file.endsWith(".c4v") &&
            element.provenance.department === undefined &&
            // No physical layer (ADR-0042): no `schema:` key or physical name leaves through the
            // interview, as in the host's catalog summary (ADR-0022 update 2026-11-29).
            !element.key.startsWith("schema:") &&
            // A catalog field only of the data the department maintains or writes (ADR-0041).
            (element.kind !== "field" ||
              fieldHolderDepartments(full, element.group ?? element.parent).includes(
                departmentId,
              )))),
    );
    const roles = all.filter(foreignRole);
    const measures = all.filter(foreignMeasure);
    const departments = all.filter(foreignDepartment);
    const processes = all.filter(foreignProcess);
    const foreignCount = roles.length + measures.length + departments.length + processes.length;
    if (elements.length + foreignCount > INTERVIEW_TOOL_LIMITS.elements)
      throw new McpToolError("too_large", { key: "interview.elementLimit" });
    const own = new Set<string>(
      elements.filter((e) => e.key === department || ownPath(e.provenance.file)).map((e) => e.key),
    );
    // Search returns only key/kind/name/local. Catalog description/tags are not searchable text;
    // no journey, diagnostic, provenance or arbitrary element-detail reader is offered here.
    // Another department contributes its roles, reduced to key and name (no description, tags,
    // count, usages or properties), its KPIs, reduced to key, name and aliases (no definition,
    // target, data link, report or finding), itself, reduced to key and name (no description,
    // parent, sites, usages or properties), its processes, reduced to key, name and the stages
    // they sit on (no step, lane, BPMN, data, follow-up or finding), and none of its other
    // elements.
    const model: CompanyModel = {
      elements: Object.fromEntries([
        ...elements.map((element) => [
          element.key,
          own.has(element.key) ? element : { ...element, description: undefined, tags: [] },
        ]),
        ...measures.map((measure): [string, Measure] => [
          measure.key,
          {
            kind: "measure",
            key: measure.key,
            id: measure.id,
            name: measure.name,
            department: measure.department,
            aliases: measure.aliases,
            caveats: [],
            questions: [],
            by: [],
            where: [],
            tags: [],
            properties: {},
            provenance: measure.provenance,
          },
        ]),
        ...departments.map((other): [string, Department] => [
          other.key,
          {
            kind: "department",
            key: other.key,
            id: other.id,
            name: other.name,
            sites: [],
            uses: [],
            tags: [],
            properties: {},
            provenance: other.provenance,
          },
        ]),
        ...processes.map((process): [string, Process] => [
          process.key,
          {
            kind: "process",
            key: process.key,
            id: process.id,
            name: process.name,
            department: process.department,
            capabilities: [],
            stages: process.stages,
            triggers: [],
            notTriggers: [],
            lanes: [],
            steps: [],
            tags: [],
            properties: {},
            provenance: process.provenance,
          },
        ]),
        ...roles.map((role): [string, Role] => [
          role.key,
          {
            kind: "role",
            key: role.key,
            id: role.id,
            name: role.name,
            department: role.department,
            uses: [],
            tags: [],
            properties: {},
            provenance: role.provenance,
          },
        ]),
      ]),
    } as CompanyModel;
    const files = new Map([...snapshot.files].filter(([path]) => ownPath(path)));
    if (files.size > INTERVIEW_TOOL_LIMITS.files)
      throw new McpToolError("too_large", { key: "interview.fileLimit" });
    const compiled: McpCompiled = {
      ref: "interview",
      result: {
        model,
        diagnostics: [],
        stepSequences: {},
        bpmnCoverage: [],
        stats: {
          files: { config: 0, catalog: 0, department: 0, bpmn: 0, document: 0, ignored: 0 },
          elements: elements.length + foreignCount,
          diagnostics: { error: 0, warning: 0, info: 0 },
        },
      },
    };
    const ctx: McpContext = {
      locale: host.locale,
      defaultRef: "interview",
      authorize: () => true,
      listRefs: async () => [],
      compiled: async (ref) => (ref === "interview" ? compiled : undefined),
      compileOverlay: async () => undefined,
      listFiles: async (ref) =>
        ref !== "interview"
          ? undefined
          : {
              ref,
              files: [...files].map(([path, content]) => ({ path, size: textBytes(content) })),
            },
      readFile: async (ref, path) => {
        if (ref !== "interview" || !ownPath(path))
          throw new McpToolError("forbidden", { key: "interview.readForbidden" });
        const content = files.get(path) ?? null;
        if (content !== null && content.length > INTERVIEW_TOOL_LIMITS.file)
          throw new McpToolError("too_large", { key: "interview.fileTooLarge" });
        return { ref, content };
      },
    };
    return {
      ctx,
      compiled,
      own,
      keys: new Set(elements.map((e) => e.key)),
      foreignRoles: new Set<string>(roles.map((role) => role.key)),
      foreignMeasures: new Set<string>(measures.map((measure) => measure.key)),
      foreignDepartments: new Set<string>(departments.map((other) => other.key)),
      foreignProcesses: new Set<string>(processes.map((process) => process.key)),
    };
  }
  type Scope = Awaited<ReturnType<typeof scope>>;
  function allowedReferences(value: unknown, current: Scope, field = ""): boolean {
    if (typeof value === "string")
      return (
        !RefFields.has(field) ||
        !isElementKey(value) ||
        current.keys.has(value) ||
        // A step or lane performer or a report's recipient may be another department's existing
        // role, a report's recipient also another department itself, and a report may list
        // another department's KPI: read-only references.
        ((field === "performer" || field === "recipients") && current.foreignRoles.has(value)) ||
        (field === "recipients" && current.foreignDepartments.has(value)) ||
        (field === "measures" && current.foreignMeasures.has(value)) ||
        // A follow-up may be another department's existing process (ADR-0017, 2026-12-06).
        (field === "followUp" && current.foreignProcesses.has(value))
      );
    if (Array.isArray(value)) return value.every((v) => allowedReferences(v, current, field));
    if (value === null || typeof value !== "object") return true;
    return Object.entries(value).every(([key, item]) => allowedReferences(item, current, key));
  }
  /**
   * A key-user field operation (ADR-0041) on data of this department: a catalog group or
   * object it maintains, catalog transaction data its own steps write, or its own local data. The
   * server checks it again on the planned-on files and authorizes the planned catalog path.
   */
  function fieldTargetAllowed(operation: InterviewOperation, current: Scope): boolean {
    const field = keyUserFieldOperation(operation);
    if (field === undefined) return false;
    const model = current.compiled.result.model;
    const key = field.op === "addField" ? field.data : field.element;
    const element = (model.elements as Readonly<Record<string, ModelElement | undefined>>)[key];
    if (element !== undefined && current.own.has(key))
      return field.op === "addField"
        ? ["masterData", "attributeGroup", "transactionData"].includes(element.kind)
        : element.kind === "field";
    const departments =
      field.op === "addField"
        ? fieldHolderDepartments(model, field.data)
        : fieldOperationDepartments(model, field);
    return departments.includes(departmentId);
  }
  function operationAllowed(operation: InterviewOperation, current: Scope): boolean {
    if (operation.op === "writeDepartmentText") return ownPath(operation.path);
    if (operation.op === "promoteLocal" || operation.op === "mapLocal") return false;
    if (isCatalogOperationKind(operation.op)) return fieldTargetAllowed(operation, current);
    if (interviewForm(operation.op) === undefined) return false;
    for (const [key, value] of Object.entries(operation)) {
      if (key === "department" && value !== department) return false;
      if (MutationFields.has(key) && typeof value === "string" && !current.own.has(value))
        return false;
      if (key === "bpmn" && typeof value === "string" && !ownPath(value, ".bpmn")) return false;
    }
    return allowedReferences(operation, current);
  }
  /** The answer to a call that threw. */
  function failed(error: unknown): InterviewToolResult {
    if (
      error instanceof McpToolError &&
      ["forbidden", "too_large", "not_found"].includes(error.code)
    )
      return refused(
        error.code as "forbidden" | "too_large" | "not_found",
        "input",
        "Requested data is unavailable in the bounded interview context",
      );
    return refused(
      "internal_error",
      "interview",
      "Tool failed; the draft remains subject to the host's atomic update contract",
    );
  }
  function tool<T extends z.ZodType>(
    name: InterviewDraftToolName,
    description: string,
    inputSchema: T,
    execute: (input: z.output<T>, current: Scope) => Promise<InterviewToolResult>,
    /** What the tool takes beside its advertised schema, brought into it. */
    normalize: (input: unknown) => unknown = (input) => input,
  ): InterviewDraftTool {
    return {
      name,
      description,
      inputSchema,
      outputSchema: InterviewToolResultSchema,
      async run(given) {
        try {
          if ((await host.authorize()) !== true)
            return refused("forbidden", "interview", "No live interview permission");
          if (!bounded(given, INTERVIEW_TOOL_LIMITS.input))
            return refused("too_large", "input", "Input must be bounded, well-formed JSON");
          const input = normalize(given);
          const parsed = inputSchema.safeParse(input);
          if (!parsed.success)
            return {
              ok: false,
              error: {
                code: "invalid_input",
                issues: schemaIssues(parsed.error, department, input),
              },
            };
          const current = await scope();
          if ((await host.authorize()) !== true)
            return refused(
              "forbidden",
              "interview",
              "Interview permission changed while loading context",
            );
          const result = await execute(parsed.data, current);
          if ((await host.authorize()) !== true)
            return refused(
              "forbidden",
              "interview",
              "Interview permission changed before returning tool data",
            );
          if (!bounded(result, INTERVIEW_TOOL_LIMITS.output))
            return refused(
              "too_large",
              "output",
              "Result exceeds the interview context limit; it was not truncated",
            );
          return InterviewToolResultSchema.parse(result);
        } catch (error) {
          return failed(error);
        }
      },
    };
  }
  type LinkInput = z.output<typeof LinkDocumentInput>;
  /** Why a document gets no place, before anything is planned. */
  function linkRefusal(
    { document, describes }: LinkInput,
    current: Scope,
  ): InterviewToolResult | undefined {
    if (!documents.has(document))
      return {
        ok: false,
        error: {
          code: "forbidden",
          issues: [
            {
              field: "document",
              reason: "Only the documents this interview starts from can get a place",
              allowedValues: [...documents].map((key) => key.slice(0, 200)),
            },
          ],
        },
      };
    for (const [index, { process }] of describes.entries())
      if (
        !current.own.has(process) ||
        current.compiled.result.model.elements[process]?.kind !== "process"
      )
        return refused(
          "forbidden",
          `describes.${index}.process`,
          "Expected a process of this department in this draft; send draft_process first",
        );
    return undefined;
  }
  const linkOperation = ({ document, describes }: LinkInput): InterviewOperation => ({
    op: "setDocumentField",
    document,
    // A place said twice is one; the stored operation takes each once.
    describes: describes
      .filter(
        ({ process, step }, index) =>
          describes.findIndex((other) => other.process === process && other.step === step) ===
          index,
      )
      .map(({ process, step }) => ({
        target: process,
        ...(step === undefined ? {} : { step }),
      })),
  });
  function linkDocument(): InterviewDraftTool {
    const single = tool(
      "link_document",
      "Say which process of this department, or which steps of it, a document from INTERVIEW DOCUMENTS explains. Send the process with draft_process first; its step ids are the ids of its tasks. The list replaces the places this interview gave the document before; an empty list leaves it out. A place follows its step when the diagram is drawn again; droppedLinks in a tool answer names one whose step or process is gone: place that document again. The document's text, name, kind and file never change here. Never submits or commits. Example: {document:'document:einkauf.bestellen',describes:[{process:'process:beschaffung',step:'bestellen'}]}.",
      LinkDocumentInput,
      async (input, current) => {
        const refusal = linkRefusal(input, current);
        if (refusal !== undefined) return refusal;
        const operation = linkOperation(input);
        const result = await host.applyOperation(operation);
        if (!result.ok && "failure" in result && result.failure.reason === "not_found") {
          const missing = input.describes.find(
            ({ process }) => process === result.failure.params.element,
          );
          const element = missing && current.compiled.result.model.elements[missing.process];
          const steps = element?.kind === "process" ? element.steps.map(({ id }) => id) : [];
          return {
            ok: false,
            error: {
              code: "planner_refused",
              issues: [
                {
                  field: "describes",
                  reason:
                    "The process has no such step; use the id of one of its steps, or no step for the process as a whole",
                  ...(steps.length === 0
                    ? {}
                    : { allowedValues: steps.slice(0, 32).map((id) => id.slice(0, 200)) }),
                },
              ],
            },
          };
        }
        return plannerResult(result, operation, ownPath);
      },
    );
    /** The calls as one change, or `undefined` when only one by one gives each its own answer. */
    async function asOne(
      inputs: readonly unknown[],
    ): Promise<readonly InterviewToolResult[] | undefined> {
      if ((await host.authorize()) !== true) return undefined;
      const links: LinkInput[] = [];
      for (const input of inputs) {
        if (!bounded(input, INTERVIEW_TOOL_LIMITS.input)) return undefined;
        const parsed = LinkDocumentInput.safeParse(input);
        if (!parsed.success) return undefined;
        links.push(parsed.data);
      }
      // The later of two places for one document wins, and the first may still be refused.
      if (new Set(links.map(({ document }) => document)).size < links.length) return undefined;
      const current = await scope();
      if (links.some((link) => linkRefusal(link, current) !== undefined)) return undefined;
      if ((await host.authorize()) !== true) return undefined;
      const operations = links.map(linkOperation);
      const result = await host.applyOperations(operations);
      if (!result.ok) {
        // The draft is as it was. Without capacity, permission or revision no single call fares better; anything else
        // may be the fault of one of them, or of their number.
        if (
          "code" in result &&
          (result.code === "service_unavailable" ||
            result.code === "forbidden" ||
            result.code === "ref_changed")
        )
          return operations.map((operation) => plannerResult(result, operation, ownPath));
        return undefined;
      }
      if ((await host.authorize()) !== true)
        return links.map(() =>
          refused(
            "forbidden",
            "interview",
            "Interview permission changed before returning tool data",
          ),
        );
      return operations.map((operation, index) =>
        // What the change dropped is told once.
        plannerResult(index === 0 ? result : { ok: true }, operation, ownPath),
      );
    }
    return {
      ...single,
      async runTogether(inputs) {
        try {
          const results = await asOne(inputs);
          if (results !== undefined) return results;
        } catch (error) {
          return inputs.map(() => failed(error));
        }
        const results: InterviewToolResult[] = [];
        for (const input of inputs) results.push(await single.run(input));
        return results;
      },
    };
  }
  const readDescriptions: Record<"search_elements" | "list_files" | "get_file", string> = {
    search_elements:
      "Search the current interview department, shared catalog key/kind/name summaries (catalog fields only of this department's data: the groups it keeps and the records its own steps write), other departments, their roles, their KPIs and their processes (key/kind/name only, nothing else from other departments) by query, kind and local flag. Results give keys for draft_operations/draft_process; another department's role is only a performer or report recipient reference (linkStep/setLanePerformer performer, draft_process lane, a report's recipients), another department itself only a report recipient, another department's KPI only an entry of an own report's measures and another department's process only a follow-up (addFollowUp followUp), never a change target. Omit department to include catalog summaries, or pass a department's key/id for only what that department declares. Returns {ref,total,items:[{key,kind,name,local?}],nextCursor?}; use nextCursor for another page. Context is fixed to the current interview. Example: search_elements {query:'ERP',limit:20}. Complete results above 32,000 UTF-16 units are refused; reduce the page size.",
    list_files:
      "List only the current interview department's .c4v file paths and UTF-8 byte sizes. Paths are sorted; prefix can narrow a folder inside that department. Returns {ref,total,files:[{path,size}],nextCursor?}. Pass a listed path to get_file. Context is fixed to the current interview, with at most 50 own files; oversized context is refused whole. Example: list_files {limit:20}.",
    get_file:
      "Read the exact complete text of one .c4v file listed by list_files in the current interview department. Returns {ref,path,size,content}; size is UTF-8 bytes. The complete text must fit 16,000 UTF-16 units and the answer 32,000 units; larger results are refused whole. Use draft_operations for semantic edits; write_department_text is the marked fallback only where no semantic operation fits. Use a listed own-department path; context is fixed to the current interview.",
  };
  function read<Shape extends z.ZodRawShape, Output extends z.ZodObject>(
    definition: ToolDefinition<Shape, Output>,
  ): InterviewDraftTool {
    const shape = Object.fromEntries(
      Object.entries(definition.input).filter(([key]) => key !== "ref"),
    );
    return tool(
      definition.name as InterviewDraftToolName,
      readDescriptions[definition.name as keyof typeof readDescriptions],
      z.strictObject(shape),
      async (input, current) => {
        if (definition.name === "get_file" && !ownPath(String(input.path)))
          return refused("forbidden", "path", "Only own-department .c4v paths are readable");
        if (
          definition.name === "list_files" &&
          typeof input.prefix === "string" &&
          !input.prefix.startsWith(prefix)
        )
          return refused(
            "forbidden",
            "prefix",
            "Only the interview department's files may be listed",
          );
        if (definition.name === "search_elements" && typeof input.department === "string") {
          const { elements } = current.compiled.result.model;
          const named = input.department.startsWith("org:")
            ? input.department
            : `org:${input.department}`;
          if (elements[named as OrgKey]?.kind !== "department")
            return refused(
              "not_found",
              "department",
              "Expected the key or id of a department, such as org:einkauf; omit it to search everything",
            );
        }
        const args = z.strictObject(definition.input).parse({ ...input, ref: "interview" });
        const call: ToolCall = {
          ctx: current.ctx,
          ref: "interview",
          compiled: async () => current.compiled,
        };
        const data = definition.output.parse(await definition.run(args, call));
        return { ok: true, data };
      },
    );
  }
  return [
    read(searchElementsTool.definition),
    read(listFilesTool.definition),
    read(getFileTool.definition),
    tool(
      "draft_operation",
      "One semantic operation; for the facts of one answer prefer draft_operations (all in one call). Use the shared operation vocabulary for every fact it covers, except a described process: draft each described process with draft_process so it gets a generated diagram; addProcess alone yields no BPMN. Plans/compiles a tentative draft only; never submits or commits. Targets are this department's; references are its own or catalog elements, and a performer may also be another department's existing role found by search_elements (read-only). Schema/planner/compile refusals leave it unchanged and give correction fields/reasons. Final permission loss withholds output; the trusted session revision remains authoritative, so forbidden alone does not prove rollback. Example: {operation:{op:'addRole',department:'org:vertrieb',name:'Sales'}}.",
      SemanticInput,
      async ({ operation }, current) => {
        if (!operationAllowed(operation, current))
          return refused(
            "forbidden",
            "operation",
            "Mutation targets and references must belong to this department or the catalog summary; a performer or report recipient may also be another department's existing role, a report recipient another department, a report's measures another department's KPI and a follow-up another department's process; fields only of data this department maintains or writes; catalog promotion/mapping belongs to Expert review",
          );
        const value = refusedOnce(
          openValueIssues(operation, "operation", refusedValues),
          refusedValues,
        );
        if (value.length) return { ok: false, error: { code: "invalid_input", issues: value } };
        return plannerResult(await host.applyOperation(operation), operation, ownPath);
      },
    ),
    tool(
      "write_department_text",
      "Free text fallback, visibly marked freeText:true. Use only when no semantic operation fits. Own-department .c4v only; create for genuinely new files, append for existing files; preserves the existing author text. The host replays against the original base. Never catalog, XML or another department.",
      TextInput,
      async ({ operation }, current) => {
        if (!operationAllowed(operation, current))
          return refused(
            "forbidden",
            "operation.path",
            "Free text is limited to own-department .c4v files",
          );
        return plannerResult(await host.applyOperation(operation), operation, ownPath);
      },
    ),
    tool(
      "draft_process",
      "Draft each described process with this tool: it sets a validated structured process description, never XML, and the host generates its BPMN diagram. Only this department; lanes are this department, its roles or another department's existing role found by search_elements (read-only). When the participant does not know who performs a step, keep the step in a lane whose performer is this department (the department lane) and add an openPoint (reason unknown_reference) naming the unknown performer; never drop the step. Catalog/own references and the supported graph subset; preserve unsupported details as openPoints. Sending it again for a process this interview drafted replaces its description (add, reorder or branch steps). Only for a process without a diagram or one this interview generated; a diagram drawn before the interview is never redrawn. Preview/generation belongs to the host; never submits or commits.",
      ProcessInput,
      async ({ description }, current) => {
        if (
          description.department !== department ||
          !allowedReferences(description, current) ||
          description.lanes.some(
            (lane) =>
              lane.performer !== department &&
              !current.own.has(lane.performer) &&
              !current.foreignRoles.has(lane.performer),
          )
        )
          return refused(
            "forbidden",
            "description",
            "The process must be in this department; a lane performer must be this department, one of its roles or another department's existing role; other references must be in its bounded context",
          );
        return plannerResult(await host.setProcess(description), undefined, ownPath);
      },
      withProcessId,
    ),
    tool(
      "draw_process_diagram",
      "Give an own process that exists in the draft only as DSL steps (for example from addProcess) its generated BPMN diagram: one lane per step performer, the steps in their written order. Every step needs a name and a performer (linkStep performer) first. Each performer must be this department or one of its roles. Same validation and host generation as draft_process; never submits or commits. A process with decisions must be drafted with draft_process from the start; a process that already exists as DSL steps cannot be converted yet. Example: {process:'process:order'}.",
      DiagramInput,
      async ({ process }, current) => {
        if (!current.own.has(process))
          return refused(
            "forbidden",
            "process",
            "Only a process of this department can get a diagram",
          );
        const element = current.compiled.result.model.elements[process];
        if (element?.kind !== "process")
          return refused("not_found", "process", "No process with this key in the draft");
        if (element.bpmnFile !== undefined)
          return refused(
            "planner_refused",
            "process",
            "Process already has a diagram; only a process drafted with draft_process in this interview can be refined with draft_process",
          );
        if (element.steps.length === 0 || element.steps.some((step) => !step.name?.trim()))
          return refused(
            "planner_refused",
            "process",
            "Every process needs at least one step, and every step a name",
          );
        const unassigned = element.steps.find((step) => step.performer === undefined);
        if (unassigned)
          return refused(
            "planner_refused",
            "process",
            `Step ${unassigned.id.slice(0, 100)} has no performer; set it with linkStep performer first (${department} when the participant does not know who performs it)`,
          );
        // The generator draws a lane for this department, one of its roles or another
        // department's existing role (read-only, ADR-0017 2026-11-11); nothing else performs.
        const foreign = element.steps.find((step) => {
          if (step.performer === department) return false;
          const performer =
            step.performer && current.compiled.result.model.elements[step.performer];
          return performer?.kind !== "role";
        });
        if (foreign)
          return refused(
            "planner_refused",
            "process",
            `Step ${foreign.id.slice(0, 100)} is performed by neither this department nor an existing role; a generated diagram has lanes only for this department and roles`,
          );
        return plannerResult(await host.drawProcessDiagram(process), undefined, ownPath);
      },
    ),
    tool(
      "draft_operations",
      "Record everything one answer says in one call: the operations of the shared vocabulary, applied in order and accepted together or not at all. Use them for every fact they cover, except a described process: draft each described process with draft_process so it gets a generated diagram; addProcess alone yields no BPMN. Targets are this department's; references are its own or catalog elements, and a performer or report recipient may also be another department's existing role, a report recipient another department (org:<id>) and a report's measures another department's KPI, all found by search_elements or in currentDepartment.catalog (read-only). KPIs and reports: addMeasure, addReport, setMeasureField and setReportField in this department; a process's place and hand-offs: setProcessStage (a catalog stage, one per value stream), addFollowUp, removeFollowUp and declineHandOff on this department's processes, the followUp an existing process of this department or another's (kind process in currentDepartment.catalog, read-only); a process's review status: setProcessReviewStatus draft or in_review on this department's processes when the participants say it is ready to be agreed (a process this interview creates is a draft already; never approved); fields: addField and setElementField on a field (meaning, code list, aliases, caveats) only for data this department maintains or writes; a refusal names the operation (operations.<index>) and nothing of the call is applied. Prefer this to several draft_operation calls: every tool round sends the whole conversation again. On a process whose diagram this interview generated, linkStep (name, performer, links), setLanePerformer and removeStep redraw its diagram. On a process whose diagram was drawn before the interview, only links and performers of existing steps and lanes change; renaming, adding or removing its steps is refused: record it with note_open_point (reason drawn_diagram). A role is removed only after its steps and lanes are reassigned; a refusal says what still refers to it. Never submits or commits. Example: {operations:[{op:'addRole',department:'org:vertrieb',name:'Sales'},{op:'linkStep',process:'process:order',step:'check',performer:'role:vertrieb.sales'}]}.",
      BatchInput,
      async ({ operations }, current) => {
        // A later operation may change what an earlier one of the same call declares: with an
        // explicit id its key; without one the key its planner allocates (the host's
        // `plannedDeclarations`, run once per call and only when a refusal follows such an
        // operation).
        let planned: readonly (readonly string[])[] = [];
        const firstRefused = () => {
          const own = new Set(current.own);
          const keys = new Set(current.keys);
          return operations.findIndex((operation, at) => {
            const allowed = operationAllowed(operation, { ...current, own, keys });
            if (allowed) {
              const explicit = declaredKey(operation, department);
              for (const created of at < planned.length
                ? (planned[at] ?? [])
                : explicit === undefined
                  ? []
                  : [explicit]) {
                own.add(created);
                keys.add(created as ElementKey);
              }
            }
            return !allowed;
          });
        };
        let index = firstRefused();
        if (index !== -1 && operations.slice(0, index).some(derivesId)) {
          // One planning run per call: the whole batch, reused for the recheck.
          const declarations = await host.plannedDeclarations(operations);
          // No planning capacity: the retryable refusal of the other draft methods.
          if ("code" in declarations) return plannerResult(declarations, undefined, ownPath, true);
          planned = declarations.declared;
          index = firstRefused();
          // The planner refuses an operation before the refused reference: nothing of the call
          // applies, so that is the answer (the host's planners would refuse it the same way).
          if (!declarations.ok && (index === -1 || declarations.index < index))
            return plannerResult(declarations, undefined, ownPath, true);
        }
        if (index !== -1)
          return refused(
            "forbidden",
            `operations.${index}`,
            "Mutation targets and references must belong to this department or the catalog summary; a performer or report recipient may also be another department's existing role, a report recipient another department, a report's measures another department's KPI and a follow-up another department's process; fields only of data this department maintains or writes; catalog promotion/mapping belongs to Expert review",
          );
        const values = refusedOnce(
          operations.flatMap((operation, at) =>
            openValueIssues(operation, `operations.${at}`, refusedValues),
          ),
          refusedValues,
        );
        if (values.length) return { ok: false, error: { code: "invalid_input", issues: values } };
        const result = await host.applyOperations(operations);
        return result.ok
          ? {
              ok: true,
              data: { accepted: true, operations: operations.length, ...droppedLinks(result) },
            }
          : plannerResult(result, undefined, ownPath, true);
      },
    ),
    tool(
      "note_open_point",
      "Record an open point of the draft for the review: an open question the participant could not answer, or a change to a drawn diagram the interview does not redraw (reason drawn_diagram). It is listed in currentDepartment.openPoints until resolved. Use it instead of putting notes into names. Never submits or commits. Example: {statement:'Wer im Qualitätsmanagement die Daten zusammenstellt, ist offen.',reason:'clarification'}.",
      NoteInput,
      async ({ statement, reason }) => {
        const result = await host.noteOpenPoint({ reason: reason ?? "clarification", statement });
        return result.ok
          ? { ok: true, data: { accepted: true, openPoint: "noted" } }
          : plannerResult(result, undefined, ownPath);
      },
    ),
    tool(
      "resolve_open_point",
      "Remove an open point that an answer settled: give its exact statement from currentDepartment.openPoints. A process's own open point is removed from its description and its diagram is kept. Points of a failed replay or check stay until the server retires them. Never submits or commits. Example: {statement:'Wer die Gespräche mit den C-Lieferanten führt, ist offen.'}.",
      ResolveInput,
      async ({ statement }) => {
        const result = await host.resolveOpenPoint(statement);
        return result.ok
          ? { ok: true, data: { accepted: true, openPoint: "resolved" } }
          : plannerResult(result, undefined, ownPath);
      },
    ),
    tool(
      "rename_process",
      "Give an own process the business name the participant uses when its name no longer fits; the key, steps, links and diagram stay. Never put notes or conditions into the name. Never submits or commits. Example: {process:'process:sonderbedarf',name:'Sonderbedarf kurzfristig bestellen'}.",
      RenameInput,
      async ({ process, name }, current) => {
        if (
          !current.own.has(process) ||
          current.compiled.result.model.elements[process]?.kind !== "process"
        )
          return refused(
            "forbidden",
            "process",
            "Only a process of this department can be renamed",
          );
        const operation: InterviewOperation = { op: "renameProcess", process, name };
        return plannerResult(await host.applyOperation(operation), operation, ownPath);
      },
    ),
    ...(documents.size === 0 ? [] : [linkDocument()]),
  ];
}
