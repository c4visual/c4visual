/**
 * Accepting several proposals of one Word import in one go (#564, ADR-0023 update 2026-12-27), in the list filtered by that
 * import: marks on the proposals that hold nothing but documents, one confirmation, and what became of each. In
 * Expert mode, for Experts and admins, like „Übernehmen“ on a review page.
 */
import {
  type ApiError,
  InvalidChangesDetails,
  MixedImportProposalDetails,
  type ProposalListItem,
  ROUTES,
  roleAllows,
} from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import {
  ApiRequestError,
  callApi,
  isOutcomeUnknown,
  refQueryKey,
  refsQuery,
  useSession,
} from "../../lib/api";
import { signedInNow } from "../../lib/auth";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { notApproved } from "./document-review";
import { TakenOverNote } from "./proposal-action-dialogs";
import { IMPORT_MARKS, PROPOSALS_QUERY_KEY } from "./queries";

export interface ImportMarks {
  /** The proposals that can be marked. */
  readonly offers: readonly ProposalListItem[];
  readonly marked: ReadonlySet<number>;
  /** Marked, and changed since: they are not taken along until somebody marks them again (#1046). */
  readonly moved: readonly ProposalListItem[];
  readonly mark: (numbers: readonly number[], on: boolean) => void;
  readonly pending: { readonly done: number; readonly count: number } | undefined;
}

interface Refused {
  readonly number: number;
  readonly target: string;
  readonly error: ApiError;
}

/** What became of the last run. */
export interface ImportMergeOutcome {
  readonly merged: number;
  readonly refused: readonly Refused[];
  /** Why not all were handled: the request itself failed. */
  readonly broken?: "network" | "forbidden" | "unknown" | "failed" | "otherPerson" | undefined;
}

/** What is known of one import while the page of the browser is open. */
interface Kept {
  /** By number, with the head the list showed at the mark. */
  readonly chosen: ReadonlyMap<number, string>;
  /** A run that is under way: nothing is marked and no other one begins until it has ended. */
  readonly pending?: ImportMarks["pending"];
  /** Which run that is. A symbol: the cache copies plain objects. */
  readonly run?: symbol | undefined;
  /** What became of the last run. */
  readonly outcome?: ImportMergeOutcome | undefined;
}
const NOTHING: Kept = { chosen: new Map() };

/** One import as one person has it: whoever signs in after them, also in another tab, sees nothing of it. */
type Place = readonly [person: string, wordImport: string];
const keyOf = (place: Place) => [...IMPORT_MARKS, ...place];
const keptOf = (client: QueryClient, place: Place) =>
  client.getQueryData<Kept>(keyOf(place)) ?? NOTHING;

/**
 * Changes what is kept of one import. It outlives the list: the note on a proposal that has moved on sends people to its page, and
 * they come back to the marks of the others, or to a run that has gone on meanwhile (#1046).
 */
const keep = (client: QueryClient, place: Place, change: (kept: Kept) => Partial<Kept>) =>
  client.setQueryData<Kept>(keyOf(place), (kept = NOTHING) => ({ ...kept, ...change(kept) }));

/**
 * What is kept of one import. Not by `useQuery`, which hears of a change a tick later: by then React has set the box that was
 * clicked back to its old value.
 */
function useKept(client: QueryClient, place: Place): Kept {
  return useSyncExternalStore(
    useCallback(
      (changed: () => void) =>
        client.getQueryCache().subscribe(({ query }) => {
          if (query.queryKey[0] === IMPORT_MARKS[0]) changed();
        }),
      [client],
    ),
    () => keptOf(client, place),
  );
}

export function useImportMerge(
  wordImport: string | undefined,
  proposals: readonly ProposalListItem[],
) {
  const queryClient = useQueryClient();
  const { audience } = useAudience();
  const session = useSession().data;
  const role = session?.role;
  const place: Place = [session?.user.id ?? "", wordImport ?? ""];
  const { chosen, pending, outcome } = useKept(queryClient, place);
  const may =
    audience === "expert" && role != null && roleAllows(ROUTES.mergeImportProposals.role, role);
  const offers = useMemo(
    () =>
      may && wordImport !== undefined
        ? proposals.filter((item) => item.documentsOnly === true && item.import === wordImport)
        : [],
    [may, wordImport, proposals],
  );
  // One that was closed meanwhile, or is of another import, is not marked any more.
  const marked = useMemo(
    () =>
      new Set(
        offers
          .filter(({ number, head }) => chosen.get(number) === head)
          .map(({ number }) => number),
      ),
    [offers, chosen],
  );
  // Also one that holds more than documents by now, and has no mark any more.
  const moved = useMemo(
    () =>
      proposals.filter(
        ({ number, head, status, import: of }) =>
          may && status === "open" && of === wordImport && (chosen.get(number) ?? head) !== head,
      ),
    [may, wordImport, proposals, chosen],
  );
  const mark = (numbers: readonly number[], on: boolean) => {
    if (wordImport === undefined) return;
    keep(queryClient, place, (kept) => {
      if (kept.pending !== undefined) return {};
      const next = new Map(kept.chosen);
      for (const { number, head } of offers)
        if (numbers.includes(number)) {
          if (on) next.set(number, head);
          else next.delete(number);
        }
      return { chosen: next };
    });
  };
  /** Whoever has read that some have moved on needs their marks no more; one that has no box has no other way. */
  const forgetMoved = () => {
    if (wordImport === undefined) return;
    keep(queryClient, place, (kept) => {
      const next = new Map(kept.chosen);
      for (const { number } of moved) next.delete(number);
      return { chosen: next };
    });
  };

  const run = async () => {
    const [person] = place;
    if (wordImport === undefined || person === "") return;
    if (keptOf(queryClient, place).pending !== undefined) return;
    /** Whether what is kept is still this run's: a sign-out on this page drops it, also when the same person comes back. */
    const run = Symbol("run");
    const isKept = () => keptOf(queryClient, place).run === run;
    const goOn = (done: number, more: Partial<Kept> = {}) =>
      keep(queryClient, place, () => ({ ...more, pending: { done, count: items.length } }));
    // In the order they were made, as the import lists them.
    const items = offers
      .filter(({ number }) => marked.has(number))
      .sort((a, b) => a.number - b.number);
    const targets = new Map(items.map(({ number, target }) => [number, target]));
    let left = items.map(({ number, head }) => ({ number, expectedHead: head }));
    let merged = 0;
    let broken: ImportMergeOutcome["broken"];
    const refused: Refused[] = [];
    goOn(0, { run, outcome: undefined });
    try {
      while (left.length > 0) {
        // A request goes out with the session of now, also one that began in another tab: that person has confirmed nothing.
        const now = await signedInNow(queryClient).catch(() => undefined);
        // Nothing of the rest was sent. With nobody signed in the page opens the sign-in by itself.
        if (now === undefined) broken = "network";
        else if (now?.user.id !== person) broken = now === null ? "failed" : "otherPerson";
        if (broken !== undefined || !isKept()) break;
        const answer = await callApi(ROUTES.mergeImportProposals, {
          body: { import: wordImport, proposals: left },
        });
        merged += answer.merged.length;
        for (const { number, error } of answer.refused) {
          refused.push({ number, error, target: targets.get(number) ?? "" });
        }
        const waiting = new Set(answer.waiting);
        if (waiting.size >= left.length) throw new Error("the merges do not get on");
        left = left.filter(({ number }) => waiting.has(number));
        if (isKept()) goOn(items.length - left.length);
      }
    } catch (error) {
      const code = error instanceof ApiRequestError ? error.code : undefined;
      broken = isOutcomeUnknown(error)
        ? "unknown"
        : code === "network_error"
          ? "network"
          : code === "forbidden"
            ? "forbidden"
            : "failed";
    }
    if (isKept()) {
      keep(queryClient, place, (kept) => {
        const next = new Map(kept.chosen);
        for (const { number } of items) next.delete(number);
        for (const { number, expectedHead } of left) next.set(number, expectedHead);
        const outcome = { merged, refused, broken };
        return { chosen: next, pending: undefined, run: undefined, outcome };
      });
    }
    // Also for another person: their list may be older than the last answer.
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: refsQuery.queryKey }),
      ...[...new Set(targets.values())].map((target) =>
        queryClient.invalidateQueries({ queryKey: refQueryKey(target) }),
      ),
    ]);
  };

  return {
    offered: offers.length > 0 || moved.length > 0 || pending !== undefined,
    offers,
    marked,
    moved,
    mark,
    forgetMoved,
    pending,
    run,
    target: offers[0]?.target ?? "",
    /** The departments of the marked ones whose texts will read „Übernommen von …“ (ADR-0049 §7). */
    takenOver: [
      ...new Set(
        offers
          .filter(({ number }) => marked.has(number))
          .flatMap(({ approval, departments }) => notApproved(approval, departments)),
      ),
    ].sort(),
    result: outcome,
    /** Those of the result that are still open; one that somebody has accepted or declined since is settled. */
    refused: (outcome?.refused ?? []).filter(
      ({ number, error }) =>
        error.code === "proposal_not_open" ||
        (proposals.find((one) => one.number === number)?.status ?? "open") === "open",
    ),
    hideResult: () => {
      keep(queryClient, place, () => ({ outcome: undefined }));
    },
  };
}

export function MarkAll({ marks }: { readonly marks: ImportMarks }) {
  const { t } = useTranslation();
  const { offers, marked } = marks;
  const all = offers.length > 0 && marked.size === offers.length;
  return (
    <input
      type="checkbox"
      className="size-4 accent-accent-fill"
      aria-label={t("proposals.import.all")}
      checked={all}
      disabled={marks.pending !== undefined || offers.length === 0}
      ref={(box) => {
        if (box !== null) box.indeterminate = !all && marked.size > 0;
      }}
      onChange={() =>
        marks.mark(
          offers.map(({ number }) => number),
          !all,
        )
      }
    />
  );
}

/** Nothing for a proposal that is closed or holds more than documents. */
export function MarkOne(props: {
  readonly marks: ImportMarks;
  readonly proposal: ProposalListItem;
}) {
  const { t } = useTranslation();
  const { marks } = props;
  const { number } = props.proposal;
  if (!marks.offers.some((offer) => offer.number === number)) return null;
  return (
    <input
      type="checkbox"
      className="size-4 accent-accent-fill"
      aria-label={t("proposals.import.mark", { number })}
      checked={marks.marked.has(number)}
      disabled={marks.pending !== undefined}
      onChange={(event) => marks.mark([number], event.currentTarget.checked)}
    />
  );
}

/** How many are marked, the button that accepts them, and its one confirmation. */
export function ImportMergeBar(props: {
  readonly merge: ReturnType<typeof useImportMerge>;
  readonly departmentName: (key: OrgKey) => string;
}) {
  const { merge } = props;
  const { t } = useTranslation();
  const { locale } = useLocale();
  const [asking, setAsking] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const place = useRef<HTMLSpanElement>(null);
  const take = useRef<HTMLButtonElement>(null);
  const [forgotten, setForgotten] = useState(0);
  // The button that was pressed is gone with the note.
  useEffect(() => {
    if (forgotten > 0) (take.current ?? place.current)?.focus();
  }, [forgotten]);
  const count = merge.marked.size;
  // Nothing is left to ask about, and marking one again is no click on the button.
  if (asking && count === 0) setAsking(false);
  if (merge.pending !== undefined) {
    return (
      <span role="status" className="text-[13px] text-text-2">
        {t("proposals.import.pending", { ...merge.pending })}
      </span>
    );
  }
  const moved =
    merge.moved.length > 0 &&
    t("proposals.import.moved", {
      count: merge.moved.length,
      numbers: new Intl.ListFormat(locale).format(merge.moved.map(({ number }) => `#${number}`)),
    });
  return (
    <>
      {/* There from the start, or its text is not read out. On a line of its own below the buttons. */}
      <div
        className={cn(
          "flex flex-wrap items-center gap-3",
          moved ? "order-last basis-full" : "sr-only",
        )}
      >
        <span
          ref={moved ? place : undefined}
          role="status"
          tabIndex={-1}
          className="text-[13px] text-warning-text outline-none"
        >
          {moved}
        </span>
        {moved && (
          <Button
            onClick={() => {
              merge.forgetMoved();
              setForgotten(forgotten + 1);
            }}
          >
            {t("proposals.import.understood")}
          </Button>
        )}
      </div>
      {count === 0 ? (
        <span
          ref={moved ? undefined : place}
          tabIndex={-1}
          className="text-[13px] text-text-3 outline-none"
        >
          {t("proposals.import.none")}
        </span>
      ) : (
        <Button ref={take} variant="primary" onClick={() => setAsking(true)}>
          {t("proposals.import.take", { count })}
        </Button>
      )}
      <Dialog open={asking && count > 0} onOpenChange={setAsking}>
        <DialogContent
          className="w-[520px]"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancel.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            // The button that opened it is gone with the last mark.
            if (count > 0) return;
            event.preventDefault();
            place.current?.focus();
          }}
        >
          <div className="border-border border-b px-[18px] py-3.5">
            <DialogTitle>
              {t("proposals.import.dialogTitle", { count, target: merge.target })}
            </DialogTitle>
            <DialogDescription className="mt-1">
              {t("proposals.import.dialogText")}
              <span role="status" className={cn("block text-warning-text", moved && "mt-2")}>
                {moved}
              </span>
            </DialogDescription>
          </div>
          {merge.takenOver.length > 0 && (
            <div className="px-[18px] py-4">
              <TakenOverNote departments={merge.takenOver.map(props.departmentName)} />
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
            <Button ref={cancel} onClick={() => setAsking(false)}>
              {t("proposals.import.cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setAsking(false);
                void merge.run();
              }}
            >
              {t("proposals.import.confirm")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

const REASONS = {
  proposal_changed: "proposals.import.reason.changed",
  proposal_not_open: "proposals.import.reason.closed",
  proposal_not_found: "proposals.import.reason.closed",
  merge_conflict: "proposals.import.reason.conflict",
  compile_errors: "proposals.import.reason.errors",
  ref_changed: "proposals.import.reason.targetChanged",
  ref_not_found: "proposals.import.reason.targetGone",
  forbidden: "proposals.import.reason.forbidden",
} as const;

function reasonOf({ code, details }: ApiError) {
  if (code === "conflict" && MixedImportProposalDetails.safeParse(details).success) {
    return "proposals.import.reason.mixed";
  }
  if (code === "invalid_changes") {
    const parsed = InvalidChangesDetails.safeParse(details);
    return parsed.success && parsed.data.reason === "no-changes"
      ? "proposals.import.reason.nothing"
      : "proposals.import.reason.failed";
  }
  return code in REASONS ? REASONS[code as keyof typeof REASONS] : "proposals.import.reason.failed";
}

/** How many were accepted, and which stayed open and why. */
export function ImportMergeResult(props: {
  readonly merge: Pick<ReturnType<typeof useImportMerge>, "result" | "refused" | "hideResult">;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const { result, refused, hideResult } = props.merge;
  // Nothing was accepted, and what stayed open is settled by now.
  const isOver = result?.merged === 0 && result.broken === undefined && refused.length === 0;
  const place = useRef<HTMLDivElement>(null);
  const last = useRef(result);
  // The button that was pressed is gone: whoever works with the keyboard goes on from the result. Not from one that was there before
  // the page was opened.
  useEffect(() => {
    if (result !== undefined && result !== last.current) place.current?.focus();
    last.current = result;
  }, [result]);
  return (
    <div ref={place} role="status" tabIndex={-1} className="outline-none">
      {result !== undefined && !isOver && (
        <div className="flex flex-col gap-2 border-border border-b px-4 py-3 text-[13px] leading-[19px]">
          {/* Without an answer the number is not known. */}
          {(result.broken === undefined || result.merged > 0) && (
            <p className="font-semibold">{t("proposals.import.done", { count: result.merged })}</p>
          )}
          {result.broken !== undefined && <p>{t(`proposals.import.${result.broken}`)}</p>}
          {refused.length > 0 && (
            <>
              <p>{t("proposals.import.refused")}</p>
              <ul className="flex list-disc flex-col gap-1 pl-5">
                {refused.map(({ number, target, error }) => (
                  <li key={number}>
                    <Link
                      to="/r/$ref/review/proposals/$number"
                      params={{ ref: props.currentRef, number: String(number) }}
                      className="font-semibold text-accent"
                    >
                      #{number}
                    </Link>{" "}
                    {t(reasonOf(error), { target })}
                  </li>
                ))}
              </ul>
            </>
          )}
          <Button
            className="self-start"
            onClick={() => {
              hideResult();
              place.current?.focus();
            }}
          >
            {t("proposals.import.hide")}
          </Button>
        </div>
      )}
    </div>
  );
}
