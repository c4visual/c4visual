// The help is the documentation site (apps/docs) that the image serves under /help: the account
// menu and the page help open it in the reader's language and the app's theme, under the server's
// Content-Security-Policy, which allows only VitePress's own inline scripts by hash.
import { OIDC_USERS, signIn } from "./support/oidc";
import { expect, guardPage, test } from "./support/test";
import { t, tEn } from "./support/texts";

for (const locale of ["de", "en"] as const) {
  test.describe(`help in ${locale}`, () => {
    test.use({ locale, colorScheme: "light", storageState: { cookies: [], origins: [] } });
    test(`the account and page help open the shipped documentation site (${locale})`, async ({
      page,
    }) => {
      const tr = locale === "de" ? t : tEn;
      const prefix = locale === "de" ? "/help/de/" : "/help/";
      await signIn(page, "viewer");
      // The app's own theme choice carries over to the help on the same origin.
      await page.getByRole("button", { name: tr("shell.theme.dark"), exact: true }).click();
      await page
        .getByRole("button", {
          name: tr("shell.account.signedInAs", { name: OIDC_USERS.viewer.name }),
          exact: true,
        })
        .click();
      const [reader] = await Promise.all([
        page.waitForEvent("popup"),
        page.getByRole("menuitem", { name: tr("shell.help.label"), exact: true }).click(),
      ]);
      const check = await guardPage(reader);
      try {
        await expect(reader).toHaveURL(new RegExp(`${prefix}use/read-the-architecture$`));
        await expect(reader.locator("html")).toHaveAttribute("lang", locale);
        await expect(reader.locator("html")).toHaveClass(/\bdark\b/);
        await expect(reader.getByRole("heading", { level: 1 })).toHaveText(
          locale === "de" ? "Die Unternehmensarchitektur lesen" : "Read the company architecture",
        );
        await expect(reader.locator("#root")).toHaveCount(0);
        await reader.evaluate(() => document.fonts.ready);
        const image = reader.locator(`img[src*="process-journey-${locale}"]`);
        await image.scrollIntoViewIfNeeded();
        await expect
          .poll(() =>
            image.evaluate(
              (node) => node instanceof HTMLImageElement && node.complete && node.naturalWidth > 0,
            ),
          )
          .toBe(true);
        // Follow the sidebar to the common questions through real navigation.
        await reader
          .locator(".VPSidebar")
          .getByRole("link", { name: locale === "de" ? "Häufige Fragen" : "Common questions" })
          .click();
        await expect(reader).toHaveURL(new RegExp(`${prefix}use/faq$`));
        await expect(reader.getByRole("heading", { level: 1 })).toBeVisible();
        await reader.goto(`${prefix}use/read-the-architecture`);
        await reader.evaluate(() => document.fonts.ready);
        const screenshot = test.info().outputPath(`help-${locale}.png`);
        await reader.screenshot({ path: screenshot, animations: "disabled", caret: "hide" });
        await test
          .info()
          .attach(`help-${locale}.png`, { path: screenshot, contentType: "image/png" });
        check();
      } finally {
        await reader.close();
      }
      const context = page.getByRole("link", { name: tr("shell.help.section"), exact: true });
      const [section] = await Promise.all([page.waitForEvent("popup"), context.click()]);
      try {
        await expect(section).toHaveURL(
          new RegExp(
            `${prefix}use/read-the-architecture#${locale === "de" ? "mit-der-unternehmenslandschaft-beginnen" : "start-with-the-company-landscape"}$`,
          ),
        );
        await expect(section.locator(":target")).toHaveText(
          locale === "de"
            ? "Mit der Unternehmenslandschaft beginnen"
            : "Start with the company landscape",
        );
      } finally {
        await section.close();
      }
    });
  });
}
