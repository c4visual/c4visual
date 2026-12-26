import { type FileChangesLimits, InterviewOperationsSchema } from "@c4visual/api-contract";
import { parseBpmnFiles } from "@c4visual/bpmn";
import type { CompileResult } from "@c4visual/engine";
import { allElements, type FileSet, isElementKey, type OrgKey } from "@c4visual/model";
import type { GitWorkspace } from "@c4visual/workspace";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { type MaintainedByChange, pathsOutsideDepartments } from "../../auth/permissions.ts";
import type { Database } from "../../db/client.ts";
import {
  interviewSessions,
  interviewSubmissionAttempts,
  interviews,
  proposals,
} from "../../db/schema.ts";
import type { CompilePool } from "../../model/compile-pool.ts";
import type { ProposalService } from "../../proposals/proposal-service.ts";
import { loadProposalOperations } from "../../proposals/store.ts";
import { writeGate } from "../../write/gate.ts";
import { maintainedByOfPlan, replayMaintainedBy } from "../../write/maintained-by.ts";
import { freezeInterviewIntent } from "../interview-confirmation.ts";
import { draftIntentHash, InterviewDraftPlanner } from "../interview-draft-plan.ts";
import { readInterviewProposalEvidence } from "../interview-proposal-evidence.ts";
import { emptySessionContent } from "../session-types.ts";
import { replayDeclaredTargets } from "./declared-targets.ts";
import { type FindingsParity, findingsParity } from "./findings-parity.ts";
import { scoreInterview } from "./interview-score.ts";
import { type IdentityMatch, stableOrder } from "./score-matching.ts";
import { workflowAccounting } from "./workflow-accounting.ts";
import { INTERVIEW_WORKFLOW_VERSION } from "./workflow-version.ts";

export { INTERVIEW_WORKFLOW_VERSION };
export interface WorkflowCheck {
  readonly status: "verified" | "failed" | "unavailable" | "not_run";
  readonly reason?: string;
  readonly evidence?: unknown;
}
const check = (
  status: WorkflowCheck["status"],
  reason?: string,
  evidence?: unknown,
): WorkflowCheck => ({
  status,
  ...(reason ? { reason } : {}),
  ...(evidence === undefined ? {} : { evidence }),
});
const checkNames = [
  "association",
  "retainedEvidence",
  "initialContent",
  "workerReplay",
  "ownership",
  "initialGate",
  "bpmn",
  "mergeSimulation",
  "findingsParityAfterMerge",
  "refsUnchanged",
] as const;
export interface InterviewWorkflowReport {
  readonly version: typeof INTERVIEW_WORKFLOW_VERSION;
  readonly interviewId: string;
  readonly department: OrgKey;
  readonly status: "measured" | "unavailable";
  readonly reason?: string;
  readonly checks: Record<(typeof checkNames)[number], WorkflowCheck>;
  readonly scoring?: Omit<ReturnType<typeof scoreInterview>, "integration">;
  readonly accounting?: Awaited<ReturnType<typeof workflowAccounting>>;
  /** The quality gates are applied by `applyD4Run` (interview-d4.ts) to this raw report, not inside it. */
  readonly d4: "applied_by_interview_d4";
  readonly realModelQuality: "not_run";
}
const filesHash = (files: FileSet) =>
  draftIntentHash([...files].sort(([a], [b]) => stableOrder(a, b)));

/**
 * Findings parity after the read-only merge: verified when no finding is introduced or missing. The
 * foreign references rewritten for parity only, the expected step-id params remapped through the
 * step matches and the findings about the department's KPIs and reports left out stay
 * disclosed populations in the evidence.
 */
export function findingsParityCheck(
  expectedFiles: FileSet,
  mergedFiles: FileSet,
  parity: FindingsParity,
): WorkflowCheck {
  const differ = parity.introduced.length > 0 || parity.missing.length > 0;
  return check(differ ? "failed" : "verified", differ ? "findings_differ" : undefined, {
    expectedFilesHash: filesHash(expectedFiles),
    actualMergedFilesHash: filesHash(mergedFiles),
    parityFilesHash: filesHash(parity.parityFiles),
    introduced: parity.introduced,
    missing: parity.missing,
    aliasedForeignReferences: parity.aliasedForeignReferences,
    remappedStepParams: parity.remappedStepParams,
    leftOutKpiFindings: parity.leftOutKpiFindings,
  });
}
/**
 * BPMN coverage: every process that references BPMN, and every department process whose
 * independent expectation references BPMN, must parse and have complete non-empty task coverage.
 * An expected BPMN process that the actual result omits, matches to nothing or produces DSL-only is
 * missing. A DSL-only process whose expectation is DSL-only (or absent) requires no BPMN. Only
 * when neither side requires BPMN is the check `not_run/no_referenced_bpmn`, not a coverage pass.
 */
export function bpmnCheck(input: {
  readonly department: OrgKey;
  readonly expected: CompileResult;
  readonly actual: CompileResult;
  readonly actualBpmn: Awaited<ReturnType<typeof parseBpmnFiles>>;
  readonly matches: readonly IdentityMatch[];
}): WorkflowCheck {
  const { actual, actualBpmn } = input;
  const processes = (compiled: CompileResult) =>
    allElements(compiled.model).flatMap((e) =>
      e.kind === "process" && e.department === input.department ? [e] : [],
    );
  const relevant = processes(actual),
    actualKeys = new Set<string>(relevant.map((e) => e.key));
  const matched = new Map(input.matches.map((m) => [m.expected, m.actual]));
  const expected = processes(input.expected)
    .filter((e) => e.bpmnFile !== undefined)
    .map((e) => {
      const counterpart = matched.get(e.key);
      return {
        process: e.key,
        bpmnFile: e.bpmnFile,
        actual: counterpart !== undefined && actualKeys.has(counterpart) ? counterpart : null,
      };
    });
  const required = new Set<string>([
    ...relevant.filter((e) => e.bpmnFile !== undefined).map((e) => e.key),
    ...expected.flatMap((x) => (x.actual === null ? [] : [x.actual])),
  ]);
  const covered = (e: (typeof relevant)[number]) =>
    e.bpmnFile !== undefined &&
    actualBpmn.get(e.bpmnFile)?.ok === true &&
    actual.bpmnCoverage.some((c) => c.process === e.key && c.unmapped.length === 0 && c.total > 0);
  const missing = [
    ...relevant.filter((e) => required.has(e.key) && !covered(e)).map((e) => e.key),
    ...expected.flatMap((x) => (x.actual === null ? [x.process] : [])),
  ].sort(stableOrder);
  const applicable = required.size > 0 || expected.length > 0;
  return check(
    !applicable ? "not_run" : missing.length ? "failed" : "verified",
    !applicable ? "no_referenced_bpmn" : missing.length ? "missing_or_incomplete_bpmn" : undefined,
    {
      processes: relevant.map((e) => e.key),
      referenced: relevant.filter((e) => e.bpmnFile !== undefined).map((e) => e.key),
      dslOnly: relevant.filter((e) => e.bpmnFile === undefined).map((e) => e.key),
      expected,
      missing,
      coverage: actual.bpmnCoverage.filter((c) => actualKeys.has(c.process)),
    },
  );
}
/** Private offline integration. This is NOT an HTTP permission or live interview grant. */
export class InterviewWorkflowEvaluator {
  readonly options: {
    readonly db: Database;
    readonly workspace: GitWorkspace;
    readonly pool: CompilePool;
    readonly proposals: Pick<ProposalService, "verifyCompletedInterviewSubmission">;
    readonly limits: FileChangesLimits;
  };
  constructor(options: InterviewWorkflowEvaluator["options"]) {
    this.options = options;
  }
  async evaluate(input: {
    readonly interviewId: string;
    readonly ownerId: string;
    readonly department: OrgKey;
    readonly expectedFiles: FileSet;
    readonly signal?: AbortSignal;
  }): Promise<InterviewWorkflowReport> {
    const checks = Object.fromEntries(
      checkNames.map((n) => [n, check("not_run", "prerequisite_unavailable")]),
    ) as Record<(typeof checkNames)[number], WorkflowCheck>;
    const report = {
      version: INTERVIEW_WORKFLOW_VERSION,
      interviewId: input.interviewId,
      department: input.department,
      checks,
      d4: "applied_by_interview_d4" as const,
      realModelQuality: "not_run" as const,
    };
    if (
      !z.uuid().safeParse(input.interviewId).success ||
      !z.uuid().safeParse(input.ownerId).success ||
      !isElementKey(input.department, "org")
    )
      return { ...report, status: "unavailable" as const, reason: "invalid_identity" };
    const { db, workspace, pool } = this.options;
    const [owned] = await db
      .select({
        attempt: interviewSubmissionAttempts,
        identity: interviews,
        session: interviewSessions,
        proposal: proposals,
      })
      .from(interviewSubmissionAttempts)
      .innerJoin(interviews, eq(interviews.id, interviewSubmissionAttempts.interviewId))
      .innerJoin(interviewSessions, eq(interviewSessions.interviewId, interviews.id))
      .leftJoin(proposals, eq(proposals.number, interviewSubmissionAttempts.proposalNumber))
      .where(
        and(
          eq(interviews.id, input.interviewId),
          eq(interviews.userId, input.ownerId),
          eq(interviews.department, input.department.slice(4)),
          eq(interviewSubmissionAttempts.state, "completed"),
        ),
      );
    if (
      !owned?.proposal ||
      owned.attempt.proposalNumber === null ||
      owned.attempt.proposalCommit === null
    )
      return {
        ...report,
        status: "unavailable" as const,
        reason: "completed_association_unavailable",
      };
    const { attempt, identity, session, proposal } = owned,
      initial = attempt.proposalCommit,
      baseCommit = attempt.baseCommit;
    if (initial === null)
      return { ...report, status: "unavailable" as const, reason: "initial_commit_missing" };
    if (
      session.proposalNumber !== attempt.proposalNumber ||
      proposal.createdBy !== identity.userId ||
      proposal.origin !== "interview" ||
      proposal.originRef !== identity.id ||
      proposal.targetRef !== "main" ||
      proposal.ref !== `proposal/${attempt.proposalNumber}`
    )
      return { ...report, status: "unavailable" as const, reason: "association_mismatch" };
    const beforeRefs = await workspace.listBranches(),
      targetBefore = await workspace.resolve("main");
    const assertCurrent = async () => {
      if (input.signal?.aborted) throw new Error("Evaluation stopped");
      const [current] = await db
        .select()
        .from(interviewSubmissionAttempts)
        .where(eq(interviewSubmissionAttempts.id, attempt.id));
      if (
        current?.state !== "completed" ||
        current.proposalCommit !== initial ||
        current.proposalNumber !== proposal.number ||
        current.confirmationHash !== attempt.confirmationHash ||
        current.resultHash !== attempt.resultHash ||
        current.contentHash !== attempt.contentHash
      )
        throw new Error("Evaluation association changed");
    };
    let scoring: Omit<ReturnType<typeof scoreInterview>, "integration"> | undefined;
    let accounting: Awaited<ReturnType<typeof workflowAccounting>> | undefined;
    try {
      await assertCurrent();
      const [commit, baseFiles, actualFiles, batches, evidence] = await Promise.all([
        workspace.readCommit(initial),
        workspace.readFiles(baseCommit),
        workspace.readFiles(initial),
        loadProposalOperations(db, proposal.number),
        readInterviewProposalEvidence(db, proposal.number),
      ]);
      const batch = batches.filter((b) => b.commit === initial);
      if (commit?.parents.length !== 1 || commit.parents[0] !== baseCommit || batch.length !== 1)
        throw new Error("Initial proof unavailable");
      const operations = InterviewOperationsSchema.safeParse(batch[0]?.operations);
      if (!operations.success || batch[0]?.summaries.length !== operations.data.length)
        throw new Error("Initial operation proof unavailable");
      checks.association = check("verified", undefined, {
        attemptId: attempt.id,
        proposalNumber: proposal.number,
        initialCommit: initial,
        baseCommit,
        tree: commit.tree,
        identityStatus: identity.status,
        proposalStatus: proposal.status,
        contentPruned: session.contentPrunedAt !== null,
      });
      if (evidence && !("state" in evidence))
        checks.retainedEvidence = check("verified", undefined, {
          confirmationHash: evidence.confirmationHash,
          planHash: evidence.planHash,
          resultHash: evidence.resultHash,
        });
      else checks.retainedEvidence = check("unavailable", "retained_evidence_unavailable");
      const compile = async (files: FileSet) => {
        await assertCurrent();
        const result = await pool.compileInterview(
          `eval-${attempt.id}`,
          files,
          undefined,
          input.signal,
        );
        await assertCurrent();
        return result;
      };
      const base = await compile(baseFiles),
        actual = await compile(actualFiles),
        expected = await compile(input.expectedFiles);
      const entries = await workspace.changedEntries(baseCommit, initial),
        paths = entries.map((entry) => entry.path).sort(stableOrder),
        invalidModes = entries
          .filter((entry) => [entry.from, entry.to].some((side) => side && side.mode !== "100644"))
          .map((entry) => entry.path)
          .sort(stableOrder);
      // The key-user field exception (ADR-0041) is read on the base the batch was planned on,
      // as the server's authorization reads it: without the base model a described field
      // of a group the department maintains counted as an out-of-scope catalog path.
      const maintenance = await replayMaintainedBy({
        base: baseFiles,
        head: actualFiles,
        paths,
        operations: operations.data,
        apply: pool.applyOperations,
        baseModel: base.model,
      });
      const own = identity.department;
      const forbidden = ownershipForbidden(paths, maintenance, own);
      checks.ownership = check(
        forbidden.length || invalidModes.length ? "failed" : "verified",
        forbidden.length
          ? "out_of_scope_paths"
          : invalidModes.length
            ? "invalid_file_modes"
            : undefined,
        { paths, maintenance, forbidden, invalidModes },
      );
      const rename = attempt.intent?.plan.renamedKeys ?? {};
      const gate = writeGate(base, actual, { renamedKeys: rename });
      checks.initialGate = check(
        gate.passes ? "verified" : "failed",
        gate.passes ? undefined : "introduced_errors",
        {
          baseCommit,
          initialCommit: initial,
          delta: gate.delta,
          introducedErrors: gate.introducedErrors,
        },
      );
      if (attempt.intent) {
        await this.options.proposals.verifyCompletedInterviewSubmission(attempt.id, initial);
        checks.initialContent = check("verified", undefined, {
          commit: initial,
          tree: commit.tree,
          source: "frozen_consent_and_actual_commit",
        });
        const original =
          attempt.intent.plan.originalBaseCommit === null
            ? new Map<string, string>()
            : await workspace.readFiles(attempt.intent.plan.originalBaseCommit);
        const planned = await new InterviewDraftPlanner(pool, this.options.limits).verifyStored({
          sessionId: `eval-${attempt.id}`,
          department: input.department,
          original,
          base: baseFiles,
          baseDocuments: [],
          baseCommit,
          content: { ...emptySessionContent(), ...attempt.intent.plan.intent },
          verifyStored: assertCurrent,
          ...(input.signal ? { signal: input.signal } : {}),
        });
        const observedChanges = {
          upsert: [...planned.applied.files].map(([path, content]) => ({ path, content })),
          delete: [...planned.applied.deleted],
        };
        const same =
          planned.applied.planHash === attempt.planHash &&
          draftIntentHash(freezeInterviewIntent(planned.content)) ===
            draftIntentHash(attempt.intent.plan.intent) &&
          draftIntentHash(observedChanges) === draftIntentHash(attempt.intent.plan.changes);
        checks.workerReplay = check(
          same ? "verified" : "failed",
          same ? undefined : "replay_mismatch",
          {
            planHash: planned.applied.planHash,
            resultHash: attempt.resultHash,
            maintenance: maintainedByOfPlan(
              operations.data,
              planned.applied,
              planned.content.generatedBpmn.map((f) => f.path),
            ),
          },
        );
      } else {
        checks.initialContent = check(
          evidence && !("state" in evidence) ? "verified" : "unavailable",
          evidence && !("state" in evidence) ? undefined : "retained_evidence_unavailable",
          {
            commit: initial,
            tree: commit.tree,
            source: "retained_completed_association",
            rawConsentReplay: "unavailable",
          },
        );
        checks.workerReplay = check("unavailable", "raw_intent_pruned");
      }
      const actualBpmn = await parseBpmnFiles(
        actualFiles,
        allElements(actual.model)
          .filter(
            (e) =>
              e.kind === "process" && e.department === input.department && e.bpmnFile !== undefined,
          )
          .map((e) => (e.kind === "process" ? (e.bpmnFile ?? "") : "")),
      );
      const expectedBpmn = await parseBpmnFiles(
        input.expectedFiles,
        allElements(expected.model)
          .filter(
            (e) =>
              e.kind === "process" && e.department === input.department && e.bpmnFile !== undefined,
          )
          .map((e) => (e.kind === "process" ? (e.bpmnFile ?? "") : "")),
      );
      // Replay declarations on the base with the generated diagrams; the planner does not write BPMN.
      const generatedBpmn = paths.flatMap((path) => {
        const content = path.endsWith(".bpmn") ? actualFiles.get(path) : undefined;
        return content === undefined ? [] : [{ path, content }];
      });
      const declaredTargets = await replayDeclaredTargets({
        base: baseFiles,
        baseModel: base.model,
        operations: operations.data,
        department: input.department,
        extraChanges: { upsert: generatedBpmn, delete: [] },
        apply: (files, ops, options) =>
          pool.applyInterviewOperations(`eval-${attempt.id}`, files, ops, options, input.signal),
        between: assertCurrent,
      });
      accounting = await workflowAccounting(db, identity.id);
      const measured = scoreInterview({
        department: input.department,
        expected: { compiled: expected, bpmn: expectedBpmn },
        actual: {
          compiled: actual,
          bpmn: actualBpmn,
          ...(evidence && !("state" in evidence)
            ? { openPoints: evidence.openPoints, processSummaries: evidence.processSummaries }
            : {}),
        },
        activeOperations: operations.data,
        declaredTargets,
        measurements: {
          turns: accounting.turnRecords.length,
          calls: accounting.callCount,
          unknownCalls: accounting.totals.unknownCalls,
          callsWithoutKnownUsage: accounting.totals.callsWithoutKnownUsage,
        },
      });
      const { integration: _unrun, ...scores } = measured;
      scoring = scores;
      checks.bpmn = bpmnCheck({
        department: input.department,
        expected,
        actual,
        actualBpmn,
        matches: measured.matching.elements.matches,
      });
      if (targetBefore === null) checks.mergeSimulation = check("unavailable", "target_missing");
      else {
        const merge = await workspace.mergeTree(targetBefore, initial, {
          wholeFile: (path) => path.endsWith(".bpmn"),
        });
        if (merge.status !== "clean")
          checks.mergeSimulation = check("failed", "merge_conflict", {
            target: targetBefore,
            initialCommit: initial,
            conflicts: merge.conflicts.map((c) => ({ path: c.path, kind: c.kind })),
          });
        else {
          const mergedFiles = await workspace.readTree(merge.tree),
            merged = await compile(mergedFiles);
          const parity = await findingsParity({
            department: input.department,
            expected: expected.diagnostics,
            baseline: base.diagnostics,
            mergedFiles,
            merged: merged.diagnostics,
            expectedModel: expected.model,
            mergedModel: merged.model,
            matches: measured.matching.elements.matches,
            steps: measured.matching.steps,
            compile,
          });
          checks.mergeSimulation = check("verified", undefined, {
            target: targetBefore,
            initialCommit: initial,
            mergeBase: merge.mergeBase,
            tree: merge.tree,
            filesHash: filesHash(mergedFiles),
          });
          checks.findingsParityAfterMerge = findingsParityCheck(
            input.expectedFiles,
            mergedFiles,
            parity,
          );
        }
      }
      await assertCurrent();
    } catch {
      return {
        ...report,
        status: "unavailable" as const,
        reason: input.signal?.aborted ? "cancelled" : "proof_unavailable",
        ...(accounting ? { accounting } : {}),
      };
    } finally {
      const afterRefs = await workspace.listBranches();
      checks.refsUnchanged = check(
        draftIntentHash(beforeRefs) === draftIntentHash(afterRefs) ? "verified" : "failed",
        draftIntentHash(beforeRefs) === draftIntentHash(afterRefs) ? undefined : "refs_changed",
        { before: beforeRefs, after: afterRefs },
      );
    }
    return { ...report, status: "measured" as const, scoring, accounting };
  }
}

/**
 * The changed paths outside the department's own folder that no own maintainedBy or key-user field
 * exception covers (ADR-0026, ADR-0041): the server's own department check of a `propose`
 * over the interview ({@link pathsOutsideDepartments}), so the evaluator never copies its rule.
 *
 */
export function ownershipForbidden(
  paths: readonly string[],
  maintenance: readonly MaintainedByChange[],
  own: string,
): string[] {
  return pathsOutsideDepartments(paths, [own], {
    maintainedBy: maintenance,
    transport: "interview",
  });
}
