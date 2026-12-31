import type { ApiToken, CreatedApiToken, Session, UserRole } from "@c4visual/api-contract";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import { formatDateTime } from "../src/features/account/api-tokens";
import {
  type ApiRequest,
  apiCalls,
  apiErrorResponse,
  currentPath,
  json,
  renderApp,
  session,
  withLostAnswers,
} from "./helpers";

const DAY = 24 * 60 * 60 * 1000;
const URL = "/account/api-tokens";
const SECRET = `c4v_${"A".repeat(43)}`;

function token(overrides: Partial<ApiToken> & Pick<ApiToken, "id" | "name">): ApiToken {
  const now = Date.now();
  return {
    scopes: ["read"],
    createdAt: new Date(now - 10 * DAY).toISOString(),
    expiresAt: new Date(now + 80 * DAY).toISOString(),
    lastUsedAt: null,
    ...overrides,
  };
}

const UUID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

/** Three tokens: one in use, one about to expire, one expired. */
function threeTokens(): ApiToken[] {
  const now = Date.now();
  return [
    token({
      id: UUID(1),
      name: "Claude Code Laptop",
      scopes: ["read", "propose"],
      lastUsedAt: new Date(now - 3 * DAY - 60_000).toISOString(),
    }),
    token({ id: UUID(2), name: "CI-Pipeline", expiresAt: new Date(now + 5 * DAY).toISOString() }),
    token({ id: UUID(3), name: "Alt", expiresAt: new Date(now - DAY).toISOString() }),
  ];
}

interface TokenServer {
  readonly routes: (request: ApiRequest) => Response | Promise<Response> | undefined;
  readonly requests: ApiRequest[];
}

/**
 * The token routes as the server answers them, over a list in memory. `create` and `revoke`
 * override the answers of POST and DELETE (an error, say); `list` fails the list with a status.
 */
function tokenServer(
  initial: readonly ApiToken[] = [],
  options: {
    readonly list?: () => Response | Promise<Response> | undefined;
    readonly create?: (body: unknown) => Response | Promise<Response> | undefined;
    readonly revoke?: (id: string) => Response | undefined;
  } = {},
): TokenServer {
  let tokens = [...initial];
  const requests: ApiRequest[] = [];
  const routes = (request: ApiRequest): Response | Promise<Response> | undefined => {
    if (!request.url.startsWith("/api/v1/api-tokens")) return undefined;
    requests.push(request);
    if (request.method === "GET") return options.list?.() ?? json(200, { tokens: [...tokens] });
    if (request.method === "POST") {
      const answer = options.create?.(request.body);
      if (answer !== undefined) return answer;
      const body = request.body as { name: string; expiresInDays: number; scopes: string[] };
      const created: CreatedApiToken = {
        ...token({ id: UUID(9), name: body.name, scopes: body.scopes as ApiToken["scopes"] }),
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + body.expiresInDays * DAY).toISOString(),
        token: SECRET,
      };
      const { token: _secret, ...listed } = created;
      tokens = [...tokens, listed];
      return json(201, created);
    }
    if (request.method === "DELETE") {
      const id = decodeURIComponent(request.url.split("/").at(-1) ?? "");
      const answer = options.revoke?.(id);
      // A 404: revoked meanwhile (another tab), so the list no longer has it either.
      if (answer?.status === 404) tokens = tokens.filter((item) => item.id !== id);
      if (answer !== undefined) return answer;
      if (!tokens.some((item) => item.id === id)) return apiErrorResponse(404, "not_found");
      tokens = tokens.filter((item) => item.id !== id);
      return new Response(null, { status: 204 });
    }
    return undefined;
  };
  return { routes, requests };
}

async function openPage(
  options: {
    readonly role?: UserRole;
    readonly session?: Session;
    readonly server?: TokenServer;
  } = {},
) {
  const server = options.server ?? tokenServer();
  const app = await renderApp({
    url: URL,
    session: options.session ?? session({ role: options.role ?? "viewer" }),
    routes: server.routes,
  });
  return { ...app, server };
}

function panel() {
  return screen.getByRole("region", { name: "Ihre Tokens" });
}

/** The rows as cell texts: name, scopes, created, expires, last used, action. */
function rows(): string[][] {
  return within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent ?? ""),
    );
}

async function openCreate(user: Awaited<ReturnType<typeof renderApp>>["user"]) {
  await user.click(screen.getByRole("button", { name: "Token anlegen" }));
  return screen.getByRole("dialog", { name: "API-Token anlegen" });
}

function scopeBoxes(dialog: HTMLElement) {
  return within(within(dialog).getByRole("group", { name: "Berechtigungen" })).getAllByRole(
    "checkbox",
  );
}

describe("API token page", () => {
  test("lists name, scopes, created, expires and last used, with the expiry chips", async () => {
    const tokens = threeTokens();
    await openPage({ server: tokenServer(tokens) });
    await screen.findByRole("table");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("API-Tokens");
    expect(screen.getByText("Konto · Dirk Mertens")).toBeTruthy();
    expect(within(panel()).getByText("3 Tokens")).toBeTruthy();
    expect(
      within(screen.getByRole("table"))
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Name", "Berechtigungen", "Angelegt", "Läuft ab", "Zuletzt genutzt", "Aktion"]);
    const at = (iso: string | null) => formatDateTime("de", iso ?? "");
    const [laptop, ci, old] = tokens as [ApiToken, ApiToken, ApiToken];
    expect(rows()).toEqual([
      [
        "Claude Code Laptop",
        "LesenVorschlagen",
        at(laptop.createdAt),
        at(laptop.expiresAt),
        "vor 3 Tagen",
        "Widerrufen",
      ],
      [
        "CI-Pipeline",
        "Lesen",
        at(ci.createdAt),
        `${at(ci.expiresAt)}läuft bald ab`,
        "noch nie",
        "Widerrufen",
      ],
      [
        "Alt",
        "Lesen",
        at(old.createdAt),
        `${at(old.expiresAt)}abgelaufen`,
        "noch nie",
        "Entfernen",
      ],
    ]);
    // "Zuletzt genutzt" is relative, with the exact time in <time datetime>.
    const used = within(panel()).getByText("vor 3 Tagen");
    expect(used.tagName).toBe("TIME");
    expect(used.getAttribute("datetime")).toBe(laptop.lastUsedAt);
    // Chips are neutral: none of this is a finding.
    for (const chip of [screen.getByText("läuft bald ab"), screen.getByText("abgelaufen")]) {
      expect(chip.getAttribute("data-tone")).toBe("neutral");
    }
    const expiredRow = screen.getByText("Alt").closest("tr");
    expect(expiredRow?.getAttribute("data-state")).toBe("expired");
    expect(expiredRow?.className).toContain("text-text-3");
  });

  test("shows the empty state, and the load error with a retry", async () => {
    let fail = true;
    const { user } = await openPage({
      server: tokenServer([], {
        list: () => (fail ? apiErrorResponse(500, "internal_error") : undefined),
      }),
    });

    const error = await within(panel()).findByRole("alert");
    expect(error.textContent).toBe("Die Tokens konnten nicht geladen werden.");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Erneut versuchen" }));

    expect(
      await within(panel()).findByText(
        "Sie haben noch kein API-Token. Legen Sie eines an, um einen MCP-Client oder git zu verbinden.",
      ),
    ).toBeTruthy();
    expect(within(panel()).getByText("0 Tokens")).toBeTruthy();
  });

  test.each([
    ["viewer", ["Lesen"]],
    ["keyuser", ["Lesen", "Vorschlagen"]],
    ["expert", ["Lesen", "Vorschlagen", "Ändern"]],
    ["admin", ["Lesen", "Vorschlagen", "Ändern"]],
  ] as const)("a %s may give a token the scopes %j", async (role, scopes) => {
    const { user } = await openPage({ role });
    const dialog = await openCreate(user);

    const boxes = scopeBoxes(dialog);
    expect(
      boxes.map((box) => box.closest("label")?.querySelector("span span")?.textContent),
    ).toEqual(scopes);
    // Lesen is checked by default, and the last checked scope cannot be unchecked.
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual(
      scopes.map((scope) => scope === "Lesen"),
    );
    expect((boxes[0] as HTMLInputElement).disabled).toBe(true);
    // Git is for experts and admins: their hints name it.
    const git = role === "expert" || role === "admin";
    expect(within(dialog).queryByText(/und git clone/) !== null).toBe(git);
  });

  test("the session role decides, not the audience mode", async () => {
    // An expert in Management mode still gets all three scopes.
    localStorage.setItem("c4v.audience.u-dirk", "management");
    const { user } = await openPage({ role: "expert" });
    const dialog = await openCreate(user);
    expect(scopeBoxes(dialog)).toHaveLength(3);
  });

  test("creates a token and shows it once with the Claude Code and git lines", async () => {
    const { user, server } = await openPage({ role: "expert" });
    let dialog = await openCreate(user);

    // 90 days by default, with the date it expires on.
    expect(
      within(dialog).getByRole("button", { name: "90 Tage" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(within(dialog).getByText(/^Läuft am \d{2}\.\d{2}\.\d{4} ab\.$/)).toBeTruthy();
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "  Laptop  ");
    await user.click(within(dialog).getByRole("checkbox", { name: /Vorschlagen/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: /Ändern/ }));
    expect(
      within(dialog).getByText(
        "Mit diesem Token kann main ohne Review geändert werden. Legen Sie es nur an, wo das nötig ist.",
      ),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));

    dialog = await screen.findByRole("dialog", { name: "Token angelegt" });
    expect(server.requests.find((request) => request.method === "POST")?.body).toEqual({
      name: "Laptop",
      expiresInDays: 90,
      scopes: ["read", "propose", "commit"],
    });
    const origin = window.location.origin;
    expect(
      within(dialog)
        .getByText(/Nur jetzt sichtbar\./)
        .closest("div")?.textContent,
    ).toBe(
      "Nur jetzt sichtbar. C4visual speichert das Token nicht und kann es nicht noch einmal anzeigen.",
    );
    expect(within(dialog).getByText(SECRET)).toBeTruthy();
    const claude = within(dialog).getByRole("region", { name: "Claude Code" });
    expect(within(claude).getByText(/^claude mcp add/).textContent).toBe(
      `claude mcp add --transport http c4visual ${origin}/mcp --header "Authorization: Bearer ${SECRET}"`,
    );
    const other = within(dialog).getByRole("region", { name: "Andere MCP-Clients" });
    expect(within(other).getByText(`${origin}/mcp`)).toBeTruthy();
    expect(within(other).getByText(`Authorization: Bearer ${SECRET}`)).toBeTruthy();
    const git = within(dialog).getByRole("region", { name: "git" });
    expect(within(git).getByText(`git clone ${origin}/git/c4visual.git`)).toBeTruthy();
    expect(within(git).getByText("git push origin HEAD:proposal/<name>")).toBeTruthy();
    expect(within(git).getByText("git push origin main")).toBeTruthy();
    // The token is never put into a git URL (git would keep it in .git/config).
    expect(git.textContent).not.toMatch(/https?:\/\/[^ ]*c4v_/);

    // Esc does not close it while the token shows; "Fertig" does, and nothing keeps the token.
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Token angelegt" })).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Fertig" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.body.textContent).not.toContain(SECRET);
    expect(await within(panel()).findByText("Laptop")).toBeTruthy();

    // Opening the dialog again starts a new form.
    dialog = await openCreate(user);
    expect((within(dialog).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe(
      "",
    );
    expect(within(dialog).queryByText(SECRET)).toBeNull();
  });

  test("while the token is created the dialog stays open: its answer is the only copy", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const answer = tokenServer();
    const server = tokenServer([], {
      // The default answer, once released.
      create: () =>
        held.then(
          () =>
            answer.routes({
              method: "POST",
              url: "/api/v1/api-tokens",
              body: { name: "Laptop", expiresInDays: 90, scopes: ["read"] },
            }) as Response,
        ),
    });
    const { user } = await openPage({ server });
    const dialog = await openCreate(user);
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Laptop");
    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));
    await waitFor(() =>
      expect(
        (within(dialog).getByRole("button", { name: "Token anlegen" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true),
    );
    expect(
      (within(dialog).getByRole("button", { name: "Abbrechen" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    // Neither Esc nor a click outside closes it.
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "API-Token anlegen" })).toBeTruthy();
    await user.click(
      document.querySelector<HTMLElement>("[data-slot='dialog-overlay']") ?? document.body,
    );
    expect(screen.getByRole("dialog", { name: "API-Token anlegen" })).toBeTruthy();

    release();
    const shown = await screen.findByRole("dialog", { name: "Token angelegt" });
    expect(within(shown).getByText(SECRET)).toBeTruthy();
  });

  test("without git over HTTP (C4V_GIT_HTTP=false), an expert gets no git hints or lines", async () => {
    const { user } = await openPage({ session: session({ role: "expert", gitHttp: false }) });
    let dialog = await openCreate(user);
    expect(within(dialog).queryAllByText(/git/)).toEqual([]);
    expect(
      within(dialog).getByText(
        "Direkt auf main und Szenarien speichern, Szenarien und Snapshots anlegen, Vorschläge übernehmen oder ablehnen. Über MCP wird immer nur vorgeschlagen.",
      ),
    ).toBeTruthy();
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Laptop");
    await user.click(within(dialog).getByRole("checkbox", { name: /Ändern/ }));
    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));

    dialog = await screen.findByRole("dialog", { name: "Token angelegt" });
    expect(within(dialog).getByRole("region", { name: "Claude Code" })).toBeTruthy();
    expect(within(dialog).queryByRole("region", { name: "git" })).toBeNull();
  });

  test("copies the token: Kopiert for a moment, announced politely", async () => {
    const { user } = await openPage();
    const dialog = await openCreate(user);
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "CLI");
    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));
    const created = await screen.findByRole("dialog", { name: "Token angelegt" });

    const copy = within(created).getByRole("button", { name: "API-Token kopieren" });
    await user.click(copy);

    expect(copy.textContent).toBe("Kopiert");
    expect(within(created).getByText("API-Token kopiert").getAttribute("role")).toBe("status");
    expect(await navigator.clipboard.readText()).toBe(SECRET);
    // A viewer neither clones nor pushes: no git block; × closes the dialog.
    expect(within(created).queryByRole("region", { name: "git" })).toBeNull();
    await user.click(within(created).getByRole("button", { name: "Schließen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("checks name and validity before sending", async () => {
    const { user, server } = await openPage();
    const dialog = await openCreate(user);

    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(within(dialog).getByText("Bitte 1 bis 100 Zeichen").getAttribute("role")).toBe("alert");

    await user.type(name, "Laptop");
    await user.click(within(dialog).getByRole("button", { name: "Andere" }));
    const days = within(dialog).getByRole("spinbutton", { name: "Tage" });
    await user.clear(days);
    await user.type(days, "400");
    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));
    expect(within(dialog).getByText("Höchstens 365 Tage")).toBeTruthy();
    expect(days.getAttribute("aria-invalid")).toBe("true");
    expect(server.requests.filter((request) => request.method === "POST")).toEqual([]);

    await user.clear(days);
    await user.type(days, "7");
    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));
    await screen.findByRole("dialog", { name: "Token angelegt" });
    expect(server.requests.find((request) => request.method === "POST")?.body).toMatchObject({
      expiresInDays: 7,
      scopes: ["read"],
    });
  });

  test("a token whose answer got lost: look first, and it stands in the list (#1020)", async () => {
    const server = tokenServer([]);
    const { user } = await openPage({
      server: { ...server, routes: withLostAnswers(server.routes) },
    });
    const dialog = await openCreate(user);
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Laptop");
    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));
    const note = (await within(dialog).findByRole("alert")).textContent;
    expect(note).toMatch(/^Ob das Token angelegt wurde, ist nicht bekannt/);
    expect(note).toContain("widerrufen Sie es");
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(rows().map(([name]) => name)).toEqual(["Laptop"]));
  });

  test("maps the server's refusals into the open dialog", async () => {
    let answer: Response | undefined = json(400, {
      code: "bad_request",
      message: "A scope exceeds your role",
      details: { issues: [{ path: ["scopes", 0], message: "…" }], allowed: ["read"] },
    });
    const { user } = await openPage({
      server: tokenServer([], { create: () => answer }),
    });
    const dialog = await openCreate(user);
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Laptop");

    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));
    expect(
      (await within(dialog).findByText("Ihre Rolle erlaubt nur: Lesen.")).getAttribute("role"),
    ).toBe("alert");

    answer = json(400, {
      code: "bad_request",
      message: "Invalid request",
      details: { issues: [{ part: "body", path: ["expiresInDays"], message: "Too big" }] },
    });
    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));
    expect(await within(dialog).findByText("Höchstens 365 Tage")).toBeTruthy();

    answer = apiErrorResponse(500, "internal_error");
    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));
    expect(
      await within(dialog).findByText("Das hat nicht geklappt. Versuchen Sie es erneut."),
    ).toBeTruthy();
    // The dialog stays open with what was typed.
    expect((within(dialog).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe(
      "Laptop",
    );

    answer = json(403, {
      code: "forbidden",
      message: "Missing scope",
      details: { scope: "commit" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));
    expect(
      await within(dialog).findByText(
        "Diesem Token fehlt die Berechtigung „Ändern“. Mit Ihrer Rolle kann ein Token höchstens: Lesen.",
      ),
    ).toBeTruthy();

    answer = apiErrorResponse(403, "session_required");
    await user.click(within(dialog).getByRole("button", { name: "Token anlegen" }));
    expect(
      await within(dialog).findByText(
        "Das geht nur mit einer Anmeldung im Browser, nicht mit einem API-Token.",
      ),
    ).toBeTruthy();
  });

  test("revokes after a confirmation; the row leaves with a polite status line", async () => {
    const { user, server, fetchMock } = await openPage({ server: tokenServer(threeTokens()) });
    await screen.findByRole("table");

    await user.click(screen.getByRole("button", { name: "„Claude Code Laptop“ widerrufen" }));
    let dialog = screen.getByRole("dialog", { name: "Token „Claude Code Laptop“ widerrufen?" });
    expect(
      within(dialog).getByText(
        "Clients mit diesem Token werden ab ihrer nächsten Anfrage abgewiesen. Das lässt sich nicht rückgängig machen.",
      ),
    ).toBeTruthy();
    // A short confirm dialog's footer: the 1px top border of the leave dialogs.
    const cancel = within(dialog).getByRole("button", { name: "Abbrechen" });
    expect(cancel.parentElement?.className).toContain("border-t");
    await user.click(cancel);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.requests.filter((request) => request.method === "DELETE")).toEqual([]);

    await user.click(screen.getByRole("button", { name: "„Claude Code Laptop“ widerrufen" }));
    dialog = screen.getByRole("dialog", { name: "Token „Claude Code Laptop“ widerrufen?" });
    await user.click(within(dialog).getByRole("button", { name: "Widerrufen" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(apiCalls(fetchMock)).toContain(`DELETE /api/v1/api-tokens/${UUID(1)}`);
    expect(within(panel()).queryByText("Claude Code Laptop")).toBeNull();
    const status = within(panel()).getByText("Token „Claude Code Laptop“ widerrufen.");
    expect(status.getAttribute("role")).toBe("status");
    // The row that opened the dialog is gone: the focus lands on the status line.
    expect(document.activeElement).toBe(status);
  });

  test("revoke errors: a 404 means already revoked, a failure stays in the dialog", async () => {
    let answer: Response | undefined = apiErrorResponse(500, "internal_error");
    const { user } = await openPage({
      server: tokenServer(threeTokens(), { revoke: () => answer }),
    });
    await screen.findByRole("table");

    await user.click(screen.getByRole("button", { name: "„CI-Pipeline“ widerrufen" }));
    const dialog = screen.getByRole("dialog", { name: "Token „CI-Pipeline“ widerrufen?" });
    await user.click(within(dialog).getByRole("button", { name: "Widerrufen" }));
    expect(
      (
        await within(dialog).findByText("Das hat nicht geklappt. Versuchen Sie es erneut.")
      ).getAttribute("role"),
    ).toBe("alert");

    answer = apiErrorResponse(404, "not_found");
    await user.click(within(dialog).getByRole("button", { name: "Widerrufen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(panel()).getByText("Token „CI-Pipeline“ war schon widerrufen.")).toBeTruthy();
    expect(within(panel()).queryByText("CI-Pipeline")).toBeNull();
  });

  test("an expired token is removed without asking", async () => {
    const { user, server } = await openPage({ server: tokenServer(threeTokens()) });
    await screen.findByRole("table");

    await user.click(screen.getByRole("button", { name: "„Alt“ entfernen" }));

    expect(await within(panel()).findByText("Token „Alt“ entfernt.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(server.requests.filter((request) => request.method === "DELETE")).toHaveLength(1);
    expect(within(panel()).queryByText("Alt")).toBeNull();
  });

  test.each([
    { revoke: 204, status: "Token „Alt“ entfernt." },
    // A 404: it was removed meanwhile (another tab).
    { revoke: 404, status: "Token „Alt“ war schon entfernt." },
  ])("a removal answered $revoke is reported also when the list reloads late", async (input) => {
    // The row leaves the list at once; the reload after the DELETE answers 50 ms later.
    let tokens = threeTokens();
    let deleted = false;
    const server = tokenServer(tokens, {
      list: () =>
        deleted
          ? new Promise<Response>((resolve) => {
              setTimeout(() => resolve(json(200, { tokens })), 50);
            })
          : json(200, { tokens }),
      revoke: (id) => {
        deleted = true;
        tokens = tokens.filter((item) => item.id !== id);
        return input.revoke === 404
          ? apiErrorResponse(404, "not_found")
          : new Response(null, { status: 204 });
      },
    });
    const { user } = await openPage({ server });
    await screen.findByRole("table");

    await user.click(screen.getByRole("button", { name: "„Alt“ entfernen" }));

    expect(await within(panel()).findByText(input.status)).toBeTruthy();
    expect(within(panel()).queryByText("Alt")).toBeNull();
    expect(server.requests.filter((request) => request.method === "GET")).toHaveLength(2);
  });
});

describe("API token page: entries and guards", () => {
  test("the account menu and the palette open it; the shell keeps the last ref", async () => {
    const { user, router } = await renderApp({
      url: "/r/scenario%2Ferp-2027/landscape",
      routes: tokenServer().routes,
    });

    await user.click(screen.getByRole("button", { name: "DM – Angemeldet als Dirk Mertens" }));
    await user.click(await screen.findByRole("menuitem", { name: "API-Tokens" }));
    expect(await screen.findByRole("heading", { level: 1, name: "API-Tokens" })).toBeTruthy();
    expect(currentPath(router)).toBe(URL);

    // The navigation leads back to the last ref, with no entry active.
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    const landscape = within(nav).getByRole("link", { name: "Landschaft" });
    expect(landscape.getAttribute("href")).toBe("/r/scenario%2Ferp-2027/landscape");
    expect(within(nav).queryAllByRole("link", { current: "page" })).toEqual([]);
    expect(screen.getByRole("button", { name: /scenario\/erp-2027/ })).toBeTruthy();

    // Choosing a ref here opens that ref's landscape.
    await user.click(screen.getByRole("button", { name: /scenario\/erp-2027/ }));
    await user.click(await screen.findByRole("button", { name: /^main · Ist-Stand$/ }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/landscape"));

    await user.keyboard("{Control>}k{/Control}");
    await user.click(await screen.findByRole("option", { name: /API-Tokens verwalten/ }));
    await waitFor(() => expect(currentPath(router)).toBe(URL));
  });

  test("a direct link starts the shell at main", async () => {
    await openPage();
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(within(nav).getByRole("link", { name: "Landschaft" }).getAttribute("href")).toBe(
      "/r/main/landscape",
    );
  });

  test("without a session the sign-in opens and comes back", async () => {
    const { router } = await renderApp({ url: URL, session: null });
    expect(currentPath(router)).toBe("/login");
    expect(router.state.location.search).toMatchObject({ returnTo: URL });
  });

  test("a user without a role gets the no-access page", async () => {
    await renderApp({ url: URL, session: 403 });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kein Zugriff");
    expect(screen.queryByRole("navigation", { name: "Hauptnavigation" })).toBeNull();
  });
});

// --- no hard-coded strings ------------------------------------------------------------------------

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

function markedI18n() {
  const i18n = createInstance();
  i18n.use(initReactI18next);
  void i18n.init({
    resources: {
      de: { ...resources.de, ui: mark(resources.de.ui) as LocaleResources["ui"] },
    },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

/**
 * Company data, token names, dates and relative times (Intl, not i18next), codes and setup lines
 * that the page shows as they are.
 */
const DATA =
  /^(?:main|DM|C4visual|Claude Code Laptop|CI-Pipeline|Alt|Laptop|\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}|vor \d+ Tagen|(?:claude|git) .*|https?:\/\/\S+|Authorization: Bearer \S+|c4v_\S+|proposal\/…|scenario\/\*|mcp-remote)$/;

function unmarkedTexts(root: HTMLElement): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    // A text with tags (`<code>`, `<b>`) splits into several nodes: the marks are on its parent.
    const inMarked = (element: Element | null | undefined) => {
      const whole = element?.textContent?.trim() ?? "";
      return whole.startsWith("⟦") && whole.endsWith("⟧");
    };
    const marked =
      text.includes("⟦") ||
      inMarked(node.parentElement) ||
      inMarked(node.parentElement?.parentElement);
    if (/\p{L}/u.test(text) && !marked && !DATA.test(text)) found.push(text);
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder]")) {
    for (const attribute of ["aria-label", "title", "placeholder"]) {
      const value = element.getAttribute(attribute);
      if (value === null || !/\p{L}/u.test(value) || value.includes("⟦")) continue;
      // `title` of "zuletzt genutzt" is the exact time.
      if (!DATA.test(value)) found.push(value);
    }
  }
  return found;
}

describe("no hard-coded strings on the API token page", () => {
  test("the list, the create dialog and the shown-once dialog", async () => {
    const { user } = await renderApp({
      url: URL,
      i18n: markedI18n(),
      session: session({ role: "admin" }),
      routes: tokenServer(threeTokens()).routes,
    });
    await screen.findByRole("table");
    expect(unmarkedTexts(document.body)).toEqual([]);

    await user.click(screen.getByRole("button", { name: /Token anlegen/ }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /Andere/ }));
    for (const box of scopeBoxesMarked(dialog)) {
      if (!(box as HTMLInputElement).checked) await user.click(box);
    }
    expect(unmarkedTexts(document.body)).toEqual([]);

    await user.type(within(dialog).getByRole("textbox"), "Laptop");
    await user.click(within(dialog).getByRole("button", { name: /Token anlegen/ }));
    await screen.findByText(SECRET);
    expect(unmarkedTexts(document.body)).toEqual([]);
  });
});

function scopeBoxesMarked(dialog: HTMLElement) {
  return within(dialog).getAllByRole("checkbox");
}

test.each([true, false] as const)(
  "token-created OAuth guidance follows actual installation availability %s",
  async (enabled) => {
    const { user } = await openPage({
      session: { ...session({ role: "expert" }), mcpOAuth: enabled },
    });
    const form = await openCreate(user);
    await user.type(within(form).getByRole("textbox", { name: "Name" }), "Polish client");
    await user.click(within(form).getByRole("button", { name: "Token anlegen" }));
    const dialog = await screen.findByRole("dialog", { name: "Token angelegt" });
    expect(within(dialog).queryByText(/OAuth.*kein Token/) !== null).toBe(enabled);
    expect(within(dialog).queryByText(/mcp-remote/) !== null).toBe(!enabled);
    expect(within(dialog).getByText(SECRET)).toBeTruthy();
  },
);
