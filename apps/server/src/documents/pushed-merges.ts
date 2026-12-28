import type { Database } from "../db/client.ts";
import { pushedMerges } from "../db/schema.ts";
import type { ModelService } from "../model/model-service.ts";
import type { RefUpdateEvent } from "../write/audit.ts";
import { ORIGIN_TRAILER } from "../write/trailers.ts";
import type { RefMove } from "./history.ts";
import { isApprovingRef } from "./whose-word.ts";

// Where a ref stood before a merge somebody made with a git client reached it (#650). Git does not say which side of such a merge was
// `main`, and the audit log forgets it with its retention; a document's history must not change with that. The migration
// `0065_pushed_merges` filled the table from the audit log for the time before.

/**
 * Notes an update of `main` or a scenario that brought merges made outside the app: with a push, or with a proposal whose branch was
 * pushed. The app's own merges have their ref as the first parent and need no note.
 */
export async function recordPushedMerges(
  db: Pick<Database, "insert">,
  models: Pick<ModelService, "commitParents" | "trailersBetween">,
  { ref, origin, proposal, old, new: head }: RefUpdateEvent,
): Promise<void> {
  if (head === null || !isApprovingRef(ref)) return;
  if (origin !== "git" && proposal === undefined) return;
  const merges = mergesIn(await models.commitParents(head, old));
  if (merges.length === 0) return;
  const own = await ownCommits(models, old, head);
  if (merges.every((commit) => own.has(commit))) return;
  await db.insert(pushedMerges).values({ head, stoodOn: old }).onConflictDoNothing();
}

/**
 * Notes for every branch that holds a merge nobody recorded that nobody knows its side: in an adopted or a restored repository, or after a
 * crash between a push and its record. Without it a later push that brings such a merge to another branch would be taken for the one that
 * made it. Once at startup, since from then on every update is recorded.
 */
export async function coverUnrecordedMerges(
  db: Pick<Database, "insert" | "select">,
  models: Pick<ModelService, "commitParents" | "trailersBetween" | "listBranchHeads">,
): Promise<void> {
  const updates = await pushedMergeUpdates(db);
  const branches = (await models.listBranchHeads()).filter(({ ref }) => isApprovingRef(ref));
  for (const head of new Set(branches.map((branch) => branch.head))) {
    const parents = await models.commitParents(head);
    const recorded = new Set<string>();
    const open = updates.map(({ to }) => to);
    for (let at = open.pop(); at !== undefined; at = open.pop()) {
      const before = parents.get(at);
      if (before === undefined || recorded.has(at)) continue;
      recorded.add(at);
      open.push(...before);
    }
    const left = mergesIn(parents).filter((commit) => !recorded.has(commit));
    if (left.length === 0) continue;
    const own = await ownCommits(models, null, head);
    if (left.every((commit) => own.has(commit))) continue;
    await db.insert(pushedMerges).values({ head, stoodOn: null }).onConflictDoNothing();
    updates.push({ from: null, to: head });
  }
}

const mergesIn = (parents: ReadonlyMap<string, readonly string[]>) =>
  [...parents].flatMap(([commit, before]) => (before.length > 1 ? [commit] : []));

/** The app's own commits, by their trailer. */
async function ownCommits(
  models: Pick<ModelService, "trailersBetween">,
  from: string | null,
  to: string,
): Promise<ReadonlySet<string>> {
  const origins = await models.trailersBetween(from, to, ORIGIN_TRAILER);
  return new Set(origins.map(({ commit }) => commit));
}

/** The recorded updates of `main` and the scenarios, in their order. */
export async function pushedMergeUpdates(db: Pick<Database, "select">): Promise<RefMove[]> {
  return db
    .select({ from: pushedMerges.stoodOn, to: pushedMerges.head })
    .from(pushedMerges)
    .orderBy(pushedMerges.id);
}
