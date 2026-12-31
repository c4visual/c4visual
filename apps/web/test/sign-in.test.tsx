import { type AuthMethods, safeReturnTo } from "@c4visual/api-contract";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type MockInstance,
  onTestFinished,
  test,
  vi,
} from "vitest";
import { App } from "../src/app";
import { type SignInSearch, signInPlan } from "../src/components/auth/sign-in-page";
import { createI18n } from "../src/i18n";
import { ApiRequestError, sessionQuery } from "../src/lib/api";
import { browserNavigation, oidcLoginUrl, requireSession } from "../src/lib/auth";
import { guardDrafts, memoryDraftAdapter } from "../src/lib/drafts";
import { createQueryClient } from "../src/lib/query-client";
import { createAppRouter } from "../src/router";
import {
  ADMIN_SESSION,
  apiCalls,
  apiErrorResponse,
  currentPath,
  json,
  LOCAL_ONLY,
  mockApi,
  OIDC_AND_LOCAL,
  OIDC_ONLY,
  PUBLIC_DEMO,
  renderApp,
} from "./helpers";
import { macrotask, queriesSettled } from "./settle";

type Rendered = Awaited<ReturnType<typeof renderApp>>;

let replace: MockInstance<(url: string) => void>;
let assign: MockInstance<(url: string) => void>;

beforeEach(() => {
  replace = vi.spyOn(browserNavigation, "replace").mockImplementation(() => {});
  assign = vi.spyOn(browserNavigation, "assign").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function signInLocally(app: Rendered, username = "admin", password = "secret") {
  await app.user.type(await screen.findByLabelText("Benutzername"), username);
  await app.user.type(screen.getByLabelText("Passwort"), password);
  await app.user.click(screen.getByRole("button", { name: "Anmelden" }));
}

/** The app as `main.tsx` starts it. */
async function renderStarted(url: string) {
  const queryClient = createQueryClient();
  const history = createMemoryHistory({ initialEntries: [url] });
  const router = createAppRouter({ queryClient, history });
  const { unmount } = render(
    <StrictMode>
      <App router={router} queryClient={queryClient} i18n={createI18n("de")} />
    </StrictMode>,
  );
  await screen.findByRole("heading", { level: 1 });
  return { router, unmount };
}

/** The page the browser has loaded anew: another one, without anything of the one before. */
async function loadedPage(before: Rendered, options: Parameters<typeof renderApp>[0] = {}) {
  const [url] = replace.mock.calls.at(-1) ?? [];
  before.unmount();
  return renderApp({ ...options, session: null, url });
}

const PUBLIC_DEMO_WITH_ADMIN: AuthMethods = { ...PUBLIC_DEMO, local: true };

const NO_STORAGE = () => {
  throw new Error("no IndexedDB");
};

async function openAccountMenu(app: Rendered) {
  const trigger = await screen.findByRole("button", { name: /^\S+ – Angemeldet als / });
  trigger.focus();
  await app.user.keyboard("{Enter}");
  return screen.findByRole("menu");
}

/** The plan as flags: OIDC offered, local form shown, automatic redirect. */
function signInPlanFor(methods: AuthMethods, search: SignInSearch) {
  const plan = signInPlan(methods, search);
  return { oidc: plan.oidc !== null, local: plan.local, redirect: plan.redirect };
}

function search(app: Rendered): Record<string, unknown> {
  return app.router.state.location.search as Record<string, unknown>;
}

describe("without a session", () => {
  test("OIDC: the browser starts the server's login flow and returns to the deep link", async () => {
    const app = await renderApp({
      session: null,
      methods: OIDC_ONLY,
      url: "/r/main/process/o2c",
    });

    expect(currentPath(app.router)).toBe("/login");
    expect(search(app).returnTo).toBe("/r/main/process/o2c");
    expect(await screen.findByText("Sie werden zur Anmeldung weitergeleitet …")).toBeTruthy();
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/api/v1/auth/oidc/login?returnTo=%2Fr%2Fmain%2Fprocess%2Fo2c",
      ),
    );
    expect(screen.queryByLabelText("Passwort")).toBeNull();
  });

  test("OIDC also wins when the local admin is configured", async () => {
    await renderApp({ session: null, methods: OIDC_AND_LOCAL, url: "/r/main/capabilities" });

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/api/v1/auth/oidc/login?returnTo=%2Fr%2Fmain%2Fcapabilities",
      ),
    );
    expect(screen.queryByLabelText("Passwort")).toBeNull();
  });

  test("local admin: the form signs in and returns to the deep link", async () => {
    const app = await renderApp({
      session: null,
      methods: LOCAL_ONLY,
      url: "/r/main/process/o2c",
    });
    expect(currentPath(app.router)).toBe("/login");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Anmelden");

    await signInLocally(app);

    expect(await screen.findByRole("heading", { level: 1, name: "Prozess-Journey" })).toBeTruthy();
    expect(currentPath(app.router)).toBe("/r/main/process/o2c");
    expect(screen.getByRole("button", { name: "AD – Angemeldet als Admin" }).textContent).toBe(
      "AD",
    );
    const login = app.fetchMock.mock.calls.find(([url]) => url === "/api/v1/auth/login");
    expect(login?.[1]?.method).toBe("POST");
    expect(login?.[1]?.body).toBe('{"username":"admin","password":"secret"}');
    expect(replace).not.toHaveBeenCalled();
  });

  test("the deep link keeps its encoded ref", async () => {
    const app = await renderApp({
      session: null,
      url: "/r/scenario%2Ferp-2027/capabilities",
    });

    await signInLocally(app);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Fähigkeitenlandkarte" }),
    ).toBeTruthy();
    expect(app.router.state.location.href).toBe("/r/scenario%2Ferp-2027/capabilities");
    expect(screen.getByRole("button", { name: /^Stand: scenario\/erp-2027/ })).toBeTruthy();
  });

  test("a wrong password is reported and the form stays", async () => {
    const app = await renderApp({ session: null, url: "/r/main/landscape" });

    await signInLocally(app, "admin", "wrong");

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Benutzername oder Passwort ist falsch.",
    );
    expect(currentPath(app.router)).toBe("/login");
    expect(screen.getByLabelText("Passwort")).toBeTruthy();
  });

  // the server throttles the local login (429 with the wait in its details).
  test.each([
    ["de", 600, "Zu viele Anmeldeversuche. Versuchen Sie es in 10 Minuten erneut."],
    ["de", 1, "Zu viele Anmeldeversuche. Versuchen Sie es in 1 Minute erneut."],
    ["en", 61, "Too many sign-in attempts. Try again in 2 minutes."],
    ["en", 60, "Too many sign-in attempts. Try again in 1 minute."],
  ] as const)(
    "too many attempts (%s, %i s): the form says when to try again",
    async (locale, retryAfterSeconds, text) => {
      const app = await renderApp({
        session: null,
        locale,
        login: () => apiErrorResponse(429, "too_many_attempts", { retryAfterSeconds }),
      });
      await app.user.type(await screen.findByLabelText(/^(Benutzername|Username)$/), "admin");
      await app.user.type(screen.getByLabelText(/^(Passwort|Password)$/), "secret");
      await app.user.click(screen.getByRole("button", { name: /^(Anmelden|Sign in)$/ }));
      expect((await screen.findByRole("alert")).textContent).toBe(text);
      expect(currentPath(app.router)).toBe("/login");
    },
  );

  test("the public demo's limit of sign-in attempts reads the same, for a minute", async () => {
    const app = await renderApp({
      session: null,
      login: () => apiErrorResponse(429, "rate_limited"),
    });
    await signInLocally(app);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Zu viele Anmeldeversuche. Versuchen Sie es in 1 Minute erneut.",
    );
  });

  // https in C4V_PUBLIC_URL, the page opened over plain http. The login answers 200, the browser
  // drops the Secure cookie, and the form must not come back empty without a word.
  describe("a session the browser did not keep", () => {
    const secure = Object.getOwnPropertyDescriptor(window, "isSecureContext");

    afterEach(() => {
      if (secure === undefined) Reflect.deleteProperty(window, "isSecureContext");
      else Object.defineProperty(window, "isSecureContext", secure);
    });

    test.each([
      [
        "de",
        false,
        "Die Anmeldung war erfolgreich, aber der Browser hat die Sitzung nicht behalten. Dieser Server ist für https eingerichtet: Öffnen Sie ihn unter seiner https-Adresse (C4V_PUBLIC_URL).",
      ],
      [
        "en",
        false,
        "Signed in, but the browser did not keep the session. This server is set up for https: open it at its https address (C4V_PUBLIC_URL).",
      ],
      // A secure page that lost the cookie anyway (blocked cookies): no https hint.
      ["en", true, "Signed in, but the browser did not keep the session."],
    ] as const)(
      "%s, secure context %s: the form says so and stays",
      async (locale, isSecure, text) => {
        Object.defineProperty(window, "isSecureContext", { configurable: true, value: isSecure });
        const app = await renderApp({
          session: null,
          locale,
          cookieDropped: true,
          url: "/r/main/landscape",
        });
        await app.user.type(await screen.findByLabelText(/^(Benutzername|Username)$/), "admin");
        await app.user.type(screen.getByLabelText(/^(Passwort|Password)$/), "secret");
        await app.user.click(screen.getByRole("button", { name: /^(Anmelden|Sign in)$/ }));

        expect((await screen.findByRole("alert")).textContent).toBe(text);
        expect(currentPath(app.router)).toBe("/login");
        expect(search(app).returnTo).toBe("/r/main/landscape");
        // The form read the session once after the login, and it was still 401.
        const calls = apiCalls(app.fetchMock);
        const login = calls.indexOf("POST /api/v1/auth/login");
        expect(calls.slice(login + 1)).toContain("GET /api/v1/identity");
      },
    );
  });

  test("the login reads the session once: the workspace language comes with it, no second read", async () => {
    const app = await renderApp({
      session: null,
      workspaceLocale: "en",
      url: "/r/main/process/o2c",
    });
    await signInLocally(app);
    await waitFor(() => expect(currentPath(app.router)).toBe("/r/main/process/o2c"));
    const calls = apiCalls(app.fetchMock);
    const afterLogin = calls.slice(calls.indexOf("POST /api/v1/auth/login") + 1);
    expect(afterLogin.filter((call) => call === "GET /api/v1/identity")).toHaveLength(1);
  });

  test("any other login failure asks to try again", async () => {
    const app = await renderApp({
      session: null,
      login: () => apiErrorResponse(500, "internal_error"),
    });

    await signInLocally(app);

    expect((await screen.findByRole("alert")).textContent).toMatch(/^Die Anmeldung ist fehlg/);
  });

  test("?method=local shows the local admin form although OIDC is configured", async () => {
    const app = await renderApp({
      session: null,
      methods: OIDC_AND_LOCAL,
      url: "/login?method=local&returnTo=%2Fr%2Fmain%2Fcapabilities",
    });

    await signInLocally(app);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Fähigkeitenlandkarte" }),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Mit Microsoft anmelden" })).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  test("the pages in English", async () => {
    await renderApp({ session: null, locale: "en", url: "/r/main/landscape" });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Sign in");
    expect(await screen.findByLabelText("Username")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });
});

describe("returning from a failed OIDC login (/login?error=…)", () => {
  test("says why, offers OIDC again and the local admin, and does not redirect", async () => {
    await renderApp({ methods: OIDC_AND_LOCAL, url: "/login?error=oidc_denied" });

    expect((await screen.findByRole("alert")).textContent).toBe("Die Anmeldung wurde abgebrochen.");
    expect(screen.getByRole("link", { name: "Mit Microsoft anmelden" }).getAttribute("href")).toBe(
      "/api/v1/auth/oidc/login?returnTo=%2F",
    );
    expect(screen.getByRole("heading", { level: 2, name: "Lokaler Administrator" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Anmelden" }).className).toContain("bg-surface");
    expect(replace).not.toHaveBeenCalled();
  });

  test.each([
    ["oidc_unavailable", /^Der Anmeldedienst ist nicht erreichbar/],
    ["oidc_state", /^Diese Anmeldung ist nicht mehr gültig/],
    ["oidc_failed", /^Die Anmeldung ist fehlgeschlagen/],
    ["something_else", /^Die Anmeldung ist fehlgeschlagen/],
  ])("%s has its message", async (code, message) => {
    await renderApp({ methods: OIDC_ONLY, url: `/login?error=${code}` });

    expect((await screen.findByRole("alert")).textContent).toMatch(message);
    expect(screen.queryByLabelText("Passwort")).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  test("the generic preset names single sign-on", async () => {
    await renderApp({
      methods: { local: false, oidc: { provider: "generic", loginUrl: "/api/v1/auth/oidc/login" } },
      url: "/login?error=oidc_denied&returnTo=%2Fr%2Fmain%2Fprocess",
      locale: "en",
    });

    expect(
      (await screen.findByRole("link", { name: "Sign in with single sign-on" })).getAttribute(
        "href",
      ),
    ).toBe("/api/v1/auth/oidc/login?returnTo=%2Fr%2Fmain%2Fprocess");
  });

  // The server's redirect keeps the page the login was for (apps/server routes/oidc.ts).
  const deepLink = "/r/scenario%2Ferp-2027/process/o2c?step=s1";
  const failedLogin = (code: string) =>
    `/login?error=${code}&returnTo=${encodeURIComponent(deepLink)}`;

  test.each(["oidc_unavailable", "oidc_state", "oidc_denied", "oidc_failed"])(
    "after %s, signing in with OIDC again returns to the deep link",
    async (code) => {
      const app = await renderApp({ session: null, methods: OIDC_ONLY, url: failedLogin(code) });

      expect(search(app)).toEqual({ error: code, returnTo: deepLink });
      const link = await screen.findByRole("link", { name: "Mit Microsoft anmelden" });
      expect(link.getAttribute("href")).toBe(
        `/api/v1/auth/oidc/login?returnTo=${encodeURIComponent(deepLink)}`,
      );
      expect(replace).not.toHaveBeenCalled();
    },
  );

  test("the local admin (break-glass) also returns to the deep link", async () => {
    const app = await renderApp({
      session: null,
      methods: OIDC_AND_LOCAL,
      url: failedLogin("oidc_unavailable"),
    });

    await signInLocally(app);

    expect(await screen.findByRole("heading", { level: 1, name: "Prozess-Journey" })).toBeTruthy();
    expect(app.router.state.location.href).toBe(deepLink);
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("back from the IdP's logout (/login?signedOut=true)", () => {
  test.each([
    ["OIDC only", OIDC_ONLY],
    ["OIDC and the local admin", OIDC_AND_LOCAL],
  ])("%s: says signed out and waits for a click", async (_case, methods) => {
    const app = await renderApp({ session: null, methods, url: "/login?signedOut=true" });

    expect(search(app)).toEqual({ signedOut: true });
    expect(await screen.findByRole("link", { name: "Mit Microsoft anmelden" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Sie sind abgemeldet.");
    expect(screen.queryByLabelText("Passwort")).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  test("the local admin sign-in stays reachable at ?method=local", async () => {
    await renderApp({ session: null, methods: OIDC_AND_LOCAL, url: "/login?method=local" });

    expect(await screen.findByLabelText("Passwort")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Mit Microsoft anmelden" })).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("sign-in page states", () => {
  test("login methods unavailable: a reload button", async () => {
    await renderApp({ session: null, methods: 503 });

    expect((await screen.findByRole("alert")).textContent).toMatch(/nicht erreichbar/);
    expect(screen.getByRole("button", { name: "Neu laden" })).toBeTruthy();
  });

  test("no login method configured", async () => {
    await renderApp({ session: null, methods: { local: false, oidc: null } });

    expect(await screen.findByText(/keine Anmeldung eingerichtet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Anmelden" })).toBeNull();
  });

  test.each([
    [OIDC_ONLY, { oidc: true, local: false, redirect: true }],
    [LOCAL_ONLY, { oidc: false, local: true, redirect: false }],
    [OIDC_AND_LOCAL, { oidc: true, local: false, redirect: true }],
  ])("plan for %j", (methods, expected) => {
    expect(signInPlanFor(methods, {})).toEqual(expected);
  });

  test("plans after errors, sign-out and ?method=local", () => {
    expect(signInPlanFor(OIDC_AND_LOCAL, { error: "oidc_failed" })).toEqual({
      oidc: true,
      local: true,
      redirect: false,
    });
    expect(signInPlanFor(OIDC_AND_LOCAL, { signedOut: true })).toEqual({
      oidc: true,
      local: false,
      redirect: false,
    });
    expect(signInPlanFor(OIDC_AND_LOCAL, { method: "local" })).toEqual({
      oidc: false,
      local: true,
      redirect: false,
    });
    // Without a local admin, ?method=local changes nothing.
    expect(signInPlanFor(OIDC_ONLY, { method: "local" })).toEqual({
      oidc: true,
      local: false,
      redirect: true,
    });
  });
});

describe("returnTo", () => {
  test("only app-relative paths, never the sign-in itself", () => {
    expect(safeReturnTo("/r/main/process/o2c")).toBe("/r/main/process/o2c");
    expect(safeReturnTo("/r/scenario%2Ferp-2027/landscape?x=1#a")).toBe(
      "/r/scenario%2Ferp-2027/landscape?x=1#a",
    );
    for (const unsafe of [
      undefined,
      42,
      "",
      "r/main",
      "//evil.example/x",
      "https://evil.example/x",
      "/\\evil.example",
      "/r/main\n/x",
      "/login",
      "/login?returnTo=%2Fx",
      "/login/",
      `/${"a".repeat(2048)}`,
    ]) {
      expect(safeReturnTo(unsafe), String(unsafe)).toBe("/");
    }
  });

  test("an unsafe returnTo opens the start page after login", async () => {
    const app = await renderApp({ session: null, url: "/login?returnTo=%2F%2Fevil.example" });

    await signInLocally(app);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Unternehmenslandschaft" }),
    ).toBeTruthy();
    expect(currentPath(app.router)).toBe("/r/main/landscape");
  });

  test("the OIDC login URL stays on this server", () => {
    expect(
      oidcLoginUrl({ provider: "generic", loginUrl: "https://evil.example/login" }, "/r/main"),
    ).toBe("/api/v1/auth/oidc/login?returnTo=%2Fr%2Fmain");
    expect(oidcLoginUrl({ provider: "generic", loginUrl: "/api/v2/login" }, "//evil")).toBe(
      "/api/v2/login?returnTo=%2F",
    );
  });
});

describe("sign out", () => {
  test("from the avatar menu; afterwards the sign-in shows", async () => {
    const app = await renderApp({ url: "/r/main/process/o2c" });
    expect(app.queryClient.getQueryData(["refs"])).toBeDefined();

    const menu = await openAccountMenu(app);
    expect(within(menu).getByText("Angemeldet als Dirk Mertens")).toBeTruthy();
    await app.user.click(within(menu).getByRole("menuitem", { name: "Abmelden" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Anmelden" })).toBeTruthy();
    expect(currentPath(app.router)).toBe("/login");
    expect(screen.getByText("Sie sind abgemeldet.")).toBeTruthy();
    expect(apiCalls(app.fetchMock)).toContain("POST /api/v1/auth/logout");
    // Nothing of the user stays in the cache.
    expect(app.queryClient.getQueryData(["refs"])).toBeUndefined();
    await waitFor(() => expect(app.queryClient.getQueryData(["session"])).toBeUndefined());

    // What this page still does is nobody's any more: there is no form on it, and it is loaded anew once.
    await waitFor(() => expect(replace.mock.calls).toEqual([["/login?signedOut=true"]]));
    await queriesSettled(app.queryClient);
    expect(screen.queryByLabelText("Benutzername")).toBeNull();

    // Signing in again works from there.
    const next = await loadedPage(app);
    expect(screen.getByText("Sie sind abgemeldet.")).toBeTruthy();
    await signInLocally(next);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Unternehmenslandschaft" }),
    ).toBeTruthy();
  });

  test.each(["/r/main/landscape", "/interviews"] as const)(
    "OIDC sign-out leaves the guarded shell before ending the IdP session (%s)",
    async (url) => {
      const endSessionUrl = "https://login.example.com/logout?id_token_hint=t";
      const app = await renderApp({
        url,
        methods: OIDC_ONLY,
        session: url === "/interviews" ? { ...ADMIN_SESSION, role: null } : ADMIN_SESSION,
        logout: () => json(200, { endSessionUrl }),
        routes: (request) =>
          request.method === "GET" && request.url === "/api/v1/interviews"
            ? json(200, { items: [], nextCursor: null })
            : undefined,
      });
      let locationAtAssign: unknown;
      let cachedUserAtAssign: unknown;
      assign.mockImplementation(() => {
        locationAtAssign = {
          pathname: currentPath(app.router),
          search: search(app),
        };
        cachedUserAtAssign = app.queryClient.getQueryData(["session"]);
      });
      const menu = await openAccountMenu(app);
      await app.user.click(within(menu).getByRole("menuitem", { name: "Abmelden" }));
      await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(endSessionUrl));
      expect(locationAtAssign).toEqual({ pathname: "/login", search: { signedOut: true } });
      expect(cachedUserAtAssign).toBeUndefined();
      expect(currentPath(app.router)).toBe("/login");
      expect(search(app)).toEqual({ signedOut: true });
      expect(screen.getByRole("status").textContent).toBe("Sie sind abgemeldet.");
      expect(replace).not.toHaveBeenCalled();
    },
  );

  test("with OIDC and no IdP logout, the sign-in waits for a click", async () => {
    const app = await renderApp({ methods: OIDC_ONLY });

    const menu = await openAccountMenu(app);
    await app.user.click(within(menu).getByRole("menuitem", { name: "Abmelden" }));

    expect(await screen.findByRole("link", { name: "Mit Microsoft anmelden" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Sie sind abgemeldet.");
    // The page itself, and not the provider's.
    await waitFor(() => expect(replace.mock.calls).toEqual([["/login?signedOut=true"]]));
  });

  test("a page the browser brings back out of its memory is loaded anew", async () => {
    const reload = vi.spyOn(browserNavigation, "reload").mockImplementation(() => {});
    const shown = (persisted: boolean) =>
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
    shown(true);
    const others = reload.mock.calls.length;
    reload.mockClear();
    const app = await renderApp();
    const menu = await openAccountMenu(app);
    await app.user.click(within(menu).getByRole("menuitem", { name: "Abmelden" }));
    await waitFor(() => expect(replace).toHaveBeenCalled());
    shown(false);
    expect(reload).not.toHaveBeenCalled();
    shown(true);
    // Pages that earlier tests have left hear it as well: this one is one more.
    expect(reload).toHaveBeenCalledTimes(others + 1);
  });

  test("a failed sign-out is shown in the menu", async () => {
    const app = await renderApp({ logout: () => apiErrorResponse(500, "internal_error") });

    const menu = await openAccountMenu(app);
    await app.user.click(within(menu).getByRole("menuitem", { name: "Abmelden" }));

    expect((await within(menu).findByRole("alert")).textContent).toBe(
      "Abmelden fehlgeschlagen. Versuchen Sie es erneut.",
    );
    expect(currentPath(app.router)).toBe("/r/main/landscape");
  });
});

/**
 * Watches every console method (the calls still reach the output): the expected 403 must not
 * report anything, neither React (an error caught by a boundary) nor the router ("Error in route
 * match").
 */
function watchConsole() {
  const methods = ["error", "warn", "log", "info", "debug"] as const;
  const spies = methods.map((method) => vi.spyOn(console, method));
  return () => spies.flatMap((spy) => spy.mock.calls);
}

describe("signed in without a role (403)", () => {
  test("the no-access page offers to sign out, without a console report", async () => {
    const consoleCalls = watchConsole();
    const app = await renderApp({ session: 403, url: "/r/main/landscape" });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kein Zugriff");
    expect(screen.getByText(/^Sie sind angemeldet, aber Ihrem Konto/)).toBeTruthy();
    // The guard hands the 403 to the layout as route context; no error boundary is involved.
    const layout = app.router.state.matches.find((match) => match.routeId === "/r/$ref");
    expect(layout?.status).toBe("success");
    expect(layout?.error).toBeUndefined();
    expect(layout?.context.access).toBe("forbidden");
    // Neither the shell nor the page behind it: nothing but the session (and the public branding
    // every page reads once at start) is asked for.
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("banner")).toBeNull();
    expect(new Set(apiCalls(app.fetchMock))).toEqual(
      new Set(["GET /api/v1/branding", "GET /api/v1/identity"]),
    );

    await app.user.click(screen.getByRole("button", { name: "Abmelden" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Anmelden" })).toBeTruthy();
    expect(apiCalls(app.fetchMock)).toContain("POST /api/v1/auth/logout");
    expect(consoleCalls()).toEqual([]);
  });

  test("a deep link shows the no-access page too, in English", async () => {
    const consoleCalls = watchConsole();
    const app = await renderApp({ session: 403, locale: "en", url: "/r/main/process/o2c" });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("No access");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    expect(currentPath(app.router)).toBe("/r/main/process/o2c");
    expect(consoleCalls()).toEqual([]);
  });

  test("a granted session still gets the shell", async () => {
    const app = await renderApp({ url: "/r/main/landscape" });

    const layout = app.router.state.matches.find((match) => match.routeId === "/r/$ref");
    expect(layout?.context.access).toBe("granted");
    expect(screen.getByRole("navigation")).toBeTruthy();
  });

  /**
   * Any other failure of the session check is unexpected and goes to the route's error component:
   * React reports the caught error with console.error, and the router warns "Error in route match:
   * /r/$ref/r/main" (its match id: route id + path). Both are expected here, so they are kept out
   * of the test output; any other console output still shows.
   */
  test("any other session failure still shows the error page", async () => {
    const reported: unknown[][] = [];
    for (const method of ["error", "warn"] as const) {
      const original = console[method];
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        const expected = args.some(
          (arg) =>
            (arg instanceof ApiRequestError && arg.code === "internal_error") ||
            (typeof arg === "string" && arg.startsWith("Warning: Error in route match: /r/$ref")),
        );
        if (expected) reported.push(args);
        else original(...args);
      });
    }

    await renderApp({ session: 500, url: "/r/main/landscape" });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Etwas ist schiefgelaufen");
    expect(screen.getByRole("button", { name: "Neu laden" })).toBeTruthy();
    expect(reported.flat().filter((arg) => arg instanceof ApiRequestError)).not.toHaveLength(0);
  });
});

describe("a session that ends while the page is open", () => {
  test("the next 401 opens the sign-in, which returns to the page", async () => {
    const app = await renderApp({ url: "/r/main/masterdata/data-ownership" });

    app.endSession();
    await app.queryClient.invalidateQueries({ queryKey: ["refs"] });

    expect(await screen.findByRole("heading", { level: 1, name: "Anmelden" })).toBeTruthy();
    expect(search(app).returnTo).toBe("/r/main/masterdata/data-ownership");
    await waitFor(() => expect(replace.mock.calls).toEqual([[app.router.state.location.href]]));
    // Somebody else may sign in, and a request of this page would go out in their name.
    expect(screen.queryByLabelText("Benutzername")).toBeNull();

    const next = await loadedPage(app);
    await signInLocally(next);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Datenhoheitsmatrix" }),
    ).toBeTruthy();
    expect(next.queryClient.getQueryData(["session"])).toEqual(ADMIN_SESSION);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["once the drafts of the page are written", true],
    ["after a second, when the browser does not say that they are", false],
  ])("the sign-in is loaded %s", async (_, answers) => {
    const written = Promise.withResolvers<undefined>();
    const drafts = { ...guardDrafts(memoryDraftAdapter), list: () => written.promise };
    const app = await renderApp({ drafts });
    vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    app.endSession();
    await app.queryClient.invalidateQueries({ queryKey: ["refs"] });
    await screen.findByRole("heading", { level: 1, name: "Anmelden" });
    await queriesSettled(app.queryClient);
    expect(replace).not.toHaveBeenCalled();
    if (answers) written.resolve(undefined);
    else await vi.advanceTimersByTimeAsync(1000);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
  });
});

describe("a page nobody was signed in on never loads the sign-in anew, whatever it finds (#1063)", () => {
  const never = () => new Promise<Response>(() => {});
  const url = "/login?method=local&returnTo=%2Fr%2Fmain%2Fcapabilities";
  test.each<readonly [string, Parameters<typeof renderApp>[0], string]>([
    ["somebody is signed in already", { session: ADMIN_SESSION }, "Benutzername"],
    ["nobody is signed in", { session: null }, "Benutzername"],
    ["the server fails", { session: 500 }, "Benutzername"],
    ["the company login is there, too", { session: null, methods: OIDC_AND_LOCAL }, "Benutzername"],
    ["the login methods cannot be read", { session: null, methods: 503 }, "Neu laden"],
    ["a public demo", { session: null, methods: PUBLIC_DEMO_WITH_ADMIN }, "Benutzername"],
    [
      "the browser keeps nothing",
      { session: null, drafts: guardDrafts(NO_STORAGE) },
      "Benutzername",
    ],
  ])("%s", async (_, options, there) => {
    // Loading anew ends at the same address on another page: each of them has to stand still.
    for (let page = 0; page < 2; page++) {
      const app = await renderApp({ ...options, url });
      await queriesSettled(app.queryClient);
      expect(screen.queryByLabelText(there) ?? screen.queryByText(there)).toBeTruthy();
      for (let turn = 0; turn < 10; turn++) await macrotask();
      app.unmount();
    }
    expect(replace).not.toHaveBeenCalled();
  });

  test("a server that never answers", async () => {
    mockApi({ session: null });
    vi.stubGlobal("fetch", never);
    const app = await renderStarted(url);
    for (let turn = 0; turn < 10; turn++) await macrotask();
    expect(screen.getByText("Anmeldung wird vorbereitet …")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    app.unmount();
  });
});

test.each<readonly [string, Parameters<typeof renderApp>[0], string]>([
  // The form says so and stays.
  ["a browser that does not keep the session", { cookieDropped: true }, "/login"],
  // The session holds all the same, so the page stays.
  ["a page behind the sign-in that is refused at once", { refs: 401 }, "/r/main/capabilities"],
])("%s: nothing is loaded anew (#1063)", async (_, options, path) => {
  const app = await renderApp({ ...options, session: null, url: "/r/main/capabilities" });
  await signInLocally(app);
  await waitFor(() => expect(app.queryClient.isMutating()).toBe(0));
  await queriesSettled(app.queryClient);
  for (let turn = 0; turn < 10; turn++) await macrotask();
  expect(currentPath(app.router)).toBe(path);
  expect(replace).not.toHaveBeenCalled();
});

test("the person's own sign-in is no use of the page before: the form may be drawn once more while the next page is loaded (#1063)", async () => {
  const app = await renderApp({ session: null, url: "/login" });
  app.queryClient.setQueryData(sessionQuery.queryKey, ADMIN_SESSION);
  await requireSession(app.queryClient, "/r/main/capabilities");
  // As the language of the workspace does, which comes with the session.
  await act(() => app.i18n.changeLanguage("en"));
  expect(screen.getByLabelText("Username")).toBeTruthy();
  await queriesSettled(app.queryClient);
  expect(replace).not.toHaveBeenCalled();
});

test("a server that says nothing more keeps nobody signed in at the company (#1063)", async () => {
  const endSessionUrl = "https://login.example.com/logout?id_token_hint=t";
  const app = await renderApp({ methods: OIDC_ONLY, logout: () => json(200, { endSessionUrl }) });
  const menu = await openAccountMenu(app);
  const answered = globalThis.fetch;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    url === "/api/v1/identity" ? new Promise(() => {}) : answered(url, init),
  );
  await app.user.click(within(menu).getByRole("menuitem", { name: "Abmelden" }));
  await waitFor(() => expect(assign.mock.calls).toEqual([[endSessionUrl]]));
});

test("a sign-out that never gets to the company's page leaves a way to the form of the local accounts (#1063)", async () => {
  const app = await renderApp({
    methods: { ...OIDC_AND_LOCAL, localAccounts: true },
    logout: () => json(200, { endSessionUrl: "https://login.example.com/logout" }),
  });
  const menu = await openAccountMenu(app);
  await app.user.click(within(menu).getByRole("menuitem", { name: "Abmelden" }));
  await waitFor(() => expect(assign).toHaveBeenCalled());
  await queriesSettled(app.queryClient);
  // Not by itself, which could cut off a slow company page.
  expect(replace).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("Benutzername")).toBeNull();
  expect(screen.queryByText("Anmeldung wird vorbereitet …")).toBeNull();
  await app.user.click(screen.getByRole("button", { name: "Neu laden" }));
  await waitFor(() => expect(replace.mock.calls).toEqual([["/login?signedOut=true"]]));
});

test("the admin's own way in stays through the load, also beside a company login", async () => {
  const app = await renderApp({ methods: OIDC_AND_LOCAL, routes: () => undefined });
  const href = "/login?method=local&returnTo=%2Fr%2Fmain%2Fcapabilities";
  await act(() => app.router.navigate({ href }));
  await waitFor(() => expect(replace).toHaveBeenCalled());
  const next = await loadedPage(app, { methods: OIDC_AND_LOCAL });
  await signInLocally(next);
  await screen.findByRole("heading", { level: 1, name: "Fähigkeitenlandkarte" });
  expect(replace).toHaveBeenCalledTimes(1);
});

test("a storage of the browser that never answers holds up no sign-out", async () => {
  const drafts = { ...guardDrafts(NO_STORAGE), forget: () => new Promise<boolean>(() => {}) };
  const app = await renderApp({ drafts });
  const menu = await openAccountMenu(app);
  vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true });
  onTestFinished(() => void vi.useRealTimers());
  await app.user.click(within(menu).getByRole("menuitem", { name: "Abmelden" }));
  await screen.findByRole("heading", { level: 1, name: "Anmelden" });
  await vi.advanceTimersByTimeAsync(5000);
  await waitFor(() => expect(replace.mock.calls).toEqual([["/login?signedOut=true"]]));
});

describe("as main.tsx starts the app (StrictMode, no preloaded route)", () => {
  async function start(fixture: Parameters<typeof mockApi>[0], url: string) {
    mockApi(fixture);
    return (await renderStarted(url)).router;
  }

  test("the session check survives the double mount", async () => {
    await start({}, "/r/main/capabilities");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Fähigkeitenlandkarte");
  });

  test("without a role the no-access page shows, without a console report", async () => {
    const consoleCalls = watchConsole();
    await start({ session: 403 }, "/r/main/capabilities");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kein Zugriff");
    expect(screen.getByRole("button", { name: "Abmelden" })).toBeTruthy();
    expect(consoleCalls()).toEqual([]);
  });

  test("without a session the sign-in opens", async () => {
    const router = await start({ session: null }, "/r/main/capabilities");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Anmelden");
    expect(router.state.location.search).toEqual({ returnTo: "/r/main/capabilities" });
  });

  test("the IdP's post-logout landing does not redirect to the IdP again", async () => {
    const router = await start({ session: null, methods: OIDC_ONLY }, "/login?signedOut=true");

    expect(await screen.findByRole("link", { name: "Mit Microsoft anmelden" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Sie sind abgemeldet.");
    expect(router.state.location.search).toEqual({ signedOut: true });
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("DE/EN and light/dark before sign-in", () => {
  /** The page's DE/EN and theme buttons: the same toggles as the top bar, in its order. */
  async function switchesLanguageAndTheme(app: Rendered, german: string, english: string) {
    const html = document.documentElement;
    const toggles = screen.getAllByRole("button", { name: /– Sprache wechseln|^Dunkles Design$/ });
    expect(toggles.map((button) => button.getAttribute("aria-label"))).toEqual([
      "DE / EN – Sprache wechseln: English",
      "Dunkles Design",
    ]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(german);

    await app.user.click(
      screen.getByRole("button", { name: "DE / EN – Sprache wechseln: English" }),
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(english);
    expect(html.lang).toBe("en");
    expect(localStorage.getItem("c4v.locale")).toBe("en");

    await app.user.click(screen.getByRole("button", { name: "Dark theme" }));
    expect(html.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("c4v.theme")).toBe("dark");
    expect(screen.getByRole("button", { name: "Light theme" })).toBeTruthy();
    // Still the page without the shell.
    expect(screen.queryByRole("navigation")).toBeNull();
  }

  test("the sign-in page", async () => {
    const app = await renderApp({ session: null, methods: LOCAL_ONLY, url: "/login" });
    await screen.findByLabelText("Benutzername");

    await switchesLanguageAndTheme(app, "Anmelden", "Sign in");
    expect(screen.getByLabelText("Username")).toBeTruthy();
  });

  test("page not found", async () => {
    const app = await renderApp({ url: "/nowhere" });

    await switchesLanguageAndTheme(app, "Seite nicht gefunden", "Page not found");
  });

  test("no access", async () => {
    const app = await renderApp({ session: 403, url: "/r/main/landscape" });

    await switchesLanguageAndTheme(app, "Kein Zugriff", "No access");
  });

  /** The session check fails: React and the router report it (see "any other session failure"). */
  test("the error page", async () => {
    for (const method of ["error", "warn"] as const) {
      const original = console[method];
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        const expected = args.some(
          (arg) =>
            (arg instanceof ApiRequestError && arg.code === "internal_error") ||
            (typeof arg === "string" && arg.startsWith("Warning: Error in route match: /r/$ref")),
        );
        if (!expected) original(...args);
      });
    }
    const app = await renderApp({ session: 500, url: "/r/main/landscape" });

    await switchesLanguageAndTheme(app, "Etwas ist schiefgelaufen", "Something went wrong");
  });
});
