import type { LocalAccount, LocalAccountsResponse, Session } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, type MockInstance, test, vi } from "vitest";
import { browserNavigation } from "../src/lib/auth";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import {
  type ApiRequest,
  apiErrorResponse,
  currentPath,
  json,
  LOCAL_ONLY,
  OIDC_ONLY,
  renderApp,
  session,
  withLostAnswers,
} from "./helpers";

// Local accounts in the web app (ADR-0038): Administration · Lokale Konten, the sign-in of
// an account with a one-time password ("Neues Passwort festlegen") and Konto · Passwort ändern.

const UUID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const ONE_TIME = "k7mfq-x2wpd-9hrtc-b4nzs";
const NEW_PASSWORD = "vier lange wörter hier";

function account(n: number, overrides: Partial<LocalAccount> = {}): LocalAccount {
  return {
    id: UUID(n),
    username: "anna.weber",
    displayName: "Anna Weber",
    email: null,
    roles: [{ role: "keyuser", department: "vertrieb" }],
    createdAt: "2026-11-10T08:00:00.000Z",
    lastLoginAt: "2026-11-12T09:00:00.000Z",
    disabled: false,
    mustChangePassword: false,
    ...overrides,
  };
}

const ANNA = account(2);
const NEW_BEN = account(3, {
  username: "ben.krause",
  displayName: "Ben Krause",
  roles: [{ role: "viewer", department: null }],
  lastLoginAt: null,
  mustChangePassword: true,
});
const OFF_EVA = account(4, {
  username: "eva.expert",
  displayName: "Eva Expert",
  email: "eva@muster.example",
  roles: [{ role: "expert", department: null }],
  disabled: true,
});

/** The local-account routes over a list in memory, as the server answers them. */
function accountServer(
  initial: readonly LocalAccount[] = [ANNA, NEW_BEN, OFF_EVA],
  options: {
    readonly setting?: Pick<LocalAccountsResponse, "enabled" | "setting" | "oidc">;
    readonly create?: (body: unknown) => Response | undefined;
    readonly remove?: (id: string) => Response | undefined;
  } = {},
) {
  let accounts = [...initial];
  const requests: ApiRequest[] = [];
  const setting = options.setting ?? { enabled: true, setting: "auto", oidc: false };
  const routes = (request: ApiRequest): Response | undefined => {
    if (!request.url.startsWith("/api/v1/admin/local-accounts")) return undefined;
    requests.push(request);
    const [, id, action] =
      /^\/api\/v1\/admin\/local-accounts\/([^/]+)(?:\/(password|disable|enable))?$/.exec(
        request.url,
      ) ?? [];
    if (request.method === "GET") {
      return json(200, { ...setting, accounts: setting.enabled ? accounts : [] });
    }
    if (request.method === "POST" && id === undefined) {
      const answer = options.create?.(request.body);
      if (answer !== undefined) return answer;
      const body = request.body as {
        username: string;
        displayName: string;
        email?: string;
        role: LocalAccount["roles"][number]["role"];
        department?: string;
      };
      if (accounts.some((item) => item.username === body.username)) {
        return apiErrorResponse(409, "conflict");
      }
      const created = account(50 + accounts.length, {
        username: body.username,
        displayName: body.displayName,
        email: body.email ?? null,
        roles: [{ role: body.role, department: body.department ?? null }],
        lastLoginAt: null,
        mustChangePassword: true,
      });
      accounts = [...accounts, created];
      return json(201, { account: created, password: ONE_TIME });
    }
    const target = accounts.find((item) => item.id === id);
    if (request.method === "DELETE") {
      const answer = options.remove?.(id ?? "");
      if (answer !== undefined) return answer;
      if (target === undefined) return apiErrorResponse(404, "not_found");
      accounts = accounts.filter((item) => item.id !== id);
      return new Response(null, { status: 204 });
    }
    if (target === undefined) return apiErrorResponse(404, "not_found");
    const change = (next: LocalAccount) => {
      accounts = accounts.map((item) => (item.id === next.id ? next : item));
      return next;
    };
    if (action === "password") {
      return json(200, {
        account: change({ ...target, mustChangePassword: true }),
        password: "n3wpw-n3wpw-n3wpw-n3wpw",
      });
    }
    if (action === "disable") return json(200, change({ ...target, disabled: true }));
    if (action === "enable") return json(200, change({ ...target, disabled: false }));
    return undefined;
  };
  return { routes, requests };
}

async function openPage(
  options: {
    readonly session?: Session;
    readonly server?: ReturnType<typeof accountServer>;
    readonly locale?: "de" | "en";
  } = {},
) {
  const server = options.server ?? accountServer();
  const app = await renderApp({
    url: "/admin/local-accounts",
    locale: options.locale,
    session: options.session ?? session({ role: "admin" }),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes: server.routes,
  });
  return { ...app, server };
}

const rowOf = async (name: string) => {
  const cell = await screen.findByText(name);
  const row = cell.closest("tr");
  if (row === null) throw new Error(`no row for ${name}`);
  return row;
};

describe("Administration · Lokale Konten", () => {
  test("lists the accounts with user name, roles, last sign-in, status and their actions", async () => {
    await openPage();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Lokale Konten");
    // The tab sits beside "Direkte Rollen" and is the open one.
    const tabs = within(screen.getByRole("navigation", { name: "Administration" }));
    expect(tabs.getByRole("link", { name: "Lokale Konten" }).getAttribute("aria-current")).toBe(
      "page",
    );

    const anna = within(await rowOf("Anna Weber"));
    expect(anna.getByText("anna.weber")).toBeTruthy();
    expect(anna.getByText("Key-User (Vertrieb)")).toBeTruthy();
    expect(anna.getByText("aktiv")).toBeTruthy();
    expect(anna.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Passwort zurücksetzen",
      "Deaktivieren",
    ]);
    expect(anna.getByRole("button", { name: "Passwort zurücksetzen: Anna Weber" })).toBeTruthy();
    // No fixed minimum width that hides the row's buttons off a 1024px card: the table
    // fits its card, the buttons wrap, and their column stays at the scroller's right edge.
    expect(screen.getByRole("table").className).not.toMatch(/min-w-/);
    const disable = anna.getByRole("button", { name: "Konto von Anna Weber deaktivieren" });
    expect(disable.parentElement?.className).toContain("flex-wrap");
    expect(disable.closest("td")?.className).toContain("sticky right-0");

    const ben = within(await rowOf("Ben Krause"));
    expect(ben.getByText("noch nie")).toBeTruthy();
    expect(ben.getByText("Einmalpasswort offen")).toBeTruthy();
    // Only an account that never signed in is deleted.
    expect(ben.getByRole("button", { name: "Konto von Ben Krause löschen" })).toBeTruthy();

    const eva = within(await rowOf("Eva Expert"));
    expect(eva.getByText("deaktiviert")).toBeTruthy();
    expect(eva.getAllByRole("button").map((button) => button.textContent)).toEqual(["Aktivieren"]);
    expect(screen.getByText("3 Konten")).toBeTruthy();
    // The known limits, and where further roles are given.
    const note = screen.getByRole("note");
    expect(note.textContent).toContain("ohne zweiten Faktor");
    expect(within(note).getByRole("link", { name: "Direkte Rollen" })).toBeTruthy();
  });

  test("the admin's own account offers no reset, no disable and no delete", async () => {
    await openPage({
      session: session({ role: "admin", user: { id: ANNA.id, displayName: "Anna Weber" } }),
    });
    const anna = within(await rowOf("Anna Weber"));
    expect(anna.getByText("Ihr Konto")).toBeTruthy();
    // A reset would sign the admin out before the one-time password is read: their own password
    // is Konto · Passwort ändern.
    expect(anna.queryAllByRole("button")).toEqual([]);
  });

  test("Konto anlegen: the form, then the one-time password shown once", async () => {
    const app = await openPage({ server: accountServer([]) });
    expect(await screen.findByText(/Noch kein lokales Konto/)).toBeTruthy();
    await app.user.click(screen.getByRole("button", { name: "Konto anlegen" }));
    const dialog = within(await screen.findByRole("dialog"));

    // Nothing typed: the first missing field is marked and focused, nothing is sent.
    await app.user.click(dialog.getByRole("button", { name: "Konto anlegen" }));
    expect(dialog.getByLabelText("Benutzername").getAttribute("aria-invalid")).toBe("true");
    expect(app.server.requests.filter((request) => request.method === "POST")).toEqual([]);

    // The form lower-cases the user name as the sign-in does.
    await app.user.type(dialog.getByLabelText("Benutzername"), "Kai.Berg");
    expect((dialog.getByLabelText("Benutzername") as HTMLInputElement).value).toBe("kai.berg");
    await app.user.type(dialog.getByLabelText("Name"), "Kai Berg");
    await app.user.click(dialog.getByRole("button", { name: "Key-User" }));
    await app.user.selectOptions(dialog.getByLabelText("Abteilung"), "vertrieb");
    await app.user.click(dialog.getByRole("button", { name: "Konto anlegen" }));

    expect(await dialog.findByRole("heading", { name: "Konto angelegt" })).toBeTruthy();
    expect(app.server.requests.find((request) => request.method === "POST")?.body).toEqual({
      username: "kai.berg",
      displayName: "Kai Berg",
      role: "keyuser",
      department: "vertrieb",
    });
    expect(dialog.getByText(ONE_TIME)).toBeTruthy();
    expect(dialog.getByText(/Nur jetzt sichtbar/)).toBeTruthy();
    expect(dialog.getByText(`${window.location.origin}/login`)).toBeTruthy();
    expect(dialog.getByText(/legt Kai Berg ein eigenes Passwort fest/)).toBeTruthy();
    // While the password shows, Esc does not close the dialog.
    await app.user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeTruthy();

    await app.user.click(dialog.getByRole("button", { name: "Fertig" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Closing drops the password: nothing on the page keeps it.
    expect(document.body.textContent).not.toContain(ONE_TIME);
    expect(await screen.findByText("Konto für Kai Berg angelegt.")).toBeTruthy();
    expect(within(await rowOf("Kai Berg")).getByText("Einmalpasswort offen")).toBeTruthy();
  });

  test("a taken user name marks its field; the dialog stays open", async () => {
    const app = await openPage();
    await app.user.click(await screen.findByRole("button", { name: "Konto anlegen" }));
    const dialog = within(await screen.findByRole("dialog"));
    await app.user.type(dialog.getByLabelText("Benutzername"), "anna.weber");
    await app.user.type(dialog.getByLabelText("Name"), "Andere Anna");
    await app.user.click(dialog.getByRole("button", { name: "Konto anlegen" }));
    expect(await dialog.findByText(/^Diesen Benutzernamen gibt es schon\. Falls Sie/)).toBeTruthy();
    expect(dialog.getByLabelText("Benutzername").getAttribute("aria-invalid")).toBe("true");
    // An edit answers the refusal.
    await app.user.type(dialog.getByLabelText("Benutzername"), "2");
    expect(dialog.queryByText(/^Diesen Benutzernamen gibt es schon/)).toBeNull();
  });

  test("an account whose answer got lost: look first, and a new password can be had (#1020)", async () => {
    const server = accountServer([]);
    const app = await openPage({ server: { ...server, routes: withLostAnswers(server.routes) } });
    await app.user.click(await screen.findByRole("button", { name: "Konto anlegen" }));
    const dialog = within(await screen.findByRole("dialog"));
    await app.user.type(dialog.getByLabelText("Benutzername"), "kai.berg");
    await app.user.type(dialog.getByLabelText("Name"), "Kai Berg");
    await app.user.click(dialog.getByRole("button", { name: "Konto anlegen" }));
    const note = await dialog.findByRole("alert");
    expect(note.textContent).toMatch(/^Ob das Konto angelegt wurde, ist nicht bekannt/);
    expect(note.textContent).toContain("setzen Sie sein Passwort zurück");
    // The second try, also one the browser makes by itself, is refused: that text names the case, too.
    await app.user.click(dialog.getByRole("button", { name: "Konto anlegen" }));
    await app.user.click(dialog.getByRole("button", { name: "Abbrechen" }));
    // The list has it without a reload.
    const row = within(await rowOf("Kai Berg"));
    await app.user.click(row.getByRole("button", { name: "Passwort zurücksetzen: Kai Berg" }));
    const reset = within(await screen.findByRole("dialog"));
    await app.user.click(reset.getByRole("button", { name: "Passwort zurücksetzen" }));
    expect((await reset.findByRole("alert")).textContent).toMatch(
      /^Ob das Passwort zurückgesetzt wurde, ist nicht bekannt.* Setzen Sie es noch einmal zurück/,
    );
  });

  test("Passwort zurücksetzen asks first, then shows the new one-time password once", async () => {
    const app = await openPage();
    await app.user.click(
      within(await rowOf("Anna Weber")).getByRole("button", {
        name: "Passwort zurücksetzen: Anna Weber",
      }),
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("heading", { name: "Passwort zurücksetzen?" })).toBeTruthy();
    expect(dialog.getByText(/in jedem Browser abgemeldet/)).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Passwort zurücksetzen" }));

    expect(await dialog.findByRole("heading", { name: "Neues Einmalpasswort" })).toBeTruthy();
    expect(dialog.getByText("n3wpw-n3wpw-n3wpw-n3wpw")).toBeTruthy();
    expect(app.server.requests.at(-2)?.url).toBe(
      `/api/v1/admin/local-accounts/${ANNA.id}/password`,
    );
    await app.user.click(dialog.getByRole("button", { name: "Fertig" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      await screen.findByText(
        "Anna Weber hat ein neues Einmalpasswort und ist überall abgemeldet.",
      ),
    ).toBeTruthy();
    expect(within(await rowOf("Anna Weber")).getByText("Einmalpasswort offen")).toBeTruthy();
  });

  test("while a reset or a create runs, nothing closes the dialog and loses its password", async () => {
    const server = accountServer();
    // Each POST waits until the test lets it answer.
    let release = () => {};
    const app = await renderApp({
      url: "/admin/local-accounts",
      session: session({ role: "admin" }),
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: async (request) => {
        if (request.method === "POST")
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        return server.routes(request);
      },
    });
    const triesToClose = async (dialog: HTMLElement) => {
      expect(
        (within(dialog).getByRole("button", { name: "Abbrechen" }) as HTMLButtonElement).disabled,
      ).toBe(true);
      await app.user.keyboard("{Escape}");
      expect(screen.getByRole("dialog")).toBe(dialog);
    };

    await app.user.click(
      within(await rowOf("Anna Weber")).getByRole("button", {
        name: "Passwort zurücksetzen: Anna Weber",
      }),
    );
    let dialog = await screen.findByRole("dialog");
    await app.user.click(within(dialog).getByRole("button", { name: "Passwort zurücksetzen" }));
    await triesToClose(dialog);
    release();
    expect(await within(dialog).findByText("n3wpw-n3wpw-n3wpw-n3wpw")).toBeTruthy();
    await app.user.click(within(dialog).getByRole("button", { name: "Fertig" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await app.user.click(screen.getByRole("button", { name: "Konto anlegen" }));
    dialog = await screen.findByRole("dialog");
    await app.user.type(within(dialog).getByLabelText("Benutzername"), "kai.berg");
    await app.user.type(within(dialog).getByLabelText("Name"), "Kai Berg");
    await app.user.click(within(dialog).getByRole("button", { name: "Konto anlegen" }));
    await triesToClose(dialog);
    release();
    expect(await within(dialog).findByText(ONE_TIME)).toBeTruthy();
  });

  test("Deaktivieren and Aktivieren ask first and change the row", async () => {
    const app = await openPage();
    await app.user.click(
      within(await rowOf("Anna Weber")).getByRole("button", {
        name: "Konto von Anna Weber deaktivieren",
      }),
    );
    let dialog = within(await screen.findByRole("dialog"));
    expect(
      dialog.getByText(/API-Tokens und MCP-Verbindungen der Person werden widerrufen/),
    ).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Deaktivieren" }));
    expect(
      await screen.findByText("Anna Weber ist deaktiviert und überall abgemeldet."),
    ).toBeTruthy();
    await waitFor(async () =>
      expect(within(await rowOf("Anna Weber")).getByText("deaktiviert")).toBeTruthy(),
    );

    await app.user.click(
      within(await rowOf("Eva Expert")).getByRole("button", {
        name: "Konto von Eva Expert aktivieren",
      }),
    );
    dialog = within(await screen.findByRole("dialog"));
    await app.user.click(dialog.getByRole("button", { name: "Aktivieren" }));
    expect(await screen.findByText("Eva Expert kann sich wieder anmelden.")).toBeTruthy();
  });

  test("Löschen removes an account that never signed in", async () => {
    const app = await openPage();
    await app.user.click(
      within(await rowOf("Ben Krause")).getByRole("button", {
        name: "Konto von Ben Krause löschen",
      }),
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/hat sich noch nie angemeldet/)).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Löschen" }));
    expect(await screen.findByText("Konto von Ben Krause gelöscht.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("ben.krause")).toBeNull());
  });

  test("Löschen of an account that signed in meanwhile says to disable it instead", async () => {
    const refusing = await openPage({
      server: accountServer([NEW_BEN], { remove: () => apiErrorResponse(409, "conflict") }),
    });
    await refusing.user.click(
      within(await rowOf("Ben Krause")).getByRole("button", {
        name: "Konto von Ben Krause löschen",
      }),
    );
    const second = within(await screen.findByRole("dialog"));
    await refusing.user.click(second.getByRole("button", { name: "Löschen" }));
    expect((await second.findByRole("alert")).textContent).toContain("sondern deaktiviert");
    expect(second.getByRole("button", { name: "Löschen" }).hasAttribute("disabled")).toBe(true);
  });

  test("with the company login and auto, the tab explains instead of listing", async () => {
    await openPage({
      server: accountServer([], { setting: { enabled: false, setting: "auto", oidc: true } }),
    });
    const note = await screen.findByText(/meldet mit dem Firmen-Login an/);
    expect(note.textContent).toContain("C4V_LOCAL_ACCOUNTS=true");
    expect(within(note).getByRole("link", { name: "Rollen-Zuordnung" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Konto anlegen" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  test("turned off by hand, the note names the setting; in English too", async () => {
    await openPage({
      locale: "en",
      server: accountServer([], { setting: { enabled: false, setting: "false", oidc: false } }),
    });
    const note = await screen.findByText(/turned off in the server's configuration/);
    expect(note.textContent).toContain("C4V_LOCAL_ACCOUNTS=false");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Local accounts");
  });

  test("a non-admin gets the admins-only note and no request", async () => {
    const app = await openPage({ session: session({ role: "expert" }) });
    expect(await screen.findByText(/Nur für Administratoren/)).toBeTruthy();
    expect(app.server.requests).toEqual([]);
  });
});

describe("sign-in with local accounts", () => {
  let replace: MockInstance<(url: string) => void>;
  beforeEach(() => {
    replace = vi.spyOn(browserNavigation, "replace").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const KAI = session({
    user: { id: "u-kai", displayName: "Kai Berg" },
    role: "keyuser",
    departments: ["org:vertrieb"],
    localAccount: true,
  });

  /** The login routes of an account that holds a one-time password. */
  function oneTimeLogin(options: { readonly refuse?: () => Response | undefined } = {}) {
    const requests: ApiRequest[] = [];
    return {
      requests,
      login: (body: { username: string; password: string }) =>
        body.username === "kai.berg" && body.password === ONE_TIME
          ? apiErrorResponse(403, "password_change_required")
          : apiErrorResponse(401, "invalid_credentials"),
      loginWithNewPassword: (body: object): Response => {
        requests.push({ method: "POST", url: "/api/v1/auth/login/password", body });
        return options.refuse?.() ?? json(200, KAI);
      },
    };
  }

  test("beside the company login: the button and the form, without a redirect", async () => {
    await renderApp({
      session: null,
      methods: { ...OIDC_ONLY, localAccounts: true },
      url: "/r/main/landscape",
    });
    expect(await screen.findByRole("link", { name: "Mit Microsoft anmelden" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Mit Benutzername und Passwort" })).toBeTruthy();
    expect(screen.getByLabelText("Benutzername")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  test("a one-time password leads to Neues Passwort festlegen before anything else", async () => {
    const server = oneTimeLogin();
    const app = await renderApp({
      session: null,
      methods: { ...LOCAL_ONLY, localAccounts: true },
      url: "/r/main/process/o2c",
      login: server.login,
      loginWithNewPassword: server.loginWithNewPassword,
    });
    await app.user.type(await screen.findByLabelText("Benutzername"), "kai.berg");
    await app.user.type(screen.getByLabelText("Passwort"), ONE_TIME);
    await app.user.click(screen.getByRole("button", { name: "Anmelden" }));

    expect(await screen.findByRole("heading", { name: "Neues Passwort festlegen" })).toBeTruthy();
    expect(currentPath(app.router)).toBe("/login");
    // No "wrong password" note: the credentials were right.
    expect(screen.queryByText("Benutzername oder Passwort ist falsch.")).toBeNull();
    expect(screen.getByText(/Mindestens 12 Zeichen/)).toBeTruthy();

    // Too short, then a repeat that differs: each is said at its field, nothing is sent.
    await app.user.type(screen.getByLabelText("Neues Passwort"), "zu kurz");
    await app.user.click(screen.getByRole("button", { name: "Passwort festlegen und anmelden" }));
    expect(screen.getByText("Das Passwort braucht mindestens 12 Zeichen.")).toBeTruthy();
    await app.user.clear(screen.getByLabelText("Neues Passwort"));
    await app.user.type(screen.getByLabelText("Neues Passwort"), NEW_PASSWORD);
    await app.user.type(screen.getByLabelText("Neues Passwort wiederholen"), "etwas anderes hier");
    await app.user.click(screen.getByRole("button", { name: "Passwort festlegen und anmelden" }));
    expect(screen.getByText("Die beiden Eingaben stimmen nicht überein.")).toBeTruthy();
    expect(server.requests).toEqual([]);

    await app.user.clear(screen.getByLabelText("Neues Passwort wiederholen"));
    await app.user.type(screen.getByLabelText("Neues Passwort wiederholen"), NEW_PASSWORD);
    await app.user.click(screen.getByRole("button", { name: "Passwort festlegen und anmelden" }));

    // Signed in, at the page the person wanted.
    expect(await screen.findByRole("heading", { level: 1, name: "Prozess-Journey" })).toBeTruthy();
    expect(server.requests.map((request) => request.body)).toEqual([
      { username: "kai.berg", password: ONE_TIME, newPassword: NEW_PASSWORD },
    ]);
    expect(screen.getByRole("button", { name: "KB – Angemeldet als Kai Berg" })).toBeTruthy();
  });

  test.each(["busy", "cookie-dropped"] as const)(
    "first-password sign-in explains %s without navigating away",
    async (kind) => {
      const server = oneTimeLogin({
        refuse: () =>
          kind === "busy"
            ? json(429, {
                code: "too_many_attempts",
                message: "Too many sign-in attempts",
                details: { retryAfterSeconds: 600 },
              })
            : undefined,
      });
      const app = await renderApp({
        session: null,
        methods: { ...LOCAL_ONLY, localAccounts: true },
        locale: "en",
        url: "/r/main/landscape",
        login: server.login,
        loginWithNewPassword: server.loginWithNewPassword,
        cookieDropped: kind === "cookie-dropped",
      });
      await app.user.type(await screen.findByLabelText("Username"), "kai.berg");
      await app.user.type(screen.getByLabelText("Password"), ONE_TIME);
      await app.user.click(screen.getByRole("button", { name: "Sign in" }));
      await app.user.type(await screen.findByLabelText("New password"), NEW_PASSWORD);
      await app.user.type(screen.getByLabelText("Repeat new password"), NEW_PASSWORD);
      await app.user.click(screen.getByRole("button", { name: "Set password and sign in" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(
        kind === "busy"
          ? "Too many sign-in attempts. Try again in 10 minutes."
          : "Signed in, but the browser did not keep the session.",
      );
      expect(currentPath(app.router)).toBe("/login");
    },
  );

  test("the server's rule and a spent one-time password are said; Zurück returns to the form", async () => {
    let answer = () =>
      json(422, { code: "invalid_password", message: "x", details: { reason: "common" } });
    const server = oneTimeLogin({ refuse: () => answer() });
    const app = await renderApp({
      session: null,
      methods: { ...LOCAL_ONLY, localAccounts: true },
      login: server.login,
      loginWithNewPassword: server.loginWithNewPassword,
    });
    await app.user.type(await screen.findByLabelText("Benutzername"), "kai.berg");
    await app.user.type(screen.getByLabelText("Passwort"), ONE_TIME);
    await app.user.click(screen.getByRole("button", { name: "Anmelden" }));
    await app.user.type(await screen.findByLabelText("Neues Passwort"), NEW_PASSWORD);
    await app.user.type(screen.getByLabelText("Neues Passwort wiederholen"), NEW_PASSWORD);
    await app.user.click(screen.getByRole("button", { name: "Passwort festlegen und anmelden" }));
    expect(
      await screen.findByText("Dieses Passwort ist zu häufig. Wählen Sie ein anderes."),
    ).toBeTruthy();

    answer = () => apiErrorResponse(401, "invalid_credentials");
    await app.user.type(screen.getByLabelText("Neues Passwort"), "!");
    await app.user.type(screen.getByLabelText("Neues Passwort wiederholen"), "!");
    await app.user.click(screen.getByRole("button", { name: "Passwort festlegen und anmelden" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Das Einmalpasswort gilt nicht mehr.",
    );
    expect(screen.getByRole("alert").textContent).toContain("melden Sie sich mit diesem an");

    // Set, and the answer got lost (#1020).
    answer = () => new Response("<h1>504</h1>", { status: 504 });
    await app.user.type(screen.getByLabelText("Neues Passwort"), "!");
    await app.user.type(screen.getByLabelText("Neues Passwort wiederholen"), "!");
    await app.user.click(screen.getByRole("button", { name: "Passwort festlegen und anmelden" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /^Ob Ihr neues Passwort gespeichert wurde, ist nicht bekannt.* zuerst mit dem neuen Passwort/,
    );
    await app.user.click(screen.getByRole("button", { name: "Zurück zur Anmeldung" }));
    expect(await screen.findByLabelText("Benutzername")).toBeTruthy();
    expect(screen.queryByLabelText("Neues Passwort")).toBeNull();
  });
});

describe("Konto · Passwort ändern", () => {
  const ME = session({
    user: { id: "u-kai", displayName: "Kai Berg" },
    role: "keyuser",
    localAccount: true,
  });

  function passwordServer(answer: () => Response = () => new Response(null, { status: 204 })) {
    const requests: ApiRequest[] = [];
    return {
      requests,
      routes: (request: ApiRequest): Response | undefined => {
        if (request.url !== "/api/v1/account/password") return undefined;
        requests.push(request);
        return answer();
      },
    };
  }

  test("the account menu links to it for a local account only", async () => {
    const app = await renderApp({ session: ME });
    const trigger = await screen.findByRole("button", { name: /^\S+ – Angemeldet als / });
    trigger.focus();
    await app.user.keyboard("{Enter}");
    const menu = within(await screen.findByRole("menu"));
    await app.user.click(menu.getByRole("menuitem", { name: "Passwort ändern" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Passwort ändern" })).toBeTruthy();
    expect(currentPath(app.router)).toBe("/account/password");
  });

  test("a company login reads that the password is not managed here", async () => {
    const app = await renderApp({ url: "/account/password", session: session({ role: "expert" }) });
    expect(await screen.findByText(/wird nicht in C4visual verwaltet/)).toBeTruthy();
    expect(screen.queryByLabelText("Aktuelles Passwort")).toBeNull();
    const trigger = await screen.findByRole("button", { name: /^\S+ – Angemeldet als / });
    trigger.focus();
    await app.user.keyboard("{Enter}");
    expect(
      within(await screen.findByRole("menu")).queryByRole("menuitem", { name: "Passwort ändern" }),
    ).toBeNull();
  });

  test("changes the password: checks first, sends the two passwords, says it is done", async () => {
    const server = passwordServer();
    const app = await renderApp({ url: "/account/password", session: ME, routes: server.routes });
    const submit = await screen.findByRole("button", { name: "Passwort ändern" });

    await app.user.click(submit);
    expect(screen.getByLabelText("Aktuelles Passwort").getAttribute("aria-invalid")).toBe("true");
    await app.user.type(screen.getByLabelText("Aktuelles Passwort"), "mein altes passwort");
    await app.user.type(screen.getByLabelText("Neues Passwort"), "mein altes passwort");
    await app.user.type(screen.getByLabelText("Neues Passwort wiederholen"), "mein altes passwort");
    await app.user.click(submit);
    expect(
      screen.getByText("Das neue Passwort muss sich vom bisherigen unterscheiden."),
    ).toBeTruthy();
    expect(server.requests).toEqual([]);

    await app.user.clear(screen.getByLabelText("Neues Passwort"));
    await app.user.type(screen.getByLabelText("Neues Passwort"), NEW_PASSWORD);
    await app.user.clear(screen.getByLabelText("Neues Passwort wiederholen"));
    await app.user.type(screen.getByLabelText("Neues Passwort wiederholen"), NEW_PASSWORD);
    await app.user.click(submit);

    expect(
      await screen.findByText("Passwort geändert. Ihre anderen Sitzungen wurden beendet."),
    ).toBeTruthy();
    expect(server.requests.map((request) => request.body)).toEqual([
      { currentPassword: "mein altes passwort", newPassword: NEW_PASSWORD },
    ]);
    // The fields are empty again: nothing keeps a password.
    expect((screen.getByLabelText("Aktuelles Passwort") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Neues Passwort") as HTMLInputElement).value).toBe("");
  });

  test("a wrong current password and a rule the server names mark their fields", async () => {
    let answer = () => apiErrorResponse(401, "invalid_credentials");
    const server = passwordServer(() => answer());
    const app = await renderApp({
      url: "/account/password",
      session: ME,
      routes: server.routes,
      locale: "en",
    });
    await app.user.type(await screen.findByLabelText("Current password"), "not my password");
    await app.user.type(screen.getByLabelText("New password"), NEW_PASSWORD);
    await app.user.type(screen.getByLabelText("Repeat new password"), NEW_PASSWORD);
    await app.user.click(screen.getByRole("button", { name: "Change password" }));
    expect(
      await screen.findByText(
        "The current password is wrong. If you changed it just now, the new one already applies.",
      ),
    ).toBeTruthy();
    // Still signed in: a wrong current password is not an ended session.
    expect(currentPath(app.router)).toBe("/account/password");

    answer = () =>
      json(422, { code: "invalid_password", message: "x", details: { reason: "is_username" } });
    await app.user.type(screen.getByLabelText("Current password"), "!");
    await app.user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("The password must not be the username.")).toBeTruthy();
  });

  test.each([
    ["the connection breaks", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a proxy answers", () => new Response("<h1>504</h1>", { status: 504 })],
    ["a server of another version answers", () => json(200, { done: true })],
  ])("a change whose answer got lost is not called failed: %s (#1020)", async (_, answer) => {
    const app = await renderApp({
      url: "/account/password",
      session: ME,
      routes: ({ url }) => (url === "/api/v1/account/password" ? answer() : undefined),
    });
    await app.user.type(await screen.findByLabelText("Aktuelles Passwort"), "mein altes wort");
    await app.user.type(screen.getByLabelText("Neues Passwort"), NEW_PASSWORD);
    await app.user.type(screen.getByLabelText("Neues Passwort wiederholen"), NEW_PASSWORD);
    await app.user.click(screen.getByRole("button", { name: "Passwort ändern" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /^Ob Ihr Passwort geändert wurde, ist nicht bekannt.* zuerst mit dem neuen Passwort/,
    );
    // No field is called wrong, and what was typed stays.
    expect(screen.getByLabelText("Aktuelles Passwort").getAttribute("aria-invalid")).toBe("false");
  });

  test.each([
    [
      "de",
      600,
      "Zu viele Versuche. Versuchen Sie es in 10 Minuten erneut. Falls Sie das Passwort gerade geändert haben, gilt schon das neue.",
    ],
    [
      "de",
      30,
      "Zu viele Versuche. Versuchen Sie es in 1 Minute erneut. Falls Sie das Passwort gerade geändert haben, gilt schon das neue.",
    ],
    [
      "en",
      61,
      "Too many attempts. Try again in 2 minutes. If you changed the password just now, the new one already applies.",
    ],
  ] as const)(
    "a throttled check (%s, %i s) says how long to wait",
    async (locale, seconds, text) => {
      const server = passwordServer(() =>
        apiErrorResponse(429, "too_many_attempts", { retryAfterSeconds: seconds }),
      );
      const app = await renderApp({
        url: "/account/password",
        session: ME,
        routes: server.routes,
        locale,
      });
      const de = locale === "de";
      await app.user.type(
        await screen.findByLabelText(de ? "Aktuelles Passwort" : "Current password"),
        "mein altes passwort",
      );
      await app.user.type(
        screen.getByLabelText(de ? "Neues Passwort" : "New password"),
        NEW_PASSWORD,
      );
      await app.user.type(
        screen.getByLabelText(de ? "Neues Passwort wiederholen" : "Repeat new password"),
        NEW_PASSWORD,
      );
      await app.user.click(
        screen.getByRole("button", { name: de ? "Passwort ändern" : "Change password" }),
      );
      expect(await screen.findByText(text)).toBeTruthy();
      expect(screen.queryByText(/Versuchen Sie es erneut\.|Please try again\./)).toBeNull();
    },
  );
});
