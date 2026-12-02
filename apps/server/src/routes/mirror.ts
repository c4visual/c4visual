import {
  ROUTES as API,
  MIRROR_VARIABLES,
  type MirrorRequiredVariable,
  type MirrorStatusResponse,
} from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { requireAuth, transportOf } from "../auth/access.ts";
import { ApiProblem } from "../errors.ts";
import type { MirrorService, MirrorStatus } from "../mirror/mirror-service.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * The service's status as the contract's answer: dates as ISO text, refs without the full name,
 * and the required variables still unset (`C4V_MIRROR_TOKEN` stands for it or its `_FILE`).
 */
export function mirrorStatusResponse(status: MirrorStatus): MirrorStatusResponse {
  const missing: MirrorRequiredVariable[] = [];
  if (!status.configured.url) missing.push(MIRROR_VARIABLES.url);
  if (!status.configured.token) missing.push(MIRROR_VARIABLES.token);
  return {
    state: status.state,
    configured: status.configured.url && status.configured.token,
    credentialConfigured: status.configured.token,
    url: status.url,
    missing,
    lastAttemptAt: status.lastAttemptAt?.toISOString() ?? null,
    lastSuccessAt: status.lastSuccessAt?.toISOString() ?? null,
    lastError:
      status.lastError === null
        ? null
        : { message: status.lastError.message, since: status.lastError.since.toISOString() },
    refs: status.refs.map((ref) => ({ name: ref.name, commit: ref.commit })),
  };
}

/**
 * Administration → "Spiegelung" (ADR-0031): the push mirror's status and "Jetzt spiegeln".
 * Admins only, session only (`tokenScope: none`, as `/api/v1/admin/ai`). Neither route takes an
 * input: the URL and the token come from the environment only, and no answer, log line or
 * audit row carries the token.
 */
export function registerMirrorRoutes(
  app: FastifyInstance,
  deps: { readonly mirror: MirrorService; readonly recordAudit: RecordAudit },
): void {
  const { mirror, recordAudit } = deps;
  addContractRoute(app, API.mirrorStatus, async () => mirrorStatusResponse(mirror.status()));
  addContractRoute(app, API.syncMirror, async (_input, request) => {
    if (!mirror.enabled) {
      throw new ApiProblem("conflict", "The mirror is not configured");
    }
    // Starts the push (or the one right after a running push) and answers at once: the page
    // reads the status until it ended. `syncNow` never rejects; the catch is for safety only.
    mirror.syncNow().catch((error: unknown) => {
      request.log.error({ err: error }, "mirror sync failed");
    });
    const auth = requireAuth(request);
    // Actor and time only: no URL, token, header or error text (ADR-0031).
    await recordAuditSafely(
      recordAudit,
      {
        type: "mirror-sync",
        actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
      },
      request.log,
    );
    return mirrorStatusResponse(mirror.status());
  });
}
