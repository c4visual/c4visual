import {
  COMPARE_MODES,
  type CompareResponse,
  WorkspaceSettingChangeSchema,
} from "@c4visual/api-contract";
import { z } from "zod";
import type { McpCompareQuery, McpContext } from "../context";
import { McpToolError } from "../errors";
import { namedDiagnosticOutput } from "../format/diagnostics";
import * as out from "./output";
import { defineTool, unknownRef } from "./tool";

/** A ref name or a commit id, as the per-ref tools take `ref`. */
const refOrCommit = z.string().trim().min(1).max(256);

/** Where a field change is (`FieldPath` of `@c4visual/model`). */
const fieldPath = z
  .array(z.string())
  .describe(
    "From the element: field names, then a record key (['properties','lifecycle']) or a step or lane id (['steps','Task_check','system']).",
  );

/** A model value as the diff reports it (`DiffValue`): plain JSON. */
const diffValue = z.json();

const diffEntryFields = {
  key: out.key,
  kind: z.enum(out.ELEMENT_KINDS),
  department: out.key
    .optional()
    .describe("The department whose folder declares it; absent for catalog elements."),
};

const fieldChange = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("value"),
    path: fieldPath,
    before: diffValue.optional().describe("Absent: the field was not set."),
    after: diffValue.optional().describe("Absent: the field is no longer set."),
  }),
  z.strictObject({
    type: z.literal("items"),
    path: fieldPath,
    added: z.array(diffValue),
    removed: z.array(diffValue),
  }),
  z.strictObject({
    type: z.literal("order"),
    path: fieldPath,
    before: z
      .array(z.string())
      .describe(
        "The written order before: step ids at path ['steps'] (a process without BPMN), stage keys at path ['stages'] (a process's stages; the first per value stream is its place).",
      ),
    after: z.array(z.string()).describe("The written order after, as `before`."),
  }),
]);

/** A value scale that differs (`PropertyScaleChange` of `@c4visual/model`). */
const propertyScaleChange = z.strictObject({
  property: z.string().describe("The property key the scale orders, e.g. 'criticality'."),
  change: z
    .enum(["added", "removed", "changed"])
    .describe("added: only head declares the scale; removed: only `from`; changed: other values."),
  before: z
    .array(z.string())
    .optional()
    .describe("The values in `from`, lowest first; absent for an added scale."),
  after: z
    .array(z.string())
    .optional()
    .describe("The values in head, lowest first; absent for a removed scale."),
});

const side = z.strictObject({
  ref: z.string().describe("The ref or commit as you passed it."),
  commit: z.string().describe("The commit it pointed to."),
});

/** The successful compare_refs result, also registered as its MCP output schema. */
export const CompareRefsOutputSchema = z.strictObject({
  mode: z.enum(COMPARE_MODES),
  base: side,
  head: side,
  mergeBase: z
    .string()
    .optional()
    .describe("The best common ancestor of both commits; absent for unrelated histories."),
  from: z
    .string()
    .describe("The commit the diff compares from: mergeBase in mode fork, base.commit in direct."),
  fromCommittedAt: z.string().describe("The committer date of `from`."),
  changeCount: out.count.describe(
    "Added, removed and changed elements together, a rename once, plus value scales, workspace settings and each changed process drawing not already counted.",
  ),
  baseCommitsSinceFork: out.count
    .optional()
    .describe(
      "Commits `base` gained since the merge base (it moved on since the branch point); absent without a merge base.",
    ),
  diff: z
    .strictObject({
      added: z.array(z.strictObject(diffEntryFields)).describe("Elements only in head."),
      removed: z.array(z.strictObject(diffEntryFields)).describe("Elements only in `from`."),
      changed: z
        .array(
          z.strictObject({
            ...diffEntryFields,
            fields: z
              .array(fieldChange)
              .describe(
                "What changed, sorted by path. A renamed element is listed under its new key with a `key` change.",
              ),
          }),
        )
        .describe("Elements in both that differ, renamed ones included."),
      workspaceSettings: z.array(WorkspaceSettingChangeSchema).optional(),
      propertyScales: z
        .array(propertyScaleChange)
        .optional()
        .describe(
          "The value scales (propertyScale declarations: the order of a property's values, which the capability heatmap grades by) that differ, by property; absent when none does.",
        ),
    })
    .describe("The semantic diff by element key, from `from` to head.commit; each list by key."),
  diagrams: z
    .array(
      z.strictObject({
        process: out.key,
        bpmnFile: z.string().optional(),
        beforeBpmnFile: z.string().optional(),
        file: z.enum(["added", "modified", "deleted"]),
        comparison: z.enum(["available", "unavailable"]),
      }),
    )
    .optional()
    .describe(
      "Changed process drawings; omitted when none. unavailable means unreadable or outside the structural diff; no invented marks. Unsafe paths are never returned as fetchable references.",
    ),
  diagnosticsDelta: z
    .strictObject({
      introduced: z.array(out.diagnostic).describe("Findings head has and `from` has not."),
      resolved: z.array(out.diagnostic).describe("Findings of `from` the change removes."),
    })
    .describe("What the compared change does to the findings (ranges ignored)."),
  names: out.names,
  steps: z
    .record(z.string(), z.record(z.string(), z.string()))
    .optional()
    .describe(
      "Step names by process key, then step id, for the processes in names; absent when none.",
    ),
});

export type CompareRefsOutput = z.infer<typeof CompareRefsOutputSchema>;

export const compareRefsTool = defineTool({
  name: "compare_refs",
  title: "Compare refs",
  description: [
    "Compares two refs (branches, snapshot tags or commits, see list_refs): which elements (KPIs, reports and fields included) a scenario, proposal or snapshot adds, removes or changes against another ref, field by field, and which findings that brings or resolves. It reads only; it creates nothing.",
    "mode fork (the default) compares from the branch point of base and head to head: only what head changed, also after base moved on. mode direct compares base to head as they are, e.g. a snapshot against main or two scenarios. Without a common history only direct works.",
    "Returns { mode, base: { ref, commit }, head: { ref, commit }, mergeBase?, from, fromCommittedAt, changeCount, baseCommitsSinceFork?, diagrams?: [{ process, bpmnFile?, beforeBpmnFile?, file, comparison }], diff: { added, removed, changed: [{ key, kind, department?, fields: [{ type, path, before?, after?, added?, removed? }] }], propertyScales?: [{ property, change, before?, after? }], workspaceSettings?: [{ setting, department?, name?, before, after }] }, diagnosticsDelta: { introduced, resolved }, names, steps? }: diff = the semantic diff by element key (a field change is type value with before/after, items with added/removed list items, or order with the written order before/after: the step ids of a process without BPMN at path steps, a process's stage keys at path stages, where the first stage per value stream is its place; propertyScales = the value scales added, removed or changed, with their values lowest first; workspaceSettings = changes to effective currency or fiscal-year start, and to who is warned about missing work instructions (setting workInstructionWarnings: automatic, always or never, for the company or with department and name for one department, where null = as the company)); diagnosticsDelta = findings as list_diagnostics lists them; diagrams counts structural drawing changes once per process, beyond those already counted by diff, with explicit unavailable comparisons.",
    'Example: compare_refs {"head":"scenario/erp-2027"} -> {"mode":"fork","base":{"ref":"main","commit":"4f2a…"},"head":{"ref":"scenario/erp-2027","commit":"9c1e…"},"mergeBase":"3b7d…","from":"3b7d…","fromCommittedAt":"2026-11-01T10:00:00.000Z","changeCount":1,"baseCommitsSinceFork":2,"diff":{"added":[{"key":"element:mes","kind":"system"}],"removed":[],"changed":[]},"diagnosticsDelta":{"introduced":[],"resolved":[]},"names":{"element:mes":"MES"}}',
  ].join("\n"),
  input: {
    head: refOrCommit.describe(
      "The ref or commit whose changes you want, e.g. 'scenario/erp-2027' or 'proposal/42'.",
    ),
    base: refOrCommit
      .optional()
      .describe(
        "The ref or commit to compare with, e.g. 'main' or 'snapshot/ist-2026-q3'. Default: the workspace's default ref.",
      ),
    mode: z
      .enum(COMPARE_MODES)
      .default("fork")
      .describe(
        "fork: from the branch point of base and head (only head's changes); direct: base to head as they are.",
      ),
  },
  output: CompareRefsOutputSchema,
  permission: "read",
  readsRef: false,
  async run(args, call) {
    const { ctx } = call;
    const query: McpCompareQuery = {
      base: args.base ?? ctx.defaultRef,
      head: args.head,
      mode: args.mode,
    };
    return compareOutput(await compareRefs(ctx, query), ctx);
  },
});

/**
 * The host's comparison of `query`.
 *
 * @throws McpToolError `unknown_ref` for a side the host does not know, `unrelated_histories` in
 * mode `fork` without a common history
 */
async function compareRefs(ctx: McpContext, query: McpCompareQuery): Promise<CompareResponse> {
  const compare = ctx.compareRefs;
  // Registered only for a host with `compareRefs` (server.ts).
  if (compare === undefined) throw new Error("compare_refs needs McpContext.compareRefs");
  const compared = await compare.call(ctx, query);
  if (!("refused" in compared)) return compared;
  if (compared.refused === "unknown_ref") throw unknownRef(compared.ref);
  throw new McpToolError("unrelated_histories", {
    key: "unrelatedHistories",
    params: { base: query.base, head: query.head },
  });
}

/**
 * The answer: the host's `CompareResponse` with its `diff` as it is (the compare route's), the
 * findings as `DiagnosticOutput` named by the comparison's `names`, `null`s and empty `steps`
 * left out, `parents` dropped (the parent keys are in `names`).
 */
function compareOutput(
  compared: CompareResponse,
  ctx: McpContext,
): out.Answer<typeof CompareRefsOutputSchema> {
  const names: Readonly<Record<string, string>> = compared.names;
  const nameOf = (key: string): string =>
    (Object.hasOwn(names, key) ? names[key] : undefined) ?? key;
  const findings = (diagnostics: CompareResponse["diagnosticsDelta"]["introduced"]) =>
    diagnostics.map((diagnostic) => namedDiagnosticOutput(diagnostic, nameOf, ctx.locale));
  return {
    mode: compared.mode,
    base: { ref: compared.base.ref, commit: compared.base.commit },
    head: { ref: compared.head.ref, commit: compared.head.commit },
    ...(compared.mergeBase === null ? {} : { mergeBase: compared.mergeBase }),
    from: compared.from,
    fromCommittedAt: compared.fromCommittedAt,
    changeCount: compared.changeCount,
    ...(compared.baseCommitsSinceFork === null
      ? {}
      : { baseCommitsSinceFork: compared.baseCommitsSinceFork }),
    diff: compared.diff,
    ...(compared.diagrams.length === 0 ? {} : { diagrams: compared.diagrams }),
    diagnosticsDelta: {
      introduced: findings(compared.diagnosticsDelta.introduced),
      resolved: findings(compared.diagnosticsDelta.resolved),
    },
    names,
    ...(Object.keys(compared.steps).length === 0 ? {} : { steps: compared.steps }),
  };
}
