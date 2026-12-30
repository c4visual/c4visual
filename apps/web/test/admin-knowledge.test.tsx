import type { KnowledgeContainerResponse, KnowledgeJobStatus } from "@c4visual/api-contract";
import { act, screen, within } from "@testing-library/react";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { formatDateTime } from "../src/features/account/api-tokens";
import {
  KNOWLEDGE_BUSY_POLL_MS,
  KNOWLEDGE_IDLE_POLL_MS,
  knowledgePollInterval,
} from "../src/features/admin/knowledge-query";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import { queriesSettled } from "./settle";

// Administration → „Wissens-Container“ (ADR-0053 §3): each state with what to do, the jobs, the self-test, de and en.

const STATUS = "/api/v1/admin/knowledge-container";
const SELF_TEST = `${STATUS}/self-test`;
const INDEX = "/api/v1/admin/knowledge-index";
const AT = "2026-12-28T08:15:00.000Z";
const LATER = "2026-12-28T08:16:00.000Z";

const job = (overrides: Partial<KnowledgeJobStatus> = {}): KnowledgeJobStatus => ({
  id: "11111111-1111-4111-8111-111111111111",
  kind: "self-test",
  status: "running",
  reason: null,
  createdAt: AT,
  startedAt: AT,
  endedAt: null,
  batches: 1,
  ...overrides,
});

const status = (
  overrides: Partial<KnowledgeContainerResponse> = {},
): KnowledgeContainerResponse => ({
  state: "connected",
  quiet: false,
  awaited: false,
  meaning: "on",
  serverVersion: "0.6.3",
  version: "0.6.3",
  lastContactAt: AT,
  refusedAt: null,
  jobs: [],
  selfTest: null,
  ...overrides,
});
const OFF = status({ state: "off", meaning: "no-container", version: null, lastContactAt: null });

async function openPage(
  initial: KnowledgeContainerResponse,
  options: {
    readonly locale?: "de" | "en";
    readonly role?: "admin" | "expert";
    readonly start?: () => Response;
    readonly index?: () => unknown;
    /** The next answer of the status instead of the initial one; `null`: the server is away. */
    readonly status?: () => KnowledgeContainerResponse | null | undefined;
  } = {},
) {
  const requests: ApiRequest[] = [];
  const rendered = await renderApp({
    url: "/admin/knowledge-container",
    session: session({ role: options.role ?? "admin" }),
    ...(options.locale ? { locale: options.locale } : {}),
    routes: (request) => {
      if (request.url === INDEX)
        return json(200, options.index?.() ?? { passages: 12340, complete: true, vectors: 9000 });
      if (request.url === `${INDEX}/rebuild`)
        return json(200, { passages: 0, complete: false, vectors: 0 });
      if (request.url !== STATUS && request.url !== SELF_TEST) return undefined;
      requests.push(request);
      if (request.url === STATUS) {
        const answer = options.status?.();
        return answer === null ? new Response(null, { status: 502 }) : json(200, answer ?? initial);
      }
      return options.start?.() ?? json(200, { ...initial, jobs: [job()] });
    },
  });
  if (options.role !== "expert") await screen.findByRole("heading", { level: 2, name: "Status" });
  await queriesSettled(rendered.queryClient);
  return { ...rendered, requests };
}

function fact(label: string): HTMLElement {
  const value = screen.getByText(label, { selector: "dt" }).nextElementSibling;
  if (!(value instanceof HTMLElement)) throw new Error(`no value for ${label}`);
  return value;
}

const note = (words: string | RegExp) =>
  screen.getByText(words).closest("[role=status]")?.textContent ?? "";

describe("Administration · Wissens-Container", () => {
  test.each([
    [
      "de",
      "12.340 Abschnitte sind nach Wörtern durchsuchbar.",
      "Index neu aufbauen",
      /^Der Index wird gerade erstellt: 0/,
    ],
    [
      "en",
      "12,340 passages can be searched by words.",
      "Rebuild the index",
      /^The index is being built: 0/,
    ],
  ] as const)(
    "the index of the search, also without a container (%s)",
    async (locale, now, action, after) => {
      const { user } = await openPage(OFF, { locale });
      expect(screen.getByText(now)).toBeTruthy();
      await user.click(await screen.findByRole("button", { name: action, description: "" }));
      expect(await screen.findByText(after)).toBeTruthy();
      expect(screen.queryByText(now)).toBeNull();
      expect(
        screen.getByText(/(?:nur mit dem Wissens-Container|only with the knowledge)/),
      ).toBeTruthy();
    },
  );

  test("the index is asked for again while the page is open, also when it was complete", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    const answers = [
      { passages: 0, complete: true, vectors: 0 },
      { passages: 0, complete: false, vectors: 0 },
      { passages: 267, complete: true, vectors: 12 },
      { passages: 267, complete: true, vectors: 267 },
    ];
    await openPage(status(), { index: () => (answers.length > 1 ? answers.shift() : answers[0]) });
    for (const text of [
      "0 Abschnitte sind nach Wörtern durchsuchbar.",
      /^Der Index wird gerade erstellt: 0/,
      /12 von 267 Abschnitten/,
      /267 von 267 Abschnitten/,
    ]) {
      expect(await screen.findByText(text)).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(KNOWLEDGE_IDLE_POLL_MS));
    }
  });

  test("not set up: says that nothing is missing and how to switch it on", async () => {
    await openPage(OFF);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Wissens-Container");
    const text = note("Es ist kein Wissens-Container eingerichtet.");
    expect(text).toContain("C4visual arbeitet ohne ihn wie gewohnt.");
    // For which install the two settings are, and that there are other ways (#931).
    expect(text).toMatch(
      /mit compose\.yaml .*COMPOSE_PROFILES=knowledge und C4V_KNOWLEDGE_TOKEN .*\.env .*Schnellstart.*Anleitung/,
    );
    expect(within(fact("Zustand")).getByText("Nicht eingerichtet")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Anleitung" }).getAttribute("href")).toBe(
      "/help/de/operate/knowledge-container",
    );
    expect(screen.queryByRole("button", { name: "Selbsttest starten" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Aufträge" })).toBeNull();
  });

  test("a container that asks while the server has no credential is told apart", async () => {
    await openPage({ ...OFF, refusedAt: AT });
    const text = note(/Jemand hat nach Aufträgen für einen Wissens-Container gefragt/);
    expect(text).toContain(formatDateTime("de", AT));
    expect(text).toContain("C4V_KNOWLEDGE_TOKEN (oder C4V_KNOWLEDGE_TOKEN_FILE) auf beiden Seiten");
  });

  test.each([
    ["waiting", null, /hat sich noch nicht gemeldet/, "Noch nicht gemeldet"],
    ["waiting", AT, /mit falschen Zugangsdaten/, "Noch nicht gemeldet"],
    ["unreachable", null, /ist nicht erreichbar/, "Nicht erreichbar"],
    ["unreachable", AT, /mit falschen Zugangsdaten/, "Nicht erreichbar"],
    ["quiet", AT, /mit falschen Zugangsdaten/, "Gerade kein Kontakt"],
  ] as const)("%s (refused: %s) says what to look at", async (known, refusedAt, words, chip) => {
    const quiet = known === "quiet";
    const state = quiet ? "connected" : known;
    await openPage(
      status({ state, quiet, refusedAt, ...(state === "waiting" ? { lastContactAt: null } : {}) }),
    );
    expect(note(words)).not.toBe("");
    expect(within(fact("Zustand")).getByText(chip)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Selbsttest starten" }) !== null).toBe(quiet);
  });

  test("different versions: no fault, but both numbers and what to do", async () => {
    await openPage(status({ state: "version", version: "0.6.2" }));
    const text = note(/haben gerade verschiedene Versionen/);
    expect(text).toContain("Server 0.6.3, Container 0.6.2.");
    expect(text).toContain("Aktualisieren Sie auch den anderen.");
    expect(within(fact("Zustand")).getByText("Verschiedene Versionen")).toBeTruthy();
  });

  test("not heard of for a while: not called connected, with the last contact beside it, and no alarm", async () => {
    await openPage(status({ quiet: true, meaning: "no-container" }));
    expect(within(fact("Zustand")).getByText("Gerade kein Kontakt")).toBeTruthy();
    expect(screen.queryByText("Verbunden")).toBeNull();
    expect(fact("Letzter Kontakt").textContent).toBe(formatDateTime("de", AT));
    expect(screen.queryByRole("link", { name: "Anleitung" })).toBeNull();
    expect(screen.getByText(/^Nach Sinn sucht sie nur mit dem Wissens-Container/)).toBeTruthy();
  });

  test.each([
    [
      "de",
      ["Zustand", "Wartet auf den Container"],
      "Ob sie auch nach Sinn sucht, steht hier, sobald sich der Wissens-Container gemeldet hat.",
      "Anleitung",
    ],
    [
      "en",
      ["State", "Waiting for the container"],
      "Whether it also searches by meaning is shown here as soon as the knowledge container has been in touch.",
      "Guide",
    ],
  ] as const)(
    "the server has just started: it waits for the container, whatever was known before (%s)",
    async (locale, [label, chip], search, guide) => {
      for (const state of ["waiting", "unreachable", "version", "connected"] as const) {
        const before = { state, quiet: state === "connected", meaning: "no-container" } as const;
        const { unmount } = await openPage(status({ ...before, awaited: true }), { locale });
        expect(fact(label).textContent).toBe(chip);
        expect(screen.getByText(search)).toBeTruthy();
        expect(screen.queryByRole("link", { name: guide })).toBeNull();
        unmount();
      }
    },
  );

  test("an open page shows a container that was set up or came back, without being loaded again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    const answers = [
      OFF,
      status({ ...OFF, state: "waiting", awaited: true }),
      status(),
      // The server restarts.
      null,
      status({ state: "unreachable", meaning: "no-container", awaited: true }),
      status({ state: "unreachable", meaning: "no-container" }),
    ];
    await openPage(OFF, { status: () => answers.shift() });
    const next = async (ms: number, chip: string) => {
      await act(() => vi.advanceTimersByTimeAsync(ms));
      expect(await within(fact("Zustand")).findByText(chip)).toBeTruthy();
    };
    await next(0, "Nicht eingerichtet");
    await next(KNOWLEDGE_IDLE_POLL_MS, "Wartet auf den Container");
    await next(KNOWLEDGE_BUSY_POLL_MS, "Verbunden");
    // What was known stays while nobody answers, and the page goes on asking.
    await next(KNOWLEDGE_IDLE_POLL_MS, "Verbunden");
    await next(KNOWLEDGE_IDLE_POLL_MS, "Wartet auf den Container");
    await next(KNOWLEDGE_BUSY_POLL_MS, "Nicht erreichbar");
    expect(note(/ist nicht erreichbar/)).not.toBe("");
  });

  test("connected: no note, the jobs with their progress", async () => {
    await openPage(
      status({
        jobs: [
          job({ batches: 12 }),
          job({ id: "22222222-2222-4222-8222-222222222222", status: "waiting", startedAt: null }),
        ],
      }),
    );
    expect(screen.queryByRole("link", { name: "Anleitung" })).toBeNull();
    expect(screen.getByText("2 Aufträge")).toBeTruthy();
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    const at = formatDateTime("de", AT);
    expect(rows.map((row) => row.textContent)).toEqual([
      "AuftragZustandSeitPakete",
      `Selbsttestläuft${at}12`,
      `Selbsttestwartet${at}1`,
    ]);
  });

  test("the self-test starts once, runs, and its result stays", async () => {
    const { user, requests } = await openPage(
      status({ selfTest: job({ status: "done", endedAt: LATER, batches: 3 }) }),
    );
    expect(fact("Letzter Selbsttest").textContent).toBe(
      `Erfolgreich, ${formatDateTime("de", LATER)}`,
    );
    const button = screen.getByRole("button", { name: "Selbsttest starten" }) as HTMLButtonElement;
    await user.click(button);
    expect(await within(fact("Letzter Selbsttest")).findByText("Läuft …")).toBeTruthy();
    expect(button.disabled).toBe(true);
    expect(requests.filter((request) => request.method === "POST")).toHaveLength(1);
  });

  test("a self-test that waits for a container that is gone does not claim to run", async () => {
    await openPage(status({ state: "unreachable", jobs: [job({ status: "waiting" })] }));
    expect(fact("Letzter Selbsttest").textContent).toBe("Wartet …");
  });

  test("a failed self-test says why, in English too", async () => {
    await openPage(
      status({ selfTest: job({ status: "failed", reason: "unreachable", endedAt: LATER }) }),
      { locale: "en" },
    );
    expect(fact("Last self-test").textContent).toBe(
      `Failed, ${formatDateTime("en", LATER)}. The container could not be reached.`,
    );
  });

  test("a start that finds no container any more says so and reads the status again", async () => {
    const { user, requests } = await openPage(status(), {
      start: () => apiErrorResponse(409, "conflict"),
    });
    await user.click(screen.getByRole("button", { name: "Selbsttest starten" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Der Wissens-Container ist gerade nicht verbunden.",
    );
    expect(requests.filter((request) => request.method === "GET").length).toBeGreaterThan(1);
  });

  test("anybody but an admin gets the note and nothing is asked", async () => {
    const { requests } = await openPage(status(), { role: "expert" });
    expect(screen.getByText(/Nur für Administratoren/)).toBeTruthy();
    expect(requests).toEqual([]);
  });

  test("reads the status often while something is to do or the container is awaited, rarely otherwise", () => {
    expect(knowledgePollInterval(status({ jobs: [job()] }))).toBe(KNOWLEDGE_BUSY_POLL_MS);
    expect(knowledgePollInterval(status())).toBe(KNOWLEDGE_IDLE_POLL_MS);
    expect(knowledgePollInterval(status({ awaited: true }))).toBe(KNOWLEDGE_BUSY_POLL_MS);
    expect(knowledgePollInterval(OFF)).toBe(KNOWLEDGE_IDLE_POLL_MS);
    expect(knowledgePollInterval(undefined)).toBe(false);
  });
});
