// The harness of the mail tests: a MailService (ADR-0036) on PGlite with a recording transport and
// a clock the test moves. The events are written as `ProposalService` writes them (`insertEvent`).
import type { MailKind } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { type MailConfig, parseSmtpUrl } from "../src/config.ts";
import type { Database } from "../src/db/client.ts";
import {
  mailOutbox,
  proposalComments,
  type proposals,
  roleAssignments,
  users,
} from "../src/db/schema.ts";
import { MailService } from "../src/mail/mail-service.ts";
import type { WaitingForAll } from "../src/mail/summaries.ts";
import type { MailMessage } from "../src/mail/transport.ts";
import type { KeptAnswer } from "../src/proposals/approval-answers.ts";
import { insertEvent, insertProposal } from "../src/proposals/store.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import type { useTestDatabases } from "./helpers.ts";

type TestDatabases = ReturnType<typeof useTestDatabases>;

export const PASSWORD = "smtp-pass-for-mail-service-test";
export const CONFIG: MailConfig = {
  smtp: parseSmtpUrl(`smtp://mailer:${PASSWORD}@mail.example.com:587`),
  from: "C4visual <c4visual@example.com>",
};
export const PUBLIC_URL = "https://c4visual.example.com";
export const COMMIT = "a".repeat(40);
export const MINUTE = 60_000;
export const DIGEST = 10 * MINUTE;

export interface MailHarness {
  readonly db: Database;
  readonly mail: MailService;
  readonly sent: MailMessage[];
  readonly audits: AuditEvent[];
  /** Who decides on a proposal (ADR-0051); without an entry the Experts, with `undefined` nobody knows yet. */
  readonly decisions: Map<number, KeptAnswer | undefined>;
  readonly logs: { level: string; object: object; message: string }[];
  /** Moves the clock. */
  advance(ms: number): void;
  /** The clock. */
  now(): number;
  /** The transport refuses mails while set. */
  fail: string | null;
  /** While set, a round ends between claiming a mail's rows and sending it, as a crash would. */
  crash: boolean;
  /** Runs as the transport takes a mail, before it is recorded. */
  onSend: (() => void) | null;
  person(options?: {
    name?: string | null;
    email?: string | null;
    role?: "viewer" | "keyuser" | "expert" | "admin";
    department?: string;
  }): Promise<string>;
  proposal(author: string, values?: Partial<typeof proposals.$inferInsert>): Promise<number>;
  event(
    number: number,
    type: "created" | "commented" | "merged" | "declined" | "refreshed" | "committed" | "withdrawn",
    actor: string | null,
    data?: Record<string, unknown>,
  ): Promise<void>;
  comment(number: number, author: string, body: string, requestsChanges?: boolean): Promise<void>;
  /** One round, then the kinds queued (unsent) per recipient. */
  queued(): Promise<{ userId: string; kind: MailKind }[]>;
}

interface HarnessOptions {
  readonly config?: MailConfig;
  readonly locale?: "de" | "en";
  readonly product?: string | null;
  readonly settleMs?: number;
  readonly waiting?: WaitingForAll;
  /** On this database instead of one of its own. */
  readonly db?: Database;
  /** The first round has not run: the test runs it. */
  readonly idle?: boolean;
}

/** The harness on databases of the file's own `useTestDatabases()`. */
export function mailHarness(newDatabase: TestDatabases) {
  return (options: HarnessOptions = {}) => startHarness(newDatabase, options);
}

async function startHarness(
  newDatabase: TestDatabases,
  options: HarnessOptions,
): Promise<MailHarness> {
  const db = options.db ?? (await newDatabase()).db;
  let now = new Date("2026-11-14T08:00:00.000Z").getTime();
  const sent: MailMessage[] = [];
  const audits: AuditEvent[] = [];
  const logs: MailHarness["logs"] = [];
  const log = (level: string) => (object: object, message: string) => {
    logs.push({ level, object, message });
  };
  const decisions: MailHarness["decisions"] = new Map();
  let nextNumber = 1;
  const state = {
    fail: null as string | null,
    crash: false,
    onSend: null as (() => void) | null,
  };
  const mail = new MailService({
    config: options.config ?? CONFIG,
    publicUrl: PUBLIC_URL,
    product: options.product ?? null,
    db,
    log: { info: log("info"), warn: log("warn"), error: log("error") },
    recordAudit: async (event) => {
      audits.push(event);
    },
    decided: async (rows) =>
      new Map(
        rows.flatMap(({ number }): [number, KeptAnswer][] => {
          const answer = decisions.has(number)
            ? decisions.get(number)
            : ({ expertsOnly: "content" } as const);
          return answer === undefined ? [] : [[number, answer]];
        }),
      ),
    ...(options.waiting === undefined ? {} : { waiting: options.waiting }),
    workspaceLocale: async () => {
      if (state.crash) throw new Error("the round ended here");
      return options.locale;
    },
    transport: async (message) => {
      if (state.fail !== null) throw new Error(state.fail);
      state.onSend?.();
      sent.push(message);
    },
    now: () => new Date(now),
    settleMs: options.settleMs ?? 0,
  });
  // The first round only sets the cursor (nothing from before is mailed).
  if (options.idle !== true) await mail.tick();
  const harnessed: MailHarness = {
    db,
    mail,
    sent,
    audits,
    decisions,
    logs,
    advance: (ms) => {
      now += ms;
    },
    now: () => now,
    get fail() {
      return state.fail;
    },
    set fail(value) {
      state.fail = value;
    },
    get crash() {
      return state.crash;
    },
    set crash(value) {
      state.crash = value;
    },
    get onSend() {
      return state.onSend;
    },
    set onSend(value) {
      state.onSend = value;
    },
    person: async ({ name, email, role, department } = {}) => {
      const subject = crypto.randomUUID();
      const [user] = await db
        .insert(users)
        .values({
          provider: "test",
          subject,
          displayName: name === undefined ? `Person ${subject.slice(0, 4)}` : name,
          email: email === undefined ? `${subject}@example.com` : email,
        })
        .returning({ id: users.id });
      if (!user) throw new Error("no user");
      if (role !== undefined) {
        await db
          .insert(roleAssignments)
          .values({ userId: user.id, role, department: department ?? null });
      }
      return user.id;
    },
    proposal: async (author, values = {}) => {
      const number = nextNumber++;
      await insertProposal(db, {
        number,
        title: `Vorschlag ${number}`,
        targetRef: "main",
        ref: `proposal/${number}`,
        baseCommit: COMMIT,
        headCommit: COMMIT,
        origin: "form",
        departments: ["vertrieb"],
        createdBy: author,
        ...values,
      });
      return number;
    },
    event: async (number, type, actor, data = {}) => {
      await insertEvent(db, { number, type, actor, data, at: new Date(now) });
    },
    comment: async (number, author, body, requestsChanges = false) => {
      const [row] = await db
        .insert(proposalComments)
        .values({ number, author, body, requestsChanges })
        .returning({ id: proposalComments.id });
      if (!row) throw new Error("no comment");
      await insertEvent(db, {
        number,
        type: "commented",
        actor: author,
        data: { comment: String(row.id), requestsChanges },
        at: new Date(now),
      });
    },
    queued: async () => {
      await mail.tick();
      const rows = await db
        .select({ userId: mailOutbox.userId, kind: mailOutbox.kind, sentAt: mailOutbox.sentAt })
        .from(mailOutbox)
        .orderBy(mailOutbox.id);
      return rows
        .filter((row) => row.sentAt === null)
        .map(({ userId, kind }) => ({ userId, kind }));
    },
  };
  return harnessed;
}

/** Lets the digest window pass and runs a round; answers the mails sent in it. */
export async function digest(h: MailHarness): Promise<MailMessage[]> {
  const before = h.sent.length;
  h.advance(DIGEST);
  await h.mail.tick();
  return h.sent.slice(before);
}

export async function addressOf(db: Database, userId: string): Promise<string> {
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
  return user?.email ?? "";
}
