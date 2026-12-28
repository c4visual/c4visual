import type { InterviewInvitation, InterviewListQuery } from "@c4visual/api-contract";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { interviewSessions, interviews, proposals } from "../db/schema.ts";
import type { ModelService } from "../model/model-service.ts";
import { documentsOf } from "./interview-documents.ts";
import { documentsOut, interviewListCondition, invitationOut } from "./invitations.ts";
import { interviewProposalCondition } from "./proposal-access.ts";

/**
 * Only a bounded authorized page's department names, by department id, and the names of its
 * process interviews' processes and of the documents an interview reads, by their keys (ADR-0017, 2026-12-12
 * and 2026-12-28); empty/foreign-id requests never compile.
 */
export async function participationDepartmentNames(
  db: Database,
  models: ModelService,
  query: InterviewListQuery,
  userId?: string,
  interviewId?: string,
): Promise<ReadonlyMap<string, string>> {
  const rows = await db
    .select({
      department: interviews.department,
      process: interviews.process,
      documents: interviews.documents,
    })
    .from(interviews)
    .where(interviewListCondition(query, userId, interviewId))
    .orderBy(asc(interviews.id))
    .limit((query.limit ?? 50) + 1);
  if (rows.length === 0) return new Map();
  // Expensive work precedes the caller's canonical list/expiry transaction. No SQL lock is held.
  const compiled = await models.getCompiled("main");
  const names = new Map<string, string>();
  for (const row of rows) {
    const department = compiled?.result.model.elements[`org:${row.department}`];
    if (department?.kind === "department") names.set(row.department, department.name);
    const process =
      row.process === null
        ? undefined
        : compiled?.result.model.elements[row.process as `process:${string}`];
    if (row.process !== null && process?.kind === "process") names.set(row.process, process.name);
    for (const key of documentsOf(row)) {
      const document = compiled?.result.model.elements[key];
      if (document?.kind === "document") names.set(key, document.name);
    }
  }
  return names;
}

/** Bounded metadata only: no session content, proposal title/text, other departments or identities. */
export async function participationMetadata(
  db: Database,
  names: ReadonlyMap<string, string>,
  items: readonly InterviewInvitation[],
  clock: () => Date,
  owner?: { userId: string; loginSessionHash: string },
): Promise<InterviewInvitation[]> {
  if (items.length === 0) return [];
  const rows = await db
    .select({
      identity: interviews,
      lastParticipantActivityAt: interviewSessions.lastParticipantActivityAt,
      number: proposals.number,
      status: proposals.status,
      reviewState: proposals.reviewState,
      canRead:
        owner === undefined
          ? sql<boolean>`false`
          : sql<boolean>`${interviewProposalCondition(owner.userId, { kind: "interview-proposal", loginSessionHash: owner.loginSessionHash }, clock())}`,
    })
    .from(interviews)
    .leftJoin(interviewSessions, eq(interviewSessions.interviewId, interviews.id))
    .leftJoin(
      proposals,
      and(
        eq(interviews.status, "submitted"),
        eq(interviewSessions.proposalNumber, proposals.number),
        eq(proposals.origin, "interview"),
        eq(proposals.originRef, sql`${interviews.id}::text`),
        eq(proposals.createdBy, interviews.userId),
        eq(proposals.targetRef, "main"),
      ),
    )
    .where(
      and(
        inArray(
          interviews.id,
          items.map((item) => item.id),
        ),
        owner === undefined ? undefined : eq(interviews.userId, owner.userId),
      ),
    );
  const byId = new Map(rows.map((row) => [row.identity.id, row]));
  return items.flatMap((item) => {
    const row = byId.get(item.id);
    if (!row) return [];
    const current = invitationOut(row.identity);

    return [
      {
        ...current,
        departmentName: names.get(row.identity.department) ?? null,
        ...(current.process ? { processName: names.get(current.process) ?? null } : {}),
        ...documentsOut(row.identity, (document) => names.get(document) ?? null),
        lastParticipantActivityAt: row.lastParticipantActivityAt?.toISOString() ?? null,
        proposal:
          row.number === null || row.status === null
            ? null
            : {
                number: row.number,
                status: row.status,
                changesRequested: row.reviewState === "changes_requested",
                canRead: row.canRead,
              },
      },
    ];
  });
}
