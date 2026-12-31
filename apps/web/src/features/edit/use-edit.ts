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
  EditableRef,
  type EditPreview,
  type FileChanges,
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
import { useMemo, useRef } from "react";
import { callApi, refQueryKey, refsQuery } from "../../lib/api";
import { useSettled } from "../../lib/use-settled";
import { newUuid } from "../../lib/uuid";
import { proposalNumberAt } from "../editor/save";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { type EditProblem, type EditProblemContext, editProblem, replansPreview } from "./errors";
import { type Newest, useCompared } from "./newest";
import { checkOperations, type EditFieldIssue } from "./operations";
import {
  appendOperationsRequest,
  approvedOutcome,
  commitEditsRequest,
  type EditSubmitKind,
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
 * Keys hash structurally, so field order does not matter. `against`: the commit the operations were made for
 * (`useNewest`), so a plan of an older state never comes back once the form knows a newer one.
 */
export function editPreviewKey(
  ref: string,
  operations: readonly EditOperation[],
  extraChanges?: FileChanges,
  against?: string,
) {
  return [
    ...editPreviewsKey(ref),
    operations,
    ...(extraChanges === undefined ? [] : [extraChanges]),
    ...(against === undefined ? [] : [against]),
  ] as const;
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
  against?: string,
) {
  return queryOptions({
    queryKey: editPreviewKey(ref, operations, extraChanges, against),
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
  /** The states the form compares: it is `ready` only when planned on `newest.now`, which the operations are made for. */
  readonly newest?: Newest | undefined;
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
    ...editPreviewQuery(
      ref.success ? ref.data : "main",
      operations,
      extraChanges,
      input.newest?.now.commit,
    ),
    enabled: enabled && ref.success && checked.ok,
  });

  const planned = ((): EditPreviewState => {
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

  const { state, retry } = useCompared(input.newest, {
    ...{ ref: input.ref, operations: settled, preview: planned, context: input.context },
  });
  return { state, retry: retry ?? (() => void query.refetch()) };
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
  /**
   * "Vorschlag senden", "Als Vorschlag speichern": `createProposal` from operations; `approve`: `createAndMergeProposal`
   * from the same.
   */
  | {
      readonly kind: "propose" | "approve";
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

async function send(
  queryClient: QueryClient,
  ref: string,
  request: EditSubmitRequest,
  idOf: RequestIds["idOf"],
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
  const change = operationsProposalRequest({ ...request, target: WritableRef.parse(ref) });
  const body = { ...change, requestId: idOf(change) };
  if (request.kind === "approve") {
    return approvedOutcome(await callApi(ROUTES.createAndMergeProposal, { body }));
  }
  const proposal = await callApi(ROUTES.createProposal, { body });
  return { kind: "proposal", proposal };
}

/**
 * The ids of a dialog's requests. The same change sent again, after an answer that was lost, is the same request: it
 * finds the proposal it made. The server refuses an id it knows with another body, so `idOf` takes the whole body.
 */
interface RequestIds {
  readonly idOf: (body: object) => string;
  readonly done: () => void;
}

export function useRequestIds(): RequestIds {
  const asked = useRef<{ readonly change: string; readonly id: string }>(undefined);
  return {
    idOf: (body) => {
      const change = JSON.stringify(body);
      if (asked.current?.change !== change) asked.current = { change, id: newUuid() };
      return asked.current.id;
    },
    done: () => {
      asked.current = undefined;
    },
  };
}

/** What is read anew once a change is sent, whichever way it went. It runs behind the "sent" state. */
export function refreshAfterSubmit(
  queryClient: QueryClient,
  ref: string,
  submitted: EditSubmitted,
): void {
  void queryClient.invalidateQueries({ queryKey: editPreviewsKey(ref), refetchType: "none" });
  void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
  void queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });
  // After a refused merge nobody may know whether the ref moved.
  if (submitted.kind === "proposal" && submitted.refused === undefined) return;
  void queryClient.invalidateQueries({ queryKey: refQueryKey(ref) });
  // A value stream's AI reviews judge `main`: its move marks them „veraltet“ (#422).
  if (ref === "main") void queryClient.invalidateQueries({ queryKey: ["valueStreamReports"] });
}

/**
 * Submits the previewed operations at `ref`. After a commit, also one added to the proposal at the
 * ref, the ref's queries are refreshed; after every submit the ref list and the proposal queries
 * (lists, detail, review: an author's commit ends a Rückfrage); the ref's previews are marked
 * stale (not re-planned while the form shows "Gespeichert"). On `ref_changed` with a new preview,
 * that preview replaces the old one under the same operations; on a moved head without one
 * (`proposal_changed`, a reset target) the preview is planned again, and so it is after a refusal
 * of the plan the server made at submit on the target's head (`replansPreview`).
 */
export function useEditSubmit(input: {
  readonly ref: string;
  readonly context: EditContext;
  /** As of the preview (`EditPreviewInput.newest`). */
  readonly newest?: Newest | undefined;
}): {
  readonly submit: (request: EditSubmitRequest) => void;
  readonly retryProposal: () => void;
  readonly submitting: boolean;
  readonly submitted: EditSubmitted | undefined;
  readonly problem: EditProblem | undefined;
  /** The operations of the last submit: what a refusal's field and index are about. */
  readonly sent: readonly EditOperation[] | undefined;
  readonly reset: () => void;
} {
  const queryClient = useQueryClient();
  const { ref, context, newest } = input;
  const requests = useRequestIds();
  const mutation = useMutation({
    mutationFn: (request: EditSubmitRequest) => send(queryClient, ref, request, requests.idOf),
    onSuccess: (submitted) => {
      requests.done();
      refreshAfterSubmit(queryClient, ref, submitted);
    },
    onError: async (error, request) => {
      const found = editProblem(error, { ...context, ref, operations: request.operations });
      const { operations, extraChanges } = request;
      const key = editPreviewKey(ref, operations, extraChanges, newest?.now.commit);
      if (found.stale === true || replansPreview(found)) newest?.refused();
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
    retryProposal: () => {
      const last = mutation.variables;
      if (!mutation.isPending && (last?.kind === "propose" || last?.kind === "approve"))
        mutation.mutate(last);
    },
    submitting: mutation.isPending,
    submitted: mutation.data,
    problem,
    sent: mutation.variables?.operations,
    reset: mutation.reset,
  };
}

/**
 * What a form shows after a refused save, one rule for all of them (#1047). A save refused because the plan is another one by now is answered by the new preview: when that fails, or the
 * newest state cannot be read, its problem is the one to show, since only its „Erneut versuchen“ leads on. `isOfPreview`: whose it is.
 */
export function shownFailure(
  refusal: EditProblem | undefined,
  state: EditPreviewState,
): { readonly problem: EditProblem | undefined; readonly isOfPreview: boolean } {
  const isAnswered = refusal === undefined || refusal.stale === true || replansPreview(refusal);
  return state.status === "failed" && isAnswered
    ? { problem: state.problem, isOfPreview: true }
    : { problem: refusal, isOfPreview: false };
}

/** „Erneut versuchen“ under such a problem: plans the preview again when it is the preview's, else sends once more what did not arrive. */
export function retryFailure(input: {
  readonly isOfPreview: boolean;
  readonly retryPreview: () => void;
  readonly submit: {
    readonly problem: EditProblem | undefined;
    readonly retryProposal: () => void;
  };
  readonly sending: EditSubmitKind | undefined;
  readonly send: (kind: EditSubmitKind) => void;
}): void {
  const { isOfPreview, submit, sending } = input;
  if (isOfPreview || submit.problem === undefined || sending === undefined) input.retryPreview();
  else if (sending === "propose" || sending === "approve") submit.retryProposal();
  else input.send(sending);
}
