// BpmnView in a real browser: test/bpmn-view.test.tsx runs in jsdom, which has no layout, and
// a manual check in Chromium found two bugs there: the overlay wrapper blocked clicks on the
// tasks, and data lines ran into neighbouring labels. The example's Order-to-Cash journey in light
// and dark at the design width (playwright.config.ts): the bpmn.io watermark is visible and nothing
// covers it (bpmn.io license, ADR-0014), every badge stays inside its task's lane and off the other
// cards and labels, a click on a task selects it, Tab moves through the tasks in reading order with
// a visible focus ring, and the diagram matches its screenshot baseline.
//
// Baselines: `bpmn-view.spec.ts-snapshots/order-to-cash-<scheme>-chromium-linux.png`, taken on the
// CI runner image (.github/runner/Dockerfile), whose Chromium and fonts the comparison depends on.
// After an intended change of the look, take them again from CI (the failed e2e job's
// `playwright-report` artifact holds the `-actual.png`). The screenshot is compared in CI only
// (`ignoreSnapshots: !ci` in playwright.config.ts): a local run skips it and runs the other checks
// (apps/web/CLAUDE.md, E2E).
import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { t } from "./support/texts";

/** The tasks of `order-to-cash.bpmn` in reading and keyboard order (DI position), by lane. */
const TASKS = [
  ["Task_Angebot", "Lane_Innendienst"],
  ["Task_Auftrag", "Lane_Innendienst"],
  ["Task_Auftragsbestaetigung", "Lane_Innendienst"],
  ["Task_Kommissionieren", "Lane_Versand"],
  ["Task_Versand", "Lane_Versand"],
  ["Task_Rechnung", "Lane_Innendienst"],
] as const;

/** The drawn shape (card, lane band, label) of a bpmn-js element: its visual's first child. */
const SHAPE = (id: string) => `.djs-element[data-element-id="${id}"] > .djs-visual > :first-child`;

/** The focus button of a task's overlay. */
const TASK_BUTTON = (id: string) => `button[data-bpmn-id="${id}"]`;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Whether `inner` lies within `outer` (half a pixel of rounding). */
function within(inner: Box, outer: Box): boolean {
  return (
    inner.x >= outer.x - 0.5 &&
    inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5
  );
}

/** Whether the two boxes share more than half a pixel in both directions. */
function overlap(a: Box, b: Box): boolean {
  return (
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 &&
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5
  );
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`no box for ${locator}`);
  return box;
}

test("imported long labels stay readable beside task badges and gateway labels", async ({
  page,
}) => {
  const path = "departments/vertrieb/processes/order-to-cash.bpmn";
  const systemName = "Library lending and interlibrary reservation catalogue";
  await page.route("**/api/v1/me/preferences", (route) =>
    route.fulfill({ json: { audience: "keyuser" } }),
  );
  await page.route("**/api/v1/refs/main/model", async (route) => {
    const body = await (await route.fetch()).json();
    body.model.elements["element:crm"].name = systemName;
    await route.fulfill({ json: body });
  });
  const content = readFileSync(
    new URL("./fixtures/imported-long-labels.bpmn", import.meta.url),
    "utf8",
  );
  await page.route(/\/api\/v1\/refs\/[^/]+\/files\/.*order-to-cash\.bpmn$/, async (route) => {
    const commit = new URL(route.request().url()).pathname.split("/")[4];
    await route.fulfill({ json: { commit, path, content } });
  });
  await page.goto("/r/main/process/o2c");
  const flow = page.getByRole("region", { name: t("explore.journey.flow") });
  const task = flow.locator('.djs-element[data-element-id="Task_Angebot"]');
  const label = task.locator(".djs-visual text");
  const button = flow.locator(TASK_BUTTON("Task_Angebot"));
  await expect(button).toHaveAccessibleName(
    /Check the requested delivery date.*back to the customer\./,
  );
  await expect(task.locator(":scope > title")).toHaveText(
    (await button.getAttribute("aria-label")) ?? "",
  );
  const slot = flow.locator(".c4v-bpmn-slot", { has: page.locator(TASK_BUTTON("Task_Angebot")) });
  const gateway = flow.locator('[data-element-id="Decision_label"] text');
  const branch = flow.locator('[data-element-id="Approved_label"] text');
  const lines = flow.locator('[data-element-id="Note"] text tspan');
  expect((await lines.allTextContents()).map((line) => line.trim()).join(" ")).toBe(
    "Starttermin WWWWW WWWWW Starttermin prüfen",
  );
  for (const zoom of ["initial", "in"] as const) {
    if (zoom === "in")
      await flow.getByRole("button", { name: t("canvas.controls.zoomIn") }).click();
    const bounds = await boxOf(label);
    expect(within(bounds, await boxOf(flow.locator(SHAPE("Task_Angebot"))))).toBe(true);
    for (const badge of [
      slot.locator('[data-row="systems"]'),
      slot.locator('[data-lines="data"]'),
    ]) {
      expect(overlap(bounds, await boxOf(badge))).toBe(false);
    }
    expect(overlap(await boxOf(branch), await boxOf(gateway))).toBe(false);
    const eventLabel = flow.locator('[data-element-id="Notice_label"] text');
    expect
      .soft(overlap(await boxOf(eventLabel), await boxOf(flow.locator(SHAPE("Shelf")))))
      .toBe(false);
    const systems = slot.locator('[data-row="systems"]');
    expect
      .soft(
        overlap(
          await boxOf(flow.locator('[data-element-id="Opening_label"] text')),
          await boxOf(systems),
        ),
      )
      .toBe(false);
    const chip = systems.getByText(systemName, { exact: true });
    await expect(chip).toBeVisible();
    expect
      .soft(
        await chip.evaluate(
          (el) =>
            el.clientHeight > parseFloat(getComputedStyle(el).lineHeight) &&
            el.scrollWidth <= el.clientWidth + 1,
        ),
      )
      .toBe(true);
    // The branch leaves the gateway vertically before bending to the right.
    const segment = await flow
      .locator('[data-element-id="Approved"] > .djs-visual :is(path, polyline)')
      .first()
      .evaluate((el) => {
        const path = el as SVGGeometryElement;
        const matrix = path.getScreenCTM();
        if (!matrix) throw new Error("Connector is detached");
        const a = path.getPointAtLength(0).matrixTransform(matrix);
        const b = path.getPointAtLength(125).matrixTransform(matrix);
        return { x: a.x - 1, y: a.y, width: 2, height: b.y - a.y };
      });
    expect.soft(overlap(await boxOf(gateway), segment)).toBe(false);
  }
  const toggle = flow.getByRole("button", { name: t("explore.journey.showSystemNames") });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(flow.locator('[data-chip="systems"]')).toHaveCount(0);
  await expect(slot.locator('[data-lines="data"]')).toBeVisible();
  await toggle.click();
  await expect(
    slot.locator('[data-row="systems"]').getByText(systemName, { exact: true }),
  ).toBeVisible();
});

/**
 * Opens the journey of Order-to-Cash from the landscape, in the app. bpmn-js measures the label
 * lines when it imports the diagram, so IBM Plex Sans is loaded first (on the landscape): a label
 * measured with the fallback font would break into other lines and change the screenshot.
 */
async function openJourney(page: Page) {
  await page.goto("/r/main/landscape");
  const loaded = await page.evaluate(async () => {
    await document.fonts.load('12px "IBM Plex Sans"');
    await document.fonts.ready;
    return document.fonts.check('12px "IBM Plex Sans"');
  });
  expect(loaded, "IBM Plex Sans is loaded").toBe(true);
  const nav = page.getByRole("navigation", { name: t("shell.nav.label") });
  await nav.getByRole("link", { name: t("nav.processes"), exact: true }).click();
  await expect(page).toHaveURL(/\/r\/main\/process$/);
  await expect(
    page.getByRole("heading", { level: 1, name: t("explore.processes.title"), exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: /Order-to-Cash/ }).click();
  await expect(page).toHaveURL(/\/r\/main\/process\/o2c$/);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`BpmnView: the Order-to-Cash diagram in a real browser (${colorScheme})`, async ({
    page,
  }) => {
    // The theme preference is "system" by default, so the emulated scheme picks the theme.
    await page.emulateMedia({ colorScheme });
    await openJourney(page);
    const html = page.locator("html");
    if (colorScheme === "dark") await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
    else await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/);

    const flow = page.getByRole("region", { name: t("explore.journey.flow") });
    const figure = flow.getByRole("figure", {
      name: t("explore.journey.bpmnLabel", { name: "Order-to-Cash" }),
    });
    // Imported, fitted and decorated: every task has its overlay, the step the journey opens on
    // (Task_Auftrag, the Medienbruch) is highlighted, and the zoom shows the data lines.
    for (const [task] of TASKS) await expect(figure.locator(TASK_BUTTON(task))).toBeAttached();
    await expect(figure.locator(TASK_BUTTON("Task_Auftrag"))).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(figure.locator('.djs-element[data-element-id="Task_Auftrag"]')).toHaveClass(
      /c4v-bpmn-highlight/,
    );
    await expect(figure.locator('[data-lines="data"]').first()).toBeVisible();
    // Both findings' chips are drawn before the screenshot: the Medienbruch on Task_Auftrag and
    // the quote in the CRM outside the Auftrag stage's target (C4V-VS-010, the example's README).
    // Without this wait the screenshot could be taken before the findings arrived (#450).
    await expect(
      figure.getByText(t("explore.journey.chip.medienbruch"), { exact: true }),
    ).toBeVisible();
    await expect(figure.getByText(t("explore.journey.chip.target"), { exact: true })).toBeVisible();

    // The screenshot first, before a click or a focus changes the diagram; no pointer over it
    // (diagram-js outlines a hovered element).
    await page.mouse.move(0, 0);
    await expect(figure).toHaveScreenshot(`order-to-cash-${colorScheme}.png`, {
      animations: "disabled",
      caret: "hide",
      maxDiffPixelRatio: 0.002,
    });

    // The bpmn.io watermark is shown and on top at its centre and near each corner.
    const watermark = figure.locator(".bjs-powered-by");
    await expect(watermark).toBeVisible();
    const mark = await boxOf(watermark);
    const inset = 2;
    const points = [
      [mark.x + mark.width / 2, mark.y + mark.height / 2],
      [mark.x + inset, mark.y + inset],
      [mark.x + mark.width - inset, mark.y + inset],
      [mark.x + inset, mark.y + mark.height - inset],
      [mark.x + mark.width - inset, mark.y + mark.height - inset],
    ] as const;
    const covered = await watermark.evaluate(
      (node, points) =>
        points
          .filter(([x, y]) => {
            const hit = document.elementFromPoint(x, y);
            return hit === null || !node.contains(hit);
          })
          .map(([x, y]) => {
            const hit = document.elementFromPoint(x, y);
            return `${Math.round(x)},${Math.round(y)}: ${hit?.outerHTML.slice(0, 120) ?? "nothing"}`;
          }),
      points,
    );
    expect(covered, "points of the watermark covered by another element").toEqual([]);
    expect(within(mark, await boxOf(figure))).toBe(true);

    // Every badge row above a task and its data lines below lie within the task's lane, and on
    // none of the other cards and labels (the start and end events' names).
    const labels = await figure
      .locator('.djs-element[data-element-id$="_label"]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-element-id") ?? ""));
    expect(labels.length).toBeGreaterThan(0);
    const cards = new Map<string, Box>();
    for (const id of [...TASKS.map(([task]) => task), ...labels]) {
      cards.set(id, await boxOf(figure.locator(SHAPE(id))));
    }
    const misplaced: string[] = [];
    let badges = 0;
    for (const [task, lane] of TASKS) {
      const laneBox = await boxOf(figure.locator(SHAPE(lane)));
      const slot = figure.locator(".c4v-bpmn-slot", { has: page.locator(TASK_BUTTON(task)) });
      for (const badge of await slot.locator('[data-row], [data-lines="data"]').all()) {
        badges += 1;
        const box = await boxOf(badge);
        const name = `${task} ${await badge.evaluate((node) => node.outerHTML.slice(0, 60))}`;
        if (!within(box, laneBox)) misplaced.push(`${name}: outside ${lane}`);
        for (const [other, card] of cards) {
          if (other !== task && overlap(box, card)) misplaced.push(`${name}: on ${other}`);
        }
      }
    }
    expect(badges).toBeGreaterThan(TASKS.length);
    expect(misplaced).toEqual([]);

    // A click on a task (the card in the SVG, through its overlay) selects it: the step details
    // show it, and the highlight moves there.
    await figure.locator('.djs-element[data-element-id="Task_Kommissionieren"]').click();
    await expect(figure.locator(TASK_BUTTON("Task_Kommissionieren"))).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(figure.locator(TASK_BUTTON("Task_Auftrag"))).not.toHaveAttribute("aria-current");
    await expect(
      figure.locator('.djs-element[data-element-id="Task_Kommissionieren"]'),
    ).toHaveClass(/c4v-bpmn-highlight/);
    const details = page.getByRole("region", { name: t("explore.journey.step.label") });
    await expect(details).toContainText("Kommissionieren");

    // Tab moves through the tasks in reading order, each with a visible focus ring around its card
    // inside the diagram. The first is reached with the keyboard too (Shift+Tab out, Tab in).
    const order = await figure
      .locator("button[data-bpmn-id]")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-bpmn-id")));
    expect(order).toEqual(TASKS.map(([task]) => task));
    await figure.locator(TASK_BUTTON(TASKS[0][0])).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(figure.locator(TASK_BUTTON(TASKS[0][0]))).not.toBeFocused();
    const canvas = await boxOf(figure.locator(".djs-container"));
    for (const [task] of TASKS) {
      await page.keyboard.press("Tab");
      const button = figure.locator(TASK_BUTTON(task));
      await expect(button).toBeFocused();
      const ring = await button.evaluate((node) => {
        const style = getComputedStyle(node);
        return {
          focusVisible: node.matches(":focus-visible"),
          style: style.outlineStyle,
          width: Number.parseFloat(style.outlineWidth),
          color: style.outlineColor,
        };
      });
      expect(ring.focusVisible, task).toBe(true);
      expect(ring.style, task).toBe("solid");
      expect(ring.width, task).toBeGreaterThanOrEqual(2);
      expect(ring.color, task).not.toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
      // The ring (2px, 2px off the card) is drawn inside the diagram, not cut at its edge.
      const box = await boxOf(button);
      const reach = ring.width + 2;
      const outline = {
        x: box.x - reach,
        y: box.y - reach,
        width: box.width + 2 * reach,
        height: box.height + 2 * reach,
      };
      expect(within(outline, canvas), `${task}'s ring inside the diagram`).toBe(true);
    }
  });
}
