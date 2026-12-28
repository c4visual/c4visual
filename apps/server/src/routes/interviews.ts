import {
  AiSettings,
  ROUTES as API,
  type InterviewDocuments,
  type InterviewFocus,
  type InterviewProcess,
  type InterviewProcessRefusal,
} from "@c4visual/api-contract";
import { type CompanyModel, type DocumentKey, isArchivedProcess } from "@c4visual/model";
import { and, asc, eq, gt, isNotNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  interviewDocumentChoices,
  interviewDocumentSizes,
  requireInterviewDocuments,
} from "../ai/interview-documents.ts";
import { createInvitation, invitationOut, listInvitations } from "../ai/invitations.ts";
import { participationDepartmentNames, participationMetadata } from "../ai/participation.ts";
import {
  createPendingInvitation,
  listPendingInvitations,
  pendingOut,
  revokePendingInvitation,
} from "../ai/pending-invitations.ts";
import { fenceInterviewSession, materializeInterviewExpiry } from "../ai/session-fence.ts";
import { describeAiSettings } from "../ai/settings.ts";
import { livePrincipalOf, principalOf, requireAuth, transportOf } from "../auth/access.ts";
import { LOCAL_ACCOUNT_PROVIDER } from "../auth/local-accounts.ts";
import { LOCAL_PROVIDER } from "../auth/local-admin.ts";
import { authorizeChange, requireReviewer } from "../auth/permissions.ts";
import { hasRole } from "../auth/roles.ts";
import type { Database } from "../db/client.ts";
import { aiSettings, interviews, users } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { MailService } from "../mail/mail-service.ts";
import type { ModelService } from "../model/model-service.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * What tells two known accounts apart in the invitation picker: the sign-in email, else the user
 * name of a local account or the local admin. An OIDC `sub` is an opaque id, never shown.
 */
export function knownUserLogin(user: {
  readonly email: string | null;
  readonly provider: string;
  readonly subject: string;
}): string | null {
  const email = user.email?.trim();
  if (email) return email;
  return user.provider === LOCAL_PROVIDER || user.provider === LOCAL_ACCOUNT_PROVIDER
    ? user.subject
    : null;
}

/**
 * The name of an invitation's process (ADR-0017, update 2026-12-12) when `main` has it as a
 * process of `department` that is not archived; else 404 `not_found` with the refusal's reason.
 */
export function invitationProcessName(
  model: CompanyModel | undefined,
  department: string,
  process: InterviewProcess,
): string {
  const element = model?.elements[process];
  const refuse = (reason: InterviewProcessRefusal) =>
    new ApiProblem("not_found", "No such process of the department on main", { reason });
  if (
    model === undefined ||
    element?.kind !== "process" ||
    element.department !== `org:${department}`
  )
    throw refuse("process_not_in_department");
  if (isArchivedProcess(model, element)) throw refuse("process_archived");
  return element.name;
}

export function registerInterviewRoutes(
  app: FastifyInstance,
  deps: {
    readonly db: Database;
    readonly models: ModelService;
    readonly recordAudit: RecordAudit;
    readonly keyConfigured: boolean;
    readonly defaultModel: string;
    readonly now?: () => Date;
    readonly cancelSession?: (id: string) => void;
    /** Queues an invitation's mail while mail is on (ADR-0036, update 2026-12-11). */
    readonly mail?: Pick<MailService, "enabled" | "queueInvitation">;
  },
): void {
  const { db, models } = deps;
  const now = deps.now ?? (() => new Date());
  const audit = (
    request: FastifyRequest,
    type: "interview-invite" | "interview-cancel",
    row: typeof interviews.$inferSelect,
  ) => {
    const auth = requireAuth(request);
    return recordAuditSafely(
      deps.recordAudit,
      {
        type,
        actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
        interviewId: row.id,
        userId: row.userId,
        department: row.department,
      },
      request.log,
    );
  };
  /** Queues the invitation's mail and records it; nothing while mail is off. */
  const queueMail = async (
    request: FastifyRequest,
    invitation: {
      readonly interviewId?: string;
      readonly pendingId?: string;
      readonly department: string;
      readonly departmentName: string;
      readonly userId: string | null;
    },
  ) => {
    if (!deps.mail?.enabled) return;
    const queued = await deps.mail.queueInvitation(invitation);
    if (!queued) return;
    const auth = requireAuth(request);
    await recordAuditSafely(
      deps.recordAudit,
      {
        type: "interview-mail",
        actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
        interviewId: invitation.interviewId ?? null,
        pendingId: invitation.pendingId ?? null,
        department: invitation.department,
        userId: invitation.userId,
      },
      request.log,
    );
  };
  async function create(
    request: FastifyRequest,
    department: `org:${string}`,
    userId: string,
    resumeExisting: boolean,
    /** The inviter's focus (ADR-0017, 2026-11-17); a KeyUser's own interview has none. */
    focus: InterviewFocus | null = null,
    /** The process of a process interview (ADR-0017, 2026-12-12); a KeyUser's own has none. */
    process: InterviewProcess | null = null,
    /** The documents to draft a process from (ADR-0017, 2026-12-28). */
    documents: InterviewDocuments | null = null,
  ) {
    const availability = await describeAiSettings(db, deps.keyConfigured, deps.defaultModel, now());
    if (!availability.aiAvailable)
      throw new ApiProblem("service_unavailable", "Interview AI is unavailable", {
        reason: availability.availability,
      });
    const id = department.slice(4);
    if (resumeExisting) {
      const permission = authorizeChange(principalOf(request), {
        action: "propose",
        target: "main",
        paths: [`departments/${id}/interview.c4v`],
        transport: "interview",
      });
      if (!permission.allowed)
        throw new ApiProblem("forbidden", "Department is outside your scope", {
          reason: permission.reason,
        });
    }
    const compiled = await models.getCompiled("main");
    const element = compiled?.result.model.elements[department];
    if (element?.kind !== "department")
      throw new ApiProblem("not_found", "No such department on main");
    if (process !== null) invitationProcessName(compiled?.result.model, id, process);
    if (documents !== null && compiled !== null)
      await requireInterviewDocuments(models, compiled.result.model, department, documents);
    const result = await createInvitation(db, {
      userId,
      department: id,
      invitedBy: requireAuth(request).userId,
      focus,
      process,
      documents,
      keyConfigured: deps.keyConfigured,
      now,
      resumeExisting,
      ...(deps.cancelSession ? { cancelLocal: deps.cancelSession } : {}),
    });
    if (result.created) await audit(request, "interview-invite", result.row);
    // An Expert's or admin's invitation tells the person by mail; a KeyUser's own start does not.
    if (result.created && !resumeExisting)
      await queueMail(request, {
        interviewId: result.row.id,
        department: id,
        departmentName: element.name,
        userId,
      });
    return {
      invitation: invitationOut(result.row),
      otherOpenInterviews: result.otherOpenInterviews,
      created: result.created,
    };
  }
  addContractRoute(app, API.createInterviewInvitation, async ({ body }, request) => {
    const { created: _, ...response } = await create(
      request,
      body.department,
      body.userId,
      false,
      body.focus ?? null,
      body.process ?? null,
      body.documents ?? null,
    );
    return response;
  });
  addContractRoute(
    app,
    API.startOwnInterview,
    async ({ body }, request) =>
      create(
        request,
        body.department,
        requireAuth(request).userId,
        true,
        null,
        null,
        body.documents ?? null,
      ),
    { transport: "interview" },
  );
  addContractRoute(app, API.interviewDocumentChoices, async ({ query }) => {
    const compiled = await models.getCompiled("main");
    const element = compiled?.result.model.elements[query.department];
    if (compiled === null || element?.kind !== "department")
      throw new ApiProblem("not_found", "No such department on main");
    return {
      documents: await interviewDocumentChoices(models, compiled.result.model, query.department),
    };
  });
  addContractRoute(app, API.listInterviewInvitations, async ({ query }, request, reply) => {
    reply.header("cache-control", "no-store");
    const names = await participationDepartmentNames(db, models, query);
    const page = await listInvitations(db, query, now, undefined, deps.cancelSession);
    const items = await participationMetadata(db, names, page.items, now);
    // Names may require a compile wait: the roster is still Expert-only at disclosure time.
    const principal = await livePrincipalOf(request, db, undefined, now);
    if (principal === null) throw new ApiProblem("unauthenticated", "Login session ended");
    requireReviewer(principal, "Interview administration requires an Expert role");
    return { ...page, items };
  });
  addContractRoute(
    app,
    API.myInterviews,
    async ({ query }, request, reply) => {
      reply.header("cache-control", "no-store");
      const auth = requireAuth(request);
      if (!auth.sessionHash) throw new ApiProblem("unauthenticated", "Login session ended");
      const names = await participationDepartmentNames(db, models, query, auth.userId);
      const page = await listInvitations(db, query, now, auth.userId, deps.cancelSession);
      const items = await participationMetadata(db, names, page.items, now, {
        userId: auth.userId,
        loginSessionHash: auth.sessionHash,
      });
      if ((await livePrincipalOf(request, db, undefined, now)) === null)
        throw new ApiProblem("unauthenticated", "Login session ended");
      return { ...page, items };
    },
    { transport: "interview" },
  );
  addContractRoute(
    app,
    API.interviewParticipation,
    async ({ params }, request, reply) => {
      reply.header("cache-control", "no-store");
      const auth = requireAuth(request);
      if (!auth.sessionHash) throw new ApiProblem("unauthenticated", "Login session ended");
      const names = await participationDepartmentNames(
        db,
        models,
        { limit: 1 },
        auth.userId,
        params.id,
      );
      const page = await listInvitations(
        db,
        { limit: 1 },
        now,
        auth.userId,
        deps.cancelSession,
        params.id,
      );
      const [listed] = page.items;
      if (listed === undefined) throw new ApiProblem("not_found", "No such interview");
      // Before it begins the person sees what would be read, and may leave documents out (#579).
      const compiled =
        listed.status === "invited" && listed.documents !== undefined
          ? await models.getCompiled("main")
          : null;
      const sizes =
        compiled === null || listed.documents === undefined
          ? undefined
          : await interviewDocumentSizes(
              models,
              compiled.result.model,
              listed.department,
              listed.documents.map(({ document }) => document),
            );
      const [item] = await participationMetadata(db, names, page.items, now, {
        userId: auth.userId,
        loginSessionHash: auth.sessionHash,
      });
      if ((await livePrincipalOf(request, db, undefined, now)) === null)
        throw new ApiProblem("unauthenticated", "Login session ended");
      if (!item) throw new ApiProblem("not_found", "No such interview");
      return sizes === undefined || item.documents === undefined
        ? item
        : {
            ...item,
            documents: item.documents.map((entry) => ({
              ...entry,
              bytes: sizes.get(entry.document) ?? null,
            })),
          };
    },
    { transport: "interview" },
  );
  // Invitations that wait for a person's first sign-in (ADR-0017, update 2026-12-10).
  const auditPending = (
    request: FastifyRequest,
    action: "create" | "revoke",
    row: { readonly id: string; readonly department: string },
  ) => {
    const auth = requireAuth(request);
    return recordAuditSafely(
      deps.recordAudit,
      {
        type: "interview-pending",
        actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
        action,
        pendingId: row.id,
        department: row.department,
        userId: null,
        interviewId: null,
      },
      request.log,
    );
  };
  const departmentOnMain = async (id: string) => {
    const compiled = await models.getCompiled("main");
    const element = compiled?.result.model.elements[`org:${id}`];
    return {
      name: element?.kind === "department" ? element.name : undefined,
      model: compiled?.result.model,
    };
  };
  addContractRoute(app, API.createPendingInterviewInvitation, async ({ body }, request) => {
    const availability = await describeAiSettings(db, deps.keyConfigured, deps.defaultModel, now());
    if (!availability.aiAvailable)
      throw new ApiProblem("service_unavailable", "Interview AI is unavailable", {
        reason: availability.availability,
      });
    const id = body.department.slice(4);
    const { name, model } = await departmentOnMain(id);
    if (name === undefined) throw new ApiProblem("not_found", "No such department on main");
    const process = body.process ?? null;
    const processName = process === null ? undefined : invitationProcessName(model, id, process);
    const documents = body.documents ?? null;
    if (documents !== null && model !== undefined)
      await requireInterviewDocuments(models, model, body.department, documents);
    const documentName = (key: string) => model?.elements[key as DocumentKey]?.name ?? null;
    const row = await createPendingInvitation(db, {
      email: body.email,
      department: id,
      invitedBy: requireAuth(request).userId,
      focus: body.focus ?? null,
      process,
      documents,
      keyConfigured: deps.keyConfigured,
      now,
    });
    await auditPending(request, "create", row);
    await queueMail(request, {
      pendingId: row.id,
      department: id,
      departmentName: name,
      userId: null,
    });
    return { invitation: pendingOut(row, name, processName, documentName) };
  });
  addContractRoute(app, API.listPendingInterviewInvitations, async ({ query }, request, reply) => {
    reply.header("cache-control", "no-store");
    const compiled = await models.getCompiled("main");
    const page = await listPendingInvitations(db, query, now());
    // The addresses are disclosed to a live Expert or admin only, as the invitation roster is.
    const principal = await livePrincipalOf(request, db, undefined, now);
    if (principal === null) throw new ApiProblem("unauthenticated", "Login session ended");
    requireReviewer(principal, "Interview administration requires an Expert role");
    return {
      items: page.rows.map((row) => {
        const element = compiled?.result.model.elements[`org:${row.department}`];
        const process =
          row.process === null
            ? undefined
            : compiled?.result.model.elements[row.process as `process:${string}`];
        return pendingOut(
          row,
          element?.kind === "department" ? element.name : null,
          process?.kind === "process" ? process.name : null,
          (key) => compiled?.result.model.elements[key as DocumentKey]?.name ?? null,
        );
      }),
      nextCursor: page.nextCursor,
    };
  });
  addContractRoute(app, API.revokePendingInterviewInvitation, async ({ params }, request) => {
    const row = await revokePendingInvitation(db, params.id);
    await auditPending(request, "revoke", row);
    return undefined;
  });
  addContractRoute(app, API.listInterviewKnownUsers, async ({ query }) => {
    const limit = query.limit ?? 50;
    const rows = await db
      .select({
        id: users.id,
        displayName: users.displayName,
        email: users.email,
        provider: users.provider,
        subject: users.subject,
      })
      .from(users)
      .where(
        and(
          isNotNull(users.lastLoginAt),
          query.cursor === undefined ? undefined : gt(users.id, query.cursor),
        ),
      )
      .orderBy(asc(users.id))
      .limit(limit + 1);
    return {
      users: rows.slice(0, limit).map((row) => ({
        id: row.id,
        displayName: row.displayName,
        login: knownUserLogin(row),
      })),
      nextCursor: rows.length > limit ? (rows[limit - 1]?.id ?? null) : null,
    };
  });
  addContractRoute(
    app,
    API.cancelInterview,
    async ({ params }, request) => {
      const auth = requireAuth(request);
      const result = await db.transaction(async (tx) => {
        const [locked] = await tx
          .select()
          .from(interviews)
          .where(eq(interviews.id, params.id))
          .for("update");
        if (
          !locked ||
          (locked.userId !== auth.userId && (auth.role === null || !hasRole(auth.role, "expert")))
        )
          throw new ApiProblem("not_found", "No such interview");
        if (locked.status === "cancelled")
          return { row: locked, changed: false, refused: false, expired: false };
        // Only this identity's expiry is materialized, under its own lock and then the policy
        // FOR SHARE: the order of every session access, never a global update of other rows.
        const [policy] = await tx
          .select({ settings: aiSettings.settings })
          .from(aiSettings)
          .where(eq(aiSettings.id, 1))
          .for("share");
        const materialized = await materializeInterviewExpiry(
          tx,
          locked,
          AiSettings.parse(policy?.settings ?? undefined),
          now,
          false,
        );
        const row = materialized.interview;
        // Submitting cancellation needs the durable attempt coordinator, never a blind status
        // update. A refusal returns, so the materialized expiry commits.
        if (!["invited", "active", "paused", "confirmed"].includes(row.status))
          return { row, changed: false, refused: true, expired: materialized.invalidated };
        const cancelledAt = now();
        await fenceInterviewSession(tx, row.id, cancelledAt, cancelledAt, false);
        const [cancelled] = await tx
          .update(interviews)
          .set({ status: "cancelled", updatedAt: cancelledAt })
          .where(eq(interviews.id, params.id))
          .returning();
        if (!cancelled) throw new Error("Interview cancellation returned no row");
        return { row: cancelled, changed: true, refused: false, expired: false };
      });
      if (result.expired) {
        try {
          deps.cancelSession?.(result.row.id);
        } catch {
          /* The SQL generation fence is authoritative; local cancellation is best-effort. */
        }
      }
      if (result.refused)
        throw new ApiProblem("conflict", "Interview cannot be cancelled in its current state");
      if (result.changed) {
        try {
          deps.cancelSession?.(result.row.id);
        } catch {
          request.log.error(
            { interviewId: result.row.id },
            "Local cancellation failed; durable interview fence remains active",
          );
        }
        await audit(request, "interview-cancel", result.row);
      }
      return invitationOut(result.row);
    },
    { transport: "interview" },
  );
}
