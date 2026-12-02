import { type Credentials, createLocalAccount } from "../auth/local-accounts.ts";
import type { LoginThrottle } from "../auth/login-throttle.ts";
import type { Database } from "../db/client.ts";
import { recordAccountCreated } from "../routes/local-accounts.ts";
import type { AuditActor, RecordAudit } from "../write/audit.ts";
import type { QuickStartLogin } from "./logins-list.ts";

// The quick start's logins (compose.quickstart.yaml, docs/getting-started/quick-start.md, ADR-0038 amendment of
// 2026-11-27): one ready local account per role beside the admin, the people of `pnpm demo`
// (scripts/demo-seed.mjs). The `quickstart` service lists them in `logins.tsv` of its secrets
// volume and keeps each one's generated password beside it (`login-<user name>`); only the quick
// start names that list (`C4V_QUICKSTART_LOGINS`, read at startup by config.ts). The server
// creates the listed accounts that are missing as the last step of a successful demo load
// ("Beispielunternehmen laden", routes/demo.ts), so they exist only where the demo company is.
// compose.yaml, the image's own command and a public demo never name the list.

export interface QuickStartLoginDependencies {
  readonly db: Database;
  readonly recordAudit: RecordAudit;
  readonly credentials: Credentials;
  /** The one gate of all password work: each new password's hash runs through it. */
  readonly loginThrottle: LoginThrottle;
}

/** Info and error lines (the demo load's request log); never a password. */
export interface QuickStartLoginLog {
  info(object: object, message: string): void;
  error(object: object, message: string): void;
}

/** What became of each login: `created`, or `kept` (an account of that user name is there). */
export type QuickStartLoginOutcome = "created" | "kept";

/**
 * Creates the `logins` that are missing as ready local accounts (ADR-0038, amended 2026-11-27):
 * the password the quick start printed, no one-time password to replace, the role and department
 * of the list. Each through the local-accounts service as an admin's "Konto anlegen" (user,
 * credential and first role in one transaction, `createLocalAccount`) and audited like it, with
 * the admin who loaded the demo as the actor (`recordAccountCreated`). An account of that user
 * name stays as it is, also a reset or disabled one. Returns each login's outcome by user name.
 *
 * @throws Error when the gate of password work is busy; the logins before stay created
 */
export async function createQuickStartLogins(
  deps: QuickStartLoginDependencies,
  logins: readonly QuickStartLogin[],
  actor: AuditActor,
  log: QuickStartLoginLog,
  now: () => Date = () => new Date(),
): Promise<Record<string, QuickStartLoginOutcome>> {
  const outcomes: Record<string, QuickStartLoginOutcome> = {};
  for (const login of logins) {
    const hashed = await deps.loginThrottle.run(() => deps.credentials.hash(login.password));
    if (hashed.kind === "busy") throw new Error("the password work is busy");
    const created = await createLocalAccount(
      deps.db,
      {
        username: login.username,
        displayName: login.displayName,
        email: null,
        role: login.role,
        department: login.department,
        passwordHash: hashed.value,
        mustChangePassword: false,
      },
      now(),
    );
    if (created === null) {
      outcomes[login.username] = "kept";
      continue;
    }
    outcomes[login.username] = "created";
    log.info({ accountId: created.id, role: login.role }, "quick start login created");
    await recordAccountCreated(
      deps.recordAudit,
      actor,
      log,
      { id: created.id, username: login.username },
      { id: created.assignmentId, role: login.role, department: login.department },
    );
  }
  return outcomes;
}
