import {
  ROUTES as API,
  type InvalidPasswordDetails,
  type LocalAccountAction,
  normalizeLocalUsername,
  passwordProblem,
  type UserRole,
} from "@c4visual/api-contract";
import { and, eq, ne } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth, transportOf } from "../auth/access.ts";
import { revokeUserApiTokens } from "../auth/api-tokens.ts";
import {
  type Credentials,
  createLocalAccount,
  deleteUnusedLocalAccount,
  findLocalAccount,
  generateOneTimePassword,
  type LocalAccountInfo,
  listLocalAccounts,
  replacePassword,
  setLocalAccountDisabled,
  setOneTimePassword,
} from "../auth/local-accounts.ts";
import type { LoginThrottle } from "../auth/login-throttle.ts";
import { checkedCredentials, passwordWork } from "../auth/password-work.ts";
import { endUserSessions } from "../auth/sessions.ts";
import type { LocalAccountsConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import { sessions } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { type AuditActor, type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";

const uuid = z.uuid();

/** An account as the contract lists it (`LocalAccount`): dates as ISO text. */
function accountOut(account: LocalAccountInfo) {
  return {
    ...account,
    roles: [...account.roles],
    createdAt: account.createdAt.toISOString(),
    lastLoginAt: account.lastLoginAt?.toISOString() ?? null,
  };
}

/** `invalid_password` (422) with the rule the new password breaks. */
export function invalidPassword(reason: InvalidPasswordDetails["reason"]): ApiProblem {
  const details: InvalidPasswordDetails = { reason };
  return new ApiProblem("invalid_password", "The new password breaks a password rule", details);
}

/**
 * The audit of a new local account: its `local-account` event (`create`) and its first role's
 * `role-assignment-create`, by `actor`. "Konto anlegen" and the quick start's logins
 * (src/quickstart/quickstart-logins.ts) record the same two events; a failed record is logged at
 * error and the account stands.
 */
export async function recordAccountCreated(
  recordAudit: RecordAudit,
  actor: AuditActor,
  log: { error(object: object, message: string): void },
  account: { readonly id: string; readonly username: string },
  assignment: { readonly id: string; readonly role: UserRole; readonly department: string | null },
): Promise<void> {
  await recordAuditSafely(
    recordAudit,
    {
      type: "local-account",
      actor,
      action: "create",
      userId: account.id,
      username: account.username,
    },
    log,
    { userId: account.id, action: "create" },
  );
  await recordAuditSafely(
    recordAudit,
    {
      type: "role-assignment-create",
      actor,
      assignmentId: assignment.id,
      userId: account.id,
      role: assignment.role,
      department: assignment.department,
    },
    log,
    { assignmentId: assignment.id },
  );
}

export interface LocalAccountRouteDependencies {
  readonly db: Database;
  readonly recordAudit: RecordAudit;
  readonly credentials: Credentials;
  readonly loginThrottle: LoginThrottle;
  /** `C4V_LOCAL_ACCOUNTS` applied. */
  readonly localAccounts: LocalAccountsConfig;
  /** An OIDC provider is configured: what `auto` depends on. */
  readonly oidcConfigured: boolean;
  /** The bootstrap admin's user name, which no account may take; `null` without one. */
  readonly adminUsername: string | null;
  readonly now?: () => Date;
}

/**
 * Local accounts (ADR-0038): the admins' routes of Administration · Lokale Konten (list, create
 * with a generated one-time password, reset, disable, enable, delete) and the person's own
 * password change (Konto · Passwort ändern). Admin routes are session only. While local accounts
 * are off (`C4V_LOCAL_ACCOUNTS`), the list answers `enabled: false` without accounts and every
 * write answers 409 `local_accounts_disabled`. Every change calls the audit port with one
 * `local-account` event (never a password); a failed record is logged at error and the change
 * stands. Unused-account deletion also records each direct role actually removed.
 * The sign-in itself is in routes/auth.ts.
 */
export function registerLocalAccountRoutes(
  app: FastifyInstance,
  deps: LocalAccountRouteDependencies,
): void {
  const { db, recordAudit, credentials, localAccounts } = deps;
  const now = deps.now ?? (() => new Date());

  const actorOf = (request: FastifyRequest): AuditActor => {
    const auth = requireAuth(request);
    return { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) };
  };

  async function audit(
    request: FastifyRequest,
    action: LocalAccountAction,
    account: { readonly id: string; readonly username: string },
  ) {
    await recordAuditSafely(
      recordAudit,
      {
        type: "local-account",
        actor: actorOf(request),
        action,
        userId: account.id,
        username: account.username,
      },
      request.log,
      { userId: account.id, action },
    );
  }

  function requireEnabled(): void {
    if (!localAccounts.enabled) {
      throw new ApiProblem(
        "local_accounts_disabled",
        "Local accounts are off in this install (C4V_LOCAL_ACCOUNTS)",
      );
    }
  }

  /** The account of the path's id; ids are UUIDs, any other text names none. */
  async function accountOf(id: string): Promise<LocalAccountInfo> {
    const account = uuid.safeParse(id).success ? await findLocalAccount(db, id) : null;
    if (account === null) throw new ApiProblem("not_found", "No such local account");
    return account;
  }

  /** The account as it is now, after a change. */
  async function current(id: string): Promise<LocalAccountInfo> {
    const account = await findLocalAccount(db, id);
    if (account === null) throw new ApiProblem("not_found", "No such local account");
    return account;
  }

  addContractRoute(app, API.listLocalAccounts, async () => ({
    enabled: localAccounts.enabled,
    setting: localAccounts.setting,
    oidc: deps.oidcConfigured,
    accounts: localAccounts.enabled ? (await listLocalAccounts(db)).map(accountOut) : [],
  }));

  addContractRoute(app, API.createLocalAccount, async ({ body }, request, reply) => {
    requireEnabled();
    const taken = () => new ApiProblem("conflict", "This user name is taken");
    // The bootstrap admin signs in first with its user name: no account may share it.
    if (
      deps.adminUsername !== null &&
      normalizeLocalUsername(deps.adminUsername) === body.username
    ) {
      throw taken();
    }
    const password = generateOneTimePassword();
    const created = await createLocalAccount(
      db,
      {
        username: body.username,
        displayName: body.displayName,
        email: body.email ?? null,
        role: body.role,
        department: body.department ?? null,
        passwordHash: await passwordWork(deps.loginThrottle, request, reply, () =>
          credentials.hash(password),
        ),
      },
      now(),
    );
    if (created === null) throw taken();
    const account = await current(created.id);
    request.log.info({ accountId: account.id, role: body.role }, "local account created");
    await recordAccountCreated(recordAudit, actorOf(request), request.log, account, {
      id: created.assignmentId,
      role: body.role,
      department: body.department ?? null,
    });
    return { account: accountOut(account), password };
  });

  addContractRoute(app, API.resetLocalAccountPassword, async ({ params }, request, reply) => {
    requireEnabled();
    const account = await accountOf(params.id);
    // A reset ends every login of the account, also the one that asks: the admin would be signed
    // out before reading the one-time password. Their own password is Konto · Passwort ändern.
    if (account.id === requireAuth(request).userId) {
      throw new ApiProblem("conflict", "An admin does not reset their own password");
    }
    const password = generateOneTimePassword();
    if (
      !(await setOneTimePassword(
        db,
        account.id,
        await passwordWork(deps.loginThrottle, request, reply, () => credentials.hash(password)),
        now(),
      ))
    ) {
      throw new ApiProblem("not_found", "No such local account");
    }
    // The old password may be known to someone else: every open login ends with it.
    const ended = (await endUserSessions(db, account.id)) ?? 0;
    request.log.info({ accountId: account.id, ended }, "local account password reset");
    await audit(request, "password-reset", account);
    return { account: accountOut(await current(account.id)), password };
  });

  addContractRoute(app, API.disableLocalAccount, async ({ params }, request) => {
    requireEnabled();
    const account = await accountOf(params.id);
    if (account.id === requireAuth(request).userId) {
      throw new ApiProblem("conflict", "An admin does not disable their own account");
    }
    const result = await setLocalAccountDisabled(db, account.id, now());
    if (result === null) throw new ApiProblem("not_found", "No such local account");
    // Also when it was disabled already: nothing of the person stays usable. In this order: the
    // flag (a sign-in in flight then fails its own check), the sessions with their MCP codes (an
    // approval or a token create in flight checks its session after its insert), the tokens.
    const ended = (await endUserSessions(db, account.id)) ?? 0;
    const revoked = (await revokeUserApiTokens(db, account.id)) ?? [];
    for (const token of revoked) {
      await recordAuditSafely(
        recordAudit,
        {
          type: "token-revoke",
          actor: actorOf(request),
          tokenId: token.id,
          tokenName: token.name,
          ownerId: account.id,
        },
        request.log,
        { tokenId: token.id },
      );
    }
    if (result.changed) {
      request.log.info(
        { accountId: account.id, ended, revoked: revoked.length },
        "local account disabled",
      );
      await audit(request, "disable", account);
    }
    return accountOut(await current(account.id));
  });

  addContractRoute(app, API.enableLocalAccount, async ({ params }, request) => {
    requireEnabled();
    const account = await accountOf(params.id);
    const result = await setLocalAccountDisabled(db, account.id, null);
    if (result === null) throw new ApiProblem("not_found", "No such local account");
    if (result.changed) {
      request.log.info({ accountId: account.id }, "local account enabled");
      await audit(request, "enable", account);
    }
    return accountOut(await current(account.id));
  });

  addContractRoute(app, API.deleteLocalAccount, async ({ params }, request) => {
    requireEnabled();
    const account = await accountOf(params.id);
    if (account.id === requireAuth(request).userId) {
      throw new ApiProblem("conflict", "An admin does not delete their own account");
    }
    const outcome = await deleteUnusedLocalAccount(db, account.id);
    if (outcome.kind === "missing") throw new ApiProblem("not_found", "No such local account");
    if (outcome.kind === "signed-in") {
      // Audit events and commits name this person: the account stays and is disabled instead.
      throw new ApiProblem("conflict", "The account has signed in once: disable it instead");
    }
    request.log.info({ accountId: account.id }, "local account deleted");
    await audit(request, "delete", account);
    for (const assignment of outcome.roles) {
      await recordAuditSafely(
        recordAudit,
        {
          type: "role-assignment-delete",
          actor: actorOf(request),
          assignmentId: assignment.id,
          userId: assignment.userId,
          role: assignment.role,
          department: assignment.department,
        },
        request.log,
        { assignmentId: assignment.id },
      );
    }
    return undefined;
  });

  addContractRoute(app, API.changePassword, async ({ body }, request, reply) => {
    const auth = requireAuth(request);
    const account = await findLocalAccount(db, auth.userId);
    // The bootstrap admin's password is the environment's, a company login's the IdP's.
    if (account === null) throw new ApiProblem("not_found", "Not a local account");
    requireEnabled();
    const verified = await checkedCredentials(deps.loginThrottle, request, reply, () =>
      credentials.verifyAccount(auth.userId, body.currentPassword),
    );
    if (verified.kind !== "account") {
      request.log.warn("password change refused: wrong current password");
      throw new ApiProblem("invalid_credentials", "The current password is wrong");
    }
    const problem = passwordProblem(body.newPassword, account.username, body.currentPassword);
    if (problem !== undefined) throw invalidPassword(problem);
    const hash = await passwordWork(deps.loginThrottle, request, reply, () =>
      credentials.hash(body.newPassword),
    );
    if (!(await replacePassword(db, auth.userId, verified.passwordHash, hash, now()))) {
      throw new ApiProblem("invalid_credentials", "The current password is wrong");
    }
    // Every other login of the person ends; the one that changed the password stays.
    await db
      .delete(sessions)
      .where(
        auth.sessionHash === undefined
          ? eq(sessions.userId, auth.userId)
          : and(eq(sessions.userId, auth.userId), ne(sessions.tokenHash, auth.sessionHash)),
      );
    request.log.info("local account password changed");
    await audit(request, "password-change", account);
    return undefined;
  });
}
