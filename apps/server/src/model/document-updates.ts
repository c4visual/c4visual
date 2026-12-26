import { contentIdOf } from "@c4visual/model";
import type { GitWorkspace } from "@c4visual/workspace";
import { documentMark } from "./documents.ts";

// Which texts of documents had changed on both sides when a scenario was updated from its source
// (ADR-0049): a text is taken whole, so the correction of the other side waits in the source. Read
// from the merge commits alone: no table and no trailer, so it survives a restore and covers a merge
// made in a git client and pushed.

/** A document whose text both sides had changed when the scenario was updated. */
export interface DocumentUpdate {
  /** The path of the text, as the update left it. */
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
    const base = await workspace.mergeBase(update.own, update.source);
    const [before, mine, other, merged] = await Promise.all(
      [base, update.own, update.source, update.commit].map((commit) => marksAt(workspace, commit)),
    );
    if (before === undefined || mine === undefined || other === undefined || merged === undefined) {
      continue;
    }
    const paths = new Set([...before.keys(), ...mine.keys(), ...other.keys()]);
    for (const path of [...paths].sort()) {
      const was = before.get(path);
      const kept = mine.get(path);
      const brought = other.get(path);
      if (kept === was || brought === was || kept === brought) continue;
      const now = merged.get(path);
      const taken = now === kept ? "scenario" : now === brought ? "source" : "other";
      found.push({ path, commit: update.commit, taken });
    }
  }
  return found;
}

/** The documents of a commit by path, each with its mark; none for the empty tree. */
async function marksAt(
  workspace: GitWorkspace,
  commit: string | null,
): Promise<ReadonlyMap<string, string>> {
  if (commit === null) return new Map();
  const documents = await workspace.readDocuments(commit, contentIdOf);
  return new Map(documents.map((file) => [file.path, documentMark(file)]));
}

/**
 * The updates of the scenario from the source, newest first: its own line of commits, followed from
 * its head to where it left the source.
 *
 * A parent came from the source when it is one of the source's own states (its first-parent line);
 * that also holds once the scenario itself was merged into the source, when every commit of the
 * scenario can be reached from there. A source whose line was changed by a push of a reversed merge
 * no longer holds its older states; there, a parent the source reaches counts when another does not.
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
    const parents: readonly string[] = own.get(commit) ?? [];
    let brought = parents.filter((parent) => states.has(parent));
    if (brought.length === 0 && parents.some((parent) => !theirs.has(parent))) {
      brought = parents.length > 1 ? parents.filter((parent) => theirs.has(parent)) : [];
    }
    const line: string | undefined = parents.find((parent) => !brought.includes(parent));
    if (line !== undefined) {
      for (const parent of brought) updates.push({ commit, own: line, source: parent });
    }
    at = line;
  }
  return updates;
}
