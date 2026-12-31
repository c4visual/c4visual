// Administration · Funktionen (ADR-0055): the switches, the question before switching off, what an admin sees at once, and the switches that are elsewhere.

import { AREAS, type AreaState, ROUTES } from "@c4visual/api-contract";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { formatDateTime } from "../src/features/account/api-tokens";
import { ADMIN_TABS_IN_GERMAN } from "./admin-tabs";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import {
  apiCalls,
  apiErrorResponse,
  json,
  type RenderAppOptions,
  renderApp,
  session,
} from "./helpers";

const URL = "/api/v1/admin/areas";

const state = (area: AreaState["area"], counts: AreaState["counts"]): AreaState => ({
  ...{ area, on: true, offSince: null, counts },
});

async function open(
  options: RenderAppOptions & {
    readonly fails?: "before" | "after" | "lost";
    readonly elsewhere?: Readonly<Record<string, unknown>>;
  } = {},
) {
  const states: AreaState[] = [
    state("valueStreams", { valueStreams: 2, stages: 1 }),
    state("kpis", { measures: 1, reports: 0 }),
    state("capabilities", null),
    state("processComments", { comments: 1240, openComments: 0 }),
    state("knowledge", { sources: 0, pages: 0 }),
  ];
  const sent: unknown[] = [];
  const answer = () => json(200, { areas: states, instructionWarnings: "always" });
  const app = await renderApp({
    url: "/admin/areas",
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    session: session({ role: "admin" }),
    ...options,
    routes: ({ method, url: path, body }) => {
      if (path === URL) return answer();
      const other = options.elsewhere?.[path];
      if (other !== undefined) return json(200, other);
      if (method !== "PUT" || !path.startsWith(`${URL}/`)) return undefined;
      sent.push([path.slice(URL.length + 1), body]);
      if (options.fails === "before") return apiErrorResponse(500, "internal_error");
      const at = states.findIndex(({ area }) => path.endsWith(area));
      const { on } = body as { on: boolean };
      const offSince = on ? null : "2026-12-29T08:00:00.000Z";
      states[at] = { ...(states[at] as AreaState), on, offSince };
      // The switch arrived, and its answer got lost on the way.
      if (options.fails === "lost") return new Response("<h1>504</h1>", { status: 504 });
      if (options.fails === "after") return apiErrorResponse(503, "service_unavailable");
      return new Response(null, { status: 204 });
    },
  });
  return { ...app, sent };
}

const toggle = (name: string) => screen.getByRole("switch", { name });

test("each area says what it is for, what goes and how much there is; the core has no switch", async () => {
  const { fetchMock } = await open();
  await waitFor(() => expect(toggle("Wertströme")).toBeTruthy());
  expect(screen.getAllByRole("switch")).toHaveLength(AREAS.length);
  expect(toggle("Wertströme").getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText("2 Wertströme, 1 Abschnitt")).toBeTruthy();
  expect(screen.getByText("1.240 Kommentare")).toBeTruthy();
  expect(screen.getByText("1 Kennzahl")).toBeTruthy();
  expect(screen.getAllByText(/^Ausgeschaltet fehlen: /)).toHaveLength(AREAS.length);
  expect(screen.getByText(/Es ist kein Schutz/)).toBeTruthy();
  expect(screen.getByText(/Landschaft, Mein Bereich, Prozesse/)).toBeTruthy();
  const tabs = within(screen.getByRole("navigation", { name: "Administration" }));
  expect(tabs.getAllByRole("link").map((link) => link.textContent)).toEqual([
    ...ADMIN_TABS_IN_GERMAN,
  ]);
  expect(fetchMock).toBeDefined();
});

test("switching off asks first, says what there is, and can be left without a change", async () => {
  const { user, sent } = await open();
  await user.click(await screen.findByRole("switch", { name: "Wertströme" }));
  const dialog = screen.getByRole("dialog", { name: "„Wertströme“ ausschalten?" });
  expect(dialog.textContent).toContain("2 Wertströme, 1 Abschnitt. Das bleibt, wie es ist.");
  expect(within(dialog).getAllByRole("listitem")).toHaveLength(2);
  await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(sent).toEqual([]);
  expect(document.activeElement).toBe(toggle("Wertströme"));

  await user.click(toggle("Wertströme"));
  await user.click(screen.getByRole("button", { name: "Ausschalten" }));
  await waitFor(() => expect(toggle("Wertströme").getAttribute("aria-checked")).toBe("false"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("„Wertströme“ ist ausgeschaltet.")).toBeTruthy();
  expect(sent).toEqual([["valueStreams", { on: false }]]);

  // On again without a question.
  await user.click(toggle("Wertströme"));
  await waitFor(() => expect(toggle("Wertströme").getAttribute("aria-checked")).toBe("true"));
  expect(sent).toHaveLength(2);
  expect(screen.getByText("„Wertströme“ ist eingeschaltet.")).toBeTruthy();
});

test("after a switch the admin's app asks for the session again", async () => {
  const { user, fetchMock } = await open();
  const reads = () =>
    apiCalls(fetchMock).filter((call) => call.includes(ROUTES.identitySession.path)).length;
  await screen.findByRole("switch", { name: "Wertströme" });
  const before = reads();
  await user.click(toggle("Wertströme"));
  await user.click(screen.getByRole("button", { name: "Ausschalten" }));
  await waitFor(() => expect(reads()).toBeGreaterThan(before));
});

test("a switch that failed says so and changes nothing", async () => {
  const { user } = await open({ fails: "before" });
  await user.click(await screen.findByRole("switch", { name: "Wertströme" }));
  await user.click(screen.getByRole("button", { name: "Ausschalten" }));
  const dialog = screen.getByRole("dialog");
  await waitFor(() => expect(within(dialog).getByRole("alert")).toBeTruthy());
  await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(toggle("Wertströme").getAttribute("aria-checked")).toBe("true");
});

test("a switch that arrived although its answer got lost is shown as it is", async () => {
  const { user } = await open({ fails: "after" });
  await user.click(await screen.findByRole("switch", { name: "Wertströme" }));
  await user.click(screen.getByRole("button", { name: "Ausschalten" }));
  await waitFor(() =>
    expect(
      document
        .querySelector('[data-area="valueStreams"] [role="switch"]')
        ?.getAttribute("aria-checked"),
    ).toBe("false"),
  );
});

test("nobody knows whether a switch came in: outside the question to switch it, the page says to look first (#1020)", async () => {
  const { user, sent } = await open({ fails: "lost" });
  await user.click(await screen.findByRole("switch", { name: "Wertströme" }));
  await user.click(screen.getByRole("button", { name: "Ausschalten" }));
  const dialog = within(screen.getByRole("dialog"));
  // Here the same button does the same once more.
  expect((await dialog.findByRole("alert")).textContent).toContain("Versuchen Sie es noch einmal.");
  await user.click(dialog.getByRole("button", { name: "Abbrechen" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // Here it would do the opposite.
  await waitFor(() => expect(toggle("Wertströme").getAttribute("aria-checked")).toBe("false"));
  expect(screen.getByRole("alert").textContent).toMatch(
    /nicht bekannt.*Sehen Sie in der Liste nach/,
  );
  expect(sent).toHaveLength(1);
});

test("what has its switch elsewhere stands with its state and the way there, also when a state is not known", async () => {
  await open({ locale: "en" });
  const row = (name: string) =>
    document.querySelector(`[data-elsewhere="${name}"]`)?.textContent ?? "";
  await waitFor(() => expect(row("instructions")).toContain("Always"));
  await waitFor(() => expect(row("mail")).toContain("not known"));
  const links = [...document.querySelectorAll("[data-elsewhere] a")].map((link) =>
    link.getAttribute("href"),
  );
  expect(links).toEqual([
    "/admin/ai-settings",
    "/admin/work-instructions",
    "/admin/mail",
    "/admin/mirror",
    "/admin/knowledge-container",
    "/admin/knowledge-container",
  ]);
});

test.each([
  ["connected", false, "on", "Verbunden", "An"],
  ["connected", true, "no-container", "Gerade kein Kontakt, zuletzt gemeldet ", "Braucht den"],
  ["unreachable", false, "no-container", "Nicht erreichbar, zuletzt gemeldet ", "Braucht den"],
  ["waiting", false, "no-container", "Noch nicht gemeldet", "Braucht den"],
  ["awaited", false, "no-container", "Wartet auf den Container", "Wartet auf den Container"],
] as const)(
  "the container (%s, quiet: %s) and the search by meaning stand as one answer says them",
  async (known, quiet, meaning, container, search) => {
    // The server has just started: what it knew before is not said.
    const awaited = known === "awaited";
    const state = awaited ? "unreachable" : known;
    const lastContactAt = state === "waiting" ? null : "2026-12-28T08:15:00.000Z";
    const answer = {
      ...{
        state,
        quiet,
        awaited,
        meaning,
        lastContactAt,
        serverVersion: "0.6.4",
        version: "0.6.4",
      },
      ...{ refusedAt: null, jobs: [], selfTest: null },
    };
    const url = "/api/v1/admin/knowledge-container";
    const { fetchMock } = await open({ elsewhere: { [url]: answer } });
    const said = (name: string) =>
      document.querySelector(`[data-elsewhere="${name}"] > span:nth-child(2)`)?.textContent ?? "";
    const at = lastContactAt === null ? "" : formatDateTime("de", lastContactAt);
    await waitFor(() =>
      expect(said("container")).toBe(container.endsWith(" ") ? container + at : container),
    );
    expect(said("meaning")).toContain(search);
    // The count over the whole index is not asked for here.
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("-index"))).toBe(false);
  },
);

test.each(["viewer", "keyuser", "expert"] as const)(
  "a %s sees the note and no switch",
  async (role) => {
    const { fetchMock } = await open({ session: session({ role }) });
    await waitFor(() => expect(screen.getByText(/Nur für Administratoren/)).toBeTruthy());
    expect(screen.queryByRole("switch")).toBeNull();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes(URL))).toBe(false);
  },
);

test("the admin of an empty install is told once that areas can be switched off", async () => {
  const text = /Bereiche, die Sie nicht nutzen/;
  await renderApp({ workspace: "ref_not_found", refs: [], session: session({ role: "admin" }) });
  await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
  expect(
    screen.getByRole("link", { name: "Administration → Funktionen" }).getAttribute("href"),
  ).toBe("/admin/areas");
  cleanup();
  await renderApp({ workspace: "ref_not_found", refs: [], session: session({ role: "expert" }) });
  expect(screen.queryByText(text)).toBeNull();
});

test("every area has its words", async () => {
  const { i18n } = await open();
  for (const locale of ["de", "en"])
    for (const area of AREAS)
      for (const key of [
        `areas.names.${area}`,
        `admin.areas.what.${area}`,
        `admin.areas.parts.${area}`,
        `admin.areas.ask.there.${area}`,
        `admin.areas.ask.then.${area}`,
      ])
        expect(i18n.exists(key, { lng: locale }), `${locale} ${key}`).toBe(true);
});
