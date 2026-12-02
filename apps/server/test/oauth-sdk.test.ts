// ADR-0034: an MCP client signs in with the company login, end to end. The MCP SDK's own
// OAuth client (as Claude Code and other clients use it) finds C4visual in the 401's metadata,
// registers itself, opens the consent page; the user signs in at the mock IdP (the provider of
// the E2E stack) and approves, as the web app's consent page does with the session; the SDK
// redeems the code with PKCE and calls the MCP tools with the access token.

import { decodeAuthorizationRequest } from "@c4visual/api-contract";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { afterAll, beforeAll, expect, test } from "vitest";
import { roleMappings } from "../src/db/schema.ts";
import { useTestServer } from "./helpers.ts";
import { MockOidcProvider } from "./mock-oidc-provider.ts";
import { oidcLogin } from "./oidc-login.ts";

const startServer = useTestServer({ warm: true });
let provider: MockOidcProvider;

beforeAll(async () => {
  provider = await MockOidcProvider.start();
});
afterAll(() => provider.close());

/** The deployment's public URL; the test's fetch sends it to the listening server. */
const PUBLIC_URL = "http://localhost:3000";
const REDIRECT = "http://127.0.0.1:33418/callback";

/** An MCP client's OAuth state in memory, as a desktop client keeps it on disk. */
class MemoryProvider implements OAuthClientProvider {
  client: OAuthClientInformationMixed | undefined;
  saved: OAuthTokens | undefined;
  verifier = "";
  authorizationUrl: URL | undefined;

  get redirectUrl() {
    return REDIRECT;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "SDK test client",
      redirect_uris: [REDIRECT],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  clientInformation() {
    return this.client;
  }

  saveClientInformation(information: OAuthClientInformationMixed) {
    this.client = information;
  }

  tokens() {
    return this.saved;
  }

  saveTokens(tokens: OAuthTokens) {
    this.saved = tokens;
  }

  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url;
  }

  saveCodeVerifier(verifier: string) {
    this.verifier = verifier;
  }

  codeVerifier() {
    return this.verifier;
  }
}

test("the MCP SDK signs in through the consent page and the company IdP", async () => {
  const server = await startServer({ config: { oidc: provider.config() } });
  await server.db.insert(roleMappings).values({ idpGroup: "it-architects", role: "expert" });
  provider.user = { sub: "erik", name: "Erik Expert", groups: ["it-architects"] };
  const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
  // Everything the client fetches at the public URL reaches the listening server.
  const fetchFn: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return fetch(url.replace(PUBLIC_URL, base), init);
  };

  const oauth = new MemoryProvider();
  const mcpUrl = new URL("/mcp", PUBLIC_URL);
  const first = new StreamableHTTPClientTransport(mcpUrl, { authProvider: oauth, fetch: fetchFn });
  await expect(
    new Client({ name: "c4visual-test", version: "0.0.0" }).connect(first),
  ).rejects.toThrow(/unauthorized/i);

  // The SDK registered itself and sent the user to the consent page with PKCE and the resource.
  const authorize = oauth.authorizationUrl;
  if (authorize === undefined) throw new Error("the SDK opened no authorization URL");
  expect(`${authorize.origin}${authorize.pathname}`).toBe(`${PUBLIC_URL}/oauth/authorize`);
  const query = Object.fromEntries(authorize.searchParams);
  expect(query).toMatchObject({
    response_type: "code",
    client_id: oauth.client?.client_id,
    code_challenge_method: "S256",
    redirect_uri: REDIRECT,
    resource: `${PUBLIC_URL}/mcp`,
  });

  // The authorization endpoint checks the request and sends the browser to the consent page.
  const start = await server.app.inject({
    method: "GET",
    url: `${authorize.pathname}${authorize.search}`,
  });
  expect(start.statusCode).toBe(302);
  const page = new URL(start.headers.location ?? "");
  expect(`${page.origin}${page.pathname}`).toBe(`${PUBLIC_URL}/oauth/consent`);
  const params = decodeAuthorizationRequest(page.searchParams.get("request"));
  expect(params).toEqual(query);
  if (params === null) throw new Error("no request on the consent page");

  // No session yet: the web app's guard signs the user in at the IdP and comes back.
  const returnTo = `${page.pathname}${page.search}`;
  const login = await oidcLogin(server.app, { returnTo });
  expect(login.response.headers.location).toBe(`${PUBLIC_URL}${returnTo}`);
  const cookie = login.cookie ?? "";

  const consent = await server.app.inject({
    method: "GET",
    url: `/api/v1/oauth/authorization?${new URLSearchParams(params)}`,
    headers: { cookie },
  });
  expect(consent.json()).toEqual({
    status: "consent",
    client: { name: "SDK test client", redirectTarget: "127.0.0.1:33418" },
    scopes: ["read", "propose"],
  });
  const allowed = await server.app.inject({
    method: "POST",
    url: "/api/v1/oauth/authorization",
    headers: { cookie },
    payload: { ...params, decision: "allow" },
  });
  const callback = new URL(allowed.json().redirectTo);
  expect(`${callback.origin}${callback.pathname}`).toBe(REDIRECT);

  await first.finishAuth(callback.searchParams.get("code") ?? "");
  expect(oauth.saved).toMatchObject({ token_type: "Bearer", scope: "read propose" });

  const client = new Client({ name: "c4visual-test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(mcpUrl, { authProvider: oauth, fetch: fetchFn }),
  );
  try {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain("get_process_journey");
  } finally {
    await client.close();
  }
});
