/** The tables of a dictionary (#664, #666): what the page of the list and of one table asks for. */
import { ROUTES } from "@c4visual/api-contract";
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
