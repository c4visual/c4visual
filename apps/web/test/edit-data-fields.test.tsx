// „Felder unserer Daten“ and the form „Feld vorschlagen / beschreiben“ of Mein Bereich
// (ADR-0041): which data a department describes the fields of (its maintained groups and the
// records its steps write), the operations (pure), the card for a viewer in German and English, the
// form proposing a new field and describing an existing one through the panel, with type, key,
// references and the leading system as text and never as a control, the entries of the object and
// record pages' „Felder“ sections, and no hard-coded strings.
import type {
  CreateOperationsProposalRequest,
  EditPreview,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import { summarizeOperation } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import type { EditOperation, ModelElement, OrgKey } from "@c4visual/model";
import { screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import {
  DESCRIBED_ATTRIBUTES,
  departmentFieldHolders,
  describeFieldOperations,
  describeFieldStart,
  holderDepartments,
  newFieldOperations,
  roundTrips,
  valuesOf,
  valuesText,
} from "../src/features/edit/forms/data-fields";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { type ApiRequest, json, pasteInto, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";
import { BASE_COMMIT } from "./review-fixtures";
import { holds, previewSettled, viewsSettled } from "./settle";

const PREVIEW_URL = "/api/v1/refs/main/edits/preview";
const PROPOSALS_URL = "/api/v1/proposals";
const compare = new Intl.Collator("de").compare;

/** The preview of field operations on main, as the server plans them (one catalog file). */
function fieldPreview(operations: readonly EditOperation[]): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-2031",
    files: [{ path: "catalog/masterdata.c4v", change: "modified" }],
    changes: { added: [], removed: [], changed: [] },
    renamedKeys: {},
    introduced: [],
    resolved: [],
    names: {},
    parents: {},
    steps: {},
    summaries: operations.map((operation) => summarizeOperation(operation)),
    canSubmit: true,
  };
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
      return json(200, fieldPreview(body.operations));
    }
    if (request.url === PROPOSALS_URL) {
      proposals.push(request.body as CreateOperationsProposalRequest);
      return json(201, proposal(32, { origin: "form" }));
    }
    return undefined;
  };
  return { previews, proposals, routes };
}

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

/** Mein Bereich of `department` (`search` appended), with the mocked edit routes. */
async function renderArea(options: {
  readonly department?: string;
  readonly role?: "viewer" | "keyuser" | "expert";
  readonly locale?: "de" | "en";
  readonly search?: string;
  readonly routes?: (request: ApiRequest) => Response | undefined;
  readonly i18n?: ReturnType<typeof markedI18n>;
}) {
  const department = options.department ?? "org:vertrieb";
  return renderApp({
    url: `/r/main/my-area?department=${encodeURIComponent(department)}${options.search ?? ""}`,
    session: session({ role: options.role ?? "keyuser", departments: [department as OrgKey] }),
    workspace: await workspace(),
    ...(options.locale === undefined ? {} : { locale: options.locale }),
    ...(options.i18n === undefined ? {} : { i18n: options.i18n }),
    ...(options.routes === undefined ? {} : { routes: options.routes }),
  });
}

function sendButton(panel: HTMLElement, name = "Vorschlag senden"): HTMLButtonElement {
  return within(panel).getByRole("button", { name }) as HTMLButtonElement;
}

/** The label of every control in the panel but its radios, before a preview shows VORSCHLAG. */
function controlNames(panel: HTMLElement): string[] {
  const controls = panel.querySelectorAll<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >("input:not([type='radio']), select, textarea");
  return [...controls].map(
    (control) => control.labels?.[0]?.textContent ?? control.getAttribute("aria-label") ?? "",
  );
}

/** The read-only „Pflegt die IT“ block as [name, value] pairs. */
function itFacts(panel: HTMLElement): [string, string][] {
  const block = panel.querySelector("[data-it-facts]");
  if (block === null) throw new Error("no IT facts");
  return [...block.querySelectorAll("[data-fact]")].map((fact) => [
    fact.getAttribute("data-fact") ?? "",
    fact.querySelector("dd")?.textContent ?? "",
  ]);
}

describe("which data a department describes the fields of", () => {
  test("Vertrieb: its maintained groups, then the records its steps write, a line through its header", async () => {
    const { model } = await exampleCompiled();
    const holders = departmentFieldHolders(model, "org:vertrieb", compare);
    expect(holders.map((holder) => [holder.kind, holder.key])).toEqual([
      ["masterData", "data:kunde.kaufmaennisch"],
      ["masterData", "data:kunde.kontakt"],
      ["masterData", "data:material.vertrieb"],
      ["transactionData", "data:angebot"],
      ["transactionData", "data:rechnung"],
      ["transactionData", "data:kundenauftrag"],
      ["transactionData", "data:lieferschein"],
      ["transactionData", "data:rechnungsposition"],
    ]);
    const contact = holders.find((holder) => holder.key === "data:kunde.kontakt");
    expect(contact?.fields.map((field) => field.name)).toEqual(["Kundennummer", "Branche"]);
    expect(contact?.leading).toEqual(["element:crm"]);
    // A line is created with its header: the Ausgangsrechnung's origin.
    expect(holders.find((holder) => holder.key === "data:rechnungsposition")?.leading).toEqual([
      "element:erp",
    ]);
    // Einkauf's data is not Vertrieb's; a reading department's neither.
    const einkauf = departmentFieldHolders(model, "org:einkauf", compare).map((h) => h.key);
    expect(einkauf).toContain("data:bestellung");
    expect(holders.map((holder) => holder.key)).not.toContain("data:bestellung");
    expect(holderDepartments(model, "data:kunde.kontakt")).toEqual(["org:vertrieb"]);
    expect(holderDepartments(model, "data:kunde")).toEqual([]);
  });

  test("a new field: name, meaning, code list, aliases and caveats; never type, key, references", () => {
    expect(
      newFieldOperations({
        holder: "data:kunde.kontakt",
        name: " Region ",
        meaning: " Vertriebsregion des Kunden. ",
        values: "N = Nord\n\nS = Süd \n N = Nord\nW",
        aliases: "Gebiet\nGebiet",
        caveats: "",
      }),
    ).toEqual([
      {
        op: "addField",
        data: "data:kunde.kontakt",
        name: "Region",
        description: "Vertriebsregion des Kunden.",
        values: [{ code: "N", label: "Nord" }, { code: "S", label: "Süd" }, { code: "W" }],
        aliases: ["Gebiet"],
      },
    ]);
    const bare = newFieldOperations({
      holder: "data:rechnung",
      name: "Skonto",
      id: " skonto ",
      meaning: "",
      values: "",
      aliases: "",
      caveats: "",
    });
    expect(bare).toEqual([{ op: "addField", data: "data:rechnung", name: "Skonto", id: "skonto" }]);
    for (const key of ["type", "keyField", "unit", "unitField", "references"]) {
      expect(bare[0]).not.toHaveProperty(key);
    }
    // The code list round-trips; two lines with one code stay for the schema to refuse.
    const list = [{ code: "MB", label: "Maschinenbau" }, { code: "SO" }];
    expect(valuesOf(valuesText(list))).toEqual(list);
    expect(valuesOf("A = x\nA = y")).toEqual([
      { code: "A", label: "x" },
      { code: "A", label: "y" },
    ]);
  });

  test("describing a field: one setElementField per changed attribute, an emptied one removed", async () => {
    const { model } = await exampleCompiled();
    const contact = departmentFieldHolders(model, "org:vertrieb", compare).find(
      (holder) => holder.key === "data:kunde.kontakt",
    );
    const nummer = contact?.fields.find((field) => field.field === "field:kunde.nummer");
    if (nummer === undefined) throw new Error("no field");
    const same = {
      meaning: "Eindeutige Nummer des Kunden, vom CRM vergeben.",
      values: "",
      aliases: "Debitorennummer",
      caveats: "",
    };
    expect(describeFieldOperations({ field: nummer, ...same })).toEqual([]);
    expect(
      describeFieldOperations({
        field: nummer,
        ...same,
        meaning: " ",
        values: "K = Kunde",
        caveats: "Altkunden haben fünfstellige Nummern.",
      }).map((entry) => [entry.attribute, entry.operation]),
    ).toEqual([
      ["description", { op: "setElementField", element: "field:kunde.nummer", description: null }],
      [
        "values",
        {
          op: "setElementField",
          element: "field:kunde.nummer",
          values: [{ code: "K", label: "Kunde" }],
        },
      ],
      [
        "caveats",
        {
          op: "setElementField",
          element: "field:kunde.nummer",
          caveats: ["Altkunden haben fünfstellige Nummern."],
        },
      ],
    ]);
    expect(
      describeFieldOperations({ field: nummer, ...same, aliases: "" }).map(
        (entry) => entry.operation,
      ),
    ).toEqual([{ op: "setElementField", element: "field:kunde.nummer", aliases: [] }]);
  });

  test("an untouched attribute sends nothing, also a stored list the textareas cannot show unchanged", async () => {
    const { model } = await exampleCompiled();
    const contact = departmentFieldHolders(model, "org:vertrieb", compare).find(
      (holder) => holder.key === "data:kunde.kontakt",
    );
    const nummer = contact?.fields.find((field) => field.field === "field:kunde.nummer");
    if (nummer === undefined) throw new Error("no field");
    // As the DSL keeps them: a code with "=", an empty label, an alias with a space at its end,
    // a doubled alias, a caveat with a line break.
    const odd = {
      ...nummer,
      values: [
        { code: ">=100", label: "Großabnehmer" },
        { code: "MB", label: "" },
      ],
      aliases: ["Kd-Nr ", "Kd-Nr "],
      caveats: ["Erste Zeile\nzweite Zeile"],
    };
    expect(DESCRIBED_ATTRIBUTES.map((attribute) => roundTrips(odd, attribute))).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(DESCRIBED_ATTRIBUTES.map((attribute) => roundTrips(nummer, attribute))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    const start = describeFieldStart(odd);
    expect(describeFieldOperations({ field: odd, ...start })).toEqual([]);
    // Only the meaning was typed: only the meaning goes, never `value ">" "100 = Großabnehmer"`.
    expect(
      describeFieldOperations({ field: odd, ...start, meaning: "Größe des Kunden." }).map(
        (entry) => entry.operation,
      ),
    ).toEqual([
      { op: "setElementField", element: "field:kunde.nummer", description: "Größe des Kunden." },
    ]);
    // A list that does not read back is read-only in the form; its text never becomes a change.
    expect(describeFieldOperations({ field: odd, ...start, values: "K = Kunde" })).toEqual([]);
    // A field whose stored text has a space more than the form shows: untouched, nothing goes.
    const spaced = { ...nummer, description: " Eindeutige Nummer. " };
    expect(describeFieldOperations({ field: spaced, ...describeFieldStart(spaced) })).toEqual([]);
  });
});

describe("Unsere Daten (fields)", () => {
  test("a viewer sees the department's groups and records with their fields, linked, and no form", async () => {
    await renderArea({ role: "viewer" });
    const section = await screen.findByRole("region", { name: "Unsere Daten" });
    const contact = section.querySelector<HTMLElement>("[data-holder='data:kunde.kontakt']");
    if (contact === null) throw new Error("no group");
    expect(
      within(contact)
        .getByRole("link", { name: "Kundenstamm · Kontakt- und Vertriebsdaten" })
        .getAttribute("href"),
    ).toBe("/r/main/masterdata/kunde");
    expect(contact.textContent).toBe(
      "Kundenstamm · Kontakt- und Vertriebsdaten2 Felder · Kundennummer, Branche",
    );
    expect(
      section.querySelector("[data-holder='data:kunde.kaufmaennisch']")?.textContent,
    ).toContain("Noch keine Felder.");
    const invoice = section.querySelector<HTMLElement>("[data-holder='data:rechnung']");
    // A viewer reads in Management mode: Bewegungsdaten pages stay out of it.
    expect(within(invoice as HTMLElement).queryByRole("link")).toBeNull();
    expect(invoice?.querySelector("b")?.textContent).toBe("Ausgangsrechnung");
    expect(invoice?.textContent).toContain("8 Felder · Rechnungsnummer, Rechnungsdatum");
    expect(section.querySelector("[data-holder='data:bestellung']")).toBeNull();
    expect(within(section).queryByRole("button", { name: "Feld vorschlagen" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();
  });

  test("in English, and a department without data says so", async () => {
    const { unmount } = await renderArea({ role: "viewer", locale: "en" });
    const section = await screen.findByRole("region", { name: "Our data" });
    expect(within(section).getByText("Master data")).toBeTruthy();
    expect(section.querySelector("[data-holder='data:kunde.kontakt']")?.textContent).toContain(
      "2 fields · Kundennummer, Branche",
    );
    unmount();
    await renderArea({ role: "viewer", department: "org:it" });
    const empty = await screen.findByRole("region", { name: "Unsere Daten" });
    expect(within(empty).getByText("Die Abteilung pflegt keine Stammdaten.")).toBeTruthy();
    expect(
      within(empty).getByText("Die Prozesse der Abteilung schreiben keine Bewegungsdaten."),
    ).toBeTruthy();
  });
});

describe("Feld vorschlagen / beschreiben", () => {
  test("a Key-User proposes a new field; type, key, references and leading system are no control", async () => {
    const { previews, proposals, routes } = recording();
    const { user } = await renderArea({ routes });
    const section = await screen.findByRole("region", { name: "Unsere Daten" });
    // KeyUser mode links a record to its page.
    expect(
      within(section.querySelector("[data-holder='data:rechnung']") as HTMLElement)
        .getByRole("link", { name: "Ausgangsrechnung" })
        .getAttribute("href"),
    ).toBe("/r/main/masterdata/rechnung");
    await user.click(within(section).getByRole("button", { name: "Feld vorschlagen" }));
    const panel = await screen.findByRole("region", { name: "Änderung vorschlagen" });
    await holds(
      () =>
        (
          within(panel).getByRole("radio", {
            name: "Feld vorschlagen / beschreiben",
          }) as HTMLInputElement
        ).checked,
    );
    expect(
      (within(panel).getByRole("radio", { name: "Neues Feld vorschlagen" }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    await user.selectOptions(
      within(panel).getByRole("combobox", { name: "Daten" }),
      "data:kunde.kontakt",
    );
    // Only what a key user describes; no id for a Key-User; nothing to send before an input.
    expect(controlNames(panel)).toEqual([
      "Daten",
      "Name",
      "Bedeutung",
      "Werte",
      "Andere Namen",
      "Hinweise",
    ]);
    expect(itFacts(panel)).toEqual([["leading", "CRM"]]);
    expect(sendButton(panel).disabled).toBe(true);

    await pasteInto(user, within(panel).getByRole("textbox", { name: "Name" }), "Region");
    await pasteInto(
      user,
      within(panel).getByRole("textbox", { name: "Bedeutung" }),
      "Vertriebsregion des Kunden.",
    );
    await pasteInto(
      user,
      within(panel).getByRole("textbox", { name: "Werte" }),
      "N = Nord\nS = Süd",
    );
    await previewSettled();
    await within(panel).findByRole("region", { name: "Vorschlag" });
    const added = {
      op: "addField",
      data: "data:kunde.kontakt",
      name: "Region",
      description: "Vertriebsregion des Kunden.",
      values: [
        { code: "N", label: "Nord" },
        { code: "S", label: "Süd" },
      ],
    };
    expect(previews.at(-1)).toEqual({ operations: [added] });
    await user.click(sendButton(panel));
    await within(panel).findByRole("status");
    expect(proposals.map((body) => body.operations)).toEqual([[added]]);
  });

  test("a Key-User describes an existing field, filled with what it holds", async () => {
    const { previews, proposals, routes } = recording();
    const { user } = await renderArea({ routes });
    const section = await screen.findByRole("region", { name: "Unsere Daten" });
    await user.click(within(section).getByRole("button", { name: "Feld beschreiben" }));
    const panel = await screen.findByRole("region", { name: "Änderung vorschlagen" });
    await holds(
      () =>
        (
          within(panel).getByRole("radio", {
            name: "Vorhandenes Feld beschreiben",
          }) as HTMLInputElement
        ).checked,
    );
    // „Feld beschreiben“ starts on the first data with fields.
    const data = within(panel).getByRole("combobox", { name: "Daten" }) as HTMLSelectElement;
    expect(data.value).toBe("data:kunde.kontakt");
    // A group without fields offers only a new field.
    await user.selectOptions(data, "data:kunde.kaufmaennisch");
    const describe = within(panel).getByRole("radio", {
      name: "Vorhandenes Feld beschreiben",
    }) as HTMLInputElement;
    expect(
      (within(panel).getByRole("radio", { name: "Neues Feld vorschlagen" }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(describe.disabled).toBe(true);
    expect(within(panel).getByText("Diese Daten haben noch keine Felder.")).toBeTruthy();
    await user.selectOptions(data, "data:kunde.kontakt");
    await user.click(describe);
    await user.selectOptions(
      within(panel).getByRole("combobox", { name: "Feld" }),
      "field:kunde.branche",
    );
    expect(controlNames(panel)).toEqual([
      "Daten",
      "Feld",
      "Bedeutung",
      "Werte",
      "Andere Namen",
      "Hinweise",
    ]);
    expect(
      (within(panel).getByRole("textbox", { name: "Werte" }) as HTMLTextAreaElement).value,
    ).toBe("MB = Maschinenbau\nAU = Automotive\nSO");
    // What stays with IT shows as text.
    expect(itFacts(panel)).toEqual([
      ["type", "Code"],
      ["key", "nein"],
      ["references", "nicht angegeben"],
      ["leading", "CRM"],
    ]);
    expect(within(panel).getByText(/pflegt die IT; der Vorschlag ändert sie nicht/u)).toBeTruthy();
    // Untouched: nothing to propose.
    expect(sendButton(panel).disabled).toBe(true);

    await pasteInto(
      user,
      within(panel).getByRole("textbox", { name: "Bedeutung" }),
      "Branche des Kunden für die Vertriebsplanung.",
    );
    const values = within(panel).getByRole("textbox", { name: "Werte" });
    await user.clear(values);
    await user.paste("MB = Maschinenbau\nAU = Automotive\nSO = Sonstige");
    await previewSettled();
    await within(panel).findByRole("region", { name: "Vorschlag" });
    const described = [
      {
        op: "setElementField",
        element: "field:kunde.branche",
        description: "Branche des Kunden für die Vertriebsplanung.",
      },
      {
        op: "setElementField",
        element: "field:kunde.branche",
        values: [
          { code: "MB", label: "Maschinenbau" },
          { code: "AU", label: "Automotive" },
          { code: "SO", label: "Sonstige" },
        ],
      },
    ];
    expect(previews.at(-1)).toEqual({ operations: described });
    await user.click(sendButton(panel));
    await within(panel).findByRole("status");
    expect(proposals.map((body) => body.operations)).toEqual([described]);
  });

  test("a record's page links into the form; ?data opens it on that record, describing", async () => {
    const { routes } = recording();
    const { unmount } = await renderApp({
      url: "/r/main/masterdata/rechnung",
      session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
      workspace: await workspace(),
    });
    const fields = await screen.findByRole("region", { name: "Felder" });
    expect(
      within(fields).getByRole("link", { name: "Feld beschreiben" }).getAttribute("href"),
    ).toBe("/r/main/my-area?department=org%3Avertrieb&data=data%3Arechnung&describe=true");
    expect(
      within(fields).getByRole("link", { name: "Feld vorschlagen" }).getAttribute("href"),
    ).toBe("/r/main/my-area?department=org%3Avertrieb&data=data%3Arechnung");
    unmount();

    await renderArea({ routes, search: "&data=data%3Arechnung&describe=true" });
    const panel = await screen.findByRole("region", { name: "Änderung vorschlagen" });
    await holds(
      () =>
        (
          within(panel).queryByRole("radio", {
            name: "Vorhandenes Feld beschreiben",
          }) as HTMLInputElement | null
        )?.checked === true,
    );
    expect(
      (within(panel).getByRole("combobox", { name: "Daten" }) as HTMLSelectElement).value,
    ).toBe("data:rechnung");
    expect((within(panel).getByRole("combobox", { name: "Feld" }) as HTMLSelectElement).value).toBe(
      "field:rechnung.nummer",
    );
    expect(itFacts(panel)).toEqual([
      ["type", "nicht angegeben"],
      ["key", "ja"],
      ["references", "nicht angegeben"],
      ["leading", "ERP"],
    ]);
  });

  test("the object page offers the entries only on the groups of the Key-User's department", async () => {
    const { queryClient } = await renderApp({
      url: "/r/main/masterdata/material",
      session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
      workspace: await workspace(),
    });
    const fields = await screen.findByRole("region", { name: "Felder" });
    const own = fields.querySelector<HTMLElement>("[data-group='data:material.vertrieb']");
    expect(
      within(own as HTMLElement)
        .getByRole("link", { name: "Feld vorschlagen" })
        .getAttribute("href"),
    ).toBe("/r/main/my-area?department=org%3Avertrieb&data=data%3Amaterial.vertrieb");
    // No fields yet: nothing to describe.
    expect(within(own as HTMLElement).queryByRole("link", { name: "Feld beschreiben" })).toBeNull();
    const other = fields.querySelector<HTMLElement>("[data-group='data:material.einkauf']");
    expect(other?.querySelector("[data-field-entries]")).toBeNull();
    await viewsSettled(queryClient);
  });

  test("in English", async () => {
    const { user } = await renderArea({ locale: "en", routes: recording().routes });
    const section = await screen.findByRole("region", { name: "Our data" });
    await user.click(within(section).getByRole("button", { name: "Describe a field" }));
    const panel = await screen.findByRole("region", { name: "Propose change" });
    await holds(
      () =>
        (
          within(panel).getByRole("radio", {
            name: "Describe an existing field",
          }) as HTMLInputElement
        ).checked,
    );
    expect(controlNames(panel)).toEqual([
      "Data",
      "Field",
      "Meaning",
      "Values",
      "Other names",
      "Caveats",
    ]);
    expect(within(panel).getByText("Maintained by IT")).toBeTruthy();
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
  test("the card and the form, for a Key-User and an Expert", async () => {
    const { model } = await exampleCompiled();
    const elements = Object.values(model.elements) as ModelElement[];
    // Company data shows as it is: names, keys, the code list's text and the field lists.
    const holders = departmentFieldHolders(model, "org:vertrieb", compare);
    const known = new Set([
      ...elements.flatMap((element) => [element.name, element.key]),
      ...holders.flatMap((holder) => {
        const names = holder.fields.map((field) => field.name);
        const name =
          holder.kind === "masterData" && holder.key !== holder.object
            ? `${model.elements[holder.object]?.name} · ${model.elements[holder.key]?.name}`
            : (model.elements[holder.key]?.name ?? "");
        return [
          name,
          names.join(", "),
          `${name} · ${holder.key.slice("data:".length)}`,
          ...holder.fields.map((field) => `${field.name} · ${field.field.slice("field:".length)}`),
          ...holder.fields.flatMap((field) => [
            field.description ?? "",
            valuesText(field.values),
            field.aliases.join("\n"),
            field.caveats.join("\n"),
          ]),
        ];
      }),
    ]);
    for (const role of ["keyuser", "expert"] as const) {
      const { user, unmount } = await renderArea({ role, i18n: markedI18n() });
      const section = await screen.findByRole("region", { name: "⟦Unsere Daten⟧" });
      // The card without its Stammdaten table (the model's names, edit-masterdata.test.tsx).
      const card = section.cloneNode(true) as HTMLElement;
      card.querySelector("table")?.remove();
      expect(unmarkedTexts(card, known)).toEqual([]);
      await user.click(within(section).getByRole("button", { name: "⟦Feld beschreiben⟧" }));
      const panel = await screen.findByRole("region", { name: "⟦Änderung vorschlagen⟧" });
      await holds(() => panel.querySelector("[data-it-facts]") !== null);
      expect(unmarkedTexts(panel, known)).toEqual([]);
      await user.click(within(panel).getByRole("radio", { name: "⟦Neues Feld vorschlagen⟧" }));
      expect(unmarkedTexts(panel, known)).toEqual([]);
      unmount();
    }
  });
});
