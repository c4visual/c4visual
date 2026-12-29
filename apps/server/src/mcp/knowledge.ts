import { createHash } from "node:crypto";
import { type KnowledgePageGoneDetails, refKind } from "@c4visual/api-contract";
import type { McpContext, McpKnowledge, McpKnowledgeRefused } from "@c4visual/mcp";
import type { GitWorkspace } from "@c4visual/workspace";
import type { Principal } from "../auth/permissions.ts";
import { ApiProblem } from "../errors.ts";
import type { KnowledgeSourceService } from "../knowledge/sources.ts";
import type { ModelService } from "../model/model-service.ts";
import { refPageUrl } from "./documents.ts";

// Knowledge sources and dictionaries for the MCP tools (ADR-0053). Whoever calls, a client with an AI behind it reads: so `ai` is always true, and the answer
// "no" of a source holds also for somebody who signed in with a session (`KnowledgeSourceService.readable`).

export interface McpKnowledgeDependencies {
  readonly sources: Pick<KnowledgeSourceService, "about" | "tree" | "page" | "tables" | "table">;
  /** `C4V_PUBLIC_URL`, for the addresses of the pages. */
  readonly publicUrl: string;
  /** Whether a version, a commit id too, is one of the demo company: it has the same keys as others, and none of the install's sources. */
  readonly isDemo: (ref: string) => Promise<boolean>;
}

export function mcpKnowledge(
  { sources, publicUrl, isDemo }: McpKnowledgeDependencies,
  principal: Principal,
): Required<Pick<McpContext, "knowledge">> {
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
    address: (ref, source, below) =>
      `${refPageUrl(publicUrl, ref)}/e/knowledge/${source}${below === undefined ? "" : `/${below}`}`,
  };
  return { knowledge };
}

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
