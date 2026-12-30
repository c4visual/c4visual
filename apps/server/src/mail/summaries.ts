import { WAITING_KINDS } from "@c4visual/api-contract";
import { and, asc, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { type AuthContext, loadAuthContext } from "../auth/grants.ts";
import { hasRole } from "../auth/roles.ts";
import type { Database } from "../db/client.ts";
import {
  roleAssignments,
  roleMappings,
  userPreferences,
  users,
  workSummaryMails,
} from "../db/schema.ts";
import type { WaitingForPerson, WaitingPerson } from "../waiting/service.ts";
import { deliverAll, isDue, MAIL_BATCH, type MailDelivery, type WaitingMail } from "./delivery.ts";
import { isMailAddress } from "./recipients.ts";
import { isMailed, renderSummary } from "./texts.ts";

// The weekly summary (#573, ADR-0036 update 2026-12-27): on Monday morning whoever has something new under „Zu erledigen“ gets one
// mail with the numbers. The first Monday a person is known only takes note, so an upgrade, mail switched on or a new role
// tells nobody about an old pile.

/** What waits, for one person after the other (`WaitingService.everything`). */
export type WaitingForAll = () => Promise<(person: WaitingPerson) => WaitingForPerson>;

type SummaryRow = typeof workSummaryMails.$inferSelect;

const HOUR_MS = 60 * 60_000;
const WEEK_MS = 7 * 24 * HOUR_MS;
/** Monday 05:00 UTC: before work starts in Europe, summer and winter. */
const SEND_HOUR = 5;

/** The latest Monday morning that is not after `now`. */
export function weekOf(now: Date): Date {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const sinceMonday = (now.getUTCDay() + 6) % 7;
  const monday = midnight - sinceMonday * 24 * HOUR_MS + SEND_HOUR * HOUR_MS;
  return new Date(monday > now.getTime() ? monday - WEEK_MS : monday);
}

/** What the looks of one process remember. */
export interface SummaryMemory {
  /** The week the rest is about: a week that was given up must not cost the next one its patience. */
  week?: number;
  /** Since when the list has not been complete. */
  incompleteSince?: number | undefined;
  /** Who gets the summary of this week late, once the list is complete. Their row has the week already, so the next Monday tells all of it should this process end before. */
  owed?: Set<string>;
  /** When the owed ones are looked at again. */
  nextLook?: number;
}

/** Looks once a week what is new for each person, and sends the mails that wait. Answers how many went out. */
export async function deliverSummaryMails(
  delivery: MailDelivery,
  waiting: WaitingForAll,
  memory: SummaryMemory = {},
): Promise<number> {
  const { db, log } = delivery;
  const now = delivery.now();
  await lookAt(delivery, now, waiting, memory);
  const dropped = await db
    .update(workSummaryMails)
    .set({ queuedAt: null, attempts: 0, nextAttemptAt: null })
    .where(lt(workSummaryMails.queuedAt, new Date(now.getTime() - delivery.dropAfterMs)))
    .returning({ userId: workSummaryMails.userId });
  for (const row of dropped) log.warn(row, "summary mail dropped after 24 hours");
  const due = await db
    .select({ userId: workSummaryMails.userId })
    .from(workSummaryMails)
    .where(and(isNotNull(workSummaryMails.queuedAt), isDue(workSummaryMails.nextAttemptAt, now)))
    .orderBy(asc(workSummaryMails.userId))
    .limit(MAIL_BATCH);
  if (due.length === 0) return 0;
  const waitsFor = await waiting();
  return deliverAll(
    delivery,
    due.map(({ userId }) => summaryMail(delivery, userId, waitsFor)),
  );
}

/** Whoever may have a list: a KeyUser, an Expert or an admin who gets mails. */
const mayHaveList = and(
  eq(users.mailPaused, false),
  isNotNull(users.email),
  sql`coalesce(${userPreferences.mailReview}, true)`,
  sql`(exists (select 1 from ${roleAssignments} where ${roleAssignments.userId} = ${users.id} and ${roleAssignments.role} in ('keyuser', 'expert', 'admin')) or exists (select 1 from ${roleMappings} where ${roleMappings.idpGroup} = any(${users.groups}) and ${roleMappings.role} in ('keyuser', 'expert', 'admin')))`,
);

async function lookAt(
  { db, log }: Pick<MailDelivery, "db" | "log">,
  now: Date,
  waiting: WaitingForAll,
  memory: SummaryMemory,
): Promise<void> {
  const week = weekOf(now);
  if (memory.week !== week.getTime()) {
    memory.week = week.getTime();
    memory.incompleteSince = undefined;
    memory.owed = undefined;
  }
  if (memory.owed !== undefined && now.getTime() >= week.getTime() + LATE_MS) {
    log.warn(
      { week, people: memory.owed.size },
      "summary mails left out this week: what waits did not become known by Friday, the next Monday tells it",
    );
    memory.owed = undefined;
  }
  const owed = now.getTime() >= (memory.nextLook ?? 0) ? [...(memory.owed ?? [])] : [];
  const people = await db
    .select({ userId: users.id, state: workSummaryMails })
    .from(users)
    .leftJoin(userPreferences, eq(userPreferences.userId, users.id))
    .leftJoin(workSummaryMails, eq(workSummaryMails.userId, users.id))
    .where(
      and(
        mayHaveList,
        or(
          isNull(workSummaryMails.userId),
          lt(workSummaryMails.week, week),
          inArray(users.id, owed),
        ),
      ),
    )
    .orderBy(users.id);
  const unknown = people.filter(({ state }) => state === null).map(({ userId }) => userId);
  if (unknown.length > 0) {
    await db
      .insert(workSummaryMails)
      .values(unknown.map((userId) => ({ userId, week })))
      .onConflictDoNothing();
  }
  const known = people.flatMap(({ state }) => state ?? []);
  if (known.length === 0) return;
  const waitsFor = await waiting();
  for (const { userId, week: last, seen } of known) {
    const person = await loadAuthContext(db, userId, "session");
    const { ids, complete, partial } = waitsFor(person);
    // A Monday was left out: mail was off, or switched off by the person. Then this one only takes note.
    const before =
      seen === null || week.getTime() - last.getTime() > WEEK_MS ? undefined : new Set(seen);
    if (complete) {
      memory.incompleteSince = undefined;
      memory.owed?.delete(userId);
    } else {
      // Something is still being worked out, as after every start: the next round looks again.
      memory.incompleteSince ??= now.getTime();
      if (now.getTime() - memory.incompleteSince < PATIENCE_MS) continue;
      if (memory.owed === undefined) {
        log.warn(
          { week, since: new Date(memory.incompleteSince) },
          "summary mails are late: what waits is not completely known yet",
        );
        memory.owed = new Set();
      }
      memory.nextLook = now.getTime() + LATE_LOOK_MS;
      // The next one is compared with the last complete list, should this one never come.
      if (before !== undefined) memory.owed.add(userId);
      if (last.getTime() !== week.getTime())
        await db.update(workSummaryMails).set({ week }).where(eq(workSummaryMails.userId, userId));
      continue;
    }
    const isNew = before !== undefined && ids.some((id) => !before.has(id));
    // What a version that was left out had may wait again next week: that is nothing new then. A first note waits for a whole list.
    const noted = partial ? seen && [...new Set([...seen, ...ids])] : [...ids];
    await db
      .update(workSummaryMails)
      .set({
        week,
        seen: noted,
        ...(isNew ? { queuedAt: now, attempts: 0, nextAttemptAt: null } : { queuedAt: null }),
      })
      .where(eq(workSummaryMails.userId, userId));
  }
}

/** How long the weekly look waits for a complete list, from its first try, before the log says that the summaries are late. */
const PATIENCE_MS = 6 * HOUR_MS;
/** From then on it looks this often, */
const LATE_LOOK_MS = 10 * 60_000;
/** until Friday 05:00 UTC: later a summary would come shortly before the next one. */
const LATE_MS = 4 * 24 * HOUR_MS;

interface SummaryRecipient {
  readonly address: string;
  readonly displayName: string | null;
  readonly locale: "de" | "en" | null;
  readonly person: AuthContext;
}

/** Whether `userId` may get the summary now: an address, not paused, the switch „Prüfanfragen“, and a role with a list. */
async function summaryRecipient(db: Database, userId: string): Promise<SummaryRecipient | null> {
  const [user] = await db
    .select({ email: users.email, displayName: users.displayName, locale: userPreferences.locale })
    .from(users)
    .leftJoin(userPreferences, eq(userPreferences.userId, users.id))
    .where(and(eq(users.id, userId), mayHaveList));
  if (user === undefined || !isMailAddress(user.email)) return null;
  const person = await loadAuthContext(db, userId, "session");
  if (person.role === null || !hasRole(person.role, "keyuser")) return null;
  return { address: user.email, displayName: user.displayName, locale: user.locale, person };
}

function summaryMail(
  delivery: MailDelivery,
  userId: string,
  waitsFor: (person: WaitingPerson) => WaitingForPerson,
): WaitingMail<SummaryRow> {
  const { db, baseUrl } = delivery;
  const mine = eq(workSummaryMails.userId, userId);
  const done = () =>
    db
      .update(workSummaryMails)
      .set({ queuedAt: null, attempts: 0, nextAttemptAt: null })
      .where(mine);
  return {
    name: "summary mail",
    failedMessage: "summary mail failed",
    claim: (now, until) =>
      db
        .update(workSummaryMails)
        .set({ nextAttemptAt: until })
        .where(
          and(
            mine,
            isNotNull(workSummaryMails.queuedAt),
            isDue(workSummaryMails.nextAttemptAt, now),
          ),
        )
        .returning(),
    async prepare(rows) {
      const recipient = await summaryRecipient(db, userId);
      const found = recipient === null ? undefined : waitsFor(recipient.person);
      // Right after a start not everything is known: the claim brings the row back in a moment.
      if (found?.complete === false) return null;
      // Nor is it settled when the version it is in cannot be read just now.
      if (found?.partial === true && found.open === undefined) return null;
      // Settled since Monday morning, or no longer theirs.
      if (recipient === null || found?.open === undefined) {
        await done();
        return null;
      }
      const ref = encodeURIComponent(found.open.ref);
      const mail = renderSummary({
        locale: await delivery.localeOf(recipient.locale),
        product: delivery.product,
        recipient: recipient.displayName,
        counts: WAITING_KINDS.flatMap((kind) => {
          const count = found.counts.get(kind) ?? 0;
          return !isMailed(kind) || count === 0 ? [] : [{ kind, count }];
        }),
        url: `${baseUrl}/r/${ref}/${found.open.experts ? "review/waiting" : "my-area"}`,
        settingsUrl: `${baseUrl}/account/notifications`,
      });
      return { rows, to: recipient.address, mail, ids: { userId } };
    },
    retry: (_rows, failure) => db.update(workSummaryMails).set(failure).where(mine),
    sent: done,
  };
}
