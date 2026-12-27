import type { MailKind } from "@c4visual/api-contract";
import { and, eq, isNull, lte, or, sql } from "drizzle-orm";
import {
  type DepartmentKeyUsers,
  departmentKeyUsers,
  hasOtherKeyUser,
} from "../auth/department-keyusers.ts";
import type { Database } from "../db/client.ts";
import {
  mailCursor,
  mailOutbox,
  mailScannedEvents,
  proposalEvents,
  proposalMailDuties,
  proposals,
} from "../db/schema.ts";
import { approverOf, isFailed, type KeptAnswer } from "../proposals/approval-answers.ts";
import { noPendingInterviewSubmission, type ProposalRow } from "../proposals/store.ts";
import { accountsWithRole, keyUsersOf } from "./recipients.ts";

// Whose turn it is on an open proposal, and who has been told (#573, ADR-0036 update 2026-12-27). A duty is one of three: the
// Experts', a department's that approves its own documents (ADR-0051), or the Experts' because such a proposal conflicts with
// its target. Each duty of a proposal gets its mail once. What is open before anybody could be told is only taken note of, so
// neither an upgrade nor switching mail on sends a wave.

/** `experts`, `conflict` or a department (`org:lager`). */
export type Duty = "experts" | "conflict" | `org:${string}`;

/** Who decides on open proposals at their present heads; one still being worked out is absent (`ProposalService.decided`). */
export type Decided = (rows: readonly ProposalRow[]) => Promise<ReadonlyMap<number, KeptAnswer>>;

const TELLING_KINDS = [
  "review-requested",
  "review-conflict",
] as const satisfies readonly MailKind[];

/** The kinds that tell somebody a proposal waits for them. */
export function tellsDuty(kind: MailKind): boolean {
  return (TELLING_KINDS as readonly MailKind[]).includes(kind);
}

export const kindOfDuty = (duty: Duty): MailKind =>
  duty === "conflict" ? "review-conflict" : "review-requested";

/**
 * Whose turn it is. A department without a KeyUser leaves it to the Experts, with a conflict or without, and so does one whose only
 * KeyUser made the proposal: somebody else is to look at it.
 */
export function dutyOf(answer: KeptAnswer, author: string, keyUsers: DepartmentKeyUsers): Duty {
  const approver = approverOf(answer);
  if (approver === undefined || !hasOtherKeyUser(keyUsers, approver.department, author))
    return "experts";
  return approver.conflict ? "conflict" : `org:${approver.department}`;
}

/** The answer in one word: only when this changes has the proposal or its target changed who decides. */
function wordOf(answer: KeptAnswer): string {
  const approver = approverOf(answer);
  if (approver === undefined) return "experts";
  return `${approver.conflict ? "conflict " : ""}${approver.department}`;
}

/**
 * Since when this process waits for the answer about a proposal. From its first look, not from the proposal's creation: after a stop
 * the server knows nothing yet, and an old proposal must not go to the Experts for that.
 */
export class Patience {
  private readonly since = new Map<number, number>();

  /** Whether the answer about `number` has been missing for `ms`. */
  isOver(number: number, now: Date, ms: number): boolean {
    const since = this.since.get(number) ?? now.getTime();
    this.since.set(number, since);
    return now.getTime() - since >= ms;
  }

  /** `known` have their answer, and of the others only `open` are still waited for. */
  settle(known: ReadonlyMap<number, unknown>, open: ReadonlySet<number>): void {
    for (const number of this.since.keys())
      if (known.has(number) || !open.has(number)) this.since.delete(number);
  }
}

export interface DutyOptions {
  readonly db: Database;
  readonly decided: Decided;
  readonly now: Date;
  readonly patience: Patience;
  /** A proposal whose answer takes longer than this is the Experts', as before. */
  readonly patienceMs: number;
  /** After a pause this long nobody is told what changed in it. */
  readonly pauseMs: number;
  /** Called for each mail queued, in its transaction. */
  readonly queued: (
    tx: Database,
    mail: { readonly kind: MailKind; readonly proposal: number; readonly userId: string },
  ) => Promise<void>;
  /** Whether a mail may go to this person as things are now. */
  readonly mayTell: (
    tx: Database,
    userId: string,
    proposal: ProposalRow,
    kind: MailKind,
    duty: Duty,
  ) => Promise<boolean>;
}

/**
 * Notes a proposal whose creation was read just now, in the scan's transaction: the next {@link tellDuties} tells whose it is. Also over a note
 * that took it for an old one.
 */
export async function noteCreated(tx: Database, number: number, at: Date): Promise<void> {
  await tx
    .insert(proposalMailDuties)
    .values({ number, at })
    .onConflictDoUpdate({
      target: proposalMailDuties.number,
      set: { at, told: [], silent: false },
      setWhere: and(isNull(proposalMailDuties.duty), eq(proposalMailDuties.silent, true)),
    });
}

/**
 * One look at every open proposal: queues a mail for whoever has to decide now and was not told yet. Takes a mail back that still waits
 * for somebody whose turn it is no more. Answers how many it queued.
 */
export async function tellDuties(options: DutyOptions): Promise<number> {
  const { db, now } = options;
  await takeNote(options);
  const waiting = await db
    .select({ row: proposals, state: proposalMailDuties })
    .from(proposalMailDuties)
    .innerJoin(proposals, eq(proposals.number, proposalMailDuties.number))
    .where(and(eq(proposals.status, "open"), noPendingInterviewSubmission()))
    .orderBy(proposals.number);
  let queued = 0;
  if (waiting.length > 0) {
    const [answers, keyUsers] = await Promise.all([
      options.decided(waiting.map(({ row }) => row)),
      departmentKeyUsers(db),
    ]);
    options.patience.settle(answers, new Set(waiting.map(({ row }) => row.number)));
    for (const { row, state } of waiting) {
      const known = answers.get(row.number);
      // What is only taken note of has time: a stopgap for an answer would use the silence up, and the real one would be news.
      if (state.silent && (known === undefined || isFailed(known))) continue;
      const late =
        known === undefined &&
        options.patience.isOver(row.number, now, options.patienceMs) &&
        state.duty === null;
      const answer: KeptAnswer | undefined =
        known ?? (late ? { expertsOnly: "content" } : undefined);
      if (answer === undefined) continue;
      // Most rounds find nothing new: no transaction for each open proposal then.
      if (
        !state.silent &&
        state.duty === dutyOf(answer, row.createdBy, keyUsers) &&
        state.answer === wordOf(answer)
      )
        continue;
      queued += await db.transaction((tx) => tell(tx, options, row, answer, keyUsers));
    }
  }
  return queued;
}

/** Before each look: what is closed goes, and what was open before anybody could be told is marked as such. */
async function takeNote({ db, now, pauseMs }: DutyOptions): Promise<void> {
  await db.transaction(async (tx) => {
    const [cursor] = await tx.select().from(mailCursor).for("update");
    if (cursor === undefined) return;
    await tx
      .delete(proposalMailDuties)
      .where(
        sql`exists (select 1 from ${proposals} where ${proposals.number} = ${proposalMailDuties.number} and ${proposals.status} <> 'open')`,
      );
    const looked = cursor.dutiesAt?.getTime();
    if (looked !== undefined && now.getTime() - looked > pauseMs) {
      // Mail was off, or the server: whatever changed meanwhile is in the list of what waits, not in a pile of mails.
      await tx
        .update(proposalMailDuties)
        .set({ silent: true })
        .where(sql`${proposalMailDuties.duty} is not null`);
    }
    await tx.update(mailCursor).set({ dutiesAt: now });
    // Open, never noted, and its creation has been read: from before the upgrade, or from a time without mail. One whose creation
    // is still to be read, or not even recorded yet (the row comes first), is new and comes with the scan.
    const isRead = or(
      lte(proposalEvents.id, cursor.lastEventId),
      sql`exists (select 1 from ${mailScannedEvents} where ${mailScannedEvents.eventId} = ${proposalEvents.id})`,
    );
    const read = tx
      .select({ one: sql`1` })
      .from(proposalEvents)
      .where(
        and(
          eq(proposalEvents.number, proposals.number),
          eq(proposalEvents.type, "created"),
          isRead,
        ),
      );
    const old = await tx
      .select({ number: proposals.number, at: proposals.createdAt })
      .from(proposals)
      .where(
        and(
          eq(proposals.status, "open"),
          sql`not exists (select 1 from ${proposalMailDuties} where ${proposalMailDuties.number} = ${proposals.number})`,
          sql`exists ${read}`,
          noPendingInterviewSubmission(),
        ),
      );
    if (old.length === 0) return;
    // Mails to the Experts that an earlier version queued and that still wait: these proposals nobody has heard of.
    const waits = new Set(
      (
        await tx
          .selectDistinct({ number: mailOutbox.proposal })
          .from(mailOutbox)
          .where(and(eq(mailOutbox.kind, "review-requested"), isNull(mailOutbox.sentAt)))
      ).map(({ number }) => number),
    );
    await tx
      .insert(proposalMailDuties)
      .values(
        old.map(({ number, at }) =>
          waits.has(number)
            ? { number, at, duty: "experts", answer: "experts", told: ["experts"] }
            : { number, at, told: ["experts"], silent: true },
        ),
      )
      .onConflictDoNothing();
  });
}

async function tell(
  tx: Database,
  options: DutyOptions,
  row: ProposalRow,
  answer: KeptAnswer,
  keyUsers: DepartmentKeyUsers,
): Promise<number> {
  const { number } = row;
  const thisRow = eq(proposalMailDuties.number, number);
  const [state] = await tx.select().from(proposalMailDuties).where(thisRow).for("update");
  if (state === undefined) return 0;
  const duty = dutyOf(answer, row.createdBy, keyUsers);
  const word = wordOf(answer);
  if (!state.silent && state.duty === duty && state.answer === word) return 0;
  const told = new Set(state.told);
  const save = () =>
    tx
      .update(proposalMailDuties)
      .set({ duty, answer: word, told: [...told].sort(), silent: false })
      .where(thisRow);
  if (state.silent) {
    told.add(duty);
    await save();
    return 0;
  }
  // Whoever has not got the mail yet and has nothing to decide any more does not get it.
  const taken = await tx
    .delete(mailOutbox)
    .where(
      and(
        eq(mailOutbox.proposal, number),
        sql`${mailOutbox.kind} in ('review-requested', 'review-conflict')`,
        sql`coalesce(${mailOutbox.duty}, 'experts') <> ${duty}`,
        isNull(mailOutbox.sentAt),
      ),
    )
    .returning({ duty: mailOutbox.duty });
  for (const former of new Set(taken.map((one) => one.duty ?? "experts"))) {
    // Nobody of them had it: should it be their turn again, they are told then.
    const [one] = await tx
      .select({ id: mailOutbox.id })
      .from(mailOutbox)
      .where(
        and(
          eq(mailOutbox.proposal, number),
          sql`coalesce(${mailOutbox.duty}, 'experts') = ${former}`,
          sql`${mailOutbox.sentAt} is not null`,
        ),
      )
      .limit(1);
    if (one === undefined) told.delete(former);
  }
  // That a department got or lost its KeyUser is no news about the proposal: an admin who changes a role must not send
  // a mail for each open one. The list and the weekly summary tell them.
  const isNews = state.duty === null || state.answer !== word || taken.length > 0;
  let queued = 0;
  if (isNews && !told.has(duty)) {
    told.add(duty);
    queued = await queue(tx, options, row, duty, state.duty === null ? state.at : options.now);
  }
  await save();
  return queued;
}

async function queue(
  tx: Database,
  { mayTell, queued }: DutyOptions,
  row: ProposalRow,
  duty: Duty,
  at: Date,
): Promise<number> {
  const kind = kindOfDuty(duty);
  const people = duty.startsWith("org:")
    ? await keyUsersOf(tx, duty.slice("org:".length))
    : await accountsWithRole(tx, ["expert", "admin"]);
  let count = 0;
  for (const userId of people) {
    // Nobody is told of what they made themselves; that it conflicts now they did not make.
    if (kind === "review-requested" && userId === row.createdBy) continue;
    if (!(await mayTell(tx, userId, row, kind, duty))) continue;
    await tx.insert(mailOutbox).values({
      userId,
      proposal: row.number,
      kind,
      duty,
      actor: kind === "review-requested" ? row.createdBy : null,
      createdAt: at,
    });
    await queued(tx, { kind, proposal: row.number, userId });
    count += 1;
  }
  return count;
}

/** Whether the row asks a department for its approval. */
export function isApproval({ kind, duty }: { kind: MailKind; duty: string | null }): boolean {
  return kind === "review-requested" && duty?.startsWith("org:") === true;
}

/**
 * Of `rows`, by id, those that must not go out at this moment ({@link notNowOf}). `together`: the rows are one mail, so all of them that
 * tell whose turn it is wait while that is unknown of one.
 */
export type NotNow = (
  rows: readonly (typeof mailOutbox.$inferSelect)[],
  about: readonly ProposalRow[],
  together?: boolean,
) => Promise<ReadonlySet<number>>;

/**
 * The second look, right before a mail goes out: a row whose people have nothing to decide any more, or of whom that is just being worked
 * out, waits. The next {@link tellDuties} takes it back, or a later round sends it. Once the patience is over it goes out as last noted.
 */
export function notNowOf(options: {
  readonly db: Database;
  readonly decided: Decided;
  readonly now: () => Date;
  readonly patience: Patience;
  readonly patienceMs: number;
}): NotNow {
  return async (rows, about, together = false) => {
    const telling = rows.filter(({ kind }) => tellsDuty(kind));
    if (telling.length === 0) return new Set();
    const open = about.filter(({ status }) => status === "open");
    const [answers, keyUsers] = await Promise.all([
      options.decided(open),
      departmentKeyUsers(options.db),
    ]);
    const isOpen = new Map(open.map(({ number, createdBy }) => [number, createdBy]));
    const now = options.now();
    const isUnknown = ({ proposal }: (typeof telling)[number]) =>
      isOpen.has(proposal) &&
      !answers.has(proposal) &&
      !options.patience.isOver(proposal, now, options.patienceMs);
    if (together && telling.some(isUnknown)) return new Set(telling.map(({ id }) => id));
    return new Set(
      telling
        .filter((row) => {
          // Closed meanwhile: nobody is asked, and the row goes.
          const author = isOpen.get(row.proposal);
          if (author === undefined) return false;
          const answer = answers.get(row.proposal);
          if (answer === undefined) return isUnknown(row);
          return dutyOf(answer, author, keyUsers) !== (row.duty ?? "experts");
        })
        .map(({ id }) => id),
    );
  };
}
