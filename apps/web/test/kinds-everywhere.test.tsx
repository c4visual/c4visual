// KPIs, reports and fields everywhere the web app handles an element: Ctrl+K
// finds them by id, name and alias, their links open a page, and the proposal review and the
// comparison's change list ("Vergleichen mit") read their changes with de/en labels: field paths by
// name, filters with their operator's label, code lists as code and label, DSL text only for
// Experts.
import type { Session } from "@c4visual/api-contract";
import {
  type CompanyModel,
  diff,
  type Measure,
  type ModelDiff,
  type ModelElement,
} from "@c4visual/model";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test } from "vitest";
import { type DiagnosticLabels, diagnosticLabels } from "../src/features/diagnostics/render";
import { paletteElements } from "../src/features/element/palette-elements";
import { changeKeys, ElementChangeList } from "../src/features/proposals/element-changes";
import { addedFieldChange, FieldRow } from "../src/features/proposals/field-row";
import { fieldNameKey, shownValue } from "../src/features/proposals/proposal-review";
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

// --- The change: a KPI added, a report removed, a KPI and a field changed --------------------

const NETTOUMSATZ = element<Measure>("measure:nettoumsatz");
const BRANCHE = element<Extract<ModelElement, { kind: "field" }>>("field:kunde.branche");

/** The example with Vertrieb's new KPI, without Produktion's report, two elements changed. */
const AFTER: CompanyModel = (() => {
  const elements: Record<string, ModelElement> = { ...model.elements };
  delete elements["report:schichtbericht"];
  elements["measure:auftragseingang"] = {
    ...element<Measure>("measure:umsatz"),
    key: "measure:auftragseingang",
    name: "Auftragseingang",
    aliases: ["Order intake"],
  } as Measure;
  elements["measure:nettoumsatz"] = {
    ...NETTOUMSATZ,
    aggregation: "average",
    // The currency breakdown dropped, the industry filter now keeps only Maschinenbau.
    by: NETTOUMSATZ.by.slice(0, 2),
    where: [{ path: NETTOUMSATZ.where[0]?.path ?? [], operator: "in", values: ["MB"] }],
  } as Measure;
  elements["field:kunde.branche"] = {
    ...BRANCHE,
    aliases: ["Industry"],
    values: [...BRANCHE.values, { code: "EL", label: "Elektro" }],
  } as ModelElement;
  return { ...model, elements: elements as CompanyModel["elements"] };
})();

const DIFF: ModelDiff = diff(model, AFTER);

describe("the change of the tests", () => {
  test("adds a KPI, removes a report, changes a KPI and a field", () => {
    expect(DIFF.added.map(({ key, kind }) => [key, kind])).toEqual([
      ["measure:auftragseingang", "measure"],
    ]);
    expect(DIFF.removed.map(({ key, kind }) => [key, kind])).toEqual([
      ["report:schichtbericht", "report"],
    ]);
    expect(
      DIFF.changed.map(({ key, fields }) => [key, fields.map((f) => f.path.join("."))]),
    ).toEqual([
      ["field:kunde.branche", ["aliases", "values"]],
      ["measure:nettoumsatz", ["aggregation", "by", "where"]],
    ]);
  });
});

// --- Ctrl+K ------------------------------------------------------------------------------------

describe("Ctrl+K", () => {
  test("finds a KPI by an alias, a report by name and a field by <object>.<field>", () => {
    for (const audience of ["management", "keyuser", "expert"] as const) {
      const elements = paletteElements(model, "de", audience);
      const keys = (search: string) =>
        searchPaletteElements(elements, search).map(({ key }) => key);
      expect(keys("Net sales")).toEqual(["measure:nettoumsatz"]);
      // Vertrieb's own "Umsatz" first, Nettoumsatz by its alias after it (Experts also find the
      // tables UMSATZ and UMSATZ_TAG by their physical names).
      const umsatz = keys("Umsatz").filter((key) => !key.startsWith("schema:"));
      expect(umsatz.slice(0, 2)).toEqual(["measure:umsatz", "measure:nettoumsatz"]);
      expect(keys("Schichtbericht")).toEqual(["report:schichtbericht"]);
      expect(keys("rechnung.nettowert")).toEqual(["field:rechnung.nettowert"]);
      // Aliases of Stammdaten, Bewegungsdaten and fields too.
      expect(keys("Debitor")).toEqual(["field:kunde.nummer", "data:kunde"]);
      expect(keys("Faktura")).toEqual(["data:rechnung"]);
    }
    const entry = paletteElements(model, "de").find(({ key }) => key === "measure:nettoumsatz");
    expect(entry?.keywords).toEqual(["Nettoumsatz", "Umsatz", "Net sales"]);
    expect(entry?.target).toEqual({ page: "kpi", key: "measure:nettoumsatz" });
  });

  test("opens the KPI page from an alias, the report page and the field's element page", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/landscape",
      workspace: await workspace(),
    });
    const pick = async (search: string, option: RegExp) => {
      await user.keyboard("{Control>}k{/Control}");
      const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
      await user.paste(search);
      await user.click(await within(dialog).findByRole("option", { name: option }));
    };

    await pick("Net sales", /^Nettoumsatz/);
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/kpis/measure%3Anettoumsatz"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nettoumsatz");

    await pick("Schichtbericht", /^Schichtbericht/);
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/kpis/report%3Aschichtbericht"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Schichtbericht");

    await pick("rechnung.nettowert", /^Nettowert/);
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/field%3Arechnung.nettowert"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nettowert");
  });
});

// --- Element links ---------------------------------------------------------------------------

describe("element links of the three kinds", () => {
  test.each([
    ["de", "Architektur · Feld"],
    ["en", "Architecture · Field"],
  ] as const)("a field's link opens its element page (%s)", async (locale, eyebrow) => {
    await renderApp({
      url: "/r/main/e/field%3Akunde.branche",
      workspace: await workspace(),
      locale,
    });
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Branche");
    expect(screen.getByText(eyebrow)).toBeTruthy();
  });

  test("a report's link opens its page under Kennzahlen", async () => {
    const { router } = await renderApp({
      url: "/r/main/e/report%3Amonatsbericht",
      workspace: await workspace(),
    });
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/kpis/report%3Amonatsbericht"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Monatsbericht Geschäftsführung",
    );
  });
});

// --- The values of the new kinds -------------------------------------------------------------

describe("shownValue of the new kinds", () => {
  test("paths, filters and lists of them; enum sets; a code list's codes", () => {
    const path = ["field:rechnung.kunde", "field:kunde.branche"];
    expect(shownValue(path, "measure", ["time"])).toEqual({ kind: "path", keys: path });
    expect(shownValue(path, "measure", ["unitPath"])).toEqual({ kind: "path", keys: path });
    expect(shownValue(path, "measure", ["by"])).toEqual({ kind: "path", keys: path });
    expect(shownValue([path, ["field:rechnung.waehrung"]], "measure", ["by"])).toEqual({
      kind: "list",
      items: [
        { kind: "path", keys: path },
        { kind: "path", keys: ["field:rechnung.waehrung"] },
      ],
    });
    const filter = { operator: "notIn", path, values: ["SO"] };
    expect(shownValue(filter, "measure", ["where"])).toEqual({ kind: "filter", ...filter });
    expect(shownValue([filter], "measure", ["where"])).toEqual({
      kind: "list",
      items: [{ kind: "filter", ...filter }],
    });
    // A time path's single key in an items change stays an element.
    expect(shownValue("field:rechnung.datum", "measure", ["time"])).toEqual({
      kind: "element",
      key: "field:rechnung.datum",
    });
    expect(shownValue("sum", "measure", ["aggregation"])).toEqual({
      kind: "enum",
      set: "measureAggregation",
      value: "sum",
    });
    expect(shownValue("last", "measure", ["overTime"])).toEqual({
      kind: "enum",
      set: "overTimeAggregation",
      value: "last",
    });
    expect(shownValue("up", "measure", ["direction"])).toEqual({
      kind: "enum",
      set: "measureDirection",
      value: "up",
    });
    expect(shownValue("code", "field", ["type"])).toEqual({
      kind: "enum",
      set: "fieldType",
      value: "code",
    });
    expect(shownValue({ code: "MB", label: "Maschinenbau" }, "field", ["values"])).toEqual({
      kind: "text",
      text: "MB – Maschinenbau",
    });
    expect(shownValue({ code: "SO" }, "field", ["values"])).toEqual({ kind: "text", text: "SO" });
    // A document (spec 1.6): its kind, what it describes with the step, its text as a short id.
    expect(shownValue("test_case", "document", ["documentKind"])).toEqual({
      kind: "enum",
      set: "documentKind",
      value: "test_case",
    });
    expect(
      shownValue({ target: "process:o2c", step: "Task_Auftrag" }, "document", ["describes"]),
    ).toEqual({ kind: "element", key: "process:o2c", step: "Task_Auftrag" });
    expect(shownValue({ target: "process:o2c" }, "document", ["describes"])).toEqual({
      kind: "element",
      key: "process:o2c",
    });
    expect(shownValue("0123456789abcdef", "document", ["content"])).toEqual({
      kind: "text",
      text: "0123456",
    });
    for (const field of ["documentKind", "describes", "file", "content"]) {
      expect(fieldNameKey(field), field).toBeDefined();
    }
    // Elsewhere the same shapes stay what they were.
    expect(shownValue(path, "system", ["by"]).kind).toBe("record");
    expect(shownValue("code", "system", ["type"])).toEqual({ kind: "text", text: "code" });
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
  files: [{ path: "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v", change: "modified" }],
  diagnostics: { introduced: [], resolved: [] },
  // As the server names them: every key of the diff, in the proposal head, else before.
  names: {
    "field:kunde.branche": "Branche",
    "measure:auftragseingang": "Auftragseingang",
    "measure:nettoumsatz": "Nettoumsatz",
    "report:schichtbericht": "Schichtbericht",
  },
});

async function openReview(user: Session, locale: "de" | "en") {
  const proposals = proposalReviewRoutes({ review: REVIEW });
  // The proposal head's model names the rest (departments, the fields of a path).
  const refs = reviewRoutes({ model: AFTER });
  await renderApp({
    url: "/r/main/review/proposals/10",
    session: user,
    locale,
    routes: (request: ApiRequest) => proposals.routes(request) ?? refs(request),
  });
  // Once the head's model is there, the departments read by name.
  await waitFor(() =>
    expect(document.querySelector('[data-key="report:schichtbericht"]')?.textContent).toContain(
      "Produktion",
    ),
  );
  const block = (key: string) => {
    const found = document.querySelector(`[data-key="${key}"]`);
    if (found === null) throw new Error(`no block ${key}`);
    return found;
  };
  const line = (key: string, field: string) => {
    const found = block(key).querySelector(`[data-field="${field}"]`);
    if (found === null) throw new Error(`no line ${field} of ${key}`);
    return visible(found);
  };
  return { block, line };
}

describe("the proposal review", () => {
  test("Key-User mode: added, removed and changed KPIs, reports and fields by name, in German", async () => {
    const { block, line } = await openReview(
      session({ role: "keyuser", departments: ["org:vertrieb"] }),
      "de",
    );
    expect(block("measure:auftragseingang").getAttribute("data-change")).toBe("added");
    expect(visible(block("measure:auftragseingang"))).toContain("Kennzahl der Abteilung Vertrieb");
    expect(block("report:schichtbericht").getAttribute("data-change")).toBe("removed");
    expect(visible(block("report:schichtbericht"))).toContain("Bericht der Abteilung Produktion");
    expect(visible(block("field:kunde.branche"))).toContain("Feld");

    expect(line("measure:nettoumsatz", "aggregation")).toBe("AggregationSumme → Durchschnitt");
    expect(line("measure:nettoumsatz", "by")).toBe("Aufgliederungen− Währung");
    expect(line("measure:nettoumsatz", "where")).toBe(
      "Filter+ Rechnungsempfänger → Branche ist einer von MB− Rechnungsempfänger → Branche ist keiner von SO",
    );
    expect(line("field:kunde.branche", "aliases")).toBe("Andere Namen+ Industry");
    expect(line("field:kunde.branche", "values")).toBe("Werte+ EL – Elektro");
    // No DSL, no JSON outside Expert mode.
    const page = document.body.textContent ?? "";
    for (const hidden of ["field:", "measure:", "->", "{", "mehrere Angaben"]) {
      expect(page).not.toContain(hidden);
    }
  });

  test("Expert mode: the DSL paths and filters in Plex Mono", async () => {
    const { block, line } = await openReview(session({ role: "expert" }), "de");
    expect(line("measure:nettoumsatz", "where")).toBe(
      'Filter where+ rechnung.kunde -> branche in "MB"− rechnung.kunde -> branche not in "SO"',
    );
    expect(line("measure:nettoumsatz", "by")).toBe("Aufgliederungen by− rechnung.waehrung");
    const mono = [...block("measure:nettoumsatz").querySelectorAll(".font-mono")].map(
      (node) => node.textContent,
    );
    expect(mono).toContain('rechnung.kunde -> branche not in "SO"');
    expect(mono).toContain("rechnung.waehrung");
  });

  test("in English", async () => {
    const { block, line } = await openReview(
      session({ role: "keyuser", departments: ["org:vertrieb"] }),
      "en",
    );
    expect(visible(block("measure:auftragseingang"))).toContain("KPI of Vertrieb");
    expect(visible(block("report:schichtbericht"))).toContain("Report of Produktion");
    expect(line("measure:nettoumsatz", "aggregation")).toBe("AggregationSum → Average");
    expect(line("measure:nettoumsatz", "where")).toContain(
      "Rechnungsempfänger → Branche is one of MB",
    );
    expect(line("field:kunde.branche", "aliases")).toBe("Other names+ Industry");
    expect(line("field:kunde.branche", "values")).toBe("Values+ EL – Elektro");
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
      labels={diagnosticLabels(AFTER, mode)}
      narrow
    />,
    mode,
    locale,
  );
}

describe("the comparison's change list", () => {
  test.each([
    ["de", "Neu · 1Auftragseingang", "Entfernt · 1report:schichtbericht", "Aufgliederungen"],
    ["en", "Added · 1Auftragseingang", "Removed · 1report:schichtbericht", "Breakdowns"],
  ] as const)("lists the new kinds with their field lines (%s)", (locale, added, removed, by) => {
    const list = changeList("keyuser", locale);
    const blocks = [...list.querySelectorAll("[data-changes]")].map((node) => node.textContent);
    expect(blocks[0]).toBe(added);
    // A removed element is no longer in the model shown: the comparison's `names` name it in the
    // app (the side list passes them); here, without them, its path stands in.
    expect(blocks[1]).toBe(removed.replace("report:", ""));
    expect(blocks[2]).toMatch(/^(Geändert|Changed) · 2/);
    const fields = list.querySelector("[data-fields='measure:nettoumsatz']");
    expect(fields === null ? "" : visible(fields)).toContain(by);
    expect(fields === null ? "" : visible(fields)).not.toContain("{");
    expect(visible(list)).toContain("EL – Elektro");
  });

  test("Experts read the DSL paths", () => {
    const list = changeList("expert", "de");
    expect(visible(list)).toContain('rechnung.kunde -> branche in "MB"');
    expect(visible(list)).toContain("rechnung.waehrung");
  });
});

describe("an added KPI's path and a boolean filter", () => {
  const added = { path: ["time"], value: ["field:rechnung.kunde", "field:rechnung.datum"] };
  const labels = (mode: Mode) => diagnosticLabels(AFTER, mode);

  test("time and unitPath of a KPI are one path value, not items", () => {
    expect(addedFieldChange(added, "measure")).toEqual({
      type: "value",
      path: ["time"],
      after: added.value,
    });
    expect(addedFieldChange({ path: ["unitPath"], value: ["a", "b"] }, "measure").type).toBe(
      "value",
    );
    expect(addedFieldChange(added, "system").type).toBe("items");
  });

  test.each([
    ["keyuser", "de", "Rechnungsempfänger → Rechnungsdatum"],
    ["expert", "de", "rechnung.kunde -> datum"],
  ] as const)("reads as one path (%s, %s)", (mode, locale, text) => {
    const list = rendered(
      <FieldRow
        change={addedFieldChange(
          { path: ["time"], value: ["field:rechnung.kunde", "field:rechnung.datum"] },
          "measure",
        )}
        element={{ key: "measure:x", kind: "measure", change: "added", fields: [] } as never}
        review={{ steps: {} }}
        names={labels(mode)}
        added
      />,
      mode,
      locale,
    );
    expect(visible(list)).toContain(text);
  });

  test.each([
    ["de", "ist einer von ja"],
    ["en", "is one of yes"],
  ] as const)("a boolean filter reads yes/no outside Expert mode (%s)", (locale, text) => {
    const list = rendered(
      <FieldRow
        change={{
          type: "items",
          path: ["where"],
          added: [{ path: ["field:rechnung.kunde"], operator: "in", values: ["true"] }],
          removed: [],
        }}
        element={{ key: "measure:x", kind: "measure", change: "added", fields: [] } as never}
        review={{ steps: {} }}
        names={labels("keyuser")}
        added
      />,
      "keyuser",
      locale,
    );
    expect(visible(list)).toContain(text);
    expect(visible(list)).not.toContain("true");
  });

  test.each([
    ["keyuser", "Order-to-Cash · Auftrag anlegen", "Order-to-Cash · Unbenannter Schritt"],
    ["expert", "process:o2c · Task_Auftrag", "process:o2c · Task_unbenannt"],
  ] as const)(
    "a document's step by name, its id in Expert mode only (%s)",
    (mode, named, unnamed) => {
      const names: DiagnosticLabels = {
        element: () => "Order-to-Cash",
        step: (_, id) => (mode !== "expert" && id === "Task_Auftrag" ? "Auftrag anlegen" : id),
        technical: mode === "expert",
      };
      const list = rendered(
        <FieldRow
          change={{
            type: "items",
            path: ["describes"],
            added: ["Task_Auftrag", "Task_unbenannt"].map((step) => ({
              target: "process:o2c",
              step,
            })),
            removed: [],
          }}
          element={{ key: "document:v.d", kind: "document", change: "added", fields: [] } as never}
          review={{ steps: {} }}
          names={names}
        />,
        mode,
        "de",
      );
      expect(visible(list)).toContain(named);
      expect(visible(list)).toContain(unnamed);
      if (mode !== "expert") expect(visible(list)).not.toContain("Task_");
    },
  );
});
