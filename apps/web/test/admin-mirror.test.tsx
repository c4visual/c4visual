import type { MirrorStatusResponse } from "@c4visual/api-contract";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { formatDateTime } from "../src/features/account/api-tokens";
import { MIRROR_POLL_MS, mirrorPollInterval } from "../src/features/admin/mirror-query";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import { queriesSettled } from "./settle";

// Administration → "Spiegelung" (docs/design/README.md "Administration · Spiegelung"):
// each state (off, running, ok, failing), "Jetzt spiegeln", the admin-only note, de and en.

const URL = "/admin/mirror";
const STATUS = "/api/v1/admin/mirror";
const SYNC = "/api/v1/admin/mirror/sync";
const TARGET = "https://git.example.com/acme/architektur.git";
const MAIN = "a1b2c3d4".padEnd(40, "0");
const SNAPSHOT = "e4f5a6b7".padEnd(40, "1");

function status(overrides: Partial<MirrorStatusResponse> = {}): MirrorStatusResponse {
  return {
    state: "ok",
    configured: true,
    credentialConfigured: true,
    url: TARGET,
    missing: [],
    lastAttemptAt: "2026-11-12T08:15:00.000Z",
    lastSuccessAt: "2026-11-12T08:15:04.000Z",
    lastError: null,
    refs: [
      { name: "main", commit: MAIN },
      { name: "snapshot/ist-2026", commit: SNAPSHOT },
    ],
    ...overrides,
  };
}

const OFF = status({
  state: "off",
  configured: false,
  credentialConfigured: false,
  url: null,
  missing: ["C4V_MIRROR_URL", "C4V_MIRROR_TOKEN"],
  lastAttemptAt: null,
  lastSuccessAt: null,
  refs: [],
});

function server(initial: MirrorStatusResponse, options: { failSync?: boolean } = {}) {
  let current = initial;
  const requests: ApiRequest[] = [];
  const routes = (request: ApiRequest) => {
    if (request.url !== STATUS && request.url !== SYNC) return undefined;
    requests.push(request);
    if (request.method === "GET" && request.url === STATUS) return json(200, current);
    if (request.method === "POST" && request.url === SYNC) {
      if (options.failSync) return apiErrorResponse(500, "internal_error");
      current = { ...current, state: "running", lastAttemptAt: "2026-11-12T09:00:00.000Z" };
      return json(200, current);
    }
    return undefined;
  };
  return {
    routes,
    requests,
    set(next: MirrorStatusResponse) {
      current = next;
    },
  };
}

async function openPage(
  initial: MirrorStatusResponse,
  options: { locale?: "de" | "en"; failSync?: boolean } = {},
) {
  const api = server(initial, options);
  const rendered = await renderApp({
    url: URL,
    session: session({ role: "admin" }),
    routes: api.routes,
    ...(options.locale ? { locale: options.locale } : {}),
  });
  await screen.findByRole("heading", { level: 2, name: "Status" });
  await queriesSettled(rendered.queryClient);
  return { ...rendered, api };
}

/** The value next to a label of the status panel. */
function fact(label: string): HTMLElement {
  const term = screen.getByText(label, { selector: "dt" });
  const value = term.nextElementSibling;
  if (!(value instanceof HTMLElement)) throw new Error(`no value for ${label}`);
  return value;
}

describe("Administration · Spiegelung", () => {
  test("off: names the variables to set, links the guide and offers no Jetzt spiegeln", async () => {
    const { api } = await openPage(OFF);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Spiegelung");
    const tabs = screen.getByRole("navigation", { name: "Administration" });
    expect(
      within(tabs).getByRole("link", { name: "Spiegelung" }).getAttribute("aria-current"),
    ).toBe("page");
    const note = screen.getByText("Die Spiegelung ist aus.").closest("[role=status]");
    expect(note?.textContent).toContain(
      "Setzen Sie in der Umgebung des Servers C4V_MIRROR_URL und C4V_MIRROR_TOKEN (oder C4V_MIRROR_TOKEN_FILE) und starten Sie ihn neu.",
    );
    expect(
      screen.getByRole("link", { name: "Anleitung (Englisch)" }).getAttribute("href"),
    ).toContain("/help/operate/git-and-mirror#push-mirror");
    for (const help of document.querySelectorAll('a[href^="/help/operate/"]')) {
      expect(help.getAttribute("hreflang")).toBe("en");
      expect(help.getAttribute("target")).toBe("_blank");
      expect(help.getAttribute("rel")).toContain("noopener");
      expect(help.getAttribute("rel")).toContain("noreferrer");
    }
    expect(within(fact("Zustand")).getByText("Aus")).toBeTruthy();
    expect(fact("Ziel").textContent).toBe("nicht gesetzt");
    expect(fact("Token").textContent).toBe("fehlt");
    expect(fact("Letzter Versuch").textContent).toBe("noch keiner seit dem Start");
    expect(screen.queryByRole("button", { name: "Jetzt spiegeln" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Gespiegelte Refs" })).toBeNull();
    expect(api.requests.map((request) => request.method)).toEqual(["GET"]);
  });

  test("off with only the token set names only the URL", async () => {
    await openPage({ ...OFF, credentialConfigured: true, missing: ["C4V_MIRROR_URL"] });
    const note = screen.getByText("Die Spiegelung ist aus.").closest("[role=status]");
    expect(note?.textContent).toContain("Es fehlt C4V_MIRROR_URL");
    expect(note?.textContent).not.toContain("C4V_MIRROR_TOKEN");
    expect(fact("Token").textContent).toBe("gesetzt");
  });

  test("ok: the target, both times and the mirrored refs with their commits", async () => {
    await openPage(status());
    expect(within(fact("Zustand")).getByText("Aktuell")).toBeTruthy();
    expect(fact("Ziel").textContent).toBe(TARGET);
    expect(fact("Token").textContent).toBe("gesetzt");
    expect(fact("Letzter Erfolg").textContent).toBe(
      formatDateTime("de", "2026-11-12T08:15:04.000Z"),
    );
    expect(screen.getByText("2 Refs")).toBeTruthy();
    const rows = within(screen.getByRole("table"))
      .getAllByRole("row")
      .map((row) => row.textContent);
    expect(rows).toEqual(["RefCommit", "maina1b2c3d", "snapshot/ist-2026e4f5a6b"]);
    expect(screen.getByRole("link", { name: "a1b2c3d" }).getAttribute("href")).toBe(
      `/r/${MAIN}/landscape`,
    );
    expect(screen.queryByText(/schlägt fehl/)).toBeNull();
    const sync = screen.getByRole("button", { name: "Jetzt spiegeln" }) as HTMLButtonElement;
    expect(sync.disabled).toBe(false);
  });

  test.each([
    [
      "de",
      ["Zustand", "Noch nichts zu spiegeln"],
      ["Letzter Erfolg", "noch keiner seit dem Start"],
      "Das Repository ist noch leer. Ob das Ziel erreichbar ist, zeigt erst die erste Spiegelung.",
    ],
    [
      "en",
      ["State", "Nothing to mirror yet"],
      ["Last success", "none since the start"],
      "The repository is still empty. Whether the target can be reached shows only with the first push.",
    ],
  ] as const)(
    "an empty repository is not up to date but has nothing to mirror (%s, #1076)",
    async (locale, state, success, note) => {
      await openPage(status({ lastSuccessAt: null, refs: [] }), { locale });
      for (const [label, value] of [state, success]) expect(fact(label).textContent).toBe(value);
      expect(screen.getByText(note)).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  test("failing: since when, the sanitised message, and the refs of the last success", async () => {
    await openPage(
      status({
        state: "failing",
        lastError: {
          message: "fatal: unable to access 'https://git.example.com/': 503",
          since: "2026-11-12T07:00:00.000Z",
        },
      }),
    );
    expect(within(fact("Zustand")).getByText("Fehlgeschlagen")).toBeTruthy();
    const note = screen.getByText("Die Spiegelung schlägt fehl").parentElement;
    expect(note?.textContent).toBe(
      `Die Spiegelung schlägt fehl, seit ${formatDateTime("de", "2026-11-12T07:00:00.000Z")}. C4visual versucht es von selbst wieder; „Jetzt spiegeln“ versucht es sofort.`,
    );
    expect(note?.querySelector("time")?.getAttribute("datetime")).toBe("2026-11-12T07:00:00.000Z");
    expect(
      screen.getByText("fatal: unable to access 'https://git.example.com/': 503"),
    ).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
  });

  test("Jetzt spiegeln posts once, shows running and the status line, and is disabled while it runs", async () => {
    const { api, user } = await openPage(status());
    await user.click(screen.getByRole("button", { name: "Jetzt spiegeln" }));
    expect(await screen.findByText("Spiegelung gestartet.")).toBeTruthy();
    expect(within(fact("Zustand")).getByText("Läuft …")).toBeTruthy();
    const sync = screen.getByRole("button", { name: "Jetzt spiegeln" }) as HTMLButtonElement;
    expect(sync.disabled).toBe(true);
    const posts = api.requests.filter((request) => request.method === "POST");
    expect(posts).toEqual([{ method: "POST", url: SYNC, body: undefined }]);
  });

  test("a failed Jetzt spiegeln says so and keeps the status", async () => {
    const { user } = await openPage(status(), { failSync: true });
    await user.click(screen.getByRole("button", { name: "Jetzt spiegeln" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Das hat nicht geklappt. Versuchen Sie es erneut.",
    );
    expect(within(fact("Zustand")).getByText("Aktuell")).toBeTruthy();
  });

  test("running: polls while a push runs, not otherwise", async () => {
    await openPage(status({ state: "running", lastSuccessAt: null, refs: [] }));
    expect(within(fact("Zustand")).getByText("Läuft …")).toBeTruthy();
    expect(
      screen.getByText("Noch keine erfolgreiche Spiegelung seit dem Start des Servers."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Jetzt spiegeln" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(mirrorPollInterval(status({ state: "running" }))).toBe(MIRROR_POLL_MS);
    for (const state of ["off", "ok", "failing"] as const) {
      expect(mirrorPollInterval(status({ state })), state).toBe(false);
    }
    expect(mirrorPollInterval(undefined)).toBe(false);
  });

  test("English: every text without German fallback", async () => {
    await openPage(
      status({
        state: "failing",
        lastError: { message: "fatal: 503", since: "2026-11-12T07:00:00.000Z" },
      }),
      { locale: "en" },
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Mirror");
    expect(within(fact("State")).getByText("Failing")).toBeTruthy();
    expect(fact("Target").textContent).toBe(TARGET);
    expect(fact("Token").textContent).toBe("set");
    expect(screen.getByText("Mirroring is failing")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Mirrored refs" })).toBeTruthy();
    expect(screen.getByText("2 refs")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sync now" })).toBeTruthy();
    expect(screen.getByText(/The mirror is not a backup/)).toBeTruthy();
  });

  test("English off note names the variables and links the guide", async () => {
    await openPage(OFF, { locale: "en" });
    const note = screen.getByText("The mirror is off.").closest("[role=status]");
    expect(note?.textContent).toContain(
      "Set C4V_MIRROR_URL and C4V_MIRROR_TOKEN (or C4V_MIRROR_TOKEN_FILE) in the server's environment and restart it.",
    );
    expect(fact("Last attempt").textContent).toBe("none since the start");
    expect(screen.getByRole("link", { name: "Guide" }).getAttribute("href")).toContain(
      "/help/operate/git-and-mirror#push-mirror",
    );
  });

  test("non-admins see the admin-only note and read no status", async () => {
    const api = server(status());
    await renderApp({ url: URL, session: session({ role: "expert" }), routes: api.routes });
    expect(await screen.findByText(/Nur für Administratoren/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Jetzt spiegeln" })).toBeNull();
    expect(api.requests).toEqual([]);
  });
});
