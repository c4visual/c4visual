import {
  type ProcessReviewHistory,
  REVIEW_HISTORY_MAX,
  type ReviewHistoryEntry,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  type ProcessKey,
  processReviewStatus,
  RENAMED_KEY_TRAILER,
} from "@c4visual/model";
import { type PathCommit, WORKSPACE_CONFIG_FILE } from "@c4visual/workspace";
import { type ReviewStatusLogEntry, reviewStatusLog } from "../audit/store.ts";
import type { Database } from "../db/client.ts";
import { ApiProblem } from "../errors.ts";
import { statusText } from "../write/review-status-log.ts";
import { MOVED_PATH_TRAILER } from "../write/trailers.ts";
import { appWrittenCommits } from "./app-commits.ts";
import type { ModelService } from "./model-service.ts";

// The „Statusverlauf“ of a process (#402, ADR-0046; #424): the commits of the ref's first-parent
// history that changed a `review_status` line in the process's file, page by page, each compared
// on the process itself (another process's status in the same file is no change of this one).
// The statuses come from a compile of that one file, outside the compile cache. A rename (F2)
// or a move the app recorded (the trailers of its own commits) is followed back to the
// process's earlier key and file. A change that reached the first-parent history through a
// merge is told by the `process-review-status` events of the merged commits. Each change is
// named by its event when there is one, else by the commit's author.

/** Candidate commits read from git per page: a few more than shown, as some change another process. */
const PAGE = REVIEW_HISTORY_MAX * 2;

/** At most this many pages: a history longer than that is answered `complete: false`. */
const MAX_PAGES = 10;

/** The events read for one process: enough to cover the merges of a full history. */
const EVENTS = REVIEW_HISTORY_MAX * 4;

/** The line a status change adds or removes (`git log -G`, extended regular expression). */
const STATUS_LINE = "review_status";

/** A `<from> -> <to>` trailer value. */
const ARROW_VALUE = /^(\S+) -> (\S+)$/;

/** Who the process is at a point of its history: its key and its file. */
interface Identity {
  readonly key: ProcessKey;
  readonly path: string;
}

/** The process at a commit: whether its file declares it, and its status. */
interface Seen {
  readonly exists: boolean;
  readonly status: string | null;
}

type Change = Omit<ReviewHistoryEntry, "person" | "channel" | "source"> & {
  /** The commit's author, the person of a change without an event. */
  readonly author: string;
  /** The change's own event (a merged commit's), when it was found by one. */
  readonly logged?: ReviewStatusLogEntry;
};

interface HistoryDependencies {
  readonly models: ModelService;
  readonly db: Database;
}

/**
 * The review status history of `process` at `ref` (a ref name or commit id), newest first, at
 * most `REVIEW_HISTORY_MAX`. `ref_not_found` without a commit, `not_found` when the ref holds no
 * such process. `complete` is `false` when the history was cut (`REVIEW_HISTORY_MAX` changes,
 * {@link MAX_PAGES} pages) or the process came from a key or file no recorded rename or move
 * names. The caller checks the reader's rights.
 */
export async function reviewHistory(
  deps: HistoryDependencies,
  ref: string,
  process: ProcessKey,
): Promise<ProcessReviewHistory> {
  const head = await deps.models.resolve(ref);
  if (head === null) throw new ApiProblem("ref_not_found", `No ref ${ref}`);
  const { result } = await deps.models.readCompiled(head);
  const element = result.model.elements[process];
  if (element?.kind !== "process") throw new ApiProblem("not_found", `No process ${process}`);
  const seen = seenReader(deps.models, result.model);
  const changes: Change[] = [];
  const keys = new Set<ProcessKey>([process]);
  let identity: Identity = { key: process, path: element.provenance.file };
  let cursor: string | null = head;
  let complete = true;
  let pages = 0;
  walk: while (cursor !== null) {
    if (pages === MAX_PAGES) {
      complete = false;
      break;
    }
    pages++;
    // The commit examined before the next candidate: a rename or move between them is followed.
    let newer: string = cursor;
    const commits: PathCommit[] = await deps.models.commitsChanging(
      cursor,
      [identity.path],
      STATUS_LINE,
      PAGE,
    );
    cursor = commits.length < PAGE ? null : (commits.at(-1)?.parent ?? null);
    await seen.load(commits, identity.path);
    for (const commit of commits) {
      if (changes.length >= REVIEW_HISTORY_MAX) {
        complete = false;
        break walk;
      }
      let after = await seen.at(commit.commit, identity);
      if (!after.exists) {
        // Renamed or moved after this commit (by a commit that changed no status line).
        const renamed = await earlierIdentity(deps, commit.commit, newer, identity);
        if (renamed !== identity) after = await seen.at(commit.commit, renamed);
        if (!after.exists) {
          // Not recorded (a push): no history to follow.
          complete = false;
          break walk;
        }
        keys.add(renamed.key);
        const moved = renamed.path !== identity.path;
        identity = renamed;
        if (moved) {
          // The earlier file's candidates, this commit's included.
          cursor = commit.commit;
          continue walk;
        }
      }
      newer = commit.commit;
      let before: Seen = commit.parent === null ? ABSENT : await seen.at(commit.parent, identity);
      let earlier = identity;
      if (!before.exists && commit.parent !== null) {
        earlier = await earlierIdentity(deps, commit.parent, commit.commit, identity);
        if (earlier !== identity) before = await seen.at(commit.parent, earlier);
        if (!before.exists) {
          // Declared here: the history starts with this commit, unless it came from elsewhere.
          if (await declaredElsewhere(deps.models, commit.parent, identity)) complete = false;
          if (after.status !== null) changes.push(changeOf(commit, null, after.status));
          break walk;
        }
      }
      if (before.status !== after.status) {
        const merged =
          commit.parents.length > 1
            ? await mergedChanges(deps, commit, [...keys, earlier.key])
            : [];
        if (merged.length > 0) changes.push(...merged);
        else changes.push(changeOf(commit, before.status, after.status));
      }
      if (earlier !== identity) {
        keys.add(earlier.key);
        const moved = earlier.path !== identity.path;
        identity = earlier;
        if (moved) {
          // The earlier file's history: its own candidates, from before the move.
          cursor = commit.parent;
          continue walk;
        }
      }
    }
  }
  const shown = changes.slice(0, REVIEW_HISTORY_MAX);
  if (changes.length > REVIEW_HISTORY_MAX) complete = false;
  const logged = await reviewStatusLog(deps.db, [...keys], {
    commits: shown.filter((change) => change.logged === undefined).map((change) => change.commit),
    limit: EVENTS,
  });
  // The newest event of a commit wins.
  const byCommit = new Map<string, ReviewStatusLogEntry>();
  for (const entry of logged) if (!byCommit.has(entry.commit)) byCommit.set(entry.commit, entry);
  const entries: ReviewHistoryEntry[] = shown.map(({ logged: own, author, ...change }) => {
    const entry = own ?? byCommit.get(change.commit);
    return entry === undefined
      ? { ...change, person: author || null, channel: null, source: "git" }
      : {
          ...change,
          at: entry.at.toISOString(),
          person: entry.person,
          channel: entry.transport,
          source: "log",
        };
  });
  return { process, entries, complete };
}

const ABSENT: Seen = { exists: false, status: null };

/**
 * Reads the process at a commit from its one file, compiled alone outside the compile cache
 * (`compileUncached`), each commit and file once per history; the statuses read with the head's
 * scales, so an own `propertyScale review_status` reads as at the head. `load` reads the files of
 * a page's commits and their parents at once (`readFileVersions`): a git process per file and
 * commit took most of the request's time. What it does not answer is read one by one.
 */
function seenReader(models: ModelService, headModel: CompanyModel) {
  const compiled = new Map<string, Promise<CompanyModel | null>>();
  /** The texts of the page being compared, by `<commit>:<path>`. */
  let loaded: ReadonlyMap<string, string> = new Map();
  const load = async (commits: readonly PathCommit[], path: string): Promise<void> => {
    loaded = await models.readFileVersions(
      commits.flatMap(({ commit, parent }) => (parent === null ? [commit] : [commit, parent])),
      [path, WORKSPACE_CONFIG_FILE],
    );
  };
  const textOf = async (commit: string, path: string): Promise<string | null> =>
    loaded.get(`${commit}:${path}`) ?? (await models.readFile(commit, path));
  const modelOf = (commit: string, path: string) => {
    const key = `${commit}\0${path}`;
    let model = compiled.get(key);
    if (model === undefined) {
      model = (async () => {
        const text = await textOf(commit, path);
        if (text === null) return null;
        const config = await textOf(commit, WORKSPACE_CONFIG_FILE);
        const files = new Map([[path, text]]);
        if (config !== null) files.set(WORKSPACE_CONFIG_FILE, config);
        return (await models.compileUncached(files)).model;
      })();
      compiled.set(key, model);
    }
    return model;
  };
  const at = async (commit: string, identity: Identity): Promise<Seen> => {
    const model = await modelOf(commit, identity.path);
    const element = model?.elements[identity.key];
    if (element?.kind !== "process") return ABSENT;
    return {
      exists: true,
      status: statusText(processReviewStatus(headModel, element)),
    };
  };
  return { load, at };
}

/**
 * The process's key and file at `from`, when it is `identity` at `to`: the renames and moves the
 * app recorded on the commits of `from..to` (the merged ones too; only the app's own commits,
 * ADR-0021), followed back; `identity` itself when none names it.
 */
async function earlierIdentity(
  deps: HistoryDependencies,
  from: string,
  to: string,
  identity: Identity,
): Promise<Identity> {
  if (from === to) return identity;
  const [renamed, moved] = await Promise.all([
    deps.models.trailersBetween(from, to, RENAMED_KEY_TRAILER),
    deps.models.trailersBetween(from, to, MOVED_PATH_TRAILER),
  ]);
  const own = await appWrittenCommits(deps.db, [
    ...new Set([...renamed, ...moved].map((entry) => entry.commit)),
  ]);
  // Newest first: each step maps the later name back to the earlier one.
  let key: string = identity.key;
  for (const { commit: id, values } of [...renamed].reverse()) {
    if (!own.has(id)) continue;
    key = earlierOf(values, key);
  }
  let path = identity.path;
  for (const { commit: id, values } of [...moved].reverse()) {
    if (!own.has(id)) continue;
    path = earlierOf(values, path);
  }
  return key === identity.key && path === identity.path
    ? identity
    : { key: key as ProcessKey, path };
}

/** The `<from>` of the value `<from> -> <later>`, else `later` itself. */
function earlierOf(values: readonly string[], later: string): string {
  for (const value of values) {
    const match = ARROW_VALUE.exec(value);
    if (match !== null && match[2] === later) return match[1] as string;
  }
  return later;
}

/**
 * Whether another workspace file declares the process's id at `commit`: a move or rename no
 * trailer recorded (a push), so the history before it is not followed. A text search of the
 * commit's `.c4v` files, no compile.
 */
async function declaredElsewhere(
  models: ModelService,
  commit: string,
  identity: Identity,
): Promise<boolean> {
  const id = identity.key.slice("process:".length);
  const declaration = new RegExp(`\\bprocess\\s+${escapeRegExp(id)}\\b`);
  for (const [path, text] of await models.readFiles(commit)) {
    if (path !== identity.path && path.endsWith(".c4v") && declaration.test(text)) return true;
  }
  return false;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The status changes a merge `commit` brought in from its other parents: the events of the
 * process's keys whose commit the merge reaches and its first parent does not, newest first.
 * None when no event names them (the merge is then shown as one change of its own).
 */
async function mergedChanges(
  deps: HistoryDependencies,
  commit: PathCommit,
  keys: readonly ProcessKey[],
): Promise<Change[]> {
  const parent = commit.parent;
  if (parent === null) return [];
  const events = await reviewStatusLog(deps.db, [...new Set(keys)], { limit: EVENTS });
  const found: Change[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    if (seen.has(event.commit) || event.commit === commit.commit) continue;
    seen.add(event.commit);
    if (!(await deps.models.isAncestor(event.commit, commit.commit))) continue;
    if (await deps.models.isAncestor(event.commit, parent)) continue;
    found.push({
      commit: event.commit,
      at: event.at.toISOString(),
      old: statusText(event.old ?? undefined),
      new: statusText(event.new ?? undefined),
      author: "",
      logged: event,
    });
  }
  return found;
}

function changeOf(commit: PathCommit, old: string | null, next: string | null): Change {
  return {
    commit: commit.commit,
    at: isoDate(commit.date),
    old,
    new: next,
    author: commit.author.name,
  };
}

/** A git author date (`%aI`, with an offset) as the contract's UTC timestamp. */
function isoDate(text: string): string {
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString();
}
