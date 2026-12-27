// "Mein Bereich": the department data of the KeyUser design from the compiled example, the
// page for a KeyUser of Vertrieb, and the department select for everyone without one department.
import { compile } from "@c4visual/engine";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { departmentArea, myAreaDepartment } from "../src/features/my-area/my-area-data";
import { parseMyAreaSearch } from "../src/features/my-area/my-area-page";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { currentPath, renderApp, session } from "./helpers";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

const VERTRIEB_KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });

/** The labels of the cards in `selector` (the content grid or the rail), in order. */
function topRegions(selector: string): (string | null)[] {
  return [...(document.querySelector(selector)?.querySelectorAll("section[aria-label]") ?? [])]
    .filter((section) => section.parentElement?.closest("section") === null)
    .map((section) => section.getAttribute("aria-label"));
}

/** The accessible name of a card (its `aria-label`). */
function regionName(section: Element): string | null {
  return section.getAttribute("aria-label");
}

describe("department data", () => {
  test("the department: URL, then the user's scope, then the model's first", async () => {
    const { model } = await exampleCompiled();
    expect(myAreaDepartment(model, "org:logistik", ["org:vertrieb"])).toBe("org:logistik");
    expect(myAreaDepartment(model, "org:nirgendwo", ["org:vertrieb"])).toBe("org:vertrieb");
    expect(myAreaDepartment(model, undefined, ["org:nirgendwo", "org:vertrieb"])).toBe(
      "org:vertrieb",
    );
    expect(myAreaDepartment(model, undefined, [])).toBe("org:einkauf");
    expect(myAreaDepartment({ ...model, elements: {} }, undefined, [])).toBeUndefined();
  });

  test("Vertrieb: roles, processes, foreign steps, owned systems, Stammdaten, findings", async () => {
    const area = departmentArea(await exampleCompiled(), "org:vertrieb");
    if (area === undefined) throw new Error("no Vertrieb");
    expect(area.roles.map(({ role, uses }) => [role.key, role.count, uses])).toEqual([
      ["role:vertrieb.aussendienst", 5, ["element:crm"]],
      [
        "role:vertrieb.innendienst",
        7,
        ["element:crm", "element:erp.vertrieb", "element:erp.fibu", "element:dms"],
      ],
    ]);
    expect(area.people).toBe(12);
    expect(area.sites).toEqual(["org:werk_a"]);
    expect(area.partOf).toBe("org:geschaeftsfuehrung");
    expect(area.processes.map((summary) => summary.process.key)).toEqual(["process:o2c"]);
    // The Versand lane of Order-to-Cash belongs to Logistik.
    expect(area.foreignSteps).toEqual([
      { department: "org:logistik", roles: ["role:logistik.versand"], steps: 2 },
    ]);
    expect(area.ownedSystems).toEqual(["element:crm", "element:webshop"]);
    expect(area.maintained.map((row) => row.group.key)).toEqual([
      "data:kunde.kaufmaennisch",
      "data:kunde.kontakt",
      "data:material.vertrieb",
    ]);
    // The object-level consumer without an interface (C4V-MD-003) concerns every group of it.
    expect(area.maintained.map((row) => row.findings.map((finding) => finding.code))).toEqual([
      ["C4V-MD-003"],
      ["C4V-MD-003"],
      [],
    ]);
    // Its folder (the Medienbruch, the quote outside the target, the missing instruction, its KPI), Stammdaten and an interface it owns: as on the design.
    expect(area.findings.map((finding) => [finding.code, finding.target])).toEqual(
      expect.arrayContaining([
        ["C4V-DOC-006", "process:o2c"],
        ["C4V-VS-010", "process:o2c"],
        ["C4V-PR-003", "process:o2c"],
        ["C4V-KPI-001", "measure:umsatz"],
        ["C4V-KPI-002", "measure:umsatz"],
        ["C4V-KPI-008", "measure:umsatz"],
        ["C4V-MD-003", "data:kunde"],
        ["C4V-IF-002", "interface:erp_webshop_preise"],
      ]),
    );
    expect(area.findings).toHaveLength(8);
    expect(departmentArea(await exampleCompiled(), "org:nirgendwo")).toBeUndefined();
  });

  test("the search keeps an org key and drops anything else", () => {
    expect(parseMyAreaSearch({ department: "org:vertrieb" })).toEqual({
      department: "org:vertrieb",
    });
    expect(parseMyAreaSearch({ department: "vertrieb" })).toEqual({ department: undefined });
  });
});

describe("Mein Bereich page", () => {
  test("a KeyUser of Vertrieb sees the design's panels for Vertrieb", async () => {
    await renderApp({
      url: "/r/main/my-area",
      session: VERTRIEB_KEYUSER,
      workspace: await workspace(),
    });

    expect(await screen.findByRole("heading", { level: 1, name: "Vertrieb" })).toBeTruthy();
    expect(
      screen.getByText("2 Rollen · 12 Personen · Werk A · Teil von: Geschäftsführung"),
    ).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(
      within(nav).getByRole("link", { name: "Mein Bereich" }).getAttribute("aria-current"),
    ).toBe("page");
    // One department in scope: no select.
    expect(screen.queryByRole("combobox", { name: "Abteilung" })).toBeNull();
    // No process button in the header; processes open from „Meine Prozesse“.
    expect(screen.queryByRole("link", { name: "Order-to-Cash öffnen" })).toBeNull();
    const actions = screen.getByRole("button", { name: "Änderung vorschlagen" }).parentElement;
    expect([...(actions?.children ?? [])].map((node) => node.textContent)).toEqual([
      "Änderung vorschlagen",
    ]);

    const processes = screen.getByRole("region", { name: "Meine Prozesse" });
    expect(
      within(processes)
        .getByRole("link", { name: /Order-to-Cash/ })
        .getAttribute("href"),
    ).toBe("/r/main/process/o2c");
    expect(
      within(processes).getByText("2 Schritte übernimmt Logistik (Rolle Versandmitarbeiter/in)."),
    ).toBeTruthy();

    const usage = screen.getByRole("region", { name: "Rollen und Systeme" });
    expect(within(usage).getByRole("heading", { name: "Wer nutzt was" })).toBeTruthy();
    const innendienst = usage.querySelector("[data-role='role:vertrieb.innendienst']");
    expect(innendienst?.textContent).toBe(
      "Vertriebsinnendienst · 7CRMERP · VertriebERP · FinanzbuchhaltungDMS",
    );
    const owns = within(usage).getByText(/Wir sind Eigentümer von/);
    expect(owns.textContent).toBe("Wir sind Eigentümer von CRM und Ersatzteil-Webshop.");
    expect([...owns.querySelectorAll("b")].map((node) => node.textContent)).toEqual([
      "CRM",
      "Ersatzteil-Webshop",
    ]);

    const masterData = screen.getByRole("region", { name: "Unsere Daten" });
    // Each cell's text as shown (its first child; the second is FitText's hidden copy).
    const rows = within(masterData)
      .getAllByRole("row")
      .slice(1)
      .map((row) =>
        within(row)
          .getAllByRole("cell")
          .map((cell) => cell.firstElementChild?.textContent),
      );
    expect(rows).toEqual([
      ["Kundenstamm · Kaufmännische Daten", "ERP", "Ersatzteil-Webshop fehlt"],
      ["Kundenstamm · Kontakt- und Vertriebsdaten", "CRM", "Ersatzteil-Webshop fehlt"],
      ["Materialstamm · Vertriebsdaten", "ERP", "keine Befunde"],
    ]);
    expect(
      within(masterData).getByRole("link", { name: "Zur Datenhoheitsmatrix" }).getAttribute("href"),
    ).toBe("/r/main/masterdata/data-ownership");

    const review = screen.getByRole("region", { name: "Zu prüfen" });
    expect(within(review).getByRole("heading", { level: 2 }).textContent).toBe("Zu prüfen · 8");
    // By kind (#573), each with its number.
    const kinds = within(review)
      .getAllByRole("heading", { level: 3 })
      .map(({ textContent }) => textContent?.split(" · ") ?? []);
    expect(kinds.map(([kind]) => kind).sort()).toEqual([
      "Dokumente",
      "Kennzahlen",
      "Prozesse",
      "Schnittstellen",
      "Stammdaten",
      "Wertströme",
    ]);
    expect(kinds.reduce((sum, [, count]) => sum + Number(count), 0)).toBe(8);
    expect(
      [...review.querySelectorAll("[data-code]")].map((card) => card.getAttribute("data-code")),
    ).toEqual(
      expect.arrayContaining([
        "C4V-PR-003",
        "C4V-KPI-001",
        "C4V-KPI-002",
        "C4V-KPI-008",
        "C4V-MD-003",
        "C4V-IF-002",
      ]),
    );
    // KeyUsers read names, not codes or keys.
    expect(within(review).queryByText("C4V-PR-003")).toBeNull();
    expect(screen.queryByText("org:vertrieb")).toBeNull();

    // The content cards in two columns that share no rows, the
    // rail beside them with "Zu prüfen" and "Meine Vorschläge"; no form open, so no card
    // "Änderung vorschlagen". jsdom has no layout, so the classes stand for it (the boxes:
    // e2e/my-area.spec.ts).
    const grid = document.querySelector("[data-content-grid]");
    const gridClasses = grid?.className.split(" ") ?? [];
    expect(gridClasses).toEqual(
      expect.arrayContaining([
        "flex",
        "flex-col",
        "@min-[44rem]:flex-row",
        "@min-[44rem]:items-start",
      ]),
    );
    // No row grid: a card in one column is never pushed below a taller card in the other.
    expect(gridClasses.filter((name) => /(^|:)grid/.test(name))).toEqual([]);
    const columns = [...document.querySelectorAll<HTMLElement>("[data-content-column]")];
    expect(columns.map((column) => column.parentElement)).toEqual([grid, grid]);
    for (const column of columns) {
      // Each card stacks right below the one above it with the 16px gap, at its own height.
      expect(column.className.split(" ")).toEqual(
        expect.arrayContaining(["flex", "flex-col", "gap-4", "@min-[44rem]:flex-1"]),
      );
      expect([...column.children].every((child) => child.matches("section[aria-label]"))).toBe(
        true,
      );
    }
    expect(columns.map((column) => [...column.children].map(regionName))).toEqual([
      ["Meine Prozesse", "Unsere Anleitungen"],
      ["Rollen und Systeme", "Unsere Daten", "Kennzahlen und Berichte"],
    ]);
    // The reading and keyboard order is the visual one: the left column, then the middle one top
    // to bottom, then the rail (also the one column of a narrow window); no CSS order moves a card.
    expect(topRegions("[data-content-grid]")).toEqual([
      "Meine Prozesse",
      "Unsere Anleitungen",
      "Rollen und Systeme",
      "Unsere Daten",
      "Kennzahlen und Berichte",
    ]);
    const page = document.querySelector("[data-my-area]");
    expect(
      [...(page?.querySelectorAll("*") ?? [])].filter((node) =>
        /(^|\s|:)order-/.test(node.getAttribute("class") ?? ""),
      ),
    ).toEqual([]);
    expect(page?.lastElementChild?.matches("[data-rail]")).toBe(true);
    await screen.findByRole("region", { name: "Meine Vorschläge" });
    expect(topRegions("[data-rail]")).toEqual(["Zu prüfen", "Meine Vorschläge"]);
    expect(document.querySelector("[data-rail]")?.className.split(" ")).toEqual(
      expect.arrayContaining(["@min-[68rem]:sticky", "@min-[68rem]:overflow-y-auto"]),
    );
    expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Änderung vorschlagen" })).toHaveLength(1);
  });

  test("a process of a value stream without an instruction is a warning that opens it (C4V-DOC-006)", async () => {
    await renderApp({
      url: "/r/main/my-area",
      session: VERTRIEB_KEYUSER,
      workspace: await workspace(),
    });
    const findings = within(await screen.findByRole("region", { name: /^Zu prüfen/ }));
    const link = findings.getByRole("link", { name: "Prozess öffnen" });
    expect(link.getAttribute("href")).toBe("/r/main/process/o2c");
    const card = link.closest("li, article, [data-finding]") ?? link.parentElement?.parentElement;
    expect(card?.textContent).toContain("Warnung");
    expect(card?.textContent).toContain("Der Prozess „Order-to-Cash“ auf dem Abschnitt „Auftrag“");
  });

  test("„Unsere Daten“: the Stammdaten we maintain and their fields, then our Bewegungsdaten", async () => {
    await renderApp({
      url: "/r/main/my-area",
      session: VERTRIEB_KEYUSER,
      workspace: await workspace(),
    });
    const data = await screen.findByRole("region", { name: "Unsere Daten" });
    expect(within(data).getByRole("heading", { level: 2 }).textContent).toBe("Unsere Daten");
    expect(within(data).getByRole("button", { name: "Pflege ändern" })).toBeTruthy();
    expect(
      within(data)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(["Stammdaten", "Bewegungsdaten"]);
    // The table first, then each maintained group with its fields, then the records.
    const order = [...data.querySelectorAll("table, h3, [data-holder]")].map((node) =>
      node.tagName === "TABLE" ? "table" : (node.getAttribute("data-holder") ?? node.textContent),
    );
    expect(order).toEqual([
      "Stammdaten",
      "table",
      "data:kunde.kaufmaennisch",
      "data:kunde.kontakt",
      "data:material.vertrieb",
      "Bewegungsdaten",
      "data:angebot",
      "data:rechnung",
      "data:kundenauftrag",
      "data:lieferschein",
      "data:rechnungsposition",
    ]);
    expect(
      within(data)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Pflege ändern", "Feld vorschlagen", "Feld beschreiben"]);
    expect(within(data).getByRole("link", { name: "Zur Datenhoheitsmatrix" })).toBeTruthy();
    // The old cards are gone.
    expect(screen.queryByRole("region", { name: "Stammdaten, die wir pflegen" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Felder unserer Daten" })).toBeNull();
  });

  test("without one department in scope, a select switches the department in the URL", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/my-area",
      session: session({ role: "expert" }),
      workspace: await workspace(),
    });

    expect(await screen.findByRole("heading", { level: 1, name: /Einkauf/ })).toBeTruthy();
    // Experts also see the key.
    expect(screen.getByText("org:einkauf")).toBeTruthy();
    const select = screen.getByRole("combobox", { name: "Abteilung" });
    // The select names the departments in Expert mode too, sorted by name.
    const options = [...select.querySelectorAll("option")];
    const labels = options.map((option) => option.textContent ?? "");
    expect(labels).toContain("Vertrieb");
    expect(labels).not.toContain("vertrieb");
    expect(labels.every((label) => !label.startsWith("org:"))).toBe(true);
    expect(labels).toEqual([...labels].sort((a, b) => new Intl.Collator("de").compare(a, b)));
    expect(options.find((option) => option.value === "org:vertrieb")?.textContent).toBe("Vertrieb");
    await user.selectOptions(select, "org:vertrieb");

    await waitFor(() =>
      expect(router.state.location.search).toEqual({ department: "org:vertrieb" }),
    );
    expect(currentPath(router)).toBe("/r/main/my-area");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Vertrieborg:vertrieb");
    // The browser tab names the department, without the id the heading shows Experts.
    await waitFor(() => expect(document.title).toBe("Vertrieb · C4visual"));
  });

  // A role whose `uses` names a target in two statements with different purposes. The
  // test setup fails any test on React's duplicate-key report, so rendering the card pins that.
  test("a system used under two purposes is one chip on the role card", async () => {
    const path = "departments/vertrieb/vertrieb.c4v";
    const source = EXAMPLE_FILES.get(path) ?? "";
    const twice = source.replace(
      "    uses crm, erp.vertrieb, erp.fibu, dms\n",
      '    uses crm, erp.vertrieb, erp.fibu, dms\n    uses crm "Kundenhistorie nachschlagen"\n',
    );
    expect(twice).not.toBe(source);
    const files = new Map([...EXAMPLE_FILES, [path, twice]]);
    const result = await compile(files);
    const innendienst = result.model.elements["role:vertrieb.innendienst"];
    if (innendienst?.kind !== "role") throw new Error("no Vertriebsinnendienst");
    expect(innendienst.uses.filter((usage) => usage.target === "element:crm")).toHaveLength(2);

    const area = departmentArea(
      { ...(await exampleCompiled()), model: result.model, diagnostics: result.diagnostics },
      "org:vertrieb",
    );
    expect(area?.roles.find(({ role }) => role.key === innendienst.key)?.uses).toEqual([
      "element:crm",
      "element:erp.vertrieb",
      "element:erp.fibu",
      "element:dms",
    ]);

    await renderApp({
      url: "/r/main/my-area",
      session: VERTRIEB_KEYUSER,
      workspace: { result, files, commit: EXAMPLE_COMMIT },
    });
    const usage = await screen.findByRole("region", { name: "Rollen und Systeme" });
    const card = usage.querySelector<HTMLElement>("[data-role='role:vertrieb.innendienst']");
    if (card === null) throw new Error("no Vertriebsinnendienst card");
    expect(
      [...card.querySelectorAll<HTMLElement>("span[title]")].map((chip) => chip.title),
    ).toEqual(["CRM", "ERP · Vertrieb", "ERP · Finanzbuchhaltung", "DMS"]);
  });

  test("a system chip longer than its role card ends in an ellipsis, with the full name", async () => {
    await renderApp({
      url: "/r/main/my-area",
      session: session({ role: "keyuser", departments: ["org:einkauf"] }),
      workspace: await workspace(),
    });

    const usage = await screen.findByRole("region", { name: "Rollen und Systeme" });
    const card = usage.querySelector<HTMLElement>("[data-role='role:einkauf.einkaeufer']");
    if (card === null) throw new Error("no Einkäufer/in card");
    // The card may shrink to its grid column (jsdom has no layout: e2e/my-area.spec.ts measures).
    expect(card.classList.contains("min-w-0")).toBe(true);
    const chip = within(card).getByText("Lieferantenbewertung.xlsx");
    expect(chip.getAttribute("title")).toBe("Lieferantenbewertung.xlsx");
    // At most the card's width; a word longer than that ends in an ellipsis. Names still wrap at
    // their spaces (no `truncate`, which would cut "ERP · Einkauf & Materialwirtschaft" too).
    const classes = chip.className.split(" ");
    expect(classes).toEqual(
      expect.arrayContaining(["max-w-full", "overflow-hidden", "text-ellipsis"]),
    );
    expect(classes).not.toContain("truncate");
    expect(classes).not.toContain("whitespace-nowrap");
    // Every chip of the panel does the same.
    const chips = [...card.querySelectorAll<HTMLElement>("span[title]")];
    expect(chips.map((node) => node.title)).toEqual([
      "ERP · Einkauf & Materialwirtschaft",
      "DMS",
      "Lieferantenbewertung.xlsx",
    ]);
    for (const node of chips) {
      expect(node.textContent).toBe(node.title);
      expect(node.className).toBe(chip.className);
    }
  });

  test("long single words: role names, owned systems and the Stammdaten table", async () => {
    // One word each, as no name of the example is: jsdom has no layout, so this checks the
    // structure; e2e/my-area.spec.ts measures the ellipses.
    const LONG_ROLE = "Beschaffungsqualitätssicherungsbeauftragte";
    const LONG_OWNED = "Lieferantenbewertungsauswertungsdatenbanktabellenkalkulation.xlsx";
    const LONG_OBJECT = "Lieferantenstammdatenqualitätssicherungsverwaltung";
    const result = await compiledExample();
    const elements = structuredClone(result.model.elements) as unknown as Record<string, object>;
    const rename = (key: string, name: string) => {
      elements[key] = { ...elements[key], name };
    };
    rename("role:einkauf.einkaeufer", LONG_ROLE);
    rename("element:einkauf.lieferantenbewertung", LONG_OWNED);
    rename("data:lieferant", LONG_OBJECT);
    await renderApp({
      url: "/r/main/my-area",
      session: session({ role: "keyuser", departments: ["org:einkauf"] }),
      workspace: {
        result: { ...result, model: { ...result.model, elements } as typeof result.model },
        files: EXAMPLE_FILES,
        commit: EXAMPLE_COMMIT,
      },
    });

    // The role name keeps its title; its heading is cut only once it runs past the card, which
    // needs layout (none here).
    const usage = await screen.findByRole("region", { name: "Rollen und Systeme" });
    const card = usage.querySelector<HTMLElement>("[data-role='role:einkauf.einkaeufer']");
    if (card === null) throw new Error("no Einkäufer/in card");
    const role = within(card).getByText(LONG_ROLE);
    expect(role.tagName).toBe("B");
    expect(role.title).toBe(LONG_ROLE);
    expect(role.parentElement?.textContent).toBe(`${LONG_ROLE} · 4`);
    expect(role.parentElement?.hasAttribute("data-cut")).toBe(false);

    // "Wir sind Eigentümer von …": the line ends a word wider than the panel in an ellipsis.
    const owns = within(usage).getByText(/Wir sind Eigentümer von/);
    expect(owns.className.split(" ")).toEqual(
      expect.arrayContaining(["overflow-hidden", "text-ellipsis"]),
    );
    expect([...owns.querySelectorAll("b")].map((node) => node.title)).toEqual([LONG_OWNED]);

    // The table: every cell's text in an ellipsis box with the full text as title, and a hidden
    // copy that sets the column's minimum width at most to the cap.
    const masterData = screen.getByRole("region", { name: "Unsere Daten" });
    const cells = within(masterData).getAllByRole("cell");
    expect(cells).toHaveLength(6);
    for (const cell of cells) {
      const [shown, copy] = [...cell.children];
      const box = shown?.firstElementChild;
      expect(shown?.className).toBe("grid grid-cols-[minmax(0,auto)]");
      expect(box?.className).toBe("overflow-hidden text-ellipsis");
      expect(box?.getAttribute("title")).toBe(box?.textContent);
      expect(copy?.getAttribute("aria-hidden")).toBe("true");
      expect(copy?.className).toBe("invisible h-0 overflow-hidden max-w-[12em]");
      expect(copy?.textContent).toBe(box?.textContent);
    }
    expect(within(masterData).getByTitle(LONG_OBJECT).textContent).toBe(LONG_OBJECT);
    // Not compact: the compact cap needs a table wider than its panel (layout).
    expect(masterData.querySelector("[data-compact]")).toBeNull();
    expect(masterData.querySelector("[class~='@container']")).not.toBeNull();
  });

  test("long single words: finding cards and the process panel break them", async () => {
    // One word each: jsdom has no layout, so this checks the structure; e2e/my-area.spec.ts
    // measures that nothing runs past its card or panel.
    const LONG_LOCAL = "Lieferantenbewertungsauswertungsdatenbanktabellenkalkulation.xlsx";
    const LONG_PROCESS = "Beschaffungsprozessdurchlaufzeitoptimierungsprogramm";
    const LONG_SYSTEM = "Elektronischerdatenaustauschkommunikationsplattform";
    const LONG_FOREIGN_ROLE = "Wareneingangslagerverwaltungsmitarbeiterin";
    const result = await compiledExample();
    const elements = structuredClone(result.model.elements) as unknown as Record<string, object>;
    const rename = (key: string, name: string) => {
      expect(elements[key], key).toBeDefined();
      elements[key] = { ...elements[key], name };
    };
    rename("element:einkauf.lieferantenbewertung", LONG_LOCAL);
    rename("process:p2p", LONG_PROCESS);
    rename("element:edi", LONG_SYSTEM);
    rename("role:logistik.lager", LONG_FOREIGN_ROLE);
    await renderApp({
      url: "/r/main/my-area",
      session: session({ role: "keyuser", departments: ["org:einkauf"] }),
      workspace: {
        result: { ...result, model: { ...result.model, elements } as typeof result.model },
        files: EXAMPLE_FILES,
        commit: EXAMPLE_COMMIT,
      },
    });

    // "Zu prüfen": every card's message may shrink to the card and breaks a word wider than it;
    // no ellipsis, as a finding has to be read in full.
    const review = await screen.findByRole("region", { name: "Zu prüfen" });
    const cards = [...review.querySelectorAll<HTMLElement>("[data-code]")];
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const message = card.children[1];
      expect(message?.className.split(" ")).toEqual(
        expect.arrayContaining(["min-w-0", "break-words"]),
      );
      expect(message?.className).not.toMatch(/truncate|text-ellipsis|whitespace-nowrap/);
    }
    const local = cards.find((card) => card.textContent?.includes(LONG_LOCAL));
    expect(local?.getAttribute("data-code")).toBe("C4V-LOC-001");

    // "Meine Prozesse": the card's name, facts and step chain, and the foreign-step line.
    const processes = screen.getByRole("region", { name: "Meine Prozesse" });
    const card = within(processes).getByRole("link", { name: new RegExp(LONG_PROCESS) });
    const name = within(card).getByText(LONG_PROCESS);
    expect(name.className.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "break-words"]));
    const chain = within(card).getByText(new RegExp(LONG_SYSTEM));
    expect(chain.textContent).toContain(" → ");
    expect(chain.className.split(" ")).toContain("break-words");
    const facts = within(card).getByText(/6 Schritte/);
    expect(facts.className.split(" ")).toContain("break-words");
    const foreign = within(processes).getByText(new RegExp(LONG_FOREIGN_ROLE));
    expect(foreign.tagName).toBe("P");
    expect(foreign.className.split(" ")).toContain("break-words");
  });

  test("in English", async () => {
    await renderApp({
      url: "/r/main/my-area?department=org%3Avertrieb",
      locale: "en",
      session: VERTRIEB_KEYUSER,
      workspace: await workspace(),
    });

    expect(
      await screen.findByText("2 roles · 12 people · Werk A · part of Geschäftsführung"),
    ).toBeTruthy();
    expect(screen.getByRole("region", { name: "My processes" })).toBeTruthy();
    expect(
      screen.getByText("Logistik performs 2 steps (role Versandmitarbeiter/in)."),
    ).toBeTruthy();
    expect(screen.getByText(/We own/).textContent).toBe("We own CRM and Ersatzteil-Webshop.");
    expect(screen.getByRole("region", { name: "To review" })).toBeTruthy();
  });

  test("without a model it says so under the page title", async () => {
    await renderApp({ url: "/r/main/my-area", workspace: "ref_not_found" });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Mein Bereich");
    expect(await screen.findByText(/Für diesen Stand gibt es noch kein Modell/)).toBeTruthy();
  });
});
