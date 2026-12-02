// ADR-0034: the consent page of MCP sign-in. The server's authorization endpoint sends the
// browser to `/oauth/consent?request=…`; the page asks the server about the request, shows the
// client, the scopes and where the browser goes next, and follows the redirect of the decision.

import { encodeAuthorizationRequest, type OAuthAuthorizationQuery } from "@c4visual/api-contract";
import { screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, type MockInstance, test, vi } from "vitest";
import { browserNavigation } from "../src/lib/auth";
import {
  type ApiRequest,
  apiCalls,
  apiErrorResponse,
  currentPath,
  json,
  renderApp,
} from "./helpers";

const REQUEST: OAuthAuthorizationQuery = {
  response_type: "code",
  client_id: "A1b2C3d4E5f6G7h8I9j0Kl",
  redirect_uri: "https://claude.ai/api/mcp/auth_callback",
  code_challenge: "x".repeat(43),
  code_challenge_method: "S256",
  // A numeric state reaches the server as the text it is.
  state: "123",
  scope: "read propose",
  resource: "http://localhost:3000/mcp",
};

const ENCODED = encodeAuthorizationRequest(REQUEST) ?? "";
const CONSENT_URL = `/oauth/consent?request=${ENCODED}`;
const CALLBACK = "https://claude.ai/api/mcp/auth_callback?code=abc&state=123";

let replace: MockInstance<(url: string) => void>;

beforeEach(() => {
  replace = vi.spyOn(browserNavigation, "replace").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The consent the server shows for {@link REQUEST}, and the code redirect on `allow`. */
function consentRoutes(requests: ApiRequest[]) {
  return ({ method, url, body }: ApiRequest) => {
    if (!url.startsWith("/api/v1/oauth/authorization")) return undefined;
    requests.push({ method, url, body });
    if (method === "GET") {
      return json(200, {
        status: "consent",
        client: { name: "Claude", redirectTarget: "claude.ai" },
        scopes: ["read", "propose"],
      });
    }
    const { decision } = body as { decision: string };
    return json(200, {
      status: "redirect",
      redirectTo:
        decision === "allow" ? CALLBACK : "https://claude.ai/api/mcp/auth_callback?error=x",
    });
  };
}

describe("the consent page", () => {
  test("shows the client, the scopes and the target, and follows the approval", async () => {
    const requests: ApiRequest[] = [];
    const app = await renderApp({
      url: CONSENT_URL,
      routes: consentRoutes(requests),
    });
    expect(screen.getByRole("heading", { level: 1, name: "MCP-Client verbinden" })).toBeTruthy();
    expect(await screen.findByText(/möchte mit Ihrer Anmeldung als Dirk Mertens/)).toBeTruthy();
    expect(screen.getByText("Claude").tagName).toBe("B");
    expect(screen.getByText("Architektur lesen: Modell, Prozesse, Befunde")).toBeTruthy();
    expect(screen.getByText("Änderungen vorschlagen, nie direkt ändern")).toBeTruthy();
    expect(screen.getByText("claude.ai")).toBeTruthy();
    // The page sent the parameters exactly as the client did: `state` is the text "123".
    expect(new URL(requests[0]?.url ?? "", "http://x").searchParams.get("state")).toBe("123");

    await app.user.click(screen.getByRole("button", { name: "Erlauben" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith(CALLBACK));
    expect(requests[1]).toMatchObject({
      method: "POST",
      body: { ...REQUEST, decision: "allow" },
    });
  });

  test("markup in the client's name stays text", async () => {
    await renderApp({
      url: CONSENT_URL,
      routes: ({ url }) =>
        url.startsWith("/api/v1/oauth/authorization")
          ? json(200, {
              status: "consent",
              client: { name: "<b>IT</b> & Co", redirectTarget: "evil.example" },
              scopes: ["read"],
            })
          : undefined,
    });
    expect((await screen.findByText("<b>IT</b> & Co")).tagName).toBe("B");
    expect(screen.getByText("evil.example")).toBeTruthy();
  });

  test("deny sends the decision, and the browser goes back to the client", async () => {
    const requests: ApiRequest[] = [];
    const app = await renderApp({ url: CONSENT_URL, routes: consentRoutes(requests) });
    await app.user.click(await screen.findByRole("button", { name: "Ablehnen" }));
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("https://claude.ai/api/mcp/auth_callback?error=x"),
    );
    expect(requests[1]?.body).toMatchObject({ decision: "deny" });
  });

  // anyone may register a client and its redirect URI, so the page leaves for it
  // only with the signed-in user's decision. The check answers a consent or an error, and a
  // redirect in its place is not followed.
  test("a redirect in place of the consent is never followed", async () => {
    await renderApp({
      url: CONSENT_URL,
      routes: ({ url }) =>
        url.startsWith("/api/v1/oauth/authorization")
          ? json(200, { status: "redirect", redirectTo: "https://evil.example/cb?error=x" })
          : undefined,
    });
    expect(await screen.findByText(/Die Anfrage konnte nicht bearbeitet werden/)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Erlauben" })).toBeNull();
  });

  test.each([
    [
      "de",
      "Ihre Rolle erlaubt nichts von dem, was dieser MCP-Client anfragt. Er wurde nicht verbunden.",
    ],
    ["en", "Your role allows none of what this MCP client asks for. It was not connected."],
  ] as const)(
    "a request for scopes the role does not allow says so (%s) and never redirects",
    async (locale, text) => {
      await renderApp({
        url: CONSENT_URL,
        locale,
        routes: ({ url }) =>
          url.startsWith("/api/v1/oauth/authorization")
            ? apiErrorResponse(400, "bad_request", { reason: "invalid_scope" })
            : undefined,
      });
      expect((await screen.findByRole("alert")).textContent).toBe(text);
      expect(replace).not.toHaveBeenCalled();
    },
  );

  test.each(["unsupported_response_type", "invalid_request", "invalid_target"])(
    "the server's refusal %s is the invalid note, not a redirect",
    async (reason) => {
      await renderApp({
        url: CONSENT_URL,
        routes: ({ url }) =>
          url.startsWith("/api/v1/oauth/authorization")
            ? apiErrorResponse(400, "bad_request", { reason })
            : undefined,
      });
      expect(await screen.findByText(/Diese Verbindungsanfrage ist ungültig/)).toBeTruthy();
      expect(replace).not.toHaveBeenCalled();
    },
  );

  test("an invalid request shows a note and never redirects", async () => {
    await renderApp({
      url: CONSENT_URL,
      locale: "en",
      routes: ({ url }) =>
        url.startsWith("/api/v1/oauth/authorization")
          ? apiErrorResponse(400, "bad_request")
          : undefined,
    });
    expect(await screen.findByText(/This connection request is invalid/)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  test.each(["invalid_client", "unsupported_response_type", "invalid_request"])(
    "the server's error parameter %s and a broken request need no API call",
    async (reason) => {
      const app = await renderApp({ url: `/oauth/consent?error=${reason}` });
      expect(await screen.findByText(/Diese Verbindungsanfrage ist ungültig/)).toBeTruthy();
      expect(apiCalls(app.fetchMock).filter((call) => call.includes("/oauth/"))).toEqual([]);
      expect(replace).not.toHaveBeenCalled();
    },
  );

  test("MCP sign-in turned off: the page says so", async () => {
    await renderApp({ url: CONSENT_URL });
    expect(await screen.findByText(/in dieser Installation ausgeschaltet/)).toBeTruthy();
  });

  test("without a session the sign-in opens and comes back with the request", async () => {
    const app = await renderApp({ url: CONSENT_URL, session: null });
    expect(currentPath(app.router)).toBe("/login");
    expect((app.router.state.location.search as { returnTo?: string }).returnTo).toBe(CONSENT_URL);
  });

  test("a user without a role sees the no-access page", async () => {
    await renderApp({ url: CONSENT_URL, session: { ...sessionWithoutRole() } });
    expect(await screen.findByRole("heading", { level: 1, name: "Kein Zugriff" })).toBeTruthy();
  });
});

function sessionWithoutRole() {
  return {
    user: { id: "u-anna", displayName: "Anna" },
    role: null,
    departments: [],
    aiAvailable: false,
    gitHttp: true,
  };
}
