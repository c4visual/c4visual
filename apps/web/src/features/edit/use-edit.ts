/**
 * The one path of every guided form from its state to a previewed, submitted change (ADR-0022
 * "Preview, re-plan, submit"): `useEditPreview` checks the form's operations against
 * `EditOperationSchema` and plans them with `previewEdits` shortly after each change (no button),
 * `useEditSubmit` sends the previewed operations as an operation proposal, commits them with the
 * preview's `planHash`, or adds them to the proposal at the ref (`commitToProposal`).
 * Both map failures with `editProblem`; a `ref_changed` answer puts the new preview in place of
 * the old one, so the form shows what would be committed now.
 */
import {
  type CreateOperationsProposalRequest,
  EditableRef,
  type EditPreview,
  type FileChanges,
  type ProposalSummary,
  ROUTES,
  WritableRef,
} from "@c4visual/api-contract";
import type { EditOperation } from "@c4visual/model";
import {
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { callApi, refQueryKey, refsQuery, sessionQuery } from "../../lib/api";
import { proposalNumberAt } from "../editor/save";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { type EditProblem, type EditProblemContext, editProblem, replansPreview } from "./errors";
import { checkOperations, type EditFieldIssue } from "./operations";
import {
  appendOperationsRequest,
  commitEditsRequest,
  type EditSubmitted,
  operationsProposalRequest,
} from "./submit";

/** How long the input rests before the preview is computed ("shortly after each change"). */
export const EDIT_PREVIEW_DELAY_MS = 300;

/** Prefix of the edit previews of a ref. Not under `refQueryKey`: a commit there must not re-plan. */
export function editPreviewsKey(ref: string) {
  return ["edit-preview", ref] as const;
}

/**
 * The preview of `operations` at `ref`, with the files that come with them (`extraChanges`).
 * Keys hash structurally, so field order does not matter.
 */
export function editPreviewKey(
  ref: string,
  operations: readonly EditOperation[],
  extraChanges?: FileChanges,
) {
  return extraChanges === undefined
    ? ([...editPreviewsKey(ref), operations] as const)
    : ([...editPreviewsKey(ref), operations, extraChanges] as const);
}

/**
 * `previewEdits` of the operations (with `extraChanges`, the template of "Neuer Prozess") on
 * the ref's head. Fresh until the input or the ref changes: a re-plan on a moved head
 * happens at submit (`commitEdits` answers `ref_changed` with it).
 */
export function editPreviewQuery(
  ref: EditableRef,
  operations: readonly EditOperation[],
  extraChanges?: FileChanges,
) {
  return queryOptions({
    queryKey: editPreviewKey(ref, operations, extraChanges),
    queryFn: ({ signal }) =>
      callApi(ROUTES.previewEdits, {
        params: { ref },
        body: {
          operations: [...operations],
          ...(extraChanges === undefined ? {} : { extraChanges }),
        },
        signal,
      }),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 60_000,
  });
}

/**
 * What the preview block shows for the current input. A component that shows it puts its
 * `status` on one of its elements as `data-preview-state`, so a test waits for the preview, not a
 * deadline (`previewSettled` in `test/settle.ts`).
 */
export type EditPreviewState =
  /** No operations yet (an untouched form), or a ref forms do not edit. */
  | { readonly status: "idle" }
  /**
   * The schema refuses fields, or the batch holds more operations than one request takes
   * (`tooMany`: the most it takes); nothing is sent until that is fixed.
   */
  | {
      readonly status: "invalid";
      readonly fields: readonly EditFieldIssue[];
      readonly tooMany?: number;
    }
  /** "Vorschau wird berechnet …": the input changed or the plan is on its way. */
  | { readonly status: "pending" }
  /** The plan of `operations` (the checked ones to submit) with the input's `extraChanges`. */
  | {
      readonly status: "ready";
      readonly operations: readonly EditOperation[];
      readonly extraChanges?: FileChanges;
      readonly preview: EditPreview;
    }
  /** The server refused the plan (`invalid_edit`, `forbidden`, …) or did not answer. */
  | {
      readonly status: "failed";
      readonly operations: readonly EditOperation[];
      readonly problem: EditProblem;
    };

/** The problem context without what the hooks know themselves. */
export type EditContext = Omit<EditProblemContext, "ref" | "operations">;

export interface EditPreviewInput {
  /** The ref the form edits: `main`, a scenario or a proposal ref. */
  readonly ref: string;
  /** The form state as operations, in order; empty while there is nothing to change. */
  readonly operations: readonly EditOperation[];
  /**
   * Files that come with the operations (the template of "Neuer Prozess"): previewed
   * with them, so the `planHash` a commit sends covers them.
   */
  readonly extraChanges?: FileChanges;
  readonly context: EditContext;
  /** False while the form is closed. */
  readonly enabled?: boolean;
  /** Debounce in ms (`EDIT_PREVIEW_DELAY_MS`). */
  readonly delay?: number;
}

function useSettled(value: string, delay: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return;
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, settled, delay]);
  return settled;
}

/**
 * The preview of a form's operations at `ref`: checked by the schema, then planned by the server
 * once the input rested `delay` ms. `retry` plans again after a failure.
 */
export function useEditPreview(input: EditPreviewInput): {
  readonly state: EditPreviewState;
  readonly retry: () => void;
} {
  const enabled = input.enabled ?? true;
  const current = JSON.stringify([input.operations, input.extraChanges ?? null]);
  const settled = useSettled(current, input.delay ?? EDIT_PREVIEW_DELAY_MS);
  const { checked, extraChanges } = useMemo(() => {
    const [operations, extra] = JSON.parse(settled) as [EditOperation[], FileChanges | null];
    return { checked: checkOperations(operations), extraChanges: extra ?? undefined };
  }, [settled]);
  const ref = EditableRef.safeParse(input.ref);
  const operations = checked.ok ? checked.operations : [];
  const query = useQuery({
    ...editPreviewQuery(ref.success ? ref.data : "main", operations, extraChanges),
    enabled: enabled && ref.success && checked.ok,
  });

  const state = ((): EditPreviewState => {
    if (!enabled || !ref.success || input.operations.length === 0) return { status: "idle" };
    if (current !== settled) return { status: "pending" };
    if (!checked.ok) {
      return checked.tooMany === undefined
        ? { status: "invalid", fields: checked.issues }
        : { status: "invalid", fields: checked.issues, tooMany: checked.tooMany };
    }
    if (query.isFetching) return { status: "pending" };
    if (query.isError) {
      return {
        status: "failed",
        operations,
        problem: editProblem(query.error, { ...input.context, ref: input.ref, operations }),
      };
    }
    if (query.data === undefined) return { status: "pending" };
    return {
      status: "ready",
      operations,
      ...(extraChanges === undefined ? {} : { extraChanges }),
      preview: query.data,
    };
  })();

  return { state, retry: () => void query.refetch() };
}

/** A submit of the previewed operations. */
export type EditSubmitRequest =
  /** "Speichern": `commitEdits` with the preview's `baseCommit` and `planHash`. */
  | {
      readonly kind: "commit";
      readonly operations: readonly EditOperation[];
      readonly preview: EditPreview;
      readonly message?: string;
      /** The files previewed with the operations (the new process's template). */
      readonly extraChanges?: FileChanges;
    }
  /** "Zum Vorschlag hinzufügen": `commitToProposal` from operations on the preview's head. */
  | {
      readonly kind: "append";
      readonly operations: readonly EditOperation[];
      readonly preview: EditPreview;
      /** Files that come with the operations (the new process's template). */
      readonly extraChanges?: FileChanges;
    }
  /** "Vorschlag senden", "Als Vorschlag speichern": `createProposal` from operations. */
  | {
      readonly kind: "propose";
      readonly operations: readonly EditOperation[];
      readonly preview: EditPreview;
      /** The typed title; blank: `suggested`. */
      readonly title: string;
      readonly suggested: string;
      readonly note?: string;
      /** Files that come with the operations (the new process's template). */
      readonly extraChanges?: FileChanges;
    };

/** The proposal open at `ref`, by the ref list (`proposalNumberAt`). */
async function proposalAt(queryClient: QueryClient, ref: string) {
  const refs = await queryClient.fetchQuery(refsQuery);
  const number = proposalNumberAt(ref, refs.refs);
  if (number === undefined) throw new Error(`No proposal number for ${ref}`);
  return number;
}

/**
 * How much earlier than the click the server's clock may date a proposal it created for it: the
 * browser's and the server's clocks need not agree.
 */
const CLOCK_SKEW_MS = 5 * 60_000;

/** How many of the user's newest open proposals at the target are looked through. */
const SENT_LOOKUP_LIMIT = 20;

/**
 * A propose whose answer got lost: the request may have reached the server and created the
 * proposal (`createProposal` has no compare-and-swap). The proposal it would have made, by its
 * author, target, title and creation time: the user's open proposals at the target with that
 * title, created since the click; the newest one. `undefined` when there is none, or when the
 * lookup fails too.
 */
async function sentProposal(
  queryClient: QueryClient,
  body: CreateOperationsProposalRequest,
  since: number,
): Promise<ProposalSummary | undefined> {
  try {
    const session = await queryClient.fetchQuery(sessionQuery);
    const answer = await callApi(ROUTES.listProposals, {
      query: {
        createdBy: session.user.id,
        status: ["open"],
        target: [body.target],
        limit: SENT_LOOKUP_LIMIT,
      },
    });
    return answer.proposals.find(
      (proposal) =>
        proposal.createdBy.id === session.user.id &&
        proposal.target === body.target &&
        proposal.title === body.title &&
        Date.parse(proposal.createdAt) >= since - CLOCK_SKEW_MS,
    );
  } catch {
    return undefined;
  }
}

/** The proposes whose answer got lost, by request (`proposeKey`): when each was first sent. */
type LostProposes = Map<string, number>;

function proposeKey(body: CreateOperationsProposalRequest): string {
  return JSON.stringify([body.target, body.title, body.base, body.operations, body.extraChanges]);
}

/**
 * `createProposal` from operations, with no duplicate for a lost answer: a network or server
 * failure (`editProblem`'s `retry`) may come after the server created the proposal. Then the
 * user's proposals are looked through before the failure counts (`sentProposal`), and a retry of
 * the same request looks again before it sends anything.
 */
async function propose(
  queryClient: QueryClient,
  body: CreateOperationsProposalRequest,
  lost: LostProposes,
  context: EditProblemContext,
): Promise<EditSubmitted> {
  const key = proposeKey(body);
  const first = lost.get(key);
  if (first !== undefined) {
    const found = await sentProposal(queryClient, body, first);
    if (found !== undefined) {
      lost.delete(key);
      return { kind: "proposal", proposal: found };
    }
  }
  const since = first ?? Date.now();
  try {
    const proposal = await callApi(ROUTES.createProposal, { body });
    lost.delete(key);
    return { kind: "proposal", proposal };
  } catch (error) {
    if (editProblem(error, context).retry !== true) throw error;
    const found = await sentProposal(queryClient, body, since);
    if (found !== undefined) {
      lost.delete(key);
      return { kind: "proposal", proposal: found };
    }
    lost.set(key, since);
    throw error;
  }
}

async function send(
  queryClient: QueryClient,
  ref: string,
  request: EditSubmitRequest,
  lost: LostProposes,
  context: EditProblemContext,
): Promise<EditSubmitted> {
  if (request.kind === "append") {
    const proposal = await callApi(ROUTES.commitToProposal, {
      params: { number: await proposalAt(queryClient, ref) },
      body: appendOperationsRequest(request),
    });
    return { kind: "appended", proposal };
  }
  if (request.kind === "commit") {
    const commit = await callApi(ROUTES.commitEdits, {
      params: { ref: EditableRef.parse(ref) },
      body: commitEditsRequest(request),
    });
    return { kind: "commit", commit };
  }
  const body = operationsProposalRequest({ ...request, target: WritableRef.parse(ref) });
  return propose(queryClient, body, lost, context);
}

/**
 * Submits the previewed operations at `ref`. After a commit, also one added to the proposal at the
 * ref, the ref's queries are refreshed; after every submit the ref list and the proposal queries
 * (lists, detail, review: an author's commit ends a Rückfrage); the ref's previews are marked
 * stale (not re-planned while the form shows "Gespeichert"). On `ref_changed` with a new preview,
 * that preview replaces the old one under the same operations; on a moved head without one
 * (`proposal_changed`, a reset target) the preview is planned again, and so it is after a refusal
 * of the plan the server made at submit on the target's head (`replansPreview`). A propose whose
 * answer got lost is looked for among the user's proposals before it fails or is sent again
 * (`propose`), so "Erneut versuchen" makes no second proposal.
 */
export function useEditSubmit(input: { readonly ref: string; readonly context: EditContext }): {
  readonly submit: (request: EditSubmitRequest) => void;
  readonly submitting: boolean;
  readonly submitted: EditSubmitted | undefined;
  readonly problem: EditProblem | undefined;
  readonly reset: () => void;
} {
  const queryClient = useQueryClient();
  const { ref, context } = input;
  const lost = useRef<LostProposes>(new Map());
  const mutation = useMutation({
    mutationFn: (request: EditSubmitRequest) =>
      send(queryClient, ref, request, lost.current, {
        ...context,
        ref,
        operations: request.operations,
      }),
    // The sent state shows at once; the refreshes run behind it.
    onSuccess: (submitted) => {
      void queryClient.invalidateQueries({ queryKey: editPreviewsKey(ref), refetchType: "none" });
      void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      void queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });
      if (submitted.kind !== "proposal") {
        void queryClient.invalidateQueries({ queryKey: refQueryKey(ref) });
      }
    },
    onError: async (error, request) => {
      const found = editProblem(error, { ...context, ref, operations: request.operations });
      const key = editPreviewKey(ref, request.operations, request.extraChanges);
      if (found.preview !== undefined) queryClient.setQueryData(key, found.preview);
      else if (found.stale === true || replansPreview(found)) {
        await queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
  const problem = useMemo(
    () =>
      mutation.error === null || mutation.variables === undefined
        ? undefined
        : editProblem(mutation.error, {
            ...context,
            ref,
            operations: mutation.variables.operations,
          }),
    [mutation.error, mutation.variables, context, ref],
  );
  return {
    submit: mutation.mutate,
    submitting: mutation.isPending,
    submitted: mutation.data,
    problem,
    reset: mutation.reset,
  };
}
