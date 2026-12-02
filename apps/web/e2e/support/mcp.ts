/**
 * The MCP endpoint of the deployment (`POST /mcp`, Streamable HTTP, ADR-0013) through the MCP
 * SDK's own client, as Claude and other MCP clients use it: `mcp.spec.ts` with the admin's
 * session cookie, `writes/mcp-propose-change.spec.ts` with a keyuser's API token.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect } from "./test";

/** What `callTool` answers. */
export type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

/**
 * An MCP client on `<baseURL>/mcp` with English results (`?lang=en`), authenticated by `headers`
 * alone (`cookie` for a session, `authorization: Bearer <token>` for an API token). Close it at
 * the end of the test.
 */
export async function connectMcp(
  baseURL: string,
  headers: Record<string, string>,
): Promise<Client> {
  const client = new Client({ name: "c4visual-e2e", version: "0.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL("/mcp?lang=en", baseURL), {
    requestInit: { headers },
  });
  await client.connect(transport);
  return client;
}

/** The text block of a tool's answer, as JSON (success and error answers alike). */
function textJson(result: ToolResult): Record<string, unknown> {
  const [content] = result.content as { type: string; text?: string }[];
  expect(content?.type).toBe("text");
  return JSON.parse(content?.text ?? "{}");
}

/** The JSON a tool answered with; fails the test on an error answer. */
export function toolJson(result: ToolResult): Record<string, unknown> {
  expect(result.isError ?? false, JSON.stringify(result.content)).toBe(false);
  return textJson(result);
}

/** A tool's error answer (`{ error: { code, message, diagnostics? } }` of packages/mcp). */
export interface ToolError {
  readonly code: string;
  readonly message: string;
  readonly diagnostics?: readonly Record<string, unknown>[];
}

/** The error a tool answered with; fails the test on a successful answer. */
export function toolError(result: ToolResult): ToolError {
  expect(result.isError ?? false, JSON.stringify(result.content)).toBe(true);
  const { error } = textJson(result) as { error?: ToolError };
  expect(error, JSON.stringify(result.content)).toBeDefined();
  return error as ToolError;
}
