import { type ArchivedScenarioInfo, type RefInfo, ROUTES } from "@c4visual/api-contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDownIcon } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { ApiRequestError, callApi, refsQuery, useSession } from "../../lib/api";
import { refDisplayKind, refDisplayName } from "../../lib/refs";
import { ProblemNote } from "./create-ref-dialogs";
import { archivedScenariosQuery, refCreated } from "./queries";
import { canManageRefs, snapshotDate, type WriteProblem, writeProblem } from "./scenarios";

/** What an opened archive head is named by: the scenario, its generations, the date. */
export interface OpenedArchive {
  readonly name: string;
  /** The generations of `name` that hold this commit, ascending: "1" or "1, 2". */
  readonly generations: string;
  /** The newest of their archive dates; null when none is known (legacy archives). */
  readonly archivedAt: string | null;
}

/**
 * The archive a commit URL is the head of, from the private index, with every generation
 * of it at that commit (two generations of one head are the same content, the URL cannot tell
 * them apart). Only an unambiguous match is named: undefined when the archives at `commit` belong
 * to more than one scenario, or when `commit` is also the head of a live ref (`liveCommits`, e.g.
 * main's head that a scenario was archived at): the URL then stays named by its commit.
 */
export function openedArchive(
  commit: string,
  archives: readonly ArchivedScenarioInfo[],
  liveCommits: readonly string[],
): OpenedArchive | undefined {
  if (liveCommits.includes(commit)) return undefined;
  const same = archives
    .filter((archive) => archive.commit === commit)
    .sort((a, b) => a.generation - b.generation);
  const name = same[0]?.name;
  if (name === undefined || same.some((archive) => archive.name !== name)) return undefined;
  const dates = same.flatMap((archive) =>
    archive.archivedAt === null ? [] : [archive.archivedAt],
  );
  return {
    name,
    generations: same.map((archive) => archive.generation).join(", "),
    archivedAt: dates.sort().at(-1) ?? null,
  };
}

/**
 * The archive an opened commit URL shows, for Experts and admins, who may read the private index;
 * undefined for any other ref, role or commit, for an ambiguous one (`openedArchive`),
 * and while the index or the refs load or failed: the switcher and the tab then name the commit,
 * as before.
 */
export function useOpenedArchive(ref: string | undefined): OpenedArchive | undefined {
  const session = useSession();
  const commit = ref !== undefined && refDisplayKind(ref) === "commit";
  // Neither query for any other ref or role: a roleless page (interviews, Konto) reads no refs.
  const enabled = commit && canManageRefs(session.data?.role);
  const refs = useQuery({ ...refsQuery, enabled });
  const archives = useQuery({ ...archivedScenariosQuery, enabled });
  if (!commit || archives.data === undefined || refs.data === undefined) return undefined;
  return openedArchive(
    ref,
    archives.data.archives,
    refs.data.refs.map((live) => live.commit),
  );
}

/** An opened archive as one name: "scenario/erp-2027 · Archiv 2". */
export function useOpenedArchiveName(): (archive: OpenedArchive) => string {
  const { t } = useTranslation();
  return (archive) =>
    `${archive.name} · ${t("scenarios.archived.generation", { generation: archive.generations })}`;
}

/**
 * A ref as a page's text names it: an opened archive head by its scenario and generation
 * (`useOpenedArchive`), every other ref by `refDisplayName` (a commit by its short id).
 */
export function useRefName(ref: string): string {
  const archive = useOpenedArchive(ref);
  const archiveName = useOpenedArchiveName();
  return archive === undefined ? refDisplayName(ref) : archiveName(archive);
}

/** The Notes-authorized collapsed list: immutable open, original-name create-only restore. */
export function ArchivedScenarios(props: {
  readonly archives: readonly ArchivedScenarioInfo[];
  readonly loading: boolean;
  readonly failed: boolean;
  readonly onChoose: (ref: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [refused, setRefused] = useState<{ archive: string; problem: WriteProblem }>();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (archive: ArchivedScenarioInfo) =>
      callApi(ROUTES.restoreScenario, {
        params: { slug: archive.name.slice("scenario/".length) },
        body: { archiveRef: archive.archiveRef, expectedCommit: archive.commit },
      }),
  });
  const restore = async (archive: ArchivedScenarioInfo) => {
    if (mutation.isPending) return;
    setRefused(undefined);
    try {
      const ref: RefInfo = await mutation.mutateAsync(archive);
      await refCreated(queryClient, ref);
      props.onChoose(ref.name);
    } catch (error) {
      setRefused({ archive: archive.archiveRef, problem: writeProblem(error, "create") });
      if (
        error instanceof ApiRequestError &&
        (error.code === "ref_not_found" || error.code === "ref_changed")
      ) {
        void queryClient.invalidateQueries({ queryKey: archivedScenariosQuery.queryKey });
        void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      }
    }
  };
  if (props.loading)
    return (
      <p role="status" className="px-2.5 py-2 text-[13px] text-text-3">
        {t("scenarios.archived.loading")}
      </p>
    );
  if (props.failed)
    return (
      <p role="alert" className="px-2.5 py-2 text-[13px] text-text-3">
        {t("scenarios.archived.failed")}
      </p>
    );
  if (props.archives.length === 0) return null;
  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded((value) => !value)}
        className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px] text-text-3 hover:bg-surface-subtle"
      >
        <ChevronDownIcon aria-hidden="true" className={expanded ? "size-4" : "size-4 -rotate-90"} />
        {t("scenarios.archived.label", { count: props.archives.length })}
      </button>
      <div id={id} hidden={!expanded}>
        {props.archives.map((archive) => {
          const problem = refused?.archive === archive.archiveRef ? refused.problem : undefined;
          const name = { name: archive.name, generation: archive.generation };
          return (
            <div key={archive.archiveRef} className="rounded-lg px-2.5 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="min-h-9 min-w-0 flex-[1_1_220px] text-left text-[13px] text-text-3 hover:text-text"
                  aria-label={t("scenarios.archived.open", name)}
                  onClick={() => props.onChoose(archive.commit)}
                >
                  <span className="block break-all">
                    {archive.name} · {t("scenarios.archived.generation", name)}
                  </span>
                  <span className="block text-xs">
                    {archive.archivedAt === null ? (
                      t("scenarios.archived.dateUnknown")
                    ) : (
                      <time dateTime={archive.archivedAt}>
                        {snapshotDate(archive.archivedAt, i18n.language)}
                      </time>
                    )}
                  </span>
                </button>
                <Button
                  className="min-h-9 px-2.5"
                  disabled={mutation.isPending}
                  aria-label={t("scenarios.archived.restoreLabel", name)}
                  onClick={() => void restore(archive)}
                >
                  {t(
                    mutation.isPending && mutation.variables?.archiveRef === archive.archiveRef
                      ? "scenarios.archived.restoring"
                      : "scenarios.archived.restore",
                  )}
                </Button>
              </div>
              {problem !== undefined && (
                <ProblemNote>
                  {problem.kind === "taken"
                    ? t("scenarios.archived.nameTaken")
                    : t(`scenarios.errors.${problem.kind === "note" ? problem.key : "failed"}`, {
                        ref: archive.name,
                      })}
                </ProblemNote>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
