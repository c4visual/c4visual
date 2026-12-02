// The spreadsheet import end to end against the Docker stack, the browser part
// (the rest is in the server tests; ADR-0032, ADR-0021, ADR-0022 amendment
// 2026-11-12). The samples are the demo company's: `examples/demo-company-layer/import/`
// (`systeminventar.xlsx`, three sheets saved by Excel, and `systeme.csv`, its "Systeme" sheet as a
// `;`-separated Windows-1252 CSV; the folder's README lists what each row does). Before the tests
// the local admin creates `scenario/import-e2e-<hex>` from main. The OIDC `expert` downloads the
// scenario's template from the import dialog and imports it again: every row Unverändert, nothing
// to take over. The sample shows its rows as Neu, Ändern, Unverändert and Übersprungen (the
// skip with its column) and the findings delta, and "Als Vorschlag speichern" proposes it onto the
// scenario (origin `import`; the scenario stays). Then the admin changes one of the sample's
// values on the scenario while the preview is open: "Übernehmen" answers `ref_changed`, the
// "ref moved" dialog names the new head and "Aktualisieren" shows the new plan with one change
// fewer; "Übernehmen" writes one commit (origin `import`, audited) and the scenario's landscape
// shows the new systems. Importing the sample and the CSV again shows only Unverändert and the
// skipped rows and writes nothing. A KeyUser gets only the import of their department's local
// tools in any mode, never the catalog import, and the server refuses the catalog routes.
// Serial: each test goes on from the state the one before left. The sample's ids are fixed (they
// are the demo's), so everything it writes lands on the run's scenario only, never on main;
// afterwards the local admin declines the proposal if it is still open and archives the scenario.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ProposalDetail, RefInfo, RefsResponse } from "@c4visual/api-contract";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { OIDC_USERS, type OidcUsername, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, auditFor, runId, workspace } from "../support/writes";

// The expert and the keyuser sign in through the IdP; the local admin's state only sets up.
test.use({ storageState: { cookies: [], origins: [] } });
// Each test needs what the one before created; after a failure the rest is skipped.
test.describe.configure({ mode: "serial" });

const id = runId();
/** The run's part of the scenario's slug: the run id as a `RefSlug` (`e2e-3f9a0c1d2b`). */
const SLUG_TOKEN = id.replace(/_/g, "-");
const SCENARIO = {
  slug: `import-${SLUG_TOKEN}`,
  ref: `scenario/import-${SLUG_TOKEN}`,
} as const;

/** The demo company's import samples. */
const SAMPLES = new URL("../../../../examples/demo-company-layer/import/", import.meta.url);
const XLSX = {
  name: "systeminventar.xlsx",
  path: fileURLToPath(new URL("systeminventar.xlsx", SAMPLES)),
};
const CSV = { name: "systeme.csv", path: fileURLToPath(new URL("systeme.csv", SAMPLES)) };

const SYSTEMS_FILE = "catalog/systems.c4v";
/** The CRM's vendor in the example, and the sample's: the admin's commit makes them equal. */
const CRM_VENDOR = { old: "Beispiel CRM GmbH", new: "Beispiel CRM SE" } as const;

/** The sample's rows per sheet as the folder's README lists them: `[row, action]`. */
const SAMPLE_ROWS = {
  systems: [
    [2, "unchanged"],
    [3, "changed"],
    [4, "unchanged"],
    [5, "changed"],
    [6, "new"],
    [7, "new"],
    [8, "skipped"],
  ],
  masterData: [
    [2, "unchanged"],
    [3, "new"],
    [4, "changed"],
  ],
  interfaces: [
    [2, "unchanged"],
    [3, "changed"],
    [4, "new"],
    [5, "new"],
    [6, "skipped"],
  ],
} as const;
type SheetKind = keyof typeof SAMPLE_ROWS;

/** What importing the sample plans: one operation per new or changed row and field group. */
const SAMPLE_OPERATIONS = 12;
/** The new systems of the sample, on the landscape after the commit. */
const NEW_SYSTEMS = ["element:caq", "element:pmv"] as const;

/** The number of the proposal the dialog makes, set by the test that sends it. */
let proposalNumber = 0;

/** `ref` as the router writes it in a path (`scenario%2Fimport-…`). */
function inPath(ref: string): string {
  return encodeURIComponent(ref);
}

/** `text` as a literal in a regular expression. */
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A UI text without its markup (`<commit>`), as the page draws it. */
function plain(text: string): string {
  return text.replace(/<\/?[a-z]+>/g, "");
}

/**
 * Signs `username` in on main's landscape, then opens `path`: the sign-in returns to a path
 * without an encoded ref, so the ref's `%2F` never travels through the IdP's redirect.
 */
async function openAs(page: Page, username: OidcUsername, path: string): Promise<void> {
  await signIn(page, username);
  await page.goto(path);
}

/** `GET` of an API route; fails unless it answers 200. */
async function getJson<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(path);
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

async function refInfo(request: APIRequestContext, name: string): Promise<RefInfo | undefined> {
  return (await getJson<RefsResponse>(request, "/api/v1/refs")).refs.find(
    (ref) => ref.name === name,
  );
}

async function headOf(request: APIRequestContext, name: string): Promise<string> {
  const head = (await refInfo(request, name))?.commit;
  if (head === undefined) throw new Error(`${name} is not in the ref list`);
  return head;
}

async function fileOn(request: APIRequestContext, ref: string, path: string): Promise<string> {
  return (await workspace(request, ref)).file(path);
}

function proposal(request: APIRequestContext, number: number): Promise<ProposalDetail> {
  return getJson<ProposalDetail>(request, `/api/v1/proposals/${number}`);
}

/** A sample file as an import request's `file` (`{ name, data }`, base64). */
function fileBody(file: { readonly name: string; readonly path: string }) {
  return { name: file.name, data: readFileSync(file.path).toString("base64") };
}

/** The page action "Aus Tabelle übernehmen" (Experts and admins in Expert mode). */
function importButton(page: Page): Locator {
  return page.getByRole("button", { name: t("import.action"), exact: true });
}

function importDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: t("import.dialog.title"), exact: true });
}

/** The mode switcher's button of `label`, in the top bar. */
function modeButton(page: Page, label: string): Locator {
  return page
    .getByRole("group", { name: t("shell.mode.label") })
    .getByRole("button", { name: label, exact: true });
}

/** Opens the import dialog from the page header of the scenario's landscape. */
async function openImport(page: Page): Promise<Locator> {
  await importButton(page).click();
  const dialog = importDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

/** A file for the dialog's input: a path, or a name with its bytes. */
type PickedFile = Parameters<Locator["setInputFiles"]>[0];

/** Step 1: picks a file and, once it is read, "Prüfen" opens the preview. */
async function validate(dialog: Locator, file: PickedFile): Promise<void> {
  await dialog.locator('input[type="file"]').setInputFiles(file);
  const check = dialog.getByRole("button", { name: t("import.dialog.validate"), exact: true });
  await expect(check).toBeEnabled();
  await check.click();
  await expect(
    dialog.getByRole("heading", { name: t("import.dialog.preview.title"), exact: true }),
  ).toBeVisible();
}

/** The footer's "N Änderungen auf <ref>, Stand <commit>". */
function footer(dialog: Locator, count: number, commit: string): Locator {
  return dialog.getByText(
    t("import.dialog.footer", { count, ref: SCENARIO.ref, commit: commit.slice(0, 7) }),
    { exact: true },
  );
}

/** The sheet tab of a content kind ("Systeme 7"), `rows` a count or any count. */
function sheetTab(dialog: Locator, kind: SheetKind, rows?: number): Locator {
  const sheet = t(`import.sheet.${kind}`);
  return dialog
    .getByRole("group", { name: t("import.dialog.preview.sheets"), exact: true })
    .getByRole("button", {
      name:
        rows === undefined
          ? new RegExp(`^${literal(sheet)} \\d+$`)
          : t("import.dialog.preview.sheet", { sheet, count: rows }),
    });
}

/** The rows of the sheet the preview shows: `[row, action]` from the table's data attributes. */
async function shownRows(dialog: Locator, count: number): Promise<[number, string][]> {
  const rows = dialog.locator("tbody tr[data-row][data-action]");
  await expect(rows).toHaveCount(count);
  return rows.evaluateAll((elements) =>
    elements.map((row) => [
      Number((row as HTMLElement).dataset.row),
      (row as HTMLElement).dataset.action ?? "",
    ]),
  );
}

function tableRow(dialog: Locator, row: number): Locator {
  return dialog.locator(`tbody tr[data-row="${row}"]`);
}

/** Shows each sheet of the sample and checks its rows against `expected`. */
async function expectSampleRows(
  dialog: Locator,
  expected: Readonly<Record<SheetKind, readonly (readonly [number, string])[]>>,
): Promise<void> {
  for (const kind of ["systems", "masterData", "interfaces"] as const) {
    const tab = sheetTab(dialog, kind, expected[kind].length);
    await tab.click();
    await expect(tab).toHaveAttribute("aria-pressed", "true");
    expect(await shownRows(dialog, expected[kind].length), kind).toEqual(expected[kind]);
  }
}

/** The send buttons in the preview's footer. */
function sendButtons(dialog: Locator): { commit: Locator; propose: Locator } {
  return {
    commit: dialog.getByRole("button", { name: t("import.dialog.commit"), exact: true }),
    propose: dialog.getByRole("button", { name: t("import.dialog.propose"), exact: true }),
  };
}

/** A preview that changes nothing: both buttons disabled with "Die Tabelle ändert nichts an …". */
async function expectNothingToTake(dialog: Locator): Promise<void> {
  const { commit, propose } = sendButtons(dialog);
  await expect(commit).toBeDisabled();
  await expect(propose).toBeDisabled();
  await expect(
    dialog.getByText(t("import.dialog.blocked.nothing", { ref: SCENARIO.ref }), { exact: true }),
  ).toBeVisible();
}

test.beforeAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    const created = await admin.post("/api/v1/scenarios", {
      data: { name: SCENARIO.slug, from: "main" },
    });
    expect(created.status(), await created.text()).toBe(201);
    expect(((await created.json()) as RefInfo).name).toBe(SCENARIO.ref);
  });
});

// The proposal is declined if it is still open and the scenario archived if it is still listed:
// main and the ref list look as before on a kept stack.
test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    try {
      if (proposalNumber !== 0 && (await proposal(admin, proposalNumber)).status === "open") {
        const declined = await admin.post(`/api/v1/proposals/${proposalNumber}/decline`, {
          data: { reason: `E2E ${id}: aufräumen nach einem Fehlschlag` },
        });
        expect(declined.status(), await declined.text()).toBe(200);
      }
    } finally {
      if ((await refInfo(admin, SCENARIO.ref)) !== undefined) {
        const archived = await admin.post(`/api/v1/scenarios/${SCENARIO.slug}/archive`);
        expect(archived.status(), await archived.text()).toBe(200);
      }
    }
  });
});

test("an Expert downloads the scenario's template and imports it again: only Unverändert rows", async ({
  page,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/landscape`);
  const head = await headOf(page.request, SCENARIO.ref);
  const dialog = await openImport(page);
  let template: PickedFile = [];

  await test.step("Vorlage herunterladen (.xlsx): the scenario's catalog as a workbook", async () => {
    const download = page.waitForEvent("download");
    await dialog.getByRole("link", { name: ".xlsx", exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(
      `${t("import.template.filePrefix")}-${SCENARIO.ref.replace("/", "-")}.xlsx`,
    );
    const saved = test.info().outputPath(file.suggestedFilename());
    await file.saveAs(saved);
    const buffer = readFileSync(saved);
    // A zip: the workbook's package.
    expect(buffer.subarray(0, 2).toString("latin1")).toBe("PK");
    // Its bytes, not its path: the output folder is named after the test title, and Chromium on
    // the CI runner picks no file from a path with an umlaut ("Unverändert").
    template = {
      name: file.suggestedFilename(),
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer,
    };
  });

  await test.step("the template imports with zero changes: every row Unverändert", async () => {
    await validate(dialog, template);
    await expect(footer(dialog, 0, head)).toBeVisible();
    for (const kind of ["systems", "masterData", "interfaces"] as const) {
      const tab = sheetTab(dialog, kind);
      await tab.click();
      await expect(tab).toHaveAttribute("aria-pressed", "true");
      await expect(dialog.locator("tbody tr[data-row][data-action]").first()).toBeVisible();
      await expect(
        dialog.locator('tbody tr[data-row][data-action]:not([data-action="unchanged"])'),
      ).toHaveCount(0);
    }
    // The ERP of the example, matched by its ID.
    await sheetTab(dialog, "systems").click();
    await expect(
      dialog
        .locator('tbody tr[data-action="unchanged"]')
        .filter({ has: page.getByRole("cell", { name: "erp", exact: true }) }),
    ).toHaveCount(1);
    await expectNothingToTake(dialog);
  });

  expect(await headOf(page.request, SCENARIO.ref)).toBe(head);
});

test("the sample: Neu, Ändern, Unverändert and Übersprungen; Als Vorschlag speichern proposes it", async ({
  page,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/landscape`);
  const head = await headOf(page.request, SCENARIO.ref);
  const dialog = await openImport(page);

  await test.step("the preview: one tab per sheet with its count, each row's action", async () => {
    await validate(dialog, XLSX.path);
    await expect(footer(dialog, SAMPLE_OPERATIONS, head)).toBeVisible();
    await expectSampleRows(dialog, SAMPLE_ROWS);
  });

  await test.step("the details: Hersteller alt → neu, the skipped rows with their column", async () => {
    await sheetTab(dialog, "systems").click();
    await expect(tableRow(dialog, 3)).toContainText(
      t("import.dialog.table.change", {
        column: "Hersteller",
        old: CRM_VENDOR.old,
        value: CRM_VENDOR.new,
      }),
    );
    // Without an ID, matched by its name.
    await expect(tableRow(dialog, 5)).toContainText("Lagerverwaltung (LVS)");
    await expect(tableRow(dialog, 5)).toContainText("wms");
    await expect(tableRow(dialog, 6)).toContainText(t("import.dialog.action.new"));
    await expect(tableRow(dialog, 8)).toContainText(
      // An unknown ID: only a display name creates a department, and the text says so.
      t("import.issue.unknown_reference_department", {
        column: "Verantwortlich",
        value: "versand",
      }),
    );
    // A skipped row has nothing to take; a new one can be unticked.
    await expect(
      dialog.getByRole("checkbox", { name: t("import.dialog.table.takeRow", { row: 8 }) }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole("checkbox", { name: t("import.dialog.table.takeRow", { row: 6 }) }),
    ).toBeChecked();
    await sheetTab(dialog, "interfaces").click();
    await expect(tableRow(dialog, 6)).toContainText(
      t("import.issue.unknown_reference", { column: "Quelle", value: "etikettendruck" }),
    );
  });

  await test.step("Diagnosen: two infos, nobody uses the new systems yet; no new error", async () => {
    await expect(
      dialog.getByRole("heading", {
        name: `${t("import.dialog.findings.heading")} · ${t("import.dialog.findings.introduced", { number: 2 })}`,
        exact: true,
      }),
    ).toBeVisible();
    await expect(dialog.locator('[data-code="C4V-SYS-002"][data-state="introduced"]')).toHaveCount(
      2,
    );
    await expect(sendButtons(dialog).commit).toBeEnabled();
  });

  await test.step("Als Vorschlag speichern: a proposal onto the scenario, origin import", async () => {
    const title = t("import.dialog.proposalTitle", { file: XLSX.name });
    await sendButtons(dialog).propose.click();
    const sent = dialog.getByRole("status").filter({ hasText: t("import.dialog.sent.title") });
    await expect(sent).toBeVisible();
    const open = dialog.getByRole("link", { name: t("import.dialog.sent.open"), exact: true });
    const href = (await open.getAttribute("href")) ?? "";
    expect(href).toMatch(new RegExp(`/r/${literal(inPath(SCENARIO.ref))}/review/proposals/\\d+$`));
    proposalNumber = Number(/\/proposals\/(\d+)$/.exec(href)?.[1]);
    await expect(sent).toContainText(
      t("import.dialog.sent.description", { number: proposalNumber, title }),
    );
    expect(await proposal(page.request, proposalNumber)).toMatchObject({
      number: proposalNumber,
      title,
      status: "open",
      origin: "import",
      target: SCENARIO.ref,
    });
    // The branch has the import, the scenario not yet.
    expect(await fileOn(page.request, `proposal/${proposalNumber}`, SYSTEMS_FILE)).toContain(
      'system caq "CAQ-System"',
    );
    expect(await headOf(page.request, SCENARIO.ref)).toBe(head);

    await open.click();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  });

  await test.step("the expert declines it, so the commit below lands on the same scenario", async () => {
    const declined = await page.request.post(`/api/v1/proposals/${proposalNumber}/decline`, {
      data: { reason: `E2E ${id}: der Import wird direkt übernommen` },
    });
    expect(declined.status(), await declined.text()).toBe(200);
  });
});

test("Übernehmen after the scenario moved: the new preview, one import commit, the new systems on the landscape", async ({
  page,
  playwright,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/landscape`);
  const headBefore = await headOf(page.request, SCENARIO.ref);
  const mainHead = await headOf(page.request, "main");
  const dialog = await openImport(page);
  let moved = "";
  let committed = "";

  await test.step("the preview on the scenario's head", async () => {
    await validate(dialog, XLSX.path);
    await expect(footer(dialog, SAMPLE_OPERATIONS, headBefore)).toBeVisible();
  });

  await test.step("meanwhile the admin gives the CRM the sample's vendor on the scenario", async () => {
    await asAdmin(playwright, async (admin) => {
      const { commit, files } = await workspace(admin, SCENARIO.ref);
      const text = files.get(SYSTEMS_FILE) ?? "";
      expect(text.split(`vendor "${CRM_VENDOR.old}"`)).toHaveLength(2);
      const response = await admin.post(`/api/v1/refs/${inPath(SCENARIO.ref)}/commits`, {
        data: {
          expectedParent: commit,
          changes: {
            upsert: [
              {
                path: SYSTEMS_FILE,
                // Besides the vendor the import would also write, a line the import never
                // touches: the resulting files differ from the preview's, so the re-plan's planHash
                // differs and the commit answers 409 ref_changed. With the vendor alone the
                // result would be identical and the server would commit it (ADR-0032).
                content: `${text.replace(`vendor "${CRM_VENDOR.old}"`, `vendor "${CRM_VENDOR.new}"`)}// E2E ${id}: Notiz der Administration\n`,
              },
            ],
            delete: [],
          },
          message: `E2E ${id}: CRM-Hersteller im Szenario`,
          origin: "editor",
        },
      });
      expect(response.status(), await response.text()).toBe(201);
    });
    moved = await headOf(page.request, SCENARIO.ref);
    expect(moved).not.toBe(headBefore);
  });

  await test.step("Übernehmen: ref_changed, the ref-moved dialog with the new plan", async () => {
    await sendButtons(dialog).commit.click();
    const movedDialog = page.getByRole("dialog", {
      name: t("import.dialog.moved.title", { ref: SCENARIO.ref }),
      exact: true,
    });
    await expect(movedDialog).toBeVisible();
    await expect(movedDialog).toContainText(
      plain(t("import.dialog.moved.moved", { ref: SCENARIO.ref, commit: moved.slice(0, 7) })),
    );
    await expect(movedDialog).toContainText(
      plain(t("import.dialog.moved.workedOn", { commit: headBefore.slice(0, 7) })),
    );
    await expect(movedDialog).toContainText(
      t("import.dialog.moved.note", { count: SAMPLE_OPERATIONS - 1 }),
    );
    // Nothing was written: the scenario is still at the admin's commit.
    expect(await headOf(page.request, SCENARIO.ref)).toBe(moved);
    await movedDialog
      .getByRole("button", { name: t("import.dialog.moved.update"), exact: true })
      .click();
    await expect(movedDialog).toBeHidden();
  });

  await test.step("the new preview: the CRM row is Unverändert now, one change fewer", async () => {
    await expect(footer(dialog, SAMPLE_OPERATIONS - 1, moved)).toBeVisible();
    await expectSampleRows(dialog, {
      ...SAMPLE_ROWS,
      systems: SAMPLE_ROWS.systems.map(([row, action]) =>
        row === 3 ? ([row, "unchanged"] as const) : ([row, action] as const),
      ),
    });
  });

  await test.step("Übernehmen writes one commit onto the scenario", async () => {
    await sendButtons(dialog).commit.click();
    const done = dialog.getByRole("status").filter({ hasText: t("import.dialog.done.title") });
    await expect(done).toBeVisible();
    committed = await headOf(page.request, SCENARIO.ref);
    expect(committed).not.toBe(moved);
    await expect(done).toContainText(
      t("import.dialog.done.description", {
        count: SAMPLE_OPERATIONS - 1,
        ref: SCENARIO.ref,
        commit: committed.slice(0, 7),
      }),
    );
    await dialog.getByRole("button", { name: t("import.dialog.close"), exact: true }).click();
    await expect(dialog).toBeHidden();
    const systems = await fileOn(page.request, SCENARIO.ref, SYSTEMS_FILE);
    expect(systems).toContain('system caq "CAQ-System"');
    expect(systems).toContain('system pmv "Prüfmittelverwaltung"');
    // Additive: the skipped row added nothing, nothing was deleted.
    expect(systems).not.toContain("etikettendruck");
    // Only the scenario: main is where it was.
    expect(await headOf(page.request, "main")).toBe(mainHead);
    expect(await fileOn(page.request, "main", SYSTEMS_FILE)).not.toContain("system caq");
  });

  await test.step("the audit log: one import commit of the scenario, by the expert", async () => {
    await asAdmin(playwright, async (admin) => {
      const updates = (await auditFor(admin, { runId: SLUG_TOKEN, origin: "import" })).filter(
        (event) => event.type === "ref-update" && event.ref === SCENARIO.ref,
      );
      expect(updates).toEqual([
        expect.objectContaining({
          old: moved,
          new: committed,
          transport: "rest",
          actor: expect.objectContaining({ displayName: OIDC_USERS.expert.name }),
        }),
      ]);
    });
  });

  await test.step("the scenario's landscape shows the new systems", async () => {
    await page.goto(`/r/${inPath(SCENARIO.ref)}/landscape`);
    const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
    for (const key of NEW_SYSTEMS) {
      await expect(diagram.locator(`.react-flow__node[data-id="${key}"]`)).toBeVisible();
    }
  });
});

test("importing the sample and its CSV again shows only Unverändert and the skipped rows; nothing is written", async ({
  page,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/landscape`);
  const head = await headOf(page.request, SCENARIO.ref);
  const dialog = await openImport(page);
  const unchanged = (rows: readonly (readonly [number, string])[]) =>
    rows.map(([row, action]) => [row, action === "skipped" ? "skipped" : "unchanged"] as const);

  await test.step("the .xlsx: no Neu, no Ändern; nothing to take over", async () => {
    await validate(dialog, XLSX.path);
    await expect(footer(dialog, 0, head)).toBeVisible();
    await expectSampleRows(dialog, {
      systems: unchanged(SAMPLE_ROWS.systems),
      masterData: unchanged(SAMPLE_ROWS.masterData),
      interfaces: unchanged(SAMPLE_ROWS.interfaces),
    });
    await expectNothingToTake(dialog);
  });

  await test.step("the .csv (Windows-1252, ;): read as Systeme, its umlauts kept, unchanged", async () => {
    await dialog.getByRole("button", { name: t("import.dialog.back"), exact: true }).click();
    await dialog.locator('input[type="file"]').setInputFiles(CSV.path);
    await expect(dialog.getByText(t("import.dialog.content.hint"), { exact: true })).toBeVisible();
    await expect(
      dialog.getByRole("combobox", { name: t("import.dialog.content.label"), exact: true }),
    ).toHaveValue("systems");
    await dialog.getByRole("button", { name: t("import.dialog.validate"), exact: true }).click();
    await expect(
      dialog.getByText(
        t("import.dialog.preview.sheet", {
          sheet: t("import.sheet.systems"),
          count: SAMPLE_ROWS.systems.length,
        }),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(footer(dialog, 0, head)).toBeVisible();
    expect(await shownRows(dialog, SAMPLE_ROWS.systems.length)).toEqual(
      unchanged(SAMPLE_ROWS.systems),
    );
    await expect(tableRow(dialog, 7)).toContainText("Prüfmittelverwaltung");
    await expectNothingToTake(dialog);
  });

  expect(await headOf(page.request, SCENARIO.ref)).toBe(head);
});

test("a KeyUser gets only their department's local tools import; the catalog routes refuse", async ({
  page,
}) => {
  await openAs(page, "keyuser-vertrieb", `/r/${inPath(SCENARIO.ref)}/landscape`);
  const heading = page.getByRole("heading", { level: 1 });

  // The mode follows the user on the server: the KeyUser is back to their role's default
  // afterwards, for the specs that sign them in later.
  try {
    for (const mode of ["keyUser", "expert"] as const) {
      await test.step(`${mode} mode: "Aus Tabelle übernehmen" is the local tools'`, async () => {
        const button = modeButton(page, t(`audience.${mode}.label`));
        if ((await button.getAttribute("aria-pressed")) !== "true") {
          const saved = page.waitForResponse(
            (response) =>
              response.request().method() === "PUT" &&
              new URL(response.url()).pathname === "/api/v1/me/preferences",
          );
          await button.click();
          await saved;
        }
        await expect(button).toHaveAttribute("aria-pressed", "true");
        await expect(heading).toBeVisible();
        await importButton(page).click();
        const local = page.getByRole("dialog", { name: t("import.local.title"), exact: true });
        await expect(local).toBeVisible();
        await expect(importDialog(page)).toHaveCount(0);
        await expect(local.getByRole("button", { name: t("import.dialog.commit") })).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(local).toHaveCount(0);
      });
    }
  } finally {
    const reset = await page.request.put("/api/v1/me/preferences", { data: {} });
    expect(reset.status(), await reset.text()).toBe(200);
  }

  await test.step("the three mutations answer 403; the read-only template answers 200", async () => {
    const base = `/api/v1/refs/${inPath(SCENARIO.ref)}/import`;
    const head = await headOf(page.request, SCENARIO.ref);
    const file = fileBody(XLSX);
    const answers = await Promise.all([
      page.request.post(`${base}/preview`, { data: { file } }),
      page.request.post(base, {
        data: { file, expectedHead: head, planHash: "0".repeat(64) },
      }),
      page.request.post(`${base}/proposals`, {
        data: { file, base: head, title: `E2E ${id}` },
      }),
      page.request.get(`${base}/template`, { params: { format: "xlsx", locale: "de" } }),
    ]);
    expect(answers.map((answer) => answer.status())).toEqual([403, 403, 403, 200]);
    const template = answers[3];
    if (template === undefined) throw new Error("Missing template response");
    expect(template.headers()["content-type"]).toContain(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect([...(await template.body()).subarray(0, 4)]).toEqual([80, 75, 3, 4]);
    expect(await headOf(page.request, SCENARIO.ref)).toBe(head);
  });
});
