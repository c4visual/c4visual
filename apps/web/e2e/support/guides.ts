/**
 * Helpers of the screenshot specs of the Playwright project `guides`: the guides'
 * screenshots (`e2e/guides/guide-screenshots.spec.ts`) and the README's
 * (`e2e/guides/readme-screenshots.spec.ts`, `e2e/guides/readme-sent-proposal.spec.ts`), all of the
 * demo company that the project `demo` loaded on the same stack.
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  Audience,
  KnowledgeSearchResponse,
  KnowledgeSourcesResponse,
  RefInfo,
} from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import type { Browser, Locator, Page } from "@playwright/test";
import { adminCredentials } from "./env";
import { expect, guardPage, test } from "./test";
import { t, tEn } from "./texts";

/**
 * The demo's commits carry the time it was loaded, which the landscape names („As-is as of …“):
 * the screenshots show this fixed time instead, or they would differ every day.
 */
export const COMMITTED_AT = "2026-11-13T09:00:00.000Z";

/** A React Flow node by its view-graph id (the element key for element nodes). */
export const NODE = (id: string) => `.react-flow__node[data-id="${id}"]`;

/** Answers `GET /api/v1/refs` with every ref committed at `COMMITTED_AT`. */
export async function fixCommittedAt(page: Page) {
  await page.route(
    (url) => url.pathname === "/api/v1/refs",
    async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { refs: RefInfo[] };
      const refs = body.refs.map((ref) => ({ ...ref, committedAt: COMMITTED_AT }));
      await route.fulfill({ response, json: { ...body, refs } });
    },
  );
}

/** Answers the search of the knowledge base with every page and list brought in at `COMMITTED_AT`: the demo company's are from the day it was loaded. */
export async function fixReadAt(page: Page) {
  await page.route(
    (url) => url.pathname === "/api/v1/knowledge/search",
    async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as KnowledgeSearchResponse;
      const pages = body.pages.hits.map((hit) => ({ ...hit, readAt: COMMITTED_AT }));
      const tables = body.tables.hits.map((hit) => ({ ...hit, uploadedAt: COMMITTED_AT }));
      await route.fulfill({
        response,
        json: {
          ...body,
          pages: { ...body.pages, hits: pages },
          tables: { ...body.tables, hits: tables },
        },
      });
    },
  );
}

/** Answers the knowledge sources of a system as a reader gets them, brought in at `COMMITTED_AT` for the same reason: the local admin would also see who maintains them on what basis. */
export async function fixSourcesAsRead(page: Page) {
  await page.route(
    (url) => url.pathname === "/api/v1/knowledge/sources",
    async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as KnowledgeSourcesResponse;
      const sources = body.sources.map(({ details, ...source }) => ({
        ...source,
        details: details && {
          ...details,
          maintenance: null,
          live: details.live && {
            ...details.live,
            since: COMMITTED_AT,
            dictionary: details.live.dictionary && {
              ...details.live.dictionary,
              uploadedAt: COMMITTED_AT,
            },
          },
        },
      }));
      await route.fulfill({ response, json: { ...body, sources } });
    },
  );
}

/**
 * Signs the local admin in with the browser in `locale` (Management mode, the admin's default)
 * and saves the session in `state`, for the tests that `test.use` it.
 */
export async function signInLocalAdmin(browser: Browser, locale: Locale, state: string) {
  const tr = locale === "de" ? t : tEn;
  const admin = adminCredentials();
  const context = await browser.newContext({
    locale,
    colorScheme: "light",
    storageState: { cookies: [], origins: [] },
  });
  try {
    const page = await context.newPage();
    const check = await guardPage(page);
    await page.goto("/login?method=local");
    await page.getByLabel(tr("shell.signIn.local.username")).fill(admin.username);
    await page.getByLabel(tr("shell.signIn.local.password")).fill(admin.password);
    await page.getByRole("button", { name: tr("shell.signIn.local.submit"), exact: true }).click();
    await expect(page).toHaveURL(/\/r\/main\/landscape$/);
    await expect(
      page
        .getByRole("group", { name: tr("shell.mode.label") })
        .getByRole("button", { name: tr("audience.management.label"), exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    mkdirSync(dirname(state), { recursive: true });
    await context.storageState({ path: state });
    check();
  } finally {
    await context.close();
  }
}

/** The session of the local admin for the README's screenshots, signed in with an English browser. */
export const README_STATE = fileURLToPath(new URL("../.auth/guides-readme.json", import.meta.url));

/**
 * Shows the app in `audience` mode without storing it: the admin's stored mode stays Management
 * for every other screenshot on the stack (the mode follows the user on the server).
 */
export async function showMode(page: Page, audience: Audience) {
  await page.route(
    (url) => url.pathname === "/api/v1/me/preferences",
    async (route) => {
      if (route.request().method() !== "GET") {
        await route.fulfill({ json: route.request().postDataJSON() });
        return;
      }
      const response = await route.fetch();
      const stored = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...stored, audience } });
    },
  );
}

/**
 * The demo's commit ids depend on the time it was loaded, as its commit times do (`COMMITTED_AT`):
 * a screen that names one shows this stand-in instead, or it would differ on every run. It looks
 * like a real short id, not like a placeholder.
 */
export const COMMIT = "4e8b1f7";

/** Replaces every short commit id of the stack's refs on the screen with `COMMIT`. */
export async function fixCommitIds(page: Page) {
  const answer = await page.request.get("/api/v1/refs");
  expect(answer.status()).toBe(200);
  const { refs } = (await answer.json()) as { refs: RefInfo[] };
  const ids = [...new Set(refs.map((ref) => ref.commit.slice(0, 7)))];
  await page.evaluate(
    ({ ids, stand }) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        let text = node.nodeValue ?? "";
        for (const id of ids) text = text.split(id).join(stand);
        if (text !== node.nodeValue) node.nodeValue = text;
      }
    },
    { ids, stand: COMMIT },
  );
}

/**
 * Presses the fit-view control of the canvas in `diagram` (the whole graph, from the top of the
 * canvas down) and waits until React Flow's viewport stays where it is; then the page is scrolled
 * back to its top and nothing keeps the focus.
 */
export async function fitDiagram(page: Page, diagram: Locator) {
  const viewport = diagram.locator(".react-flow__viewport");
  await diagram.getByRole("button", { name: tEn("canvas.controls.fitView"), exact: true }).click();
  // The same transform three reads in a row, 250ms apart.
  let last = await viewport.getAttribute("style");
  let same = 0;
  await expect
    .poll(
      async () => {
        const now = await viewport.getAttribute("style");
        same = now === last ? same + 1 : 0;
        last = now;
        return same;
      },
      { intervals: [250] },
    )
    .toBeGreaterThanOrEqual(2);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.scrollTo(0, 0);
  });
}

/**
 * Grows the window to the end of `element` (24px below it), keeping its width, with the page at
 * its top and nothing focused: a picture from the page's top down to `element` without
 * scrolling. Again until the end stays put, since a taller window may move it: a canvas sized by
 * the window, or a rail as high as the window, which shows a little more of its content each
 * round. The rounds only stop a page that never settles.
 */
export async function growWindowTo(page: Page, element: Locator) {
  const width = page.viewportSize()?.width;
  if (width === undefined) throw new Error("the page has no viewport");
  const heights: number[] = [];
  for (let round = 0; round < 20; round++) {
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      window.scrollTo(0, 0);
    });
    const box = await element.boundingBox();
    if (box === null) throw new Error("the element is not drawn");
    const height = Math.ceil(box.y + box.height + 24);
    if (height === page.viewportSize()?.height) return;
    heights.push(height);
    await page.setViewportSize({ width, height });
  }
  throw new Error(`the element's end keeps moving: ${heights.join(", ")}`);
}

/**
 * A viewport screenshot as the README shows it, compared pixel for pixel with
 * docs/img/readme/<name>.png (`["readme", …]` under the project's `snapshotPathTemplate`):
 * no pointer over it, no caret, no animation, as the guides' `shoot`. It retains the real image
 * as `readme-<name>-actual.png`, also when it matches: a changed screen's file is copied
 * from it.
 */
export async function shootReadme(page: Page, name: string) {
  await page.mouse.move(0, 0);
  try {
    await expect(page).toHaveScreenshot(["readme", `${name}.png`], {
      animations: "disabled",
      caret: "hide",
      maxDiffPixels: 0,
    });
  } finally {
    const actual = test.info().outputPath(`readme-${name}-actual.png`);
    await page.screenshot({ path: actual, animations: "disabled", caret: "hide" });
    await test
      .info()
      .attach(`readme-${name}-actual.png`, { path: actual, contentType: "image/png" });
  }
}
