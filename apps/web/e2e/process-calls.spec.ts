// Linked processes in a real browser (#489, ADR-0048). The example's one call is on a step of
// Procure-to-Pay, which has no diagram, so the model the page reads gets two more calls on
// Order-to-Cash: the page derives the marker, the details and „Genutzt von“ from that model. The
// marker in light and dark, inside its lane and off the other cards; choosing a step writes
// `?step=` without a history entry and without moving the page; the linked process, its „Genutzt
// von“ and the browser's Back; the presentation and the SVG export; the delete and archive
// dialogs (cancelled). The screenshots are attachments for a look at the design, no baselines.
import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { t } from "./support/texts";

const CALLED = { key: "process:ware_annehmen", name: "Ware annehmen und einlagern" } as const;
const PLAIN = "Task_Kommissionieren";
/** This step carries a Medienbruch: its chip is the icon alone. */
const WITH_FINDING = "Task_Auftrag";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/me/preferences", (route) =>
    route.fulfill({ json: { audience: "keyuser" } }),
  );
  await page.route("**/api/v1/refs/main/model", async (route) => {
    const body = await (await route.fetch()).json();
    for (const step of body.model.elements["process:o2c"].steps) {
      if (step.id === PLAIN || step.id === WITH_FINDING) step.calls = CALLED.key;
    }
    await route.fulfill({ json: body });
  });
});

function flowOf(page: Page): Locator {
  return page.getByRole("region", { name: t("explore.journey.flow") });
}

function detailsOf(page: Page): Locator {
  return page.getByRole("region", { name: t("explore.journey.step.label") });
}

function slotOf(page: Page, id: string): Locator {
  return flowOf(page).locator(".c4v-bpmn-slot", {
    has: page.locator(`button[data-bpmn-id="${id}"]`),
  });
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`no box for ${locator}`);
  return box;
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`the marker, the details and „Genutzt von“ (${colorScheme})`, async ({ page }, info) => {
    const shot = async (name: string) => {
      const path = info.outputPath(`${name}-${colorScheme}.png`);
      await page.mouse.move(0, 0);
      await page.screenshot({ path, fullPage: true, animations: "disabled" });
      await info.attach(`${name}-${colorScheme}.png`, { path, contentType: "image/png" });
    };
    await page.emulateMedia({ colorScheme });
    await page.goto(`/r/main/process/o2c?step=${PLAIN}`);
    const chip = slotOf(page, PLAIN).locator('[data-chip="linkedProcess"]');
    await expect(chip).toHaveText(CALLED.name);
    await expect(chip.locator("svg")).toBeVisible();
    const besideFinding = slotOf(page, WITH_FINDING).locator('[data-chip="linkedProcess"]');
    await expect(besideFinding).toBeVisible();
    await expect(besideFinding).toHaveText("");
    // Beside a finding the chip keeps its size: the icon stays inside its border.
    const [iconChip, icon] = [
      await boxOf(besideFinding),
      await boxOf(besideFinding.locator("svg")),
    ];
    expect(icon.x).toBeGreaterThan(iconChip.x);
    expect(icon.x + icon.width).toBeLessThan(iconChip.x + iconChip.width);
    await expect(slotOf(page, WITH_FINDING)).toContainText(t("explore.journey.chip.medienbruch"));
    await expect(
      flowOf(page).locator(`button[data-bpmn-id="${PLAIN}"]`),
    ).toHaveAccessibleDescription(new RegExp(t("bpmn.linkedProcess", { name: CALLED.name })));
    await expect(flowOf(page).locator('[data-legend="linkedProcess"]')).toBeVisible();

    // The badge rows stay inside the lane of their task and off the other cards.
    const shape = (id: string) =>
      flowOf(page).locator(`.djs-element[data-element-id="${id}"] > .djs-visual > :first-child`);
    for (const [task, lane] of [
      [PLAIN, "Lane_Versand"],
      [WITH_FINDING, "Lane_Innendienst"],
    ] as const) {
      const row = await boxOf(slotOf(page, task).locator('[data-row="findings"]'));
      const band = await boxOf(shape(lane));
      expect(row.y, task).toBeGreaterThanOrEqual(band.y - 0.5);
      expect(row.x + row.width, task).toBeLessThanOrEqual(band.x + band.width + 0.5);
      for (const other of ["Task_Angebot", "Task_Auftragsbestaetigung", "Task_Versand"]) {
        const card = await boxOf(shape(other));
        const apart =
          row.x + row.width <= card.x + 0.5 ||
          card.x + card.width <= row.x + 0.5 ||
          row.y + row.height <= card.y + 0.5 ||
          card.y + card.height <= row.y + 0.5;
        expect(apart, `${task}'s marker off ${other}`).toBe(true);
      }
    }

    const card = detailsOf(page).locator("[data-linked-process]");
    await expect(card.getByRole("link", { name: CALLED.name })).toBeVisible();
    await expect(card).toContainText("Logistik");
    await expect(card).toContainText(t("explore.reviewStatus.none"));
    await expect(card).toContainText(t("explore.journey.linked.notChecked"));
    await shot("a-diagram-with-linked-step");

    await card.getByRole("link", { name: CALLED.name }).click();
    await expect(page.getByRole("heading", { level: 1, name: CALLED.name })).toBeVisible();
    const usedBy = page.getByRole("region", { name: t("explore.usedBy.title") });
    await expect(usedBy.getByRole("listitem")).toHaveCount(3);
    await expect(usedBy).toContainText(t("explore.usedBy.step", { step: "Kommissionieren" }));
    await expect(detailsOf(page)).toBeVisible();
    await shot("b-called-process-used-by");

    // The example's own call: a step of a process without a diagram.
    await usedBy
      .getByRole("listitem")
      .filter({ hasText: "Wareneingang buchen" })
      .getByRole("link")
      .click();
    await expect(page).toHaveURL(/\/process\/p2p\?step=wareneingang$/);
    await expect(detailsOf(page).getByRole("heading", { level: 2 })).toHaveText(
      "Wareneingang buchen",
    );
    await expect(flowOf(page).locator("[data-step-linked-process]")).toContainText(CALLED.name);
    await expect(detailsOf(page).getByRole("link", { name: CALLED.name })).toBeVisible();
    await shot("c-without-bpmn");
  });
}

test("a chosen step is in the address; Back from the linked process shows it again", async ({
  page,
}) => {
  await page.goto("/r/main/process/o2c");
  await flowOf(page).locator(`.djs-element[data-element-id="${PLAIN}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/process/o2c\\?step=${PLAIN}$`));
  await detailsOf(page).getByRole("link", { name: CALLED.name }).click();
  await expect(page.getByRole("heading", { level: 1, name: CALLED.name })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/process/o2c\\?step=${PLAIN}$`));
  await expect(detailsOf(page).getByRole("heading", { level: 2 })).toHaveText("Kommissionieren");
  await expect(flowOf(page).locator(`button[data-bpmn-id="${PLAIN}"]`)).toHaveAttribute(
    "aria-current",
    "true",
  );
});

test("choosing a step leaves the page where it is", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  await page.goto("/r/main/process/p2p");
  await expect(detailsOf(page)).toBeVisible();
  const step = flowOf(page).getByRole("button", { name: /Rechnung prüfen und buchen/ });
  await step.scrollIntoViewIfNeeded();
  const before = await boxOf(step);
  const first = flowOf(page).getByRole("button", { name: /Bedarf ermitteln/ });
  expect((await boxOf(first)).y, "the page is scrolled").toBeLessThan(0);
  await step.click();
  await expect(page).toHaveURL(/\?step=rechnungspruefung$/);
  await expect(step).toHaveAttribute("aria-pressed", "true");
  // The chosen step's thicker border moves it by a pixel or two; a jump to the top by hundreds.
  expect(Math.abs((await boxOf(step)).y - before.y)).toBeLessThan(10);
});

test("the presentation and the SVG export show the marker", async ({ page }, info) => {
  await page.goto("/r/main/process/o2c");
  const chip = slotOf(page, PLAIN).locator('[data-chip="linkedProcess"]');
  await expect(chip).toBeVisible();
  await flowOf(page)
    .getByRole("button", { name: t("explore.present.start"), exact: true })
    .click();
  // The presented diagram stands alone: its region is hidden with the page.
  const presented = page.locator('[data-focus-mode="true"]');
  await expect(presented).toBeVisible();
  const markers = presented.locator('[data-chip="linkedProcess"]');
  await expect(markers).toHaveCount(2);
  await expect(markers.filter({ hasText: CALLED.name })).toBeVisible();
  await page.getByRole("button", { name: t("explore.present.end") }).click();
  await expect(presented).toHaveCount(0);

  await page.getByRole("button", { name: t("export.button"), exact: true }).click();
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page
      .getByRole("menuitem", { name: t("export.svg"), exact: true })
      .first()
      .click(),
  ]);
  const path = info.outputPath("o2c.svg");
  await saved.saveAs(path);
  const svg = await readFile(path, "utf8");
  // Both steps' chips, the legend entry, and the name also where the chip cuts it.
  expect(svg.match(/data-badge="linkedProcess"/g)).toHaveLength(2);
  expect(svg).toContain(CALLED.name);
  expect(svg).toContain(t("bpmn.legend.linkedProcess"));
});

test("the delete and the archive dialog name the calling steps and processes", async ({ page }) => {
  await page.goto("/r/main/process/ware_annehmen");
  const open = async (action: string) => {
    await page.getByRole("button", { name: t("explore.removeProcess.menu") }).click();
    await page.getByRole("menuitem", { name: action }).click();
    return page.getByRole("dialog", { name: action });
  };
  const remove = await open(t("explore.removeProcess.action"));
  for (const [name, step] of [
    ["Procure-to-Pay", "Wareneingang buchen"],
    ["Order-to-Cash", "Kommissionieren"],
    ["Order-to-Cash", "Auftrag erfassen"],
  ] as const) {
    await expect(
      remove.locator('[data-references="other"]').filter({
        hasText: t("explore.removeProcess.references.calls", { name, step }),
      }),
    ).toHaveCount(1);
  }
  await remove.getByRole("button", { name: t("proposals.actions.cancel") }).click();
  await expect(remove).toHaveCount(0);
  const archive = await open(t("explore.archiveProcess.archive.action"));
  await expect(archive.locator("[data-called-by]")).toHaveText(
    t("explore.archiveProcess.archive.calledBy", { processes: "Order-to-Cash, Procure-to-Pay" }),
  );
  await archive.getByRole("button", { name: t("proposals.actions.cancel") }).click();
  await expect(archive).toHaveCount(0);
});
