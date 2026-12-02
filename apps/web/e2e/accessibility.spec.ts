// Selected real-browser accessibility regressions, not a screen-reader or AA conformance audit.
import { signIn } from "./support/oidc";
import { expect, test } from "./support/test";
import { t, tEn } from "./support/texts";

for (const [locale, colorScheme] of [
  ["de", "light"],
  ["en", "dark"],
] as const) {
  test.describe(`${locale} ${colorScheme}`, () => {
    test.use({ locale, colorScheme, storageState: { cookies: [], origins: [] } });
    test("matrix semantics, selected-state cue and keyboard interface details", async ({
      page,
    }) => {
      const tr = locale === "de" ? t : tEn;
      await signIn(page, "expert", "/r/main/masterdata/data-ownership");
      const table = page.getByRole("table");
      await expect(table.getByRole("columnheader").first()).toBeVisible();
      const columns = table.getByRole("columnheader");
      for (const column of await columns.all())
        await expect(column).toHaveAttribute("scope", "col");
      const rows = table.getByRole("rowheader");
      expect(await rows.count()).toBeGreaterThan(0);
      for (const row of await rows.all()) await expect(row).toHaveAttribute("scope", "row");
      const active = page.getByRole("button", {
        name: tr("explore.masterData.mode.matrix"),
        exact: true,
      });
      await expect(active).toHaveAttribute("aria-pressed", "true");
      const normalPath = test.info().outputPath(`accessibility-${locale}-standard.png`);
      await page.screenshot({ path: normalPath, animations: "disabled", caret: "hide" });
      await test.info().attach(`accessibility-${locale}-standard.png`, {
        path: normalPath,
        contentType: "image/png",
      });
      await page.emulateMedia({ forcedColors: "active" });
      await active.focus();
      await expect(active).toBeFocused();
      await expect(active).toHaveCSS("outline-style", "solid");
      await expect(active).toHaveCSS("outline-width", "2px");
      await expect(active).toHaveCSS("outline-offset", "-3px");
      const audience = page.getByRole("group", { name: tr("shell.mode.label"), exact: true });
      const audienceChoice = audience.getByRole("button", { pressed: true });
      await expect(audienceChoice).toHaveCSS("outline-style", "solid");
      await expect(audienceChoice).toHaveCSS("outline-width", "2px");
      await expect(audienceChoice).toHaveCSS("outline-offset", "-3px");

      const forcedPath = test.info().outputPath(`accessibility-${locale}-forced.png`);
      await page.screenshot({ path: forcedPath, animations: "disabled", caret: "hide" });
      await test.info().attach(`accessibility-${locale}-forced.png`, {
        path: forcedPath,
        contentType: "image/png",
      });
      await page.emulateMedia({ forcedColors: "none" });
      await page.goto("/r/main/e/element%3Aerp");
      const term = page
        .locator("dt")
        .filter({ hasText: new RegExp(`^${tr("explore.element.fact.interfaces")}$`) });
      const link = term
        .locator("xpath=following-sibling::dd[1]")
        .getByRole("link", { name: "Kundenkontaktdaten", exact: true });
      await expect(link).toHaveAttribute("href", "/r/main/e/interface%3Acrm_erp_kunde");
      await link.focus();
      await expect(link).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/r\/main\/e\/interface(%3A|:)crm_erp_kunde$/);
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Kundenkontaktdaten");
    });

    test("admin prose links are underlined and audit links have 24px targets", async ({ page }) => {
      const tr = locale === "de" ? t : tEn;
      await signIn(page, "admin", "/admin/role-assignments");
      const noteLink = page
        .locator('[role="note"]')
        .getByRole("link", { name: tr("admin.tabs.apiTokens"), exact: true });
      await expect(noteLink).toBeVisible();
      await expect(noteLink).toHaveCSS("text-decoration-line", "underline");
      await page.goto("/admin/audit");
      const links = page.getByRole("table").getByRole("link");
      await expect(links.first()).toBeVisible();
      for (const link of await links.all()) {
        const box = await link.boundingBox();
        expect(box).not.toBeNull();
        expect(box?.height).toBeGreaterThanOrEqual(24);
        expect(box?.width).toBeGreaterThanOrEqual(24);
      }
      await page.goto("/help/operate/accessibility");
      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Accessibility statement");
      await expect(
        // The sentence follows the bold "Drawing a process needs a pointer." in the same item.
        page.getByText(
          "Creating and arranging the shapes of a BPMN drawing cannot be done with the keyboard alone.",
        ),
      ).toBeVisible();
      await expect(page.locator("#root")).toHaveCount(0);
    });

    test("the actual modeler SVG is named and Tab leaves its keyboard target", async ({ page }) => {
      const tr = locale === "de" ? t : tEn;
      await signIn(page, "expert", "/r/main/process/o2c/edit");
      await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName(
        /·\s*process:o2c$/,
      );
      const svg = page.locator(".c4v-bpmn-modeler .djs-container > svg");
      await expect(svg).toHaveAttribute("role", "group");
      await expect(svg).toHaveAttribute("aria-label", /.+/);
      const description = await svg.getAttribute("aria-describedby");
      expect(description).toBeTruthy();
      await expect(page.getByText(tr("bpmn.keyboardHint"), { exact: true })).toHaveAttribute(
        "id",
        description ?? "",
      );
      await svg.focus();
      await expect(svg).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(svg).not.toBeFocused();
      await expect(page.locator(".c4v-bpmn-modeler .bjs-powered-by")).toBeVisible();
      await page.goto("/r/main/process/o2c");
      await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName(
        "Order-to-Cash · process:o2c",
      );
    });
  });
}
