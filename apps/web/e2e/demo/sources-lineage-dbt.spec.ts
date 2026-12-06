// Data sources and the DWH end to end on the demo company, one journey in three legs. The local
// admin, in Expert mode, opens Architektur ›
// Datenquellen, the DWH table FACT_SALES and from its „Kennzahlen“ Nettoumsatz, whose „Woher kommt
// die Zahl?“ reaches the ERP column RECHNUNGSPOS.NETTO and the BI platform. The BI platform's „Was
// hängt an diesem System?“ lists everything that hangs on it; „Vergleichen mit“ Soll 2027 marks
// what the scenario moves and leaves the customer dimension (`dim_kunde`) behind. Überblick's
// contract-end hint links there, Berichtswesen shows „Bis zur Quelle belegt“ and „Auf Plattform
// mit Vertragsende“. The Monatsbericht's lineage diagram „Herkunft der Zahlen“ draws its four
// lanes and „Präsentieren“ shows it alone; „Exportieren“ downloads the dbt file for the BI
// platform, whose header names main's commit and the target and whose metrics hold Nettoumsatz.
// The grey card's open button leads to „Herkunft der Kennzahlen“ on „Nicht belegt“
// and the report: the Monatsbericht's untraced KPIs, its count line over its twelve.
//
// Three tests, so each leg stays well inside the suite's timeout on a busy runner; each
// signs in on its own. Part of the Playwright project `demo` (`pnpm e2e --demo`, CI job e2e),
// after demo-load.spec.ts (one worker, files in alphabetical order): it needs the demo company on
// main and its scenario `scenario/soll-2027`. It writes nothing: the mode switch stays in the page
// (`keepPreferencesInPage`), so the guides' screenshots that follow on the same stack still start
// in Management mode. Each leg attaches review screenshots of the screens it walks (when this
// step fails, CI's „Upload the Playwright report“ keeps them (test-results
// and the report's attachments); a green run keeps none).
import { readFile } from "node:fs/promises";
import {
  type RefsResponse,
  UpdateUserPreferencesRequest,
  type UserPreferences,
} from "@c4visual/api-contract";
import type { Download, Locator, Page } from "@playwright/test";
import { literal } from "../support/editor";
import { adminCredentials } from "../support/env";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

const FACT_SALES = "schema:bi_mart.fakt_umsatz";
const RECHNUNGSPOS = "schema:erp_dbo.rechnungsposition";
const DIM_CUSTOMER = "schema:bi_mart.dim_kunde";
const NETTOUMSATZ = "measure:nettoumsatz";
const MONATSBERICHT = "report:monatsbericht";
const BI = "element:bi";
const BI_NAME = "Berichtsplattform (BI)";
const SCENARIO = "scenario/soll-2027";
/** `LINEAGE_UNTRACED_ID` of `@c4visual/views`: the collapsed card of the untraced KPIs. */
const UNTRACED = "lineage:untraced";
/**
 * What hangs on the BI platform on main and what Soll 2027 moves (the demo's README and
 * `test/system-dependents.test.tsx`): 51 dependents, 50 moved, the customer dimension stays.
 */
const DEPENDENTS = { count: 51, moved: 50, stays: 1 } as const;
/** The demo's KPIs and those whose origin reaches a source column (`test/data-sources-demo.test.tsx`). */
const MEASURES = { count: 19, sourced: 15 } as const;
/** The Monatsbericht's KPIs not yet traced to a source (`test/lineage-demo.test.tsx`). */
const UNTRACED_IN_REPORT = 4;
/** The Monatsbericht's KPIs and those traced to a source (`test/kpi-coverage.test.tsx`). */
const IN_REPORT = { count: 12, sourced: 8 } as const;

const NODE = (id: string) => `.react-flow__node[data-id="${id}"]`;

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

function modeButton(page: Page, label: string): Locator {
  return page
    .getByRole("group", { name: t("shell.mode.label") })
    .getByRole("button", { name: label, exact: true });
}

/** The local admin signs in through the local form (the stack has a mock IdP too), in Expert mode. */
async function signInAsExpert(page: Page): Promise<void> {
  await keepPreferencesInPage(page);
  const admin = adminCredentials();
  await page.goto("/login?method=local");
  await page.getByLabel(t("shell.signIn.local.username")).fill(admin.username);
  await page.getByLabel(t("shell.signIn.local.password"), { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: t("shell.signIn.local.submit"), exact: true }).click();
  await expect(page).toHaveURL(/\/r\/main\/landscape$/);
  const expert = modeButton(page, t("audience.expert.label"));
  await expert.click();
  await expect(expert).toHaveAttribute("aria-pressed", "true");
}

function sidebarLink(page: Page, label: string): Locator {
  return page
    .getByRole("navigation", { name: t("shell.nav.label") })
    .getByRole("link", { name: label, exact: true });
}

/** The tab `label` of Architektur's segmented control. */
function architectureTab(page: Page, label: string): Locator {
  return page
    .getByRole("group", { name: t("nav.architecture"), exact: true })
    .getByRole("button", { name: label, exact: true });
}

/** The URL path of `key`'s page under `/r/main/<section>/`, as the router encodes it. */
function pathOf(section: string, key: string): RegExp {
  return new RegExp(`/r/main/${section}/${encodeURIComponent(key)}$`, "u");
}

/** A screenshot of the window for the reviewer, in the test's output folder and the report. */
async function review(page: Page, name: string): Promise<void> {
  const path = test.info().outputPath(`${name}.png`);
  await page.mouse.move(0, 0);
  await page.screenshot({ path, animations: "disabled", caret: "hide" });
  await test.info().attach(`${name}.png`, { path, contentType: "image/png" });
}

async function mainHead(page: Page): Promise<string> {
  const answer = await page.request.get("/api/v1/refs");
  expect(answer.status(), await answer.text()).toBe(200);
  const main = ((await answer.json()) as RefsResponse).refs.find((ref) => ref.name === "main");
  if (main === undefined) throw new Error("main is not in the ref list");
  return main.commit;
}

/** A finished download's text; saved in the test's output folder and attached to the report. */
async function textOf(download: Download): Promise<string> {
  expect(await download.failure()).toBeNull();
  const path = test.info().outputPath(download.suggestedFilename());
  await download.saveAs(path);
  await test.info().attach(download.suggestedFilename(), { path });
  return readFile(path, "utf8");
}

/** The section „Was hängt an diesem System?“ of the BI platform's page. */
function dependents(page: Page): Locator {
  return page.locator(`section#dependents[data-dependents="${BI}"]`);
}

test("Datenquellen → FACT_SALES → Nettoumsatz's origin down to RECHNUNGSPOS.NETTO and the BI platform", async ({
  page,
}) => {
  await signInAsExpert(page);

  await test.step("Architektur › Datenquellen, the DWH side: FACT_SALES", async () => {
    await sidebarLink(page, t("nav.architecture")).click();
    await expect(page).toHaveURL(/\/r\/main\/e(\?[^#]*)?$/);
    await architectureTab(page, t("explore.catalog.tabs.dataSources")).click();
    await expect(page).toHaveURL(/\/r\/main\/e\/data-sources$/);
    await expect(
      page.getByRole("heading", { level: 1, name: t("explore.dataSources.title") }),
    ).toBeVisible();
    const list = page.getByRole("table", { name: t("explore.dataSources.title"), exact: true });
    // „Quellsysteme“ first: the ERP's invoice lines, no DWH table.
    await expect(list.locator(`tr[data-table="${RECHNUNGSPOS}"]`)).toBeVisible();
    await expect(list.locator(`tr[data-table="${FACT_SALES}"]`)).toHaveCount(0);
    await page
      .getByRole("group", { name: t("explore.dataSources.side.label"), exact: true })
      .getByRole("button", { name: t("explore.dataSources.side.dwh"), exact: true })
      .click();
    await expect(page).toHaveURL(/\/r\/main\/e\/data-sources\?side=dwh$/);
    const fact = list.locator(`tr[data-table="${FACT_SALES}"]`);
    await expect(fact).toBeVisible();
    // The customer dimension carries the demo's one intended gap: loaded from the CRM without an interface.
    await expect(list.locator(`tr[data-table="${DIM_CUSTOMER}"]`)).toContainText("DIM_CUSTOMER");
    await review(page, "datenquellen-dwh");
    await fact.getByRole("link", { name: "FACT_SALES", exact: true }).click();
  });

  await test.step("FACT_SALES's page: where it loads from, its columns and its KPIs", async () => {
    await expect(page).toHaveURL(pathOf("e/data-sources", FACT_SALES));
    await expect(page.getByRole("heading", { level: 1 })).toContainText("FACT_SALES");
    await expect(page.locator('[data-fact="loadsFrom"]')).toContainText("RECHNUNGSPOS");
    await expect(page.locator('[data-fact="dbt"]')).toContainText("fct_sales");
    await expect(
      page
        .getByRole("table", { name: t("explore.dataSources.page.columns"), exact: true })
        .locator(`tr[data-column="${FACT_SALES}.nettowert"]`),
    ).toContainText("NET_AMOUNT");
    await expect(page.locator("[data-lineage-link]")).toHaveText(t("explore.lineage.show"));
    await review(page, "tabelle-fact-sales");
    await page
      .locator('[data-fact="measures"]')
      .getByRole("link", { name: "Nettoumsatz", exact: true })
      .click();
  });

  await test.step("Nettoumsatz's „Woher kommt die Zahl?“ down to the column", async () => {
    await expect(page).toHaveURL(pathOf("kpis", NETTOUMSATZ));
    await expect(page.getByRole("heading", { level: 1, name: "Nettoumsatz" })).toBeVisible();
    const origin = page.getByRole("region", {
      name: t("explore.kpis.page.origin.title"),
      exact: true,
    });
    const stored = origin.locator('[data-hop="stored"]');
    await expect(stored).toContainText(t("explore.kpis.page.origin.hop.stored"));
    await expect(stored.getByRole("link", { name: "RECHNUNGSPOS.NETTO" }).first()).toBeVisible();
    const dwh = origin.locator('[data-hop="dwh"]');
    await expect(dwh.getByRole("link", { name: "FACT_SALES.NET_AMOUNT" }).first()).toBeVisible();
    await expect(dwh).toContainText(
      `${t("explore.kpis.page.origin.loadedFrom")} RECHNUNGSPOS.NETTO`,
    );
    await review(page, "nettoumsatz-herkunft");
    await stored.getByRole("link", { name: "RECHNUNGSPOS.NETTO" }).first().click();
  });

  await test.step("RECHNUNGSPOS: the ERP table that holds NETTO", async () => {
    await expect(page).toHaveURL(pathOf("e/data-sources", RECHNUNGSPOS));
    await expect(page.getByRole("heading", { level: 1 })).toContainText("RECHNUNGSPOS");
    await expect(
      page
        .getByRole("table", { name: t("explore.dataSources.page.columns"), exact: true })
        .locator(`tr[data-column="${RECHNUNGSPOS}.nettowert"]`),
    ).toContainText("NETTO");
    await expect(page.locator('[data-fact="loadedInto"]')).toContainText("FACT_SALES");
  });

  await test.step("back on Nettoumsatz, the DWH's system opens the BI platform", async () => {
    await page.goBack();
    await expect(page).toHaveURL(pathOf("kpis", NETTOUMSATZ));
    await page
      .locator('[data-hop="dwh"]')
      .getByRole("link", { name: BI_NAME, exact: true })
      .first()
      .click();
    await expect(page).toHaveURL(pathOf("e", BI));
    await expect(page.getByRole("heading", { level: 1 })).toContainText(BI_NAME);
    await expect(dependents(page)).toBeVisible();
  });
});

test("the BI platform: what depends on it, compared with Soll 2027; Überblick's link and both Berichtswesen tiles", async ({
  page,
}) => {
  // C4V-VAL-009 (the contract-end hint on Überblick) is date-relative: due for the BI platform from
  // 2026-09-30 until its contract end 2027-09-30 (twelve months' notice). Pin the browser's day so
  // the test stays deterministic; timers keep running.
  await page.clock.setFixedTime(new Date("2026-11-30T12:00:00Z"));
  await signInAsExpert(page);

  await test.step("on main: every dependent, unmarked", async () => {
    await page.goto(`/r/main/e/${encodeURIComponent(BI)}`);
    const section = dependents(page);
    await expect(
      section.getByRole("heading", { level: 2, name: t("explore.element.dependents.title") }),
    ).toBeVisible();
    await expect(section.locator("[data-count]")).toHaveText(
      t("explore.element.dependents.count", { count: DEPENDENTS.count }),
    );
    const rows = section.locator("tbody tr[data-dependent]");
    await expect(rows).toHaveCount(DEPENDENTS.count);
    await expect(section.locator("tbody tr[data-mark]")).toHaveCount(0);
    // Reports, KPIs, steps, roles, incoming interfaces and DWH tables.
    for (const art of ["report", "measure", "step", "role", "interface", "table"]) {
      await expect(section.locator(`tbody tr[data-art="${art}"]`).first()).toBeVisible();
    }
    await expect(section.locator(`tr[data-dependent="${MONATSBERICHT}"]`)).toContainText(
      "Monatsbericht Geschäftsführung",
    );
    // Expert mode: the platform's own tables beside it.
    await expect(
      page.getByRole("region", { name: t("explore.element.fact.tables"), exact: true }),
    ).toContainText("FACT_SALES");
  });

  await test.step("„Vergleichen mit“ Soll 2027: the moved ones fold away, dim_kunde stays", async () => {
    const section = dependents(page);
    await section.locator("[data-dependents-compare]").click();
    await page.getByRole("menuitemradio", { name: SCENARIO, exact: true }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get("compare")).toBe(SCENARIO);
    await expect(section.locator("[data-count]")).toHaveText(
      `${t("explore.element.dependents.compared", {
        base: SCENARIO,
        moved: DEPENDENTS.moved,
        count: DEPENDENTS.count,
      })}, ${t("explore.element.dependents.stays", { count: DEPENDENTS.stays })}`,
    );
    // What stays is the one row shown; the moved ones wait in the collapsed group.
    const marked = section.locator("tbody tr[data-mark]");
    await expect(marked).toHaveCount(DEPENDENTS.stays);
    const stays = section.locator(`tr[data-dependent="${DIM_CUSTOMER}"][data-mark="stays"]`);
    await expect(stays).toContainText("DIM_CUSTOMER");
    await expect(stays).toContainText(t("explore.element.dependents.mark.stays"));
    await expect(stays).toContainText(t("explore.element.dependents.noInterface"));
    await section
      .getByText(t("explore.element.dependents.showMoved", { count: DEPENDENTS.moved }), {
        exact: true,
      })
      .click();
    await expect(section.locator('tbody tr[data-mark="moved"]')).toHaveCount(DEPENDENTS.moved);
    await expect(section.locator(`tr[data-dependent="${MONATSBERICHT}"]`)).toContainText(
      t("explore.element.dependents.mark.moved"),
    );
    await section.scrollIntoViewIfNeeded();
    await review(page, "bi-abhaengigkeiten-soll-2027");
  });

  await test.step("Architektur › Überblick: the contract-end hint links to the section", async () => {
    await sidebarLink(page, t("nav.architecture")).click();
    await expect(page).toHaveURL(/\/r\/main\/e(\?[^#]*)?$/);
    const link = page.locator(`[data-dependents-link="${BI}"]`);
    await expect(link).toContainText(t("explore.element.dependents.title"));
    await expect(link).toContainText(t("explore.element.dependents.summary.reports", { count: 2 }));
    await link.getByRole("link").click();
    await expect(page).toHaveURL(
      new RegExp(`/r/main/e/${encodeURIComponent(BI)}(\\?[^#]*)?#dependents$`),
    );
    await expect(dependents(page)).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/r\/main\/e(\?[^#]*)?$/);
  });

  await test.step("Berichtswesen: „Bis zur Quelle belegt“ and „Auf Plattform mit Vertragsende“", async () => {
    const reporting = page.getByRole("region", {
      name: t("explore.catalog.overview.reporting.title"),
      exact: true,
    });
    const sourced = reporting.getByRole("link", {
      name: new RegExp(`^${t("explore.catalog.overview.reporting.sourced")}`, "u"),
    });
    await expect(sourced).toContainText(
      t("explore.catalog.overview.reporting.sourcedMeta", {
        sourced: MEASURES.sourced,
        count: MEASURES.count,
      }),
    );
    // The coverage report „Herkunft der Kennzahlen“ on „Nicht belegt“.
    await expect(sourced).toHaveAttribute(
      "href",
      /^\/r\/main\/kpis\/origin\?sourced=no(&compare=[^&]*)?$/,
    );
    const contractEnd = reporting.locator("[data-contract-end-tile]");
    await expect(contractEnd).toContainText(t("explore.catalog.overview.reporting.contractEnd"));
    await expect(contractEnd).toContainText(
      t("explore.catalog.overview.reporting.contractEndMeta", {
        count: 2,
        platform: BI_NAME,
        date: "30.09.2027",
      }),
    );
    await reporting.scrollIntoViewIfNeeded();
    await review(page, "ueberblick-berichtswesen");
    await contractEnd.click();
    await expect(page).toHaveURL(
      new RegExp(`/r/main/e/${encodeURIComponent(BI)}(\\?[^#]*)?#dependents$`),
    );
    await expect(dependents(page)).toBeVisible();
  });
});

test("the Monatsbericht's lineage diagram, Präsentieren and the dbt file for the BI platform", async ({
  page,
}) => {
  await signInAsExpert(page);
  const head = await mainHead(page);
  const diagram = page.getByRole("region", { name: t("explore.lineage.diagram"), exact: true });

  await test.step("from the BI platform's Monatsbericht to „Herkunft als Diagramm“", async () => {
    await page.goto(`/r/main/e/${encodeURIComponent(BI)}`);
    await dependents(page)
      .locator(`tr[data-dependent="${MONATSBERICHT}"]`)
      .getByRole("link", { name: "Monatsbericht Geschäftsführung", exact: true })
      .click();
    await expect(page).toHaveURL(pathOf("kpis", MONATSBERICHT));
    await page.locator(`[data-lineage-link="${MONATSBERICHT}"]`).click();
    await expect(page).toHaveURL(
      new RegExp(`/r/main/kpis/${encodeURIComponent(MONATSBERICHT)}/lineage(\\?.*)?$`, "u"),
    );
  });

  await test.step("„Herkunft der Zahlen“: four lanes from the ERP's tables to the report", async () => {
    await expect(
      page.getByRole("heading", { level: 1, name: t("explore.lineage.title.report") }),
    ).toBeVisible();
    for (const lane of ["source", "dwh", "measure", "report"] as const) {
      await expect(diagram.getByText(t(`views.lineage.group.${lane}`)).first()).toBeVisible();
    }
    await expect(diagram.locator(NODE(RECHNUNGSPOS))).toBeVisible();
    await expect(diagram.locator(NODE(FACT_SALES))).toBeVisible();
    await expect(diagram.locator(NODE(MONATSBERICHT))).toBeVisible();
    const nettoumsatz = diagram.locator(NODE(NETTOUMSATZ));
    await expect(nettoumsatz).toContainText(t("views.lineage.traced"));
    await expect(nettoumsatz).not.toContainText(t("views.lineage.untraced.kpi"));
    // The KPIs without a source column, collapsed into one card.
    await expect(diagram.locator(NODE(UNTRACED))).toContainText(
      t("views.lineage.untraced.title", { count: UNTRACED_IN_REPORT }),
    );
    await review(page, "herkunft-monatsbericht");
  });

  await test.step("Präsentieren shows only the diagram; Alles einpassen; Esc ends it", async () => {
    const heading = page.getByRole("heading", {
      level: 1,
      name: t("explore.lineage.title.report"),
    });
    await page.getByRole("button", { name: t("explore.present.start"), exact: true }).click();
    const focus = page.locator('[data-focus-mode="true"]');
    await expect(focus).toBeVisible();
    await expect(heading).toBeHidden();
    const bar = focus.getByRole("group", { name: t("explore.present.bar") });
    await expect(bar).toContainText(t("explore.lineage.title.report"));
    await bar.getByRole("button", { name: t("canvas.controls.fitView"), exact: true }).click();
    await expect(focus.locator(NODE(FACT_SALES))).toBeInViewport();
    await expect(focus.locator(NODE(MONATSBERICHT))).toBeInViewport();
    await review(page, "herkunft-praesentieren");
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-focus-mode="true"]')).toHaveCount(0);
    await expect(heading).toBeVisible();
  });

  await test.step("Exportieren › dbt für das DWH-System: the BI platform's _c4visual.yml", async () => {
    await page
      .getByRole("button", { name: t("export.button"), exact: true })
      .first()
      .click();
    const menu = page.getByRole("menu");
    await expect(menu.getByText(t("export.dbt"), { exact: true })).toBeVisible();
    // The demo's one DWH system, chosen.
    await expect(
      menu
        .getByRole("group", { name: t("export.dbt"), exact: true })
        .getByRole("menuitemradio", { name: new RegExp(`^${literal(BI_NAME)}`, "u") }),
    ).toHaveAttribute("aria-checked", "true");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      menu.getByRole("menuitem", { name: t("export.dbtFile"), exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("_c4visual.yml");
    const file = await textOf(download);
    // The header: generated by C4visual from main's commit, for the BI platform.
    expect(file.split("\n").slice(0, 3)).toEqual([
      `# ${t("contextPack.dbt.generated")}`,
      `# ${t("contextPack.dbt.commit", { commit: head })}`,
      `# ${t("contextPack.dbt.target", { system: BI_NAME, key: BI })}`,
    ]);
    expect(file).toContain("\nversion: 2\n");
    expect(file).not.toMatch(/^models:/mu);
    // A metric: Nettoumsatz, a simple metric on its measure.
    const metrics = file.slice(file.indexOf("\nmetrics:\n"));
    expect(metrics).toContain('\n  - name: nettoumsatz\n    label: "Nettoumsatz"\n');
    expect(metrics).toContain(`c4v_key: "${NETTOUMSATZ}"`);
    // Its report is an exposure of the platform's fact model.
    const exposures = file.slice(file.indexOf("\nexposures:\n"), file.indexOf("\nmetrics:\n"));
    expect(exposures).toContain('\n  - name: "c4v_monatsbericht"\n');
    expect(exposures).toContain(`c4v_key: "${MONATSBERICHT}"`);
    expect(exposures).toContain(`"ref('fct_sales')"`);
  });

  await test.step("the grey card's open button: „Herkunft der Kennzahlen“ on „Nicht belegt“", async () => {
    // The open button sits in the canvas's action layer, shown while the card is hovered.
    await diagram.locator(NODE(UNTRACED)).hover();
    await diagram.locator(`[data-open="${UNTRACED}"]`).click();
    await expect(page).toHaveURL(/\/r\/main\/kpis\/origin\?/u);
    const url = new URL(page.url());
    expect(url.searchParams.get("sourced")).toBe("no");
    expect(url.searchParams.get("report")).toBe(MONATSBERICHT);
    await expect(
      page.getByRole("heading", { level: 1, name: t("explore.kpis.coverage.title") }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: t("explore.kpis.tabs.origin"), exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("[data-count]")).toHaveText(
      t("views.table.sourceCoverage.line.sourced", {
        count: IN_REPORT.sourced,
        total: IN_REPORT.count,
      }),
    );
    const report = page.getByRole("table", { name: t("explore.kpis.coverage.title"), exact: true });
    await expect(report.locator('tbody tr[data-sourced="false"]')).toHaveCount(UNTRACED_IN_REPORT);
    await expect(report.locator('tbody tr[data-sourced="true"]')).toHaveCount(0);
    await review(page, "herkunft-der-kennzahlen");
    // „Alle“ adds the report's traced KPIs, Nettoumsatz with its ERP column.
    await page
      .getByRole("group", { name: t("explore.kpis.coverage.filter.segment"), exact: true })
      .getByRole("button", { name: t("explore.kpis.coverage.filter.all"), exact: true })
      .click();
    await expect(report.locator("tbody tr[data-measure]")).toHaveCount(IN_REPORT.count);
    await expect(report.locator(`tr[data-measure="${NETTOUMSATZ}"]`)).toContainText(
      "RECHNUNGSPOS.NETTO",
    );
  });

  // Nothing was written.
  expect(await mainHead(page)).toBe(head);
});

test("nearby KPI connections select the clicked line at the initial and fitted zoom", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signInAsExpert(page);
  const diagram = page.getByRole("region", { name: t("explore.lineage.diagram") });
  const delivery = "edge:basisFor:schema:bi_mart.fakt_lieferung|measure:liefertreue";

  // The detail panel changes the available canvas width after the first selection.
  // Read each position from the rendered line immediately before the physical click.
  const clickSegment = async (id: string, segment: number) => {
    const edge = diagram.locator(`.react-flow__edge[data-id="${id}"]`);
    const line = edge.locator(".react-flow__edge-path");
    await expect(line).toBeAttached();
    const readPoint = () =>
      line.evaluate((el, index) => {
        const path = el as SVGPathElement;
        const coords = path
          .getAttribute("d")
          ?.match(/-?[\d.]+/gu)
          ?.map(Number);
        const matrix = path.getScreenCTM();
        if (!coords || !matrix || coords.length < index * 2 + 4)
          throw new Error("Missing edge route");
        const [x, y, nextX, nextY] = coords.slice(index * 2, index * 2 + 4) as [
          number,
          number,
          number,
          number,
        ];
        const at = new DOMPoint(x + (nextX - x) * 0.55, y + (nextY - y) * 0.55).matrixTransform(
          matrix,
        );
        return { x: at.x, y: at.y };
      }, segment);
    // Fit also scrolls the page. Wait for the line to settle in screen coordinates
    // before clicking, as a person would after pressing the fit control.
    let point = await readPoint();
    let stable = 0;
    await expect
      .poll(
        async () => {
          const current = await readPoint();
          stable = current.x === point.x && current.y === point.y ? stable + 1 : 0;
          point = current;
          return stable;
        },
        { intervals: [250] },
      )
      .toBeGreaterThanOrEqual(2);
    await page.mouse.click(point.x, point.y);
    await expect(edge).toHaveClass(/\bselected\b/u);
  };
  for (const zoom of ["initial", "fit"]) {
    for (const segment of [1, 2]) {
      // Start without a selection so the assertion proves each single click worked.
      await page.goto("/r/main/kpis/report%3Amonatsbericht/lineage");
      await expect(diagram.locator(NODE(NETTOUMSATZ))).toBeVisible();
      if (zoom === "fit") {
        await diagram
          .getByRole("button", { name: t("canvas.controls.fitView"), exact: true })
          .click();
      }
      await clickSegment(delivery, segment);
    }
  }
});
