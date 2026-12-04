import { randomUUID } from "node:crypto";
import type { CommitRequest, CommitResult, GitWorkspace } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Database } from "../db/client.ts";
import { appCommits, directCommitIntents } from "../db/schema.ts";
import { type AppCommit, type RecordAppCommit, storeAppCommit } from "./app-commits.ts";

/** SQL identifies an app-authored object. The matching Git receipt proves its ref update landed. */
export class DirectCommitIntents {
  private readonly db: Database;
  private readonly record: RecordAppCommit;
  private readonly log: Pick<FastifyBaseLogger, "error" | "warn">;

  constructor(db: Database, record: RecordAppCommit, log: DirectCommitIntents["log"]) {
    this.db = db;
    this.record = record;
    this.log = log;
  }

  async commit(
    workspace: GitWorkspace,
    request: CommitRequest,
    metadata: Omit<AppCommit, "commit">,
    planned: boolean,
  ): Promise<CommitResult> {
    const id = randomUUID();
    const result = await workspace.commit({
      ...request,
      receiptId: id,
      beforeRefUpdate: async (commit) => {
        await request.beforeRefUpdate?.(commit);
        await this.db.insert(directCommitIntents).values({ id, commit, planned });
      },
    });
    if (result.status === "conflict") {
      await this.discard(id);
      return result;
    }
    try {
      await this.record({ ...metadata, commit: result.commit });
      await workspace.removeCommitReceipt(id, result.commit);
      await this.discard(id);
    } catch (error) {
      this.log.error(
        { err: error, ref: metadata.ref, commit: result.commit },
        "app commit record failed",
      );
    }
    return result;
  }

  async recover(open: () => Promise<GitWorkspace>): Promise<void> {
    const pending = await this.db.select().from(directCommitIntents);
    if (pending.length === 0) return;
    const workspace = await open();
    for (const { id, commit, planned } of pending) {
      const receipt = await workspace.resolve(workspace.commitReceiptRef(id));
      if (receipt === commit) {
        await storeAppCommit(this.db, commit, planned);
        await workspace.removeCommitReceipt(id, commit);
        await this.discard(id);
      } else if (receipt === null) {
        // A crash after clearing the Git receipt may leave only cleanup to do. Without either
        // proof, keep the intent inert: an operator may have attached the wrong repository.
        const [recorded] = await this.db
          .select({ planned: appCommits.planned })
          .from(appCommits)
          .where(eq(appCommits.commit, commit));
        if (recorded && (planned || !recorded.planned)) {
          await this.discard(id);
          continue;
        }
        this.log.warn({ commit }, "direct commit intent has no matching Git receipt");
      } else {
        this.log.warn({ commit }, "direct commit intent has a different Git receipt");
      }
    }
  }

  private async discard(id: string): Promise<void> {
    await this.db.delete(directCommitIntents).where(eq(directCommitIntents.id, id));
  }
}
