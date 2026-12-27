import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { documentApprovals, documentConfirmations, documentFactRows } from "../db/schema.ts";
import { LruCache } from "../model/lru.ts";
import type { ApprovalRow, ConfirmationRow, FactRow, TextRecords } from "./standing.ts";
import type { NewApproval, NewFact } from "./update-records.ts";

// What is stored about the texts of documents (ADR-0049 §7): approvals, the facts they rest on, and confirmations. The one place
// that writes the three tables, so it also knows when something told from them is old.

/** Heads remembered with what their update recorded. */
const UPDATED_HEADS = 200;

export class TextRecordStore {
  private readonly db: Database;
  private count = 0;
  /** The same without what an update of a branch records: that is about the update's own head only ({@link at}). */
  private words = 0;
  /** How often something was recorded for the head of an update. */
  private readonly updated = new LruCache<string, number>(UPDATED_HEADS);

  constructor(db: Database) {
    this.db = db;
  }

  /** Counts what was stored about texts, so no state older than a record is answered. */
  get revision(): number {
    return this.count;
  }

  /**
   * Something was stored about a text: states told before are told anew. `head`: by the update of a branch to it, so only this
   * version has it.
   */
  changed(head?: string): void {
    this.count += 1;
    if (head === undefined) this.words += 1;
    else this.updated.set(head, (this.updated.get(head) ?? 0) + 1);
  }

  /** Changes when something was stored that may count in the version `head`: with it, what is known about its texts is old. */
  at(head: string): string {
    return `${this.words}.${this.updated.get(head) ?? 0}`;
  }

  /**
   * Stores somebody's „Gilt weiterhin“ once; `along` runs in the same transaction when it is a new one.
   */
  async confirm(
    row: typeof documentConfirmations.$inferInsert,
    along: (tx: Database) => Promise<void>,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const stored = await tx
        .insert(documentConfirmations)
        .values(row)
        .onConflictDoNothing()
        .returning({ id: documentConfirmations.id });
      if (stored.length > 0) await along(tx);
    });
    this.changed();
  }

  /** The confirmations of texts, by their content ids. */
  async confirmationsOf(contents: readonly string[]): Promise<ConfirmationRow[]> {
    if (contents.length === 0) return [];
    return this.db
      .select()
      .from(documentConfirmations)
      .where(inArray(documentConfirmations.content, [...contents]));
  }

  /**
   * Stores what an update or a sweep found. `tell`: the head of the update the rows are about; `false`: the caller stores more and says
   * so once at its end ({@link changed}).
   */
  async add(
    approvals: readonly NewApproval[],
    facts: readonly NewFact[],
    tell?: string | false,
  ): Promise<void> {
    if (approvals.length + facts.length === 0) return;
    if (tell !== false) this.changed(tell);
    await this.db.transaction(async (tx) => {
      for (const row of approvals) {
        // A record made from the commit alone gives way to the one of the write; no other changes.
        const { document: _d, content: _c, commit: _o, ...set } = row;
        await tx
          .insert(documentApprovals)
          .values(row)
          .onConflictDoUpdate({
            target: [
              documentApprovals.document,
              documentApprovals.content,
              documentApprovals.commit,
            ],
            set,
            setWhere: and(eq(documentApprovals.fromCommit, true), sql`${row.fromCommit} = false`),
          });
      }
      for (const row of facts) {
        const { document: _d, content: _c, commit: _o, target: _t, step: _s, ...set } = row;
        await tx
          .insert(documentFactRows)
          .values(row)
          .onConflictDoUpdate({
            target: [
              documentFactRows.document,
              documentFactRows.content,
              documentFactRows.commit,
              documentFactRows.target,
              documentFactRows.step,
            ],
            set,
            setWhere: and(eq(documentFactRows.fromCommit, true), sql`${row.fromCommit} = false`),
          });
      }
    });
    if (tell !== false) this.changed(tell);
  }

  /** Everything stored about texts, by their content ids. */
  async of(contents: readonly string[]): Promise<ReadonlyMap<string, TextRecords>> {
    if (contents.length === 0) return new Map();
    const [approvals, facts, confirmations] = await Promise.all([
      this.approvalsOf(contents),
      this.factsOf(contents),
      this.confirmationsOf(contents),
    ]);
    const [byApproval, byFact, byConfirmation] = [
      Map.groupBy(approvals, ({ content }) => content),
      Map.groupBy(facts, ({ content }) => content),
      Map.groupBy(confirmations, ({ content }) => content),
    ];
    return new Map(
      contents.map((content) => [
        content,
        {
          approvals: byApproval.get(content) ?? [],
          facts: byFact.get(content) ?? [],
          confirmations: byConfirmation.get(content) ?? [],
        },
      ]),
    );
  }

  async approvalsOf(contents: readonly string[]): Promise<ApprovalRow[]> {
    if (contents.length === 0) return [];
    return this.db
      .select()
      .from(documentApprovals)
      .where(inArray(documentApprovals.content, [...contents]));
  }

  async factsOf(contents: readonly string[]): Promise<FactRow[]> {
    if (contents.length === 0) return [];
    return this.db
      .select()
      .from(documentFactRows)
      .where(inArray(documentFactRows.content, [...contents]));
  }
}
