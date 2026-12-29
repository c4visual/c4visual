import { createHash } from "node:crypto";
import { KNOWLEDGE_HITS_MAX, type KnowledgePageGoneDetails, refKind } from "@c4visual/api-contract";
import type {
  McpCompiled,
  McpContext,
  McpDocumentHit,
  McpKnowledge,
  McpKnowledgeFound,
  McpKnowledgeQuery,
  McpKnowledgeRefused,
} from "@c4visual/mcp";
import { compareStrings, type DocumentKey, elementsOfKind } from "@c4visual/model";
import type { GitWorkspace } from "@c4visual/workspace";
import type { Principal } from "../auth/permissions.ts";
import { findErrorCode } from "../db/errors.ts";
import type { DocumentSearch } from "../documents/search.ts";
import { ApiProblem } from "../errors.ts";
import type { KnowledgeSourceService } from "../knowledge/sources.ts";
import type { CompiledRef, ModelService } from "../model/model-service.ts";
import { isNearSystem, type KnowledgeSearch, namesOf } from "../search/knowledge-search.ts";
import { refPageUrl } from "./documents.ts";

// Knowledge sources and dictionaries for the MCP tools (ADR-0053). Whoever calls, a client with an AI behind it reads: so `ai` is always true, and the answer
// "no" of a source holds also for somebody who signed in with a session (`KnowledgeSourceService.readable`).

export interface McpKnowledgeDependencies {
  readonly sources: Pick<KnowledgeSourceService, "about" | "tree" | "page" | "tables" | "table">;
  readonly search: Pick<KnowledgeSearch, "search">;
  /** The search over the documents of any version (#566): the other one has those of `main` only. */
  readonly documents: Pick<DocumentSearch, "search">;
  readonly models: Pick<ModelService, "getCompiled">;
  /** `C4V_PUBLIC_URL`, for the addresses of the pages. */
  readonly publicUrl: string;
  /** Whether a version, a commit id too, is one of the demo company: it has the same keys as others, and none of the install's sources. */
  readonly isDemo: (ref: string) => Promise<boolean>;
  /** Nobody waits for the answer any more. */
  readonly isGone: () => boolean;
  /** A search the database gave up, for the log. */
  readonly onTimeout: (error: unknown) => void;
}

export function mcpKnowledge(
  deps: McpKnowledgeDependencies,
  principal: Principal,
): Required<Pick<McpContext, "knowledge">> {
  const { sources, publicUrl, isDemo } = deps;
  const reader = { principal, ai: true } as const;
  const inUse = { prepared: false } as const;
  const knowledge: McpKnowledge = {
    sources: async (ref, elements) =>
      (await isDemo(ref)) ? [] : sources.about(reader, ref, elements),
    pages: (source, level) => refusable(sources.tree(reader, source, level)),
    page: (source, page) =>
      refusable(
        sources.page(reader, source, page, inUse).then((read) => ({
          ...read,
          // With where its links lead, which can change while the text stays.
          content: createHash("sha256")
            .update(JSON.stringify([read.text, read.links]))
            .digest("hex"),
        })),
      ),
    tables: (source, text) => refusable(sources.tables(reader, source, { text })),
    table: (source, table, ref) =>
      refusable(sources.table(reader, source, table, { ...inUse, ref })),
    search: async (compiled, query) => {
      try {
        return await found(deps, reader, compiled, query);
      } catch (error) {
        // Too many others wait, or too many texts have these words: neither is a failure.
        if (error instanceof ApiProblem && error.code === "service_unavailable") return "busy";
        if (findErrorCode(error, TIMED_OUT) === undefined) throw error;
        deps.onTimeout(error);
        return "busy";
      }
    },
    address: (ref, source, below) =>
      `${refPageUrl(publicUrl, ref)}/e/knowledge/${source}${below === undefined ? "" : `/${below}`}`,
  };
  return { knowledge };
}

/**
 * Tables and pages as they are today, of the systems the version has, and its documents as **this** version has them: the tool names its commit and says of each
 * how it stands there. So the commit is asked for and never the name, which may stand for another one by now. The search over all layers has the documents of
 * `main` as it is when it looks; when that is another commit, those of the version come from the search on „Anleitungen“. The demo company's versions have
 * documents of their own and none of the sources; they go by their name, since the company may have the same commit.
 */
async function found(
  { search, documents, models, isGone }: McpKnowledgeDependencies,
  reader: { readonly principal: Principal; readonly ai: true },
  { ref, commit, result }: McpCompiled,
  query: McpKnowledgeQuery,
): Promise<McpKnowledgeFound> {
  if (commit === undefined) throw new Error("a version of the server has a commit");
  const isDemo = refKind(ref) === "demo";
  const isMain = async () => (await models.getCompiled("main"))?.commit === commit;
  const wantsDocuments = query.layers.includes("documents");
  const wasMain = wantsDocuments && !isDemo && (await isMain());
  const layers = query.layers.filter((layer) => layer !== "documents" || wasMain);
  const user = reader.principal.userId;
  const answer =
    layers.length === 0
      ? NOTHING
      : await search.search(
          reader,
          { ...query, queries: [...query.queries], layers, ref: isDemo ? ref : commit },
          user,
          isGone,
        );
  const names = layers.includes("tables") ? namesOf(query.queries) : [];
  // `main` never comes back to a commit it has left: what it is afterwards, it was while the search looked.
  if (!wantsDocuments || (wasMain && (await isMain()))) return { ...answer, names };
  const version = { commit, result };
  return {
    ...answer,
    names,
    documents: await documentsIn(documents, version, query, user, isGone),
    // These are found by words.
    by: layers.includes("pages") ? answer.by : "words",
  };
}

/** The documents of a version by the words of each search, joined as `KnowledgeSearch` joins them: each place is worth 1 / (60 + place). */
async function documentsIn(
  documents: McpKnowledgeDependencies["documents"],
  compiled: CompiledRef,
  { queries, element, limit }: McpKnowledgeQuery,
  user: string,
  isGone: () => boolean,
): Promise<McpKnowledgeFound["documents"]> {
  const { model } = compiled.result;
  const isIn = isNearSystem(model, element);
  const among = elementsOfKind(model, "document")
    .map(({ key }) => key as DocumentKey)
    .filter(isIn);
  const best = new Map<DocumentKey, { hit: McpDocumentHit; place: number; worth: number }>();
  let isCut = false;
  for (const query of queries) {
    const request = { query, documents: among, limit: KNOWLEDGE_HITS_MAX };
    const { hits, total } = await documents.search(compiled, request, user, isGone);
    isCut ||= total > hits.length;
    for (const [place, { document, passage }] of hits.entries()) {
      const known = best.get(document);
      const worth = (known?.worth ?? 0) + 1 / (61 + place);
      const isBetter = known === undefined || place < known.place;
      best.set(
        document,
        isBetter ? { hit: { document, passage }, place, worth } : { ...known, worth },
      );
    }
  }
  const hits = [...best.values()]
    .sort((a, b) => b.worth - a.worth || compareStrings(a.hit.document, b.hit.document))
    .map(({ hit }) => hit);
  return { hits: hits.slice(0, limit), more: isCut || hits.length > limit };
}

/** PostgreSQL ended a statement that took too long. */
const TIMED_OUT: ReadonlySet<string> = new Set(["57014"]);

const NOTHING: Omit<McpKnowledgeFound, "names"> = {
  documents: { hits: [], more: false },
  tables: { hits: [], more: false },
  pages: { hits: [], more: false },
  systems: [],
  complete: true,
  by: "words",
};

/** The commits only the demo company has, and its refs. A commit that `main` or another ref of the company has too is the company's. */
export async function isOfDemo(
  ref: string,
  {
    models,
    workspace,
  }: {
    readonly models: Pick<ModelService, "listRefs">;
    readonly workspace: () => Promise<GitWorkspace>;
  },
): Promise<boolean> {
  if (refKind(ref) === "demo") return true;
  if (!/^[0-9a-f]{40,64}$/.test(ref)) return false;
  const refs = await models.listRefs();
  const demos = refs.filter(({ kind }) => kind === "demo");
  if (demos.length === 0) return false;
  const git = await workspace();
  const isIn = async (heads: typeof refs) => {
    for (const { commit } of heads) if (await git.isAncestor(ref, commit)) return true;
    return false;
  };
  return (await isIn(demos)) && !(await isIn(refs.filter(({ kind }) => kind !== "demo")));
}

/** What the service refuses, as an answer; anything else is a failure and stays one. */
async function refusable<Answer>(work: Promise<Answer>): Promise<Answer | McpKnowledgeRefused> {
  try {
    return await work;
  } catch (error) {
    if (!(error instanceof ApiProblem)) throw error;
    if (error.code === "knowledge_not_for_ai") return { refused: "not_for_ai" };
    if (error.code === "not_found") return { refused: "not_found" };
    if (error.code === "knowledge_page_gone") {
      return { refused: "gone", since: (error.details as KnowledgePageGoneDetails).since };
    }
    throw error;
  }
}
