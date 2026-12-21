import type { TooManyAttemptsDetails } from "@c4visual/api-contract";
import type { FastifyReply, FastifyRequest } from "fastify";
import { ApiProblem } from "../errors.ts";
import { clientKey } from "./client-key.ts";
import type { LoginOutcome } from "./local-accounts.ts";
import type { LoginThrottle } from "./login-throttle.ts";

/** One HTTP refusal for every password entry point; no credentials reach logs. */
function refused(
  request: FastifyRequest,
  reply: FastifyReply,
  kind: "limited" | "busy",
  retryAfterSeconds: number,
): never {
  request.log.warn(
    { clientAddress: request.ip, reason: kind, retryAfterSeconds },
    "local login throttled",
  );
  reply.header("retry-after", String(retryAfterSeconds));
  const details: TooManyAttemptsDetails = { retryAfterSeconds };
  throw new ApiProblem("too_many_attempts", "Too many sign-in attempts", details);
}

/** Admin, account, first-password and current-password checks share one gate and failure map. */
export async function checkedCredentials(
  throttle: LoginThrottle,
  request: FastifyRequest,
  reply: FastifyReply,
  check: () => Promise<LoginOutcome>,
): Promise<LoginOutcome> {
  let outcome: LoginOutcome = { kind: "refused" };
  const attempt = await throttle.attempt(clientKey(request.ip), async () => {
    outcome = await check();
    return outcome.kind !== "refused";
  });
  if (attempt.kind === "limited" || attempt.kind === "busy") {
    refused(request, reply, attempt.kind, attempt.retryAfterSeconds);
  }
  return outcome;
}

/** Hashing is bounded by the same gate, but is not a password-guessing attempt. */
export async function passwordWork<T>(
  throttle: LoginThrottle,
  request: FastifyRequest,
  reply: FastifyReply,
  work: () => Promise<T>,
): Promise<T> {
  const result = await throttle.run(work);
  if (result.kind === "busy") refused(request, reply, result.kind, result.retryAfterSeconds);
  return result.value;
}
