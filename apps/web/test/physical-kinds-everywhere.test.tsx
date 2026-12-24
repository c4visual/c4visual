// Schemas, tables and columns everywhere the web app handles an element: Ctrl+K
// finds them in Expert mode by id path and physical name (a column also as „TABELLE.SPALTE“), their
// links open the element page, and the proposal review and the comparison's change list
// ("Vergleichen mit") read their changes with de/en labels: a column by its table, a `maps` path
// by its fields' names, dialects and org dimensions by their labels, DSL text only for Experts;
// the physical details (database, dialect, landing, datatype, dbt model) in Expert mode only.
import { type CompanyModel, diff, type ModelDiff, type ModelElement } from "@c4visual/model";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test } from "vitest";
import { diagnosticLabels } from "../src/features/diagnostics/render";
import { paletteElements } from "../src/features/element/palette-elements";
import { changeKeys, ElementChangeList } from "../src/features/proposals/element-changes";
import { addedFieldChange } from "../src/features/proposals/field-row";
import { shownValue } from "../src/features/proposals/proposal-review";
import { qualifiedName } from "../src/features/views/names";
import { createI18n } from "../src/i18n";
import { AudienceProvider } from "../src/preferences/audience-provider";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { type ApiRequest, currentPath, renderApp, session } from "./helpers";
import { searchPaletteElements } from "./palette-search";
import { proposalReview, proposalReviewRoutes } from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";

const example = await compiledExample();
const model = example.model;

async function workspace() {
  return { result: example, files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

function element<T extends ModelElement>(key: string): T {
  const found = (model.elements as Readonly<Record<string, ModelElement | undefined>>)[key];
  if (found === undefined) throw new Error(`no ${key} in the example`);
  return found as T;
}

type Kind<K extends ModelElement["kind"]> = Extract<ModelElement, { kind: K }>;

// --- The change: a column added, one removed, a schema, a table and a column changed ---------

const ERP_DBO = "schema:erp_dbo";
const UMSATZ = "schema:erp_report.umsatz";
const NETTO = "schema:erp_report.umsatz.nettowert";
const ORT = "schema:erp_dbo.kunde.ort";
const MENGE = "schema:erp_report.bestand.menge";

/** The example with ERP's new column ORT, without BESTAND.MENGE, three elements changed. */
const AFTER: CompanyModel = (() => {
  const elements: Record<string, ModelElement> = { ...model.elements };
  delete elements[MENGE];
  elements[ORT] = {
    ...element<Kind<"column">>("schema:erp_dbo.kunde.branche"),
    key: ORT,
    id: "ort",
    name: "ORT",
    datatype: "NVARCHAR(40)",
  } as ModelElement;
  elements[ERP_DBO] = {
    ...element<Kind<"schema">>(ERP_DBO),
    database: "ERPDB2",
    dialect: "postgres",
    landing: { database: "BIDW", schema: "raw_erp2" },
  } as ModelElement;
  elements[UMSATZ] = {
    ...element<Kind<"table">>(UMSATZ),
    dbt: "fct_sales",
    holdsOrg: ["site"],
    loadsFrom: ["schema:erp_dbo.rechnungsposition"],
  } as ModelElement;
  elements[NETTO] = {
    ...element<Kind<"column">>(NETTO),
    datatype: "DECIMAL(18,2)",
    history: "from",
    references: "schema:erp_report.dim_kunde.kunde_key",
  } as ModelElement;
  return { ...model, elements: elements as CompanyModel["elements"] };
})();

const DIFF: ModelDiff = diff(model, AFTER);

describe("the change of the tests", () => {
  test("adds a column, removes one, changes a schema, a table and a column", () => {
    expect(DIFF.added.map(({ key, kind }) => [key, kind])).toEqual([[ORT, "column"]]);
    expect(DIFF.removed.map(({ key, kind }) => [key, kind])).toEqual([[MENGE, "column"]]);
    expect(
      DIFF.changed.map(({ key, fields }) => [key, fields.map((f) => f.path.join("."))]),
    ).toEqual([
      [ERP_DBO, ["database", "dialect", "landing"]],
      [UMSATZ, ["dbt", "holdsOrg", "loadsFrom"]],
      [NETTO, ["datatype", "history", "references"]],
    ]);
  });
});

// --- Names -------------------------------------------------------------------------------------

describe("names", () => {
  test("a column reads with its table („TABELLE.SPALTE“), a table and a schema by their own", () => {
    expect(qualifiedName(model, "schema:erp_dbo.rechnungskopf.nummer")).toBe(
      "RECHNUNGSKOPF.RECHNUNG_NR",
    );
    expect(qualifiedName(model, "schema:erp_dbo.rechnungskopf")).toBe("RECHNUNGSKOPF");
    expect(qualifiedName(model, ERP_DBO)).toBe("dbo");
    // A removed column, named by the server's preview names with its table as parent.
    const labels = diagnosticLabels(AFTER, "keyuser", {
      names: { [MENGE]: "MENGE", "schema:erp_report.bestand": "BESTAND" },
      parents: { [MENGE]: "schema:erp_report.bestand" },
      steps: {},
    });
    expect(labels.element(MENGE)).toBe("BESTAND.MENGE");
  });
});

// --- Ctrl+K ------------------------------------------------------------------------------------

describe("Ctrl+K", () => {
  const keysOf = (audience: "management" | "keyuser" | "expert", locale: "de" | "en" = "de") => {
    const elements = paletteElements(model, locale, audience);
    return (search: string) => searchPaletteElements(elements, search).map(({ key }) => key);
  };

  test("Experts find a table by its physical name and id path, a column also as TABELLE.SPALTE", () => {
    const keys = keysOf("expert");
    expect(keys("RECHNUNGSKOPF")).toEqual([
      "schema:erp_dbo.rechnungskopf",
      // Its columns, by „RECHNUNGSKOPF.<SPALTE>“, after the table itself, by name.
      "schema:erp_dbo.rechnungskopf.kunde",
      "schema:erp_dbo.rechnungskopf.nummer",
      "schema:erp_dbo.rechnungskopf.datum",
    ]);
    // By id path: the table and its columns (all paths start so), by name.
    expect(keys("erp_report.dim_kunde")).toContain("schema:erp_report.dim_kunde");
    expect(keys("DIM_KUNDE")[0]).toBe("schema:erp_report.dim_kunde");
    expect(keys("RECHNUNGSKOPF.RECHNUNG_NR")).toEqual(["schema:erp_dbo.rechnungskopf.nummer"]);
    expect(keys("umsatz.nettowert")).toEqual([NETTO]);
    expect(keys("erp_report")[0]).toBe("schema:erp_report");
    const entry = paletteElements(model, "de", "expert").find(
      ({ key }) => key === "schema:erp_dbo.rechnungskopf.nummer",
    );
    expect(entry?.keywords).toEqual(["RECHNUNG_NR", "RECHNUNGSKOPF.RECHNUNG_NR"]);
    expect(entry?.target).toEqual({ page: "element", key: "schema:erp_dbo.rechnungskopf.nummer" });
  });

  test("Management and KeyUser mode list no physical names", () => {
    for (const audience of ["management", "keyuser"] as const) {
      const keys = keysOf(audience);
      for (const search of ["RECHNUNGSKOPF", "erp_report", "KUNDE_KEY", "dbo"]) {
        expect(keys(search).filter((key) => key.startsWith("schema:"))).toEqual([]);
      }
    }
  });

  test("opens a table's page, a column's and a schema's element page, with their hints (de)", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/landscape",
      workspace: await workspace(),
      session: session({ role: "expert" }),
    });
    const pick = async (search: string, option: RegExp) => {
      await user.keyboard("{Control>}k{/Control}");
      const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
      await user.paste(search);
      const found = await within(dialog).findByRole("option", { name: option });
      await user.click(found);
    };

    await pick("RECHNUNGSKOPF", /^RECHNUNGSKOPF\s*Tabelle · ERP · ERP-Datenbank \/ dbo$/);
    // A table has its page under „Datenquellen“.
    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/main/e/data-sources/schema%3Aerp_dbo.rechnungskopf"),
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("RECHNUNGSKOPF");
    expect(screen.getByText("Architektur · Datenquellen · Quelltabelle")).toBeTruthy();

    await pick("DIM_KUNDE.KUNDE_KEY", /^KUNDE_KEY\s*Spalte in DIM_KUNDE$/);
    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/main/e/schema%3Aerp_report.dim_kunde.kunde_key"),
    );
    expect(screen.getByText("Architektur · Spalte")).toBeTruthy();

    await pick("erp_report", /^report\s*Schema · ERP · ERP-Datenbank$/);
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/schema%3Aerp_report"));
    expect(screen.getByText("Architektur · Schema")).toBeTruthy();
  });
});

// --- Element links ---------------------------------------------------------------------------

describe("element links of the three kinds", () => {
  test.each([
    ["de", "Architektur · Spalte", "Verweis auf"],
    ["en", "Architecture · Column", "References to"],
  ] as const)("a column's link opens its element page (%s)", async (locale, eyebrow, label) => {
    const { user, router } = await renderApp({
      url: "/r/main/e/schema%3Aerp_report.umsatz.kunde_key",
      workspace: await workspace(),
      locale,
    });
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("KUNDE_KEY");
    expect(screen.getByText(eyebrow)).toBeTruthy();
    // Its table by name, the column it points to with its table.
    const details = screen.getByText(label).closest("dl");
    if (details === null) throw new Error("no details");
    expect(within(details).getByRole("link", { name: "UMSATZ" })).toBeTruthy();
    await user.click(within(details).getByRole("link", { name: "DIM_KUNDE.KUNDE_KEY" }));
    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/main/e/schema%3Aerp_report.dim_kunde.kunde_key"),
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("KUNDE_KEY");
  });

  test("a table's page links its loads and lists its own columns without „TABELLE.“", async () => {
    // A table's element page sends to its page under „Datenquellen“.
    const { user, router } = await renderApp({
      url: "/r/main/e/schema%3Aerp_report.umsatz",
      workspace: await workspace(),
      session: session({ role: "expert" }),
    });
    const columns = await screen.findByRole("table", { name: "Spalten" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "UMSATZ · schema:erp_report.umsatz",
    );
    expect(within(columns).getByText("NETTO")).toBeTruthy();
    expect(within(columns).queryByText("UMSATZ.NETTO")).toBeNull();
    const details = document.querySelector<HTMLElement>('[data-fact="loadsFrom"]');
    if (details === null) throw new Error("no „Lädt aus“");
    await user.click(within(details).getByRole("link", { name: "RECHNUNGSPOS" }));
    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/main/e/data-sources/schema%3Aerp_dbo.rechnungsposition"),
    );
    // The table page links its schema.
    await user.click(await screen.findByRole("link", { name: "dbo" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/schema%3Aerp_dbo"));
    expect(screen.getByText("Architektur · Schema")).toBeTruthy();
  });
});

// --- The values of the new kinds -------------------------------------------------------------

describe("shownValue of the new kinds", () => {
  test("a column's maps as one path, a landing as text, dialects and org dimensions as enums", () => {
    const path = ["field:rechnung.kunde", "field:kunde.branche"];
    expect(shownValue(path, "column", ["maps"])).toEqual({ kind: "path", keys: path });
    // An item of an items change stays an element.
    expect(shownValue("field:kunde.branche", "column", ["maps"])).toEqual({
      kind: "element",
      key: "field:kunde.branche",
    });
    expect(shownValue({ database: "BIDW", schema: "raw_erp" }, "schema", ["landing"])).toEqual({
      kind: "text",
      text: "BIDW.raw_erp",
    });
    expect(shownValue("tsql", "schema", ["dialect"])).toEqual({
      kind: "enum",
      set: "dialect",
      value: "tsql",
    });
    expect(shownValue("site", "table", ["holdsOrg"])).toEqual({
      kind: "enum",
      set: "elementKind",
      value: "site",
    });
    expect(shownValue("date", "table", ["tableKind"])).toEqual({
      kind: "enum",
      set: "tableKind",
      value: "date",
    });
    expect(shownValue("schema:erp_dbo.rechnungsposition", "table", ["loadsFrom"])).toEqual({
      kind: "element",
      key: "schema:erp_dbo.rechnungsposition",
    });
    // Elsewhere the same shapes stay what they were.
    expect(shownValue(path, "measure", ["maps"]).kind).toBe("record");
    expect(shownValue("tsql", "system", ["dialect"])).toEqual({ kind: "text", text: "tsql" });
  });

  test("an added column's maps is one path value, not items", () => {
    const field = { path: ["maps"], value: ["field:rechnung.kunde", "field:kunde.branche"] };
    expect(addedFieldChange(field, "column")).toEqual({
      type: "value",
      path: ["maps"],
      after: field.value,
    });
    expect(addedFieldChange(field, "table").type).toBe("items");
  });
});

/** The text a reader sees: without the screen-reader words of a sign. */
function visible(node: Element): string {
  const copy = node.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll(".sr-only")) hidden.remove();
  return copy.textContent ?? "";
}

// --- The proposal review ---------------------------------------------------------------------

const REVIEW = proposalReview({
  diff: DIFF,
  files: [{ path: "catalog/schemas/erp.c4v", change: "modified" }],
  diagnostics: { introduced: [], resolved: [] },
  addedElements: {
    items: [
      {
        key: ORT,
        fields: [
          { path: ["datatype"], value: "NVARCHAR(40)" },
          { path: ["maps"], value: ["field:rechnung.kunde", "field:kunde.branche"] },
          { path: ["parent"], value: "schema:erp_dbo.kunde" },
        ],
        truncated: false,
      },
    ],
    truncated: false,
  },
  // As the server names them: every key of the diff, in the proposal head, else before, with a
  // column's table as its parent.
  names: {
    [ERP_DBO]: "dbo",
    [UMSATZ]: "UMSATZ",
    [NETTO]: "NETTO",
    [ORT]: "ORT",
    [MENGE]: "MENGE",
    "schema:erp_dbo.kunde": "KUNDE",
    "schema:erp_report.bestand": "BESTAND",
  },
  parents: {
    [NETTO]: UMSATZ,
    [ORT]: "schema:erp_dbo.kunde",
    [MENGE]: "schema:erp_report.bestand",
  },
});

async function openReview(role: "keyuser" | "expert", locale: "de" | "en") {
  const proposals = proposalReviewRoutes({ review: REVIEW });
  // The proposal head's model names the rest (the fields of a path, the tables loaded from).
  const refs = reviewRoutes({ model: AFTER });
  await renderApp({
    url: "/r/main/review/proposals/10",
    session:
      role === "keyuser" ? session({ role, departments: ["org:vertrieb"] }) : session({ role }),
    locale,
    routes: (request: ApiRequest) => proposals.routes(request) ?? refs(request),
  });
  const block = (key: string) => {
    const found = document.querySelector(`[data-key="${key}"]`);
    if (found === null) throw new Error(`no block ${key}`);
    return found;
  };
  // Once the head's model is there, a column's `maps` reads by its fields' names.
  if (role === "keyuser") {
    await waitFor(() => expect(visible(block(ORT))).toContain("Rechnungsempfänger"));
  } else {
    await waitFor(() => expect(block(ORT)).toBeTruthy());
  }
  const line = (key: string, field: string) => {
    const found = block(key).querySelector(`[data-field="${field}"]`);
    if (found === null) throw new Error(`no line ${field} of ${key}`);
    return visible(found);
  };
  const hasLine = (key: string, field: string) =>
    block(key).querySelector(`[data-field="${field}"]`) !== null;
  return { block, line, hasLine };
}

describe("the proposal review", () => {
  test("Key-User mode: added, removed and changed schemas, tables and columns by name, in German", async () => {
    const { block, line, hasLine } = await openReview("keyuser", "de");
    expect(block(ORT).getAttribute("data-change")).toBe("added");
    expect(visible(block(ORT))).toContain("KUNDE.ORT");
    expect(visible(block(ORT))).toContain("Spalte");
    expect(line(ORT, "maps")).toBe("Bildet ab+ Rechnungsempfänger → Branche");
    expect(block(MENGE).getAttribute("data-change")).toBe("removed");
    expect(visible(block(MENGE))).toContain("BESTAND.MENGE");
    expect(visible(block(ERP_DBO))).toContain("Schema");
    expect(visible(block(UMSATZ))).toContain("Tabelle");

    // The physical details are Expert mode's: no line outside it.
    for (const [key, field] of [
      [ERP_DBO, "database"],
      [ERP_DBO, "dialect"],
      [ERP_DBO, "landing"],
      [UMSATZ, "dbt"],
      [NETTO, "datatype"],
      [ORT, "datatype"],
    ] as const) {
      expect(hasLine(key, field), `${key} ${field}`).toBe(false);
    }
    for (const hidden of [
      "ERPDB2",
      "PostgreSQL",
      "BIDW.raw_erp2",
      "fct_sales",
      "DECIMAL",
      "NVARCHAR",
    ]) {
      expect(visible(document.body)).not.toContain(hidden);
    }
    expect(line(UMSATZ, "holdsOrg")).toBe("Hält Organisationsebene+ Standort");
    expect(line(UMSATZ, "loadsFrom")).toBe("Lädt aus− RECHNUNGSKOPF");
    expect(line(NETTO, "history")).toBe("Gültigkeit+ Gültig ab");
    expect(line(NETTO, "references")).toBe("Verweist auf+ DIM_KUNDE.KUNDE_KEY");
    // No DSL, no JSON outside Expert mode.
    const page = document.body.textContent ?? "";
    for (const hidden of ["schema:", "field:", "->", "{", "mehrere Angaben"]) {
      expect(page).not.toContain(hidden);
    }
  });

  test("Expert mode: keys and the DSL path of maps in Plex Mono", async () => {
    const { block, line } = await openReview("expert", "de");
    expect(line(ORT, "maps")).toBe("Bildet ab maps+ rechnung.kunde -> branche");
    expect(line(UMSATZ, "loadsFrom")).toBe("Lädt aus loadsFrom− schema:erp_dbo.rechnungskopf");
    expect(line(ERP_DBO, "dialect")).toContain("PostgreSQL");
    expect(line(ERP_DBO, "database")).toContain("ERPDB2");
    expect(line(ERP_DBO, "landing")).toContain("BIDW.raw_erp2");
    expect(line(UMSATZ, "dbt")).toContain("fct_sales");
    expect(line(NETTO, "datatype")).toContain("DECIMAL(18,2)");
    expect(line(ORT, "datatype")).toContain("NVARCHAR(40)");
    const mono = [...block(ORT).querySelectorAll(".font-mono")].map((node) => node.textContent);
    expect(mono).toContain(ORT);
    expect(mono).toContain("rechnung.kunde -> branche");
  });

  test("in English", async () => {
    const { block, line, hasLine } = await openReview("keyuser", "en");
    expect(visible(block(ORT))).toContain("Column");
    expect(visible(block(UMSATZ))).toContain("Table");
    expect(hasLine(ERP_DBO, "landing")).toBe(false);
    expect(line(UMSATZ, "holdsOrg")).toBe("Holds org dimension+ Site");
    expect(line(UMSATZ, "loadsFrom")).toBe("Loads from− RECHNUNGSKOPF");
    expect(line(NETTO, "history")).toBe("Validity+ Valid from");
  });
});

// --- The comparison's change list ("Vergleichen mit") -----------------------------------------

type Mode = "expert" | "keyuser";

/** `node` rendered for a user whose default audience is `mode`; its root, detached. */
function rendered(node: ReactNode, mode: Mode, locale: "de" | "en"): HTMLElement {
  const client = new QueryClient();
  client.setQueryData(["session"], session({ role: mode }));
  const { container, unmount } = render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={createI18n(locale)}>
        <AudienceProvider>{node}</AudienceProvider>
      </I18nextProvider>
    </QueryClientProvider>,
  );
  const copy = (container.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
  unmount();
  return copy;
}

function changeList(mode: Mode, locale: "de" | "en"): HTMLElement {
  return rendered(
    <ElementChangeList
      changes={changeKeys(DIFF)}
      diff={DIFF}
      steps={{}}
      labels={diagnosticLabels(AFTER, mode, REVIEW)}
      narrow
    />,
    mode,
    locale,
  );
}

describe("the comparison's change list", () => {
  test.each([
    ["de", "Neu · 1KUNDE.ORT", "Entfernt · 1BESTAND.MENGE", "Standort"],
    ["en", "Added · 1KUNDE.ORT", "Removed · 1BESTAND.MENGE", "Site"],
  ] as const)(
    "lists the new kinds with their field lines, without the physical details (%s)",
    (locale, added, removed, site) => {
      const list = changeList("keyuser", locale);
      const blocks = [...list.querySelectorAll("[data-changes]")].map((node) => node.textContent);
      expect(blocks[0]).toBe(added);
      expect(blocks[1]).toBe(removed);
      expect(blocks[2]).toMatch(/^(Geändert|Changed) · 3dboUMSATZUMSATZ\.NETTO$/);
      // The schema changed only its database, dialect and landing: Expert mode's lines.
      expect(list.querySelector(`[data-fields='${ERP_DBO}']`)).toBeNull();
      const table = list.querySelector(`[data-fields='${UMSATZ}']`);
      expect(table === null ? "" : visible(table)).toContain(site);
      expect(table === null ? "" : visible(table)).not.toContain("fct_sales");
      const column = list.querySelector(`[data-fields='${NETTO}']`);
      expect(column === null ? "" : visible(column)).not.toContain("DECIMAL");
      expect(visible(list)).not.toContain("{");
      expect(visible(list)).not.toContain("schema:");
    },
  );

  test("Experts read the DSL paths and the physical details", () => {
    const list = changeList("expert", "de");
    expect(visible(list)).toContain("erp_report.umsatz.nettowert");
    expect(visible(list)).toContain("erp_dbo.rechnungskopf");
    const schema = list.querySelector(`[data-fields='${ERP_DBO}']`);
    expect(schema === null ? "" : visible(schema)).toContain("Dialekt");
    expect(schema === null ? "" : visible(schema)).toContain("BIDW.raw_erp2");
    expect(visible(list)).toContain("fct_sales");
    expect(visible(list)).toContain("DECIMAL(18,2)");
  });
});
