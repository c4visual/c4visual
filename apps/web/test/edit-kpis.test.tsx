// „Kennzahlen, die wir verantworten“ and the forms „Kennzahl vorschlagen“ and „Bericht
// vorschlagen“ of Mein Bereich: the department's KPIs and reports
// linked to their pages, the forms' operations (pure), each form through the panel to one proposal
// with the planned addMeasure / addReport, the required name and a planner refusal in German and
// English, the Expert's id field, who gets the forms, and no hard-coded strings.
import type {
  CreateOperationsProposalRequest,
  EditPreview,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import { summarizeOperation } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import type { AddMeasure, AddReport, ModelElement, OrgKey } from "@c4visual/model";
import { screen, within } from "@testing-library/react";
import { createInstance, type i18n as I18n } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import {
  measureOperations,
  reportMeasures,
  reportOperations,
  reportTools,
  textLines,
} from "../src/features/edit/forms/kpi";
import { dslPath, qualifiedName } from "../src/features/views/names";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { type ApiRequest, json, openEditPanel, pasteInto, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";
import { BASE_COMMIT } from "./review-fixtures";
import { holds, previewSettled } from "./settle";

const PREVIEW_URL = "/api/v1/refs/main/edits/preview";
const PROPOSALS_URL = "/api/v1/proposals";

const AUFTRAGSEINGANG: AddMeasure = {
  op: "addMeasure",
  department: "org:vertrieb",
  name: "Auftragseingang",
  description: "Wert der im Monat bestätigten Aufträge.",
  unit: "EUR",
  direction: "up",
  target: "≥ 2 Mio. EUR",
  aliases: ["Order intake", "AE"],
};

const WOCHENBERICHT: AddReport = {
  op: "addReport",
  department: "org:vertrieb",
  name: "Wochenbericht Vertrieb",
  system: "element:crm",
  measures: ["measure:umsatz"],
  recipients: ["role:geschaeftsfuehrung.gf"],
  schedule: "wöchentlich",
};

/** The preview of one new KPI or report on main, as the server plans it. */
function kpiPreview(operation: AddMeasure | AddReport): EditPreview {
  const kind = operation.op === "addMeasure" ? "measure" : "report";
  const key = `${kind}:${operation.op === "addMeasure" ? "auftragseingang" : "wochenbericht_vertrieb"}`;
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-2030",
    files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
    changes: {
      added: [{ key, kind, department: "org:vertrieb" } as EditPreview["changes"]["added"][number]],
      removed: [],
      changed: [],
    },
    renamedKeys: {},
    introduced: [],
    resolved: [],
    names: { [key]: operation.name, "org:vertrieb": "Vertrieb" },
    parents: {},
    steps: {},
    summaries: [summarizeOperation(operation)],
    canSubmit: true,
  };
}

/** Mein Bereich of `department` with the mocked edit routes; the panel when it shows. */
async function renderArea(options: {
  readonly department?: string;
  readonly role?: "viewer" | "keyuser" | "expert";
  readonly locale?: "de" | "en";
  readonly routes?: (request: ApiRequest) => Response | undefined;
  readonly i18n?: I18n;
}) {
  const department = options.department ?? "org:vertrieb";
  return renderApp({
    url: `/r/main/my-area?department=${encodeURIComponent(department)}`,
    session: session({ role: options.role ?? "keyuser", departments: [department as OrgKey] }),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    ...(options.locale === undefined ? {} : { locale: options.locale }),
    ...(options.i18n === undefined ? {} : { i18n: options.i18n }),
    ...(options.routes === undefined ? {} : { routes: options.routes }),
  });
}

/** Preview and proposal routes that record what the page sends. */
function recording() {
  const previews: PreviewEditsRequest[] = [];
  const proposals: CreateOperationsProposalRequest[] = [];
  const routes = (request: ApiRequest): Response | undefined => {
    if (request.method !== "POST") return undefined;
    if (request.url === PREVIEW_URL) {
      const body = request.body as PreviewEditsRequest;
      previews.push(body);
      return json(200, kpiPreview(body.operations[0] as AddMeasure | AddReport));
    }
    if (request.url === PROPOSALS_URL) {
      proposals.push(request.body as CreateOperationsProposalRequest);
      return json(201, proposal(31, { origin: "form" }));
    }
    return undefined;
  };
  return { previews, proposals, routes };
}

type User = Awaited<ReturnType<typeof renderApp>>["user"];

/**
 * Opens a chips field's add menu and picks the entry starting with `name` (through the search
 * field when it has one).
 */
async function pick(user: User, field: HTMLElement, button: string, name: string) {
  within(field).getByRole("button", { name: button }).focus();
  await user.keyboard("{Enter}");
  const open = () => document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]');
  await holds(() => open() !== null);
  const menu = open() as HTMLElement;
  const search = within(menu).queryByRole("combobox");
  if (search !== null) {
    await holds(() => document.activeElement === search);
    await user.paste(name);
  }
  // Expert mode adds the DSL path to an entry's name.
  const role = search === null ? "menuitem" : "option";
  await user.click(within(menu).getByRole(role, { name: new RegExp(`^${name}`, "u") }));
  await holds(() => open() === null);
}

function chipsField(panel: HTMLElement, name: string): HTMLElement {
  const found = panel.querySelector<HTMLElement>(`[data-field='${name}']`);
  if (found === null) throw new Error(`no field ${name}`);
  return found;
}

function sendButton(panel: HTMLElement, name = "Vorschlag senden"): HTMLButtonElement {
  return within(panel).getByRole("button", { name }) as HTMLButtonElement;
}

describe("the forms' operations", () => {
  test("Kennzahl vorschlagen: trimmed texts, the lists one entry per line, nothing unset", () => {
    const input = {
      department: "org:vertrieb",
      name: " Auftragseingang ",
      definition: " Wert der im Monat bestätigten Aufträge. \n",
      unit: "EUR ",
      direction: "up",
      target: " ≥ 2 Mio. EUR",
      aliases: "Order intake\n\n  AE \nOrder intake",
      caveats: "",
      questions: " \n ",
    } as const;
    expect(measureOperations(input)).toEqual([AUFTRAGSEINGANG]);
    const bare = measureOperations({
      ...input,
      definition: "",
      unit: "",
      direction: undefined,
      target: "",
      aliases: "",
    })[0];
    expect(bare).toEqual({ op: "addMeasure", department: "org:vertrieb", name: "Auftragseingang" });
    // Expert mode: a typed id goes along; an emptied name stays for the schema to refuse.
    expect(measureOperations({ ...input, id: " ae " })[0]?.id).toBe("ae");
    expect(measureOperations({ ...input, id: "  " })[0]).not.toHaveProperty("id");
    expect(measureOperations({ ...input, name: "  " })[0]?.name).toBe("");
    expect(
      measureOperations({
        ...input,
        caveats: "Ohne Storno.\nOhne Storno.",
        questions: "Wie viel?",
      })[0],
    ).toMatchObject({ caveats: ["Ohne Storno."], questions: ["Wie viel?"] });
    expect(textLines("a\r\nb\n a ")).toEqual(["a", "b"]);
  });

  test("Bericht vorschlagen: the tool, KPIs, recipients and the rhythm as chosen", () => {
    const input = {
      department: "org:vertrieb",
      name: "Wochenbericht Vertrieb ",
      system: "element:crm",
      measures: ["measure:umsatz"],
      recipients: ["role:geschaeftsfuehrung.gf"],
      schedule: " wöchentlich ",
    } as const;
    expect(reportOperations(input)).toEqual([WOCHENBERICHT]);
    expect(
      reportOperations({ ...input, system: undefined, measures: [], recipients: [], schedule: "" }),
    ).toEqual([{ op: "addReport", department: "org:vertrieb", name: "Wochenbericht Vertrieb" }]);
  });

  test("Werkzeug: the catalog's systems, then only the department's own local tools", async () => {
    const { model } = await exampleCompiled();
    const produktion = reportTools(model, "org:produktion", "de");
    expect(produktion.catalog.some((tool) => tool.key === "element:erp")).toBe(true);
    expect(produktion.catalog.every((tool) => tool.local === undefined)).toBe(true);
    const locals = (Object.values(model.elements) as ModelElement[]).filter(
      (element) => element.kind === "system" && element.provenance.local,
    );
    expect(produktion.local.map((tool) => tool.key)).toEqual(
      locals
        .filter((element) => element.provenance.department === "org:produktion")
        .map((element) => element.key)
        .sort(),
    );
    expect(produktion.local.length).toBeGreaterThan(0);
    // Another department's local tool is never offered.
    const vertrieb = reportTools(model, "org:vertrieb", "de");
    expect(vertrieb.local.every((tool) => !produktion.local.some((o) => o.key === tool.key))).toBe(
      true,
    );
  });

  test("Kennzahlen: the department's own first, then the others by name", async () => {
    const { model } = await exampleCompiled();
    expect(
      reportMeasures(model, "org:vertrieb", "de").map((group) => [
        group.department,
        group.options.map((option) => option.key),
      ]),
    ).toEqual([
      ["org:vertrieb", ["measure:umsatz"]],
      ["org:geschaeftsfuehrung", ["measure:gutschriftenquote", "measure:nettoumsatz"]],
      ["org:logistik", ["measure:bestandsmenge"]],
    ]);
  });
});

describe("Kennzahlen und Berichte", () => {
  test("a viewer sees the department's KPIs and reports, linked, and no form", async () => {
    await renderArea({ department: "org:geschaeftsfuehrung", role: "viewer" });
    const section = await screen.findByRole("region", { name: "Kennzahlen und Berichte" });
    const measure = section.querySelector<HTMLElement>("[data-measure='measure:nettoumsatz']");
    if (measure === null) throw new Error("no KPI");
    expect(within(measure).getByRole("link", { name: "Nettoumsatz" }).getAttribute("href")).toBe(
      "/r/main/kpis/measure%3Anettoumsatz",
    );
    expect(measure.textContent).toBe("NettoumsatzEUR · Ziel: +5 % gegenüber dem Vorjahr");
    const report = section.querySelector<HTMLElement>("[data-report='report:monatsbericht']");
    if (report === null) throw new Error("no report");
    expect(
      within(report)
        .getByRole("link", { name: "Monatsbericht Geschäftsführung" })
        .getAttribute("href"),
    ).toBe("/r/main/kpis/report%3Amonatsbericht");
    expect(report.textContent).toBe("Monatsbericht GeschäftsführungERP·monatlich, 3. Werktag");
    expect(
      within(section).getByRole("link", { name: "Zu den Kennzahlen" }).getAttribute("href"),
    ).toBe("/r/main/kpis?department=org%3Ageschaeftsfuehrung");
    // Presentation only: no form, no entry (the server decides, invariant 8).
    expect(within(section).queryByRole("button", { name: "Kennzahl vorschlagen" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();
  });

  test("a report on a local tool carries „lokal“; a department without KPIs says so, in English too", async () => {
    const { unmount } = await renderArea({ department: "org:produktion", role: "viewer" });
    const section = await screen.findByRole("region", { name: "Kennzahlen und Berichte" });
    expect(
      within(section).getByText("Die Abteilung verantwortet noch keine Kennzahlen."),
    ).toBeTruthy();
    const report = section.querySelector<HTMLElement>("[data-report='report:schichtbericht']");
    expect(report?.querySelector("[data-tone='warning']")?.textContent).toBe("lokal");
    unmount();

    await renderArea({ department: "org:vertrieb", role: "viewer", locale: "en" });
    const english = await screen.findByRole("region", { name: "KPIs and reports" });
    expect(within(english).getByRole("link", { name: "Umsatz" })).toBeTruthy();
    expect(within(english).getByText("The department owns no reports yet.")).toBeTruthy();
    expect(within(english).getByRole("link", { name: "Go to the KPIs" })).toBeTruthy();
  });
});

describe("the forms in the panel", () => {
  test("a Key-User proposes a KPI from the section's „Kennzahl vorschlagen“", async () => {
    const { previews, proposals, routes } = recording();
    const { user } = await renderArea({ routes });
    const section = await screen.findByRole("region", { name: "Kennzahlen und Berichte" });
    await user.click(within(section).getByRole("button", { name: "Kennzahl vorschlagen" }));
    const panel = await screen.findByRole("region", { name: "Änderung vorschlagen" });
    await holds(
      () =>
        (within(panel).getByRole("radio", { name: "Kennzahl vorschlagen" }) as HTMLInputElement)
          .checked,
    );
    // No id for a Key-User; nothing to send before an input.
    expect(within(panel).queryByRole("textbox", { name: "ID" })).toBeNull();
    expect(sendButton(panel).disabled).toBe(true);
    expect(
      [
        ...(within(panel).getByRole("combobox", { name: "Richtung" }) as HTMLSelectElement).options,
      ].map((option) => option.text),
    ).toEqual(["nicht angegeben", "Höher ist besser", "Niedriger ist besser"]);

    await pasteInto(user, within(panel).getByRole("textbox", { name: "Name" }), "Auftragseingang");
    await pasteInto(
      user,
      within(panel).getByRole("textbox", { name: "Definition" }),
      "Wert der im Monat bestätigten Aufträge.",
    );
    await pasteInto(user, within(panel).getByRole("textbox", { name: "Einheit" }), "EUR");
    await user.selectOptions(within(panel).getByRole("combobox", { name: "Richtung" }), "up");
    await pasteInto(user, within(panel).getByRole("textbox", { name: "Ziel" }), "≥ 2 Mio. EUR");
    await pasteInto(
      user,
      within(panel).getByRole("textbox", { name: "Andere Namen" }),
      "Order intake\nAE",
    );
    await previewSettled();
    const block = await within(panel).findByRole("region", { name: "Vorschlag" });
    expect(previews.at(-1)).toEqual({ operations: [AUFTRAGSEINGANG] });
    const title = within(block).getByRole("textbox", { name: "Titel des Vorschlags" });
    expect((title as HTMLInputElement).value).toBe(
      "Kennzahl „Auftragseingang“ in Vertrieb anlegen",
    );

    await user.click(sendButton(panel));
    await within(panel).findByRole("status");
    expect(proposals).toEqual([
      {
        source: "operations",
        requestId: expect.any(String),
        title: "Kennzahl „Auftragseingang“ in Vertrieb anlegen",
        target: "main",
        base: BASE_COMMIT,
        operations: [AUFTRAGSEINGANG],
      },
    ]);
  });

  test("a Key-User proposes a report with its tool, KPIs, recipients and rhythm", async () => {
    const { previews, proposals, routes } = recording();
    const { user } = await renderArea({ routes });
    const panel = await openEditPanel(user, "Änderung vorschlagen");
    await user.click(within(panel).getByRole("radio", { name: "Bericht vorschlagen" }));
    await pasteInto(
      user,
      within(panel).getByRole("textbox", { name: "Name" }),
      "Wochenbericht Vertrieb",
    );
    await user.selectOptions(
      within(panel).getByRole("combobox", { name: "Werkzeug" }),
      "element:crm",
    );
    await pick(user, chipsField(panel, "measures"), "Kennzahl hinzufügen", "Umsatz");
    await pick(user, chipsField(panel, "recipients"), "Empfänger hinzufügen", "Geschäftsführer/in");
    await pasteInto(user, within(panel).getByRole("textbox", { name: "Rhythmus" }), "wöchentlich");
    await previewSettled();
    await within(panel).findByRole("region", { name: "Vorschlag" });
    expect(previews.at(-1)).toEqual({ operations: [WOCHENBERICHT] });

    await user.click(sendButton(panel));
    await within(panel).findByRole("status");
    expect(proposals.map((body) => body.operations)).toEqual([[WOCHENBERICHT]]);
    expect(proposals[0]?.title).toBe("Bericht „Wochenbericht Vertrieb“ in Vertrieb anlegen");
  });

  test("the required name and a name clash show at the name, in German and English", async () => {
    const clash = (request: ApiRequest) =>
      request.method === "POST" &&
      request.url === PREVIEW_URL &&
      ((request.body as PreviewEditsRequest).operations[0] as AddMeasure | undefined)?.name ===
        "Umsatz"
        ? json(422, {
            code: "invalid_edit",
            message: "id taken",
            details: { index: 0, reason: "id_taken", params: { id: "umsatz" } },
          })
        : undefined;
    for (const [locale, texts] of [
      [
        "de",
        {
          form: "Kennzahl vorschlagen",
          name: "Name",
          unit: "Einheit",
          missing: "Bitte geben Sie einen Namen ein.",
          taken: "Es gibt schon ein Element mit diesem Namen. Wählen Sie einen anderen Namen.",
          panel: "Änderung vorschlagen",
          send: "Vorschlag senden",
          fix: "Erst den Fehler beheben",
        },
      ],
      [
        "en",
        {
          form: "Propose a KPI",
          name: "Name",
          unit: "Unit",
          missing: "Please enter a name.",
          taken: "An element with this name exists already. Choose another name.",
          panel: "Propose change",
          send: "Send proposal",
          fix: "Fix the error first",
        },
      ],
    ] as const) {
      const { user, unmount } = await renderArea({ locale, routes: clash });
      const panel = await openEditPanel(user, texts.panel);
      await user.click(within(panel).getByRole("radio", { name: texts.form }));
      // A unit before any name: the name is required, and nothing is previewed.
      await pasteInto(user, within(panel).getByRole("textbox", { name: texts.unit }), "EUR");
      const name = within(panel).getByRole("textbox", { name: texts.name });
      expect(await within(panel).findByText(texts.missing)).toBeTruthy();
      expect(name.getAttribute("aria-invalid")).toBe("true");
      expect(name.getAttribute("aria-required")).toBe("true");
      expect(sendButton(panel, texts.send).disabled).toBe(true);
      expect(within(panel).getByText(texts.fix)).toBeTruthy();
      // Vertrieb's own "Umsatz" exists: the planner's refusal marks the name (no id for Key-Users).
      await pasteInto(user, name, "Umsatz");
      await previewSettled();
      expect(await within(panel).findByText(texts.taken)).toBeTruthy();
      expect(name.getAttribute("aria-invalid")).toBe("true");
      expect(sendButton(panel, texts.send).disabled).toBe(true);
      unmount();
    }
  });

  test("the report form's required name shows in German and English", async () => {
    for (const [locale, texts] of [
      [
        "de",
        {
          form: "Bericht vorschlagen",
          panel: "Änderung vorschlagen",
          rhythm: "Rhythmus",
          missing: "Bitte geben Sie einen Namen ein.",
          send: "Vorschlag senden",
        },
      ],
      [
        "en",
        {
          form: "Propose a report",
          panel: "Propose change",
          rhythm: "Rhythm",
          missing: "Please enter a name.",
          send: "Send proposal",
        },
      ],
    ] as const) {
      const { user, unmount } = await renderArea({ locale, routes: recording().routes });
      const panel = await openEditPanel(user, texts.panel);
      await user.click(within(panel).getByRole("radio", { name: texts.form }));
      await pasteInto(user, within(panel).getByRole("textbox", { name: texts.rhythm }), "monthly");
      const name = within(panel).getByRole("textbox", { name: "Name" });
      expect(await within(panel).findByText(texts.missing)).toBeTruthy();
      expect(name.getAttribute("aria-invalid")).toBe("true");
      expect(name.getAttribute("aria-required")).toBe("true");
      expect(sendButton(panel, texts.send).disabled).toBe(true);
      unmount();
    }
  });

  test("Experts get the id field with the planner's suggestion; the report form's name too", async () => {
    const { user } = await renderArea({ role: "expert", routes: recording().routes });
    const panel = await openEditPanel(user, "Änderung vorschlagen");
    await user.click(within(panel).getByRole("radio", { name: "Kennzahl vorschlagen" }));
    const id = within(panel).getByRole("textbox", { name: "ID" });
    expect(id.className).toContain("font-mono");
    await pasteInto(user, within(panel).getByRole("textbox", { name: "Name" }), "Umsatz");
    // Vertrieb's `umsatz` is taken: the planner would write `umsatz_2`.
    expect(within(panel).getByText("umsatz_2").tagName).toBe("SPAN");

    // Another form over this one's input asks first.
    await user.click(within(panel).getByRole("radio", { name: "Bericht vorschlagen" }));
    await user.click(await screen.findByRole("button", { name: "Verwerfen" }));
    await holds(
      () =>
        (within(panel).getByRole("radio", { name: "Bericht vorschlagen" }) as HTMLInputElement)
          .checked,
    );
    // A chosen KPI without a name: the name is marked as required.
    await pick(user, chipsField(panel, "measures"), "Kennzahl hinzufügen", "Nettoumsatz");
    expect(await within(panel).findByText("Bitte geben Sie einen Namen ein.")).toBeTruthy();
  });
});

// --- no hard-coded strings -----------------------------------------------------------------------

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

function markedI18n() {
  const marked = {
    ...resources.de,
    ui: mark(resources.de.ui) as LocaleResources["ui"],
    diagnostics: mark(resources.de.diagnostics) as LocaleResources["diagnostics"],
    enums: mark(resources.de.enums) as LocaleResources["enums"],
  };
  const i18n = createInstance();
  i18n.use(initReactI18next);
  void i18n.init({
    resources: { de: marked },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

/** Codes and DSL paths (Expert mode). */
const CODE = /^(?:C4V-[A-Z]+-\d{3}|[a-z_][a-z0-9_]*(?:\.[a-z0-9_]+)*)$/;

function unmarkedTexts(root: HTMLElement, known: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    const marked = text.includes("⟦") || text.includes("⟧");
    if (/\p{L}/u.test(text) && !marked && !known.has(text) && !CODE.test(text)) found.push(text);
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder], optgroup")) {
    for (const attribute of ["aria-label", "title", "placeholder", "label"]) {
      const value = element.getAttribute(attribute);
      if (value !== null && /\p{L}/u.test(value) && !value.includes("⟦")) found.push(value);
    }
  }
  return found;
}

describe("no hard-coded strings", () => {
  test("the section and both forms, for a Key-User and an Expert", async () => {
    const { model } = await exampleCompiled();
    const elements = Object.values(model.elements) as ModelElement[];
    // Company data shows as it is: names, keys, a report's schedule.
    const known = new Set([
      ...elements.flatMap((element) => [
        element.name,
        qualifiedName(model, element.key),
        element.key,
        `${element.name} · ${element.key}`,
        `${qualifiedName(model, element.key)} · ${dslPath(element.key)}`,
      ]),
      "monatlich, 3. Werktag",
    ]);
    for (const role of ["keyuser", "expert"] as const) {
      const { user, unmount } = await renderArea({
        department: "org:geschaeftsfuehrung",
        role,
        i18n: markedI18n(),
      });
      const section = await screen.findByRole("region", {
        name: "⟦Kennzahlen und Berichte⟧",
      });
      expect(unmarkedTexts(section, known)).toEqual([]);
      const panel = await openEditPanel(user, "⟦Änderung vorschlagen⟧");
      for (const form of ["⟦Kennzahl vorschlagen⟧", "⟦Bericht vorschlagen⟧"]) {
        await user.click(within(panel).getByRole("radio", { name: form }));
        expect(unmarkedTexts(panel, known)).toEqual([]);
      }
      unmount();
    }
  });
});
