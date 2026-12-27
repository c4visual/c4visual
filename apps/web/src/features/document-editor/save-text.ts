/**
 * Saves a change of a document's text alone (#568): no operation declares one, so it goes as a change set, onto the
 * version the text was compared with. When another person changed the text meanwhile, nothing is sent; when only
 * something else moved, the text goes onto the new version.
 */
import { EditableRef, ROUTES, WritableRef } from "@c4visual/api-contract";
import type { DocumentKey } from "@c4visual/model";
import type { QueryClient } from "@tanstack/react-query";
import { ApiRequestError, callApi, refQueryKey, refsQuery } from "../../lib/api";
import { documentTextQuery } from "../documents/queries";
import { approvedOutcome, type EditSubmitKind, type EditSubmitted } from "../edit/submit";
import { proposalNumberAt } from "../editor/save";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { compiledQuery } from "../views/compiled";

/** The text is no longer the one the work started from. */
export class TextChangedError extends Error {
  override readonly name = "TextChangedError";
}

const ATTEMPTS = 3;

/** Where a text goes: the commit whose text is still the base, and the file that holds it there. */
interface TextPlace {
  readonly commit: string;
  readonly path: string;
}

/** The proposal asked for last. Sent again after a lost answer it goes onto the same commit, and is the same request. */
export interface AskedProposal {
  readonly title: string;
  readonly text: string;
  readonly place: TextPlace;
}

export interface TextChange {
  readonly ref: string;
  readonly document: DocumentKey;
  /** The text the work started from. */
  readonly base: string;
  readonly text: string;
  readonly kind: EditSubmitKind;
  /** The title of a proposal and the message of the commit. */
  readonly title: string;
  /** The id of the request that proposes it onto `commit`: the same again for the same change. */
  readonly requestId: (commit: string) => string;
  /** Kept by the caller between two tries. */
  readonly asked: { current: AskedProposal | undefined };
}

async function placeOf(
  queryClient: QueryClient,
  { ref, document, base, text, kind }: TextChange,
): Promise<TextPlace | { readonly saved: string }> {
  const now = await queryClient.fetchQuery({ ...documentTextQuery(ref, document), staleTime: 0 });
  // It is there already: an earlier try got through and only its answer was lost.
  if (now.text === text && text !== base && kind !== "propose") return { saved: now.commit };
  if (now.text !== base) throw new TextChangedError();
  let compiled = await queryClient.fetchQuery(compiledQuery(ref));
  if (compiled.commit !== now.commit)
    compiled = await queryClient.fetchQuery(compiledQuery(now.commit));
  const element = compiled.model.elements[document];
  if (element?.kind !== "document" || element.file === undefined) throw new TextChangedError();
  return { commit: now.commit, path: element.file };
}

async function send(
  queryClient: QueryClient,
  { ref, text, kind, title, requestId }: TextChange,
  place: TextPlace,
): Promise<EditSubmitted> {
  const changes = { upsert: [{ path: place.path, content: text }], delete: [] };
  if (kind === "propose" || kind === "approve") {
    const body = {
      requestId: requestId(place.commit),
      title,
      target: WritableRef.parse(ref),
      baseCommit: place.commit,
      changes,
      origin: "form" as const,
    };
    if (kind === "approve") {
      return approvedOutcome(await callApi(ROUTES.createAndMergeProposal, { body }));
    }
    return { kind: "proposal", proposal: await callApi(ROUTES.createProposal, { body }) };
  }
  if (WritableRef.safeParse(ref).success) {
    const { commit } = await callApi(ROUTES.commitChanges, {
      params: { ref },
      body: { expectedParent: place.commit, changes, message: title, origin: "editor" },
    });
    return {
      kind: "commit",
      commit: { ref: EditableRef.parse(ref), commit, parent: place.commit },
    };
  }
  const { refs } = await queryClient.fetchQuery(refsQuery);
  const number = proposalNumberAt(ref, refs);
  if (number === undefined) throw new Error(`No proposal number for ${ref}`);
  const proposal = await callApi(ROUTES.commitToProposal, {
    params: { number },
    body: { expectedHead: place.commit, changes, message: title, origin: "form" },
  });
  return { kind: "appended", proposal };
}

/** @throws TextChangedError, or the server's refusal */
export async function saveText(
  queryClient: QueryClient,
  change: TextChange,
): Promise<EditSubmitted> {
  const { asked, kind, title, text } = change;
  const proposes = kind === "propose" || kind === "approve";
  for (let attempt = 1; ; attempt++) {
    const before = asked.current;
    const place =
      proposes && before?.title === title && before.text === text
        ? before.place
        : await placeOf(queryClient, change);
    if ("saved" in place) {
      void queryClient.invalidateQueries({ queryKey: refQueryKey(change.ref) });
      const { saved: commit } = place;
      const ref = EditableRef.parse(change.ref);
      return { kind: "commit", commit: { ref, commit, parent: commit } };
    }
    if (proposes) asked.current = { title, text, place };
    try {
      const submitted = await send(queryClient, change, place);
      void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      void queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });
      if (submitted.kind !== "proposal" || submitted.refused !== undefined)
        void queryClient.invalidateQueries({ queryKey: refQueryKey(change.ref) });
      return submitted;
    } catch (error) {
      const moved =
        error instanceof ApiRequestError &&
        (error.code === "ref_changed" || error.code === "proposal_changed");
      // The server knows no such request and the version has moved: the next try starts on the new one.
      if (moved) asked.current = undefined;
      if (!moved || attempt === ATTEMPTS) throw error;
    }
  }
}
