// What helps a value stream next (#727), on the demo company: the three steps of the Maschinenauftrag, one of them done, the next one in its place, and one
// put aside. In a scenario of its own: `main` stays as it was loaded for the other cases.
import type { APIRequestContext, Page } from "@playwright/test";
import { demoAdmin } from "../support/demo-case";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

const SLUG = "naechste-schritte";
const PAGE = `/r/${encodeURIComponent(`scenario/${SLUG}`)}/process?stream=maschinenauftrag`;
const LEAD = "Lead qualifizieren und Besuch planen";
const text = (key: string) => t(`explore.processMap.nextSteps.${key}` as never);

let admin: APIRequestContext;
test.beforeAll(async ({ playwright }) => {
  admin = await demoAdmin(playwright);
  const made = await admin.post("/api/v1/scenarios", { data: { name: SLUG, from: "main" } });
  expect(made.status(), await made.text()).toBe(201);
});
test.afterAll(async () => {
  await admin.post(`/api/v1/scenarios/${SLUG}/archive`, { data: {} });
  await admin.dispose();
});

const steps = (page: Page) =>
  page
    .locator("[data-next-step]")
    .evaluateAll((all) =>
      all.map(
        (one) => `${one.getAttribute("data-next-step")} ${one.getAttribute("data-next-step-of")}`,
      ),
    );

test("three steps, one is done, the next takes its place, and one is put aside", async ({
  page,
}) => {
  await signIn(page, "expert", PAGE, t("shell.signIn.oidc.generic"));
  await page.locator("[data-maturity-badge]").click();
  const section = page.getByRole("region", { name: text("title") });
  await expect
    .poll(() => steps(page))
    .toEqual([
      "agree process:lead_gewinnen",
      "nameResponsible process:lead_qualifizieren",
      "approveInstruction process:auftrag_anlegen",
    ]);
  await expect(section).not.toContainText("%");

  // Done right here: the process says who answers for it, and meets every point that can be judged.
  const act = text("action.nameResponsible");
  await section.getByRole("button", { name: `${act}: ${LEAD}` }).click();
  const dialog = page.getByRole("dialog", { name: t("explore.processOwner.title") });
  await dialog.getByRole("combobox").fill("Vertriebsleitung");
  await expect(dialog.locator('[data-preview-state="ready"]')).toBeVisible();
  await dialog.getByRole("button", { name: t("edit.submit.commit"), exact: true }).click();
  const after = [
    "agree process:lead_gewinnen",
    "approveInstruction process:auftrag_anlegen",
    "agree process:aenderungswesen",
  ];
  await expect.poll(() => steps(page)).toEqual(after);
  // The step has gone; the dialog stays to say that it is saved, and gives the focus to the heading.
  await expect(dialog.getByRole("status")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(section.getByRole("heading", { name: text("title") })).toBeFocused();
  await section.getByText(text("table.title"), { exact: true }).click();
  await expect(section.locator('[data-standing="process:lead_qualifizieren"]')).toContainText(
    text("table.complete"),
  );

  // Ticks and badges stand in the middle of their cell, also in a row of several lines.
  const offCentre = await section.locator("[data-check]").evaluateAll((cells) =>
    Math.max(
      ...cells.map((cell) => {
        const [box, mark] = [cell, cell.querySelector("svg, [data-tone]") as Element].map((one) =>
          one.getBoundingClientRect(),
        ) as [DOMRect, DOMRect];
        const across = box.left + box.right - mark.left - mark.right;
        const down = box.top + box.bottom - mark.top - mark.bottom;
        return Math.max(Math.abs(across), Math.abs(down)) / 2;
      }),
    ),
  );
  expect(offCentre).toBeLessThan(2);

  // On a phone and a tablet everything stays within the page; only the table scrolls in itself.
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(section.locator("[data-next-step]")).toHaveCount(3);
    const widest = await section
      .locator("h4, select, li, li button, li a, details")
      .evaluateAll((all) => Math.max(...all.map((one) => one.getBoundingClientRect().right)));
    expect(widest).toBeLessThanOrEqual(width);
    // The table scrolls instead of breaking a stage's name: every one stands on one line.
    const lines = await section
      .locator("[data-standing] > td:first-child > span")
      .evaluateAll((names) => names.map((name) => name.getClientRects().length));
    expect(new Set(lines)).toEqual(new Set([1]));
    const whole = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(whole).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // Put aside in this browser only, also after a reload; and back again.
  await section
    .getByRole("button", { name: new RegExp(`^${text("putAside")}: `) })
    .first()
    .click();
  await expect.poll(() => steps(page)).not.toContain(after[0]);
  await page.reload();
  await page.locator("[data-maturity-badge]").click();
  await expect(section.getByRole("button", { name: text("showAgain") })).toBeVisible();
  await section.getByRole("button", { name: text("showAgain") }).click();
  await expect.poll(() => steps(page)).toEqual(after);
});
