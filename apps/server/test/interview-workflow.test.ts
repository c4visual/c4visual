import { randomUUID } from "node:crypto";
import { generateBpmn } from "@c4visual/bpmn";
import type { InterviewOperation, ProcessDescription } from "@c4visual/model";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { ownershipForbidden } from "../src/ai/eval/interview-workflow.ts";
import {
  aiBudgetCalls,
  aiInterviewUsage,
  aiMonthlyUsage,
  interviewProposalEvidence,
  interviewSubmissionAttempts,
  proposals,
} from "../src/db/schema.ts";
import { writeCommit } from "./git-seed.ts";
import {
  EVAL_DSL,
  EVAL_EXPECTED,
  EVAL_START,
  workflowFixture,
} from "./interview-workflow-fixture.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

let s: Awaited<ReturnType<typeof workflowFixture>>;
const operations: InterviewOperation[] = [
  {
    op: "addRole",
    department: "org:sales",
    id: "assistant",
    name: "Assistant",
    count: 2,
    uses: [{ target: "element:crm", purpose: "Capture orders" }],
  },
  { op: "setMaintainedBy", group: "data:customer", department: "org:sales", maintains: true },
];
beforeEach(async () => {
  s = await workflowFixture();
});
async function submitted() {
  const changed = await s.correct(operations);
  expect(changed.statusCode, changed.body).toBe(200);
  return s.submit();
}

test(
  "actual roleless confirmation produces a proven initial run and read-only merge/findings simulation",
  async () => {
    const result = await submitted(),
      before = await s.repo.workspace.listBranches();
    const write = vi.spyOn(s.repo.workspace, "commitMerge"),
      report = await s.evaluate();
    expect(report.status).toBe("measured");
    for (const key of [
      "association",
      "retainedEvidence",
      "initialContent",
      "workerReplay",
      "ownership",
      "initialGate",
      "mergeSimulation",
      "findingsParityAfterMerge",
      "refsUnchanged",
    ] as const)
      expect(report.checks[key].status, key).toBe("verified");
    expect(report.scoring?.categories.roles).toMatchObject({ tp: 2, fp: 0, fn: 0 });
    expect(report.checks.bpmn).toMatchObject({ status: "not_run", reason: "no_referenced_bpmn" });
    expect(report.accounting).toMatchObject({
      callCount: 0,
      totals: { completeUsage: true, callsWithoutKnownUsage: 0 },
    });
    expect(report.d4).toBe("applied_by_interview_d4");
    expect(report.realModelQuality).toBe("not_run");
    expect(report).not.toHaveProperty("passed");
    expect(write).not.toHaveBeenCalled();
    expect(await s.repo.workspace.listBranches()).toEqual(before);
    expect(JSON.stringify(report)).not.toContain("providerHistory");
    expect(result.commit).not.toBe(await s.repo.workspace.resolve("main"));
  },
  UPLOAD_TIMEOUT,
);

test(
  "an id-less role renamed later in the draft keeps its free-text target",
  async () => {
    const changed = await s.correct([
      { op: "addRole", department: "org:sales", name: "Einkäufer" },
      { op: "updateRole", role: "role:sales.einkaeufer", name: "Einkäufer/in" },
    ]);
    expect(changed.statusCode, changed.body).toBe(200);
    await s.submit();
    const report = await s.evaluate();
    expect(report.status).toBe("measured");
    expect(report.scoring?.freeText).toMatchObject({
      complete: true,
      unresolved: [],
      units: [{ kind: "structured", target: '["element","role:sales.einkaeufer"]' }],
    });
  },
  UPLOAD_TIMEOUT,
);

test(
  "foreign owner or department and missing completed proof are unavailable, not passing",
  async () => {
    const before = await s.evaluate();
    expect(before.status).toBe("unavailable");
    expect(before.checks.association.status).toBe("not_run");
    await submitted();
    for (const identity of [
      { ownerId: randomUUID(), department: "org:sales" as const },
      { ownerId: s.owner.userId, department: "org:other" as const },
    ]) {
      const r = await s.evaluator.evaluate({
        interviewId: s.id,
        ...identity,
        expectedFiles: EVAL_EXPECTED,
      });
      expect(r.status).toBe("unavailable");
      expect(r).not.toHaveProperty("scoring");
    }
  },
  UPLOAD_TIMEOUT,
);

test(
  "real draft ownership refusal and own maintainedBy exception stay separate from catalog rewrite authority",
  async () => {
    const foreign = await s.correct([
      { op: "setMaintainedBy", group: "data:customer", department: "org:other", maintains: true },
    ]);
    expect(foreign.statusCode, foreign.body).toBe(403);
    await submitted();
    const r = await s.evaluate();
    expect(r.checks.ownership).toMatchObject({
      status: "verified",
      evidence: {
        maintenance: [{ path: "catalog/data.c4v", departments: ["sales"] }],
        forbidden: [],
      },
    });
  },
  UPLOAD_TIMEOUT,
);

test(
  "independent expected fixture disagreement produces both raw score errors and real finding mismatches",
  async () => {
    await submitted();
    const expected = new Map(EVAL_EXPECTED);
    expected.set(
      EVAL_DSL,
      'department sales "Sales" {role clerk "Clerk" {} role assistant "Assistant" {count 9}}',
    );
    const r = await s.evaluate(expected);
    expect(r.status).toBe("measured");
    expect(r.scoring?.identityCoverage.roles).toMatchObject({ tp: 2, fp: 0, fn: 0 });
    expect(r.scoring?.categories.roles).toMatchObject({ tp: 1, fp: 1, fn: 1 });
    expect(r.checks.findingsParityAfterMerge.status).toBe("failed");
    expect(r.checks.findingsParityAfterMerge.reason).toBe("findings_differ");
  },
  UPLOAD_TIMEOUT,
);

test(
  "later Expert amendment does not replace the immutable initial AI output used for scores",
  async () => {
    const result = await submitted();
    const edited = await s.server.app.inject({
      method: "POST",
      url: `/api/v1/proposals/${result.proposalNumber}/commits`,
      headers: { cookie: s.admin.cookie },
      payload: {
        source: "operations",
        expectedHead: result.commit,
        operations: [{ op: "updateRole", role: "role:sales.assistant", count: 9 }],
      },
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json().head).not.toBe(result.commit);
    const r = await s.evaluate();
    expect(r.status).toBe("measured");
    expect(r.checks.initialContent.status).toBe("verified");
    expect(r.scoring?.categories.roles).toMatchObject({ tp: 2, fp: 0, fn: 0 });
  },
  UPLOAD_TIMEOUT,
);

test(
  "actual closed-proposal retention removes only replay proof while retained carrier and immutable scoring remain usable",
  async () => {
    const result = await submitted();
    const declined = await s.server.app.inject({
      method: "POST",
      url: `/api/v1/proposals/${result.proposalNumber}/decline`,
      headers: { cookie: s.admin.cookie },
      payload: { reason: "Reviewed fixture" },
    });
    expect(declined.statusCode, declined.body).toBe(200);
    const [proposal] = await s.server.db
      .select()
      .from(proposals)
      .where(eq(proposals.number, result.proposalNumber));
    if (!proposal?.closedAt) throw new Error("Missing actual closure timestamp");
    const deadline =
      proposal.closedAt.getTime() +
      defaultAiSettings("fictional-model").retention.closedProposalTranscriptDays * 86400000;
    s.time(new Date(deadline - 1));
    expect(await s.server.app.interviewDrafts.options.sessions.maintain(s.id, s.owner.userId)).toBe(
      false,
    );
    s.time(new Date(deadline));
    expect(await s.server.app.interviewDrafts.options.sessions.maintain(s.id, s.owner.userId)).toBe(
      true,
    );
    const [attempt] = await s.server.db
      .select()
      .from(interviewSubmissionAttempts)
      .where(eq(interviewSubmissionAttempts.id, result.attemptId));
    expect(attempt?.intent).toBeNull();
    expect((await s.current()).contentPrunedAt).not.toBeNull();
    const r = await s.evaluate();
    expect(r.status).toBe("measured");
    expect(r.checks.retainedEvidence.status).toBe("verified");
    expect(r.checks.workerReplay).toMatchObject({
      status: "unavailable",
      reason: "raw_intent_pruned",
    });
    expect(r.scoring?.categories.roles).toMatchObject({ tp: 2, fp: 0, fn: 0 });
  },
  UPLOAD_TIMEOUT,
);

test(
  "reserved and unknown accounting never become invented zero actual usage or currency",
  async () => {
    await submitted();
    const month = "2026-11";
    await s.server.db.insert(aiMonthlyUsage).values({ month });
    await s.server.db.insert(aiInterviewUsage).values({ interviewId: s.id });
    const common = {
      interviewId: s.id,
      month,
      model: "fictional-model",
      requestHash: "a".repeat(64),
      estimatedInputTokens: 10,
      maximumOutputTokens: 20,
      reservedTokens: 40,
      interviewLimit: 1000,
      monthlyLimit: 1000,
      createdAt: EVAL_START,
      expiresAt: new Date(EVAL_START.getTime() + 600000),
    };
    await s.server.db.insert(aiBudgetCalls).values([
      { ...common, id: randomUUID(), state: "reserved" },
      { ...common, id: randomUUID(), state: "unknown", chargedTokens: 40 },
      {
        ...common,
        id: randomUUID(),
        state: "settled",
        chargedTokens: 13,
        actualUsage: {
          inputTokens: 2,
          cacheReadInputTokens: 3,
          cacheCreationInputTokens: 1,
          outputTokens: 7,
        },
      },
    ]);
    const r = await s.evaluate();
    expect(r.accounting).toMatchObject({
      callCount: 3,
      currency: "not_computed",
      totals: {
        reservedCalls: 1,
        unknownCalls: 1,
        settledCalls: 1,
        callsWithKnownUsage: 1,
        callsWithoutKnownUsage: 2,
        chargedTokens: "53",
        outstandingReservedTokens: "40",
        completeUsage: false,
      },
    });
    expect(
      r.accounting?.calls.filter((c) => c.state !== "settled").every((c) => c.actualUsage === null),
    ).toBe(true);
    expect(r.scoring?.measurements).toMatchObject({ unknownCalls: 1, callsWithoutKnownUsage: 2 });
  },
  UPLOAD_TIMEOUT,
);

test(
  "retained evidence/hash tampering is unavailable rather than a forged workflow pass",
  async () => {
    const result = await submitted();
    const [record] = await s.server.db
      .select()
      .from(interviewProposalEvidence)
      .where(eq(interviewProposalEvidence.proposalNumber, result.proposalNumber));
    if (!record) throw new Error("Missing actual carrier");
    await s.server.db
      .update(interviewProposalEvidence)
      .set({ evidence: { ...record.evidence, resultHash: "f".repeat(64) } })
      .where(eq(interviewProposalEvidence.proposalNumber, result.proposalNumber));
    const r = await s.evaluate();
    expect(r.status).toBe("unavailable");
    expect(r).not.toHaveProperty("scoring");
    expect(r.checks.initialGate.status).toBe("not_run");
  },
  UPLOAD_TIMEOUT,
);

test(
  "real structured draft keeps manual task coverage, lane facts and retained unsupported statements",
  async () => {
    const description: ProcessDescription = {
      id: "fulfil",
      name: "Fulfil",
      department: "org:sales",
      pool: { id: "Pool" },
      lanes: [{ id: "Lane", name: "Clerk", performer: "role:sales.clerk" }],
      nodes: [
        { id: "Start", kind: "noneStart", lane: "Lane" },
        { id: "Work", kind: "task", name: "Work", lane: "Lane", links: { manual: true } },
        { id: "End", kind: "noneEnd", lane: "Lane" },
      ],
      flows: [
        { id: "F1", source: "Start", target: "Work" },
        { id: "F2", source: "Work", target: "End" },
      ],
      openPoints: [{ reason: "loop", statement: "Repeat only after clarification" }],
    };
    const changed = await s.correct(operations);
    expect(changed.statusCode, changed.body).toBe(200);
    const process = await s.process(description);
    expect(process.statusCode, process.body).toBe(200);
    await s.submit();
    // Independent authored DSL + canonical generator input, never actual draft/commit output.
    const expected = new Map(EVAL_EXPECTED),
      xml = generateBpmn(description);
    expect(xml.ok).toBe(true);
    if (!xml.ok) throw new Error("Invalid independent golden graph");
    expected.set("departments/sales/processes/fulfil.bpmn", xml.xml);
    expected.set(
      EVAL_DSL,
      `${EVAL_EXPECTED.get(EVAL_DSL)?.slice(0, -1)}
    process fulfil "Fulfil" {
      bpmn "processes/fulfil.bpmn"
      lane Lane {role clerk}
      step Work "Work" {manual}
    }
  }`,
    );
    const golden = await s.server.app.interviewDrafts.options.pool.compileInterview(
      `golden-${s.id}`,
      expected,
      [],
    );
    expect(golden.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(golden.bpmnCoverage).toEqual([
      { process: "process:fulfil", total: 1, mapped: ["Work"], unmapped: [] },
    ]);
    const r = await s.evaluate(expected);
    expect(r.status).toBe("measured");
    expect(r.checks.workerReplay.status).toBe("verified");
    expect(r.checks.bpmn).toMatchObject({
      status: "verified",
      evidence: {
        coverage: [{ process: "process:fulfil", total: 1, mapped: ["Work"], unmapped: [] }],
      },
    });
    expect(r.scoring?.categories.lanePerformers).toMatchObject({ tp: 1, fp: 0, fn: 0 });
    expect(r.scoring?.coverage.actual).toContainEqual(
      expect.objectContaining({ process: "process:fulfil", manual: ["Work"], ratio: 1 }),
    );
    expect(JSON.stringify(r.scoring)).toContain("Repeat only after clarification");
    expect(r.checks.findingsParityAfterMerge.status).toBe("verified");
    // Nothing to alias: the parity tree is the merged tree, and the population is disclosed empty.
    const parity = r.checks.findingsParityAfterMerge.evidence as Record<string, unknown>;
    expect(parity.aliasedForeignReferences).toEqual([]);
    // No KPI or report in the fixture: nothing is left out.
    expect(parity.leftOutKpiFindings).toEqual([]);
    expect(parity.parityFilesHash).toBe(parity.actualMergedFilesHash);
    expect(parity.parityFilesHash).toBe(
      (r.checks.mergeSimulation.evidence as Record<string, unknown>).filesHash,
    );
  },
  UPLOAD_TIMEOUT,
);

test(
  "real concurrent main edit yields an explicit merge conflict without moving any ref",
  async () => {
    const result = await submitted(),
      main = await s.repo.workspace.resolve("main");
    expect(main).not.toBeNull();
    await writeCommit(s.repo.repoPath, {
      ref: "main",
      parent: main,
      files: {
        [EVAL_DSL]:
          'department sales "Sales" {role clerk "Clerk" {} role manager "Manager" {count 3}}',
      },
      message: "Independent concurrent main edit",
    });
    const before = await s.repo.workspace.listBranches(),
      r = await s.evaluate();
    expect(r.status).toBe("measured");
    expect(r.checks.initialContent.status).toBe("verified");
    expect(r.checks.mergeSimulation).toMatchObject({
      status: "failed",
      reason: "merge_conflict",
      evidence: {
        initialCommit: result.commit,
        conflicts: [expect.objectContaining({ path: EVAL_DSL })],
      },
    });
    expect(r.checks.findingsParityAfterMerge.status).toBe("not_run");
    expect(r.checks.refsUnchanged.status).toBe("verified");
    expect(await s.repo.workspace.listBranches()).toEqual(before);
  },
  UPLOAD_TIMEOUT,
);

const FULFIL_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs" targetNamespace="urn:review">
  <bpmn:process id="Process_Fulfil" isExecutable="false">
    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Task_Capture" name="Capture order" />
    <bpmn:endEvent id="End" />
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Task_Capture" />
    <bpmn:sequenceFlow id="F2" sourceRef="Task_Capture" targetRef="End" />
  </bpmn:process>
</bpmn:definitions>
`;

// The quality gates reserve `not_run/no_referenced_bpmn` for "neither side has BPMN";
// absence from the generated output never makes an expected BPMN file not applicable.
test(
  "an expected BPMN process produced DSL-only fails the BPMN check instead of no_referenced_bpmn",
  async () => {
    const changed = await s.correct([
      operations[0] as InterviewOperation,
      {
        op: "addProcess",
        department: "org:sales",
        id: "fulfil",
        name: "Fulfil order",
        steps: [{ name: "Capture order", system: "element:crm" }],
      },
    ]);
    expect(changed.statusCode, changed.body).toBe(200);
    await s.submit();
    const expected = new Map(EVAL_EXPECTED)
      .set(
        EVAL_DSL,
        `department sales "Sales" {
  role clerk "Clerk" {}
  role assistant "Assistant" { count 2 uses crm "Capture orders" }
  process fulfil "Fulfil order" {
    bpmn "processes/fulfil.bpmn"
    step Task_Capture { role assistant system crm }
  }
}`,
      )
      .set("departments/sales/processes/fulfil.bpmn", FULFIL_BPMN);
    const r = await s.evaluate(expected);
    expect(r.status).toBe("measured");
    expect(r.scoring?.categories.processes).toMatchObject({ tp: 1, fp: 0, fn: 0 });
    expect(r.scoring?.coverage.expected).toMatchObject([
      { process: "process:fulfil", kind: "bpmn" },
    ]);
    expect(r.checks.bpmn).toMatchObject({
      status: "failed",
      reason: "missing_or_incomplete_bpmn",
      evidence: {
        referenced: [],
        dslOnly: ["process:fulfil"],
        expected: [
          {
            process: "process:fulfil",
            bpmnFile: "departments/sales/processes/fulfil.bpmn",
            actual: "process:fulfil",
          },
        ],
        missing: ["process:fulfil"],
      },
    });
  },
  UPLOAD_TIMEOUT,
);

test("a field change opened only to another department stays out of scope", () => {
  const paths = ["catalog/data.c4v", "catalog/other.c4v"];
  const maintenance = [
    { path: "catalog/data.c4v", departments: [], fields: [["sales", "logistics"]] },
    { path: "catalog/other.c4v", departments: [], fields: [["logistics"]] },
  ];
  expect(ownershipForbidden(paths, maintenance, "sales")).toEqual(["catalog/other.c4v"]);
});
