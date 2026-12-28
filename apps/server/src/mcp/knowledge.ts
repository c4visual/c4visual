import { createHash } from "node:crypto";
import type { KnowledgePageGoneDetails } from "@c4visual/api-contract";
import type { McpContext, McpKnowledge, McpKnowledgeRefused } from "@c4visual/mcp";
import type { Principal } from "../auth/permissions.ts";
import { ApiProblem } from "../errors.ts";
import type { KnowledgeSourceService } from "../knowledge/sources.ts";
import { refPageUrl } from "./documents.ts";

// Knowledge sources and dictionaries for the MCP tools (ADR-0053). Whoever calls, a client with an AI behind it reads: so `ai` is always true, and the answer
// "no" of a source holds also for somebody who signed in with a session (`KnowledgeSourceService.readable`).

export interface McpKnowledgeDependencies {
  readonly sources: Pick<KnowledgeSourceService, "about" | "tree" | "page" | "tables" | "table">;
  /** `C4V_PUBLIC_URL`, for the addresses of the pages. */
  readonly publicUrl: string;
}

export function mcpKnowledge(
  { sources, publicUrl }: McpKnowledgeDependencies,
  principal: Principal,
): Required<Pick<McpContext, "knowledge">> {
  const reader = { principal, ai: true } as const;
  const inUse = { prepared: false } as const;
  const knowledge: McpKnowledge = {
    sources: (ref, elements) => sources.about(reader, ref, elements),
    pages: (source, level) => refusable(sources.tree(reader, source, level)),
    page: (source, page) =>
      refusable(
        sources.page(reader, source, page, inUse).then((read) => ({
          ...read,
          content: createHash("sha256").update(read.text).digest("hex"),
        })),
      ),
    tables: (source, text) => refusable(sources.tables(reader, source, { text })),
    table: (source, table, ref) =>
      refusable(sources.table(reader, source, table, { ...inUse, ref })),
    address: (ref, source, page) =>
      `${refPageUrl(publicUrl, ref)}/e/knowledge/${source}${page === undefined ? "" : `/${page}`}`,
  };
  return { knowledge };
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
