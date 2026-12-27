// ADR-0050: Administration · Arbeitsanweisungen in the running app. The example warns every department („Immer“);
// the local admin (the project's state) sets Vertrieb to „Nie“, its warning on `main` goes, and the page of the
// process still says that the instruction is missing. The clean-up gives Vertrieb the company's choice back.
import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

const VERTRIEB = "org:vertrieb";
const CODE = "C4V-DOC-006";
const FINDINGS = `/r/main/diagnostics?code=${CODE}&department=${encodeURIComponent(VERTRIEB)}`;

async function asTheCompany(request: APIRequestContext): Promise<void> {
  const answer = await request.put("/api/v1/admin/instruction-warnings", {
    data: { departments: [{ department: VERTRIEB, choice: null }] },
  });
  expect(answer.status(), await answer.text()).toBe(200);
}

test("an admin switches a department's warning off; the process page still says what is missing", async ({
  page,
}, info) => {
  const findings = page.locator(`[data-code="${CODE}"]`);
  const row = page.locator('[data-department="vertrieb"]');
  const save = page.getByRole("button", { name: t("admin.workInstructions.save"), exact: true });
  const never = t("admin.workInstructions.choice.never");
  // A kept stack may have the choice of a run that was broken off.
  await asTheCompany(page.request);
  try {
    await test.step("the number of warnings leads to them", async () => {
      await page.goto("/admin/work-instructions");
      await expect(
        page.getByRole("heading", { level: 1, name: t("admin.workInstructions.title") }),
      ).toBeVisible();
      await row.getByRole("link").click();
      await expect(findings.first()).toBeVisible();
    });

    await test.step("„Nie“ for Vertrieb, on a phone without sideways scrolling", async () => {
      await page.goto("/admin/work-instructions");
      await row
        .getByRole("combobox", {
          name: t("admin.workInstructions.selectLabel", { department: "Vertrieb" }),
        })
        .selectOption({ label: never });
      await expect(
        page.getByText(t("admin.workInstructions.unsaved", { count: 1 }), { exact: true }),
      ).toBeVisible();
      const desktop = page.viewportSize();
      await info.attach("desktop", {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(390);
      await info.attach("phone", {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await save.click();
      await expect(
        page.getByText(t("admin.workInstructions.saved"), { exact: true }),
      ).toBeVisible();
      await expect(row.getByText(t("admin.workInstructions.none"), { exact: true })).toBeVisible();
      await expect(save).toBeDisabled();
      if (desktop !== null) await page.setViewportSize(desktop);
    });

    await test.step("the warning is gone, the text on the process page is not", async () => {
      await page.goto(FINDINGS);
      await expect(
        page.getByText(t("review.diagnostics.emptyFiltered"), { exact: true }),
      ).toBeVisible();
      await expect(findings).toHaveCount(0);
      await page.goto("/r/main/process/o2c");
      const rail = page.getByRole("region", { name: t("explore.rail.title"), exact: true });
      await rail.getByRole("button", { expanded: false }).click();
      await rail.getByRole("tab", { name: t("documents.process.title") }).click();
      await expect(rail.getByText(t("documents.process.missing"), { exact: true })).toBeVisible();
    });
  } finally {
    await asTheCompany(page.request);
  }
  await page.goto(FINDINGS);
  await expect(findings.first()).toBeVisible();
});
