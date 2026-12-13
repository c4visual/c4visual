// The company landscape: KPIs, the diagram from the compiled example, drill-down through the URL
// (L0 → L1 → L2 → L3), the grouping switch, the element panel and the empty-repository message.
// Click-through: the collapsed overview and its URL state, expand and collapse all, the
// open button, the breadcrumb, the details sheet with its primary action, and the hint.

import { itemElement, type LandscapeRequest } from "@c4visual/views";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { deeperView, drillDown, openableItems } from "../src/features/landscape/drill-down";
import { landscapeKpis } from "../src/features/landscape/kpis";
import {
  collapsedForGrouping,
  collapsedParam,
  collapsedRequest,
  parseLandscapeSearch,
  toggledCollapsed,
} from "../src/features/landscape/landscape-search";
import { deriveAndLayout } from "../src/features/views/worker/derive";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { apiCalls, renderApp, session } from "./helpers";
import { reviewRoutes } from "./review-fixtures";
import { viewsSettled } from "./settle";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

/**
 * The React Flow node of an element (`data-id` = the element key). Wait for the view first
 * (`viewsSettled`): its layout runs on the main thread in jsdom, about 0.3 to 0.5 s for the
 * company or the ERP's context on an idle machine and longer than this wait on a busy CI runner;
 * the nodes render right after it.
 */
async function node(key: string): Promise<HTMLElement> {
  return waitFor(() => {
    const found = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${key}"]`);
    if (found === null) throw new Error(`no node ${key}`);
    return found;
  });
}

describe("landscape search", () => {
  test("keeps known params and drops the rest", () => {
    expect(
      parseLandscapeSearch({ level: "L2", focus: "element:erp", grouping: "site", parts: "x" }),
    ).toEqual({ level: "L2", focus: "element:erp", grouping: "site" });
    expect(parseLandscapeSearch({ level: "L9", focus: "erp" })).toEqual({});
  });

  test("`collapsed`: all, none or a list of group ids; absent is the audience's default", () => {
    const parse = (collapsed: unknown) => parseLandscapeSearch({ collapsed }).collapsed;
    expect(parse("all")).toBe("all");
    expect(parse("none")).toBe("none");
    expect(parse("org:vertrieb,level:ot,external")).toBe("org:vertrieb,level:ot,external");
    expect(parse("external,external")).toBe("external");
    for (const bad of ["", "a b", "x,<script>", 3, true]) expect(parse(bad)).toBeUndefined();

    expect(collapsedRequest(undefined)).toBe("auto");
    expect(collapsedRequest("all")).toBe("all");
    expect(collapsedRequest("none")).toEqual([]);
    expect(collapsedRequest("org:vertrieb,external")).toEqual([
      "group:org:vertrieb",
      "group:external",
    ]);
    expect(collapsedParam([])).toBe("none");
    expect(collapsedParam(["group:level:ot", "group:external"])).toBe("external,level:ot");
  });

  test("a grouping switch keeps the collapsed groups the new grouping draws", () => {
    const kind = (key: string) =>
      ({ "org:vertrieb": "department", "org:werk_a": "site" })[key] as string | undefined;
    const list = "org:vertrieb,org:werk_a,level:isa4,level:ot,external,unowned,companyWide";
    expect(collapsedForGrouping(list, "department", kind)).toBe(
      "org:vertrieb,level:ot,external,unowned",
    );
    expect(collapsedForGrouping(list, "site", kind)).toBe("org:werk_a,external,companyWide");
    expect(collapsedForGrouping(list, "isa95", kind)).toBe("level:isa4,level:ot,external");
    // `all` and `none` name no group; a list with nothing left is the default again.
    expect(collapsedForGrouping("all", "site", kind)).toBe("all");
    expect(collapsedForGrouping("none", "site", kind)).toBe("none");
    expect(collapsedForGrouping(undefined, "site", kind)).toBeUndefined();
    expect(collapsedForGrouping("level:isa4", "department", kind)).toBeUndefined();
  });
});

describe("drill-down", () => {
  test("departments to L1, systems to L2, the context's system to L3, processes and data to their views", async () => {
    const compiled = await exampleCompiled();
    const l0 = await deriveAndLayout(compiled, {
      type: "landscape",
      level: "L0",
      grouping: "department",
      audience: "keyUser",
      filters: {},
      ref: "main",
    });
    expect(drillDown(compiled.model, l0, "element:erp", { level: "L0" })).toEqual({
      view: "landscape",
      search: { level: "L2", focus: "element:erp" },
    });
    expect(drillDown(compiled.model, l0, "group:org:vertrieb", { level: "L0" })).toEqual({
      view: "landscape",
      search: { level: "L1", focus: "org:vertrieb" },
    });
    expect(
      drillDown(compiled.model, l0, "element:erp", { level: "L2", focus: "element:erp" }),
    ).toEqual({ view: "landscape", search: { level: "L3", focus: "element:erp" } });

    const l1 = await deriveAndLayout(compiled, {
      type: "landscape",
      level: "L1",
      grouping: "department",
      focus: "org:vertrieb",
      audience: "keyUser",
      filters: {},
      ref: "main",
    });
    expect(drillDown(compiled.model, l1, "process:o2c", { level: "L1" })).toEqual({
      view: "process",
      id: "o2c",
    });
    const data = l1.nodes.find((candidate) => candidate.kind === "masterData");
    if (data !== undefined) {
      expect(drillDown(compiled.model, l1, data.id, { level: "L1" })).toMatchObject({
        view: "masterData",
      });
    }
  });

  test("the open button: every item with a deeper view, not those with only their page", async () => {
    const compiled = await exampleCompiled();
    const request = {
      type: "landscape",
      grouping: "department",
      audience: "keyUser",
      filters: {},
      ref: "main",
    } as const;
    const functional = { parts: "functional" } as const;
    // What opens is read off the derived graph: no layout, so six views stay cheap.
    const derive = (view: Omit<LandscapeRequest, keyof typeof request>) =>
      deriveAndLayout(compiled, { ...request, ...view }, { deriveOnly: true });
    const l0 = await derive({ level: "L0" });
    const open = openableItems(compiled.model, l0, { level: "L0", ...functional });
    // Systems to their context, departments to L1; actors, zones, assets and bands lead nowhere.
    expect(open.has("element:erp")).toBe(true);
    expect(open.has("group:org:vertrieb")).toBe(true);
    for (const id of ["element:kunde", "element:ot_werk_a", "group:level:ot", "group:external"]) {
      expect(open.has(id), id).toBe(false);
      expect(deeperView(compiled.model, l0, id, { level: "L0", ...functional })).toBeUndefined();
    }
    // The department an L1 is about leads to the view already shown; the others still open.
    const vertrieb = { level: "L1", focus: "org:vertrieb", ...functional } as const;
    const l1 = await derive({ level: "L1", focus: "org:vertrieb" });
    const units = openableItems(compiled.model, l1, vertrieb);
    expect(l1.groups.map((group) => group.id)).toContain("group:org:vertrieb");
    expect(units.has("group:org:vertrieb")).toBe(false);
    expect(units.has("element:erp")).toBe(true);
    // The context's own system opens its parts only when it has some: the ERP has modules and
    // containers, the CRM neither.
    const erp = { level: "L2", focus: "element:erp" } as const;
    const erpContext = await derive(erp);
    expect(
      deeperView(compiled.model, erpContext, "element:erp", { ...erp, ...functional }),
    ).toEqual({ view: "landscape", search: { level: "L3", focus: "element:erp" } });
    expect(
      openableItems(compiled.model, erpContext, { ...erp, parts: "technical" }).has("element:erp"),
    ).toBe(true);
    const crm = { level: "L2", focus: "element:crm" } as const;
    const crmContext = await derive(crm);
    for (const parts of ["functional", "technical"] as const) {
      const context = openableItems(compiled.model, crmContext, { ...crm, parts });
      expect(context.has("element:crm"), parts).toBe(false);
      // Its partner still opens its own context.
      expect(context.has("element:erp"), parts).toBe(true);
    }
    // On its own parts view the system leads up to its context, and a part has nothing below it.
    const erpParts = { level: "L3", focus: "element:erp", ...functional } as const;
    const l3 = await derive({ level: "L3", focus: "element:erp" });
    const parts = openableItems(compiled.model, l3, erpParts);
    expect(parts.has("element:erp")).toBe(false);
    expect(parts.has("element:erp.vertrieb")).toBe(false);
    // A double click and Enter keep their way up from there.
    expect(drillDown(compiled.model, l3, "element:erp", erpParts)).toEqual({
      view: "landscape",
      search: { level: "L2", focus: "element:erp" },
    });
    // The chevron of a group: the collapsed groups of the graph, with that one added or taken out.
    expect(toggledCollapsed(l0, "group:org:it")).toBe("org:it");
    const one = await derive({ level: "L0", collapsed: ["group:org:it", "group:external"] });
    expect(toggledCollapsed(one, "group:org:it")).toBe("external");
    expect(toggledCollapsed(one, "group:org:vertrieb")).toBe("external,org:it,org:vertrieb");
  });
});

describe("the summary card of the Stammdaten the ERP leads", () => {
  test("opens the Datenhoheitsmatrix, and no element panel", async () => {
    const compiled = await exampleCompiled();
    const l2 = await deriveAndLayout(compiled, {
      type: "landscape",
      level: "L2",
      grouping: "isa95",
      focus: "element:erp",
      audience: "keyUser",
      filters: {},
      ref: "main",
    });
    const current = { level: "L2", focus: "element:erp" } as const;
    expect(drillDown(compiled.model, l2, "summary:leadingData", current)).toEqual({
      view: "masterData",
    });
    expect(itemElement(l2, "summary:leadingData")).toBeUndefined();
  });

  test("a double click leads from the ERP's context to the matrix", async () => {
    const { router, queryClient } = await renderApp({
      url: "/r/main/landscape?level=L2&focus=element%3Aerp",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    const summary = await node("summary:leadingData");
    expect(summary.textContent).toContain("Führt 5 Stammdaten-Objekte");
    fireEvent.click(summary);
    expect(screen.queryByRole("complementary", { name: /^Details/ })).toBeNull();
    fireEvent.doubleClick(summary);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/r/main/masterdata/data-ownership"),
    );
    // The matrix route lays out no view: it is there once its table is.
    const matrix = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    expect(within(matrix).getByRole("table")).toBeTruthy();
  });
});

describe("KPIs", () => {
  test("count the example's systems, interfaces and findings", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const kpis = landscapeKpis(model, diagnostics);
    expect(kpis.systems.local).toBe(2);
    expect(kpis.systems.total).toBe(kpis.systems.catalog + 2);
    expect(kpis.manual).toBe(2);
    expect(kpis.shadowIt).toEqual({
      total: 3,
      departments: [
        { department: "org:einkauf", count: 2 },
        { department: "org:produktion", count: 1 },
      ],
    });
    expect(kpis.medienbrueche).toEqual({ total: 1, processes: ["process:o2c"] });
    expect(kpis.otDirect).toEqual({ total: 1, interfaces: ["interface:sps_erp_direkt"] });
    expect(kpis.interfaces.shopFloor).toBeGreaterThan(0);
  });
});

describe("landscape page", () => {
  test("shows the KPIs and the diagram of the compiled model", async () => {
    const { queryClient } = await renderApp({ workspace: await workspace() });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Unternehmenslandschaft");
    const kpis = await screen.findByRole("region", { name: "Auf einen Blick" });
    expect(within(kpis).getByText("Schatten-IT zu prüfen")).toBeTruthy();
    expect(within(kpis).getByText("Einkauf 2 · Produktion 1")).toBeTruthy();
    await viewsSettled(queryClient);
    // Management starts with the overview: every ISA-95 band is one collapsed card.
    const band = await node("group:level:isa4");
    expect(band.querySelector("[data-collapsed]")).not.toBeNull();
    expect(band.querySelector("[data-count-line]")?.textContent).toContain("9 Systeme");
    expect(document.querySelector('.react-flow__node[data-id="element:erp"]')).toBeNull();
    expect(screen.getByText(/Muster Fertigung GmbH · 7 Abteilungen · 2 Werke/)).toBeTruthy();
    expect(screen.getByText("Klick: Details · Pfeil oder Doppelklick: öffnen")).toBeTruthy();
    // "Auffälligkeiten" (Main design): every finding counted, a card per design finding, each
    // a link to its view, and the way to all of them.
    const findings = screen.getByRole("region", { name: "Auffälligkeiten" });
    expect(within(findings).getByRole("heading", { level: 2 }).textContent).toBe(
      "Auffälligkeiten · 15 Warnungen, 13 Hinweise",
    );
    const links = within(findings).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/r/main/diagnostics",
      "/r/main/masterdata/kunde",
      expect.stringMatching(/^\/r\/main\/landscape\?level=L2&focus=element/),
      "/r/main/process/o2c",
      "/r/main/capabilities",
    ]);
    expect(links[3]?.textContent).toMatch(/^MedienbruchOrder-to-CashMedienbruch im Prozess/);
  });

  // Each test lays out two views at most, and waits for each: a layout left running would run on
  // into the next test.
  test("drills down from the company to a system context", async () => {
    const { router, queryClient } = await renderApp({
      url: "/r/main/landscape?collapsed=none",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    fireEvent.doubleClick(await node("element:erp"));
    // The collapsed groups go along with the drill-down.
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        level: "L2",
        focus: "element:erp",
        collapsed: "none",
      }),
    );
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("ERP"));
    expect(screen.queryByRole("region", { name: "Auf einen Blick" })).toBeNull();
    // The ERP's context: its neighbours, such as the CRM.
    await viewsSettled(queryClient);
    expect(await node("element:crm")).toBeTruthy();
    // Semantic zoom: keyboard focus lands on the new level's focus element, the ERP.
    const erp = await node("element:erp");
    await waitFor(() => expect(document.activeElement).toBe(erp));
  });

  test("a system context switches to its parts; the eyebrow leads back up", async () => {
    const { router, user, queryClient } = await renderApp({
      url: "/r/main/landscape?level=L2&focus=element%3Aerp",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);

    // System context → modules (L3), with the level switch of the Expert design.
    await user.click(screen.getByRole("button", { name: "Module" }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ level: "L3", parts: "functional" }),
    );
    await viewsSettled(queryClient);
    expect(await node("element:erp.vertrieb")).toBeTruthy();

    // The breadcrumb: Landschaft › ERP › Module, every step a link, the last the page.
    const trail = within(screen.getByRole("main")).getByRole("navigation", {
      name: "Pfad in der Landschaft",
    });
    const steps = within(trail).getAllByRole("link");
    expect(steps.map((step) => step.textContent)).toEqual(["Landschaft", "ERP", "Module"]);
    expect(steps.map((step) => step.getAttribute("aria-current"))).toEqual([null, null, "page"]);
    expect(steps[1]?.getAttribute("href")).toBe("/r/main/landscape?level=L2&focus=element%3Aerp");
    // Up again through its first step: to the company, without a level (not laid out here).
    expect(steps[0]?.getAttribute("href")).toBe("/r/main/landscape");
  });

  test("switches the grouping in the URL", async () => {
    const { router, user, queryClient } = await renderApp({ workspace: await workspace() });
    await viewsSettled(queryClient);
    await node("group:level:isa4");
    await user.click(screen.getByRole("button", { name: "Nach Abteilung" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ grouping: "department" }));
    expect(
      screen.getByRole("button", { name: "Nach Abteilung" }).getAttribute("aria-pressed"),
    ).toBe("true");
    // The company again, grouped by department.
    await viewsSettled(queryClient);
    expect(await node("group:org:vertrieb")).toBeTruthy();
  });

  test("selecting a system opens the element panel with details, usage and findings", async () => {
    const { router, queryClient } = await renderApp({
      url: "/r/main/landscape?collapsed=none",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    const system = await node("element:einkauf.lieferantenbewertung");
    fireEvent.click(system);
    const panel = await screen.findByRole("complementary", {
      name: "Details: Lieferantenbewertung.xlsx",
    });
    // The diagram stays mounted beside the panel: the canvas refits itself to its new width.
    expect(await node("element:einkauf.lieferantenbewertung")).toBe(system);
    // The details are a sheet beside the diagram's frame, not inside it (#449): a 384px column
    // as tall as its content (no scroller of its own), sticky while the page scrolls, with the
    // way to the system's context as its primary button, first under the title.
    const diagram = screen.getByRole("region", { name: "Landschaftsdiagramm" });
    expect(diagram.contains(panel)).toBe(false);
    expect(diagram.nextElementSibling).toBe(panel);
    expect(diagram.parentElement?.className).toContain("flex-wrap");
    expect(panel.hasAttribute("data-sheet")).toBe(true);
    for (const name of ["w-[384px]", "sticky", "top-3", "self-start", "rounded-xl"]) {
      expect(panel.classList.contains(name)).toBe(true);
    }
    expect(panel.className).not.toMatch(/overflow-y-auto|max-h-/u);
    const [close, primary] = within(panel).getAllByRole("button");
    expect(close?.getAttribute("aria-label")).toBe("Details schließen");
    expect(primary?.textContent).toBe("Systemkontext");
    expect(primary?.className).toContain("bg-accent-fill");
    expect(within(panel).queryByRole("link", { name: "Systemkontext" })).toBeNull();
    expect(within(panel).getByText("lokal (Schatten-IT)")).toBeTruthy();
    expect(within(panel).getByRole("region", { name: "Nutzung" }).textContent).toContain("Einkauf");
    const findings = within(panel).getByRole("region", { name: "Befunde" });
    expect(findings.textContent).toContain("Warnung");
    expect(within(panel).getByRole("link", { name: "Alle Details" }).getAttribute("href")).toBe(
      "/r/main/e/element%3Aeinkauf.lieferantenbewertung",
    );
    // Escape in the sheet closes it and gives the focus back to the card.
    fireEvent.keyDown(within(panel).getByRole("link", { name: "Alle Details" }), {
      key: "Escape",
    });
    await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull());
    expect(document.activeElement).toBe(await node("element:einkauf.lieferantenbewertung"));
    // The primary button opens what a double click opens.
    fireEvent.click(system);
    const again = await screen.findByRole("complementary", {
      name: "Details: Lieferantenbewertung.xlsx",
    });
    fireEvent.click(within(again).getByRole("button", { name: "Systemkontext" }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        level: "L2",
        focus: "element:einkauf.lieferantenbewertung",
      }),
    );
    await viewsSettled(queryClient);
  });

  test("the overview by department: chevrons, the open button, expand and collapse all", async () => {
    const { router, user, queryClient } = await renderApp({
      url: "/r/main/landscape?grouping=department",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    const diagram = screen.getByRole("region", { name: "Landschaftsdiagramm" });
    const collapse = within(diagram).getByRole("button", { name: "Alle zuklappen" });
    const expand = within(diagram).getByRole("button", { name: "Alle aufklappen" });
    // Management's default: everything collapsed, so there is nothing more to collapse.
    expect((collapse as HTMLButtonElement).disabled).toBe(true);
    expect((expand as HTMLButtonElement).disabled).toBe(false);
    const vertrieb = await node("group:org:vertrieb");
    expect(vertrieb.getAttribute("aria-label")).toMatch(
      /^Abteilung: Vertrieb, zugeklappt, 2 Systeme/,
    );

    // The chevron expands one group: the URL lists the groups that stay collapsed.
    // The chevron is drawn beside its group, not inside it.
    await user.click(within(diagram).getByRole("button", { name: "Vertrieb aufklappen" }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        grouping: "department",
        collapsed:
          "external,level:ot,org:einkauf,org:it,org:konstruktion,org:logistik,org:produktion",
      }),
    );
    await viewsSettled(queryClient);
    expect(await node("element:crm")).toBeTruthy();
    expect(await node("group:org:vertrieb")).toBeTruthy();
    const chevron = within(diagram).getByRole("button", { name: "Vertrieb zuklappen" });
    expect(chevron.getAttribute("aria-expanded")).toBe("true");

    // "Alle zuklappen" names no group: the overview again, whatever groups the view has.
    await user.click(collapse);
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ grouping: "department", collapsed: "all" }),
    );
    await viewsSettled(queryClient);
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="element:crm"]')).toBeNull(),
    );

    // One click on a collapsed department's open button leads to its landscape (L1).
    expect(await node("group:org:vertrieb")).toBeTruthy();
    const open = within(diagram).getByRole("button", { name: "Vertrieb öffnen" });
    await user.click(open);
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        level: "L1",
        focus: "org:vertrieb",
        grouping: "department",
        collapsed: "all",
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Vertrieb"),
    );
    const trail = screen.getByRole("navigation", { name: "Pfad in der Landschaft" });
    expect(
      within(trail)
        .getAllByRole("link")
        .map((step) => step.textContent),
    ).toEqual(["Landschaft", "Vertrieb"]);
    await viewsSettled(queryClient);
  });

  test("Key users start with the landscape expanded; `collapsed=all` is the overview", async () => {
    const { queryClient } = await renderApp({
      preferences: { audience: "keyuser" },
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    expect(await node("element:erp")).toBeTruthy();
    const band = await node("group:level:isa4");
    expect(band.querySelector("[data-collapsed]")).toBeNull();
    const diagram = screen.getByRole("region", { name: "Landschaftsdiagramm" });
    // The band's chevron, drawn beside it.
    expect(
      within(diagram).getByRole("button", { name: "Ebene 4 · Geschäft zuklappen" }),
    ).toBeTruthy();
    expect(
      (within(diagram).getByRole("button", { name: "Alle aufklappen" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  test("the click-through texts in English", async () => {
    const { queryClient } = await renderApp({
      locale: "en",
      url: "/r/main/landscape?level=L3&focus=element%3Aerp&parts=technical",
      session: session({ role: "expert" }),
      preferences: { audience: "expert" },
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    const trail = screen.getByRole("navigation", { name: "Path in the landscape" });
    expect(
      within(trail)
        .getAllByRole("link")
        .map((step) => step.textContent),
    ).toEqual(["Landscape", "ERP", "Technical"]);
    expect(screen.getByText("Click: details · arrow or double-click: open")).toBeTruthy();
    const diagram = screen.getByRole("region", { name: "Landscape diagram" });
    expect(within(diagram).getByRole("button", { name: "Expand all" })).toBeTruthy();
    expect(within(diagram).getByRole("button", { name: "Collapse all" })).toBeTruthy();
  });

  test("says so when the ref has no model yet", async () => {
    await renderApp({ workspace: "ref_not_found" });
    expect(await screen.findByText(/gibt es noch kein Modell/)).toBeTruthy();
    expect(screen.queryByText(/Zum Hochladen wechseln Sie/)).toBeNull();
  });

  // Management mode hides the upload, so roles that may upload are told to switch modes.
  test("an admin in Management mode is told to switch modes to upload", async () => {
    await renderApp({ session: session({ role: "admin" }), workspace: "ref_not_found" });
    expect((await screen.findByText(/gibt es noch kein Modell/)).textContent).toBe(
      "Für diesen Stand gibt es noch kein Modell. Ein Experte kann die Architekturdateien " +
        "hochladen. Zum Hochladen wechseln Sie oben in den Modus Key-User oder Expert.",
    );
    expect(screen.queryByRole("button", { name: "Hochladen" })).toBeNull();
  });

  test("the switch hint in English", async () => {
    await renderApp({
      locale: "en",
      session: session({ role: "admin" }),
      workspace: "ref_not_found",
    });
    expect((await screen.findByText(/There is no model at this ref yet/)).textContent).toBe(
      "There is no model at this ref yet. An expert can upload the architecture files. To " +
        "upload, switch to Key user or Expert mode at the top.",
    );
  });

  // Whoever is offered the spreadsheet import on the empty ref reads the ways to start.
  test("an Expert in Expert mode reads the three ways to start", async () => {
    localStorage.setItem("c4v.audience.u-dirk", "expert");
    await renderApp({ session: session({ role: "expert" }), workspace: "ref_not_found" });
    expect((await screen.findByText(/gibt es noch kein Modell/)).textContent).toBe(
      "Für diesen Stand gibt es noch kein Modell. Ein Experte kann die Architekturdateien " +
        "hochladen. So beginnen Sie: „Aus Tabelle übernehmen“ liest Ihre Systemliste aus Excel " +
        "oder CSV ein, „Hochladen“ nimmt die Architekturdateien als ZIP, und unter Architektur " +
        "→ Editor legen Sie mit „Neue Datei“ die ersten Dateien selbst an.",
    );
    expect(screen.getByRole("button", { name: "Aus Tabelle übernehmen" })).toBeTruthy();
  });

  // The import starts `main` alone: on a missing scenario it would answer `ref_not_found`.
  test("an Expert on a missing scenario reads no way to start", async () => {
    localStorage.setItem("c4v.audience.u-dirk", "expert");
    await renderApp({
      url: "/r/scenario%2Fgeloescht/landscape",
      session: session({ role: "expert" }),
      workspace: "ref_not_found",
    });
    expect(await screen.findByText("Die Version scenario/geloescht gibt es nicht.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Zu main wechseln" })).toBeTruthy();
    expect(screen.queryByText(/gibt es noch kein Modell/)).toBeNull();
    expect(screen.queryByText(/So beginnen Sie/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Hochladen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Aus Tabelle übernehmen" })).toBeNull();
  });

  test("a KeyUser reads no way to start: the catalog import is not theirs", async () => {
    localStorage.setItem("c4v.audience.u-dirk", "keyuser");
    await renderApp({
      session: session({ role: "keyuser", departments: ["org:einkauf"] }),
      workspace: "ref_not_found",
    });
    expect((await screen.findByText(/gibt es noch kein Modell/)).textContent).toBe(
      "Für diesen Stand gibt es noch kein Modell. Ein Experte kann die Architekturdateien " +
        "hochladen.",
    );
  });
});

describe("upload from the landscape", () => {
  const modelCalls = (fetchMock: Parameters<typeof apiCalls>[0]) =>
    apiCalls(fetchMock).filter((call) => call === "GET /api/v1/refs/main/model").length;
  // A small system context, where the Expert design puts "Hochladen": its few nodes are laid out
  // in a few dozen milliseconds. The company or the ERP's context in Expert mode take about half a
  // second on an idle machine, so on a busy CI runner their layout outlasted the diagram wait.
  // The diagram wait stays: the dialog starts only once nothing is laid out beside it.
  const SYSTEM_CONTEXT = "/r/main/landscape?level=L2&focus=element%3Acad";

  test("experts get the header action; a committed upload refreshes the view", async () => {
    // The workspace answers the reads; the upload routes come from the review fixtures.
    const uploads = reviewRoutes();
    const { user, fetchMock, queryClient } = await renderApp({
      url: SYSTEM_CONTEXT,
      session: session({ role: "expert" }),
      workspace: await workspace(),
      routes: (request) => (request.method === "POST" ? uploads(request) : undefined),
    });
    await viewsSettled(queryClient);
    await node("element:cad");
    const before = modelCalls(fetchMock);

    await user.click(screen.getByRole("button", { name: "Hochladen" }));
    const dialog = screen.getByRole("dialog", { name: "Dateien hochladen" });
    const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error("no file input");
    await user.upload(input, new File(["department vertrieb {}\n"], "vertrieb.c4v"));
    await user.type(within(dialog).getByLabelText("Ordner im Workspace"), "departments/vertrieb");
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    await user.click(await within(dialog).findByRole("button", { name: "Übernehmen" }));
    await within(dialog).findByRole("status");

    // The views' compiled model is keyed under the ref: the commit refetches it.
    await waitFor(() => expect(modelCalls(fetchMock)).toBe(before + 1));
  });

  test("viewers get no upload action", async () => {
    const { queryClient } = await renderApp({ url: SYSTEM_CONTEXT, workspace: await workspace() });
    await viewsSettled(queryClient);
    await node("element:cad");
    expect(screen.queryByRole("button", { name: "Hochladen" })).toBeNull();
  });
});
