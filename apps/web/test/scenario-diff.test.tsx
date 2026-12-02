// The scenario diff view (Scenario design): "Änderungen zeigen" draws the change
// overlay of the comparison on the landscape, the chip "Szenario · N Änderungen gegenüber main"
// opens the side list, "Vergleichen mit" compares two refs directly, and the URL carries it all.

import { isDeepStrictEqual } from "node:util";
import type { CompareResponse, RefInfo } from "@c4visual/api-contract";
import { type CompanyModel, diff, type ModelElement } from "@c4visual/model";
import type { ViewGraph } from "@c4visual/views";
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { isGhost } from "../src/features/landscape/drill-down";
import { comparisonSearch, parseLandscapeSearch } from "../src/features/landscape/landscape-search";
import { parseRefSearch } from "../src/features/scenarios/ref-search";
import { compareChoices, comparisonOf, FORK_CHOICE } from "../src/features/scenarios/scenarios";
import { ViewDeriveError, viewWorker } from "../src/features/views/worker/client";
import { compiledExample, EXAMPLE_FILES } from "./example";
import {
  type ApiRequest,
  apiCalls,
  apiErrorResponse,
  currentPath,
  json,
  refInfo,
  renderApp,
  session,
} from "./helpers";
import { holds, shown, viewsSettled } from "./settle";

const HEAD = "2222222222222222222222222222222222222222";
const FROM = "3333333333333333333333333333333333333333";
const SNAPSHOT = "4444444444444444444444444444444444444444";
const MAIN = "5555555555555555555555555555555555555555";

const Q3: RefInfo = {
  ...refInfo("snapshot/ist-2026-q3", "snapshot"),
  snapshot: { createdAt: "2026-09-30T16:00:00.000Z", createdBy: "Sabine Krüger", note: null },
};

const REFS: RefInfo[] = [
  refInfo("main", "main"),
  refInfo("scenario/erp-2027", "scenario"),
  refInfo("scenario/lvs-werk-b-2026", "scenario"),
  Q3,
];

const example = await compiledExample();

/** A copy of an element of the example under another key and name. */
function copy(from: string, key: string, name: string): ModelElement {
  const element = example.model.elements[from as keyof CompanyModel["elements"]];
  if (element === undefined) throw new Error(`no ${from} in the example`);
  return { ...element, key, name } as ModelElement;
}

function withElements(changes: Readonly<Record<string, ModelElement>>): CompanyModel {
  return { ...example.model, elements: { ...example.model.elements, ...changes } };
}

const mes = example.model.elements["element:mes"] as ModelElement;

/**
 * The scenario adds the CAQ (`element:caq`), drops Altsystem (`element:altsystem`, which the
 * branch point has) and describes the MES anew: three changes, as `ModelDiff` counts them.
 */
const HEAD_MODEL = withElements({ "element:caq": copy("element:mes", "element:caq", "CAQ") });
const BASE_MODEL = withElements({
  "element:altsystem": copy("element:dms", "element:altsystem", "Altsystem"),
  "element:mes": { ...mes, description: "Feinplanung" } as ModelElement,
});
const DIFF = diff(BASE_MODEL, HEAD_MODEL);

function answer(
  base: string,
  head: string,
  mode: "fork" | "direct",
  headCommit = HEAD,
): CompareResponse {
  const from = mode === "fork" ? FROM : base === "main" ? MAIN : SNAPSHOT;
  return {
    mode,
    base: { ref: base, commit: from },
    head: { ref: head, commit: headCommit },
    mergeBase: FROM,
    from,
    fromCommittedAt: "2026-11-02T09:30:00.000Z",
    diff: DIFF,
    diagrams: [],
    changeCount: DIFF.added.length + DIFF.removed.length + DIFF.changed.length,
    diagnosticsDelta: { introduced: [], resolved: [] },
    baseCommitsSinceFork: 0,
    names: { "element:caq": "CAQ", "element:altsystem": "Altsystem", "element:mes": "MES" },
    parents: {},
    steps: {},
  };
}

/** Answers compare and the base commits' models; `compares` records each compare query. */
function routes(compares: URLSearchParams[]) {
  return ({ method, url }: ApiRequest) => {
    if (method !== "GET") return undefined;
    if (url.startsWith("/api/v1/compare?")) {
      const query = new URLSearchParams(url.slice(url.indexOf("?") + 1));
      compares.push(query);
      const mode = query.get("mode") === "direct" ? "direct" : "fork";
      return json(200, answer(query.get("base") ?? "", query.get("head") ?? "", mode));
    }
    for (const commit of [FROM, SNAPSHOT, MAIN]) {
      if (url === `/api/v1/refs/${commit}/model`) {
        return json(200, { commit, model: BASE_MODEL, stepSequences: {}, bpmnCoverage: [] });
      }
    }
    return undefined;
  };
}

async function renderScenario(
  url: string,
  options: {
    readonly role?: "viewer" | "expert";
    readonly locale?: "de" | "en";
    /** Answers the scenario's own model with a 500: its compile failed. */
    readonly failModel?: boolean;
  } = {},
) {
  const compares: URLSearchParams[] = [];
  const answers = routes(compares);
  const app = await renderApp({
    url,
    session: session({ role: options.role ?? "viewer" }),
    refs: REFS,
    workspace: {
      result: { ...example, model: HEAD_MODEL },
      files: EXAMPLE_FILES,
      commit: HEAD,
    },
    routes: (request) =>
      options.failModel === true &&
      request.method === "GET" &&
      request.url === "/api/v1/refs/scenario%2Ferp-2027/model"
        ? apiErrorResponse(500, "internal_error")
        : answers(request),
    ...(options.locale === undefined ? {} : { locale: options.locale }),
  });
  return { ...app, compares };
}

// Every wait below is a selector or a check of the router or the requests, made on every change
// of the document or turn of the event loop (`shown`, `holds`), not a `findBy*` or `waitFor`
// over the landscape, which walks the accessibility tree on every poll and gives up after a second
// on a busy CI runner; a role query runs once, after the wait.

/** The canvas card of an element (`data-change` sits on the card inside the React Flow node). */
function card(key: string): Promise<HTMLElement> {
  return shown(() =>
    document.querySelector<HTMLElement>(`.react-flow__node[data-id="${key}"] [data-kind]`),
  );
}

/** An `aside` named `name` (the side list of the comparison, an element panel), once it is there. */
async function aside(name: string): Promise<HTMLElement> {
  await shown(() => document.querySelector(`aside[aria-label="${name}"]`));
  return screen.getByRole("complementary", { name });
}

/** The side list of the comparison, once it is there. */
function changeList(name: string): Promise<HTMLElement> {
  return aside(name);
}

/** The comparison chip of the top bar, once it reads `name` (its text is its name). */
async function chip(name: string): Promise<HTMLElement> {
  await shown(() =>
    [...document.querySelectorAll("button[aria-expanded]")].find(
      (button) => button.textContent === name,
    ),
  );
  return screen.getByRole("button", { name });
}

/** Waits until the URL's search is `search`. */
function searchIs(
  router: Awaited<ReturnType<typeof renderScenario>>["router"],
  search: Record<string, unknown>,
): Promise<void> {
  return holds(() => isDeepStrictEqual({ ...router.state.location.search }, search));
}

/** Waits until the router is at `path`. */
function atPath(
  router: Awaited<ReturnType<typeof renderScenario>>["router"],
  path: string,
): Promise<void> {
  return holds(() => currentPath(router) === path);
}

/** Waits until the page has asked for `call` (`GET /api/…`). */
function requested(fetchMock: Parameters<typeof apiCalls>[0], call: string): Promise<void> {
  return holds(() => apiCalls(fetchMock).includes(call));
}

/** The React Flow node of an element, once its card is there. */
function node(key: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${key}"]`);
  if (found === null) throw new Error(`no node ${key}`);
  return found;
}

const SCENARIO = "/r/scenario%2Ferp-2027/landscape";
/** The landscape with every group expanded: Management's overview draws no cards. */
const EXPANDED = "collapsed=none";

describe("the comparison and its URL", () => {
  test("a scenario compares from its branch point; compare compares directly; others have none", () => {
    expect(comparisonOf("scenario/erp-2027", undefined)).toEqual({ base: "main", mode: "fork" });
    expect(comparisonOf("scenario/erp-2027", "snapshot/a")).toEqual({
      base: "snapshot/a",
      mode: "direct",
    });
    expect(comparisonOf("main", "snapshot/a")).toEqual({ base: "snapshot/a", mode: "direct" });
    expect(comparisonOf("main", undefined)).toBeUndefined();
    expect(comparisonOf("main", "main")).toBeUndefined();
  });

  test("'Vergleichen mit' offers the branch point on scenarios and never the ref shown", () => {
    const scenario = compareChoices("scenario/erp-2027", REFS);
    expect(scenario.main).toEqual([FORK_CHOICE, "main"]);
    expect(scenario.snapshots.map((ref) => ref.name)).toEqual(["snapshot/ist-2026-q3"]);
    expect(scenario.scenarios.map((ref) => ref.name)).toEqual(["scenario/lvs-werk-b-2026"]);
    expect(compareChoices("main", REFS).main).toEqual([]);
  });

  test("the landscape keeps compare, the toggle and the list; a drill-down keeps them too", () => {
    const search = parseLandscapeSearch({
      compare: "snapshot/ist-2026-q3",
      changes: true,
      changeList: "true",
      level: "L2",
      focus: "element:erp",
    });
    expect(search).toEqual({
      level: "L2",
      focus: "element:erp",
      compare: "snapshot/ist-2026-q3",
      changes: true,
      changeList: true,
    });
    expect(comparisonSearch(search)).toEqual({
      compare: "snapshot/ist-2026-q3",
      changes: true,
      changeList: true,
    });
    expect(parseLandscapeSearch({ changes: "yes", compare: "not a ref" })).toEqual({});
  });

  test("every page at a ref accepts compare and drops the other pages' params", () => {
    expect(
      parseRefSearch({ compare: "snapshot/ist-2026-q3", level: "L2", severity: "error" }),
    ).toEqual({ compare: "snapshot/ist-2026-q3" });
    expect(parseRefSearch({ compare: "not a ref" })).toEqual({});
    expect(parseRefSearch({})).toEqual({});
  });

  test("ghosts are the removed items", () => {
    const graph = {
      nodes: [
        { id: "element:altsystem", change: "removed" },
        { id: "element:caq", change: "added" },
      ],
      groups: [{ id: "group:org:alt", change: "removed" }],
      edges: [{ id: "edge:x", change: "removed" }],
    } as unknown as ViewGraph;
    expect(
      ["element:altsystem", "element:caq", "group:org:alt", "edge:x", "nope"].map((id) =>
        isGhost(graph, id),
      ),
    ).toEqual([true, false, true, true, false]);
  });
});

describe("on a scenario's landscape", () => {
  test("'Änderungen zeigen' marks what the scenario adds, changes and removes; the chip counts the diff", async () => {
    const { user, router, queryClient, fetchMock, compares } = await renderScenario(
      `${SCENARIO}?${EXPANDED}`,
    );

    const button = await chip("Szenario · 3 Änderungen gegenüber main");
    expect(DIFF.added.length + DIFF.removed.length + DIFF.changed.length).toBe(3);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(compares.map((query) => query.get("mode"))).toEqual(["fork"]);
    const toggle = screen.getByRole("button", { name: "Änderungen zeigen" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    await user.click(toggle);
    await searchIs(router, { changes: true, collapsed: "none" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    await requested(fetchMock, `GET /api/v1/refs/${FROM}/model`);
    await viewsSettled(queryClient);

    expect((await card("element:caq")).dataset.change).toBe("added");
    expect((await card("element:mes")).dataset.change).toBe("changed");
    expect((await card("element:altsystem")).dataset.change).toBe("removed");
    expect((await card("element:erp")).dataset.change).toBeUndefined();

    // A ghost opens no element panel (its key is not in the scenario); an added element does.
    fireEvent.click(node("element:altsystem"));
    expect(screen.queryByRole("complementary", { name: /^Details/ })).toBeNull();
    fireEvent.click(node("element:caq"));
    expect(await aside("Details: CAQ")).toBeTruthy();
  });

  test("the chip opens the side list with the blocks of the change list, names only", async () => {
    const { user, router } = await renderScenario(SCENARIO);

    await user.click(await chip("Szenario · 3 Änderungen gegenüber main"));
    await searchIs(router, { changeList: true });
    const list = await changeList("Änderungen im Szenario");
    expect(within(list).getByRole("heading", { name: "Änderungen" })).toBeTruthy();
    expect(within(list).getByText("3")).toBeTruthy();
    expect(
      within(list).getByRole("button", { name: "Vergleichen mit main · Abzweig (Standard)" }),
    ).toBeTruthy();
    expect(
      within(list).getByText("Gezählt ab dem Abzweig von main am 2. November 2026"),
    ).toBeTruthy();
    const blocks = [...list.querySelectorAll("[data-changes]")].map((block) => block.textContent);
    expect(blocks).toEqual(["Neu · 1CAQ", "Entfernt · 1Altsystem", "Geändert · 1MES"]);
    expect(list.querySelector("[data-fields='element:mes']")?.textContent).toContain(
      "Beschreibung",
    );
    // Management and Key-Users see no element keys.
    expect(list.textContent).not.toMatch(/element:|\bcaq\b|\baltsystem\b/);
    expect(
      screen
        .getByRole("button", { name: "Szenario · 3 Änderungen gegenüber main" })
        .getAttribute("aria-expanded"),
    ).toBe("true");

    await user.click(within(list).getByRole("button", { name: "Liste schließen" }));
    await searchIs(router, {});
    expect(screen.queryByRole("complementary", { name: "Änderungen im Szenario" })).toBeNull();
  });

  test("the element panel and the side list are exclusive", async () => {
    const { user, router } = await renderScenario(`${SCENARIO}?changeList=true&${EXPANDED}`);
    const listName = { name: "Änderungen im Szenario" };
    expect(await changeList(listName.name)).toBeTruthy();

    // Selecting an element closes the list and opens its panel.
    await card("element:caq");
    fireEvent.click(node("element:caq"));
    await searchIs(router, { collapsed: "none" });
    expect(await aside("Details: CAQ")).toBeTruthy();
    expect(screen.queryByRole("complementary", listName)).toBeNull();

    // Opening the list clears the selection.
    await user.click(
      screen.getByRole("button", { name: "Szenario · 3 Änderungen gegenüber main" }),
    );
    expect(await changeList(listName.name)).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Details: CAQ" })).toBeNull();
  });

  // The side list does not wait for the diagram; it shows beside the state messages.
  test("the side list shows while the view is still computed and after it failed", async () => {
    const derive = vi.spyOn(viewWorker(), "derive");
    try {
      derive.mockReturnValue(new Promise(() => {}));
      const { router } = await renderScenario(`${SCENARIO}?changeList=true`);
      const list = await changeList("Änderungen im Szenario");
      await shown(() => within(list).queryByText("CAQ"));
      expect(screen.getByText("Ansicht wird berechnet …")).toBeTruthy();
      expect(
        screen
          .getByRole("button", { name: "Szenario · 3 Änderungen gegenüber main" })
          .getAttribute("aria-expanded"),
      ).toBe("true");
      expect(document.querySelector(".react-flow")).toBeNull();

      // A view that failed keeps the list beside its message.
      derive.mockRejectedValue(new ViewDeriveError({ code: "failed", message: "layout failed" }));
      await router.navigate({
        to: "/r/$ref/landscape",
        params: { ref: "scenario/erp-2027" },
        search: { changeList: true, grouping: "department" },
      });
      await shown(() =>
        screen.queryByText("Die Ansicht konnte nicht geladen werden. Laden Sie die Seite neu."),
      );
      expect(await changeList("Änderungen im Szenario")).toBeTruthy();
    } finally {
      derive.mockRestore();
    }
  });

  test("the side list shows after the compile failed", async () => {
    await renderScenario(`${SCENARIO}?changeList=true`, { failModel: true });
    const list = await changeList("Änderungen im Szenario");
    await shown(() => within(list).queryByText("CAQ"));
    expect(
      screen.getByText("Die Ansicht konnte nicht geladen werden. Laden Sie die Seite neu."),
    ).toBeTruthy();
    expect(within(list).getByRole("button", { name: "Liste schließen" })).toBeTruthy();
  });

  test("on another page of the scenario the chip opens the landscape with the list", async () => {
    const { user, router } = await renderScenario("/r/scenario%2Ferp-2027/diagnostics");

    await user.click(await chip("Szenario · 3 Änderungen gegenüber main"));

    await atPath(router, SCENARIO);
    expect(router.state.location.search).toEqual({ changeList: true });
    expect(await changeList("Änderungen im Szenario")).toBeTruthy();
  });

  test("Experts read the keys and the compared commits", async () => {
    await renderScenario(`${SCENARIO}?changeList=true`, { role: "expert" });

    const list = await changeList("Änderungen im Szenario");
    await shown(() => within(list).queryByText("caq"));
    expect(within(list).getByText("altsystem")).toBeTruthy();
    expect(list.textContent).toContain(
      `Abzweig ${FROM.slice(0, 7)} → scenario/erp-2027 ${HEAD.slice(0, 7)}`,
    );
    expect(within(list).getByText(FROM.slice(0, 7)).className).toContain("font-mono");
  });
});

describe("Vergleichen mit", () => {
  test("compares two refs directly; the chip names the base and the URL carries it", async () => {
    const { user, router, compares } = await renderScenario(`${SCENARIO}?changeList=true`);

    const list = await changeList("Änderungen im Szenario");
    await user.click(
      within(list).getByRole("button", { name: "Vergleichen mit main · Abzweig (Standard)" }),
    );
    const menu = await shown(() => document.querySelector<HTMLElement>('[role="menu"]'));
    expect(
      within(menu)
        .getAllByRole("menuitemradio")
        .map((item) => item.textContent),
    ).toEqual([
      "main · Abzweig (Standard)",
      "main · aktueller Stand",
      "snapshot/ist-2026-q330. Sept. 2026",
      "scenario/lvs-werk-b-2026",
    ]);
    await user.click(within(menu).getByRole("menuitemradio", { name: /^snapshot\/ist-2026-q3/ }));

    await searchIs(router, { changeList: true, compare: "snapshot/ist-2026-q3" });
    expect(await chip("Szenario · 3 Änderungen gegenüber snapshot/ist-2026-q3")).toBeTruthy();
    const direct = "Direkter Vergleich: snapshot/ist-2026-q3 → scenario/erp-2027";
    const shownIn = await shown(() =>
      [...document.querySelectorAll<HTMLElement>("aside")].find((found) =>
        found.textContent?.includes(direct),
      ),
    );
    expect(within(shownIn).getByText(direct)).toBeTruthy();
    const query = compares.at(-1);
    expect([query?.get("base"), query?.get("head"), query?.get("mode")]).toEqual([
      "snapshot/ist-2026-q3",
      "scenario/erp-2027",
      "direct",
    ]);
  });

  test("a reloaded URL restores a snapshot ↔ main comparison with its markers", async () => {
    const { queryClient, fetchMock, compares } = await renderScenario(
      `/r/main/landscape?compare=snapshot%2Fist-2026-q3&changes=true&changeList=true&${EXPANDED}`,
    );

    expect(await chip("Ist-Stand · 3 Änderungen gegenüber snapshot/ist-2026-q3")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Änderungen zeigen" }).getAttribute("aria-pressed"),
    ).toBe("true");
    const list = await changeList("Änderungen im Vergleich");
    expect(
      within(list).getByRole("button", { name: "Vergleichen mit snapshot/ist-2026-q3" }),
    ).toBeTruthy();
    expect(compares.map((query) => [query.get("base"), query.get("mode")])).toEqual([
      ["snapshot/ist-2026-q3", "direct"],
    ]);
    await requested(fetchMock, `GET /api/v1/refs/${SNAPSHOT}/model`);
    await viewsSettled(queryClient);
    expect((await card("element:caq")).dataset.change).toBe("added");
  });
});

describe("a direct comparison on the other pages of its ref", () => {
  const Q3_CHIP = "Ist-Stand · 3 Änderungen gegenüber snapshot/ist-2026-q3";
  const Q3_URL = "compare=snapshot%2Fist-2026-q3";

  test("on main's diagnostics the chip names the base and opens the landscape with compare", async () => {
    const { user, router, queryClient, compares } = await renderScenario(
      `/r/main/diagnostics?${Q3_URL}`,
    );

    await user.click(await chip(Q3_CHIP));

    await atPath(router, "/r/main/landscape");
    expect(router.state.location.search).toEqual({
      compare: "snapshot/ist-2026-q3",
      changeList: true,
    });
    const list = await changeList("Änderungen im Vergleich");
    expect(
      within(list).getByRole("button", { name: "Vergleichen mit snapshot/ist-2026-q3" }),
    ).toBeTruthy();
    expect(compares.map((query) => [query.get("base"), query.get("mode")])).toEqual([
      ["snapshot/ist-2026-q3", "direct"],
    ]);
    await viewsSettled(queryClient);
  });

  test("a drill-down to the Stammdaten keeps compare, and so does the navigation", async () => {
    const { user, router, queryClient } = await renderScenario(
      `/r/main/landscape?level=L2&focus=element%3Aerp&${Q3_URL}`,
    );
    await viewsSettled(queryClient);

    fireEvent.doubleClick(
      await shown(() =>
        document.querySelector<HTMLElement>('.react-flow__node[data-id="summary:leadingData"]'),
      ),
    );

    await atPath(router, "/r/main/masterdata/data-ownership");
    expect(router.state.location.search).toEqual({ compare: "snapshot/ist-2026-q3" });
    expect(await chip(Q3_CHIP)).toBeTruthy();

    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    await user.click(within(nav).getByRole("link", { name: "Prozesse" }));

    await atPath(router, "/r/main/process");
    expect(router.state.location.search).toEqual({ compare: "snapshot/ist-2026-q3" });
    expect(await chip(Q3_CHIP)).toBeTruthy();
  });

  test("a reloaded element page of a scenario restores the chip with its base", async () => {
    const { compares } = await renderScenario(`/r/scenario%2Ferp-2027/e/element%3Aerp?${Q3_URL}`);

    expect(await chip("Szenario · 3 Änderungen gegenüber snapshot/ist-2026-q3")).toBeTruthy();
    expect(compares.map((query) => [query.get("base"), query.get("mode")])).toContainEqual([
      "snapshot/ist-2026-q3",
      "direct",
    ]);
  });
});

describe("in English", () => {
  test("the chip, the toggle, the list and the picker", async () => {
    await renderScenario(`${SCENARIO}?changeList=true`, { locale: "en" });

    expect(await chip("Scenario · 3 changes vs. main")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show changes" })).toBeTruthy();
    const list = await changeList("Changes in the scenario");
    expect(
      within(list).getByRole("button", { name: "Compare with main · branch point (default)" }),
    ).toBeTruthy();
    expect(
      within(list).getByText("Counted from the branch point on main, 2 November 2026"),
    ).toBeTruthy();
    expect(within(list).getByRole("button", { name: "Close list" })).toBeTruthy();
    const blocks = [...list.querySelectorAll("[data-changes]")].map((block) => block.textContent);
    expect(blocks).toEqual(["New · 1CAQ", "Removed · 1Altsystem", "Changed · 1MES"]);
  });
});
