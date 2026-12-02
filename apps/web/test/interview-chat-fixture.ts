import { InterviewDraftPreview } from "@c4visual/api-contract";
import {
  type AppliedOperations,
  applyOperations,
  compile,
  planProcessDraft,
} from "@c4visual/engine";
import {
  allElements,
  type Diagnostic,
  type InterviewOperation,
  type ProcessDescription,
} from "@c4visual/model";

/** Fictional data built by the real compiler/edit/BPMN pipeline, shared by DOM and browser
 * transport fixtures. It does not prove provider quality or real cross-store submission. */
export const CHAT_TEXT = "// ACTUAL_FREE_TEXT <script>window.NOT_EXECUTED = true</script>\r\n";
const BASE = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  [
    "catalog/main.c4v",
    'company demo "Demo" {} system erp "ERP" { owner sales } transactionData order "Order" {}',
  ],
  [
    "departments/sales/sales.c4v",
    'department sales "Sales" { role clerk "Clerk" { count 2 uses erp "Orders" } process check "Review" { step capture "Capture" { system erp writes order } } }',
  ],
]);
const FIRST: readonly InterviewOperation[] = [
  { op: "addRole", department: "org:sales", id: "assistant", name: "Assistant role", count: 3 },
  {
    op: "addLocalSystem",
    department: "org:sales",
    id: "sheet",
    name: "Sales sheet",
    category: "excel",
    usedBy: ["role:sales.clerk"],
  },
  {
    op: "writeDepartmentText",
    path: "departments/sales/notes.c4v",
    mode: "create",
    text: CHAT_TEXT,
  },
];
const base = await compile(BASE);
if (base.diagnostics.some((finding) => finding.severity === "error"))
  throw new Error("Invalid actual chat fixture base");
const first = await applyOperations(BASE, FIRST, { base, interview: { department: "org:sales" } });
if (!first.ok || first.introduced.some((finding) => finding.severity === "error"))
  throw new Error("Invalid actual chat fixture draft");
const initial = new Map([...BASE, ...first.files]);
for (const path of first.deleted) initial.delete(path);
const description: ProcessDescription = {
  id: "fulfil",
  name: "Fulfil order",
  department: "org:sales",
  pool: { id: "Pool" },
  lanes: [
    { id: "Clerk", name: "Clerk", performer: "role:sales.clerk" },
    { id: "Assistant", name: "Assistant role", performer: "role:sales.assistant" },
  ],
  nodes: [
    { id: "Start", kind: "noneStart", lane: "Clerk" },
    {
      id: "Capture",
      kind: "task",
      lane: "Clerk",
      name: "Capture order",
      links: { system: "element:erp", writes: ["data:order"] },
    },
    {
      id: "Choice",
      kind: "xorSplit",
      lane: "Clerk",
      name: "Order complete?",
      pairedJoin: "Join",
      branches: [
        { flow: "Complete", label: "Complete" },
        { flow: "Question", label: "Needs clarification" },
      ],
    },
    {
      id: "Approve",
      kind: "task",
      lane: "Assistant",
      name: "Approve order",
      links: { system: "element:erp", writes: ["data:order"] },
    },
    {
      id: "Clarify",
      kind: "task",
      lane: "Clerk",
      name: "Clarify order",
      links: { system: "element:erp", writes: ["data:order"] },
    },
    { id: "Join", kind: "xorJoin", lane: "Clerk", split: "Choice" },
    {
      id: "Finish",
      kind: "task",
      lane: "Assistant",
      name: "Finish order",
      links: { system: "element:erp", reads: ["data:order"] },
    },
    { id: "End", kind: "noneEnd", lane: "Assistant" },
  ],
  flows: [
    { id: "F1", source: "Start", target: "Capture" },
    { id: "F2", source: "Capture", target: "Choice" },
    { id: "Complete", source: "Choice", target: "Approve" },
    { id: "Question", source: "Choice", target: "Clarify" },
    { id: "F5", source: "Approve", target: "Join" },
    { id: "F6", source: "Clarify", target: "Join" },
    { id: "F7", source: "Join", target: "Finish" },
    { id: "F8", source: "Finish", target: "End" },
  ],
  openPoints: [{ reason: "loop", statement: "A repeated return needs clarification." }],
};
const process = await planProcessDraft(initial, description, { department: "org:sales" });
if (!process.ok)
  throw new Error(`Invalid actual generated chat process: ${JSON.stringify(process)}`);
export const CHAT_OPERATIONS: readonly InterviewOperation[] = [...FIRST, ...process.operations];
const planned = await applyOperations(BASE, CHAT_OPERATIONS, {
  base,
  interview: { department: "org:sales" },
  extraChanges: process.extraChanges,
});
if (!planned.ok || planned.introduced.some((finding) => finding.severity === "error"))
  throw new Error("Invalid combined actual chat draft");
export const CHAT_APPLIED = planned;
export const CHAT_PROCESS_SUMMARIES = [process.summary];
export const CHAT_OPEN_POINTS = process.openPoints;
function previewOf(planned: AppliedOperations): InterviewDraftPreview {
  const files = new Map([...BASE, ...planned.files]);
  for (const path of planned.deleted) files.delete(path);
  const elements = allElements(planned.result.model);
  const scoped = (findings: readonly Diagnostic[]) =>
    findings
      .filter((finding) => finding.source?.file.startsWith("departments/sales/"))
      .map(({ code, severity, params, target }) => ({
        code,
        severity,
        params,
        ...(target === undefined ? {} : { target }),
      }));
  return InterviewDraftPreview.parse({
    baseCommit: "a".repeat(40),
    planHash: planned.planHash,
    department: "org:sales",
    elements: elements.filter((element) =>
      element.provenance.file.startsWith("departments/sales/"),
    ),
    catalog: elements
      .filter((element) => element.provenance.file.startsWith("catalog/"))
      .map(({ key, kind, name }) => ({ key, kind, name })),
    stepSequences: planned.result.stepSequences,
    diagnostics: scoped(planned.result.diagnostics).map(({ code, severity }) => ({
      code,
      severity,
    })),
    bpmn: elements.flatMap((element) =>
      element.kind === "process" && element.bpmnFile !== undefined
        ? [{ process: element.key, path: element.bpmnFile, content: files.get(element.bpmnFile) }]
        : [],
    ),
    findings: {
      current: scoped(planned.result.diagnostics),
      introduced: scoped(planned.introduced),
      resolved: scoped(planned.resolved),
      names: Object.fromEntries(elements.map(({ key, name }) => [key, name])),
      steps: Object.fromEntries(
        elements
          .filter((element) => element.kind === "process")
          .map((element) => [
            element.key,
            Object.fromEntries(
              element.steps.flatMap((step) =>
                step.name === undefined ? [] : [[step.id, step.name]],
              ),
            ),
          ]),
      ),
    },
  });
}
export const CHAT_PREVIEW = previewOf(planned);

const stream = await applyOperations(
  BASE,
  [
    ...CHAT_OPERATIONS,
    {
      op: "addRole",
      department: "org:sales",
      id: "live_role",
      name: "Accepted during turn",
      count: 1,
    },
  ],
  { base, interview: { department: "org:sales" }, extraChanges: process.extraChanges },
);
if (!stream.ok || stream.introduced.some((finding) => finding.severity === "error"))
  throw new Error("Invalid actual stream fixture draft");
export const CHAT_STREAM_APPLIED = stream;
export const CHAT_STREAM_PREVIEW = previewOf(stream);
