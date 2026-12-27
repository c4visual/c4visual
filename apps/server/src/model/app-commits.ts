import { type Origin, refKind } from "@c4visual/api-contract";
import { inArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { appCommits } from "../db/schema.ts";

// The commits the app wrote itself: `ModelService` records each content write it commits
// through an app origin, beside the audit event and independent of it, in `app_commits`. The
// compare route and the review of a scenario's proposal read a commit's `C4visual-Renamed-Key`
// and `C4visual-Moved-Path` trailers only from these commits (ADR-0021, ADR-0024: a pushed
// commit's trailers are the client's). The table names no person, so the audit retention
// (`C4V_AUDIT_RETENTION_DAYS`) does not prune it.

/** A commit `ModelService` wrote onto `ref` through `origin`, changing `pathCount` paths. */
export interface AppCommit {
  readonly commit: string;
  readonly origin: Origin;
  /** Short branch name (`main`, `scenario/erp-2027`, `proposal/7`). */
  readonly ref: string;
  readonly pathCount: number;
}

/**
 * The port `ModelService` calls after each commit it wrote (`commitFiles`, `commitMerge`). A
 * failed record rejects; the caller logs it (`app commit record failed`) and the commit stands.
 */
export type RecordAppCommit = (commit: AppCommit) => Promise<void>;

/** A port that records nothing, for services built without one (their unit tests). */
export const noAppCommits: RecordAppCommit = async () => {};

/**
 * The origins of the commits the app wrote (ADR-0021). Not `git` (a push: its commits, and
 * trailers, are the client's, ADR-0024) and not `ref` (a branch or tag set onto an existing
 * commit); an origin added later counts only once it is listed here. Migration 0030 names the
 * list as it was then (its backfill); `ai` (#399) came later, with no earlier commits.
 */
const WRITE_ORIGINS: ReadonlySet<Origin> = new Set<Origin>([
  "upload",
  "editor",
  "form",
  "bpmn",
  "review",
  "merge",
  "mcp",
  "interview",
  "import",
  "ai",
]);

/**
 * The origins of a commit planned from edit operations (ADR-0022): `commitEdits` and
 * `commitImport` (ADR-0032) set them when they commit straight onto `main` or a scenario. A client may name only
 * `form` there, and only for texts of documents without renamed keys or moves (`CommitChangesRequest` refuses the rest):
 * nothing in such a commit has to be vouched for. That restriction must stay.
 * On a proposal ref a client may name `form` and `review` for a change set from files
 * (`CLIENT_ORIGINS`), so there only a `proposal_operations` row proves a plan
 * (`plannedCommitsAmong`).
 */
const PLANNED_ORIGINS: ReadonlySet<Origin> = new Set<Origin>(["form", "review", "import"]);

/** The refs `commitEdits` commits onto without a proposal: `main` and the scenarios. */
const isDirectRef = (ref: string): boolean => {
  const kind = refKind(ref);
  return kind === "main" || kind === "scenario";
};

/**
 * Whether `write` is an app commit (a content write through one of {@link WRITE_ORIGINS}) and,
 * when it is, whether it was planned from edit operations: a guided-form, review-queue or import
 * save straight onto `main` or a scenario ({@link PLANNED_ORIGINS}), whose renamed keys are the
 * planner's. `undefined` for a commit that is not the app's.
 */
export function appCommitPlanned(write: Omit<AppCommit, "commit">): boolean | undefined {
  if (write.pathCount === 0 || !WRITE_ORIGINS.has(write.origin)) return undefined;
  return PLANNED_ORIGINS.has(write.origin) && isDirectRef(write.ref);
}

/**
 * The port of the app: one row per app commit. A commit recorded again (written onto a second
 * ref) stays planned only while every write of it was planned. One statement; none for a commit
 * that is not the app's.
 */
export function databaseAppCommits(db: Database): RecordAppCommit {
  return async (write) => {
    const planned = appCommitPlanned(write);
    if (planned === undefined) return;
    await storeAppCommit(db, write.commit, planned);
  };
}

/** A commit written with more than one origin is planned only if every write was planned. */
export async function storeAppCommit(
  db: Database,
  commit: string,
  planned: boolean,
): Promise<void> {
  await db
    .insert(appCommits)
    .values({ commit, planned })
    .onConflictDoUpdate({
      target: appCommits.commit,
      set: { planned: sql`${appCommits.planned} and excluded.planned` },
    });
}

/**
 * Which of `commits` the app wrote itself: the rows of `app_commits`, the commits
 * whose `C4visual-Renamed-Key` trailers the compare route reads, as the proposal review reads them
 * from a proposal's own events. Each is `true` when it was planned from edit operations,
 * so a `mapLocal` maps as it does in a proposal; `false` when a client named the renamed keys (an
 * editor or upload save, or a change set from files on a proposal ref). The audit retention
 * prunes none of them. One query; none for none.
 */
export async function appWrittenCommits(
  db: Pick<Database, "select">,
  commits: readonly string[],
): Promise<Map<string, boolean>> {
  if (commits.length === 0) return new Map();
  const rows = await db
    .select({ commit: appCommits.commit, planned: appCommits.planned })
    .from(appCommits)
    .where(inArray(appCommits.commit, [...commits]));
  return new Map(rows.map((row) => [row.commit, row.planned] as const));
}
