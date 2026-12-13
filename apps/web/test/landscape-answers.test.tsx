// The landscape's answers on the page: "Einfärben nach" in the diagram panel's header row
// with its URL state and legend, the interfaces behind a selected line with the catalogue links,
// and "Umfeld zeigen" in a card's sheet with "1 Schritt / 2 Schritte" and "Alle zeigen".

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { edgePairs } from "../src/features/landscape/edge-sheet";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { renderApp } from "./helpers";
import { viewsSettled } from "./settle";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

const ERP_CONTEXT = "/r/main/landscape?level=L2&focus=element%3Aerp";
/** Management aggregates the interfaces of a pair into one line (`aggregateInterfaces`). */
const CRM_ERP = "edge:interface:element:crm|element:erp";

function item(selector: string): Promise<HTMLElement> {
  return waitFor(() => {
    const found = document.querySelector<HTMLElement>(selector);
    if (found === null) throw new Error(`no ${selector}`);
    return found;
  });
}

describe("edgePairs", () => {
  const row = (name: string, from: string, to: string, bidirectional = false) =>
    ({
      interface: `interface:${name}`,
      fromSystem: from,
      toSystem: to,
      bidirectional,
    }) as Parameters<typeof edgePairs>[0][number];

  test("groups by system pair, one catalogue link per one-way direction", () => {
    const rows = [
      row("a", "element:crm", "element:erp"),
      row("b", "element:erp", "element:crm"),
      row("c", "element:cad", "element:plm", true),
      row("d", "element:erp", "element:mes"),
    ];
    const pairs = edgePairs(rows, {
      elements: ["interface:a", "interface:b", "interface:c"],
    });
    expect(pairs.map((pair) => pair.rows.map((entry) => entry.interface))).toEqual([
      ["interface:a", "interface:b"],
      ["interface:c"],
    ]);
    expect(pairs[0]?.directions).toEqual([
      { from: "element:crm", to: "element:erp" },
      { from: "element:erp", to: "element:crm" },
    ]);
    // Only `<->` interfaces: one link, which the catalogue matches both ways.
    expect(pairs[1]?.directions).toEqual([{ from: "element:cad", to: "element:plm" }]);
  });
});

describe("landscape answers", () => {
  test("a selected line lists its interfaces and links the catalogue per direction", async () => {
    const { queryClient } = await renderApp({ url: ERP_CONTEXT, workspace: await workspace() });
    await viewsSettled(queryClient);
    const line = await item(`.react-flow__edge[data-id="${CRM_ERP}"]`);
    fireEvent.click(line);
    const sheet = await screen.findByRole("complementary", {
      name: "Schnittstellen hinter dieser Linie",
    });
    const diagram = screen.getByRole("region", { name: "Landschaftsdiagramm" });
    // Beside the diagram's frame, in the element panel's look (#449).
    expect(diagram.contains(sheet)).toBe(false);
    expect(diagram.nextElementSibling).toBe(sheet);
    expect(sheet.classList.contains("sticky")).toBe(true);
    const names = [...sheet.querySelectorAll("[data-interface]")].map(
      (entry) => entry.getAttribute("data-interface") ?? "",
    );
    expect(names.sort()).toEqual(["interface:crm_erp_kunde", "interface:erp_crm_kunde"]);
    const link = within(sheet).getByRole("link", { name: "Kundenkontaktdaten" });
    expect(link.getAttribute("href")).toBe("/r/main/e/interface%3Acrm_erp_kunde");
    expect(within(sheet).getAllByText("Richtung").length).toBe(2);
    const catalogue = within(sheet)
      .getAllByRole("link", { name: /in der Schnittstellenliste zeigen/ })
      .map((entry) => decodeURIComponent(entry.getAttribute("href") ?? ""));
    expect(catalogue).toHaveLength(2);
    for (const href of catalogue) expect(href).toMatch(/^\/r\/main\/e\/interfaces\?from=.*&to=/);
    // Escape closes it and gives the focus back to the line.
    fireEvent.keyDown(within(sheet).getByRole("link", { name: "Kundenkontaktdaten" }), {
      key: "Escape",
    });
    await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull());
    expect(document.activeElement).toBe(
      document.querySelector(`.react-flow__edge[data-id="${CRM_ERP}"]`),
    );
  });

  test("Umfeld zeigen narrows to the card's neighbourhood; Alle zeigen undoes only that", async () => {
    const { router, queryClient } = await renderApp({
      url: `${ERP_CONTEXT}&colorBy=property&property=lifecycle`,
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    fireEvent.click(await item('.react-flow__node[data-id="element:crm"]'));
    const panel = await screen.findByRole("complementary", { name: /^Details: / });
    fireEvent.click(within(panel).getByRole("button", { name: "Umfeld zeigen" }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        level: "L2",
        focus: "element:erp",
        around: "element:crm",
        colorBy: "property",
        property: "lifecycle",
      }),
    );
    await viewsSettled(queryClient);
    expect(await screen.findByText(/weitere Karten? ausgeblendet/)).toBeTruthy();
    // The centre's own sheet offers no "Umfeld zeigen" again.
    expect(screen.queryByRole("button", { name: "Umfeld zeigen" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "2 Schritte" }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ steps: 2 }));
    await viewsSettled(queryClient);
    fireEvent.click(screen.getByRole("button", { name: "Alle zeigen" }));
    await waitFor(() => expect(router.state.location.search.around).toBeUndefined());
    expect(router.state.location.search).toMatchObject({ colorBy: "property" });
    expect(router.state.location.search.steps).toBeUndefined();
    await viewsSettled(queryClient);
  });

  test("a drill-down and the breadcrumb keep the colouring and drop the neighbourhood", async () => {
    const { router, queryClient } = await renderApp({
      url: `${ERP_CONTEXT}&colorBy=property&property=lifecycle&around=element%3Acrm&steps=2`,
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    // The breadcrumb's steps lead to other views: the colouring goes along, the neighbourhood not.
    const trail = within(screen.getByRole("main")).getByRole("navigation", {
      name: "Pfad in der Landschaft",
    });
    const steps = within(trail).getAllByRole("link");
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      const params = new URL(step.getAttribute("href") ?? "", "http://c4v.test").searchParams;
      expect(params.get("colorBy")).toBe("property");
      expect(params.get("property")).toBe("lifecycle");
      expect(params.has("around")).toBe(false);
      expect(params.has("steps")).toBe(false);
    }
    // A drill-down into the CRM, the centre: its own context, coloured, with every card again.
    fireEvent.doubleClick(await item('.react-flow__node[data-id="element:crm"]'));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        level: "L2",
        focus: "element:crm",
        colorBy: "property",
        property: "lifecycle",
      }),
    );
    expect(router.state.location.search.around).toBeUndefined();
    expect(router.state.location.search.steps).toBeUndefined();
    await viewsSettled(queryClient);
  });

  test("„Kontext | Module“ keeps the colouring and drops the neighbourhood", async () => {
    // A neighbourhood of the ERP's context, centred on a card the modules view does not draw.
    const { router, queryClient } = await renderApp({
      url: `${ERP_CONTEXT}&colorBy=property&property=lifecycle&around=element%3Acrm&steps=2`,
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    const level = screen.getByRole("group", { name: "Ebene" });
    fireEvent.click(within(level).getByRole("button", { name: "Module" }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        level: "L3",
        focus: "element:erp",
        parts: "functional",
        colorBy: "property",
        property: "lifecycle",
      }),
    );
    expect(router.state.location.search.around).toBeUndefined();
    expect(router.state.location.search.steps).toBeUndefined();
    await viewsSettled(queryClient);
  });

  test("Einfärben nach: the select, the legend and Standard in the URL", async () => {
    // Without `colorBy` the landscape starts coloured by Lebenszyklus.
    const { router, queryClient } = await renderApp({
      url: ERP_CONTEXT,
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    const select = await screen.findByRole("combobox", { name: "Einfärben nach" });
    expect(select).toHaveProperty("value", "property:lifecycle");
    const legend = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-legend^="landscape:"]');
      if (found === null) throw new Error("no property legend");
      return found;
    });
    expect(legend.closest("div")?.textContent).toContain("Lebenszyklus");
    fireEvent.change(select, { target: { value: "standard" } });
    // Standard is an explicit value, so a copied link reopens uncoloured.
    await waitFor(() => expect(router.state.location.search.colorBy).toBe("standard"));
    expect(router.state.location.search.property).toBeUndefined();
    expect(router.state.location.search).toMatchObject({ level: "L2", focus: "element:erp" });
    await waitFor(() => expect(document.querySelector('[data-legend^="landscape:"]')).toBeNull());
    await viewsSettled(queryClient);
  });

  test("a link with colorBy=standard reopens uncoloured", async () => {
    const { queryClient } = await renderApp({
      url: "/r/main/landscape?colorBy=standard",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    const select = await screen.findByRole("combobox", { name: "Einfärben nach" });
    expect(select).toHaveProperty("value", "standard");
    expect(document.querySelector('[data-legend^="landscape:"]')).toBeNull();
  });
});
