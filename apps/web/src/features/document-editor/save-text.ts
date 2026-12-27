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
import type { EditSubmitKind, EditSubmitted } from "../edit/submit";
import { proposalNumberAt } from "../editor/save";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { compiledQuery } from "../views/compiled";

/** The text is no longer the one the work started from. */
export class TextChangedError extends Error {
  override readonly name = "TextChangedError";
}

const ATTEMPTS = 3;

export interface TextChange {
  readonly ref: string;
  readonly document: DocumentKey;
  /** The text the work started from. */
  readonly base: string;
  readonly text: string;
  readonly kind: EditSubmitKind;
  /** The title of a proposal and the message of the commit. */
  readonly title: string;
}

/** The commit whose text is still `base`, and the file that holds it there. */
async function placeOf(
  queryClient: QueryClient,
  { ref, document, base }: TextChange,
): Promise<{ readonly commit: string; readonly path: string }> {
  const now = await queryClient.fetchQuery({ ...documentTextQuery(ref, document), staleTime: 0 });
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
  { ref, text, kind, title }: TextChange,
  place: { readonly commit: string; readonly path: string },
): Promise<EditSubmitted> {
  const changes = { upsert: [{ path: place.path, content: text }], delete: [] };
  if (kind === "propose") {
    const proposal = await callApi(ROUTES.createProposal, {
      body: {
        title,
        target: WritableRef.parse(ref),
        baseCommit: place.commit,
        changes,
        origin: "form",
      },
    });
    return { kind: "proposal", proposal };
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
  for (let attempt = 1; ; attempt++) {
    const place = await placeOf(queryClient, change);
    try {
      const submitted = await send(queryClient, change, place);
      void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      void queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });
      if (submitted.kind !== "proposal")
        void queryClient.invalidateQueries({ queryKey: refQueryKey(change.ref) });
      return submitted;
    } catch (error) {
      const moved =
        error instanceof ApiRequestError &&
        (error.code === "ref_changed" || error.code === "proposal_changed");
      if (!moved || attempt === ATTEMPTS) throw error;
    }
  }
}
