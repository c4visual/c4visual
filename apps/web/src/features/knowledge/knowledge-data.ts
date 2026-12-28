/** Knowledge sources (ADR-0053, #660): the queries and writes of a system's or module's page. */
import {
  type KnowledgeMaintenance,
  type KnowledgeSource,
  type KnowledgeSourceFacts,
  type KnowledgeStateResponse,
  ROUTES,
  refKind,
  roleAllows,
} from "@c4visual/api-contract";
import type { ElementKey } from "@c4visual/model";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { callApi, useSession } from "../../lib/api";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import { refreshWaiting } from "../waiting/queries";

const KEY = ["knowledge-sources"] as const;

/** Every version shows what is stored today; the ref only tells the demo company, which has none. */
export const knowledgeSourcesQuery = (ref: string, element: ElementKey) =>
  queryOptions({
    queryKey: [...KEY, "list", ref, element],
    queryFn: ({ signal }) => callApi(ROUTES.knowledgeSources, { query: { ref, element }, signal }),
  });

export const knowledgeStateQuery = (id: string, state: string) =>
  queryOptions({
    queryKey: [...KEY, "state", id, state],
    queryFn: ({ signal }) => callApi(ROUTES.knowledgeState, { params: { id }, signal }),
  });

/** What the page offers: `maintains` sees what is prepared, `edits` changes something, here and in this mode. */
export function useKnowledgeRights(ref: string) {
  const session = useSession().data;
  const { audience } = useAudience();
  const maintains =
    session?.publicDemo !== true &&
    roleAllows(ROUTES.createKnowledgeSource.role, session?.role) &&
    refKind(ref) !== "demo";
  const kind = refKind(ref);
  return {
    maintains,
    edits: maintains && showsEditEntries(audience) && (kind === "main" || kind === "scenario"),
  };
}

/** The two questions of ADR-0053 §6. */
export interface KnowledgeAnswers {
  readonly basis: NonNullable<KnowledgeMaintenance["basis"]>["basis"];
  readonly text: string;
  readonly ai: boolean;
}

export interface SaveSource {
  readonly ref: string;
  readonly element: ElementKey;
  /** The stored source; without one it is named now. */
  readonly source: KnowledgeSource | undefined;
  readonly facts: KnowledgeSourceFacts;
  readonly answers: KnowledgeAnswers;
}

/** `facts` of a stored source, as the form holds them. */
export function factsOf({ name, details }: KnowledgeSource): KnowledgeSourceFacts | undefined {
  if (details === null) return undefined;
  const { kind, publisher, version, language, licence, rightsHolder, responsible, ended } = details;
  return { name, kind, publisher, version, language, licence, rightsHolder, responsible, ended };
}

/**
 * Saves only what is new, step by step. `onStep` gets the source as it is stored after each: when a later step fails, trying again goes on from
 * there and does not name the source a second time. An answer that did not change is not sent, or it would carry today's day and another name.
 */
export async function saveSource(
  { ref, element, source, facts, answers }: SaveSource,
  onStep: (stored: KnowledgeSource) => void,
): Promise<void> {
  let stored = source;
  if (stored === undefined) {
    stored = await callApi(ROUTES.createKnowledgeSource, { body: { ...facts, ref, element } });
    onStep(stored);
  }
  const params = { id: stored.id };
  if (JSON.stringify(factsOf(stored)) !== JSON.stringify(facts)) {
    stored = await callApi(ROUTES.updateKnowledgeSource, { params, body: facts });
    onStep(stored);
  }
  const { basis, aiAnswer } = stored.details?.maintenance ?? {};
  if (basis?.basis !== answers.basis || basis.text !== answers.text) {
    const body = { basis: answers.basis, text: answers.text };
    stored = await callApi(ROUTES.setKnowledgeBasis, { params, body });
    onStep(stored);
  }
  if (aiAnswer == null || stored.ai !== answers.ai) {
    stored = await callApi(ROUTES.setKnowledgeAi, { params, body: { ai: answers.ai } });
    onStep(stored);
  }
}

/** Each loads the lists again, also after a refusal: somebody else may have been faster. */
export function useKnowledgeWrites() {
  const client = useQueryClient();
  const onSettled = () => client.invalidateQueries({ queryKey: KEY });
  /** „Zu erledigen“ lists a source without a system; busy until its row is gone. */
  const onPlaceSettled = () => Promise.all([onSettled(), refreshWaiting(client)]);
  const save = useMutation({
    mutationFn: (input: SaveSource & { readonly onStep: (stored: KnowledgeSource) => void }) =>
      saveSource(input, input.onStep),
    onSettled,
  });
  const remove = useMutation({
    mutationFn: (id: string) => callApi(ROUTES.deleteKnowledgeSource, { params: { id } }),
    onSettled: onPlaceSettled,
  });
  const use = useMutation({
    mutationFn: (input: { readonly source: string; readonly state: KnowledgeStateResponse }) =>
      callApi(ROUTES.useKnowledgeState, {
        params: { id: input.source },
        body: {
          state: input.state.id,
          changedAt: input.state.changedAt,
          live: input.state.live,
        },
      }),
    onSettled,
  });
  const move = useMutation({
    mutationFn: (input: {
      readonly source: string;
      readonly ref: string;
      readonly from: ElementKey;
      readonly element: ElementKey;
    }) =>
      callApi(ROUTES.moveKnowledgeSource, {
        params: { id: input.source },
        body: { ref: input.ref, from: input.from, element: input.element },
      }),
    onSettled: onPlaceSettled,
  });
  const refuse = useMutation({
    mutationFn: (input: { readonly source: string; readonly state: string }) =>
      callApi(ROUTES.refuseKnowledgeState, {
        params: { id: input.source },
        body: { state: input.state },
      }),
    onSettled,
  });
  return { save, remove, move, use, refuse };
}
