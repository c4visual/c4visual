// "Überblick" on "Architektur": before an element is chosen, the right column shows what
// the catalog holds and what needs attention.
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { catalogOverview, LOCAL_REVIEW_CODE } from "../src/features/catalog/catalog-overview";
import { catalogTree } from "../src/features/catalog/catalog-tree";
import { countSeverities } from "../src/features/diagnostics/render";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { currentPath, renderApp } from "./helpers";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

const GROUP_NAMES_DE = {
  organisation: "Organisation",
  systems: "Systeme",
  actors: "Externe Akteure",
  masterData: "Stammdaten",
  transactionData: "Bewegungsdaten",
  interfaces: "Schnittstellen",
  capabilities: "Fähigkeiten",
  shopfloor: "Shopfloor",
} as const;

describe("catalog overview data", () => {
  test("the tree's counts, findings per severity and the local elements to review", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const tree = catalogTree(model, "de");
    const overview = catalogOverview(tree, model, diagnostics, "de");

    expect(overview.groups).toEqual(
      tree.groups.map((group) => ({ id: group.id, count: group.elements.length })),
    );
    expect(overview.groups.find((group) => group.id === "systems")?.count).toBeGreaterThan(0);
    expect(overview.departments.map((entry) => entry.department.key)).toEqual(
      tree.departments.map((entry) => entry.department.key),
    );
    const einkauf = tree.departments.find((entry) => entry.department.key === "org:einkauf");
    expect(
      overview.departments.find((entry) => entry.department.key === "org:einkauf"),
    ).toMatchObject({ count: einkauf?.elements.length, local: 2 });
    expect(overview.severities).toEqual(countSeverities(diagnostics));

    // Every C4V-LOC-001 target once, by department name, then name.
    const targets = new Set(
      diagnostics.filter((item) => item.code === LOCAL_REVIEW_CODE).map((item) => item.target),
    );
    expect(overview.review.map((item) => item.element.key).sort()).toEqual([...targets].sort());
    expect(overview.review.map((item) => [item.department?.key, item.element.key])).toEqual(
      expect.arrayContaining([
        ["org:einkauf", "element:einkauf.lieferantenbewertung"],
        ["org:einkauf", "interface:einkauf.erp_bewertung"],
        ["org:produktion", "element:produktion.schichtplan"],
      ]),
    );
    const names = overview.review.map((item) => `${item.department?.name} ${item.element.name}`);
    expect(names).toEqual([...names].sort(new Intl.Collator("de").compare));
  });

  test("a field of a local object is no entry of its own and no extra local element", async () => {
    const { model } = await exampleCompiled();
    const before = catalogTree(model, "de").departments.find(
      (entry) => entry.department.key === "org:einkauf",
    );
    const object = before?.elements.find(
      (element) => element.key === "element:einkauf.lieferantenbewertung",
    );
    if (before === undefined || object === undefined) throw new Error("no local object");
    const field = {
      kind: "field",
      key: "field:lieferantenbewertung.note",
      id: "note",
      name: "Note",
      tags: [],
      properties: {},
      parent: object.key,
      provenance: { ...object.provenance },
    };
    const withField = {
      ...model,
      elements: { ...model.elements, [field.key]: field },
    } as unknown as typeof model;
    const after = catalogTree(withField, "de").departments.find(
      (entry) => entry.department.key === "org:einkauf",
    );
    expect(after?.elements.map((element) => element.key)).toEqual(
      before.elements.map((element) => element.key),
    );
    expect(after?.local).toBe(before.local);
  });

  test("without findings: every severity at zero, nothing to review", async () => {
    const { model } = await exampleCompiled();
    const overview = catalogOverview(catalogTree(model, "de"), model, [], "de");
    expect(overview.severities).toEqual({ error: 0, warning: 0, info: 0 });
    expect(overview.review).toEqual([]);
  });
});

describe("Überblick panel", () => {
  test("hint, counts that reveal the tree's entries, findings and local elements", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const tree = catalogTree(model, "de");
    const { user, router } = await renderApp({ url: "/r/main/e", workspace: await workspace() });
    const panel = await screen.findByRole("region", { name: "Überblick" });
    expect(within(panel).getByRole("heading", { level: 2 }).textContent).toBe("Überblick");
    // The former hint is one line in the panel.
    expect(
      within(panel).getByText(
        "Wählen Sie ein Element im Katalog: Details, Nutzung und Befunde öffnen sich als eigene Seite.",
      ),
    ).toBeTruthy();

    // Every catalog group with the tree's count, in the tree's count style.
    const catalog = within(panel).getByRole("region", { name: "Katalog" });
    expect(
      within(catalog)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(tree.groups.map((group) => `${GROUP_NAMES_DE[group.id]} ${group.elements.length}`));
    const masterDataCount = tree.groups.find((group) => group.id === "masterData")?.elements.length;
    // The full accessible name, with the space before the count.
    const masterData = within(catalog).getByRole("button", {
      name: `Stammdaten ${masterDataCount}`,
    });
    const count = masterData.querySelector(".text-text-muted");
    expect(count?.textContent).toBe(`${masterDataCount}`);
    expect(count?.className).toContain("font-normal");

    // A group reveals its entry in the tree: it opens and takes the focus.
    const aside = screen.getByRole("complementary", { name: "Katalog" });
    const treeMasterData = within(aside).getByRole("button", {
      name: `Stammdaten ${masterDataCount}`,
    });
    expect(treeMasterData.getAttribute("aria-expanded")).toBe("false");
    await user.click(masterData);
    expect(treeMasterData.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(treeMasterData);
    expect(within(aside).getByRole("link", { name: "Materialstamm" })).toBeTruthy();
    // Closed in the tree, the same count opens it again.
    await user.click(treeMasterData);
    expect(treeMasterData.getAttribute("aria-expanded")).toBe("false");
    await user.click(masterData);
    expect(treeMasterData.getAttribute("aria-expanded")).toBe("true");
    // Systeme, open from the start, stays open.
    expect(
      within(aside)
        .getByRole("button", { name: /Systeme/ })
        .getAttribute("aria-expanded"),
    ).toBe("true");

    // Departments with their count and local count; each reveals its entry too.
    const departments = within(panel).getByRole("region", { name: "Abteilungen" });
    const einkaufCount = tree.departments.find((entry) => entry.department.key === "org:einkauf")
      ?.elements.length;
    const einkauf = within(departments).getByRole("button", {
      name: `Einkauf ${einkaufCount} · 2 lokal`,
    });
    expect(einkauf.textContent).toBe(`Einkauf ${einkaufCount} · 2 lokal`);
    await user.click(einkauf);
    const treeEinkauf = within(aside).getByRole("button", { name: /Einkauf/ });
    expect(treeEinkauf.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(treeEinkauf);

    // Open findings by severity, each chip opening Diagnosen filtered by it.
    const counts = countSeverities(diagnostics);
    const findings = within(panel).getByRole("region", { name: "Offene Befunde" });
    const chips = within(findings).getAllByRole("link");
    expect(chips.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      [`${counts.error} Fehler`, "/r/main/diagnostics?severity=error"],
      [`${counts.warning} Warnungen`, "/r/main/diagnostics?severity=warning"],
      [`${counts.info} Hinweise`, "/r/main/diagnostics?severity=info"],
    ]);
    expect(
      chips.map((link) => link.querySelector("[data-tone]")?.getAttribute("data-tone")),
    ).toEqual([counts.error === 0 ? "ok" : "error", "warning", "info"]);

    // The local elements to review link to their element pages; no DSL paths outside Expert mode.
    const review = within(panel).getByRole("region", { name: /^Zu prüfen · \d+$/ });
    const links = within(review).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(
      expect.arrayContaining([
        "Lieferantenbewertung.xlsx · Einkauf",
        "Schichtplan.xlsx · Produktion",
      ]),
    );
    const excel = within(review).getByRole("link", {
      name: "Lieferantenbewertung.xlsx · Einkauf",
    });
    expect(excel.getAttribute("href")).toBe("/r/main/e/element%3Aeinkauf.lieferantenbewertung");
    expect(within(panel).queryByText("einkauf.lieferantenbewertung")).toBeNull();
    // The heading leads to the tab Lokale Elemente of "Prüfung", where the actions are.
    const heading = within(review).getByRole("heading", { level: 3 });
    expect(within(heading).getByRole("link").getAttribute("href")).toBe("/r/main/review/local");

    await user.click(within(findings).getByRole("link", { name: /Warnungen/ }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/diagnostics"));
    expect(router.state.location.search).toEqual({ severity: "warning" });
  });

  test("English texts; Experts see DSL paths in Plex Mono", async () => {
    const { user } = await renderApp({
      url: "/r/main/e",
      workspace: await workspace(),
      locale: "en",
    });
    const panel = await screen.findByRole("region", { name: "Overview" });
    expect(
      within(panel).getByText(
        "Pick an element in the catalog: its details, usage and findings open as a page of their own.",
      ),
    ).toBeTruthy();
    expect(within(panel).getByRole("region", { name: "Catalog" })).toBeTruthy();
    const departments = within(panel).getByRole("region", { name: "Departments" });
    expect(
      within(departments).getByRole("button", { name: /^Einkauf \d+ · 2 local$/ }),
    ).toBeTruthy();
    expect(within(panel).getByRole("region", { name: "Open findings" })).toBeTruthy();
    const review = within(panel).getByRole("region", { name: /^To review · \d+$/ });
    expect(within(review).queryByText("einkauf.lieferantenbewertung")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Expert" }));
    const path = await within(review).findByText("einkauf.lieferantenbewertung");
    expect(path.className).toContain("font-mono");
    expect(within(review).getByText("produktion.schichtplan")).toBeTruthy();
    expect(within(departments).getByText("einkauf").className).toContain("font-mono");
    // The DSL path is a word of the row's name, not glued to the count.
    expect(
      within(departments).getByRole("button", { name: /^Einkauf \d+ · 2 local einkauf$/ }),
    ).toBeTruthy();
    expect(
      within(review).getByRole("link", {
        name: "Lieferantenbewertung.xlsx · Einkauf einkauf.lieferantenbewertung",
      }),
    ).toBeTruthy();
  });
});
