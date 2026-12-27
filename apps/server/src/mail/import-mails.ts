import type { MailKind } from "@c4visual/api-contract";
import { and, eq, inArray, isNotNull, isNull, not, type SQL, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { mailOutbox, proposalMailDuties, proposals, users } from "../db/schema.ts";
import { isDue, MAIL_BATCH, type MailDelivery, type WaitingMail } from "./delivery.ts";
import { isApproval, type NotNow } from "./duties.ts";
import { type Recipient, recipientOf } from "./recipients.ts";
import { type ImportMailLine, renderImportMail } from "./texts.ts";

// One mail about all proposals of a Word import (ADR-0036 update 2026-12-27): an import of fifty files is one piece of
// news, not fifty. New proposals, for the reviewers, and accepted or declined ones, for the author, are
// collected per person and import as the digest collects what happens on one proposal. Everything else on such a
// proposal, a comment above all, stays news about that proposal.

type OutboxRow = typeof mailOutbox.$inferSelect;

const IMPORT_KINDS = [
  "review-requested",
  "review-conflict",
  "merged",
  "declined",
] as const satisfies readonly MailKind[];

/** Whether an outbox row joined with its proposal belongs into the mail of an import. */
const ofImport = and(
  eq(proposals.origin, "import"),
  isNotNull(proposals.originRef),
  inArray(mailOutbox.kind, [...IMPORT_KINDS]),
) as SQL;

/** The other rows: the digest of one proposal. */
export const notOfImport = not(ofImport);

/**
 * Persons and imports with a mail that is due: the oldest news is a window old, and so is the last mail. While it is still open who
 * decides on one of its proposals (`duties.ts`) the mail waits, so that it counts them all.
 */
export async function dueImportMails(
  db: Database,
  now: Date,
  window: Date,
): Promise<{ userId: string; import: string }[]> {
  const kinds = sql.join(
    IMPORT_KINDS.map((kind) => sql`${kind}`),
    sql`, `,
  );
  const rows = await db
    .select({ userId: mailOutbox.userId, import: proposals.originRef })
    .from(mailOutbox)
    .innerJoin(proposals, eq(proposals.number, mailOutbox.proposal))
    .where(and(isNull(mailOutbox.sentAt), ofImport))
    .groupBy(mailOutbox.userId, proposals.originRef)
    .having(
      and(
        sql`min(${mailOutbox.createdAt}) <= ${window}`,
        sql`coalesce(max(${mailOutbox.nextAttemptAt}), ${now}) <= ${now}`,
        sql`not exists (select 1 from ${mailOutbox} as sent join ${proposals} as sibling on sibling.number = sent.proposal where sent.user_id = ${mailOutbox.userId} and sibling.origin = 'import' and sibling.origin_ref = ${proposals.originRef} and sent.kind in (${kinds}) and sent.sent_at > ${window})`,
        sql`not exists (select 1 from ${proposalMailDuties} as unsettled join ${proposals} as sibling on sibling.number = unsettled.number where unsettled.duty is null and not unsettled.silent and sibling.status = 'open' and sibling.origin = 'import' and sibling.origin_ref = ${proposals.originRef})`,
      ),
    )
    .orderBy(sql`min(${mailOutbox.createdAt})`, mailOutbox.userId, proposals.originRef)
    .limit(MAIL_BATCH);
  return rows.flatMap((row) =>
    row.import === null ? [] : [{ userId: row.userId, import: row.import }],
  );
}

/** The mail of one person about one import: every unsent row about its proposals. */
export function importMail(
  delivery: MailDelivery,
  userId: string,
  wordImport: string,
  /** The rows whose people have to decide no more, or of whom that is not known at this moment: they stay. */
  notNow: NotNow,
): WaitingMail<OutboxRow> {
  const { db } = delivery;
  const idsOf = (rows: readonly OutboxRow[]) =>
    inArray(
      mailOutbox.id,
      rows.map((row) => row.id),
    );
  const ofThisImport = db
    .select({ number: proposals.number })
    .from(proposals)
    .where(and(eq(proposals.origin, "import"), eq(proposals.originRef, wordImport)));
  return {
    name: "import mail",
    failedMessage: "import mail delivery failed",
    claim: async (now, until) => {
      const rows = await db
        .update(mailOutbox)
        .set({ nextAttemptAt: until })
        .where(
          and(
            eq(mailOutbox.userId, userId),
            inArray(mailOutbox.proposal, ofThisImport),
            inArray(mailOutbox.kind, [...IMPORT_KINDS]),
            isNull(mailOutbox.sentAt),
            isDue(mailOutbox.nextAttemptAt, now),
          ),
        )
        .returning();
      return rows.sort((a, b) => a.id - b.id);
    },
    prepare: async (rows) => {
      const kept = await qualified(delivery, userId, rows, notNow);
      const last = kept.at(-1);
      if (last === undefined) return null;
      const { recipient } = last;
      // The list shows the whole import whatever version the link opens.
      const target = encodeURIComponent(last.target);
      const mail = renderImportMail({
        locale: await delivery.localeOf(recipient.locale),
        product: delivery.product,
        recipient: recipient.displayName,
        lines: await linesOf(
          db,
          kept.map(({ row }) => row),
        ),
        url: `${delivery.baseUrl}/r/${target}/review?import=${wordImport}`,
        settingsUrl: recipient.settingsUrl,
        reason: recipient.reason,
      });
      return {
        rows: kept.map(({ row }) => row),
        to: recipient.address,
        mail,
        ids: { wordImport, userId },
        sentDetails: { events: kept.length },
      };
    },
    retry: (rows, failure) => db.update(mailOutbox).set(failure).where(idsOf(rows)),
    sent: (rows, at) =>
      db.update(mailOutbox).set({ sentAt: at, nextAttemptAt: null }).where(idsOf(rows)),
  };
}

/** The rows a mail may still go out about, each checked with its proposal as it is now; the others are deleted. */
async function qualified(
  { db, baseUrl }: MailDelivery,
  userId: string,
  rows: readonly OutboxRow[],
  notNow: NotNow,
): Promise<{ row: OutboxRow; recipient: Recipient; target: string }[]> {
  const numbers = [...new Set(rows.map(({ proposal }) => proposal))];
  const about = new Map(
    (await db.select().from(proposals).where(inArray(proposals.number, numbers))).map((row) => [
      row.number,
      row,
    ]),
  );
  const kept: { row: OutboxRow; recipient: Recipient; target: string }[] = [];
  const gone: number[] = [];
  const later = await notNow(rows, [...about.values()], true);
  for (const row of rows) {
    if (later.has(row.id)) continue;
    const proposal = about.get(row.proposal);
    const recipient =
      proposal === undefined
        ? null
        : await recipientOf(db, baseUrl, userId, proposal, row.kind, row.duty);
    if (recipient === null || proposal === undefined) gone.push(row.id);
    else kept.push({ row, recipient, target: proposal.targetRef });
  }
  if (gone.length > 0) await db.delete(mailOutbox).where(inArray(mailOutbox.id, gone));
  return kept;
}

/** Who did what to how many proposals, in the order it began. */
async function linesOf(db: Database, rows: readonly OutboxRow[]): Promise<ImportMailLine[]> {
  const ids = [...new Set(rows.flatMap(({ actor }) => (actor === null ? [] : [actor])))];
  const names = new Map(
    ids.length === 0
      ? []
      : (
          await db
            .select({ id: users.id, displayName: users.displayName })
            .from(users)
            .where(inArray(users.id, ids))
        ).map((user) => [user.id, user.displayName]),
  );
  const lines = new Map<string, { line: Omit<ImportMailLine, "count">; proposals: Set<number> }>();
  for (const { kind, duty, actor, proposal } of rows) {
    const approval = isApproval({ kind, duty });
    const key = `${kind} ${approval} ${actor}`;
    const entry = lines.get(key) ?? {
      line: {
        kind: kind as ImportMailLine["kind"],
        ...(approval ? { approval } : {}),
        actor: actor === null ? null : (names.get(actor) ?? null),
      },
      proposals: new Set(),
    };
    entry.proposals.add(proposal);
    lines.set(key, entry);
  }
  return [...lines.values()].map(({ line, proposals: { size } }) => ({ ...line, count: size }));
}
