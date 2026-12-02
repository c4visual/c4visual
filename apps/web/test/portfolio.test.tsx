// The well-known properties in the web app (spec §5): the element panel's "Betrieb und
// Portfolio", the Architektur overview's lifecycle table and cost total, the landscape's
// Lebenszyklus and Kritikalität filters, and the date-relative findings for the viewer's day.
import { compile } from "@c4visual/engine";
import type { CompanyModel, PortfolioField } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  filterOptions,
  parseFilterSearch,
  viewFilters,
  withoutFilters,
} from "../src/features/landscape/filters";
import {
  formatCost,
  formatIsoDate,
  portfolioOptions,
  portfolioOverview,
  portfolioText,
  portfolioWord,
} from "../src/features/portfolio/portfolio";
import { localIsoDate } from "../src/features/portfolio/today";
import type { Translate } from "../src/features/views/text";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { renderApp } from "./helpers";
import { viewsSettled } from "./settle";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

/** A `t` that answers the key, so the pure rules are tested without resources. */
const keys: Translate = (key) => key;

/** Intl separates numbers and currency signs with no-break spaces. */
function plain(text: string | null | undefined): string {
  return (text ?? "").replace(/[  ]/gu, " ");
}

async function modelOf(systems: string, config = '{ "dslVersion": "0" }'): Promise<CompanyModel> {
  const { model } = await compile(
    new Map([
      ["c4visual.json", config],
      ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
      ["catalog/systems.c4v", systems],
    ]),
  );
  return model;
}

describe("plain words", () => {
  test("dates and costs in the language's format", () => {
    expect(formatIsoDate("2028-12-31", "de")).toBe("31.12.2028");
    expect(formatIsoDate("2028-01-05", "en")).toBe("5 Jan 2028");
    expect(plain(formatCost(184000, "EUR", "de", false))).toBe("184.000 €");
    expect(plain(formatCost(1250.5, "CHF", "de", true))).toBe("1.250,50 CHF");
    expect(formatCost(184000, "EUR", "en", false)).toBe("€184,000");
  });

  test("a field: the value's word, a formatted date or number, else the text as written", () => {
    const options = { t: keys, locale: "de", currency: "EUR" };
    const field = (value: PortfolioField) => plain(portfolioText(value, options));
    expect(field({ key: "lifecycle", type: "value", raw: "active", value: "active" })).toBe(
      "lifecycle.active",
    );
    expect(field({ key: "criticality", type: "value", raw: "hoch", value: "high" })).toBe(
      "criticality.high",
    );
    // The company's own scale word, an unknown value and a malformed date stay as written.
    expect(field({ key: "criticality", type: "value", raw: "hoch" })).toBe("hoch");
    expect(field({ key: "contract_end", type: "date", raw: "Ende 2028" })).toBe("Ende 2028");
    expect(
      field({ key: "contract_end", type: "date", raw: "2028-12-31", value: "2028-12-31" }),
    ).toBe("31.12.2028");
    expect(field({ key: "users", type: "integer", raw: "12500", value: "12500" })).toBe("12.500");
    expect(field({ key: "cost_per_year", type: "number", raw: "48000", value: "48000" })).toBe(
      "48.000 €",
    );
    expect(
      field({ key: "business_owner", type: "text", raw: "Leitung IT", value: "Leitung IT" }),
    ).toBe("Leitung IT");
  });

  test("the local date of a moment", () => {
    expect(localIsoDate(new Date(2026, 10, 4, 23, 59))).toBe("2026-11-04");
    expect(localIsoDate(new Date(2027, 0, 1, 0, 0))).toBe("2027-01-01");
  });
});

describe("the overview's numbers", () => {
  test("systems by lifecycle in the phases' order, other texts after, unset last; the cost sum", async () => {
    const model = await modelOf(`
system a "A" { properties { lifecycle "end_of_life" cost_per_year "1000.50" } }
system b "B" { properties { lifecycle "active" cost_per_year "2000" } }
system c "C" { properties { lifecycle "active" cost_per_year "viel" } }
system d "D" { properties { lifecycle "im Aufbau" } }
system e "E" { }
`);
    expect(portfolioOverview(model)).toEqual({
      systems: 5,
      lifecycle: [
        { value: "active", count: 2 },
        { value: "end_of_life", count: 1 },
        { value: "im Aufbau", count: 1 },
        { count: 1 },
      ],
      cost: { total: 3000.5, set: 2, decimals: true },
    });
    expect(portfolioOptions(model, "lifecycle")).toEqual(["active", "end_of_life", "im Aufbau"]);
    expect(portfolioWord(keys, model, "lifecycle", "active")).toBe("lifecycle.active");
    expect(portfolioWord(keys, model, "lifecycle", "im Aufbau")).toBe("im Aufbau");
  });

  test("off for a workspace whose systems set neither a lifecycle nor a cost", async () => {
    const model = await modelOf('system a "A" { properties { gdpr "ja" hosting "saas" } }\n');
    expect(portfolioOverview(model)).toBeUndefined();
    expect(portfolioOptions(model, "lifecycle")).toEqual([]);
  });

  test("the example: ten cataloged systems, nine with a cost", async () => {
    const { model } = await exampleCompiled();
    expect(portfolioOverview(model)).toEqual({
      systems: 10,
      lifecycle: [
        { value: "planned", count: 1 },
        { value: "active", count: 8 },
        { value: "phase_out", count: 1 },
      ],
      cost: { total: 292300, set: 9, decimals: false },
    });
  });
});

describe("element page", () => {
  test("Betrieb und Portfolio: labelled fields in plain words, before the free properties", async () => {
    await renderApp({ url: "/r/main/e/element%3Aerp", workspace: await workspace() });
    const section = await screen.findByRole("region", { name: "Betrieb und Portfolio" });
    const rows = [...section.querySelectorAll("[data-property]")].map((row) =>
      plain(`${row.querySelector("dt")?.textContent}: ${row.querySelector("dd")?.textContent}`),
    );
    expect(rows).toEqual([
      "Lebenszyklus: Aktiv",
      // The catalog declares its own scale of criticality: the company's word.
      "Kritikalität: hoch",
      "Hosting: Im eigenen Haus (On-Premises)",
      "Fachlich verantwortlich: Leitung Auftragsabwicklung",
      "IT-verantwortlich: IT-Anwendungsbetreuung",
      "Herstellersupport bis: 31.12.2032",
      "Vertragsende: 31.12.2030",
      "Kündigungsfrist (Monate): 12",
      "Kosten pro Jahr: 121.000 €",
      "Nutzerzahl: 170",
      "Strategie: Ausbauen",
    ]);
    // The keys are not listed a second time as free properties.
    expect(screen.queryByText("lifecycle")).toBeNull();
    expect(screen.queryByText("contract_end")).toBeNull();
    // On the reference day nothing is due.
    const findings = screen.getByRole("complementary", { name: "Befunde" });
    expect(findings.querySelector('[data-code^="C4V-VAL-00"]')).toBeNull();
  });

  test("English words and formats", async () => {
    await renderApp({
      url: "/r/main/e/element%3Awms",
      locale: "en",
      workspace: await workspace(),
    });
    const section = await screen.findByRole("region", { name: "Operations and portfolio" });
    const text = plain(section.textContent);
    expect(text).toContain("LifecyclePhasing out");
    expect(text).toContain("Phase ends on31 Dec 2029");
    expect(text).toContain("Cost per year€16,200");
    expect(text).toContain("StrategyMigrate");
  });

  test("an element without well-known properties has no such section", async () => {
    await renderApp({ url: "/r/main/e/org%3Aeinkauf", workspace: await workspace() });
    await screen.findByRole("complementary", { name: "Befunde" });
    expect(screen.queryByRole("region", { name: "Betrieb und Portfolio" })).toBeNull();
  });

  test("the findings include the date-relative ones for the viewer's day", async () => {
    await renderApp({
      url: "/r/main/e/element%3Awms",
      today: "2030-01-15",
      workspace: await workspace(),
    });
    const findings = await screen.findByRole("complementary", { name: "Befunde" });
    await waitFor(() =>
      expect(findings.querySelector('[data-code="C4V-VAL-008"]')?.textContent).toContain(
        "Der Herstellersupport für das System „Lagerverwaltung (LVS)“ endete am 2029-12-31, aber Prozesse nutzen es noch.",
      ),
    );
  });
});

describe("Architektur overview", () => {
  test("Systeme nach Lebenszyklus, the cost total and how many systems state one", async () => {
    await renderApp({ url: "/r/main/e", workspace: await workspace() });
    const section = await screen.findByRole("region", { name: "Betrieb und Portfolio" });
    const table = within(section).getByRole("table", { name: "Systeme nach Lebenszyklus" });
    const rows = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => [...row.querySelectorAll("th, td")].map((cell) => cell.textContent));
    expect(rows).toEqual([
      ["Geplant", "1"],
      ["Aktiv", "8"],
      ["Auslaufend", "1"],
    ]);
    // A phase opens the landscape filtered by it.
    expect(within(table).getByRole("link", { name: "Auslaufend" }).getAttribute("href")).toBe(
      "/r/main/landscape?lifecycle=phase_out",
    );
    const text = plain(section.textContent);
    expect(text).toContain("Kosten pro Jahr292.300 €");
    expect(text).toContain("9 von 10 Systemen mit Angabe");
    // Nothing is due on the reference day.
    expect(text).not.toContain("Hinweise zu Terminen");
  });

  test("the date hints of the viewer's day, each opening its element", async () => {
    await renderApp({ url: "/r/main/e", today: "2030-01-15", workspace: await workspace() });
    const section = await screen.findByRole("region", { name: "Betrieb und Portfolio" });
    expect(section.textContent).toContain("Hinweise zu Terminen");
    const hints = [...section.querySelectorAll("li[data-code]")].map(
      (item) =>
        `${item.getAttribute("data-code")} ${item.querySelector("a")?.getAttribute("href")}`,
    );
    expect(hints.sort()).toEqual([
      "C4V-VAL-008 /r/main/e/element%3Awms",
      "C4V-VAL-009 /r/main/e/element%3Adms",
      "C4V-VAL-009 /r/main/e/element%3Aerp",
    ]);
    expect(section.textContent).toContain(
      "Der Vertrag für „ERP“ endet am 2030-12-31 und liegt damit innerhalb der Kündigungsfrist (Monate: 12).",
    );
  });
});

describe("landscape filters", () => {
  test("lifecycle and criticality in the URL become the request's filters", () => {
    const search = parseFilterSearch({ lifecycle: "phase_out", criticality: "hoch", tag: "" });
    expect(search).toEqual({ lifecycle: "phase_out", criticality: "hoch" });
    expect(viewFilters(search)).toEqual({ lifecycles: ["phase_out"], criticalities: ["hoch"] });
    expect(parseFilterSearch({ lifecycle: 3, criticality: "" })).toEqual({});
  });

  test("the selects offer the example's phases in order and the scale's words", async () => {
    const { model } = await exampleCompiled();
    const options = filterOptions(model);
    expect(options.lifecycles).toEqual(["planned", "active", "phase_out"]);
    expect(options.criticalities).toEqual(["niedrig", "mittel", "hoch"]);
  });

  test("Lebenszyklus narrows the drawn systems and goes into the URL", async () => {
    // Expanded (`collapsed=none`): Management's overview draws no system cards.
    const { user, router, queryClient } = await renderApp({
      url: "/r/main/landscape?collapsed=none",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    const diagram = screen.getByRole("region", { name: "Landschaftsdiagramm" });
    await user.click(within(diagram).getByRole("button", { name: /^Filter(?: · \d+)?$/ }));
    const lifecycle = screen.getByLabelText("Lebenszyklus");
    expect([...lifecycle.querySelectorAll("option")].map((option) => option.textContent)).toEqual([
      "Alle Lebenszyklen",
      "Geplant",
      "Aktiv",
      "Auslaufend",
    ]);
    expect(
      [...screen.getByLabelText("Kritikalität").querySelectorAll("option")].map(
        (option) => option.textContent,
      ),
    ).toEqual(["Alle Kritikalitäten", "niedrig", "mittel", "hoch"]);
    await user.selectOptions(lifecycle, "phase_out");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ collapsed: "none", lifecycle: "phase_out" }),
    );
    await viewsSettled(queryClient);
    const drawn = (key: string) =>
      document.querySelector(`.react-flow__node[data-id="${key}"]`) !== null;
    await waitFor(() => expect(drawn("element:erp")).toBe(false));
    expect(drawn("element:wms")).toBe(true);

    // "Alle Lebenszyklen" clears the filter: the param leaves the URL, the ERP is drawn again.
    await user.selectOptions(screen.getByLabelText("Lebenszyklus"), "Alle Lebenszyklen");
    await waitFor(() => expect(router.state.location.search).toEqual({ collapsed: "none" }));
    await viewsSettled(queryClient);
    await waitFor(() => expect(drawn("element:erp")).toBe(true));
  });

  test("„Filter zurücksetzen“ clears Lebenszyklus and Kritikalität too", async () => {
    const { user, router, queryClient } = await renderApp({
      url: "/r/main/landscape?lifecycle=active&criticality=hoch&grouping=site",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    const diagram = screen.getByRole("region", { name: "Landschaftsdiagramm" });
    await user.click(within(diagram).getByRole("button", { name: /^Filter(?: · \d+)?$/ }));
    expect(router.state.location.search).toEqual({
      lifecycle: "active",
      criticality: "hoch",
      grouping: "site",
    });
    await user.click(screen.getByRole("button", { name: "Filter zurücksetzen" }));
    // The filters go, the rest of the place stays.
    await waitFor(() => expect(router.state.location.search).toEqual({ grouping: "site" }));
    expect(screen.queryByRole("button", { name: "Filter zurücksetzen" })).toBeNull();
  });

  test("a filter change replaces every filter param and keeps the rest of the search", () => {
    const search = {
      grouping: "site",
      site: "org:werk_a",
      lifecycle: "active",
      criticality: "hoch",
    } as const;
    expect(withoutFilters(search)).toEqual({ grouping: "site" });
  });
});
