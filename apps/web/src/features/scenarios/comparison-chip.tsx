import { useMatch, useNavigate } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { REF_KIND_LABELS, refDisplayKind, refDisplayName } from "../../lib/refs";
import { useComparison } from "./queries";
import type { Comparison } from "./scenarios";

/** The id of the side list, which the chip names in `aria-controls`. */
export const CHANGES_PANEL_ID = "comparison-changes";

/** The ref shown, as the chip starts: "Szenario", "Ist-Stand" for `main`, "Stand", "Commit". */
export function refKindWord(t: TFunction, ref: string): string {
  const kind = refDisplayKind(ref);
  if (kind === undefined) return refDisplayName(ref);
  return kind === "commit" ? t("shell.ref.commit") : t(REF_KIND_LABELS[kind]);
}

/**
 * The base as the chip names it (Scenario design): "main" for the branch point, "main (aktueller
 * Stand)" for `main`'s head, any other ref by its name (a commit id shortened).
 */
export function comparisonBase(t: TFunction, comparison: Comparison): string {
  if (comparison.mode === "fork") return comparison.base;
  return comparison.base === "main"
    ? t("scenarios.changes.mainHead")
    : refDisplayName(comparison.base);
}

/** What the top bar's chip shows and does; `undefined` without a comparison or its count. */
export interface ComparisonChipState {
  readonly label: string;
  readonly count: number;
  readonly open: boolean;
  readonly toggle: () => void;
}

/**
 * The chip of a compared ref (Scenario design): "Szenario · N Änderungen gegenüber main" on
 * every page of a scenario, or with a `compare` in the URL (every page at the ref keeps it)
 * the base it names ("… gegenüber snapshot/ist-2026-q3"; on `main` "Ist-Stand · …"). N is the
 * model/scales count plus drawing-only processes, each process once (`changeCount`). On the landscape it opens and closes the side list
 * (`changeList`); elsewhere it opens the landscape with the list and the same `compare`.
 */
export function useComparisonChip(currentRef: string): ComparisonChipState | undefined {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const atRef = useMatch({ from: "/r/$ref", shouldThrow: false });
  const landscape = useMatch({ from: "/r/$ref/landscape", shouldThrow: false });
  const compare = atRef?.search.compare;
  const { comparison, query } = useComparison(currentRef, compare);
  if (comparison === undefined || query.data === undefined) return undefined;
  const open = landscape?.search.changeList === true;
  return {
    count: query.data.changeCount,
    label: t("scenarios.changes.chip", {
      kind: refKindWord(t, currentRef),
      count: query.data.changeCount,
      base: comparisonBase(t, comparison),
    }),
    open,
    toggle: () =>
      void navigate({
        to: "/r/$ref/landscape",
        params: { ref: currentRef },
        search:
          landscape === undefined
            ? { ...(compare === undefined ? {} : { compare }), changeList: true }
            : { ...landscape.search, changeList: open ? undefined : true },
      }),
  };
}

/** The chip itself: the design's neutral `track` / `text-2` chip, a button (`aria-expanded`). */
export function ComparisonChip({ state }: { readonly state: ComparisonChipState }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-expanded={state.open}
      aria-label={state.label}
      title={state.label}
      aria-controls={state.open ? CHANGES_PANEL_ID : undefined}
      onClick={state.toggle}
      className="inline-flex min-h-6 min-w-0 cursor-pointer items-center whitespace-nowrap rounded bg-track px-2 py-[3px] text-left text-text-2 text-xs @max-[900px]:shrink-0 @max-[640px]:rounded-full"
    >
      <span className="truncate @max-[900px]:hidden">{state.label}</span>
      <span className="hidden @min-[640px]:@max-[900px]:inline">
        {t("views.badge.changes", { count: state.count })}
      </span>
      <span className="hidden @max-[640px]:inline">{state.count}</span>
    </button>
  );
}
