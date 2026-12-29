/** The search of the knowledge base (#665, #666): what is asked, when, and what of the answer the open version may show. */
import {
  KNOWLEDGE_QUERY_LENGTH_MAX,
  type KnowledgeLayer,
  type KnowledgeSearchResponse,
  ROUTES,
} from "@c4visual/api-contract";
import { type ElementKey, systemOf } from "@c4visual/model";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { callApi } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { useSettled } from "../../lib/use-settled";
import { useAudience } from "../../preferences/audience-provider";
import { DOCUMENT_SEARCH_DELAY_MS } from "../documents/document-search";
import type { Compiled } from "../views/compiled";
import { findElement } from "../views/text";
import { KNOWLEDGE_KEY } from "./knowledge-data";
import { hasKnowledgeSources } from "./knowledge-section-id";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** What is typed into the search field of „Wissen“. Never in the address: servers and proxies log it. */
    readonly knowledgeQuery?: string | undefined;
  }
}

/** One letter stands in every text. */
const SHORTEST = 2;
/** While the index is being made the same is asked again. */
const INDEXING_MS = 3000;

const SEARCH_KEY = [...KNOWLEDGE_KEY, "search"];

export const isSearchable = (text: string) => text.trim().length >= SHORTEST;

/** What is typed, as the server takes it. */
export const searchTextOf = (typed: string) => typed.trim().slice(0, KNOWLEDGE_QUERY_LENGTH_MAX);

/** The same once somebody pauses. */
export const useSettledSearch = (typed: string) =>
  useSettled(searchTextOf(typed), DOCUMENT_SEARCH_DELAY_MS);

export interface KnowledgeSearchOptions {
  /** The open version: only sources of systems and modules it has. */
  readonly ref: string;
  readonly element?: ElementKey;
  readonly layers: readonly KnowledgeLayer[];
  readonly limit: number;
  readonly enabled: boolean;
}

/** `text` stands in this query's key only: nowhere it is logged or kept once the page is left. */
export function useKnowledgeSearch(text: string, options: KnowledgeSearchOptions) {
  const { ref, element, layers, limit } = options;
  const enabled = options.enabled && layers.length > 0 && isSearchable(text);
  const client = useQueryClient();
  const answer = useQuery({
    queryKey: [...SEARCH_KEY, ref, element ?? null, layers, limit, text],
    queryFn: ({ signal }) =>
      callApi(ROUTES.searchKnowledge, {
        body: {
          queries: [text],
          ref,
          layers: [...layers],
          limit,
          ...(element === undefined ? {} : { element }),
        },
        signal,
      }),
    enabled,
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) => (state.data?.complete === false ? INDEXING_MS : false),
    retry: false,
    gcTime: 60_000,
  });
  return {
    /** Of what was asked before while `pending`. */
    data: enabled ? answer.data : undefined,
    pending: enabled && (answer.isPending || answer.isPlaceholderData),
    failed: enabled && answer.isError,
    /** Why this answer went by words although the install searches by meaning, and the way to ask once more: everything on the page that comes from this search. */
    wordsOnly: {
      why:
        enabled && !answer.isPlaceholderData && !answer.isError && answer.data?.complete
          ? answer.data.withoutMeaning
          : undefined,
      isAsking: answer.isRefetching,
      again: () => void client.invalidateQueries({ queryKey: SEARCH_KEY }),
    },
    /** Never of a search that is not asked: that would go out without a layer. */
    retry: () => {
      if (enabled) void answer.refetch();
    },
  };
}

export type WordsOnlyState = ReturnType<typeof useKnowledgeSearch>["wordsOnly"];

export type KnowledgeFound = Pick<
  KnowledgeSearchResponse,
  "tables" | "pages" | "systems" | "complete"
>;

/** The model ends after ten minutes without a question. */
const AWAKE_MS = 5 * 60_000;

/**
 * Wakes the model of the search by meaning when somebody is about to search, so that it has not to start with the first question: one empty search, and no
 * other for some minutes. Without an answer nothing is lost.
 */
export function useWakeKnowledgeSearch(): () => void {
  const client = useQueryClient();
  return () => {
    client
      .fetchQuery({
        queryKey: ["knowledge-wake"],
        queryFn: async () => {
          await callApi(ROUTES.searchKnowledge, { body: { queries: [""], limit: 1 } });
          return true;
        },
        staleTime: AWAKE_MS,
        gcTime: AWAKE_MS,
        retry: false,
      })
      .catch(() => undefined);
  };
}

/** The hits whose system or module the model on this page has: a moment ago somebody may have changed it. */
export function hitsHere(
  { model }: Compiled,
  { tables, pages, systems, complete }: KnowledgeSearchResponse,
): KnowledgeFound {
  const isHere = ({ element }: { readonly element: ElementKey }) =>
    findElement(model, element) !== undefined;
  return {
    tables: { ...tables, hits: tables.hits.filter(isHere) },
    pages: { ...pages, hits: pages.hits.filter(isHere) },
    systems: systems.filter(isHere),
    complete,
  };
}

/** A module with its system: two systems may each have a module „Einkauf“. */
export function elementName({ model }: Pick<Compiled, "model">, key: ElementKey): string {
  const element = findElement(model, key);
  if (element?.kind !== "module") return element?.name ?? key;
  const system = findElement(model, systemOf(model, element.key));
  return system === undefined ? element.name : `${system.name} · ${element.name}`;
}

const LEFT_OUT_MAX = 20;
const EVERYWHERE: readonly KnowledgeLayer[] = ["pages"];
const EVERYWHERE_EXPERT: readonly KnowledgeLayer[] = ["tables", "pages"];

/**
 * „Wissen zu Systemen“ on „Anleitungen“ and in the palette: what others wrote about any system. Asked for beside the search in the documents, which does not
 * wait for it. `found` only with a hit: without a source nothing of this appears.
 */
export function useKnowledgeEverywhere(
  currentRef: string,
  compiled: Compiled | undefined,
  typed: string,
  /** Hits of each layer to show. */
  shown: number,
  /** From so many words on also what only the search by meaning found and that is not near: something is always the nearest, so there is then a hit for every word. */
  looseFrom = 1,
) {
  const { audience } = useAudience();
  const text = useSettledSearch(typed);
  const showsLoose = text.split(/\s+/).length >= looseFrom;
  const isShown = useAreas(currentRef).isOn("knowledge");
  const isAsked = compiled !== undefined && isShown && hasKnowledgeSources(currentRef);
  const { data, pending, wordsOnly } = useKnowledgeSearch(text, {
    layers: audience === "expert" ? EVERYWHERE_EXPERT : EVERYWHERE,
    ref: currentRef,
    // Loose ones that are left out take places of others.
    limit: showsLoose ? shown : LEFT_OUT_MAX,
    enabled: isAsked,
  });
  const isCurrent = !pending && text === searchTextOf(typed);
  const here =
    compiled === undefined || data === undefined || !isCurrent
      ? undefined
      : hitsHere(compiled, data);
  const pages = here?.pages.hits.filter(({ weak }) => showsLoose || !weak) ?? [];
  // The best hits may all be loose ones, and a system still have something.
  const isFound =
    here !== undefined && here.systems.length + here.tables.hits.length + pages.length > 0;
  return {
    pending: isAsked && isSearchable(typed) && !isCurrent,
    /** Nothing while no knowledge is searched. */
    wordsOnly:
      isAsked && isSearchable(typed)
        ? { ...wordsOnly, why: isCurrent ? wordsOnly.why : undefined }
        : undefined,
    found: isFound
      ? {
          ...here,
          tables: { ...here.tables, hits: here.tables.hits.slice(0, shown) },
          pages: { ...here.pages, hits: pages.slice(0, shown) },
        }
      : undefined,
  };
}
