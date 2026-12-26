import { contentIdOf, isDocumentPath } from "@c4visual/model";
import { type GitWorkspace, type MergeStage, WorkspaceError } from "@c4visual/workspace";

// Which texts of documents had changed on both sides when a scenario was updated from its source
// (ADR-0049): a text is taken whole, so the correction of the other side waits in the source. Read
// from the merge commits alone: no table and no trailer, so it survives a restore and covers a merge
// made in a git client and pushed.

/** A document whose text both sides had changed when the scenario was updated. */
export interface DocumentUpdate {
  /** The path of the text, as the update left it (a side may have moved it). */
  readonly path: string;
  /** The merge commit that brought the source into the scenario. */
  readonly commit: string;
  /**
   * The text the update took: the scenario's, the source's, or another one (`other`: a merge made in
   * a git client may have mixed both). A side that had deleted the text counts as well.
   */
  readonly taken: "scenario" | "source" | "other";
}

/** A merge that brought the source into the scenario. */
interface Update {
  readonly commit: string;
  readonly own: string;
  readonly source: string;
}

/**
 * The documents that had also changed on the source each time the scenario was updated from it:
 * newest update first, then by path. `scenario` and `source` are refs or commit ids. A document both
 * sides had changed to the same text is not listed, nor one that only a side changed.
 *
 * Asks git for the same merge again: its conflicts are the texts the person was asked about, moves
 * followed (`mergeTree` with whole documents), so this never disagrees with the dialog.
 */
export async function documentUpdates(
  workspace: GitWorkspace,
  refs: { readonly scenario: string; readonly source: string },
): Promise<DocumentUpdate[]> {
  const [scenario, source] = await workspace.resolveAll([refs.scenario, refs.source]);
  if (scenario == null || source == null) return [];
  const [own, theirs] = await Promise.all([
    workspace.commitParents(scenario),
    workspace.commitParents(source),
  ]);
  const found: DocumentUpdate[] = [];
  for (const update of updatesOf(scenario, own, source, theirs)) {
    const conflicts = await documentConflicts(workspace, update);
    if (conflicts.length === 0) continue;
    const merged = new Map(
      (await workspace.readDocuments(update.commit, contentIdOf)).map(({ path, id }) => [path, id]),
    );
    const texts = await workspace.describeBlobs(
      conflicts.flatMap(({ ours, theirs }) => [ours, theirs].flatMap((side) => side?.oid ?? [])),
      contentIdOf,
    );
    // A text that cannot be read equals only itself.
    const idOf = (stage: MergeStage | undefined) =>
      stage === undefined ? undefined : (texts.get(stage.oid)?.id ?? stage.oid);
    for (const { path, ours, theirs } of conflicts) {
      const kept = idOf(ours);
      const brought = idOf(theirs);
      if (kept === brought) continue;
      const now = merged.has(path) ? merged.get(path) : undefined;
      const taken = now === kept ? "scenario" : now === brought ? "source" : "other";
      found.push({ path, commit: update.commit, taken });
    }
  }
  return found;
}

/** The documents both sides of an update had changed, by path, with each side's version. */
async function documentConflicts(
  workspace: GitWorkspace,
  { own, source }: Update,
): Promise<{ path: string; ours: MergeStage | undefined; theirs: MergeStage | undefined }[]> {
  try {
    const merge = await workspace.mergeTree(own, source, { wholeFile: isDocumentPath });
    if (merge.status === "clean") return [];
    return merge.conflicts
      .filter(({ path }) => isDocumentPath(path))
      .map(({ path, stages }) => ({ path, ours: stages.ours, theirs: stages.theirs }));
  } catch (error) {
    // Two histories without a common commit, joined in a git client: nothing says what changed.
    if (error instanceof WorkspaceError && error.details.reason === "unrelated-histories")
      return [];
    throw error;
  }
}

/**
 * The updates of the scenario from the source, newest first: its own line of commits, followed from
 * its head to where it left the source.
 *
 * A parent came from the source when it is one of the source's own states (its first-parent line).
 * That also holds once the scenario itself was merged into the source, when every commit of the
 * scenario can be reached from there. The scenario's own line goes on at the first parent, or, for a
 * merge a client wrote the other way round, at the first one that is no state of the source.
 *
 * A source whose line was changed by a push of a reversed merge no longer holds its older states. There
 * a later parent counts when the source reaches it and not the first one. One case stays unknown: both
 * merges were pushed reversed. By its parents alone it looks like a proposal merged into the scenario.
 */
function updatesOf(
  scenario: string,
  own: ReadonlyMap<string, readonly string[]>,
  source: string,
  theirs: ReadonlyMap<string, readonly string[]>,
): Update[] {
  const states = new Set<string>();
  for (let at: string | undefined = source; at !== undefined; at = theirs.get(at)?.[0]) {
    states.add(at);
  }
  const updates: Update[] = [];
  let at: string | undefined = scenario;
  while (at !== undefined && !states.has(at)) {
    const commit: string = at;
    const [first, ...others]: readonly string[] = own.get(commit) ?? [];
    if (first === undefined) break;
    const reversed = states.has(first);
    const line: string | undefined = reversed ? others.find((one) => !states.has(one)) : first;
    let brought = [first, ...others].filter((parent) => states.has(parent));
    if (brought.length === 0 && !theirs.has(first)) {
      brought = others.filter((parent) => theirs.has(parent));
    }
    if (line !== undefined) {
      for (const parent of brought) updates.push({ commit, own: line, source: parent });
    }
    at = line;
  }
  return updates;
}
