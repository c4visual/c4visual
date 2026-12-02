import {
  ROUTES as API,
  type MailStatusResponse,
  type MyMailResponse,
} from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { requireAuth, transportOf } from "../auth/access.ts";
import { ApiProblem } from "../errors.ts";
import type { MailService, MailStatus } from "../mail/mail-service.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";

/** The service's status as the contract's answer: dates as ISO text. */
export function mailStatusResponse(
  status: MailStatus,
  recipientAddress: boolean,
): MailStatusResponse {
  return {
    state: status.state,
    configured: status.configured.url && status.configured.from,
    missing: [...status.missing],
    host: status.host,
    from: status.from,
    publicUrl: status.publicUrl,
    queued: status.queued,
    lastSuccessAt: status.lastSuccessAt?.toISOString() ?? null,
    lastError:
      status.lastError === null
        ? null
        : { message: status.lastError.message, since: status.lastError.since.toISOString() },
    recipientAddress,
  };
}

/**
 * Email notifications (ADR-0036): Administration → "E-Mail" (the status and "Testmail an
 * mich senden", admins only, session only) and the caller's own address for Konto →
 * "Benachrichtigungen". No route takes an input: the SMTP server and the sender come from the
 * environment only, a test mail goes to the caller's own address, and no answer, log line or
 * audit row carries a credential or someone else's address.
 */
export function registerMailRoutes(
  app: FastifyInstance,
  deps: { readonly mail: MailService; readonly recordAudit: RecordAudit },
): void {
  const { mail, recordAudit } = deps;
  addContractRoute(app, API.mailStatus, async (_input, request) => {
    const address = await mail.addressOf(requireAuth(request).userId);
    return mailStatusResponse(await mail.status(), address !== null);
  });
  addContractRoute(app, API.sendTestMail, async (_input, request) => {
    const auth = requireAuth(request);
    const result = await mail.sendTest(auth.userId);
    if (result === null) {
      throw new ApiProblem("conflict", "Mail is not configured, or the account has no address");
    }
    // Actor and time only: no address, server or error text (ADR-0036).
    await recordAuditSafely(
      recordAudit,
      {
        type: "mail-test",
        actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
      },
      request.log,
    );
    return result;
  });
  addContractRoute(app, API.myMail, async (_input, request): Promise<MyMailResponse> => {
    const { userId } = requireAuth(request);
    return {
      configured: mail.enabled,
      address: await mail.addressOf(userId),
      interviewConsent: await mail.interviewConsentOf(userId),
    };
  });
}
