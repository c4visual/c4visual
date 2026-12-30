// The screenshots of the user guides: taken of the demo company in German and English,
// light theme, at the suite's viewport, and compared with the committed files in
// docs/img/ (`<name>-<locale>.png`, the project's `snapshotPathTemplate`). The Playwright
// project `guides` of playwright.config.ts runs after `demo` (the demo company loaded into the
// empty install) on the same stack (`pnpm e2e --demo -- --project guides`, CI job e2e). The local
// admin signs in once per language (`beforeAll`, the session saved in e2e/.auth/), then one test
// per screen uses that session. Only CI compares them (`ignoreSnapshots: !ci`), pixel for pixel:
// a screen that changed fails the job. `pnpm e2e --retake-guides` takes the changed ones again
// (apps/web/notes/compose-interview-lifecycle.md, Guide screenshots).

import { fileURLToPath } from "node:url";
import { AiSettingsResponse, TestCaseDraftBasis } from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import type { Locator, Page } from "@playwright/test";
import { programSteps } from "../interview/scenario";
import { furtherTestCases, INSTRUCTION_POINTS, revisedInstruction } from "../support/ai-drafts";
import {
  fixProcessComments,
  fixReviewHistory,
  fixValueStreamReview,
  GUIDE_NOW,
  GUIDE_REPORT_ID,
} from "../support/guide-fixtures";
import {
  COMMITTED_AT,
  fixCommittedAt,
  fixReadAt,
  fixSourcesAsRead,
  NODE,
  showMode,
  signInLocalAdmin,
} from "../support/guides";
import { expect, test } from "../support/test";
import { t, tEn } from "../support/texts";

const SNAPSHOT = "snapshot/ist-2026-q3";
const SCENARIO = "scenario/soll-2027";

const LOCALES: readonly Locale[] = ["de", "en"];

/** The session of the local admin signed in with the browser in `locale`. */
const STATE = (locale: Locale) =>
  fileURLToPath(new URL(`../.auth/guides-${locale}.json`, import.meta.url));

/**
 * A viewport screenshot (the suite's 1440×900 viewport) as the guide shows it: no pointer over
 * it (a hovered line shows its label in Management mode), no caret, no animation. Pixel for
 * pixel: the runner image draws a screen the same way on every run (no pixel differed
 * across five runs on main), so a changed pixel is a changed screen. The former share of 1 %
 * (12,960 pixels) let a second filter row and stronger control borders through, and the guides
 * went stale. Playwright's per-pixel colour `threshold` (0.2) stays.
 */
async function shoot(page: Page, name: string, locale: Locale) {
  await page.mouse.move(0, 0);
  try {
    await expect(page).toHaveScreenshot(`${name}-${locale}.png`, {
      animations: "disabled",
      caret: "hide",
      maxDiffPixels: 0,
    });
  } finally {
    // Keep the real CI image of every screen, also when it matches: a changed screen's
    // file is copied from it.
    await retainActual(page, name, locale);
  }
}

/** Retain the same named actual even when a native readability assertion fails before compare. */
async function retainActual(page: Page, name: string, locale: Locale) {
  const actual = test.info().outputPath(`${name}-${locale}-actual.png`);
  await page.screenshot({ path: actual, animations: "disabled", caret: "hide" });
  await test
    .info()
    .attach(`${name}-${locale}-actual.png`, { path: actual, contentType: "image/png" });
}

for (const locale of LOCALES) {
  test.describe(`the guide screenshots in ${locale}`, () => {
    const tr = locale === "de" ? t : tEn;
    // The browser language decides the UI's language on a first visit (docs/use/read-the-architecture.md,
    // Switch language and theme); the theme follows the system's light setting.
    test.use({ locale, colorScheme: "light", storageState: STATE(locale) });

    test.beforeAll(async ({ browser }) => {
      await signInLocalAdmin(browser, locale, STATE(locale));
    });

    test.beforeEach(async ({ page }) => {
      await fixCommittedAt(page);
    });

    test(`viewing: the company landscape (${locale})`, async ({ page }) => {
      await page.goto("/r/main/landscape");
      const diagram = page.getByRole("region", { name: tr("explore.landscape.diagram") });
      // Management mode: the overview of collapsed groups.
      await expect(diagram.locator(`${NODE("group:level:isa4")} [data-collapsed]`)).toBeVisible();
      await expect(page.getByText(tr("explore.landscape.kpi.medienbrueche"))).toBeVisible();
      await shoot(page, "landscape", locale);
    });

    test(`viewing: the instructions of the company (${locale})`, async ({ page }) => {
      await page.goto("/r/main/instructions");
      await expect(page.getByRole("link", { name: "Neuteil anlegen", exact: true })).toBeVisible();
      await shoot(page, "instructions", locale);
    });

    test(`viewing: a word inside the instructions (${locale})`, async ({ page }) => {
      await fixReadAt(page);
      await page.goto("/r/main/instructions");
      await page.getByRole("searchbox").fill("EK-2140");
      const found = page.getByRole("region", { name: tr("documents.search.titleAlone") });
      await expect(
        found.getByRole("link", { name: "Bestellung anlegen", exact: true }),
      ).toBeVisible();
      // The search in the knowledge sources is prepared a moment after the demo company was loaded.
      const knowledge = page.getByRole("region", { name: tr("knowledge.search.everywhere") });
      await expect(knowledge.locator("[data-knowledge-hit]").first()).toBeVisible();
      await expect(knowledge).not.toContainText(tr("knowledge.search.indexing"));
      await shoot(page, "instructions-search", locale);
    });

    test(`viewing: what there is to read about the ERP (${locale})`, async ({ page }) => {
      await fixSourcesAsRead(page);
      await page.goto("/r/main/e/element%3Aerp");
      const section = page.locator("[data-knowledge-section]");
      await expect(
        section.getByRole("link", { name: "ERP: bekannte Fehlermeldungen", exact: true }),
      ).toBeVisible();
      await expect(
        section.getByText("Beispiel ERP: Wiki des Herstellers (englisch)"),
      ).toBeVisible();
      await section.evaluate((element) => element.scrollIntoView({ block: "start" }));
      await shoot(page, "system-knowledge", locale);
    });

    test(`viewing: the documents a scenario affects (${locale})`, async ({ page }) => {
      // The page names the day of the branch point, which is the day the demo was loaded.
      await page.route(
        (url) => url.pathname === "/api/v1/compare/documents",
        async (route) => {
          const response = await route.fetch();
          await route.fulfill({
            response,
            json: { ...(await response.json()), fromCommittedAt: COMMITTED_AT },
          });
        },
      );
      await page.goto(`/r/${encodeURIComponent(SCENARIO)}/instructions/changes`);
      const row = page.locator('tr[data-affected="document:einkauf.bestellung_anlegen"]');
      await expect(row).toHaveAttribute("data-state", "not-revised");
      await shoot(page, "affected-documents", locale);
    });

    test(`viewing: the process journey of Order-to-Cash (${locale})`, async ({ page }) => {
      await page.goto("/r/main/process/o2c");
      await expect(page.getByRole("heading", { level: 1, name: "Order-to-Cash" })).toBeVisible();
      const flow = page.getByRole("region", { name: tr("explore.journey.flow") });
      await expect(flow.locator('.djs-element[data-element-id="Task_Angebot"]')).toBeVisible();
      await expect(flow.locator(".bjs-powered-by")).toBeVisible();
      const path = page.getByRole("region", { name: tr("explore.journey.path") });
      await expect(path.locator(NODE("element:crm"))).toBeVisible();
      try {
        await page.evaluate(() => document.fonts.ready);
        // Native bounds prove the example's DI repair at the screenshot's real fit zoom.
        const start = flow.locator('.djs-element[data-element-id="StartEvent_Anfrage_label"]');
        const lane = flow.locator(
          '.djs-element[data-element-id="Lane_Innendienst"] .djs-visual text',
        );
        const task = flow.locator(
          '.djs-element[data-element-id="Task_Angebot"] .djs-visual > rect',
        );
        const startBox = await start.boundingBox();
        const laneBox = await lane.boundingBox();
        const taskBox = await task.boundingBox();
        if (!startBox || !laneBox || !taskBox) throw new Error("Missing native BPMN label bounds");
        expect(startBox.x).toBeGreaterThan(laneBox.x + laneBox.width);
        expect(startBox.x + startBox.width).toBeLessThan(taskBox.x);
        expect(
          (await start.locator("text tspan").allTextContents()).map((line) => line.trim()),
        ).toContain("Kundenanfrage");
        const end = flow.locator('.djs-element[data-element-id="EndEvent_Abgeschlossen_label"]');
        expect(
          (await end.locator("text tspan").allTextContents()).map((line) => line.trim()),
        ).toContain("abgeschlossen");
        const invoiceNotes = flow
          .locator(".c4v-bpmn-slot")
          .filter({ has: page.locator('[data-bpmn-id="Task_Rechnung"]') })
          .locator('[data-lines="data"]');
        const endBox = await end.boundingBox();
        const notesBox = await invoiceNotes.boundingBox();
        if (!endBox || !notesBox) throw new Error("Missing native end label/data bounds");
        expect(
          endBox.x + endBox.width <= notesBox.x ||
            notesBox.x + notesBox.width <= endBox.x ||
            endBox.y + endBox.height <= notesBox.y ||
            notesBox.y + notesBox.height <= endBox.y,
        ).toBe(true);
        const picking = flow.locator(
          '.djs-element[data-element-id="Task_Kommissionieren"] .djs-visual text',
        );
        await expect(picking).toHaveText("Kommissionieren");
        // The full shipping label and Manual handover chip must fit, rather than merely exposing
        // their text to assistive technology while the screenshot clips it.
        const shipping = flow.locator('.djs-element[data-element-id="Task_Versand"] .djs-visual');
        const label = await shipping.locator("text").boundingBox();
        const shape = await shipping.locator(":scope > rect").boundingBox();
        if (!label || !shape) throw new Error("Missing shipping label bounds");
        expect(label.x).toBeGreaterThanOrEqual(shape.x);
        expect(label.x + label.width).toBeLessThanOrEqual(shape.x + shape.width);
        await expect(shipping.locator("text")).toContainText("Spediteur");
        // Pinned bpmn-js UserTask renderer draws three direct paths for its person icon.
        // Compare each actual line separately: an aggregate multiline box would overstate ink.
        await expect(shipping.locator(":scope > path")).toHaveCount(3);
        const collisions = await shipping.evaluate((group) => {
          const icons = [...group.querySelectorAll(":scope > path")].map((node) =>
            node.getBoundingClientRect(),
          );
          return [...group.querySelectorAll("text tspan")]
            .filter((node) => {
              const line = node.getBoundingClientRect();
              return icons.some(
                (icon) =>
                  line.left < icon.right &&
                  icon.left < line.right &&
                  line.top < icon.bottom &&
                  icon.top < line.bottom,
              );
            })
            .map((node) => node.textContent);
        });
        expect(collisions).toEqual([]);
        const slot = flow
          .locator(".c4v-bpmn-slot")
          .filter({ has: page.locator('[data-bpmn-id="Task_Fertigung"]') });
        const handover = slot.locator('[data-code="C4V-PR-003"] .truncate');
        await expect(handover).toHaveText(tr("explore.journey.chip.medienbruch"));
        expect(await handover.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
        await shoot(page, "process-journey", locale);
      } catch (error) {
        await retainActual(page, "process-journey", locale);
        throw error;
      }
    });

    test(`viewing: a step that a process of its own describes (${locale})`, async ({ page }) => {
      // The guides' goods receipt (docs/model/linked-processes.md), in Key-User mode: the step
      // details name the linked process with its department, status, systems and data; Management
      // mode shows its name only (ADR-0048). The process has no diagram, so the marked step in the
      // list and its details fit into one window.
      await showMode(page, "keyuser");
      await page.goto("/r/main/process/wareneingang?step=pruefung");
      const flow = page.getByRole("region", { name: tr("explore.journey.flow") });
      await expect(flow.locator("[data-step-linked-process]")).toContainText(
        "Wareneingangsprüfung",
      );
      const details = page.getByRole("region", { name: tr("explore.journey.step.label") });
      const card = details.locator("[data-linked-process]");
      await expect(card.getByRole("link")).toHaveText("Wareneingangsprüfung");
      await expect(card).toContainText(tr("explore.journey.linked.notChecked"));
      // The flow at the window's top, with the whole card below it.
      await flow.evaluate((section) => section.scrollIntoView({ block: "start" }));
      await expect(card).toBeInViewport({ ratio: 1 });
      await shoot(page, "linked-step", locale);
    });

    // The process map on Prozesse (docs/use/process-map.md): the Maschinenauftrag in Key-User
    // mode with its hint count, a selected process with its neighbours and its hint, and the
    // area Vertrieb presented.

    test(`process map: the Maschinenauftrag (${locale})`, async ({ page }) => {
      await showMode(page, "keyuser");
      await page.goto("/r/main/process?stream=maschinenauftrag");
      const map = page.locator("[data-process-map]");
      await expect(
        page.getByRole("heading", { level: 1, name: tr("explore.processes.title"), exact: true }),
      ).toBeVisible();
      await expect(map.getByRole("button", { name: /Angebot konfigurieren/ })).toContainText(
        tr("views.processMap.hintCount", { count: 1 }),
      );
      await shoot(page, "process-map", locale);
    });

    test(`process map: what helps next (${locale})`, async ({ page }) => {
      await showMode(page, "keyuser");
      await page.goto("/r/main/process?stream=aftermarket");
      const section = page.locator("[data-next-steps]");
      await section
        .getByRole("button", { name: tr("explore.processMap.nextSteps.title"), exact: true })
        .click();
      await expect(section.locator("[data-next-step]")).toHaveCount(3);
      await section
        .getByText(tr("explore.processMap.nextSteps.table.title"), { exact: true })
        .click();
      await page
        .locator("[data-next-steps]")
        .evaluate((line) => line.scrollIntoView({ block: "start" }));
      await shoot(page, "process-map-next-steps", locale);
    });

    test(`process map: a selected process with its hint (${locale})`, async ({ page }) => {
      await showMode(page, "keyuser");
      await page.goto("/r/main/process?stream=maschinenauftrag&process=angebot_kalkulieren");
      const map = page.locator("[data-process-map]");
      await expect(map.getByRole("button", { name: /Angebot konfigurieren/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(map.getByRole("button", { name: /Zukaufkomponenten/ })).toContainText(
        tr("canvas.processMap.tag.hint"),
      );
      await expect(page.locator("[data-process-details]")).toBeVisible();
      // The map's card at the window's top: the stages, the selection and its lines in view. The
      // hint's card has the focus, so its line shows too (#267); a hover would not survive
      // `shoot`, which moves the pointer away.
      await map.getByRole("button", { name: /Zukaufkomponenten/ }).focus();
      // From below the line „Was hilft als Nächstes?“ on, or the hint's card would be cut off.
      await map
        .locator("[data-next-steps] + *")
        .evaluate((below) => below.scrollIntoView({ block: "start" }));
      await page.mouse.move(0, 0);
      await expect(map.locator(".react-flow__edge")).toHaveCount(3);
      await shoot(page, "process-map-selected", locale);
    });

    test(`process map: the area Vertrieb presented (${locale})`, async ({ page }) => {
      // Key-User mode: the presentation bar holds the area and the hints switch.
      await showMode(page, "keyuser");
      await page.goto("/r/main/process?stream=maschinenauftrag&area=vertrieb");
      const map = page.locator("[data-process-map]");
      await expect(map.getByRole("button", { name: /Kundenanfrage erfassen/ })).toBeVisible();
      await page.getByRole("button", { name: tr("explore.present.start"), exact: true }).click();
      const focus = page.locator('[data-focus-mode="true"]');
      const bar = focus.getByRole("group", { name: tr("explore.present.bar") });
      await expect(
        bar.getByRole("button", { name: tr("explore.present.end"), exact: true }),
      ).toBeVisible();
      await expect(bar.getByText(tr("explore.processMap.hints"), { exact: true })).toBeVisible();
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      await shoot(page, "process-map-present", locale);
    });

    // 0.4.0 (#443): the map coloured by review status, an AI review in the maturity panel and
    // the comments of a review session. Comments and reviews are app data the demo company does
    // not hold: fixed answers (`support/guide-fixtures.ts`) on a fixed clock.

    test(`process map: coloured by review status (${locale})`, async ({ page }) => {
      await showMode(page, "keyuser");
      await page.addInitScript(() =>
        localStorage.setItem("c4v.processMap.colorBy", "reviewStatus"),
      );
      await page.goto("/r/main/process?stream=maschinenauftrag");
      const map = page.locator("[data-process-map]");
      await expect(map.getByRole("button", { name: /Angebot konfigurieren/ })).toBeVisible();
      await expect(page.locator("[data-process-map-color]")).toContainText(
        tr("wellKnownProperty.review_status", { ns: "enums" }),
      );
      await map.evaluate((section) => section.scrollIntoView({ block: "start" }));
      await shoot(page, "process-map-status", locale);
    });

    test(`process map: an AI review in the maturity panel (${locale})`, async ({ page }) => {
      await page.clock.setFixedTime(GUIDE_NOW);
      await fixValueStreamReview(page, locale);
      await page.goto(`/r/main/process?stream=maschinenauftrag&report=${GUIDE_REPORT_ID}`);
      const panel = page.locator("[data-maturity-panel]");
      const report = panel.locator(`[data-report="${GUIDE_REPORT_ID}"]`);
      await expect(report).toBeVisible();
      await expect(panel.locator('[data-report-section="ideas"]')).toBeVisible();
      await expect(
        page.locator("[data-process-map]").getByRole("button", { name: /Angebot konfigurieren/ }),
      ).toBeVisible();
      // The review at the window's top, its points below: scrolled again until the map's
      // layout above it has settled (one scroll before it can land elsewhere). Rows of
      // fractional height above it can leave its top half a pixel above the window's.
      await expect(async () => {
        await report.evaluate((element) => element.scrollIntoView({ block: "start" }));
        const box = await report.boundingBox();
        expect(box?.y ?? -1).toBeGreaterThan(-1);
        expect(box?.y ?? 999).toBeLessThan(40);
      }).toPass();
      await shoot(page, "value-stream-review", locale);
    });

    test(`viewing: comments on Order-to-Cash (${locale})`, async ({ page }) => {
      await page.clock.setFixedTime(GUIDE_NOW);
      await fixProcessComments(page);
      await fixReviewHistory(page);
      await page.goto("/r/main/process/o2c");
      await expect(page.getByRole("heading", { level: 1, name: "Order-to-Cash" })).toBeVisible();
      const panel = page.getByRole("region", { name: tr("explore.rail.title"), exact: true });
      // The rail starts collapsed in a browser that never opened it: the guide shows it open.
      await panel.getByRole("button", { expanded: false }).click();
      await expect(panel.locator("[data-comment]")).toHaveCount(3);
      await expect(panel.getByText("Ab Q1 im CRM, die Vorlage entfällt dann.")).toBeVisible();
      await panel.evaluate((section) => section.scrollIntoView({ block: "start" }));
      await shoot(page, "process-comments", locale);
    });

    test(`viewing: the data ownership matrix (${locale})`, async ({ page }) => {
      await page.goto("/r/main/masterdata/data-ownership");
      const matrix = page.getByRole("region", { name: tr("shell.pages.masterDataMatrix") });
      // The demo company has more systems than Stammdaten objects, so the systems go down and
      // each object is a column, its groups folded in, as the guide explains.
      await expect(matrix.getByRole("rowheader", { name: "ERP", exact: true })).toBeVisible();
      await expect(matrix.locator('thead th[data-column="data:material"]')).toBeVisible();
      await shoot(page, "master-data-matrix", locale);
    });

    test(`KPIs: the data model diagram (${locale})`, async ({ page }) => {
      // The admin's Management mode shows no Datenmodell tab, but the page by its address (a mode
      // is a preset): the overview of the demo company's records and their Stammdaten.
      await page.goto("/r/main/masterdata/data-model");
      const diagram = page.getByRole("region", { name: tr("explore.dataModel.diagram") });
      await expect(diagram.locator(NODE("data:rechnungsposition"))).toBeVisible();
      await expect(diagram.locator(NODE("data:kunde"))).toBeVisible();
      await shoot(page, "data-model", locale);
    });

    test(`viewing: the capability map (${locale})`, async ({ page }) => {
      await page.goto("/r/main/capabilities");
      await expect(
        page.getByRole("heading", { level: 1, name: tr("shell.pages.capabilities") }),
      ).toBeVisible();
      await expect(page.locator(NODE("capability:qualitaetspruefung"))).toContainText(
        tr("views.heatmap.tile.gap"),
      );
      await shoot(page, "capability-map", locale);
    });

    test(`viewing: Compare on the snapshot of Q3 (${locale})`, async ({ page }) => {
      await page.goto("/r/main/landscape");
      await page
        .getByRole("button", {
          name: tr("shell.ref.label", { name: "main", kind: tr("ref.asIs") }),
          exact: true,
        })
        .click();
      const switcher = page.getByRole("dialog", {
        name: tr("scenarios.switcher.label"),
        exact: true,
      });
      await expect(switcher).toBeVisible();
      const row = switcher
        .getByRole("button", { name: `${SNAPSHOT} · ${tr("ref.snapshot")}`, exact: true })
        .locator("xpath=ancestor::div[2]");
      await row
        .getByRole("button", { name: tr("scenarios.switcher.compare"), exact: true })
        .click();
      await expect.poll(() => new URL(page.url()).searchParams.get("compare")).toBe(SNAPSHOT);
      await expect(switcher).toBeHidden();
      const list = page.locator("#comparison-changes");
      await expect(list.locator('[data-changes="added"]')).toContainText("Versandaufträge");
      const diagram = page.getByRole("region", { name: tr("explore.landscape.diagram") });
      await expect(diagram.locator(`${NODE("group:level:isa4")} [data-collapsed]`)).toBeVisible();
      await shoot(page, "compare-snapshot", locale);
    });

    // The physical sources, the lineage diagram and what depends on a system.

    test(`KPIs: Architecture › Data sources in Expert mode (${locale})`, async ({ page }) => {
      // The tab shows in Expert mode only: the list of IT and the BI partner, with
      // the table list download and the import in the header (the rollout guide).
      await showMode(page, "expert");
      await page.goto("/r/main/e/data-sources");
      await expect(
        page.getByRole("heading", { level: 1, name: tr("explore.dataSources.title") }),
      ).toBeVisible();
      await expect(page.locator('tr[data-table="schema:erp_dbo.rechnungskopf"]')).toBeVisible();
      await expect(
        page.getByRole("link", { name: tr("explore.dataSources.download"), exact: true }),
      ).toBeVisible();
      await shoot(page, "data-sources", locale);
    });

    test(`KPIs: where the numbers of the Monatsbericht come from (${locale})`, async ({ page }) => {
      // Management mode (the admin's default): the tables in business words, the KPIs not yet
      // traced to a source as one grey card.
      await page.goto("/r/main/kpis/report%3Amonatsbericht/lineage");
      await expect(
        page.getByRole("heading", { level: 1, name: tr("explore.lineage.title.report") }),
      ).toBeVisible();
      const diagram = page.getByRole("region", { name: tr("explore.lineage.diagram") });
      await expect(diagram.locator(NODE("schema:bi_mart.fakt_umsatz"))).toBeVisible();
      await expect(diagram.locator(NODE("measure:nettoumsatz"))).toBeVisible();
      await expect(diagram.locator(NODE("lineage:untraced"))).toBeVisible();
      // Fit the whole diagram, so the source lane and the whole grey card are in the window.
      await diagram
        .getByRole("button", { name: tr("canvas.controls.fitView"), exact: true })
        .click();
      await shoot(page, "lineage", locale);
    });

    test(`KPIs: what depends on the BI platform, compared with Soll 2027 (${locale})`, async ({
      page,
    }) => {
      // The BI platform's page compared with the scenario: what stays first, the
      // moved ones folded; the panel in the middle of the window, below the system's details.
      // The rail's contract-end hint (C4V-VAL-009) is date-relative: due for the BI platform from
      // 2026-07-02 until its contract end 2027-09-30. Pin the browser's day the committed images
      // show, so the screen stays the same after that date; timers keep running.
      await page.clock.setFixedTime(new Date("2026-11-30T12:00:00Z"));
      await page.goto(`/r/main/e/element%3Abi?compare=${encodeURIComponent(SCENARIO)}`);
      const panel = page.locator("section[data-dependents]");
      await expect(
        panel.getByRole("heading", { level: 2, name: tr("explore.element.dependents.title") }),
      ).toBeVisible();
      await expect(panel.locator('tr[data-mark="stays"]')).toBeVisible();
      await expect(panel.locator("tr[data-mark]")).toHaveCount(1);
      await panel.evaluate((section) => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        section.scrollIntoView({ block: "center" });
      });
      await shoot(page, "system-dependents", locale);
    });

    test(`AI drafts: an instruction revised for the new ERP (${locale})`, async ({ page }) => {
      await withAiDrafts(page, async () => {
        const document = encodeURIComponent("document:einkauf.bestellung_anlegen");
        await page.goto(
          `/r/${encodeURIComponent(SCENARIO)}/instructions/draft?document=${document}`,
        );
        await programSteps(page.request, [revisedInstruction]);
        await page
          .getByRole("checkbox", { name: tr("documents.aiDraft.notice.confirmText"), exact: true })
          .check();
        await page
          .getByRole("button", { name: tr("documents.aiDraft.start"), exact: true })
          .click();
        // It opens with what the AI changed; the picture shows the text with an open point, the panel at the window's top.
        const panel = page.locator("[data-ai-draft]");
        await expect(panel.locator('[data-open-points="2"]')).toBeVisible();
        await page
          .getByRole("group", { name: tr("documents.write.view"), exact: true })
          .getByRole("button", { name: tr("documents.write.visual"), exact: true })
          .click();
        const text = page.getByRole("textbox", { name: tr("documents.write.text") });
        await expect(text.getByText(INSTRUCTION_POINTS[0].open)).toBeVisible();
        await toTop(panel);
        await shoot(page, "ai-revision", locale);
      });
    });

    test(`AI drafts: a proposed test case (${locale})`, async ({ page }) => {
      await withAiDrafts(page, async () => {
        const process = encodeURIComponent("process:p2p");
        await page.goto(
          `/r/${encodeURIComponent(SCENARIO)}/instructions/test-cases?process=${process}`,
        );
        await programSteps(page.request, [furtherTestCases]);
        await page
          .getByRole("checkbox", { name: tr("testCases.notice.confirm"), exact: true })
          .check();
        await page.getByRole("button", { name: tr("testCases.run.start"), exact: true }).click();
        const proposed = page.locator("[data-proposed-case]");
        await expect(proposed).toHaveCount(1);
        await proposed.getByRole("checkbox").check();
        await toTop(page.getByRole("heading", { level: 1 }));
        await shoot(page, "ai-test-cases", locale);
      });
    });
  });
}

/** Scrolls until `element` stands at the window's top and nothing keeps the focus. */
async function toTop(element: Locator) {
  await element.evaluate((node) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    node.scrollIntoView({ block: "start" });
  });
}

/**
 * Runs `shots` with the drafts of the AI switched on (#581). Afterwards the drafts are gone and the settings are the ones of the
 * loaded demo company again, so no other picture shows the buttons.
 */
async function withAiDrafts(page: Page, shots: () => Promise<void>) {
  await showMode(page, "keyuser");
  const { request } = page;

  const read = await request.get("/api/v1/admin/ai");
  expect(read.status(), await read.text()).toBe(200);
  const { settings } = AiSettingsResponse.parse(await read.json());
  const save = async (data: AiSettingsResponse["settings"]) =>
    expect((await request.put("/api/v1/admin/ai", { data })).status()).toBe(200);
  await save({ ...settings, enabled: true, documentDraftsEnabled: true });
  try {
    await shots();
  } finally {
    const { drafts } = (await (await request.get("/api/v1/document-drafts")).json()) as {
      drafts: { id: string }[];
    };
    for (const { id } of drafts) await request.delete(`/api/v1/document-drafts/${id}`);
    const basis = await request.get(
      `/api/v1/refs/${encodeURIComponent(SCENARIO)}/processes/${encodeURIComponent("process:p2p")}/test-case-draft?locale=de`,
    );
    const { draft } = TestCaseDraftBasis.parse(await basis.json());
    if (draft !== null) await request.delete(`/api/v1/test-case-drafts/${draft.id}`);
    await save(settings);
  }
}
