import { WriteDepartmentTextSchema } from "@c4visual/api-contract";
import { createMcpServer, renderMcpMessage } from "@c4visual/mcp";
import type { GitWorkspace } from "@c4visual/workspace";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ValueStreamReportService } from "../ai/value-stream-report.ts";
import { requireAuth } from "../auth/access.ts";
import { authorOf } from "../auth/author.ts";
import type { ProcessCommentService } from "../comments/service.ts";
import type { Database } from "../db/client.ts";
import { apiError } from "../errors.ts";
import { type McpProposals, mcpLocale, serverMcpContext } from "../mcp/context.ts";
import type { McpDocuments } from "../mcp/documents.ts";
import { isOfDemo, type McpKnowledgeDependencies } from "../mcp/knowledge.ts";
import type { ModelService } from "../model/model-service.ts";
import type { ProposalService } from "../proposals/proposal-service.ts";
import { buildInfo } from "../version.ts";
import { compareDependencies } from "./compare.ts";
import { addRoute, ROUTES } from "./descriptors.ts";

/**
 * Body limit of one MCP request. `validate_dsl` accepts up to 5 MB of file content
 * (packages/mcp); JSON escaping adds to that.
 */
export const MCP_BODY_LIMIT = 8 * 1024 * 1024;

/** Request headers the MCP transport never sees: credentials, and what Fastify already handled. */
const HIDDEN_HEADERS = new Set([
  "authorization",
  "cookie",
  "host",
  "connection",
  "keep-alive",
  "content-length",
  "transfer-encoding",
]);

/** The JSON-RPC error the SDK's stateless examples answer GET and DELETE with. */
const METHOD_NOT_ALLOWED = {
  jsonrpc: "2.0",
  error: { code: -32000, message: "Method not allowed: this endpoint is stateless, use POST" },
  id: null,
} as const;

/** The Fastify request as a web `Request` without a body (the parsed body travels separately). */
function webRequest(request: FastifyRequest, base: string): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined || HIDDEN_HEADERS.has(name)) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  return new Request(new URL(request.url, base), { method: request.method, headers });
}

function methodNotAllowed(_request: FastifyRequest, reply: FastifyReply) {
  return reply.code(405).header("allow", "POST").send(METHOD_NOT_ALLOWED);
}

export interface McpRouteDependencies {
  readonly db: Database;
  readonly models: ModelService;
  /** The one proposal writer, for `propose_change` (ADR-0023). */
  readonly proposals: ProposalService;
  /** The comments on processes, for `list_process_comments` (ADR-0044). */
  readonly processComments?: ProcessCommentService | undefined;
  /** The repository, for `compare_refs` (merge base, commit counts, trailers). */
  readonly workspace: () => Promise<GitWorkspace>;
  readonly publicUrl: string;
  /** The value stream reports, for `get_value_stream_report` (ADR-0045). */
  readonly valueStreamReports?: ValueStreamReportService;
  /** The state of documents and the open reports of readers, for the tools that name documents. */
  readonly approvals: McpDocuments["approvals"];
  readonly readerReports: McpDocuments["reports"];
  /** Knowledge sources and dictionaries (ADR-0053). */
  readonly knowledge: Pick<McpKnowledgeDependencies, "sources" | "search" | "documents">;
}

/**
 * The MCP endpoint (ADR-0013, overview §2): the tools of `@c4visual/mcp` over Streamable HTTP at
 * `POST /mcp`, stateless (a new server and transport per request, JSON answers instead of SSE):
 * the read tools and `propose_change`, which creates a proposal through `ProposalService`
 * (transport and origin `mcp`; never a write to the target, invariant 10). Access control has
 * authenticated the caller (session cookie or `Authorization: Bearer` API token, viewer and up,
 * scope `read`) before the handler runs; the tools check `authorize` on top (`propose` needs the
 * token scope `propose` and the role's department scope). Browsers may call it only from the
 * app's own origin (`C4V_PUBLIC_URL`): MCP requires an `Origin` check against DNS rebinding.
 */
export function registerMcpRoutes(app: FastifyInstance, deps: McpRouteDependencies): void {
  const { models, publicUrl } = deps;
  const ownOrigin = new URL(publicUrl).origin;
  const proposals: McpProposals = {
    service: deps.proposals,
    author: (userId) => authorOf(deps.db, userId),
    publicUrl,
  };
  const compare = compareDependencies(deps);
  const documents = { approvals: deps.approvals, reports: deps.readerReports, publicUrl };

  addRoute(
    app,
    ROUTES.mcp,
    async (request, reply) => {
      const auth = requireAuth(request);
      const origin = request.headers.origin;
      if (origin !== undefined && origin !== ownOrigin) {
        return reply.code(403).send(apiError("forbidden", "Origin not allowed"));
      }
      const { lang } = (request.query ?? {}) as { lang?: unknown };
      const locale = mcpLocale(lang, request.headers["accept-language"]);
      const server = createMcpServer(
        serverMcpContext({
          auth,
          models,
          proposals,
          compare,
          processComments: deps.processComments,
          reports: deps.valueStreamReports,
          documents,
          knowledge: {
            ...deps.knowledge,
            models,
            publicUrl,
            isDemo: (ref) => isOfDemo(ref, deps),
            isGone: () => request.raw.socket?.destroyed === true,
            onTimeout: (error) =>
              request.log.warn({ err: error }, "a search of an mcp client took too long"),
          },
          locale,
          onError: (error, tool) => request.log.error({ err: error, tool }, "mcp tool failed"),
        }),
        { version: buildInfo().version },
      );
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      try {
        await server.connect(transport);
        const dispatch = transport.onmessage?.bind(transport);
        // Public Transport callback: headers/protocol/JSON-RPC validation still run in the SDK.
        // Never register an interview tool, widen propose_change, or inspect DSL file contents.
        const fallback = z.strictObject({ operation: WriteDepartmentTextSchema });
        transport.onmessage = (message, extra) => {
          const call = CallToolRequestSchema.safeParse(message);
          if (
            "id" in message &&
            "method" in message &&
            call.success &&
            call.data.params.name === "write_department_text" &&
            fallback.safeParse(call.data.params.arguments).success
          ) {
            void transport
              .send(
                {
                  jsonrpc: "2.0",
                  id: message.id,
                  result: {
                    isError: true,
                    content: [
                      {
                        type: "text",
                        text: JSON.stringify({
                          error: {
                            code: "invalid_edit",
                            message: renderMcpMessage(
                              { key: "interview.ordinaryTransport" },
                              locale,
                            ),
                          },
                        }),
                      },
                    ],
                  },
                },
                { relatedRequestId: message.id },
              )
              .catch((error) => transport.onerror?.(error));
          } else dispatch?.(message, extra);
        };
        const response = await transport.handleRequest(webRequest(request, publicUrl), {
          parsedBody: request.body,
        });
        const body = await response.text();
        reply.code(response.status);
        for (const [name, value] of response.headers) reply.header(name, value);
        return body === "" ? reply.send() : reply.send(body);
      } finally {
        await server.close();
      }
    },
    { bodyLimit: MCP_BODY_LIMIT },
  );

  addRoute(app, ROUTES.mcpStream, methodNotAllowed);
  addRoute(app, ROUTES.mcpSession, methodNotAllowed);
}
