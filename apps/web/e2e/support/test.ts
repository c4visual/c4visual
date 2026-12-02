/**
 * Playwright's `test` with three additions: a page that throws (an uncaught error or unhandled
 * rejection) fails the test, even when the screen still looks right, and so does a page that
 * breaks the server's Content-Security-Policy. Chromium prints most violations as console
 * errors naming the policy; a caught one (e.g. a `new Function` probe) only fires the
 * `securitypolicyviolation` event, which an init script turns into such a console line. And the
 * page's routes are detached when the test ends, so a handler still at work then cannot fail it
 * (`releaseRoutes`).
 */
import { test as base, expect, type Page } from "@playwright/test";

const CSP_VIOLATION = /Content Security Policy/;

/** Runs in the page before its scripts (Playwright's init scripts are exempt from the CSP). */
function reportViolations() {
  document.addEventListener("securitypolicyviolation", (event) => {
    console.error(
      `Content Security Policy violation: ${event.effectiveDirective} blocked ${event.blockedURI} at ${event.sourceFile}:${event.lineNumber}`,
    );
  });
}

/**
 * Watches `page` for uncaught errors and CSP violations from now on; the returned check fails the
 * test if there were any. The `page` fixture of `test` runs it; a spec that opens a page of its
 * own (a second browser context) runs it on that page too.
 */
export async function guardPage(page: Page): Promise<() => void> {
  const errors: string[] = [];
  const violations: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  page.on("console", (message) => {
    if (CSP_VIOLATION.test(message.text())) violations.push(message.text());
  });
  await page.addInitScript(reportViolations);
  return () => {
    expect(errors, "uncaught errors in the page").toEqual([]);
    expect(violations, "Content-Security-Policy violations").toEqual([]);
  };
}

/**
 * Detaches every `page.route` handler of `page` and ignores what a handler still at work throws
 * from now on. A test ends when its last assertion holds, not when the page is idle: a request
 * the page sent late (a second session reload, a refetch) may still be inside its handler,
 * between `route.fetch()` and reading that answer's body. Closing the context disposes the
 * answer, the handler throws "Response has been disposed", and that failed a test whose
 * assertions all held. Not `behavior: "wait"`: a handler that holds its request on
 * purpose would never let the test end.
 *
 * The `page` fixture of `test` runs it; a spec whose own page (a second browser context) keeps
 * such a handler to the end runs it before closing that context.
 */
export async function releaseRoutes(page: Page): Promise<void> {
  if (!page.isClosed()) await page.unrouteAll({ behavior: "ignoreErrors" });
}

export const test = base.extend({
  page: async ({ page }, use) => {
    const check = await guardPage(page);
    await use(page);
    try {
      check();
    } finally {
      await releaseRoutes(page);
    }
  },
});

export { expect };
