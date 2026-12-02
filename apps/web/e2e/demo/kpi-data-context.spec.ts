// KPIs and their data end to end on the demo company: the local admin opens „Kennzahlen“ from
// the sidebar, reads the catalogue, opens
// Nettoumsatz and follows „Woher kommt die Zahl?“ from the invoice lines' field to the ERP module
// that creates them, the steps that write them and the report that shows the number. The
// Kennzahlenhandbuch downloads from the catalogue and, read back through „Aus Tabelle übernehmen“
// in Expert mode, changes nothing on main. Stammdaten · Datenmodell shows, beside its diagram, the
// bus matrix of the demo company's README, and its Export menu downloads the AI context pack, the same bytes as MCP
// `get_context_pack` for main's commit.
//
// Part of the Playwright project `demo` (`pnpm e2e --demo`, CI job e2e), after demo-load.spec.ts
// (one worker, files in alphabetical order): it needs the demo company on main. It writes nothing:
// the import plans zero operations, and the modes it switches stay in the page (the preferences
// answer in the browser), so the admin's stored mode stays Management for the guides' screenshots
// that follow on the same stack.
import { readFile } from "node:fs/promises";
import {
  type RefsResponse,
  UpdateUserPreferencesRequest,
  type UserPreferences,
} from "@c4visual/api-contract";
import type { BrowserContext, Download, Locator, Page } from "@playwright/test";
import { adminCredentials } from "../support/env";
import { connectMcp, toolJson } from "../support/mcp";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

const NETTOUMSATZ = "measure:nettoumsatz";
/** The demo company's KPIs and how many are linked to data (its README, „Kennzahlen“). */
const MEASURES = { count: 19, linked: 18 } as const;
/** The facts of the README's bus matrix. */
const BUS_MATRIX_ROWS = 12;

/** The mode switcher's button of `label`, in the top bar. */
function modeButton(page: Page, label: string): Locator {
  return page
    .getByRole("group", { name: t("shell.mode.label") })
    .getByRole("button", { name: label, exact: true });
}

/**
 * Answers the preferences in the browser: a mode switch stays in this page and never reaches
 * the admin's stored preferences, which the guides' screenshots read after this spec.
 */
async function keepPreferencesInPage(page: Page): Promise<void> {
  let preferences: UserPreferences = { audience: "management" };
  await page.route(
    (url) => url.pathname === "/api/v1/me/preferences",
    async (route) => {
      const method = route.request().method();
      if (method === "PUT")
        preferences = UpdateUserPreferencesRequest.parse(route.request().postDataJSON());
      else if (method !== "GET") return route.continue();
      await route.fulfill({ json: preferences });
    },
  );
}

/** The local admin's sign-in: `?method=local`, the form alone (the stack has a mock IdP too). */
async function signInAsAdmin(page: Page): Promise<void> {
  const admin = adminCredentials();
  await page.goto("/login?method=local");
  await page.getByLabel(t("shell.signIn.local.username")).fill(admin.username);
  await page.getByLabel(t("shell.signIn.local.password"), { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: t("shell.signIn.local.submit"), exact: true }).click();
  await expect(page).toHaveURL(/\/r\/main\/landscape$/);
  await expect(modeButton(page, t("audience.management.label"))).toHaveAttribute(
    "aria-pressed",
    "true",
  );
}

async function switchMode(page: Page, label: string): Promise<void> {
  await modeButton(page, label).click();
  await expect(modeButton(page, label)).toHaveAttribute("aria-pressed", "true");
}

/** The sidebar's link `label`. */
function sidebarLink(page: Page, label: string): Locator {
  return page
    .getByRole("navigation", { name: t("shell.nav.label") })
    .getByRole("link", { name: label, exact: true });
}

async function mainHead(page: Page): Promise<string> {
  const answer = await page.request.get("/api/v1/refs");
  expect(answer.status(), await answer.text()).toBe(200);
  const main = ((await answer.json()) as RefsResponse).refs.find((ref) => ref.name === "main");
  if (main === undefined) throw new Error("main is not in the ref list");
  return main.commit;
}

/** A finished download's bytes; saved in the test's output folder and attached to the report. */
async function bytesOf(download: Download): Promise<Buffer> {
  expect(await download.failure()).toBeNull();
  const path = test.info().outputPath(download.suggestedFilename());
  await download.saveAs(path);
  await test.info().attach(download.suggestedFilename(), { path });
  return readFile(path);
}

/** The browser's session cookie as a request header, for the MCP client. */
async function sessionCookie(context: BrowserContext, baseURL: string): Promise<string> {
  const cookies = await context.cookies(baseURL);
  expect(cookies.length, "the admin's session cookie").toBeGreaterThan(0);
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

test("Kennzahlen → Nettoumsatz → where the number comes from, the handbook round trip, Datenmodell and the context pack", async ({
  page,
  context,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");
  await keepPreferencesInPage(page);
  await signInAsAdmin(page);
  const head = await mainHead(page);
  let handbook: Buffer | undefined;
  let handbookName = "";

  await test.step("the KPI catalogue: every KPI with owner, unit, target, reports and data", async () => {
    await sidebarLink(page, t("nav.kpis")).click();
    await expect(page).toHaveURL(/\/r\/main\/kpis$/);
    await expect(
      page.getByRole("heading", { level: 1, name: t("explore.kpis.measures.title") }),
    ).toBeVisible();
    const table = page.getByRole("table", { name: t("explore.kpis.measures.title") });
    await expect(table.locator("tbody tr[data-measure]")).toHaveCount(MEASURES.count);
    await expect(table.locator('td[data-linked="true"]')).toHaveCount(MEASURES.linked);
    // The one KPI without data, a state in `text-3`, not a finding.
    await expect(
      table.locator('tr[data-measure="measure:kundenzufriedenheit"] td[data-linked="false"]'),
    ).toHaveText(t("views.table.measures.data.missing"));
    const row = table.locator(`tr[data-measure="${NETTOUMSATZ}"]`);
    await expect(row.getByRole("cell", { name: "Controlling", exact: true })).toBeVisible();
    await expect(row.getByRole("cell", { name: "EUR", exact: true })).toBeVisible();
    await expect(
      row.getByRole("cell", { name: "+4 % gegenüber dem Vorjahr", exact: true }),
    ).toBeVisible();
    await expect(
      row.getByRole("link", { name: "Monatsbericht Geschäftsführung", exact: true }),
    ).toBeVisible();
    await expect(row.locator("td[data-linked]")).toHaveText(t("views.table.measures.data.linked"));
  });

  await test.step("Nettoumsatz: its definition, then „Woher kommt die Zahl?“", async () => {
    await page
      .getByRole("table", { name: t("explore.kpis.measures.title") })
      .getByRole("link", { name: "Nettoumsatz", exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/r/main/kpis/${encodeURIComponent(NETTOUMSATZ)}$`, "u"),
    );
    await expect(page.getByRole("heading", { level: 1, name: "Nettoumsatz" })).toBeVisible();
    // The aliases under the title.
    await expect(page.locator("[data-aliases]")).toContainText("Umsatz, Net sales");
    await expect(page.locator('[data-fact="definition"]')).toContainText(
      "Fakturierter Nettowert nach Gutschriften",
    );
    await expect(page.locator('[data-fact="unit"]')).toContainText("EUR");
    await expect(page.locator('[data-fact="owner"]')).toContainText("Controlling");

    const origin = page.getByRole("region", {
      name: t("explore.kpis.page.origin.title"),
      exact: true,
    });
    await expect(origin).toHaveAttribute("data-origin", "data");
    // The field the KPI sums, on the invoice lines.
    const field = origin.locator('[data-hop="field"]');
    await expect(field.getByRole("link", { name: "Nettowert", exact: true })).toBeVisible();
    // Bewegungsdaten pages stay out of Management mode: the record reads as text.
    await expect(field).toContainText("Rechnungsposition");
    // Management mode reads the system in business words: „aus dem führenden System …“, the ERP
    // module that creates the invoice lines.
    const system = origin.locator('[data-hop="system"]');
    await expect(system).toContainText(t("explore.kpis.page.origin.fromLeading"));
    await expect(
      system.getByRole("link", { name: "Vertrieb und Fakturierung", exact: true }),
    ).toBeVisible();
    // The steps that write them: Auftragszentrum's invoicing, linked to its journey.
    const invoicing = origin
      .locator('[data-hop="steps"] li[data-step="Task_Rechnung"]')
      .filter({ has: page.getByRole("link", { name: "Ausgangsrechnung stellen", exact: true }) });
    await expect(invoicing).toHaveCount(1);
    await expect(
      invoicing.getByRole("link", { name: "Auftragszentrum", exact: true }),
    ).toBeVisible();
    // The report that shows the number.
    await expect(
      origin
        .locator('[data-hop="reports"]')
        .getByRole("link", { name: "Monatsbericht Geschäftsführung", exact: true }),
    ).toBeVisible();

    // The step's process opens its journey.
    await invoicing.getByRole("link", { name: "Ausgangsrechnung stellen", exact: true }).click();
    await expect(page).toHaveURL(/\/r\/main\/process\/faktura$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Ausgangsrechnung stellen" }),
    ).toBeVisible();
  });

  await test.step("„Kennzahlenhandbuch herunterladen (.xlsx)“ in Management mode", async () => {
    await sidebarLink(page, t("nav.kpis")).click();
    await expect(page).toHaveURL(/\/r\/main\/kpis$/);
    // Management reads and downloads; the import is an Expert's.
    await expect(page.getByRole("button", { name: t("import.action"), exact: true })).toHaveCount(
      0,
    );
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: t("explore.kpis.measures.handbook"), exact: true }).click(),
    ]);
    handbookName = download.suggestedFilename();
    expect(handbookName).toBe(`${t("import.template.filePrefix")}-main.xlsx`);
    handbook = await bytesOf(download);
    // A zip: the workbook's package.
    expect(handbook.subarray(0, 2).toString("latin1")).toBe("PK");
  });

  await test.step("the handbook re-imports with zero operations: every KPI Unverändert", async () => {
    if (handbook === undefined) throw new Error("no handbook");
    await switchMode(page, t("audience.expert.label"));
    await page.getByRole("button", { name: t("import.action"), exact: true }).click();
    const dialog = page.getByRole("dialog", { name: t("import.dialog.title"), exact: true });
    await expect(dialog).toBeVisible();
    // Its bytes, not its path: the output folder is named after the test title, and Chromium on
    // the CI runner picks no file from a path with an umlaut (writes/spreadsheet-import.spec.ts).
    await dialog.locator('input[type="file"]').setInputFiles({
      name: handbookName,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: handbook,
    });
    const check = dialog.getByRole("button", { name: t("import.dialog.validate"), exact: true });
    await expect(check).toBeEnabled();
    await check.click();
    await expect(
      dialog.getByRole("heading", { name: t("import.dialog.preview.title"), exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText(
        t("import.dialog.footer", { count: 0, ref: "main", commit: head.slice(0, 7) }),
        { exact: true },
      ),
    ).toBeVisible();
    const sheet = t("import.sheet.measures");
    const tab = dialog
      .getByRole("group", { name: t("import.dialog.preview.sheets"), exact: true })
      .getByRole("button", {
        name: t("import.dialog.preview.sheet", { sheet, count: MEASURES.count }),
        exact: true,
      });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-pressed", "true");
    const rows = dialog.locator("tbody tr[data-row][data-action]");
    await expect(rows).toHaveCount(MEASURES.count);
    await expect(dialog.locator('tbody tr[data-row][data-action="unchanged"]')).toHaveCount(
      MEASURES.count,
    );
    await expect(
      dialog.getByRole("button", { name: t("import.dialog.commit"), exact: true }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: t("import.dialog.propose"), exact: true }),
    ).toBeDisabled();
    await expect(
      dialog.getByText(t("import.dialog.blocked.nothing", { ref: "main" }), { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(await mainHead(page)).toBe(head);
  });

  await test.step("Stammdaten · Datenmodell: the bus matrix and the KPIs' coverage", async () => {
    await sidebarLink(page, t("nav.masterData")).click();
    await expect(page).toHaveURL(/\/r\/main\/masterdata\/data-ownership$/);
    await page
      .getByRole("group", { name: t("nav.masterData"), exact: true })
      .getByRole("button", { name: t("explore.masterData.tabs.dataModel"), exact: true })
      .click();
    await expect(page).toHaveURL(/\/r\/main\/masterdata\/data-model$/);
    await expect(
      page.getByRole("heading", { level: 1, name: t("explore.dataModel.title") }),
    ).toBeVisible();
    // The diagram is the default; „Busmatrix“ beside it shows the matrix.
    await page
      .getByRole("group", { name: t("explore.dataModel.views.label"), exact: true })
      .getByRole("button", { name: t("explore.dataModel.views.busMatrix"), exact: true })
      .click();
    await expect(page).toHaveURL(/\/r\/main\/masterdata\/data-model\?view=busMatrix$/);
    await expect(page.locator("[data-coverage-line]")).toContainText(
      t("views.table.coverage.line.measures", { count: MEASURES.count }),
    );
    await expect(page.locator("[data-coverage-line]")).toContainText(
      t("views.table.coverage.line.linked", { count: MEASURES.linked }),
    );
    const matrix = page.getByRole("table", { name: t("explore.dataModel.busMatrix"), exact: true });
    await expect(matrix.locator("tbody tr[data-record]")).toHaveCount(BUS_MATRIX_ROWS);
    // Nettoumsatz's fact: the invoice lines reach the customer (by the header's recipient and its
    // parent), the material and the company, never a plant (the README's bus matrix).
    const lines = matrix.locator('tr[data-record="data:rechnungsposition"]');
    await expect(lines.locator('td[data-column="data:kunde"] [data-role]')).toHaveCount(2);
    await expect(lines.locator('td[data-column="data:material"] [data-role]')).toHaveCount(1);
    await expect(lines.locator('td[data-column="legalEntity"] [data-role]')).toHaveCount(1);
    await expect(lines.locator('td[data-column="site"] [data-role]')).toHaveCount(0);
  });

  await test.step("the AI context pack downloads in Expert mode: MCP get_context_pack's bytes", async () => {
    // The page header's Export menu.
    await page
      .getByRole("button", { name: t("export.button"), exact: true })
      .first()
      .click();
    await expect(
      page.getByRole("menu").getByText(t("export.contextPack"), { exact: true }),
    ).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: t("export.contextPackMarkdown"), exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(
      new RegExp(`^${t("export.fileName.contextPack")}-main-\\d{4}-\\d{2}-\\d{2}\\.md$`, "u"),
    );
    const pack = (await bytesOf(download)).toString("utf8");
    expect(pack).toContain(`\`${head}\``);
    expect(pack).toContain("Nettoumsatz");

    const client = await connectMcp(baseURL, { cookie: await sessionCookie(context, baseURL) });
    try {
      const answer = toolJson(
        await client.callTool({
          name: "get_context_pack",
          arguments: { locale: "de", format: "markdown" },
        }),
      );
      expect(answer).toMatchObject({ ref: "main", commit: head, locale: "de" });
      expect(answer.text).toBe(pack);
    } finally {
      await client.close();
    }
  });

  // Nothing was written: the import planned zero operations.
  expect(await mainHead(page)).toBe(head);
});
