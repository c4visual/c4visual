// ADR-0034: MCP sign-in with the company login, in the browser of the compose stack. An MCP
// client finds C4visual in the metadata, registers itself and opens the authorization endpoint; a
// Vertrieb keyuser signs in at the mock IdP, approves on the consent page, and the browser goes
// back to the client's loopback redirect URI with the code. The client redeems it with PKCE and
// calls the MCP tools with the access token; the connection is in the keyuser's token list, and
// revoking it there ends it.
import { createHash, randomBytes } from "node:crypto";
import { oidcUrl } from "./support/env";
import { connectMcp } from "./support/mcp";
import { MOCK_SIGN_IN } from "./support/oidc";
import { expect, test } from "./support/test";
import { t } from "./support/texts";

// The keyuser signs in through the IdP, from the consent page.
test.use({ storageState: { cookies: [], origins: [] } });

/** A loopback redirect URI as a desktop client registers it; the test catches the navigation. */
const REDIRECT = "http://127.0.0.1:59841/oauth/callback";

/** A UI text without its `<b>` markup, as the page draws it. */
function plain(text: string): string {
  return text.replace(/<\/?b>/g, "");
}

test("a keyuser connects an MCP client with the company login and revokes it", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");
  const { request } = page;
  const resource = await (await request.get("/.well-known/oauth-protected-resource/mcp")).json();
  expect(resource.resource).toBe(`${baseURL}/mcp`);
  const [issuer] = resource.authorization_servers as string[];
  const server = await (await request.get("/.well-known/oauth-authorization-server")).json();
  expect(server.issuer).toBe(issuer);

  const registered = await request.post(server.registration_endpoint, {
    data: { client_name: "E2E MCP client", redirect_uris: [REDIRECT] },
  });
  expect(registered.status()).toBe(201);
  const { client_id: clientId } = await registered.json();
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorize = new URL(server.authorization_endpoint);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "e2e-state",
    scope: "read propose",
    resource: resource.resource,
  }).toString();

  let callback: URL | undefined;
  await page.route(`${REDIRECT}**`, async (route) => {
    callback = new URL(route.request().url());
    await route.fulfill({ status: 200, contentType: "text/plain", body: "back in the client" });
  });

  // No session: the consent page's guard sends the browser to the IdP and back.
  await page.goto(authorize.href);
  await expect(page).toHaveURL(new RegExp(`^${oidcUrl().replace(/[.]/g, "\\.")}/realms/c4v/`));
  await page.getByLabel(MOCK_SIGN_IN.username).fill("keyuser-vertrieb");
  await page.getByRole("button", { name: MOCK_SIGN_IN.submit, exact: true }).click();
  await expect(page).toHaveURL(/\/oauth\/consent\?request=/);
  await expect(page.getByRole("heading", { level: 1, name: t("shell.oauth.title") })).toBeVisible();
  await expect(
    page.getByText(
      plain(t("shell.oauth.client", { name: "E2E MCP client", user: "Kai Vertrieb" })),
    ),
  ).toBeVisible();
  await expect(page.getByText(t("shell.oauth.scope.propose"))).toBeVisible();
  await page.getByRole("button", { name: t("shell.oauth.allow"), exact: true }).click();
  await expect.poll(() => callback?.searchParams.get("state")).toBe("e2e-state");
  expect(callback?.searchParams.get("iss")).toBe(issuer);

  const tokens = await request.post(server.token_endpoint, {
    form: {
      grant_type: "authorization_code",
      code: callback?.searchParams.get("code") ?? "",
      client_id: clientId,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
      resource: resource.resource,
    },
  });
  expect(tokens.status()).toBe(200);
  const { access_token: accessToken, scope } = await tokens.json();
  expect(scope).toBe("read propose");

  const client = await connectMcp(baseURL, { authorization: `Bearer ${accessToken}` });
  try {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain("get_process_journey");
  } finally {
    await client.close();
  }

  // The connection is in the keyuser's token list; revoking it there ends it.
  const listed = await (await request.get("/api/v1/api-tokens")).json();
  const connection = (listed.tokens as { id: string; name: string }[]).find(
    (token) => token.name === "E2E MCP client (OAuth)",
  );
  expect(connection).toBeDefined();
  expect((await request.delete(`/api/v1/api-tokens/${connection?.id}`)).status()).toBe(204);
  const refused = await request.post("/mcp", {
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json, text/event-stream",
    },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  });
  expect(refused.status()).toBe(401);
  expect(refused.headers()["www-authenticate"]).toContain("resource_metadata=");
});
