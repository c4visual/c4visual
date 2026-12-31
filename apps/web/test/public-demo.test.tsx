// The public read-only demo in the app (ADR-0037): without a session it asks for the
// visitor's instead of opening the sign-in, shows the banner on every page and gives the visitor
// no account pages, no sign-out and no preferences on the server; its menu has „Über C4visual“
// alone.

import { ROUTES } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { REPOSITORY_URL } from "../src/components/shell/public-demo";
import {
  callApi,
  resetVisitorSessions,
  sessionQuery,
  VISITOR_SESSIONS_PER_WINDOW,
} from "../src/lib/api";
import {
  ADMIN_SESSION,
  apiCalls,
  currentPath,
  LOCAL_ONLY,
  PUBLIC_DEMO,
  renderApp,
  VISITOR_SESSION,
} from "./helpers";

const DEMO_SESSION = "POST /api/v1/auth/demo-session";

beforeEach(() => resetVisitorSessions());
afterEach(() => vi.restoreAllMocks());

function paletteGroups(dialog: HTMLElement): string[] {
  return [...dialog.querySelectorAll("[cmdk-group-heading]")].map((node) => node.textContent ?? "");
}

function banner(): HTMLElement {
  return screen.getByRole("complementary", { name: "Hinweis zur öffentlichen Demo" });
}

describe("a visitor of a public demo", () => {
  test("gets the visitor session instead of the sign-in page, and the banner with the repository link", async () => {
    const app = await renderApp({ session: null, methods: PUBLIC_DEMO });

    expect(currentPath(app.router)).toBe("/r/main/landscape");
    expect(apiCalls(app.fetchMock).filter((call) => call === DEMO_SESSION)).toHaveLength(1);
    expect(banner().textContent).toBe(
      "Öffentliche Demo: Beispielunternehmen, nur lesenC4visual auf GitHub",
    );
    const link = within(banner()).getByRole("link", { name: "C4visual auf GitHub" });
    expect(link.getAttribute("href")).toBe(REPOSITORY_URL);
    // A neutral note: the subtle surface and the border, no severity colour.
    expect(banner().className).toContain("bg-surface-subtle");
    expect(banner().className).toContain("border-border");
    expect(banner().className).not.toMatch(/error|warning|danger|ok-|accent/);
  });

  test.each([
    ["de", "Hinweis zur öffentlichen Demo", "Impressum", "Datenschutz"],
    ["en", "Public demo notice", "Legal notice", "Privacy"],
  ] as const)(
    "sees the operator's legal pages in the banner (%s): an own path in place, another site in a new tab",
    async (locale, label, imprint, privacy) => {
      await renderApp({
        locale,
        session: {
          ...VISITOR_SESSION,
          publicDemoLinks: { imprint: "https://example.com/impressum", privacy: "/datenschutz" },
        },
        methods: PUBLIC_DEMO,
      });
      const note = screen.getByRole("complementary", { name: label });
      const imprintLink = within(note).getByRole("link", { name: imprint });
      expect(imprintLink.getAttribute("href")).toBe("https://example.com/impressum");
      expect(imprintLink.getAttribute("target")).toBe("_blank");
      expect(imprintLink.getAttribute("rel")).toBe("noreferrer");
      const privacyLink = within(note).getByRole("link", { name: privacy });
      expect(privacyLink.getAttribute("href")).toBe("/datenschutz");
      expect(privacyLink.hasAttribute("target")).toBe(false);
    },
  );

  test.each([
    ["de", "Hinweis zur öffentlichen Demo", "en", "Demo in English"],
    ["en", "Public demo notice", "en", "Demo in English"],
    ["en", "Public demo notice", "de", "Demo auf Deutsch"],
  ] as const)(
    "the demo in the other language is linked in that language (page %s)",
    async (locale, label, language, name) => {
      const other = { url: "https://demo-other.example.com/", language };
      await renderApp({
        locale,
        session: { ...VISITOR_SESSION, publicDemoLinks: { other } },
        methods: PUBLIC_DEMO,
      });
      const link = within(screen.getByRole("complementary", { name: label })).getByRole("link", {
        name,
      });
      expect(link.getAttribute("href")).toBe(other.url);
      expect(link.getAttribute("rel")).toBe("noreferrer");
      expect(link.closest("[lang]")?.getAttribute("lang")).toBe(language);
    },
  );

  test("before its session, the banner takes the legal pages from the login methods; none set, none shown", async () => {
    await renderApp({
      session: null,
      methods: { ...PUBLIC_DEMO, publicDemoLinks: { imprint: "/impressum" } },
    });
    await waitFor(() =>
      expect(within(banner()).getByRole("link", { name: "Impressum" }).getAttribute("href")).toBe(
        "/impressum",
      ),
    );
    expect(within(banner()).queryByRole("link", { name: "Datenschutz" })).toBeNull();
  });

  test.each([
    ["de", "GA – Angemeldet als Gast", "Über C4visual", "C4visual 0.0.0-dev+1234567890ab"],
    ["en", "GU – Signed in as Guest", "About C4visual", "C4visual 0.0.0-dev+1234567890ab"],
  ] as const)(
    "is „Gast“ (%s) with About alone: version, licence, notices; no API tokens, no sign-out",
    async (locale, name, about, footer) => {
      const build = {
        version: "0.0.0-dev+1234567890ab",
        commit: "1234567890abcdef1234567890abcdef12345678",
      };
      const app = await renderApp({
        locale,
        session: { ...VISITOR_SESSION, build },
        methods: PUBLIC_DEMO,
      });

      const avatar = await screen.findByRole("button", { name });
      expect(avatar.textContent).toBe(locale === "de" ? "GA" : "GU");
      await app.user.click(avatar);
      const menu = await screen.findByRole("menu");
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual([about]);
      expect(within(menu).getByText(footer)).toBeTruthy();
      await app.user.click(within(menu).getByRole("menuitem", { name: about }));
      const dialog = await screen.findByRole("dialog", { name: about });
      expect(within(dialog).getByText(build.commit)).toBeTruthy();
      expect(
        within(dialog)
          .getAllByRole("link")
          .map((link) => link.getAttribute("href")),
      ).toEqual(expect.arrayContaining(["/LICENSE.txt", "/THIRD-PARTY-NOTICES.txt"]));
    },
  );

  test("finds no account entry in the command palette while public Help remains available", async () => {
    const app = await renderApp({ session: null, methods: PUBLIC_DEMO });
    await screen.findByRole("button", { name: "GA – Angemeldet als Gast" });

    await app.user.keyboard("{Control>}k{/Control}");

    const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
    expect(paletteGroups(dialog)).toEqual([
      "Ansichten",
      "Hilfe",
      "Hauptnavigation",
      "Ansichtsmodus",
      "Design",
      "Sprache",
    ]);
    expect(within(dialog).queryByRole("option", { name: /API-Tokens/ })).toBeNull();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await app.user.click(within(dialog).getByRole("option", { name: /^Hilfe/ }));
    expect(open).toHaveBeenCalledExactlyOnceWith(
      "/help/de/use/read-the-architecture",
      "_blank",
      "noopener,noreferrer",
    );
  });

  test("switches the audience in this browser only: no preference is read or stored on the server", async () => {
    const app = await renderApp({ session: null, methods: PUBLIC_DEMO });

    await app.user.click(await screen.findByRole("button", { name: "Expert" }));

    expect(screen.getByRole("button", { name: "Expert" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(apiCalls(app.fetchMock).filter((call) => call.includes("/me/preferences"))).toEqual([]);
    expect(app.storedPreferences()).toEqual({});
  });

  test("reads the banner in English too", async () => {
    await renderApp({ session: null, methods: PUBLIC_DEMO, locale: "en" });

    const note = screen.getByRole("complementary", { name: "Public demo notice" });
    expect(note.textContent).toBe("Public demo: sample company, read-onlyC4visual on GitHub");
    expect(await screen.findByRole("button", { name: "GU – Signed in as Guest" })).toBeTruthy();
  });

  test("gets a new session when the old one ends while the page is open", async () => {
    const app = await renderApp({ session: null, methods: PUBLIC_DEMO });
    app.endSession();

    // Any answer 401 resets the session query (lib/query-client.ts); the app asks again.
    await app.queryClient.resetQueries({ queryKey: ["session"] });

    await waitFor(() =>
      expect(apiCalls(app.fetchMock).filter((call) => call === DEMO_SESSION)).toHaveLength(2),
    );
    expect(currentPath(app.router)).toBe("/r/main/landscape");
    expect(banner()).toBeTruthy();
  });

  test("a burst of 401s at once asks for one visitor session and stays on the page", async () => {
    const app = await renderApp({ session: null, methods: PUBLIC_DEMO });
    app.endSession();

    // Several queries of a page answer 401 within one round trip: each would reset the session
    // query, and every reset fetch (also the ones TanStack cancelled) asked for a session.
    await Promise.allSettled(
      Array.from({ length: VISITOR_SESSIONS_PER_WINDOW + 2 }, (_, index) =>
        app.queryClient.fetchQuery({
          queryKey: ["burst", index],
          queryFn: () => callApi(ROUTES.refs),
        }),
      ),
    );

    await waitFor(() => {
      const state = app.queryClient.getQueryState(["session"]);
      expect(state?.status).toBe("success");
      expect(state?.fetchStatus).toBe("idle");
    });
    expect(apiCalls(app.fetchMock).filter((call) => call === DEMO_SESSION)).toHaveLength(2);
    expect(currentPath(app.router)).toBe("/r/main/landscape");
    expect(banner()).toBeTruthy();
  });

  test("concurrent session fetches share one visitor session", async () => {
    const app = await renderApp({ session: null, methods: PUBLIC_DEMO });
    app.endSession();

    // Fetches TanStack no longer tracks still finish; they share the one request.
    await Promise.all(
      Array.from({ length: VISITOR_SESSIONS_PER_WINDOW + 1 }, (_, index) =>
        app.queryClient.fetchQuery({ ...sessionQuery, queryKey: ["session-copy", String(index)] }),
      ),
    );

    expect(apiCalls(app.fetchMock).filter((call) => call === DEMO_SESSION)).toHaveLength(2);
  });

  test("asks for a few sessions at most, then reports the missing session (a browser without cookies)", async () => {
    const app = await renderApp({ session: null, methods: PUBLIC_DEMO });
    for (let round = 0; round < VISITOR_SESSIONS_PER_WINDOW + 1; round++) {
      app.endSession();
      await app.queryClient.resetQueries({ queryKey: ["session"] }).catch(() => undefined);
    }

    await waitFor(() => expect(currentPath(app.router)).toBe("/login"));
    expect(apiCalls(app.fetchMock).filter((call) => call === DEMO_SESSION)).toHaveLength(
      VISITOR_SESSIONS_PER_WINDOW,
    );
  });
});

describe("the banner", () => {
  test("shows for the local admin of a public demo too, who keeps the account menu", async () => {
    await renderApp({
      session: { ...ADMIN_SESSION, publicDemo: true },
      methods: { ...LOCAL_ONLY, publicDemo: true },
    });

    expect(banner()).toBeTruthy();
    expect(await screen.findByRole("button", { name: "AD – Angemeldet als Admin" })).toBeTruthy();
  });

  test("leaves the admin of a public demo the palette's account entry", async () => {
    const app = await renderApp({
      session: { ...ADMIN_SESSION, publicDemo: true },
      methods: { ...LOCAL_ONLY, publicDemo: true },
    });
    await screen.findByRole("button", { name: "AD – Angemeldet als Admin" });

    await app.user.keyboard("{Control>}k{/Control}");

    const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
    expect(paletteGroups(dialog)).toContain("Konto");
    expect(within(dialog).getByRole("option", { name: /API-Tokens verwalten/ })).toBeTruthy();
  });

  test("shows on the sign-in page of a public demo, from the login methods", async () => {
    await renderApp({
      session: { ...VISITOR_SESSION },
      methods: { ...LOCAL_ONLY, publicDemo: true },
      url: "/login?method=local",
    });

    expect(await screen.findByLabelText("Benutzername")).toBeTruthy();
    expect(banner()).toBeTruthy();
  });

  test("never shows in an ordinary install, which opens the sign-in without asking for a visitor session", async () => {
    const app = await renderApp({ session: null });

    expect(currentPath(app.router)).toBe("/login");
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(apiCalls(app.fetchMock)).not.toContain(DEMO_SESSION);
  });

  test("never shows for a signed-in user of an ordinary install", async () => {
    const app = await renderApp();

    expect(currentPath(app.router)).toBe("/r/main/landscape");
    expect(
      screen.queryByRole("complementary", { name: "Hinweis zur öffentlichen Demo" }),
    ).toBeNull();
  });
});
