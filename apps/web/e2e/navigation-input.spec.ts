import { devices } from "@playwright/test";
import { ADMIN_STATE, BASE_URL } from "./support/env";
import { expect, test } from "./support/test";
import { t } from "./support/texts";

for (const mode of ["mouse", "iPad (gen 7)", "iPhone 13"] as const) {
  test.describe(mode, () => {
    test.use({
      storageState: ADMIN_STATE,
      ...(mode !== "mouse" && {
        userAgent: devices[mode].userAgent,
        deviceScaleFactor: devices[mode].deviceScaleFactor,
        isMobile: true,
        hasTouch: true,
      }),
      viewport: mode === "iPhone 13" ? { width: 390, height: 660 } : { width: 768, height: 900 },
    });
    test("a single activation of a navigation link closes the sheet and opens its page", async ({
      page,
    }) => {
      // Route a non-loopback HTTP origin back to the local compose fixture.
      // This exercises the browser's insecure-context rules without exposing the fixture to the LAN.
      const origin = "http://c4visual.test";
      const reviewData = Promise.withResolvers<void>();
      let reviewRequested = false;
      await page.route(`${origin}/**`, async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/v1/proposals") {
          reviewRequested = true;
          await reviewData.promise;
        }
        const response = await route.fetch({
          url: new URL(url.pathname + url.search, BASE_URL).href,
        });
        await route.fulfill({ response });
      });
      await page.goto(`${origin}/r/main/landscape`);
      expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
      const opener = page.getByRole("button", { name: t("shell.nav.open") });
      const sheet = page.getByRole("dialog", { name: t("shell.nav.label") });
      const activate = (item: typeof opener) => (mode === "mouse" ? item.click() : item.tap());
      try {
        for (const section of ["process", "review", "landscape", "landscape"]) {
          await activate(opener);
          const link = sheet.locator(`a[href="/r/main/${section}"]`);
          await link.scrollIntoViewIfNeeded();
          const center = await link.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const x = box.x + box.width / 2;
            const y = box.y + box.height / 2;
            return { x, y, receivesInput: el.contains(document.elementFromPoint(x, y)) };
          });
          expect(center.receivesInput).toBe(true);
          if (mode === "mouse") await page.mouse.click(center.x, center.y);
          else await page.touchscreen.tap(center.x, center.y);
          await expect(page).toHaveURL(new RegExp(`/r/main/${section}$`));
          await expect(sheet).toBeHidden();
          if (section === "review") {
            await expect.poll(() => reviewRequested).toBe(true);
            reviewData.resolve();
          }
        }
      } finally {
        reviewData.resolve();
      }
      await activate(opener);
      const size = await sheet.evaluate((el) => ({
        left: el.getBoundingClientRect().left,
        height: el.getBoundingClientRect().height,
        viewport: window.innerHeight,
      }));
      expect(size.left).toBe(0);
      expect(size.height).toBeCloseTo(size.viewport, 0);
    });
  });
}
