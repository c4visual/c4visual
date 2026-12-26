import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { workspaceFileQuery } from "../views/compiled";
import { isUnreadable, needsText } from "./store-documents";
import { type WorkingCopyStore, withDocumentText } from "./working-copy-store";

/**
 * Loading the texts of documents (`.md`, ADR-0049) into the editor's working copy: the workspace lists
 * them without their texts, so one loads when its file opens, and before it moves.
 */

/** What the panel shows for the open file. */
export type DocumentTextState =
  /** Not a document, or its text is there. */
  | { readonly kind: "ready" }
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly retry: () => void }
  /** Nobody can read the text here: the file can only be deleted or replaced. */
  | { readonly kind: "unreadable"; readonly reason: "encoding" | "size" };

type SetStore = (
  update: (current: WorkingCopyStore | undefined) => WorkingCopyStore | undefined,
) => void;

/** Loads the text of the open file `path` when it is a document without one. */
export function useDocumentText(
  store: WorkingCopyStore | undefined,
  setStore: SetStore,
  path: string | undefined,
): DocumentTextState {
  const document = path === undefined ? undefined : store?.documents?.get(path);
  const base = store?.base ?? null;
  const wanted = base !== null && path !== undefined && needsText(document);
  const query = useQuery({ ...workspaceFileQuery(base ?? "", path ?? ""), enabled: wanted });
  const text = wanted ? query.data : undefined;
  useEffect(() => {
    if (base === null || path === undefined || typeof text !== "string") return;
    setStore((current) => current && withDocumentText(current, base, path, text));
  }, [base, path, text, setStore]);
  if (isUnreadable(document)) {
    return {
      kind: "unreadable",
      reason: document?.unreadable === "encoding" ? "encoding" : "size",
    };
  }
  if (!wanted) return { kind: "ready" };
  // `null`: the server has no text to give although it listed one.
  return query.isError || query.data === null
    ? { kind: "failed", retry: () => void query.refetch() }
    : { kind: "loading" };
}

/** How many texts load at the same time before a folder moves. */
const CONCURRENCY = 6;

/**
 * `store` with the texts of the documents among `paths` loaded, read at its base commit; rejects when
 * one cannot be loaded, so a move happens with every text or not at all.
 */
export async function withDocumentTexts(
  store: WorkingCopyStore,
  paths: readonly string[],
  queryClient: QueryClient,
): Promise<WorkingCopyStore> {
  const { base } = store;
  const missing = paths.filter((path) => needsText(store.documents?.get(path)));
  let next = store;
  for (let start = 0; start < missing.length; start += CONCURRENCY) {
    if (base === null) throw new Error("no commit to load the texts from");
    const texts = await Promise.all(
      missing.slice(start, start + CONCURRENCY).map(async (path) => {
        const text = await queryClient.fetchQuery(workspaceFileQuery(base, path));
        if (typeof text !== "string") throw new Error(`no text for ${path}`);
        return [path, text] as const;
      }),
    );
    for (const [path, text] of texts) next = withDocumentText(next, base, path, text);
  }
  return next;
}
