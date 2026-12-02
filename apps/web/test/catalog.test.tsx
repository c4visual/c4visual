// "Architektur": the catalog tree of the Expert design and its links to the element pages;
// the same tree beside the element page in Expert mode, marking a part's owner.
import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  CATALOG_GROUPS,
  catalogEntryOf,
  catalogTree,
  partCounts,
  partOwnerOf,
} from "../src/features/catalog/catalog-tree";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { currentPath, renderApp } from "./helpers";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

describe("catalog tree", () => {
  test("catalog groups by kind, departments with their own elements and local counts", async () => {
    const { model } = await exampleCompiled();
    const tree = catalogTree(model, "de");
    expect(tree.groups.map((group) => group.id)).toEqual(CATALOG_GROUPS.map((group) => group.id));
    const systems = tree.groups.find((group) => group.id === "systems")?.elements ?? [];
    expect(systems.map((element) => element.key)).toEqual(
      expect.arrayContaining(["element:erp", "element:crm"]),
    );
    // External actors have their own group right after the systems, never among them.
    expect(tree.groups.map((group) => group.id).slice(1, 3)).toEqual(["systems", "actors"]);
    expect(systems.every((element) => element.kind === "system")).toBe(true);
    const actors = tree.groups.find((group) => group.id === "actors")?.elements ?? [];
    expect(actors.map((element) => element.key)).toEqual([
      "element:kunde",
      "element:lieferant",
      "element:spediteur",
    ]);
    // Only catalog elements, no parts.
    for (const group of tree.groups) {
      for (const element of group.elements) {
        expect(element.provenance.department, element.key).toBeUndefined();
        expect(["module", "container", "component", "attributeGroup"]).not.toContain(element.kind);
      }
    }
    // Sorted by name.
    const names = systems.map((element) => element.name);
    expect(names).toEqual([...names].sort(new Intl.Collator("de").compare));

    const einkauf = tree.departments.find((entry) => entry.department.key === "org:einkauf");
    expect(einkauf?.local).toBe(2);
    expect(einkauf?.elements.map((element) => element.key)).toEqual(
      expect.arrayContaining(["element:einkauf.lieferantenbewertung"]),
    );
    expect(einkauf?.elements.map((element) => element.key)).not.toContain("org:einkauf");
    const vertrieb = tree.departments.find((entry) => entry.department.key === "org:vertrieb");
    expect(vertrieb?.local).toBe(0);
    expect(vertrieb?.elements.map((element) => element.key)).toEqual(
      expect.arrayContaining(["process:o2c", "role:vertrieb.innendienst"]),
    );
  });
});

describe("Architektur page", () => {
  test("the sidebar entry opens the catalog; Systeme is open, other groups expand", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/landscape",
      workspace: await workspace(),
    });
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    await user.click(within(nav).getByRole("link", { name: "Architektur" }));

    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Katalog");
    const tree = await screen.findByRole("complementary", { name: "Katalog" });
    const systems = within(tree).getByRole("button", { name: /Systeme/ });
    expect(systems.getAttribute("aria-expanded")).toBe("true");
    expect(within(tree).getByRole("link", { name: "ERP" }).getAttribute("href")).toBe(
      "/r/main/e/element%3Aerp",
    );
    expect(within(tree).getByRole("button", { name: /Einkauf/ }).textContent).toBe(
      "▸Einkauf · 2 lokal",
    );

    // Full accessible names: the space before the count and the "·" stays.
    expect(within(tree).getByRole("button", { name: "Einkauf · 2 lokal" })).toBeTruthy();
    const masterData = within(tree).getByRole("button", { name: /^Stammdaten \d+$/ });
    expect(masterData.getAttribute("aria-expanded")).toBe("false");
    expect(within(tree).queryByRole("link", { name: "Materialstamm" })).toBeNull();
    await user.click(masterData);
    expect(masterData.getAttribute("aria-expanded")).toBe("true");
    await user.click(within(tree).getByRole("link", { name: "Materialstamm" }));

    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/data%3Amaterial"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Materialstamm");
    expect(
      within(nav).getByRole("link", { name: "Architektur" }).getAttribute("aria-current"),
    ).toBe("page");
  });
});

describe("tree beside the element page", () => {
  test("the entry of an element: its group or department; parts count as their system", async () => {
    const { model } = await exampleCompiled();
    const tree = catalogTree(model, "de");
    expect(catalogEntryOf(tree, model, "element:erp")).toBe("systems");
    expect(catalogEntryOf(tree, model, "element:erp.pps")).toBe("systems");
    expect(catalogEntryOf(tree, model, "element:erp.app")).toBe("systems");
    expect(catalogEntryOf(tree, model, "element:kunde")).toBe("actors");
    expect(catalogEntryOf(tree, model, "data:material")).toBe("masterData");
    expect(catalogEntryOf(tree, model, "data:material.konstruktion")).toBe("masterData");
    expect(catalogEntryOf(tree, model, "org:einkauf")).toBe("org:einkauf");
    expect(catalogEntryOf(tree, model, "element:einkauf.lieferantenbewertung")).toBe("org:einkauf");
    expect(catalogEntryOf(tree, model, "process:o2c")).toBe("org:vertrieb");
    expect(catalogEntryOf(tree, model, "element:nope")).toBeUndefined();

    expect(partCounts(model, "element:erp")).toEqual([
      { kind: "module", count: 4 },
      { kind: "container", count: 2 },
    ]);
    expect(partCounts(model, "data:material").map((part) => part.kind)).toEqual(["attributeGroup"]);
    expect(partCounts(model, "element:crm")).toEqual([]);
  });

  test("Experts see the tree beside the element, marking it; other modes do not", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/e/element%3Aerp",
      workspace: await workspace(),
    });
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("ERP"));
    expect(screen.queryByRole("complementary", { name: "Katalog" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Expert" }));
    const tree = await screen.findByRole("complementary", { name: "Katalog" });
    expect(
      within(tree)
        .getByRole("button", { name: /Systeme/ })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    const erp = within(tree).getByRole("link", { name: "ERP" });
    expect(erp.getAttribute("aria-current")).toBe("page");
    // The design's look of the current row: accent-tint, accent, semibold (tokens, light and dark).
    expect(erp.className).toContain("bg-accent-tint");
    expect(erp.className).toContain("text-accent");
    expect(erp.className).toContain("font-semibold");
    expect(within(tree).getByText("Module 4 · Container 2")).toBeTruthy();
    // The headings keep the tree's 20px line, as the design's (32px and 40px high).
    for (const heading of ["Katalog", "Abteilungen"]) {
      expect(within(tree).getByText(heading).className).toContain("leading-5");
    }
    expect(within(tree).getByRole("link", { name: "CRM" }).getAttribute("aria-current")).toBeNull();
    // The details stay beside the tree.
    expect(screen.getByRole("complementary", { name: "Befunde" })).toBeTruthy();

    // Moving to another element keeps the tree and marks the new one.
    await user.click(within(tree).getByRole("link", { name: "CRM" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/element%3Acrm"));
    expect(within(tree).getByRole("link", { name: "CRM" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(within(tree).getByRole("link", { name: "ERP" }).getAttribute("aria-current")).toBeNull();
    expect(within(tree).queryByText("Module 4 · Container 2")).toBeNull();

    // An element in a closed entry opens it; open entries stay open.
    await act(() =>
      router.navigate({ to: "/r/$ref/e/$key", params: { ref: "main", key: "process:o2c" } }),
    );
    const vertrieb = within(tree).getByRole("button", { name: /Vertrieb/ });
    await waitFor(() => expect(vertrieb.getAttribute("aria-expanded")).toBe("true"));
    expect(
      within(tree).getByRole("link", { name: "Order-to-Cash" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(
      within(tree)
        .getByRole("button", { name: /Systeme/ })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(
      within(nav).getByRole("link", { name: "Architektur" }).getAttribute("aria-current"),
    ).toBe("page");
  });
});

describe("external actors in their own group", () => {
  test("an actor's page opens „Externe Akteure“ and marks the actor there", async () => {
    const { user } = await renderApp({
      url: "/r/main/e/element%3Akunde",
      workspace: await workspace(),
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kunde"),
    );
    await user.click(screen.getByRole("button", { name: "Expert" }));
    const tree = await screen.findByRole("complementary", { name: "Katalog" });
    const actors = within(tree).getByRole("button", { name: "Externe Akteure 3" });
    expect(actors.getAttribute("aria-expanded")).toBe("true");
    const list = document.getElementById(actors.getAttribute("aria-controls") ?? "");
    if (list === null) throw new Error("no list of Externe Akteure");
    const kunde = within(list).getByRole("link", { name: "Kunde" });
    expect(kunde.getAttribute("aria-current")).toBe("page");
    expect(kunde.className).toContain("bg-accent-tint");
    // „Systeme“ is not the actor's entry, so it stays closed.
    expect(
      within(tree)
        .getByRole("button", { name: /^Systeme \d+$/ })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });
});

describe("a part's owner in the tree", () => {
  test("a module, container, component or attribute group is owned by its system or object", async () => {
    const { model } = await exampleCompiled();
    expect(partOwnerOf(model, "element:erp.pps")).toBe("element:erp");
    expect(partOwnerOf(model, "element:erp.app")).toBe("element:erp");
    expect(partOwnerOf(model, "element:erp.app.api")).toBe("element:erp");
    expect(partOwnerOf(model, "data:material.konstruktion")).toBe("data:material");
    // Elements the tree lists, and unknown keys, have no owner to mark.
    expect(partOwnerOf(model, "element:erp")).toBeUndefined();
    expect(partOwnerOf(model, "data:material")).toBeUndefined();
    expect(partOwnerOf(model, "process:o2c")).toBeUndefined();
    expect(partOwnerOf(model, "element:nope")).toBeUndefined();
  });

  test("on a part's page the owner's row is marked weakly; no row is added", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/e/element%3Aerp.pps",
      workspace: await workspace(),
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "Produktionsplanung (PPS)",
      ),
    );
    await user.click(screen.getByRole("button", { name: "Expert" }));
    const tree = await screen.findByRole("complementary", { name: "Katalog" });
    const rows = () => within(tree).getAllByRole("link").length;
    const expectWeak = (name: string) => {
      const owner = within(tree).getByRole("link", { name });
      expect(owner.getAttribute("aria-current")).toBe("location");
      // Accent text at normal weight, no tint fill (tokens, light and dark).
      expect(owner.className).toContain("text-accent");
      expect(owner.className).not.toContain("font-semibold");
      expect(owner.className).not.toContain("bg-accent-tint");
      expect(within(tree).queryByText(/^Module \d/)).toBeNull();
      expect(tree.querySelector('[aria-current="page"]')).toBeNull();
    };

    // Module.
    expectWeak("ERP");
    const count = rows();
    expect(within(tree).queryByRole("link", { name: "Produktionsplanung (PPS)" })).toBeNull();

    // Container, then component: the system stays the owner.
    for (const key of ["element:erp.app", "element:erp.app.api"]) {
      await act(() => router.navigate({ to: "/r/$ref/e/$key", params: { ref: "main", key } }));
      await waitFor(() => expect(currentPath(router)).toBe(`/r/main/e/${encodeURIComponent(key)}`));
      expectWeak("ERP");
      expect(rows()).toBe(count);
    }

    // Attribute group: its object, in the opened Stammdaten group.
    await act(() =>
      router.navigate({
        to: "/r/$ref/e/$key",
        params: { ref: "main", key: "data:material.konstruktion" },
      }),
    );
    const masterData = within(tree).getByRole("button", { name: /Stammdaten/ });
    await waitFor(() => expect(masterData.getAttribute("aria-expanded")).toBe("true"));
    expectWeak("Materialstamm");
    expect(within(tree).getByRole("link", { name: "ERP" }).getAttribute("aria-current")).toBeNull();
    expect(within(tree).queryByRole("link", { name: "Konstruktionsdaten" })).toBeNull();

    // The owner's own page marks it strongly again.
    await user.click(within(tree).getByRole("link", { name: "Materialstamm" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/data%3Amaterial"));
    const material = within(tree).getByRole("link", { name: "Materialstamm" });
    expect(material.getAttribute("aria-current")).toBe("page");
    expect(material.className).toContain("bg-accent-tint");
    expect(material.className).toContain("font-semibold");
  });
});
