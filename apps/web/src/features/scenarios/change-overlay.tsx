/**
 * "Änderungen zeigen" (Scenario design): the change overlay of the ref's comparison on a
 * diagram. The landscape has it; the process journey and the Stammdaten map reuse it (following
 * the Scenario design: the same toggle in the page header and the landscape's marks). The
 * capability map has none: no approved look marks a tile.
 */
import { useQuery } from "@tanstack/react-query";
import { useMatch } from "@tanstack/react-router";
import { EyeIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { Note } from "../editor/note";
import type { Compiled } from "../views/compiled";
import type { KeyedChanges } from "../views/use-view-graph";
import { comparisonProblem } from "./comparison-panel";
import { commitModelQuery, useComparison } from "./queries";

/** The toggle's search param of a page with a diagram (`?changes=true`). */
export interface ChangesSearch {
  readonly changes?: boolean;
}

/** A flag of the URL: `true` (as the router writes it) or the text "true". */
export function searchFlag(value: unknown): boolean {
  return value === true || value === "true";
}

/** Keeps a set `changes` flag and drops the rest (the parent route parses `compare`). */
export function parseChangesSearch(search: Record<string, unknown>): ChangesSearch {
  return searchFlag(search.changes) ? { changes: true } : {};
}

/** The direct comparison of the page shown (`compare` of `/r/$ref`), if any. */
export function useRefCompare(): string | undefined {
  return useMatch({ from: "/r/$ref", shouldThrow: false })?.search.compare;
}

/**
 * The comparison of `currentRef` (`useComparison`) and, while `on`, the overlay's `changes` for
 * `useViewGraph`: the diff with the compiled model of `from` (the branch point in `fork` mode,
 * never the base ref's current model) and its step order. The diff belongs to the head commit
 * compare saw; while the ref moves on, the plain graph shows (`changes` undefined).
 */
export function useChangeOverlay(
  currentRef: string,
  compiled: Compiled | undefined,
  compare: string | undefined,
  on: boolean,
) {
  const { comparison, query } = useComparison(currentRef, compare);
  const showChanges = comparison !== undefined && on;
  const baseModel = useQuery({
    ...commitModelQuery(query.data?.from ?? ""),
    enabled: showChanges && query.data !== undefined,
  });
  const changes = useMemo((): KeyedChanges | undefined => {
    const answer = query.data;
    if (!showChanges || answer === undefined || baseModel.data === undefined) return undefined;
    if (compiled?.commit !== answer.head.commit) return undefined;
    return {
      key: `${answer.from}..${answer.head.commit}`,
      changes: {
        diff: answer.diff,
        base: baseModel.data.model,
        stepSequences: baseModel.data.stepSequences,
      },
    };
  }, [showChanges, query.data, baseModel.data, compiled?.commit]);
  return { comparison, query, showChanges, changes };
}

/**
 * The page header's toggle (Scenario design): a secondary button with an eye icon; pressed it is
 * `accent-tint` / `accent`, 600. Only with a comparison.
 */
export function ShowChangesButton(props: {
  readonly pressed: boolean;
  readonly onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Button
      aria-pressed={props.pressed}
      onClick={props.onToggle}
      className={cn(props.pressed && "bg-accent-tint font-semibold text-accent")}
    >
      <EyeIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
      {t("scenarios.changes.show")}
    </Button>
  );
}

/** Why the comparison of the overlay did not load, under the page header (while it is on). */
export function ChangeOverlayProblem(props: {
  readonly overlay: ReturnType<typeof useChangeOverlay>;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const { comparison, query, showChanges } = props.overlay;
  if (!showChanges || !query.isError || comparison === undefined) return null;
  return <Note>{comparisonProblem(t, comparison, props.currentRef, query.error)}</Note>;
}
