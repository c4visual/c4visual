/**
 * What a form starts from and what is there by now (#1047). A form shows the values from its opening, the server plans its preview on the newest state: what a colleague changed in between
 * would be taken back without a word. So the operations are made against the state the preview was planned on, and the form names what somebody else has changed there (`SinceNote`).
 */
import { ROUTES } from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { callApi } from "../../lib/api";
import { type Compiled, compiledQuery } from "../views/compiled";
import { type EditProblem, editProblem } from "./errors";
import type { EditContext, EditPreviewState } from "./use-edit";

/** The state a form compares with: a commit and its model. */
export type EditBase = Pick<Compiled, "commit" | "model">;

/** So often the newest state may move on while it is compared; then a person says whether to go on. */
export const MOST_ROUNDS = 3;

export interface Newest {
  /** What the form was opened with; it never moves. */
  readonly opened: EditBase;
  /** The state the last preview was planned on. */
  readonly now: EditBase;
  readonly rounds: number;
  /**
   * Another one for each save that was refused because the ref had moved: the note gets the focus, and the buttons wait a moment. Over with the first thing the person
   * does in the form (`typed`): a note that comes later is no answer to that save any more.
   */
  readonly refusal: object | undefined;
  readonly meet: (now: EditBase) => void;
  readonly settled: () => void;
  readonly refused: () => void;
  readonly typed: () => void;
}

export function useNewest(compiled: EditBase): Newest {
  const [opened] = useState<EditBase>(compiled);
  const [at, setAt] = useState({ now: opened, rounds: 0 });
  const [refusal, setRefusal] = useState<object>();
  const meet = useCallback(
    (now: EditBase) => setAt(({ rounds }) => ({ now, rounds: rounds + 1 })),
    [],
  );
  const settled = useCallback(
    () => setAt((was) => (was.rounds === 0 ? was : { ...was, rounds: 0 })),
    [],
  );
  const refused = useCallback(() => setRefusal({}), []);
  const typed = useCallback(() => setRefusal(undefined), []);
  return useMemo(
    () => ({ opened, ...at, refusal, meet, settled, refused, typed }),
    [opened, at, refusal, meet, settled, refused, typed],
  );
}

/**
 * The state of a preview once it was planned on the same commit as `newest.now`. One planned on another commit has that loaded and taken over (`meet`), so the form makes its operations
 * anew; `pending` until both are the same. A plan that was refused is held against the newest state first: what is gone there may be what the form wanted to take away.
 */
export function useCompared(
  newest: Newest | undefined,
  input: {
    readonly ref: string;
    readonly operations: string;
    readonly preview: EditPreviewState;
    readonly context: EditContext;
  },
): { readonly state: EditPreviewState; readonly retry: (() => void) | undefined } {
  const { ref, preview, context } = input;
  const planned = preview.status === "ready" ? preview.preview.baseCommit : undefined;
  const isRefused =
    newest !== undefined && preview.status === "failed" && preview.problem.invalid !== undefined;
  const head = useQuery({
    // Asked for each refused plan, and never kept: only the server knows where the ref is.
    queryKey: ["edit-head", ref, newest?.now.commit, input.operations],
    queryFn: async ({ signal }) => {
      const { refs } = await callApi(ROUTES.refs, { signal });
      return refs.find(({ name }) => name === ref)?.commit ?? null;
    },
    enabled: isRefused,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });
  const target = isRefused ? (head.data ?? undefined) : planned;
  const isApart = newest !== undefined && target !== undefined && target !== newest.now.commit;
  const isTooOften = isApart && newest.rounds >= MOST_ROUNDS;
  const other = useQuery({
    ...compiledQuery(target ?? ""),
    // A commit never changes.
    staleTime: Number.POSITIVE_INFINITY,
    enabled: isApart && !isTooOften,
  });
  const { data } = other;
  const isAsking = isRefused && head.data === undefined;
  useEffect(() => {
    if (newest === undefined) return;
    if (isApart && !isTooOften && data !== undefined)
      newest.meet({ commit: target, model: data.model });
    else if (!isApart && !isAsking && preview.status !== "pending") newest.settled();
  }, [newest, target, isApart, isTooOften, isAsking, data, preview.status]);

  const failed = (problem: EditProblem): EditPreviewState => ({
    status: "failed",
    operations: "operations" in preview ? preview.operations : [],
    problem,
  });
  if (newest === undefined || (!isApart && !isAsking)) return { state: preview, retry: undefined };
  if (isTooOften)
    return {
      state: failed({ key: "edit.errors.refMoves", params: { ref }, fields: [], retry: true }),
      retry: newest.settled,
    };
  const unread = head.isError ? head : other.isError ? other : undefined;
  if (unread === undefined) return { state: { status: "pending" }, retry: undefined };
  // Never a save without the comparison.
  const problem = editProblem(unread.error, { ...context, ref, operations: [] });
  return { state: failed({ ...problem, retry: true }), retry: () => void unread.refetch() };
}
