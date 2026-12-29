// "Auffälligkeiten" under the landscape and "Was auffällt" under the capability map (cards
// that link to their view), the landscape's filter bar on `ViewFilters`, and "Präsentieren".
import type { Diagnostic } from "@c4visual/model";
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { capabilityInsights } from "../src/features/capabilities/insights";
import {
  filterOptions,
  filterSearch,
  isFiltered,
  parseFilterSearch,
  viewFilters,
} from "../src/features/landscape/filters";
import { parseLandscapeSearch } from "../src/features/landscape/landscape-search";
import { findingCategory, findingTarget, landscapeFindings } from "../src/features/views/findings";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { renderApp } from "./helpers";
import { viewsSettled } from "./settle";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

const OPTIONS = { audience: "management", ref: "main" } as const;

describe("Auffälligkeiten", () => {
  test("the example's cards are the Main design's four; shadow IT and manual interfaces have KPIs", async () => {
    // The example's KPI findings (C4V-KPI-001, C4V-KPI-002, C4V-KPI-008) get no card either, nor
    // do its storage and load checks (C4V-SRC-001, -003, -004, -005, -007, -009, -010, -011, -016) and its
    // missing work instructions (C4V-DOC-006).
    const { diagnostics } = await exampleCompiled();
    const { cards, hidden } = landscapeFindings(diagnostics);
    // Warnings in the diagnostics' order (by source file), then the hint.
    expect(cards.map((card) => card.code)).toEqual([
      "C4V-MD-003",
      "C4V-OT-001",
      "C4V-PR-003",
      "C4V-CAP-001",
    ]);
    expect(hidden).toBe(0);
    expect(cards.map((card) => findingCategory(card.code))).toEqual([
      "masterData",
      "ot",
      "medienbruch",
      "gap",
    ]);
    expect(landscapeFindings(diagnostics, { limit: 2 })).toMatchObject({ hidden: 2 });
  });

  test("errors come first, then warnings, then hints, each in the diagnostics' order", () => {
    const finding = (code: string, severity: Diagnostic["severity"]): Diagnostic => ({
      code: code as Diagnostic["code"],
      severity,
      params: {},
    });
    const { cards } = landscapeFindings([
      finding("C4V-CAP-001", "info"),
      finding("C4V-MD-003", "warning"),
      finding("C4V-SYN-001", "error"),
      finding("C4V-LOC-001", "warning"),
      // A KPI finding has its place in the KPI catalogue, not on the design.
      finding("C4V-KPI-001", "warning"),
      finding("C4V-PR-003", "warning"),
    ]);
    expect(cards.map((card) => card.code)).toEqual([
      "C4V-SYN-001",
      "C4V-MD-003",
      "C4V-PR-003",
      "C4V-CAP-001",
    ]);
    expect(findingCategory("C4V-SYN-001")).toBe("model");
    expect(findingCategory("C4V-PR-005")).toBe("process");
  });

  test("each card leads to the view that shows its finding", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const target = (code: string) => {
      const diagnostic = diagnostics.find((item) => item.code === code);
      if (diagnostic === undefined) throw new Error(code);
      return findingTarget(model, diagnostic, OPTIONS);
    };
    expect(target("C4V-PR-003")).toEqual({ view: "process", id: "o2c" });
    expect(target("C4V-MD-003")).toEqual({ view: "masterData", id: "kunde" });
    expect(target("C4V-OT-001")).toMatchObject({ view: "landscape", search: { level: "L2" } });
    expect(target("C4V-CAP-001")).toEqual({ view: "capabilities" });
    expect(
      findingTarget(model, { code: "C4V-SYN-001", severity: "error", params: {} }, OPTIONS),
    ).toEqual({ view: "diagnostics" });
  });
});

describe("Was auffällt", () => {
  test("the example's gap, its overlaps and the ERP's capabilities", async () => {
    const { model } = await exampleCompiled();
    const { insights, hidden } = capabilityInsights(model);
    expect(hidden).toBe(0);
    expect(insights[0]).toEqual({
      kind: "gap",
      capability: "capability:qualitaetspruefung",
      processes: [],
    });
    expect(insights.filter((insight) => insight.kind === "overlap").length).toBeGreaterThan(0);
    expect(insights.at(-1)).toMatchObject({ kind: "dependency", system: "element:erp" });
    expect(capabilityInsights(model, 0)).toMatchObject({
      insights: [{ kind: "dependency" }],
      hidden: insights.length - 1,
    });
  });
});

describe("landscape filters", () => {
  test("the URL's filters, one value each, become the request's ViewFilters", () => {
    const search = parseLandscapeSearch({
      level: "L1",
      focus: "org:vertrieb",
      site: "org:werk_a",
      department: "vertrieb",
      category: "erp",
      tag: "",
      origin: "local",
    });
    expect(search).toEqual({
      level: "L1",
      focus: "org:vertrieb",
      site: "org:werk_a",
      category: "erp",
      origin: "local",
    });
    expect(filterSearch(search)).toEqual({
      site: "org:werk_a",
      category: "erp",
      origin: "local",
    });
    expect(viewFilters(search)).toEqual({
      sites: ["org:werk_a"],
      systemCategories: ["erp"],
      origin: "local",
    });
    expect(isFiltered(search)).toBe(true);
    expect(isFiltered(parseFilterSearch({ origin: "all" }))).toBe(false);
  });

  test("the selects offer the example's sites, departments, categories and tags", async () => {
    const { model } = await exampleCompiled();
    const options = filterOptions(model);
    expect(options.sites.length).toBe(2);
    expect(options.departments).toContain("org:vertrieb");
    expect(options.categories).toContain("erp");
    expect(options.tags).toContain("geschäftskritisch");
    expect(options.local).toBe(true);
  });

  test("a filter goes into the URL and is kept by the eyebrow; reset clears it", async () => {
    const { router, user, queryClient } = await renderApp({
      url: "/r/main/landscape?level=L2&focus=element%3Acad",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    const diagram = await screen.findByRole("region", { name: "Landschaftsdiagramm" });
    await user.click(within(diagram).getByRole("button", { name: /^Filter(?: · \d+)?$/ }));
    await user.selectOptions(screen.getByLabelText("Herkunft"), "catalog");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        level: "L2",
        focus: "element:cad",
        origin: "catalog",
      }),
    );
    await viewsSettled(queryClient);
    const up = within(screen.getByRole("main")).getByRole("link", { name: "Landschaft" });
    expect(up.getAttribute("href")).toBe("/r/main/landscape?origin=catalog");
    await user.click(screen.getByRole("button", { name: "Filter zurücksetzen" }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ level: "L2", focus: "element:cad" }),
    );
    await viewsSettled(queryClient);
  });

  test("the compact button counts URL filters, Escape returns focus, and removing one chip keeps the rest of the place", async () => {
    const { user, router, queryClient } = await renderApp({
      url: "/r/main/landscape?level=L2&focus=element%3Acad&origin=catalog&site=org%3Amissing",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    const button = screen.getByRole("button", { name: "Filter · 2" });
    expect(screen.queryByRole("combobox", { name: "Herkunft" })).toBeNull();
    await user.click(button);
    const popover = screen.getByRole("dialog", { name: "Filter" });
    expect(within(popover).getByRole("combobox", { name: "Werk" })).toHaveProperty(
      "value",
      "org:missing",
    );
    expect(within(popover).getByText("Werk", { selector: "label" }).className).not.toContain(
      "sr-only",
    );
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Filter" })).toBeNull();
    expect(document.activeElement).toBe(button);
    await user.click(screen.getByRole("button", { name: "Filter entfernen: Werk: org:missing" }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        level: "L2",
        focus: "element:cad",
        origin: "catalog",
      }),
    );
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Filter · 1" }));
    expect(
      screen.getByRole("button", { name: "Filter entfernen: Herkunft: Nur Katalog" }),
    ).toBeTruthy();
  });

  test("a filter narrows the drawn landscape; reset draws all of it again", async () => {
    // Expanded (`collapsed=none`): Management's overview draws no system cards.
    const { user, queryClient } = await renderApp({
      url: "/r/main/landscape?collapsed=none",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    expect(await node("element:erp")).toBeTruthy();
    expect(await node("element:einkauf.lieferantenbewertung")).toBeTruthy();
    const diagram = screen.getByRole("region", { name: "Landschaftsdiagramm" });
    await user.click(within(diagram).getByRole("button", { name: /^Filter(?: · \d+)?$/ }));
    await user.selectOptions(screen.getByLabelText("Herkunft"), "local");
    await viewsSettled(queryClient);
    await waitFor(() => expect(drawn("element:erp")).toBe(false));
    expect(await node("element:einkauf.lieferantenbewertung")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Filter zurücksetzen" }));
    // The reset button goes with the last filter: focus returns to the trigger.
    expect(document.activeElement).toBe(within(diagram).getByRole("button", { name: "Filter" }));
    await viewsSettled(queryClient);
    expect(await node("element:erp")).toBeTruthy();
  });

  test("a filtered Management landscape draws the cards it found, not the overview", async () => {
    // Einkauf's shadow IT, without `collapsed` in the URL: the filter asks for the card.
    const { queryClient } = await renderApp({
      url: "/r/main/landscape?department=org%3Aeinkauf&origin=local",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    expect(await node("element:einkauf.lieferantenbewertung")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Alle aufklappen" })).toHaveProperty(
      "disabled",
      true,
    );
  });
});

/** The React Flow node of an element, once the view has settled (`viewsSettled`). */
async function node(key: string): Promise<HTMLElement> {
  return waitFor(() => {
    const found = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${key}"]`);
    if (found === null) throw new Error(`no node ${key}`);
    return found;
  });
}

function drawn(key: string): boolean {
  return document.querySelector(`.react-flow__node[data-id="${key}"]`) !== null;
}

describe("Präsentieren", () => {
  // jsdom has no Fullscreen API: the test adds it and takes it away again.
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
    Reflect.deleteProperty(document, "exitFullscreen");
    Reflect.deleteProperty(document, "fullscreenEnabled");
    Reflect.deleteProperty(document, "fullscreenElement");
  });

  test("shows the diagram full screen and ends it again from the floating bar", async () => {
    let shown: Element | null = null;
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => shown,
    });
    const request = vi.fn(function (this: Element) {
      shown = this;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    const exit = vi.fn(() => {
      shown = null;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    HTMLElement.prototype.requestFullscreen = request;
    document.exitFullscreen = exit;

    const { user, queryClient } = await renderApp({
      url: "/r/main/capabilities",
      workspace: await workspace(),
    });
    const findings = await screen.findByRole("region", { name: "Was auffällt" });
    expect(within(findings).getAllByRole("link").length).toBeGreaterThan(1);
    await viewsSettled(queryClient);

    await user.click(screen.getByRole("button", { name: "Präsentieren" }));
    expect(request).toHaveBeenCalledOnce();
    // The frame holds the page's header and cards, not the app's top bar.
    const frame = shown as HTMLElement | null;
    expect(frame?.dataset.presenting).toBe("true");
    expect(frame?.contains(findings)).toBe(true);
    expect(frame?.contains(screen.getByRole("heading", { level: 1 }))).toBe(true);
    expect(frame?.contains(screen.getByRole("banner"))).toBe(false);
    // Dialogs and menus open inside the presented frame, where the browser draws them.
    await user.keyboard("{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Befehlspalette" });
    expect(frame?.contains(palette)).toBe(true);
    await user.click(
      within(palette).getByRole("button", { name: "Esc – Befehlspalette schließen" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const bar = screen.getByRole("group", { name: "Präsentationsleiste" });
    await user.click(within(bar).getByRole("button", { name: "Präsentation beenden" }));
    expect(exit).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByRole("button", { name: "Präsentieren" })).toBeTruthy());
    await act(async () => {});
  });
});
