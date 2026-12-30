import type { Audience, ImportPreview, UserRole } from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import type { OrgKey } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { descriptionPreview } from "./edit-fixtures";
import { apiErrorResponse, json, renderApp, session } from "./helpers";
import {
  csvPreview,
  IMPORT_COMMITTED,
  type ImportApiOptions,
  importPreview,
  importProposal,
  importRoutes,
  PLANNER_FAILED_ROW,
  SAMPLE_ROWS,
  SCHEMA_MODEL,
  schemaExportPreview,
} from "./import-fixtures";
import { MEDIENBRUCH, NEW_COMMIT, REF_ERROR } from "./review-fixtures";

// The import dialog "Aus Tabelle übernehmen": who gets it, the preview of the
// sample's rows, unticking, the gate, the moved head, the proposal and the file errors.

/** The mode the test user (`session()`'s u-dirk) picked last, as the mode switcher stores it. */
function pickAudience(audience: Audience): void {
  localStorage.setItem("c4v.audience.u-dirk", audience);
}

async function openPage(
  options: {
    readonly role?: UserRole;
    readonly audience?: Audience;
    readonly ref?: string;
    readonly locale?: Locale;
    readonly api?: ImportApiOptions;
    readonly departments?: readonly OrgKey[];
  } = {},
) {
  if (options.audience !== undefined) pickAudience(options.audience);
  const api = importRoutes(options.api);
  const app = await renderApp({
    url: `/r/${encodeURIComponent(options.ref ?? "main")}/diagnostics`,
    session: session({
      role: options.role ?? "expert",
      departments: [...(options.departments ?? [])],
    }),
    routes: api.routes,
    locale: options.locale,
  });
  // The findings table, or (a KeyUser's own department) its empty state.
  await waitFor(() =>
    expect(screen.queryByRole("table") ?? screen.queryByText(/^Keine Befunde/)).not.toBeNull(),
  );
  return { ...app, calls: api.calls };
}

function xlsxFile(name = "systeme.xlsx"): File {
  return new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], name, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

function csvFile(name = "schnittstellen.csv"): File {
  return new File(["Name;Quelle;Ziel\nAufträge MES;XYZ;MES\n"], name, { type: "text/csv" });
}

async function openDialog(user: UserEvent, label = "Aus Tabelle übernehmen") {
  await user.click(screen.getByRole("button", { name: label }));
  return screen.findByRole("dialog", { name: label });
}

function fileInput(dialog: HTMLElement): HTMLInputElement {
  const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error("no file input");
  return input;
}

/** Picks the file and checks it: the dialog shows step 2 "Vorschau" or a problem. */
async function check(user: UserEvent, dialog: HTMLElement, file: File, button = "Prüfen") {
  await user.upload(fileInput(dialog), file);
  await user.click(within(dialog).getByRole("button", { name: button }));
}

function rowOf(dialog: HTMLElement, row: number): HTMLElement {
  const found = dialog.querySelector<HTMLElement>(`tr[data-row="${row}"]`);
  if (found === null) throw new Error(`no row ${row}`);
  return found;
}

describe("who gets the import", () => {
  test.each<[UserRole, Audience | undefined, string]>([
    ["keyuser", undefined, "main"],
    ["expert", "keyuser", "main"],
    ["expert", "management", "main"],
    ["admin", undefined, "main"],
    ["expert", undefined, "snapshot/ist-2026-q4"],
  ])("%s in mode %s on %s: no button, no palette action", async (role, audience, ref) => {
    const { user } = await openPage({ role, audience, ref });

    expect(screen.queryByRole("button", { name: "Aus Tabelle übernehmen" })).toBeNull();
    await user.keyboard("{Control>}k{/Control}");
    const palette = screen.getByRole("dialog", { name: "Befehlspalette" });
    expect(within(palette).queryByRole("option", { name: /Aus Tabelle übernehmen/ })).toBeNull();
  });

  test.each<[UserRole, Audience | undefined, string]>([
    ["expert", undefined, "main"],
    ["admin", "expert", "scenario/erp-2027"],
  ])("%s in Expert mode on %s: beside Hochladen and in Ctrl+K", async (role, audience, ref) => {
    const { user } = await openPage({ role, audience, ref });

    const upload = screen.getByRole("button", { name: "Hochladen" });
    const entry = screen.getByRole("button", { name: "Aus Tabelle übernehmen" });
    expect(entry.parentElement).toBe(upload.parentElement);
    await user.keyboard("{Control>}k{/Control}");
    const palette = screen.getByRole("dialog", { name: "Befehlspalette" });
    await user.click(within(palette).getByRole("option", { name: /Aus Tabelle übernehmen/ }));
    const dialog = await screen.findByRole("dialog", { name: "Aus Tabelle übernehmen" });
    expect(
      within(dialog).getByText(`Jede Zeile wird gegen ${ref} geprüft.`, { exact: false }),
    ).toBeTruthy();
  });
});

/** "Aus Tabelle übernehmen" of a KeyUser opens "Lokale Werkzeuge aus Tabelle übernehmen". */
async function openLocalDialog(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Aus Tabelle übernehmen" }));
  return screen.findByRole("dialog", { name: "Lokale Werkzeuge aus Tabelle übernehmen" });
}

describe("a KeyUser's import of local tools", () => {
  test.each<[Audience | undefined, string]>([
    ["management", "main"],
    [undefined, "snapshot/ist-2026-q4"],
  ])("mode %s on %s: no button", async (audience, ref) => {
    await openPage({ role: "keyuser", departments: ["org:einkauf"], audience, ref });
    expect(screen.queryByRole("button", { name: "Aus Tabelle übernehmen" })).toBeNull();
  });

  test("the same screens for the department's local tools, saved only as a proposal", async () => {
    const { user, calls } = await openPage({ role: "keyuser", departments: ["org:einkauf"] });
    const dialog = await openLocalDialog(user);
    expect(
      within(dialog).getByText(
        "Jede Zeile wird gegen main geprüft und wird ein lokales Werkzeug von Einkauf.",
        { exact: false },
      ),
    ).toBeTruthy();
    // One department: no select; the columns it reads instead of the catalog's template.
    expect(within(dialog).queryByRole("combobox", { name: "Abteilung" })).toBeNull();
    expect(within(dialog).queryByRole("link", { name: ".xlsx" })).toBeNull();
    expect(within(dialog).getByText(/Gelesen werden ein Blatt „Systeme“/)).toBeTruthy();

    await check(user, dialog, xlsxFile("werkzeuge.xlsx"));
    expect(await within(dialog).findByText("Vorschau")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Übernehmen" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Als Vorschlag speichern" }));
    expect(await within(dialog).findByText("Vorschlag angelegt")).toBeTruthy();
    expect(calls.map((call) => call.route)).toEqual(["localPreview", "localPropose"]);
    expect(calls[0]?.body).toEqual({
      file: { name: "werkzeuge.xlsx", data: "UEsDBA==" },
      department: "org:einkauf",
    });
    expect(calls[1]?.body).toEqual({
      file: { name: "werkzeuge.xlsx", data: "UEsDBA==" },
      department: "org:einkauf",
      base: importPreview().baseCommit,
      title: "Import aus werkzeuge.xlsx",
    });
  });

  test("several departments: Abteilung picks one; Stammdaten is no content; refusals", async () => {
    const { user, calls } = await openPage({
      role: "keyuser",
      departments: ["org:einkauf", "org:vertrieb"],
      api: {
        preview: (_body, call) =>
          call === 1 ? json(200, csvPreview()) : apiErrorResponse(403, "forbidden"),
      },
    });
    const dialog = await openLocalDialog(user);
    const department = within(dialog).getByRole("combobox", { name: "Abteilung" });
    expect(
      within(department)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Einkauf", "Vertrieb"]);
    await user.selectOptions(department, "org:vertrieb");
    expect(
      within(dialog).getByText("lokales Werkzeug von Vertrieb", { exact: false }),
    ).toBeTruthy();

    await user.upload(fileInput(dialog), csvFile());
    const content = await within(dialog).findByRole("combobox", { name: "Inhalt" });
    await waitFor(() => expect((content as HTMLSelectElement).value).toBe("interfaces"));
    expect(
      within(content)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Bitte wählen", "Systeme", "Schnittstellen"]);
    expect(calls[0]).toMatchObject({
      route: "localPreview",
      body: { department: "org:vertrieb" },
    });

    await user.selectOptions(content, "systems");
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    expect(
      await within(dialog).findByText(
        "Lokale Werkzeuge übernehmen Sie nur in Ihre eigenen Abteilungen; die Tabelle darf nichts außerhalb ihres Ordners ändern.",
      ),
    ).toBeTruthy();
    expect(calls[1]).toMatchObject({
      route: "localPreview",
      body: { department: "org:vertrieb", content: "systems" },
    });
  });
});

describe("the template links", () => {
  // "Vorlage herunterladen (.xlsx · .csv)": the open ref's template in the UI language,
  // the `.csv` of the chosen content kind. The file itself is the server's
  // (`apps/server/test/import-template.test.ts`).
  test.each<[Locale, string, string]>([
    ["de", "scenario/erp-2027", "scenario%2Ferp-2027"],
    ["en", "main", "main"],
  ])("%s on %s: the contract's importTemplate route", async (locale, ref, encoded) => {
    const { user } = await openPage({
      role: "admin",
      audience: "expert",
      ref,
      locale,
      api: { preview: () => json(200, csvPreview()) },
    });
    const dialog = await openDialog(
      user,
      locale === "de" ? "Aus Tabelle übernehmen" : "Import from spreadsheet",
    );
    const link = (name: string) => within(dialog).getByRole("link", { name });
    const base = `/api/v1/refs/${encoded}/import/template`;
    expect(link(".xlsx").getAttribute("href")).toBe(`${base}?format=xlsx&locale=${locale}`);
    expect(link(".xlsx").hasAttribute("download")).toBe(true);
    expect(link(".csv").getAttribute("href")).toBe(
      `${base}?content=systems&format=csv&locale=${locale}`,
    );

    // A .csv holds one sheet: the link follows the content the file was recognised as or set to.
    await user.upload(fileInput(dialog), csvFile());
    const select = await within(dialog).findByRole("combobox", {
      name: locale === "de" ? "Inhalt" : "Content",
    });
    await waitFor(() => expect((select as HTMLSelectElement).value).toBe("interfaces"));
    expect(link(".csv").getAttribute("href")).toBe(
      `${base}?content=interfaces&format=csv&locale=${locale}`,
    );
    await user.selectOptions(select, "masterData");
    expect(link(".csv").getAttribute("href")).toBe(
      `${base}?content=masterData&format=csv&locale=${locale}`,
    );
    expect(link(".xlsx").getAttribute("href")).toBe(`${base}?format=xlsx&locale=${locale}`);
  });
});

describe("the sample's preview", () => {
  test("rows as Neu / Ändern / Unverändert / Übersprungen, then one commit", async () => {
    const { user, calls } = await openPage();
    const dialog = await openDialog(user);
    expect(within(dialog).getByText(".xlsx, .xls, .ods oder .csv")).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: ".xlsx" })).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: ".csv" })).toBeTruthy();
    // An .xlsx file has no content select: its sheets say what they hold.
    await user.upload(fileInput(dialog), xlsxFile());
    expect(within(dialog).queryByRole("combobox", { name: "Inhalt" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));

    expect(await within(dialog).findByText("Vorschau")).toBeTruthy();
    const tabs = within(dialog).getByRole("group", { name: "Blätter" });
    expect(within(tabs).getByRole("button", { name: "Systeme 4", pressed: true })).toBeTruthy();
    expect(within(tabs).getByRole("button", { name: "Schnittstellen 1" })).toBeTruthy();
    for (const column of ["Zeile", "ID", "Name", "Aktion", "Details", "übernehmen"]) {
      expect(within(dialog).getByRole("columnheader", { name: column })).toBeTruthy();
    }

    const added = rowOf(dialog, 2);
    expect(within(added).getByText("Neu").getAttribute("data-tone")).toBe("accent");
    expect(within(added).getByText("mes")).toBeTruthy();
    expect(within(added).getByText("Hersteller: MPDV")).toBeTruthy();
    const changed = rowOf(dialog, 3);
    expect(within(changed).getByText("Ändern").getAttribute("data-tone")).toBe("neutral");
    expect(within(changed).getByText("Hersteller: SAP → proALPHA")).toBeTruthy();
    const same = rowOf(dialog, 4);
    expect(within(same).getByText("Unverändert").className).toContain("text-text-3");
    expect(within(same).getByRole("checkbox").hasAttribute("disabled")).toBe(true);
    const skipped = rowOf(dialog, 5);
    expect(within(skipped).getByText("Übersprungen").className).toContain("text-text-3");
    // Sheet (the tab), row (the Zeile cell) and column (in the reason) of each issue.
    expect(within(skipped).getByText("5")).toBeTruthy();
    expect(within(skipped).getByText("Spalte Werke: „Werk A“ ist unbekannt.")).toBeTruthy();
    expect(within(skipped).getByRole("checkbox", { name: "Zeile 5 übernehmen" })).toHaveProperty(
      "checked",
      false,
    );
    // No severity colour on any action.
    for (const chip of dialog.querySelectorAll("[data-tone]")) {
      expect(["accent", "neutral"]).toContain(chip.getAttribute("data-tone"));
    }

    await user.click(within(tabs).getByRole("button", { name: "Schnittstellen 1" }));
    expect(within(rowOf(dialog, 2)).getByText("Spalte Quelle: „XYZ“ ist unbekannt.")).toBeTruthy();

    // The findings delta below the table, and the footer.
    expect(within(dialog).getByText("Diagnosen")).toBeTruthy();
    expect(within(dialog).getByText("3 Änderungen auf main, Stand 0123456")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Übernehmen" }));

    expect(await within(dialog).findByText("Übernommen")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "3 Änderungen aus der Tabelle stehen jetzt in main (Stand 89abcde).",
      ),
    ).toBeTruthy();
    const commits = calls.filter((call) => call.route === "commit");
    expect(commits).toHaveLength(1);
    expect(commits[0]?.body).toEqual({
      file: { name: "systeme.xlsx", data: "UEsDBA==" },
      expectedHead: importPreview().baseCommit,
      planHash: "importhash-0001",
    });
  });

  test("a CSV file: the content select is preselected from its headers", async () => {
    const { user, calls } = await openPage({
      api: {
        preview: (_body, call) => json(200, call === 1 ? csvPreview() : importPreview()),
      },
    });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), csvFile());

    const select = await within(dialog).findByRole("combobox", { name: "Inhalt" });
    await waitFor(() => expect((select as HTMLSelectElement).value).toBe("interfaces"));
    expect(within(dialog).getByText("Aus den Spalten der Datei erkannt.")).toBeTruthy();
    const options = within(select)
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual([
      "Bitte wählen",
      "Systeme",
      "Schnittstellen",
      "Stammdaten",
      "Fähigkeiten",
      "Kennzahlen",
      "Felder",
      "Tabellen",
    ]);

    // Unchanged, the first preview is the answer; another content previews again with it.
    await user.selectOptions(select, "systems");
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    expect(await within(dialog).findByText("Vorschau")).toBeTruthy();
    expect(calls.map((call) => call.route)).toEqual(["preview", "preview"]);
    expect(calls[0]?.body).not.toHaveProperty("content");
    expect(calls[1]?.body).toMatchObject({ content: "systems" });
  });

  test("Als Vorschlag speichern sends the rows as one proposal", async () => {
    const { user, calls } = await openPage();
    const dialog = await openDialog(user);
    await check(user, dialog, xlsxFile());
    const propose = await within(dialog).findByRole("button", { name: "Als Vorschlag speichern" });
    // A file without a tables sheet has no system to name.
    expect(within(dialog).queryByRole("combobox", { name: "System der Tabellen" })).toBeNull();
    await user.click(propose);

    expect(await within(dialog).findByText("Vorschlag angelegt")).toBeTruthy();
    expect(
      within(dialog).getByText("#21 „Import aus systeme.xlsx“ wartet auf die Prüfung."),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href"),
    ).toBe("/r/main/review/proposals/21");
    const proposals = calls.filter((call) => call.route === "propose");
    expect(proposals).toHaveLength(1);
    expect(proposals[0]?.body).toEqual({
      file: { name: "systeme.xlsx", data: "UEsDBA==" },
      base: importPreview().baseCommit,
      title: "Import aus systeme.xlsx",
    });
    expect(calls.some((call) => call.route === "commit")).toBe(false);
  });
});

describe("a schema list names its system", () => {
  const SCHEMA_CSV =
    "TABLE_CATALOG;TABLE_SCHEMA;TABLE_NAME;COLUMN_NAME\nERPDB;dbo;RECHNUNGSKOPF;RECHNUNG_NR\n";

  test("a raw export: the select offers the catalog's systems and containers and sends the one chosen", async () => {
    const { user, calls } = await openPage({
      api: {
        model: SCHEMA_MODEL,
        preview: (body) =>
          json(200, schemaExportPreview((body as { system?: string }).system !== undefined)),
      },
    });
    const dialog = await openDialog(user);
    await user.upload(
      fileInput(dialog),
      new File([SCHEMA_CSV], "spalten.csv", { type: "text/csv" }),
    );
    const content = await within(dialog).findByRole("combobox", { name: "Inhalt" });
    await waitFor(() => expect((content as HTMLSelectElement).value).toBe("tables"));
    // Step 1 has no system select: the preview knows which sheets the file holds.
    expect(within(dialog).queryByRole("combobox", { name: "System der Tabellen" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));

    const select = await within(dialog).findByRole("combobox", { name: "System der Tabellen" });
    expect((select as HTMLSelectElement).value).toBe("");
    // The catalog's systems and containers by name, a system's containers after it; no module,
    // no department's local tool.
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([
      "Aus der Datei (Spalte „System“)",
      "CRM (crm)",
      "ERP (erp)",
      "ERP · ERP-Datenbank (erp.db)",
    ]);
    expect(
      within(dialog).getByText(
        "Füllt die leeren Zellen der Spalte „System“ auf dem Blatt „Tabellen“; eine gefüllte Zelle gilt weiter.",
      ),
    ).toBeTruthy();
    // The skipped-row count and the rows skipped for their missing system.
    expect(
      within(dialog).getByText(
        "2 Zeilen ohne „Bildet ab“ und ohne Schlüssel werden nicht übernommen.",
      ),
    ).toBeTruthy();
    expect(within(rowOf(dialog, 2)).getByText("Spalte System: Die Angabe fehlt.")).toBeTruthy();
    expect(
      (within(dialog).getByRole("button", { name: "Übernehmen" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    // Choosing re-plans with the system, as unticking does.
    await user.selectOptions(select, "element:erp.db");
    await waitFor(() => expect(within(rowOf(dialog, 2)).getByText("Neu")).toBeTruthy());
    expect((select as HTMLSelectElement).value).toBe("element:erp.db");
    expect(within(dialog).getByText("2 Änderungen auf main, Stand 0123456")).toBeTruthy();
    const file = { name: "spalten.csv", data: btoa(SCHEMA_CSV) };
    expect(calls.map((call) => call.route)).toEqual(["preview", "preview"]);
    expect(calls[0]?.body).toEqual({ file });
    expect(calls[1]?.body).toEqual({ file, content: "tables", system: "element:erp.db" });

    await user.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    expect(await within(dialog).findByText("Übernommen")).toBeTruthy();
    expect(calls[2]).toEqual({
      route: "commit",
      ref: "main",
      body: {
        file,
        content: "tables",
        system: "element:erp.db",
        expectedHead: importPreview().baseCommit,
        planHash: "importhash-0002",
      },
    });
  });

  test("„Aus der Datei“ plans again without a system; the proposal sends the chosen one", async () => {
    const { user, calls } = await openPage({
      api: {
        model: SCHEMA_MODEL,
        preview: (body) =>
          json(200, schemaExportPreview((body as { system?: string }).system !== undefined)),
      },
    });
    const dialog = await openDialog(user);
    await check(user, dialog, xlsxFile("spalten.xlsx"));
    const select = await within(dialog).findByRole("combobox", { name: "System der Tabellen" });
    await user.selectOptions(select, "element:erp");
    await waitFor(() => expect((select as HTMLSelectElement).value).toBe("element:erp"));
    await user.selectOptions(select, "");
    await waitFor(() =>
      expect(within(rowOf(dialog, 2)).getByText("Spalte System: Die Angabe fehlt.")).toBeTruthy(),
    );
    expect((select as HTMLSelectElement).value).toBe("");
    const file = { name: "spalten.xlsx", data: "UEsDBA==" };
    expect(calls.map((call) => call.body)).toEqual([
      { file },
      { file, system: "element:erp" },
      { file },
    ]);

    await user.selectOptions(select, "element:erp.db");
    await waitFor(() => expect((select as HTMLSelectElement).value).toBe("element:erp.db"));
    await user.click(within(dialog).getByRole("button", { name: "Als Vorschlag speichern" }));
    expect(await within(dialog).findByText("Vorschlag angelegt")).toBeTruthy();
    expect(calls.at(-1)).toEqual({
      route: "propose",
      ref: "main",
      body: {
        file,
        system: "element:erp.db",
        base: importPreview().baseCommit,
        title: "Import aus spalten.xlsx",
      },
    });
  });
});

describe("unticking, the gate and a moved head", () => {
  test("unticking a row re-plans without it", async () => {
    const unticked = importPreview({
      rows: SAMPLE_ROWS.map((item) =>
        item.sheet === "Systeme" && item.row === 3
          ? { ...item, action: "skipped", excluded: true, changes: [], operations: 0 }
          : item,
      ),
      operations: 2,
    });
    const { user, calls } = await openPage({
      api: { preview: (_body, call) => json(200, call === 1 ? importPreview() : unticked) },
    });
    const dialog = await openDialog(user);
    await check(user, dialog, xlsxFile());

    const take = await within(rowOf(dialog, 3)).findByRole("checkbox", {
      name: "Zeile 3 übernehmen",
    });
    expect(take).toHaveProperty("checked", true);
    await user.click(take);

    await waitFor(() =>
      expect(
        within(rowOf(dialog, 3)).getByText("Nicht übernommen: von Ihnen abgewählt."),
      ).toBeTruthy(),
    );
    expect(within(rowOf(dialog, 3)).getByText("Übersprungen")).toBeTruthy();
    expect(within(rowOf(dialog, 3)).getByRole("checkbox")).toHaveProperty("checked", false);
    expect(within(dialog).getByText("2 Änderungen auf main, Stand 0123456")).toBeTruthy();
    expect(calls[1]).toEqual({
      route: "preview",
      ref: "main",
      body: {
        file: { name: "systeme.xlsx", data: "UEsDBA==" },
        excludedRows: [{ sheet: "Systeme", row: 3 }],
      },
    });

    // The commit sends the same unticked rows.
    await user.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    await within(dialog).findByText("Übernommen");
    expect(calls.at(-1)?.body).toMatchObject({ excludedRows: [{ sheet: "Systeme", row: 3 }] });
  });

  test("an introduced error disables Übernehmen and the proposal with its reason", async () => {
    const blocked = importPreview({
      plan: descriptionPreview({ introduced: [REF_ERROR, MEDIENBRUCH], canSubmit: false }),
      canSubmit: false,
    });
    const { user } = await openPage({ api: { preview: () => json(200, blocked) } });
    const dialog = await openDialog(user);
    await check(user, dialog, xlsxFile());

    const commit = await within(dialog).findByRole("button", { name: "Übernehmen" });
    expect(commit.hasAttribute("disabled")).toBe(true);
    expect(
      within(dialog)
        .getByRole("button", { name: "Als Vorschlag speichern" })
        .hasAttribute("disabled"),
    ).toBe(true);
    const reason = within(dialog).getByText("1 neuer Fehler verhindert die Übernahme.");
    expect(reason.className).toContain("text-xs");
    // The findings delta names both new findings.
    expect(within(dialog).getByText("Diagnosen · 2 neu")).toBeTruthy();
  });

  test.each<[string, Partial<ImportPreview>, string]>([
    [
      "nothing to plan",
      { operations: 0, plan: null, canSubmit: false },
      "Die Tabelle ändert nichts an main.",
    ],
    [
      "more than 500 operations",
      { operations: 640, plan: null, canSubmit: false },
      "640 Änderungen; ein Import schreibt höchstens 500. Wählen Sie Zeilen ab oder teilen Sie die Datei.",
    ],
  ])("plan null (%s): disabled with its reason", async (_case, overrides, text) => {
    const { user } = await openPage({
      api: { preview: () => json(200, importPreview(overrides)) },
    });
    const dialog = await openDialog(user);
    await check(user, dialog, xlsxFile());

    expect(
      (await within(dialog).findByRole("button", { name: "Übernehmen" })).hasAttribute("disabled"),
    ).toBe(true);
    expect(within(dialog).getByText(text)).toBeTruthy();
    expect(within(dialog).queryByText("Diagnosen")).toBeNull();
  });

  test("a moved head shows the reload dialog with the new preview", async () => {
    const moved = importPreview({
      baseCommit: NEW_COMMIT,
      operations: 1,
      plan: descriptionPreview({
        baseCommit: NEW_COMMIT,
        planHash: "importhash-0002",
        introduced: [],
      }),
    });
    let commits = 0;
    const { user, calls } = await openPage({
      api: {
        commit: () => {
          commits += 1;
          return commits === 1
            ? json(409, { code: "ref_changed", message: "moved", details: { preview: moved } })
            : json(200, IMPORT_COMMITTED);
        },
      },
    });
    const dialog = await openDialog(user);
    await check(user, dialog, xlsxFile());
    await user.click(await within(dialog).findByRole("button", { name: "Übernehmen" }));

    const reload = await screen.findByRole("dialog", { name: "main wurde inzwischen geändert" });
    expect(within(reload).getByText(/steht jetzt auf/).textContent).toBe(
      "main steht jetzt auf 89abcde. Die Vorschau beruhte auf 0123456.",
    );
    await user.click(within(reload).getByRole("button", { name: "Aktualisieren" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /inzwischen geändert/ })).toBeNull(),
    );
    expect(within(dialog).getByText("1 Änderung auf main, Stand 89abcde")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    await within(dialog).findByText("Übernommen");
    expect(calls.filter((call) => call.route === "commit").at(-1)?.body).toMatchObject({
      expectedHead: NEW_COMMIT,
      planHash: "importhash-0002",
    });
  });

  test("Abbrechen in the reload dialog keeps the preview, with Erneut prüfen", async () => {
    const moved = importPreview({ baseCommit: NEW_COMMIT });
    const { user, calls } = await openPage({
      api: {
        commit: () =>
          json(409, { code: "ref_changed", message: "moved", details: { preview: moved } }),
      },
    });
    const dialog = await openDialog(user);
    await check(user, dialog, xlsxFile());
    await user.click(await within(dialog).findByRole("button", { name: "Übernehmen" }));
    const reload = await screen.findByRole("dialog", { name: "main wurde inzwischen geändert" });
    await user.click(within(reload).getByRole("button", { name: "Abbrechen" }));

    expect(
      await within(dialog).findByText(
        "main wurde inzwischen geändert. Prüfen Sie die Tabelle erneut.",
      ),
    ).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Übernehmen" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Erneut prüfen" }));
    await waitFor(() => expect(calls.filter((call) => call.route === "preview")).toHaveLength(2));
    expect(await within(dialog).findByRole("button", { name: "Übernehmen" })).toBeTruthy();
  });
});

/** Each file refusal and its message, in German and English. */
const FILE_ERRORS: readonly {
  readonly answer: () => Response;
  readonly de: string;
  readonly en: string;
}[] = [
  {
    answer: () => invalidImport({ reason: "unsupported_format" }),
    de: "Diese Datei lässt sich nicht lesen. Erwartet wird eine Excel-Arbeitsmappe (.xlsx, .xls), eine OpenDocument-Tabelle (.ods) oder eine CSV-Datei; Arbeitsmappen aus Excel 95 und älter und beschädigte Dateien gehen nicht.",
    en: "This file cannot be read. Expected an Excel workbook (.xlsx, .xls), an OpenDocument spreadsheet (.ods) or a CSV file; workbooks from Excel 95 and older and damaged files do not work.",
  },
  {
    answer: () => invalidImport({ reason: "encrypted" }),
    de: "Die Arbeitsmappe ist mit einem Kennwort geschützt. Speichern Sie sie ohne Kennwort und wählen Sie sie erneut.",
    en: "The workbook is password-protected. Save it without a password and choose it again.",
  },
  {
    answer: () => invalidImport({ reason: "empty" }),
    de: "Die Datei enthält keine Werte.",
    en: "The file contains no values.",
  },
  {
    answer: () => invalidImport({ reason: "too_many_rows", sheet: "Systeme", maxRows: 1000 }),
    de: "Blatt „Systeme“ hat mehr als 1000 Zeilen. Teilen Sie die Datei auf.",
    en: "Sheet “Systeme” has more than 1000 rows. Split the file.",
  },
  {
    answer: () => invalidImport({ reason: "no_known_headers" }),
    de: "Keine Spalte der Datei ist bekannt. Die erste Zeile braucht Spaltennamen wie in der Vorlage, zum Beispiel „Name“ und „Hersteller“.",
    en: "None of the file's columns is known. The first row needs column names as in the template, for example “Name” and “Vendor”.",
  },
  {
    answer: () =>
      json(413, {
        code: "payload_too_large",
        message: "too large",
        details: { limit: "maxBytes", maxBytes: 10 * 1024 * 1024, maxFiles: 500 },
      }),
    de: "Die Datei ist zu groß (höchstens 10 MB).",
    en: "The file is too large (at most 10 MB).",
  },
];

function invalidImport(details: object): Response {
  return json(422, { code: "invalid_import", message: "invalid import", details });
}

/** A preview answer that waits until `release(answer)`, as on a busy server. */
function heldAnswer() {
  let release!: (answer: Response) => void;
  const answer = new Promise<Response>((resolve) => {
    release = resolve;
  });
  return { answer, release };
}

describe("answers that come after another choice", () => {
  test("another file during a CSV file's detection: Prüfen checks the new file", async () => {
    const held = heldAnswer();
    const { user, calls } = await openPage({
      api: { preview: (_body, call) => (call === 1 ? held.answer : json(200, importPreview())) },
    });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), csvFile());
    await within(dialog).findByRole("button", { name: /^Wird geprüft/ });

    await user.upload(fileInput(dialog), xlsxFile());
    // The CSV file's late answer changes nothing, and nothing is left "Wird geprüft …".
    held.release(json(200, csvPreview()));
    const validate = await within(dialog).findByRole("button", { name: "Prüfen" });
    await waitFor(() => expect(validate.hasAttribute("disabled")).toBe(false));
    expect(calls).toHaveLength(1);
    expect(within(dialog).queryByRole("combobox", { name: "Inhalt" })).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    expect(await within(dialog).findByText("Vorschau")).toBeTruthy();
    expect(calls.map((call) => (call.body as { file: { name: string } }).file.name)).toEqual([
      "schnittstellen.csv",
      "systeme.xlsx",
    ]);
  });

  test("another file while a check runs: the older answer never becomes the preview", async () => {
    const held = heldAnswer();
    const { user, calls } = await openPage({
      api: { preview: (_body, call) => (call === 1 ? held.answer : json(200, importPreview())) },
    });
    const dialog = await openDialog(user);
    await check(user, dialog, xlsxFile("alt.xlsx"));
    await within(dialog).findByRole("button", { name: /^Wird geprüft/ });

    await user.upload(fileInput(dialog), xlsxFile("neu.xlsx"));
    held.release(json(200, importPreview()));
    await waitFor(() => expect(within(dialog).getByText("neu.xlsx")).toBeTruthy());
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Prüfen" }).hasAttribute("disabled")).toBe(
        false,
      ),
    );
    expect(within(dialog).queryByText("Vorschau")).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    expect(await within(dialog).findByText("Vorschau")).toBeTruthy();
    expect(calls.map((call) => (call.body as { file: { name: string } }).file.name)).toEqual([
      "alt.xlsx",
      "neu.xlsx",
    ]);
  });

  test("a CSV check keeps the content kind displayed in the chooser", async () => {
    const held = heldAnswer();
    const { user, calls } = await openPage({
      api: { preview: (_body, call) => (call === 1 ? json(200, csvPreview()) : held.answer) },
    });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), csvFile());
    const select = await within(dialog).findByRole("combobox", { name: "Inhalt" });
    const validate = await within(dialog).findByRole("button", { name: "Prüfen" });
    await waitFor(() => expect(select.hasAttribute("disabled")).toBe(false));
    await user.selectOptions(select, "systems");
    await user.click(validate);
    await within(dialog).findByRole("button", { name: /^Wird geprüft/ });
    expect(select.hasAttribute("disabled")).toBe(true);
    held.release(json(200, importPreview()));
    expect(await within(dialog).findByText("Vorschau")).toBeTruthy();
    expect(calls[1]?.body).toMatchObject({ content: "systems" });
  });

  test("a department's check keeps its department: the select waits, the proposal follows the preview", async () => {
    const held = heldAnswer();
    const { user, calls } = await openPage({
      role: "keyuser",
      departments: ["org:einkauf", "org:vertrieb"],
      api: { preview: () => held.answer },
    });
    const dialog = await openLocalDialog(user);
    await check(user, dialog, xlsxFile("werkzeuge.xlsx"));
    await within(dialog).findByRole("button", { name: /^Wird geprüft/ });
    const department = within(dialog).getByRole("combobox", { name: "Abteilung" });
    expect(department.hasAttribute("disabled")).toBe(true);

    held.release(json(200, importPreview()));
    await user.click(
      await within(dialog).findByRole("button", { name: "Als Vorschlag speichern" }),
    );
    expect(await within(dialog).findByText("Vorschlag angelegt")).toBeTruthy();
    expect(
      calls.map((call) => [call.route, (call.body as { department: string }).department]),
    ).toEqual([
      ["localPreview", "org:einkauf"],
      ["localPropose", "org:einkauf"],
    ]);
  });
});

describe("row issues from packages/i18n", () => {
  test.each<Locale>(["de", "en"])(
    "a planner's refusal reads its edit.errors.invalid text in %s, not its code",
    async (locale) => {
      const { user } = await openPage({
        locale,
        api: {
          preview: () => json(200, importPreview({ rows: [...SAMPLE_ROWS, PLANNER_FAILED_ROW] })),
        },
      });
      const dialog = await openDialog(
        user,
        locale === "de" ? "Aus Tabelle übernehmen" : "Import from spreadsheet",
      );
      await check(user, dialog, xlsxFile(), locale === "de" ? "Prüfen" : "Check");
      await within(dialog).findByRole("table");
      const refused = rowOf(dialog, 6);
      const expected =
        locale === "de"
          ? [
              "Spalte ID: Die Änderung ließ sich nicht planen. Die Kennung cad ist schon vergeben.",
              "Spalte Name: Die Änderung ließ sich nicht planen. alt_cad gibt es in main nicht (mehr).",
            ]
          : [
              "Column ID: the change could not be planned. The id cad is taken already.",
              "Column Name: the change could not be planned. alt_cad does not exist in main (any more).",
            ];
      for (const text of expected) expect(within(refused).getByText(text)).toBeTruthy();
      for (const code of ["id_taken", "not_found", "addSystem", "setProperty"]) {
        expect(refused.textContent).not.toContain(code);
      }
    },
  );
});

describe("file errors from packages/i18n", () => {
  test.each<Locale>(["de", "en"])(
    "each invalid_import reason and the 413 in %s",
    async (locale) => {
      let next: () => Response = () => apiErrorResponse(500, "internal_error");
      const { user } = await openPage({ locale, api: { preview: () => next() } });
      const label = locale === "de" ? "Aus Tabelle übernehmen" : "Import from spreadsheet";
      const dialog = await openDialog(user, label);
      await user.upload(fileInput(dialog), xlsxFile());
      const validate = within(dialog).getByRole("button", {
        name: locale === "de" ? "Prüfen" : "Check",
      });
      for (const error of FILE_ERRORS) {
        next = error.answer;
        await user.click(validate);
        expect((await within(dialog).findByText(error[locale])).getAttribute("role")).toBe("alert");
      }
    },
  );

  test("a CSV file whose headers name no column of the chosen content names its sheet", async () => {
    const { user } = await openPage({
      api: {
        preview: (body) =>
          (body as { content?: string }).content === undefined
            ? invalidImport({ reason: "no_known_headers" })
            : invalidImport({ reason: "no_known_headers", sheet: "liste" }),
      },
    });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), csvFile("liste.csv"));
    const select = await within(dialog).findByRole("combobox", { name: "Inhalt" });
    expect(await within(dialog).findByText(/Keine Spalte der Datei ist bekannt/)).toBeTruthy();
    expect(within(dialog).getByText("Wählen Sie, was die Datei enthält.")).toBeTruthy();
    await user.selectOptions(select, "masterData");
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    expect(
      await within(dialog).findByText(
        "Die erste Zeile von „liste“ nennt keine Spalte dieses Inhalts. Wählen Sie einen anderen Inhalt oder nehmen Sie die Spaltennamen der Vorlage.",
      ),
    ).toBeTruthy();
  });

  test("a submit over the operation limit says so (413 maxOperations)", async () => {
    const { user } = await openPage({
      api: {
        commit: () =>
          json(413, {
            code: "payload_too_large",
            message: "too many",
            details: { limit: "maxOperations", maxOperations: 500, operations: 512 },
          }),
      },
    });
    const dialog = await openDialog(user);
    await check(user, dialog, xlsxFile());
    await user.click(await within(dialog).findByRole("button", { name: "Übernehmen" }));
    expect(
      await within(dialog).findByText(
        "512 Änderungen; ein Import schreibt höchstens 500. Wählen Sie Zeilen ab oder teilen Sie die Datei.",
      ),
    ).toBeTruthy();
  });
});

describe("a proxy cuts the answer of the save off (#939)", () => {
  const timeOut = () => new Response("<h1>504 Gateway Time-out</h1>", { status: 504 });
  const ended = (status: number, body: unknown) => () =>
    json(200, { state: "ended", status, body });
  const FAILED = "Das hat nicht geklappt. Versuchen Sie es erneut.";

  async function save(button: string, api: ImportApiOptions, locale: Locale = "de") {
    const { user, calls } = await openPage({ api, locale });
    const [label, check_] =
      locale === "de" ? ["Aus Tabelle übernehmen", "Prüfen"] : ["Import from spreadsheet", "Check"];
    const dialog = await openDialog(user, label);
    await check(user, dialog, xlsxFile(), check_);
    await user.click(await within(dialog).findByRole("button", { name: button }));
    return { dialog, saves: () => calls.filter((call) => call.route !== "preview").length };
  }

  test("„Übernehmen“ that came in says so, and is sent once", async () => {
    const { dialog, saves } = await save("Übernehmen", {
      commit: timeOut,
      outcome: ended(200, IMPORT_COMMITTED),
    });
    expect(await within(dialog).findByText("Übernommen")).toBeTruthy();
    expect(saves()).toBe(1);
  });

  test("a proposal that came in shows its number, and is sent once", async () => {
    const { dialog, saves } = await save("Als Vorschlag speichern", {
      propose: timeOut,
      outcome: ended(201, importProposal()),
    });
    expect(await within(dialog).findByText("Vorschlag angelegt")).toBeTruthy();
    expect(saves()).toBe(1);
  });

  test.each<[string, Locale, string, string, string | undefined]>([
    [
      "commit",
      "de",
      "Übernehmen",
      "Ob die Änderungen in main angekommen sind, ist nicht bekannt: Die Verbindung zum Server ist abgebrochen. „Erneut prüfen“ zeigt es: Steht dort „Die Tabelle ändert nichts an main“, sind sie da.",
      "Erneut prüfen",
    ],
    [
      "commit",
      "en",
      "Import",
      "It is not known whether the changes arrived in main: the connection to the server broke off. “Check again” shows it: if it says “The spreadsheet changes nothing in main”, they are there.",
      "Check again",
    ],
    [
      "proposal",
      "de",
      "Als Vorschlag speichern",
      "Ob der Vorschlag angelegt wurde, ist nicht bekannt: Die Verbindung zum Server ist abgebrochen. Sehen Sie in der Prüfung nach, ob er dort steht, bevor Sie es noch einmal versuchen.",
      undefined,
    ],
  ])(
    "nobody knows whether the %s came in (%s): it says so, never that it failed",
    async (_, locale, button, text, next) => {
      const { dialog, saves } = await save(button, { commit: timeOut, propose: timeOut }, locale);
      const note = await within(dialog).findByText(text);
      // Not at the end of the scrolled rows, where nobody sees it.
      expect(dialog.querySelector(".overflow-y-auto")?.contains(note)).toBe(false);
      expect(within(dialog).queryByText(FAILED)).toBeNull();
      if (next !== undefined)
        expect(within(dialog).getByRole("button", { name: next })).toBeTruthy();
      expect(saves()).toBe(1);
    },
  );
});

describe("an empty main", () => {
  const FIRST = importPreview({
    baseCommit: null,
    infos: [
      {
        code: "new_workspace",
        sheet: "",
        params: { company: "Muster GmbH", file: "catalog/organization.c4v" },
      },
    ],
    rows: [
      {
        ...(SAMPLE_ROWS[0] as (typeof SAMPLE_ROWS)[number]),
        infos: [
          {
            code: "new_department",
            sheet: "Systeme",
            row: 2,
            column: "Verantwortlich",
            params: { value: "Fertigung", element: "org:fertigung" },
          },
        ],
      },
    ],
    sheets: [{ name: "Systeme", kind: "systems", rows: 1 }],
    plan: { ...descriptionPreview({ planHash: "importhash-0001" }), baseCommit: null },
  });

  test("the import becomes the first commit: the note, the footer, Übernehmen alone", async () => {
    const { user, calls } = await openPage({
      api: {
        preview: () => json(200, FIRST),
        commit: () => json(200, { ...IMPORT_COMMITTED, parent: null }),
      },
    });
    const dialog = await openDialog(user);
    // The second download: the starter capability map, named apart from the template's links.
    const starter = within(dialog).getByRole("link", {
      name: "Fähigkeitenlandkarte für den Maschinenbau",
    });
    expect(starter.getAttribute("href")).toBe(
      "/api/v1/refs/main/import/template?format=xlsx&locale=de&starter=capabilities",
    );
    expect(starter.hasAttribute("download")).toBe(true);
    expect(within(dialog).getAllByRole("link", { name: ".xlsx" })).toHaveLength(1);

    await check(user, dialog, xlsxFile());
    expect(
      await within(dialog).findByText(
        "main hat noch keinen Stand: Der Import wird der erste Stand und legt c4visual.json und das Unternehmen „Muster GmbH“ an (catalog/organization.c4v). Den Namen ändern Sie später im Editor.",
      ),
    ).toBeTruthy();
    expect(
      within(rowOf(dialog, 2)).getByText(
        "Spalte Verantwortlich: Die Abteilung „Fertigung“ gibt es noch nicht; diese Zeile legt sie an.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByText("3 Änderungen als erster Stand von main")).toBeTruthy();
    // Nothing to propose onto: no "Als Vorschlag speichern".
    expect(within(dialog).queryByRole("button", { name: "Als Vorschlag speichern" })).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    expect(await within(dialog).findByText("Übernommen")).toBeTruthy();
    const commits = calls.filter((call) => call.route === "commit");
    expect(commits[0]?.body).toEqual({
      file: { name: "systeme.xlsx", data: "UEsDBA==" },
      expectedHead: null,
      planHash: "importhash-0001",
    });
  });

  test("a CSV file may hold the capability map, the Kennzahlenhandbuch, the fields or the tables", async () => {
    const { user } = await openPage({ api: { preview: () => json(200, csvPreview()) } });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), csvFile());
    const select = await within(dialog).findByRole("combobox", { name: "Inhalt" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([
      "Bitte wählen",
      "Systeme",
      "Schnittstellen",
      "Stammdaten",
      "Fähigkeiten",
      "Kennzahlen",
      "Felder",
      "Tabellen",
    ]);
  });
});

test.each(["de", "en"] as const)(
  "an empty workbook keeps its precise refusal and disables Check (%s)",
  async (locale) => {
    const { user, calls } = await openPage({ locale, audience: "expert" });
    const dialog = await openDialog(
      user,
      locale === "de" ? "Aus Tabelle übernehmen" : "Import from spreadsheet",
    );
    await user.upload(
      fileInput(dialog),
      new File([], "empty.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    );
    const button = within(dialog).getByRole("button", {
      name: locale === "de" ? "Prüfen" : "Check",
    });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).getByRole("alert").textContent).toBe(
      locale === "de" ? "Die Datei enthält keine Werte." : "The file contains no values.",
    );
    await user.click(button);
    expect(calls).toHaveLength(0);
    expect(within(dialog).getByRole("alert").textContent).toContain(
      locale === "de" ? "keine Werte" : "no values",
    );
  },
);
