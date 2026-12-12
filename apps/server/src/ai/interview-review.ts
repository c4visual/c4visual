import {
  AiSettings,
  type InterviewProposalEvidence,
  type InterviewProposalEvidenceRecord,
  type InterviewProposalReview,
} from "@c4visual/api-contract";
import { type ElementKey, isElementKey, isSafeWorkspacePath } from "@c4visual/model";
import { and, eq, sql } from "drizzle-orm";
import { ZodError } from "zod";
import type { Database } from "../db/client.ts";
import {
  aiSettings,
  interviewSessions,
  interviewSubmissionAttempts,
  interviews,
  proposalEvents,
  proposals,
  roleAssignments,
  roleMappings,
  sessions,
  users,
} from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import { previewNames } from "../model/preview-names.ts";
import { defaultAiSettings } from "./defaults.ts";
import { readInterviewProposalEvidence } from "./interview-proposal-evidence.ts";
import { focusOf, processOf } from "./invitations.ts";
import { sessionCleanupDeadline } from "./session-deadlines.ts";
import type { InterviewSessionMessage } from "./session-types.ts";

/** Role evidence is evaluated in the final disclosure SELECT, not a captured HTTP principal. */
function role(reviewer: boolean) {
  const allowed = reviewer
    ? sql`in ('expert','admin')`
    : sql`in ('viewer','keyuser','expert','admin')`;
  return sql<boolean>`(exists (select 1 from ${roleAssignments} where ${roleAssignments.userId} = ${users.id} and ${roleAssignments.role} ${allowed}) or exists (select 1 from ${roleMappings} where ${roleMappings.idpGroup} = any(${users.groups}) and ${roleMappings.role} ${allowed}))`;
}
const denied = () => new ApiProblem("forbidden", "Interview review access is unavailable");

/** Canonical SQL association, effective roles, exact cookie, retention and close intent are read
 * together after all compiler/Git awaits. No further async work occurs after this final read. */
/**
 * The element keys a review names (`names`): a process interview's process, also when the
 * evidence is unavailable, so its line does not claim `main` lost it; and every element key an
 * operation's summary names, single or in a list (follow-ups, stages, KPIs and whatever a later
 * operation adds), without a hand-kept list of parameter names (#426).
 */
export function interviewReviewReferences(
  process: ElementKey | null,
  evidence: Pick<InterviewProposalEvidence, "summaries" | "processSummaries"> | null,
): ElementKey[] {
  const references = new Set<ElementKey>();
  if (process !== null) references.add(process);
  for (const summary of evidence?.summaries ?? [])
    for (const value of Object.values(summary.params))
      for (const key of Array.isArray(value) ? value : [value])
        if (typeof key === "string" && isElementKey(key)) references.add(key);
  for (const summary of evidence?.processSummaries ?? []) {
    references.add(summary.process);
    for (const point of summary.openPoints)
      if (point.kind === "approximation") {
        references.add(point.process);
        references.add(point.data);
      }
  }
  return [...references];
}

export class InterviewReviewService {
  private readonly db: Database;
  private readonly models: ModelService;
  private readonly clock: () => Date;
  constructor(db: Database, models: ModelService, clock: () => Date = () => new Date()) {
    this.db = db;
    this.models = models;
    this.clock = clock;
  }
  private async admission(number: number, actor: { userId: string; loginSessionHash: string }) {
    const [row] = await this.db
      .select({
        proposal: proposals,
        ordinary: role(false),
        reviewer: role(true),
        loginExpiresAt: sessions.expiresAt,
        interviewId: interviews.id,
        owner: interviews.userId,
        identityStatus: interviews.status,
        focusAreas: interviews.focusAreas,
        focusNote: interviews.focusNote,
        process: interviews.process,
        terminalAt: interviewSessions.terminalAt,
        proposalNumber: interviewSessions.proposalNumber,
        revokedAt: interviewSessions.proposalAccessRevokedAt,
        prunedAt: interviewSessions.contentPrunedAt,
        transcript: sql<
          readonly InterviewSessionMessage[] | null
        >`${interviewSessions.content}->'transcript'`,
        closed: sql<boolean>`exists (select 1 from ${proposalEvents} where ${proposalEvents.number} = ${proposals.number} and ${proposalEvents.type} = 'close_intent')`,
        commit: interviewSubmissionAttempts.proposalCommit,
        attemptState: interviewSubmissionAttempts.state,
        settings: aiSettings.settings,
      })
      .from(proposals)
      .innerJoin(
        sessions,
        and(eq(sessions.tokenHash, actor.loginSessionHash), eq(sessions.userId, actor.userId)),
      )
      .innerJoin(users, eq(users.id, sessions.userId))
      .leftJoin(
        interviewSubmissionAttempts,
        eq(interviewSubmissionAttempts.proposalNumber, proposals.number),
      )
      .leftJoin(interviews, eq(interviews.id, interviewSubmissionAttempts.interviewId))
      .leftJoin(interviewSessions, eq(interviewSessions.interviewId, interviews.id))
      .leftJoin(aiSettings, eq(aiSettings.id, 1))
      .where(eq(proposals.number, number));
    const now = this.clock();
    if (!row || row.loginExpiresAt <= now) throw denied();
    // A pending/unverified partial proposal never becomes readable through this endpoint.
    if (row.attemptState !== null && row.attemptState !== "completed") throw denied();
    const canonical =
      row.attemptState === "completed" &&
      row.proposal.origin === "interview" &&
      row.interviewId !== null &&
      row.proposalNumber === number &&
      row.proposal.originRef === row.interviewId &&
      row.proposal.createdBy === row.owner &&
      row.proposal.targetRef === "main";
    const scoped =
      canonical &&
      row.owner === actor.userId &&
      row.identityStatus === "submitted" &&
      row.proposal.status === "open" &&
      !row.closed &&
      row.revokedAt === null;
    if (!row.ordinary && !scoped) throw denied();
    // Only an authorized ordinary reader can learn that this is a different proposal type.
    if (row.proposal.origin !== "interview")
      throw new ApiProblem("proposal_not_found", "No interview proposal");
    return { ...row, canonical, transcriptAllowed: canonical && (row.reviewer || scoped), now };
  }
  async read(
    number: number,
    actor: { userId: string; loginSessionHash: string },
  ): Promise<InterviewProposalReview> {
    const initial = await this.admission(number, actor);
    let evidence: InterviewProposalEvidenceRecord | null = null;
    try {
      evidence = await readInterviewProposalEvidence(this.db, number);
    } catch (error) {
      if (
        !(error instanceof ZodError || (error instanceof ApiProblem && error.code === "conflict"))
      )
        throw error;
    }
    let names: Pick<InterviewProposalReview, "names" | "parents" | "steps"> = {
      names: {},
      parents: {},
      steps: {},
    };
    const freeTextFiles: InterviewProposalReview["freeTextFiles"] = [];
    const process = processOf(initial);
    const usable = evidence !== null && !("state" in evidence) ? evidence : null;
    if (initial.canonical && initial.commit !== null && (usable !== null || process !== null)) {
      const references = interviewReviewReferences(process, usable);
      const compiled = await this.models.readCompiled(initial.commit);
      names = previewNames(
        compiled.result.model,
        compiled.result.model,
        { added: [], removed: [], changed: [] },
        [],
        references,
      );
      const paths = new Set(
        (usable?.summaries ?? [])
          .filter((item) => item.op === "writeDepartmentText")
          .map((item) => item.params.path),
      );
      for (const path of paths) {
        if (typeof path !== "string" || !isSafeWorkspacePath(path) || !path.endsWith(".c4v"))
          continue;
        const text = compiled.files.get(path) ?? null;
        freeTextFiles.push({
          path,
          text: text?.slice(0, 64000) ?? null,
          truncated: text !== null && text.length > 64000,
        });
      }
    }
    const current = await this.admission(number, actor);
    // A changed association cannot reuse previously loaded architecture/private material.
    if (current.commit !== initial.commit || current.interviewId !== initial.interviewId)
      throw denied();
    let transcript: InterviewProposalReview["transcript"] = { state: "restricted" };
    if (current.transcriptAllowed) {
      const retention = AiSettings.parse(current.settings ?? defaultAiSettings()).retention;
      const closedAt =
        current.proposal.status === "merged"
          ? current.proposal.mergedAt
          : current.proposal.closedAt;
      const expiresAt =
        current.identityStatus === null ||
        (["cancelled", "expired", "abandoned"].includes(current.identityStatus) &&
          current.terminalAt === null)
          ? new Date(0)
          : sessionCleanupDeadline(
              {
                status: current.identityStatus,
                terminalAt: current.terminalAt,
                proposalClosedAt: closedAt,
              },
              retention,
            );
      if (current.prunedAt !== null) transcript = { state: "pruned" };
      // A partial restore without the canonical closure date proves neither a live retention
      // window nor deletion. Keep architecture evidence, and disclose no private conversation.
      else if (current.proposal.status !== "open" && closedAt === null)
        transcript = { state: "restricted" };
      else if (expiresAt !== null && expiresAt <= current.now)
        transcript = { state: "retention_ended" };
      else {
        const messages = current.transcript ?? [];
        transcript = {
          state: "available",
          omitted: Math.max(0, messages.length - 100),
          messages: messages.slice(0, 100).map(({ id, role, text, createdAt, complete }) => ({
            id,
            role,
            text: text.slice(0, 10000),
            createdAt,
            complete,
            truncated: text.length > 10000,
          })),
        };
      }
    }
    return {
      initialCommit: current.canonical ? current.commit : null,
      // The inviter's focus (ADR-0017, 2026-11-17): how the conversation was steered.
      focus:
        current.canonical && current.focusAreas !== null
          ? focusOf({ focusAreas: current.focusAreas, focusNote: current.focusNote })
          : null,
      // A process interview's process (ADR-0017, 2026-12-12): the review marks operations on others.
      process: current.canonical ? processOf(current) : null,
      evidence,
      ...names,
      freeTextFiles,
      transcript,
    };
  }
}
