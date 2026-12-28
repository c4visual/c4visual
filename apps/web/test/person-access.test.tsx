import type {
  AdminApiToken,
  AdminUser,
  RoleAssignment,
  RoleMapping,
  Session,
  UserAccess,
  UserRole,
} from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { formatDate, formatDateTime } from "../src/features/account/api-tokens";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import {
  type ApiRequest,
  apiErrorResponse,
  currentPath,
  json,
  renderApp,
  session,
} from "./helpers";

// "Administration · Personen": one person's access in one place for offboarding: direct
// roles, roles from IdP groups, open sessions and API tokens, with the dialogs of the other
// Administration pages.

const URL = "/admin/people";
const UUID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const CREATED = "2026-11-05T13:20:00.000Z";
const LOGIN = "2026-08-12T09:00:00.000Z";
const DAY = 24 * 60 * 60 * 1000;

const ADMIN: AdminUser = {
  id: UUID(1),
  displayName: "admin",
  email: null,
  lastLoginAt: LOGIN,
  local: true,
};
const ANNA: AdminUser = {
  id: UUID(2),
  displayName: "Anna Weber",
  email: "anna@example.com",
  lastLoginAt: LOGIN,
  local: false,
};
const BEN: AdminUser = {
  id: UUID(3),
  displayName: "Ben Krause",
  email: null,
  lastLoginAt: null,
  local: false,
};
const USERS = [ADMIN, ANNA, BEN];

function assignment(
  n: number,
  user: AdminUser,
  role: UserRole,
  department: string | null = null,
): RoleAssignment {
  return { id: UUID(10 + n), user, role, department, createdAt: CREATED };
}

function mapping(n: number, group: string, role: UserRole, department: string | null = null) {
  return { id: UUID(30 + n), group, role, department, createdAt: CREATED } satisfies RoleMapping;
}

function token(n: number, name: string, owner: AdminUser, overrides: Partial<AdminApiToken> = {}) {
  const now = Date.now();
  const { local: _local, ...rest } = owner;
  return {
    id: UUID(50 + n),
    name,
    scopes: ["read"],
    createdAt: new Date(now - 10 * DAY).toISOString(),
    expiresAt: new Date(now + 80 * DAY).toISOString(),
    lastUsedAt: null,
    owner: rest,
    ...overrides,
  } satisfies AdminApiToken;
}

interface PeopleServer {
  readonly routes: (request: ApiRequest) => Response | undefined;
  readonly requests: ApiRequest[];
}

/**
 * The routes the page reads and the offboarding routes, over lists in memory: Anna is a Key-User
 * (Vertrieb) directly and, through her groups, a viewer and an Expert; she has two open sessions
 * and two tokens, Ben one. `access` overrides the answer of `userAccess`.
 */
function peopleServer(
  options: { readonly access?: (userId: string) => Response | undefined } = {},
): PeopleServer {
  let assignments = [assignment(1, ADMIN, "admin"), assignment(2, ANNA, "keyuser", "vertrieb")];
  let tokens = [
    token(1, "Laptop", ANNA, { scopes: ["read", "propose"] }),
    token(2, "CI-Pipeline", ANNA),
    token(3, "Skript", BEN),
  ];
  const sessions = new Map([
    [ANNA.id, 2],
    [ADMIN.id, 1],
  ]);
  const access = (user: AdminUser): UserAccess =>
    user.id === ANNA.id
      ? {
          user,
          groups: ["Alle", "C4visual.Experten", "Ohne-Rolle"],
          mappings: [mapping(1, "Alle", "viewer"), mapping(2, "C4visual.Experten", "expert")],
          sessions: sessions.get(user.id) ?? 0,
        }
      : { user, groups: [], mappings: [], sessions: sessions.get(user.id) ?? 0 };
  const requests: ApiRequest[] = [];
  const routes = (request: ApiRequest): Response | undefined => {
    const { method, url } = request;
    const person = /^\/api\/v1\/admin\/users\/([^/]+)\/(access|sessions|api-tokens)$/.exec(url);
    if (person?.[1] !== undefined) {
      requests.push(request);
      const id = decodeURIComponent(person[1]);
      const user = USERS.find((item) => item.id === id);
      if (person[2] === "access" && method === "GET") {
        const answer = options.access?.(id);
        if (answer !== undefined) return answer;
        return user === undefined ? apiErrorResponse(404, "not_found") : json(200, access(user));
      }
      if (person[2] === "sessions" && method === "DELETE") {
        const ended = sessions.get(id) ?? 0;
        sessions.set(id, 0);
        return json(200, { ended });
      }
      if (person[2] === "api-tokens" && method === "DELETE") {
        const revoked = tokens.filter((item) => item.owner.id === id).length;
        tokens = tokens.filter((item) => item.owner.id !== id);
        return json(200, { revoked });
      }
      return undefined;
    }
    if (url === "/api/v1/admin/role-assignments" && method === "GET") {
      requests.push(request);
      return json(200, { assignments, users: USERS });
    }
    if (url.startsWith("/api/v1/admin/role-assignments/") && method === "DELETE") {
      requests.push(request);
      const id = url.split("/").at(-1);
      assignments = assignments.filter((item) => item.id !== id);
      return new Response(null, { status: 204 });
    }
    if (url === "/api/v1/admin/api-tokens" && method === "GET") {
      requests.push(request);
      return json(200, { tokens });
    }
    if (url.startsWith("/api/v1/admin/api-tokens/") && method === "DELETE") {
      requests.push(request);
      const id = url.split("/").at(-1);
      tokens = tokens.filter((item) => item.id !== id);
      return new Response(null, { status: 204 });
    }
    return undefined;
  };
  return { routes, requests };
}

async function openPage(
  options: {
    readonly url?: string;
    readonly role?: UserRole;
    readonly session?: Session;
    readonly server?: PeopleServer;
    readonly locale?: "de" | "en";
  } = {},
) {
  const server = options.server ?? peopleServer();
  const app = await renderApp({
    url: options.url ?? URL,
    locale: options.locale,
    session: options.session ?? session({ role: options.role ?? "admin" }),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes: server.routes,
  });
  return { ...app, server };
}

function region(name: string) {
  return screen.getByRole("region", { name });
}

/** A panel's table rows as cell texts. */
function rows(panel: HTMLElement): string[][] {
  return within(within(panel).getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent ?? ""),
    );
}

const ANNA_URL = `${URL}?user=${ANNA.id}`;

describe("person access page", () => {
  test("without a person: the tab, the leaver note and the person select", async () => {
    const { user, router, server } = await openPage();
    const select = await screen.findByRole("combobox", { name: "Person wählen" });
    await waitFor(() => expect((select as HTMLSelectElement).disabled).toBe(false));

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Personen");
    const tabs = screen.getByRole("navigation", { name: "Administration" });
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Rollen-Zuordnung",
      "Direkte Rollen",
      "Lokale Konten",
      "Personen",
      "Protokoll",
      "API-Tokens",
      "KI-Assistent",
      "Spiegelung",
      "E-Mail",
      "Farben",
      "Arbeitsanweisungen",
      "Bilder",
      "Hinweise",
      "Wissens-Container",
    ]);
    expect(within(tabs).getByRole("link", { name: "Personen" }).getAttribute("aria-current")).toBe(
      "page",
    );
    const note = screen.getByText("Verlässt jemand das Unternehmen?").closest("[role=note]");
    expect(note?.textContent).toBe(
      "Verlässt jemand das Unternehmen? Wählen Sie die Person, entfernen Sie ihre direkten Rollen, beenden Sie ihre Sitzungen und widerrufen Sie ihre Tokens. Rollen aus Gruppen enden erst, wenn der Identity Provider die Gruppen nicht mehr sendet: Sperren oder entfernen Sie die Person auch dort.",
    );
    // Everyone who signed in once, by name, as in "Rolle zuweisen".
    expect([...(select as HTMLSelectElement).options].map((option) => option.textContent)).toEqual([
      "Person wählen",
      "admin",
      "Anna Weber · anna@example.com",
      "Ben Krause",
    ]);
    expect(
      within(region("Person")).getByText(
        "Hier steht, wer sich mindestens einmal angemeldet hat. Wählen Sie eine Person, um ihren Zugang zu sehen.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Rollen" })).toBeNull();
    // Nothing of a person is asked for before one is chosen.
    expect(server.requests.map((request) => request.url)).toEqual([
      "/api/v1/admin/role-assignments",
    ]);

    await user.selectOptions(select, "Anna Weber · anna@example.com");
    await waitFor(() => expect(router.state.location.search).toEqual({ user: ANNA.id }));
    expect(await screen.findByRole("region", { name: "Rollen" })).toBeTruthy();
  });

  test("one person's roles from both sources, groups, sessions and tokens", async () => {
    await openPage({ url: ANNA_URL });
    const roles = await screen.findByRole("region", { name: "Rollen" });
    await within(roles).findByText("Vertrieb");

    const person = region("Person");
    expect(within(person).getByText("Anna Weber")).toBeTruthy();
    expect(within(person).getByText("anna@example.com")).toBeTruthy();
    expect(person.textContent).toContain(`Letzte Anmeldung ${formatDate("de", LOGIN)}`);

    expect(within(roles).getByText("3 Rollen")).toBeTruthy();
    expect(
      within(within(roles).getByRole("table"))
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Rolle", "Abteilung", "Quelle", "Angelegt", "Aktion"]);
    const created = formatDateTime("de", CREATED);
    // The role that counts first; only a direct role is removed here.
    expect(rows(roles)).toEqual([
      ["Experte", "–", "GruppeC4visual.Experten", created, ""],
      ["Key-User", "Vertriebvertrieb", "Direkt zugewiesen", created, "Entfernen"],
      ["Betrachter", "–", "GruppeAlle", created, ""],
    ]);
    expect(
      within(roles).getByText(/^Eine Rolle aus einer Gruppe verliert die Person/).textContent,
    ).toBe(
      "Eine Rolle aus einer Gruppe verliert die Person, wenn der Identity Provider die Gruppe bei ihrer nächsten Anmeldung nicht mehr sendet. Bis dahin gilt sie in offenen Sitzungen und auf ihren API-Tokens. Für alle ändern Sie sie unter Rollen-Zuordnung.",
    );
    expect(within(roles).getByRole("link", { name: "Rollen-Zuordnung" }).getAttribute("href")).toBe(
      "/admin/role-mappings",
    );

    // Every group of the last sign-in, also one without a mapping, as neutral chips.
    const groups = region("IdP-Gruppen");
    expect(within(groups).getByText("der letzten Anmeldung")).toBeTruthy();
    expect(
      within(groups)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Alle", "C4visual.Experten", "Ohne-Rolle"]);
    expect(within(groups).getByText("Ohne-Rolle").getAttribute("data-tone")).toBe("neutral");

    const sessions = region("Sitzungen");
    expect(within(sessions).getByText("2 offene Sitzungen")).toBeTruthy();
    expect(within(sessions).getByRole("button", { name: "Sitzungen beenden" })).toBeTruthy();

    const tokens = region("API-Tokens");
    await within(tokens).findByText("Laptop");
    expect(within(tokens).getByText("2 Tokens")).toBeTruthy();
    expect(
      within(within(tokens).getByRole("table"))
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Name", "Berechtigungen", "Angelegt", "Läuft ab", "Zuletzt genutzt", "Aktion"]);
    // Only her tokens, by name; Ben's "Skript" is not hers.
    expect(rows(tokens).map((row) => row[0])).toEqual(["CI-Pipeline", "Laptop"]);
    expect(
      within(tokens).getByRole("button", { name: "Alle Tokens widerrufen: Anna Weber" }),
    ).toBeTruthy();
  });

  test("takes the access away: a direct role, a token, all tokens and the sessions", async () => {
    const { user, server } = await openPage({ url: ANNA_URL });
    const roles = await screen.findByRole("region", { name: "Rollen" });
    await within(roles).findByText("Vertrieb");
    const status = () => within(region("Person")).getByRole("status");

    await user.click(
      within(roles).getByRole("button", {
        name: "Rolle Key-User (Vertrieb) von Anna Weber entfernen",
      }),
    );
    const remove = screen.getByRole("dialog", { name: "Rolle entfernen?" });
    await user.click(within(remove).getByRole("button", { name: "Entfernen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(rows(region("Rollen")).map((row) => row[0])).toEqual(["Experte", "Betrachter"]),
    );
    expect(status().textContent).toBe("Rolle Key-User (Vertrieb) von Anna Weber entfernt.");

    const tokens = region("API-Tokens");
    await within(tokens).findByText("Laptop");
    await user.click(
      within(tokens).getByRole("button", { name: "Token „Laptop“ von Anna Weber widerrufen" }),
    );
    const revoke = screen.getByRole("dialog", {
      name: "Token „Laptop“ von Anna Weber widerrufen?",
    });
    await user.click(within(revoke).getByRole("button", { name: "Widerrufen" }));
    await waitFor(() =>
      expect(rows(region("API-Tokens")).map((row) => row[0])).toEqual(["CI-Pipeline"]),
    );
    expect(status().textContent).toBe("Token „Laptop“ von Anna Weber widerrufen.");
    // One token left: it has its own "Widerrufen", no "Alle Tokens widerrufen".
    expect(within(region("API-Tokens")).queryByRole("button", { name: /^Alle Tokens/ })).toBeNull();

    // "Sitzungen beenden" starts at the person shown.
    await user.click(
      within(region("Sitzungen")).getByRole("button", { name: "Sitzungen beenden" }),
    );
    const end = screen.getByRole("dialog", { name: "Sitzungen beenden" });
    expect((within(end).getByRole("combobox", { name: "Person" }) as HTMLSelectElement).value).toBe(
      ANNA.id,
    );
    await user.click(within(end).getByRole("button", { name: "Sitzungen beenden" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(status().textContent).toBe("2 Sitzungen von Anna Weber beendet.");
    // The count reloads.
    expect(await within(region("Sitzungen")).findByText("Keine offene Sitzung.")).toBeTruthy();

    expect(
      server.requests.filter((request) => request.method === "DELETE").map((r) => r.url),
    ).toEqual([
      `/api/v1/admin/role-assignments/${UUID(12)}`,
      `/api/v1/admin/api-tokens/${UUID(51)}`,
      `/api/v1/admin/users/${ANNA.id}/sessions`,
    ]);
  });

  test("'Alle Tokens widerrufen' revokes every token of the person", async () => {
    const { user } = await openPage({ url: ANNA_URL });
    const tokens = await screen.findByRole("region", { name: "API-Tokens" });
    await within(tokens).findByText("Laptop");
    await user.click(
      within(tokens).getByRole("button", { name: "Alle Tokens widerrufen: Anna Weber" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Alle Tokens von Anna Weber widerrufen?" });
    await user.click(within(dialog).getByRole("button", { name: "Alle widerrufen" }));
    expect(await within(region("API-Tokens")).findByText("Keine API-Tokens.")).toBeTruthy();
    expect(within(region("Person")).getByRole("status").textContent).toBe(
      "2 Tokens von Anna Weber widerrufen.",
    );
  });

  test("the local admin: no groups, its direct role, no token", async () => {
    await openPage({ url: `${URL}?user=${ADMIN.id}` });
    const roles = await screen.findByRole("region", { name: "Rollen" });
    await waitFor(() =>
      expect(rows(roles)).toEqual([
        ["Administrator", "–", "Direkt zugewiesen", formatDateTime("de", CREATED), "Entfernen"],
      ]),
    );
    expect(within(region("Person")).getByText("lokaler Administrator")).toBeTruthy();
    expect(within(roles).queryByText(/^Eine Rolle aus einer Gruppe/)).toBeNull();
    expect(
      within(region("IdP-Gruppen")).getByText("Der lokale Administrator hat keine Gruppen."),
    ).toBeTruthy();
    expect(within(region("Sitzungen")).getByText("1 offene Sitzung")).toBeTruthy();
    expect(await within(region("API-Tokens")).findByText("Keine API-Tokens.")).toBeTruthy();
  });

  test("a person without any role, group or token", async () => {
    await openPage({ url: `${URL}?user=${BEN.id}` });
    const roles = await screen.findByRole("region", { name: "Rollen" });
    expect(
      await within(roles).findByText("Keine Rolle: weder direkt zugewiesen noch über eine Gruppe."),
    ).toBeTruthy();
    expect(within(region("Person")).getByText("nie angemeldet")).toBeTruthy();
    expect(
      within(region("IdP-Gruppen")).getByText("Bei der letzten Anmeldung kamen keine Gruppen."),
    ).toBeTruthy();
    expect(within(region("Sitzungen")).getByText("Keine offene Sitzung.")).toBeTruthy();
  });

  test("a person gone is a note", async () => {
    await openPage({ url: `${URL}?user=${UUID(99)}` });
    expect((await within(region("Person")).findByRole("alert")).textContent).toBe(
      "Diese Person gibt es nicht mehr. Laden Sie die Seite neu.",
    );
    expect(screen.queryByRole("region", { name: "Rollen" })).toBeNull();
  });

  test("a failed access load offers a retry", async () => {
    let fail = true;
    const { user } = await openPage({
      url: ANNA_URL,
      server: peopleServer({
        access: () => (fail ? apiErrorResponse(500, "internal_error") : undefined),
      }),
    });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Der Zugang der Person konnte nicht geladen werden.",
    );
    fail = false;
    await user.click(screen.getByRole("button", { name: "Erneut versuchen" }));
    expect(await screen.findByRole("region", { name: "Rollen" })).toBeTruthy();
  });

  test("English", async () => {
    await openPage({ url: ANNA_URL, locale: "en" });
    const roles = await screen.findByRole("region", { name: "Roles" });
    await within(roles).findByText("Assigned directly");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("People");
    expect(within(roles).getByText("3 roles")).toBeTruthy();
    expect(region("IdP groups")).toBeTruthy();
    expect(within(region("Sessions")).getByText("2 open sessions")).toBeTruthy();
    expect(region("API tokens")).toBeTruthy();
    const note = screen.getByText("Someone is leaving the company?").closest("[role=note]");
    expect(note?.textContent).toBe(
      "Someone is leaving the company? Choose the person, remove their direct roles, end their sessions and revoke their tokens. Roles from groups end only once the identity provider stops sending the groups: also remove or disable the person there.",
    );
  });

  test.each(["viewer", "keyuser", "expert"] as const)(
    "a %s gets the note and nothing is asked for",
    async (role) => {
      const { server } = await openPage({ url: ANNA_URL, role });
      expect(screen.getByText("Nur für Administratoren.")).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Person" })).toBeNull();
      expect(server.requests).toEqual([]);
    },
  );

  test("the palette leads to the page", async () => {
    const server = peopleServer();
    const { user, router } = await renderApp({
      session: session({ role: "admin" }),
      routes: (request) =>
        server.routes(request) ??
        (request.url === "/api/v1/admin/role-mappings" ? json(200, { mappings: [] }) : undefined),
    });
    await user.keyboard("{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Befehlspalette" });
    await user.click(within(palette).getByRole("option", { name: /^Personen/ }));
    await waitFor(() => expect(currentPath(router)).toBe(URL));
    expect(await screen.findByRole("combobox", { name: "Person wählen" })).toBeTruthy();
  });
  test.each([
    ["de", "Gast der öffentlichen Demo"],
    ["en", "Public demo visitor"],
  ] as const)(
    "the chosen visitor of the public demo is named in the UI language (%s)",
    async (locale, name) => {
      const VISITOR: AdminUser = {
        id: UUID(9),
        displayName: "Public demo visitor",
        email: null,
        lastLoginAt: LOGIN,
        local: false,
        visitor: true,
      };
      const server = peopleServer({
        access: (id) =>
          id === VISITOR.id
            ? json(200, {
                user: VISITOR,
                groups: [],
                mappings: [],
                sessions: 0,
              } satisfies UserAccess)
            : undefined,
      });
      await openPage({ url: `${URL}?user=${VISITOR.id}`, server, locale });
      const person = region("Person");
      // The select keeps the chosen person, whom the list lacks, as an option; the person line
      // below it names them the same way.
      await waitFor(() =>
        expect(
          within(person)
            .getAllByText(name)
            .map((element) => element.tagName),
        ).toEqual(["OPTION", "SPAN"]),
      );
    },
  );
});
