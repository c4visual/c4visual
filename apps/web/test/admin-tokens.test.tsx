import type { AdminApiToken, UserRole } from "@c4visual/api-contract";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { formatDate } from "../src/features/account/api-tokens";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import { holds } from "./settle";

const URL = "/admin/api-tokens";
const ROUTE = "/api/v1/admin/api-tokens";
const DAY = 24 * 60 * 60 * 1000;
const UUID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const LOGIN = "2026-08-12T09:00:00.000Z";

function adminToken(
  n: number,
  name: string,
  owner: AdminApiToken["owner"],
  overrides: Partial<AdminApiToken> = {},
): AdminApiToken {
  const now = Date.now();
  return {
    id: UUID(n),
    name,
    scopes: ["read"],
    createdAt: new Date(now - 10 * DAY).toISOString(),
    expiresAt: new Date(now + 80 * DAY).toISOString(),
    lastUsedAt: null,
    owner,
    ...overrides,
  };
}

const ANNA = {
  id: UUID(1),
  displayName: "Anna Weber",
  email: "anna@example.com",
  lastLoginAt: LOGIN,
};
const BEN = { id: UUID(2), displayName: "Ben Krause", email: null, lastLoginAt: null };

/** Oldest first, as the server sends them: Ben's, Anna's, and Anna's expired one. */
function tokens(): AdminApiToken[] {
  const now = Date.now();
  return [
    adminToken(1, "Laptop", BEN, { scopes: ["read", "propose"] }),
    adminToken(2, "CI-Pipeline", ANNA, {
      scopes: ["commit", "read"],
      lastUsedAt: new Date(now - 3 * DAY - 60_000).toISOString(),
    }),
    adminToken(3, "Alt", ANNA, { expiresAt: new Date(now - DAY).toISOString() }),
  ];
}

interface TokenServer {
  readonly routes: (request: ApiRequest) => Response | undefined;
  readonly requests: ApiRequest[];
}

/**
 * The admin token routes over a list in memory, with revoking all tokens of a user;
 * `revoke`, `revokeAll` and `list` override the answers.
 */
function tokenServer(
  initial: readonly AdminApiToken[] = tokens(),
  options: {
    readonly list?: () => Response | undefined;
    readonly revoke?: (id: string) => Response | undefined;
    readonly revokeAll?: (userId: string) => Response | undefined;
  } = {},
): TokenServer {
  let list = [...initial];
  const requests: ApiRequest[] = [];
  const routes = (request: ApiRequest): Response | undefined => {
    const all = /^\/api\/v1\/admin\/users\/([^/]+)\/api-tokens$/.exec(request.url);
    if (all?.[1] !== undefined && request.method === "DELETE") {
      requests.push(request);
      const userId = decodeURIComponent(all[1]);
      const answer = options.revokeAll?.(userId);
      if (answer !== undefined) return answer;
      const revoked = list.filter((item) => item.owner.id === userId).length;
      list = list.filter((item) => item.owner.id !== userId);
      return json(200, { revoked });
    }
    if (!request.url.startsWith(ROUTE)) return undefined;
    requests.push(request);
    if (request.method === "GET") return options.list?.() ?? json(200, { tokens: [...list] });
    if (request.method === "DELETE") {
      const id = decodeURIComponent(request.url.split("/").at(-1) ?? "");
      const answer = options.revoke?.(id);
      if (answer?.status === 404) list = list.filter((item) => item.id !== id);
      if (answer !== undefined) return answer;
      if (!list.some((item) => item.id === id)) return apiErrorResponse(404, "not_found");
      list = list.filter((item) => item.id !== id);
      return new Response(null, { status: 204 });
    }
    return undefined;
  };
  return { routes, requests };
}

async function openPage(
  options: {
    readonly role?: UserRole;
    readonly server?: TokenServer;
    readonly url?: string;
    readonly locale?: "de" | "en";
  } = {},
) {
  const server = options.server ?? tokenServer();
  const app = await renderApp({
    url: options.url ?? URL,
    locale: options.locale,
    session: session({ role: options.role ?? "admin" }),
    routes: server.routes,
  });
  return { ...app, server };
}

function panel() {
  return screen.getByRole("region", { name: "Tokens" });
}

/** The person and name of each row. */
function rows(): string[][] {
  return within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .slice(0, 3)
        .map((cell) => cell.textContent ?? ""),
    );
}

describe("all API tokens page", () => {
  test("lists every user's tokens by person, then name, with the leaver hints", async () => {
    await openPage();
    await screen.findByRole("table");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("API-Tokens (alle)");
    const tabs = screen.getByRole("navigation", { name: "Administration" });
    expect(
      within(tabs).getByRole("link", { name: "API-Tokens" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(
      screen.getByText("Gruppen gelten bis zum Widerruf.").closest("[role=note]"),
    ).toBeTruthy();
    expect(within(panel()).getByText("3 Tokens · 2 Personen")).toBeTruthy();
    expect(
      within(screen.getByRole("table"))
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual([
      "Person",
      "Name",
      "Berechtigungen",
      "Angelegt",
      "Läuft ab",
      "Zuletzt genutzt",
      "Aktion",
    ]);
    const login = `Letzte Anmeldung ${formatDate("de", LOGIN)}`;
    // "Alle Tokens widerrufen" on the first row of a person with two or more tokens.
    expect(rows()).toEqual([
      [`Anna Weber${login}Alle Tokens widerrufen`, "Alt", "Lesen"],
      [`Anna Weber${login}`, "CI-Pipeline", "LesenÄndern"],
      ["Ben Krausenie angemeldet", "Laptop", "LesenVorschlagen"],
    ]);
    // The expired token stays listed in text-3 with "abgelaufen" and "Entfernen".
    const expired = screen.getByText("Alt").closest("tr") as HTMLElement;
    expect(expired.className).toContain("text-text-3");
    expect(within(expired).getByText("abgelaufen").getAttribute("data-tone")).toBe("neutral");
    expect(
      within(expired).getByRole("button", { name: "Token „Alt“ von Anna Weber entfernen" }),
    ).toBeTruthy();
    const used = screen.getByText("CI-Pipeline").closest("tr") as HTMLElement;
    expect(within(used).getByText("vor 3 Tagen")).toBeTruthy();
    expect(screen.getAllByText(formatDate("de", LOGIN))[0]?.tagName).toBe("TIME");
  });

  test("the search filters by person or name and lives in the URL", async () => {
    const { user, router } = await openPage();
    await screen.findByRole("table");
    const field = within(panel()).getByRole("searchbox", { name: "Nach Person oder Name filtern" });
    await user.type(field, "krause");
    await waitFor(() => expect(router.state.location.search).toEqual({ q: "krause" }));
    expect(rows().map((row) => row[1])).toEqual(["Laptop"]);

    await user.clear(field);
    await user.type(field, "niemand");
    expect(await within(panel()).findByText("Keine Tokens für „niemand“.")).toBeTruthy();
  });

  test("a shared link opens with its search", async () => {
    await openPage({ url: `${URL}?q=pipeline` });
    await screen.findByRole("table");
    expect(rows().map((row) => row[1])).toEqual(["CI-Pipeline"]);
  });

  test("revokes after a confirmation that names the owner", async () => {
    const { user, server } = await openPage();
    await screen.findByRole("table");
    await user.click(
      screen.getByRole("button", { name: "Token „Laptop“ von Ben Krause widerrufen" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Token „Laptop“ von Ben Krause widerrufen?",
    });
    expect(within(dialog).getByText("Der Widerruf steht im Protokoll.")).toBeTruthy();
    expect(server.requests.filter((request) => request.method === "DELETE")).toEqual([]);

    const confirm = within(dialog).getByRole("button", { name: "Widerrufen" });
    // A short confirm dialog's footer: the 1px top border of the leave dialogs.
    expect(confirm.parentElement?.className).toContain("border-t");
    await user.click(confirm);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      server.requests
        .filter((request) => request.method === "DELETE")
        .map((request) => request.url),
    ).toEqual([`${ROUTE}/${UUID(1)}`]);
    expect(within(panel()).getByText("Token „Laptop“ von Ben Krause widerrufen.")).toBeTruthy();
    expect(screen.queryByText("Laptop")).toBeNull();
  });

  test("a token revoked meanwhile leaves the list; other failures stay in the dialog", async () => {
    let answer: Response | undefined = apiErrorResponse(500, "internal_error");
    const { user } = await openPage({ server: tokenServer(tokens(), { revoke: () => answer }) });
    await screen.findByRole("table");
    await user.click(
      screen.getByRole("button", { name: "Token „Laptop“ von Ben Krause widerrufen" }),
    );
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Widerrufen" }));
    expect(
      await within(dialog).findByText("Das hat nicht geklappt. Versuchen Sie es erneut."),
    ).toBeTruthy();

    answer = apiErrorResponse(404, "not_found");
    await user.click(within(dialog).getByRole("button", { name: "Widerrufen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      within(panel()).getByText("Token „Laptop“ von Ben Krause war schon widerrufen."),
    ).toBeTruthy();
  });

  test("revokes all tokens of a person at once after a confirmation", async () => {
    const { user, server, router } = await openPage();
    await screen.findByRole("table");
    // Ben has one token: its own "Widerrufen" does it.
    expect(screen.queryByRole("button", { name: "Alle Tokens widerrufen: Ben Krause" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Alle Tokens widerrufen: Anna Weber" }));
    const dialog = screen.getByRole("dialog", { name: "Alle Tokens von Anna Weber widerrufen?" });
    expect(
      within(dialog).getByText(
        "2 Tokens werden gelöscht, auch abgelaufene. Clients damit werden ab ihrer nächsten Anfrage abgewiesen. Das lässt sich nicht rückgängig machen.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByText("Jeder Widerruf steht im Protokoll.")).toBeTruthy();
    // A short confirm dialog's footer: the 1px top border of the leave dialogs.
    expect(
      within(dialog).getByRole("button", { name: "Abbrechen" }).parentElement?.className,
    ).toContain("border-t");
    expect(within(dialog).getByRole("link", { name: "Direkte Rollen" }).getAttribute("href")).toBe(
      "/admin/role-assignments",
    );
    expect(server.requests.filter((request) => request.method === "DELETE")).toEqual([]);

    await user.click(within(dialog).getByRole("button", { name: "Alle widerrufen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      server.requests
        .filter((request) => request.method === "DELETE")
        .map((request) => request.url),
    ).toEqual([`/api/v1/admin/users/${UUID(1)}/api-tokens`]);
    expect(within(panel()).getByText("2 Tokens von Anna Weber widerrufen.")).toBeTruthy();
    expect(rows().map((row) => row[1])).toEqual(["Laptop"]);
    expect(router.state.location.pathname).toBe(URL);
  });

  test("revoking all: none left, and other failures stay in the dialog", async () => {
    let answer: Response | undefined = apiErrorResponse(500, "internal_error");
    const { user } = await openPage({ server: tokenServer(tokens(), { revokeAll: () => answer }) });
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Alle Tokens widerrufen: Anna Weber" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Alle widerrufen" }));
    expect(
      await within(dialog).findByText("Das hat nicht geklappt. Versuchen Sie es erneut."),
    ).toBeTruthy();

    answer = json(200, { revoked: 0 });
    await user.click(within(dialog).getByRole("button", { name: "Alle widerrufen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      within(panel()).getByText("Die Tokens von Anna Weber waren schon widerrufen."),
    ).toBeTruthy();
  });

  test("an expired token is removed without asking", async () => {
    const { user, server } = await openPage();
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Token „Alt“ von Anna Weber entfernen" }));
    const status = await within(panel()).findByText("Token „Alt“ von Anna Weber entfernt.");
    // The focused button left with its row: the status line has the focus.
    expect(document.activeElement).toBe(status);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(server.requests.some((request) => request.url === `${ROUTE}/${UUID(3)}`)).toBe(true);
  });

  test("removing an expired token leaves the focus in the filter where it was", async () => {
    await openPage();
    await screen.findByRole("table");
    const filter = screen.getByRole("searchbox");
    filter.focus();
    // A click that gives the button no focus (as in Safari): the focus stays in the filter.
    fireEvent.click(screen.getByRole("button", { name: "Token „Alt“ von Anna Weber entfernen" }));
    expect(await within(panel()).findByText("Token „Alt“ von Anna Weber entfernt.")).toBeTruthy();
    await holds(() => document.activeElement === filter);
  });

  test("empty, and the load error with a retry", async () => {
    await openPage({ server: tokenServer([]) });
    expect(await within(panel()).findByText("Es gibt keine API-Tokens.")).toBeTruthy();
  });

  test("a load error offers a retry", async () => {
    let fail = true;
    const { user } = await openPage({
      server: tokenServer(tokens(), {
        list: () => (fail ? apiErrorResponse(500, "internal_error") : undefined),
      }),
    });
    expect(
      await within(panel()).findByText("Die Tokens konnten nicht geladen werden."),
    ).toBeTruthy();
    fail = false;
    await user.click(within(panel()).getByRole("button", { name: "Erneut versuchen" }));
    expect(await screen.findByRole("table")).toBeTruthy();
  });

  test("English", async () => {
    const { user } = await openPage({ locale: "en" });
    await screen.findByRole("table");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("All API tokens");
    expect(within(panel()).getByText("3 tokens · 2 people")).toBeTruthy();
    expect(screen.getByText("never signed in")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Revoke token “Laptop” of Ben Krause" }));
    expect(
      screen.getByRole("dialog", { name: "Revoke token “Laptop” of Ben Krause?" }),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Revoke all tokens of Anna Weber" }));
    expect(screen.getByRole("dialog", { name: "Revoke all tokens of Anna Weber?" })).toBeTruthy();
  });

  test.each(["viewer", "keyuser", "expert"] as const)(
    "a %s gets the note and the tokens are not asked for",
    async (role) => {
      const { server } = await openPage({ role });
      expect(screen.getByText("Nur für Administratoren.")).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Tokens" })).toBeNull();
      expect(server.requests).toEqual([]);
    },
  );
});
