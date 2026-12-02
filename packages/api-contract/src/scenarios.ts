import { z } from "zod";
import { FILE_CHANGES_MAX } from "./changes";
import { CommitId, IsoDateTime, RefName, RefSlug, refKind } from "./primitives";
import { ConflictResolution, RefreshConflicts, RefreshVerdict } from "./proposal-refresh";

// Scenario management (ADR-0004, ADR-0008): Experts and admins start a Soll scenario
// `scenario/<slug>` from `main`, another scenario or a snapshot, archive one, and
// (ADR-0023 update 2026-11-12) refresh one from `main` with a merge commit, without git.

/** A scenario branch's name, `scenario/<slug>`. */
export const ScenarioName = RefName.refine(
  (value) => refKind(value) === "scenario",
  "Expected scenario/<slug>",
);

/**
 * Where a new scenario starts: `main`, a scenario `scenario/<slug>` or a snapshot
 * `snapshot/<slug>` (its tagged commit). Proposal refs and commit ids are not sources.
 */
export const ScenarioSource = RefName.refine((value) => {
  const kind = refKind(value);
  return kind === "main" || kind === "scenario" || kind === "snapshot";
}, "A scenario starts from main, a scenario or a snapshot");

export type ScenarioSource = z.infer<typeof ScenarioSource>;

/**
 * Body of `POST /api/v1/scenarios` (`createScenario`): creates `scenario/<name>` at the commit
 * `from` points to. The answer is the new ref's `RefInfo`, as `GET /api/v1/refs` lists it.
 */
export const CreateScenarioRequest = z.strictObject({
  /** The slug (`erp-2027`, `RefSlug`); the new ref is `scenario/<name>`. */
  name: RefSlug,
  from: ScenarioSource,
});

export type CreateScenarioRequest = z.infer<typeof CreateScenarioRequest>;

/** Path of `POST /api/v1/scenarios/:slug/archive`: the scenario's slug (`erp-2027`). */
export const ScenarioParams = z.strictObject({
  slug: RefSlug,
});

export type ScenarioParams = z.infer<typeof ScenarioParams>;

/** The namespace of archived scenarios' heads: `refs/archive/scenario/`. */
export const SCENARIO_ARCHIVE_PREFIX = "refs/archive/scenario/";

/**
 * Where an archived scenario's head is kept (ADR-0004 update 2026-11-11 and its clarification of
 * 2026-11-12): the first archive of a slug is `refs/archive/scenario/<slug>`
 * (`erp-2027` → `refs/archive/scenario/erp-2027`), the n-th one (n ≥ 2, the slug re-created and
 * archived again) `refs/archive/scenario/<slug>.<n>` (`erp-2027.2`). A slug never contains a dot,
 * so the names never collide. Never listed in `GET /api/v1/refs`, never advertised to a clone; the
 * commits stay in the repository.
 */
export function scenarioArchiveRef(slug: RefSlug, generation = 1): string {
  if (!Number.isSafeInteger(generation) || generation < 1) {
    throw new RangeError(`Invalid archive generation ${generation}`);
  }
  const suffix = generation === 1 ? "" : `.${generation}`;
  return `${SCENARIO_ARCHIVE_PREFIX}${slug}${suffix}`;
}

/** The generation suffix of a repeated archive: n ≥ 2, written without leading zeros. */
const GENERATION = /^[1-9][0-9]*$/;

/**
 * The slug and generation of a scenario's archive ref ({@link scenarioArchiveRef}), or `null`
 * for any other ref: `refs/archive/scenario/erp-2027` → `{ slug: "erp-2027", generation: 1 }`,
 * `refs/archive/scenario/erp-2027.2` → `{ slug: "erp-2027", generation: 2 }`.
 */
export function parseScenarioArchiveRef(
  ref: string,
): { readonly slug: RefSlug; readonly generation: number } | null {
  if (!ref.startsWith(SCENARIO_ARCHIVE_PREFIX)) return null;
  const name = ref.slice(SCENARIO_ARCHIVE_PREFIX.length);
  const dot = name.indexOf(".");
  const slug = dot === -1 ? name : name.slice(0, dot);
  if (!RefSlug.safeParse(slug).success) return null;
  if (dot === -1) return { slug, generation: 1 };
  const written = name.slice(dot + 1);
  if (!GENERATION.test(written)) return null;
  const generation = Number(written);
  return generation >= 2 && Number.isSafeInteger(generation) ? { slug, generation } : null;
}

/**
 * A scenario's archive ref, `refs/archive/scenario/<slug>` or `refs/archive/scenario/<slug>.<n>`
 * (n ≥ 2; {@link scenarioArchiveRef}).
 */
export const ScenarioArchiveRef = z
  .string()
  .refine(
    (value) => parseScenarioArchiveRef(value) !== null,
    "Expected refs/archive/scenario/<slug> or refs/archive/scenario/<slug>.<n>",
  );

/**
 * Answer of `POST /api/v1/scenarios/:slug/archive` (`archiveScenario`): the branch `name` is gone,
 * its head `commit` is kept under `archiveRef`.
 */
export const ArchivedScenario = z.strictObject({
  /** The archived branch, `scenario/<slug>`. */
  name: ScenarioName,
  archiveRef: ScenarioArchiveRef,
  /** The scenario's head when it was archived, which `archiveRef` now holds. */
  commit: CommitId,
});

export type ArchivedScenario = z.infer<typeof ArchivedScenario>;

/** Private Expert/admin archive index; legacy direct commits have no recorded archive date. */
export const ArchivedScenarioInfo = ArchivedScenario.extend({
  generation: z.number().int().positive(),
  archivedAt: IsoDateTime.nullable(),
}).refine((value) => {
  const parsed = parseScenarioArchiveRef(value.archiveRef);
  return (
    parsed?.slug === value.name.slice("scenario/".length) && parsed.generation === value.generation
  );
}, "Archive name/generation does not match its ref");
export type ArchivedScenarioInfo = z.infer<typeof ArchivedScenarioInfo>;
export const ArchivedScenariosResponse = z.strictObject({
  archives: z.array(ArchivedScenarioInfo),
});
export type ArchivedScenariosResponse = z.infer<typeof ArchivedScenariosResponse>;

/** Restore this retained generation under its original name, never replacing an existing branch. */
export const RestoreScenarioRequest = z.strictObject({
  archiveRef: ScenarioArchiveRef,
  expectedCommit: CommitId,
});
export type RestoreScenarioRequest = z.infer<typeof RestoreScenarioRequest>;

/**
 * `details` of the 409 `proposal_open` an archive gets while open proposals target the scenario:
 * the scenario and their numbers, ascending. They are merged, declined or withdrawn first.
 */
export const ScenarioProposalsOpenDetails = z.strictObject({
  ref: RefName,
  proposals: z.array(z.number().int().positive()).min(1),
});

export type ScenarioProposalsOpenDetails = z.infer<typeof ScenarioProposalsOpenDetails>;

/**
 * `details` of the 409 `ref_busy` an archive gets when a git push that registers proposals for the
 * scenario holds it longer than the archive waits: the scenario and the seconds after
 * which a retry is worth it. Nothing was archived.
 */
export const ScenarioBusyDetails = z.strictObject({
  ref: RefName,
  retryAfterSeconds: z.number().int().positive(),
});

export type ScenarioBusyDetails = z.infer<typeof ScenarioBusyDetails>;

/**
 * Where a scenario is refreshed from (`from` of the refresh, its preview and its conflicts):
 * `main` (the default, "Aus main aktualisieren") or another scenario `scenario/<slug>`
 * (ADR-0023 update 2026-11-14). Snapshots, proposals and commit ids are no source. A scenario named
 * as its own source holds itself already (`invalid_changes` `up-to-date`).
 */
export const ScenarioRefreshSource = RefName.refine((value) => {
  const kind = refKind(value);
  return kind === "main" || kind === "scenario";
}, "A scenario is refreshed from main or another scenario");

export type ScenarioRefreshSource = z.infer<typeof ScenarioRefreshSource>;

/**
 * Query of `GET /api/v1/scenarios/:slug/refresh`: the source the conflicts are read against
 * (`main` when absent).
 */
export const ScenarioRefreshQuery = z.strictObject({
  from: ScenarioRefreshSource.optional(),
});

export type ScenarioRefreshQuery = z.infer<typeof ScenarioRefreshQuery>;

/**
 * Body of `POST /api/v1/scenarios/:slug/refresh` ("Aus main aktualisieren", ADR-0023
 * update 2026-11-12; another scenario as the source, ADR-0023 update 2026-11-14): the
 * source `from` (`main` when absent, or another scenario), the heads the Expert saw, the
 * scenario's (`expectedHead`) and the source's (`expectedMainHead`: the name stays from the refresh from `main`, the
 * head is `from`'s), compare-and-swap on both (`ref_changed`; nothing retries), and for a merge
 * with conflicts one resolution per conflicted path. A resolution's `take: "proposal"` keeps the
 * scenario's side, `take: "target"` takes the source's (`ConflictResolution`, the proposal
 * refresh's shape: the refreshed branch is `ours`). Without `resolutions` a conflicted refresh is
 * `merge_conflict`.
 */
export const RefreshScenarioRequest = z.strictObject({
  from: ScenarioRefreshSource.optional(),
  expectedHead: CommitId,
  expectedMainHead: CommitId,
  resolutions: z.array(ConflictResolution).max(FILE_CHANGES_MAX).min(1).optional(),
});

export type RefreshScenarioRequest = z.infer<typeof RefreshScenarioRequest>;

/**
 * Body of `POST /api/v1/scenarios/:slug/refresh/preview`: what the refresh would send. The preview
 * runs the refresh's checks and its gate on the same merge and writes nothing.
 */
export const PreviewScenarioRefreshRequest = RefreshScenarioRequest;

export type PreviewScenarioRefreshRequest = z.infer<typeof PreviewScenarioRefreshRequest>;

/**
 * Answer of `POST /api/v1/scenarios/:slug/refresh`: the scenario, its new head (the merge commit,
 * parents [the scenario head, the source's head], origin `merge`) and the source head it brought
 * in (`main`'s, or another scenario's).
 */
export const RefreshedScenario = z.strictObject({
  name: ScenarioName,
  /** The merge commit on `scenario/<slug>`: its new head. */
  commit: CommitId,
  /** The source's head the merge brought in (its second parent): `main`'s by default. */
  mainHead: CommitId,
});

export type RefreshedScenario = z.infer<typeof RefreshedScenario>;

/**
 * Answer of `GET /api/v1/scenarios/:slug/refresh`: what refreshing the scenario from the source's
 * current head (`from`: `main` by default, or another scenario) would conflict on, for the
 * resolution dialog (`RefreshConflicts` with the scenario's name). `head` is the scenario head,
 * `targetHead` the source's head: the heads a refresh then names (`expectedHead`,
 * `expectedMainHead`). In each conflict `proposal` is the scenario's text ("Fassung des
 * Szenarios"), `target` the source's ("Fassung aus main"); `proposalOnly` lists the files only the
 * scenario changed, `targetOnly` those only the source changed.
 */
export const ScenarioConflicts = z.object({
  name: ScenarioName,
  ...RefreshConflicts.shape,
});

export type ScenarioConflicts = z.infer<typeof ScenarioConflicts>;

/**
 * Answer of `POST /api/v1/scenarios/:slug/refresh/preview`: the gate's verdict on the merge result
 * before anything is sent (`RefreshVerdict` with the scenario's name; ADR-0021 update 2026-11-12
 * "scenario refresh": an error blocks only when new against the scenario head and the source's
 * head, `main`'s or another scenario's).
 * The findings are the delta against the scenario head.
 */
export const ScenarioRefreshPreview = z.object({
  name: ScenarioName,
  ...RefreshVerdict.shape,
});

export type ScenarioRefreshPreview = z.infer<typeof ScenarioRefreshPreview>;
