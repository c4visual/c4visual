// "Stammdaten": the tabs „Datenhoheit | Bewegungsdaten“ (each its own route,
// Bewegungsdaten not in Management mode), „Felder“ per attribute group on the object page with
// „Attribute in Felder umwandeln“ for Experts, the Bewegungsdaten tab and a record's page, on the
// golden example: Kundenstamm's fields, the Ausgangsrechnung with its line and the Lagerbestand
// snapshot. The object page's map lays out in the background: its tests wait for it at the end
// (`viewsSettled`), so the layout does not run on into the next test.

import type {
  CommitEditsRequest,
  CommitEditsResponse,
  EditPreview,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { elementsOfKind, semanticModel } from "@c4visual/model";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import { transactionRows } from "../src/features/masterdata/transactions";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { type ApiRequest, currentPath, json, renderApp, session } from "./helpers";
import { NEW_COMMIT } from "./review-fixtures";
import { previewSettled, viewsSettled } from "./settle";

const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const EXPERT = session({ role: "expert" });

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

/**
 * The example plus master data `matrix` and transaction data `transactions`, the tabs' former
 * segments; compiled while the file loads, so no test spends its timeout on it.
 */
const collidingWorkspace = (async () => {
  const files = new Map(EXAMPLE_FILES);
  files.set(
    "catalog/masterdata.c4v",
    `${files.get("catalog/masterdata.c4v") ?? ""}
masterData matrix "Matrixstamm" {
  leading erp
  maintainedBy einkauf
}

transactionData transactions "Buchungsjournal" {
  origin erp
}
`,
  );
  return { result: await compile(files), files, commit: EXAMPLE_COMMIT };
})();

function cells(row: Element | null): string[] {
  if (row === null) throw new Error("no row");
  return [...row.querySelectorAll("td")].map((cell) => cell.textContent ?? "");
}

/** The definition list of a record page as [name, value] pairs. */
function facts(): [string, string][] {
  return [...document.querySelectorAll("[data-fact]")].map((fact) => [
    fact.getAttribute("data-fact") ?? "",
    fact.querySelector("dd")?.textContent ?? "",
  ]);
}

describe("the tabs of Stammdaten", () => {
  test("Datenhoheit | Bewegungsdaten | Datenmodell in KeyUser mode, each its own route", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/masterdata/data-ownership",
      session: KEYUSER,
      workspace: await workspace(),
    });
    const tabs = screen.getByRole("group", { name: "Stammdaten" });
    expect(
      within(tabs)
        .getAllByRole("button")
        .map((tab) => [tab.textContent, tab.getAttribute("aria-pressed")]),
    ).toEqual([
      ["Datenhoheit", "true"],
      ["Bewegungsdaten", "false"],
      ["Datenmodell", "false"],
    ]);
    await user.click(within(tabs).getByRole("button", { name: "Bewegungsdaten" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/masterdata/transaction-data"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Bewegungsdaten");
    expect(
      within(screen.getByRole("navigation", { name: "Hauptnavigation" }))
        .getByRole("link", { name: "Stammdaten" })
        .getAttribute("aria-current"),
    ).toBe("page");
    await user.click(
      within(screen.getByRole("group", { name: "Stammdaten" })).getByRole("button", {
        name: "Datenhoheit",
      }),
    );
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/masterdata/data-ownership"));
  });

  test("the palette lists Bewegungsdaten after Stammdaten in KeyUser mode", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/landscape",
      session: KEYUSER,
      workspace: await workspace(),
    });
    await user.keyboard("{Control>}k{/Control}");
    const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
    const names = within(dialog)
      .getAllByRole("option")
      .map((option) => option.textContent ?? "");
    const masterData = names.findIndex((name) => name.startsWith("Datenhoheitsmatrix"));
    expect(names[masterData + 1]).toMatch(/^Bewegungsdaten/);
    await user.click(within(dialog).getByRole("option", { name: /^Bewegungsdaten/ }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/masterdata/transaction-data"));
  });

  test("Management mode shows no tabs and no palette entry", async () => {
    const { user } = await renderApp({
      url: "/r/main/masterdata/data-ownership",
      workspace: await workspace(),
    });
    await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    expect(screen.queryByRole("group", { name: "Stammdaten" })).toBeNull();
    await user.keyboard("{Control>}k{/Control}");
    const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
    expect(within(dialog).queryByRole("option", { name: /^Bewegungsdaten/ })).toBeNull();
  });
});

// The tabs' segments hold a hyphen, so a data id `matrix` or `transactions`, the tabs'
// former segments, has its page; without such data the former addresses send to the tabs.
describe("the tabs' addresses and the pages of data ids", () => {
  test("master data matrix and transaction data transactions open their pages", async () => {
    const { router, queryClient } = await renderApp({
      url: "/r/main/masterdata/transactions",
      session: KEYUSER,
      workspace: await collidingWorkspace,
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Buchungsjournal" })).toBeTruthy();
    expect(currentPath(router)).toBe("/r/main/masterdata/transactions");

    await router.navigate({ to: "/r/$ref/masterdata/$id", params: { ref: "main", id: "matrix" } });
    expect(await screen.findByRole("heading", { level: 1, name: "Matrixstamm" })).toBeTruthy();
    expect(currentPath(router)).toBe("/r/main/masterdata/matrix");
    await viewsSettled(queryClient);
  });

  test("beside them both tabs open and list them", async () => {
    const { router } = await renderApp({
      url: "/r/main/masterdata/data-ownership",
      session: KEYUSER,
      workspace: await collidingWorkspace,
    });
    const matrix = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    // A column per object (fewer objects than systems).
    expect(matrix.querySelector('th[data-column="data:matrix"]')).not.toBeNull();

    await router.navigate({ to: "/r/$ref/masterdata/transaction-data", params: { ref: "main" } });
    const table = await screen.findByRole("table", { name: "Bewegungsdaten" });
    const row = table.querySelector('tr[data-transaction="data:transactions"]');
    expect(
      within(row as HTMLElement).getByRole("link", { name: "Buchungsjournal" }),
    ).toHaveProperty("pathname", "/r/main/masterdata/transactions");
  });

  test("the former tab addresses send to the tabs, the matrix's filters kept", async () => {
    const { router } = await renderApp({
      url: "/r/main/masterdata/matrix?q=materialstamm&leadingOnly=true",
      session: KEYUSER,
      workspace: await workspace(),
    });
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/masterdata/data-ownership"));
    expect(router.state.location.search).toEqual({ q: "materialstamm", leadingOnly: true });
    await screen.findByRole("region", { name: "Datenhoheitsmatrix" });

    await router.navigate({
      to: "/r/$ref/masterdata/$id",
      params: { ref: "main", id: "transactions" },
    });
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/masterdata/transaction-data"));
    expect(router.state.location.searchStr).toBe("");
    expect(await screen.findByRole("table", { name: "Bewegungsdaten" })).toBeTruthy();
  });
});

describe("the Bewegungsdaten tab", () => {
  test("rows follow the derived business model, by name", async () => {
    const { model } = await compiledExample();
    const rows = transactionRows(model, semanticModel(model), new Intl.Collator("de").compare);
    expect(rows.map((row) => row.data)).toEqual(
      [...elementsOfKind(model, "transactionData")]
        .sort((a, b) => new Intl.Collator("de").compare(a.name, b.name))
        .map((element) => element.key),
    );
    const line = rows.find((row) => row.data === "data:rechnungsposition");
    // A line is created with its header: its origin is the Ausgangsrechnung's.
    expect(line).toMatchObject({
      origin: "element:erp",
      grain: "Eine Zeile je Rechnungsposition",
      header: "data:rechnung",
      fields: 5,
    });
    expect(rows.find((row) => row.data === "data:rechnung")?.lines).toEqual([
      "data:rechnungsposition",
    ]);
    expect(rows.find((row) => row.data === "data:lagerbestand")).toMatchObject({
      snapshot: "periodic",
      measures: ["measure:bestandsmenge"],
    });
  });

  test("Bewegungsdaten · Ursprung · Körnung · Kopf · Felder · Kennzahlen · Stichtag", async () => {
    await renderApp({
      url: "/r/main/masterdata/transaction-data",
      session: KEYUSER,
      workspace: await workspace(),
    });
    const table = await screen.findByRole("table", { name: "Bewegungsdaten" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((head) => head.textContent),
    ).toEqual([
      "Bewegungsdaten",
      "Ursprung",
      "Körnung",
      "Kopf",
      "Felder",
      "Kennzahlen",
      "Stichtag",
    ]);
    const line = table.querySelector('tr[data-transaction="data:rechnungsposition"]');
    expect(cells(line).slice(0, 5)).toEqual([
      "Rechnungsposition",
      "ERP",
      "Eine Zeile je Rechnungsposition",
      "Ausgangsrechnung",
      "5",
    ]);
    expect(
      within(line as HTMLElement).getByRole("link", { name: "Rechnungsposition" }),
    ).toHaveProperty("pathname", "/r/main/masterdata/rechnungsposition");
    expect(cells(table.querySelector('tr[data-transaction="data:lagerbestand"]'))).toEqual([
      "Lagerbestand",
      "",
      "Bestand je Material und Monatsende",
      "",
      "3",
      "Lagerbestand",
      "Stichtag (je Periode)",
    ]);
    // A record without fields keeps its origin, the rest stays empty.
    expect(cells(table.querySelector('tr[data-transaction="data:angebot"]'))).toEqual([
      "Angebot",
      "CRM",
      "",
      "",
      "",
      "",
      "",
    ]);
  });

  test("Experts also see the DSL path and the source; English", async () => {
    await renderApp({
      url: "/r/main/masterdata/transaction-data",
      session: EXPERT,
      workspace: await workspace(),
      locale: "en",
    });
    const table = await screen.findByRole("table", { name: "Transaction data" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((head) => head.textContent),
    ).toEqual([
      "Transaction data",
      "Origin",
      "Grain",
      "Header",
      "Fields",
      "KPIs",
      "Snapshot",
      "DSL path",
      "Source",
    ]);
    expect(cells(table.querySelector('tr[data-transaction="data:lagerbestand"]'))[6]).toBe(
      "Periodic snapshot",
    );
    expect(cells(table.querySelector('tr[data-transaction="data:rechnung"]'))[7]).toBe("rechnung");
  });
});

describe("a record's page", () => {
  test("a line: origin, grain, header, KPIs, no snapshot, and its fields", async () => {
    await renderApp({
      url: "/r/main/masterdata/rechnungsposition",
      session: KEYUSER,
      workspace: await workspace(),
    });
    await screen.findByRole("heading", { level: 1, name: "Rechnungsposition" });
    expect(
      within(screen.getByRole("group", { name: "Stammdaten" }))
        .getByRole("button", { name: "Bewegungsdaten" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    await screen.findByRole("region", { name: "Felder" });
    const modelLink = screen.getByRole("link", { name: "Im Datenmodell zeigen" });
    expect(modelLink.getAttribute("data-slot")).toBe("button");
    expect(modelLink.querySelector("svg.lucide-database")).not.toBeNull();
    expect(Object.fromEntries(facts())).toMatchObject({
      origin: "ERP",
      grain: "Eine Zeile je Rechnungsposition",
      header: "Ausgangsrechnung",
      snapshot: "kein Stichtag (einzelne Vorgänge)",
    });
    const header = document.querySelector('[data-fact="header"] a');
    expect(header?.getAttribute("href")).toBe("/r/main/masterdata/rechnung");
    const fields = screen.getByRole("table", { name: "Felder" });
    expect(
      [...fields.querySelectorAll("tr[data-field]")].map((row) => row.getAttribute("data-field")),
    ).toEqual([
      "field:rechnungsposition.position",
      "field:rechnungsposition.material",
      "field:rechnungsposition.menge",
      "field:rechnungsposition.mengeneinheit",
      "field:rechnungsposition.nettowert",
    ]);
    expect(
      cells(fields.querySelector('tr[data-field="field:rechnungsposition.position"]')),
    ).toEqual(["Position", "", "ja", "", "ERP", "", ""]);
    const material = fields.querySelector('tr[data-field="field:rechnungsposition.material"]');
    expect(
      within(material as HTMLElement)
        .getByRole("link", { name: "Materialstamm" })
        .getAttribute("href"),
    ).toBe("/r/main/masterdata/material");
    // No DSL path outside Expert mode.
    expect(screen.queryByText("data:rechnungsposition")).toBeNull();
  });

  test("a header: its other names, its lines; a snapshot; the Expert's key", async () => {
    await renderApp({
      url: "/r/main/masterdata/rechnung",
      session: EXPERT,
      workspace: await workspace(),
    });
    await screen.findByRole("region", { name: "Felder" });
    expect(document.querySelector("[data-record-facts]")?.textContent).toBe("auch: Faktura");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Ausgangsrechnung · data:rechnung",
    );
    expect(Object.fromEntries(facts())).toMatchObject({
      grain: "Eine Ausgangsrechnung",
      lines: "Rechnungsposition",
    });
    expect(screen.getByRole("complementary", { name: "Befunde" })).toBeTruthy();
    cleanup();

    await renderApp({
      url: "/r/main/masterdata/lagerbestand",
      session: KEYUSER,
      workspace: await workspace(),
    });
    await screen.findByRole("region", { name: "Felder" });
    expect(Object.fromEntries(facts())).toMatchObject({
      origin: "nicht angegeben",
      snapshot: "Stichtag (je Periode)",
      measures: "Lagerbestand",
    });
  });
});

describe("Felder on the object page", () => {
  test("each group's fields with type, key, reference, code list and meaning; attributes without fields", async () => {
    const { user, queryClient } = await renderApp({
      url: "/r/main/masterdata/kunde",
      session: KEYUSER,
      workspace: await workspace(),
    });
    const panel = await screen.findByRole("region", { name: "Felder" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kundenstamm");
    expect(
      within(screen.getByRole("group", { name: "Stammdaten" }))
        .getByRole("button", { name: "Datenhoheit" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    const contact = within(panel).getByRole("region", { name: "Kontakt- und Vertriebsdaten" });
    const table = within(contact).getByRole("table", { name: "Kontakt- und Vertriebsdaten" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((head) => head.textContent),
    ).toEqual(["Feld", "Typ", "Schlüssel", "Verweis auf", "Gespeichert in", "Werte", "Bedeutung"]);
    expect(cells(table.querySelector('tr[data-field="field:kunde.nummer"]'))).toEqual([
      "Kundennummer",
      "Text",
      "ja",
      "",
      "ERP",
      "",
      "Eindeutige Nummer des Kunden, vom CRM vergeben.",
    ]);
    // The code list opens as „code – label“, one per line.
    const branche = table.querySelector('tr[data-field="field:kunde.branche"]') as HTMLElement;
    const values = within(branche).getByText("3 Werte");
    await user.click(values);
    expect(
      [...branche.querySelectorAll("[data-values] li")].map((item) => item.textContent),
    ).toEqual(["MB – Maschinenbau", "AU – Automotive", "SO"]);
    // A group without fields shows its attributes; a KeyUser gets no „umwandeln“.
    const commercial = within(panel).getByRole("region", { name: "Kaufmännische Daten" });
    expect(commercial.querySelector("[data-attributes]")?.textContent).toBe(
      "Attribute: Zahlungsbedingungen, Kreditlimit, Steuerdaten",
    );
    expect(
      within(panel).queryByRole("button", { name: "Attribute in Felder umwandeln" }),
    ).toBeNull();
    await viewsSettled(queryClient);
  });

  test("a group with a field and attributes shows both; Management mode gets no link into a record", async () => {
    const shared = await workspace();
    // The compiled example is shared by the test files of a worker: change a copy, never it.
    const elements = { ...shared.result.model.elements };
    const model = { elements: elements as unknown as Record<string, Record<string, unknown>> };
    const base = {
      ...shared,
      result: { ...shared.result, model: { ...shared.result.model, elements } },
    };
    const nummer = model.elements["field:kunde.nummer"] as Record<string, unknown>;
    // A half-converted group: one field and the attributes beside it; a field that references a record.
    model.elements["field:kunde.zusatz"] = {
      ...nummer,
      key: "field:kunde.zusatz",
      name: "Zusatz",
      group: "data:kunde.kaufmaennisch",
      references: "data:kundenauftrag",
    };
    const { queryClient } = await renderApp({
      url: "/r/main/masterdata/kunde",
      workspace: base,
    });
    const panel = await screen.findByRole("region", { name: "Felder" });
    const commercial = within(panel).getByRole("region", { name: "Kaufmännische Daten" });
    expect(commercial.querySelector('tr[data-field="field:kunde.zusatz"]')).not.toBeNull();
    expect(commercial.querySelector("[data-attributes]")?.textContent).toBe(
      "Attribute: Zahlungsbedingungen, Kreditlimit, Steuerdaten",
    );
    // Management mode: the reference is text, not a link into the Bewegungsdaten page.
    const row = commercial.querySelector('tr[data-field="field:kunde.zusatz"]') as HTMLElement;
    expect(within(row).queryByRole("link", { name: "Kundenauftrag" })).toBeNull();
    expect(row.textContent).toContain("Kundenauftrag");
    await viewsSettled(queryClient);
  });

  test("an Expert turns a group's attributes into fields as one commit", async () => {
    const previews: PreviewEditsRequest[] = [];
    const commits: CommitEditsRequest[] = [];
    const preview: EditPreview = {
      baseCommit: EXAMPLE_COMMIT,
      planHash: "planhash-convert",
      files: [{ path: "catalog/masterdata.c4v", change: "modified" }],
      changes: { added: [], removed: [], changed: [] },
      renamedKeys: {},
      introduced: [],
      resolved: [],
      names: {},
      parents: {},
      steps: {},
      summaries: [{ op: "attributesToFields", params: { data: "data:kunde.kaufmaennisch" } }],
      canSubmit: true,
    };
    const routes = (request: ApiRequest) => {
      if (request.method === "POST" && /\/edits\/preview$/.test(request.url)) {
        previews.push(request.body as PreviewEditsRequest);
        return json(200, preview);
      }
      if (request.method === "POST" && /^\/api\/v1\/refs\/main\/edits$/.test(request.url)) {
        const body = request.body as CommitEditsRequest;
        commits.push(body);
        return json(200, {
          ref: "main",
          commit: NEW_COMMIT,
          parent: body.expectedHead,
        } satisfies CommitEditsResponse);
      }
      return undefined;
    };
    const { user, queryClient } = await renderApp({
      url: "/r/main/masterdata/kunde",
      session: EXPERT,
      workspace: await workspace(),
      routes,
    });
    const panel = await screen.findByRole("region", { name: "Felder" });
    // The group with fields has nothing to turn; the one with attributes has.
    expect(
      within(panel).getAllByRole("button", { name: "Attribute in Felder umwandeln" }),
    ).toHaveLength(1);
    const commercial = within(panel).getByRole("region", { name: /^Kaufmännische Daten/ });
    await user.click(
      within(commercial).getByRole("button", { name: "Attribute in Felder umwandeln" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Attribute in Felder umwandeln" });
    await previewSettled();
    expect(previews.map((body) => body.operations)).toEqual([
      [{ op: "attributesToFields", data: "data:kunde.kaufmaennisch" }],
    ]);
    expect(within(dialog).getByText("Zahlungsbedingungen")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Als Vorschlag senden" })).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Umwandeln" }));
    await waitFor(() => expect(commits).toHaveLength(1));
    expect(commits[0]).toMatchObject({
      expectedHead: EXAMPLE_COMMIT,
      planHash: "planhash-convert",
    });
    expect(await within(dialog).findByRole("status")).toBeTruthy();
    await viewsSettled(queryClient);
  });

  test("English", async () => {
    const { queryClient } = await renderApp({
      url: "/r/main/masterdata/kunde",
      session: EXPERT,
      workspace: await workspace(),
      locale: "en",
    });
    const panel = await screen.findByRole("region", { name: "Fields" });
    const table = within(panel).getByRole("table", { name: "Kontakt- und Vertriebsdaten" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((head) => head.textContent),
    ).toEqual([
      "Field",
      "Type",
      "Key",
      "References",
      "Stored in",
      "Values",
      "Meaning",
      "DSL path",
      "Source",
    ]);
    expect(cells(table.querySelector('tr[data-field="field:kunde.nummer"]')).slice(0, 3)).toEqual([
      "Kundennummer",
      "Text",
      "yes",
    ]);
    expect(within(panel).getByRole("button", { name: "Turn attributes into fields" })).toBeTruthy();
    await viewsSettled(queryClient);
  });
});

describe("element links", () => {
  test("a record's and a field's element page link to the record's page", async () => {
    await renderApp({
      url: "/r/main/e/field%3Arechnung.kunde",
      session: KEYUSER,
      workspace: await workspace(),
    });
    expect(
      (await screen.findByRole("link", { name: "Bewegungsdaten-Seite" })).getAttribute("href"),
    ).toBe("/r/main/masterdata/rechnung");
  });
});

describe("no hard-coded strings", () => {
  function markedI18n() {
    const mark = (node: unknown): unknown =>
      typeof node === "string"
        ? `⟦${node}⟧`
        : Object.fromEntries(
            Object.entries(node as object).map(([key, value]) => [key, mark(value)]),
          );
    const de: LocaleResources = {
      ...resources.de,
      ui: mark(resources.de.ui) as LocaleResources["ui"],
      enums: mark(resources.de.enums) as LocaleResources["enums"],
    };
    const i18n = createInstance();
    i18n.use(initReactI18next);
    void i18n.init({
      resources: { de },
      lng: "de",
      ns: ["ui", "diagnostics", "enums", "glossary"],
      defaultNS: "ui",
      initAsync: false,
      interpolation: { escapeValue: false },
    });
    return i18n;
  }

  /** Texts of the page with a letter that neither come from the resources nor from the model. */
  async function unmarked(): Promise<string[]> {
    const { model } = await compiledExample();
    const data = new Set<string>(["main", "DM", "C4visual"]);
    for (const element of Object.values(model.elements)) {
      data.add(element.name);
      if (element.description !== undefined) data.add(element.description);
    }
    for (const record of elementsOfKind(model, "transactionData")) {
      if (record.grain !== undefined) data.add(record.grain);
      data.add(record.aliases.join(", "));
    }
    for (const field of elementsOfKind(model, "field")) {
      for (const value of field.values) {
        data.add(value.label === undefined ? value.code : `${value.code} – ${value.label}`);
      }
    }
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (node.parentElement?.closest("[data-code]") != null) continue;
      const text = node.textContent?.trim() ?? "";
      if (/\p{L}/u.test(text) && !text.includes("⟦") && !data.has(text)) found.push(text);
    }
    for (const element of document.body.querySelectorAll("[aria-label], [title], [placeholder]")) {
      for (const attribute of ["aria-label", "title", "placeholder"]) {
        const value = element.getAttribute(attribute);
        if (value !== null && /\p{L}/u.test(value) && !value.includes("⟦") && !data.has(value))
          found.push(value);
      }
    }
    return found;
  }

  test.each([
    ["/r/main/masterdata/transaction-data", "table"],
    ["/r/main/masterdata/rechnung", "[data-field]"],
  ])("%s: every text comes from @c4visual/i18n or the model", async (url, shown) => {
    await renderApp({ url, session: KEYUSER, workspace: await workspace(), i18n: markedI18n() });
    await waitFor(() => expect(document.querySelector(shown)).not.toBeNull());
    expect(await unmarked()).toEqual([]);
    cleanup();
  });
});
