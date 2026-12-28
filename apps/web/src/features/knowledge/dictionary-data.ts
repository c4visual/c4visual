/** The tables of a dictionary (#664, #666): what the page of the list and of one table asks for. */
import { type DictionaryHit, KNOWLEDGE_HITS_MAX, ROUTES } from "@c4visual/api-contract";
import type { ElementKey } from "@c4visual/model";
import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { callApi } from "../../lib/api";
import { KNOWLEDGE_KEY, type KnowledgeReading } from "./knowledge-data";

const which = ({ prepared }: KnowledgeReading) => (prepared ? { prepared: true as const } : {});

/** Without a text the first tables by name. */
export const dictionarySearchQuery = (reading: KnowledgeReading, text: string) =>
  queryOptions({
    queryKey: [...KNOWLEDGE_KEY, "tables", reading.source, reading.prepared, text],
    queryFn: ({ signal }) =>
      callApi(ROUTES.searchDictionary, {
        params: { id: reading.source },
        body: { ...which(reading), ...(text === "" ? {} : { text }) },
        signal,
      }),
    placeholderData: keepPreviousData,
  });

/**
 * The same for a visitor of the public demo, who may call only the search over everything (ADR-0037): it takes a system, so what another list of it has is
 * left out here, and it gives nothing without a text.
 */
export const visitorDictionaryQuery = (
  { source }: KnowledgeReading,
  element: ElementKey | "",
  uploadedAt: string,
  text: string,
) =>
  queryOptions({
    queryKey: [...KNOWLEDGE_KEY, "tables-visitor", source, element, uploadedAt, text],
    queryFn: async ({ signal }) => {
      const { tables } = await callApi(ROUTES.searchKnowledge, {
        body: {
          queries: [text],
          ...(element === "" ? {} : { element }),
          layers: ["tables"],
          limit: KNOWLEDGE_HITS_MAX,
        },
        signal,
      });
      const hits = tables.hits.filter((hit) => hit.source === source).map(({ table }) => table);
      return { tables: hits, total: hits.length, uploadedAt, isCut: tables.more };
    },
    enabled: text !== "" && element !== "",
    placeholderData: keepPreviousData,
    retry: false,
  });

/** One table, with what the model of `ref` knows of it. */
export const dictionaryTableQuery = (reading: KnowledgeReading, table: string, ref: string) =>
  queryOptions({
    queryKey: [...KNOWLEDGE_KEY, "table", reading.source, reading.prepared, table, ref],
    queryFn: ({ signal }) =>
      callApi(ROUTES.dictionaryTable, {
        params: { id: reading.source, table },
        query: { ...which(reading), ref },
        signal,
      }),
  });

export const dictionaryDifferencesQuery = (reading: KnowledgeReading, ref: string) =>
  queryOptions({
    queryKey: [...KNOWLEDGE_KEY, "differences", reading.source, reading.prepared, ref],
    queryFn: ({ signal }) =>
      callApi(ROUTES.dictionaryDifferences, {
        params: { id: reading.source },
        query: { ...which(reading), ref },
        signal,
      }),
  });

/** The three names as somebody would write them in a query. */
export const tableName = ({
  database,
  schema,
  name,
}: Pick<DictionaryHit, "database" | "schema" | "name">) =>
  [database, schema, name].filter((part) => part !== null).join(".");
