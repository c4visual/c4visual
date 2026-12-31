import { type AiConnectionOutcome, ROUTES as API } from "@c4visual/api-contract";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { interviewsNearLimit } from "../ai/budget-state.ts";
import { recommendedAiModel } from "../ai/defaults.ts";
import type { InterviewAnthropic } from "../ai/interview-anthropic.ts";
import { AiProviderStatus } from "../ai/provider-status.ts";
import { describeAiSettings, readAiSettings } from "../ai/settings.ts";
import { requireAuth, transportOf } from "../auth/access.ts";
import type { Database } from "../db/client.ts";
import { aiSettings, interviewSessions, interviewTurns } from "../db/schema.ts";
import type { Stopping } from "../stopping.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";

export function registerAiSettingsRoutes(
  app: FastifyInstance,
  deps: {
    readonly stopping: Pick<Stopping, "first">;
    readonly db: Database;
    readonly recordAudit: RecordAudit;
    readonly keyConfigured: boolean;
    /** Best-effort local provider abort, only after the settings write committed. */
    readonly disabled?: (turnIds: readonly string[]) => void;
    /** The same for the calls that make drafts, when the main or their own switch is off. */
    readonly draftsDisabled?: () => void;
    readonly defaultModel?: string;
    readonly now?: () => Date;
    /** The provider client of the configured key; absent or `null` without a key. */
    readonly anthropic?: InterviewAnthropic | null;
    /** This process's last interview failure and the check's rate limit. */
    readonly providerStatus?: AiProviderStatus;
  },
): void {
  const { db, recordAudit, keyConfigured, defaultModel } = deps;
  const anthropic = deps.anthropic ?? null;
  const providerStatus = deps.providerStatus ?? new AiProviderStatus();
  const describe = async () => {
    const described = await describeAiSettings(db, keyConfigured, defaultModel, deps.now?.());
    const recommendedModel = recommendedAiModel(described.settings.model, defaultModel);
    return {
      ...described,
      lastFailure: providerStatus.lastFailure(),
      interviewsNearLimit: await interviewsNearLimit(db, described.settings),
      ...(recommendedModel === undefined ? {} : { recommendedModel }),
    };
  };
  // A check in flight ends when the server starts to close (its own deadline is 15 s), before it waits for the requests in flight.
  const closing = new AbortController();
  deps.stopping.first(() => closing.abort());
  // "Verbindung prüfen": one token count with the configured key and the form's model.
  // No output tokens, no interview budget, no retry. The answer and the audit row carry the
  // outcome only: never the key, a provider message or a provider body, and nothing is logged.
  addContractRoute(app, API.checkAiConnection, async ({ body }, request) => {
    const now = deps.now?.() ?? new Date();
    const checkedAt = now.toISOString();
    let outcome: Exclude<AiConnectionOutcome, "throttled">;
    if (anthropic === null) outcome = "no_key";
    else {
      // One provider request per interval for the whole process, whoever presses.
      const retryAfterSeconds = providerStatus.admitCheck(now);
      if (retryAfterSeconds !== null)
        return { outcome: "throttled" as const, model: null, checkedAt, retryAfterSeconds };
      outcome = (await anthropic.check(body, closing.signal)) ?? "ok";
    }
    const auth = requireAuth(request);
    await recordAuditSafely(
      recordAudit,
      {
        type: "ai-connection-check",
        actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
        outcome,
      },
      request.log,
    );
    return { outcome, model: outcome === "ok" ? body.model : null, checkedAt };
  });
  addContractRoute(app, API.aiSettings, describe);
  addContractRoute(app, API.updateAiSettings, async ({ body }, request) => {
    await readAiSettings(db, defaultModel);
    // Audit the action only: no prompt text, key, or arbitrary settings values can leak.
    const aborted = await db.transaction(async (tx) => {
      // Publication holds this row FOR SHARE before locking a session/turn. Updating it first
      // serializes this fence without acquiring an identity lock in the opposite order.
      await tx.update(aiSettings).set({ settings: body }).where(eq(aiSettings.id, 1));
      if (body.enabled) return [];
      // Read identities without locking turn rows. Cancellation also locks session → turn,
      // so preserve that order even on paths that do not take a policy lock.
      const turns = await tx
        .select({ id: interviewTurns.id })
        .from(interviewTurns)
        .where(eq(interviewTurns.status, "claimed"));
      if (turns.length)
        await tx
          .update(interviewSessions)
          .set({ activeTurnId: null })
          .where(
            inArray(
              interviewSessions.activeTurnId,
              turns.map((turn) => turn.id),
            ),
          );
      if (turns.length)
        await tx
          .update(interviewTurns)
          .set({ status: "aborted", finishedAt: deps.now?.() ?? new Date() })
          .where(
            and(
              eq(interviewTurns.status, "claimed"),
              inArray(
                interviewTurns.id,
                turns.map((turn) => turn.id),
              ),
            ),
          );
      // Keep accepted intent/history, status, writer lease and retention unchanged. A later
      // re-enable cannot revive these exact durable turn IDs, including on another process.
      return turns.map((turn) => turn.id);
    });
    if (!body.enabled) {
      try {
        deps.disabled?.(aborted);
      } catch {
        request.log.error(
          { dependency: "interview_agent" },
          "Local AI cancellation failed; live policy remains disabled",
        );
      }
    }
    // A call that had not reached the ledger yet is refused there by the settings just stored.
    if (!body.enabled || !body.documentDraftsEnabled) deps.draftsDisabled?.();
    const auth = requireAuth(request);
    await recordAuditSafely(
      recordAudit,
      {
        type: "ai-settings-change",
        actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
      },
      request.log,
    );
    return describe();
  });
}
