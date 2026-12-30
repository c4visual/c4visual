// The README's screenshots of a change proposal: a Key user of Vertrieb fills a guided
// form in My area and sends it, and an Expert opens its review page. Part of the Playwright
// project `guides`, last (one worker, files in alphabetical order): the proposal it sends stays
// open, and the other screenshots of the stack must not show it (readme-screenshots.spec.ts).
// Compared and retained as those are (`shootReadme`).

import type { LocalAccountsResponse, ProposalDetail } from "@c4visual/api-contract";
import type { Browser, Page } from "@playwright/test";
import {
  fixCommitIds,
  fixCommittedAt,
  growWindowTo,
  README_STATE,
  shootReadme,
  showMode,
  signInLocalAdmin,
} from "../support/guides";
import { waitingAnswered } from "../support/my-area";
import { expect, guardPage, test } from "../support/test";
import { tEn as tr } from "../support/texts";

/**
 * The Key user of Vertrieb, a local account the admin creates (ADR-0038): the quick start's
 * `vertrieb` login, Julia Schneider (compose.quickstart.yaml, scripts/demo-seed.mjs), so the
 * README's pictures show the people its quick start names.
 */
const KEY_USER = {
  username: "vertrieb",
  displayName: "Julia Schneider",
  password: "screenshots of the demo company",
} as const;

/**
 * The width of the Key user's window, a full-screen window on a 2560px (QHD) monitor: My area's
 * content grid (two columns) and the rail with the open form stand side by side,
 * and the window grows to the end of [data-my-area].
 */
const FORM_WIDTH = 2560;

/** How long ago the proposal was sent when the Expert opens it. */
const AGE = 20 * 60_000;

/** The title of the Key user's proposal. */
const TITLE = "Vertrieb: quotes are calculated in Excel";

/**
 * Creates the Key user with the admin's session (or, on a stack where they exist already, gives
 * them a new one-time password) and signs them in on `page` with their own password ("Neues
 * Passwort festlegen", `POST /api/v1/auth/login/password`).
 */
async function signInKeyUser(browser: Browser, page: Page) {
  const admin = await browser.newContext({ storageState: README_STATE });
  let oneTime: string;
  try {
    const created = await admin.request.post("/api/v1/admin/local-accounts", {
      data: {
        username: KEY_USER.username,
        displayName: KEY_USER.displayName,
        role: "keyuser",
        department: "vertrieb",
      },
    });
    if (created.status() === 409) {
      const list = (await (
        await admin.request.get("/api/v1/admin/local-accounts")
      ).json()) as LocalAccountsResponse;
      const account = list.accounts.find((entry) => entry.username === KEY_USER.username);
      if (account === undefined) throw new Error("the Key user's name is taken");
      const reset = await admin.request.post(`/api/v1/admin/local-accounts/${account.id}/password`);
      expect(reset.status()).toBe(200);
      oneTime = ((await reset.json()) as { password: string }).password;
    } else {
      expect(created.status()).toBe(201);
      oneTime = ((await created.json()) as { password: string }).password;
    }
  } finally {
    await admin.close();
  }
  const login = await page.request.post("/api/v1/auth/login/password", {
    data: { username: KEY_USER.username, password: oneTime, newPassword: KEY_USER.password },
  });
  expect(login.status()).toBe(200);
}

test.use({ locale: "en", colorScheme: "light", storageState: README_STATE });

test.beforeAll(async ({ browser }) => {
  await signInLocalAdmin(browser, "en", README_STATE);
});

test("a Key user's guided form in My area, then its review page as an Expert sees it", async ({
  browser,
  page,
}) => {
  let proposal = 0;

  await test.step("the Key user fills the form and sends it", async () => {
    // The Key user's own browser; its window grows below to the end of the form.
    const context = await browser.newContext({
      locale: "en",
      colorScheme: "light",
      viewport: { width: FORM_WIDTH, height: 900 },
      storageState: { cookies: [], origins: [] },
    });
    try {
      const keyUser = await context.newPage();
      const check = await guardPage(keyUser);
      await signInKeyUser(browser, keyUser);
      await fixCommittedAt(keyUser);
      // A Key user's start: their department in Key user mode.
      await keyUser.goto("/r/main/my-area");
      await expect(keyUser.getByRole("heading", { level: 1 })).toContainText("Vertrieb");
      await keyUser
        .getByRole("button", { name: tr("edit.panel.open"), exact: true })
        .first()
        .click();
      const panel = keyUser.getByRole("region", { name: tr("edit.panel.title"), exact: true });
      await panel
        .getByRole("textbox", { name: tr("edit.forms.localTool.name"), exact: true })
        .fill("Angebotskalkulation.xlsx");
      await panel
        .getByRole("combobox", { name: tr("edit.forms.localTool.kind"), exact: true })
        .selectOption("spreadsheet");
      await panel
        .getByRole("combobox", { name: tr("edit.forms.localTool.user"), exact: true })
        .selectOption("role:vertrieb.innendienst");
      await panel
        .getByRole("textbox", { name: tr("edit.proposal.title"), exact: true })
        .fill(TITLE);
      const send = panel.getByRole("button", { name: tr("edit.submit.propose"), exact: true });
      await expect(send).toBeEnabled();
      // The page from its top, as the other pictures show it: the top bar with Key user mode, the
      // navigation and the department, down to the end of its cards, the form with its preview at
      // the top of the rail beside them. The window grows to the end of the
      // content and the rail, never a scrolled page; no caret or focus ring in the title the form
      // suggested.
      await waitingAnswered(keyUser, tr);
      await growWindowTo(keyUser, keyUser.locator("[data-my-area]"));
      await fixCommitIds(keyUser);
      await shootReadme(keyUser, "my-area-form");

      await send.click();
      const open = panel.getByRole("link", { name: tr("edit.panel.openProposal"), exact: true });
      const match = /\/r\/main\/review\/proposals\/(\d+)$/.exec(
        (await open.getAttribute("href")) ?? "",
      );
      if (match?.[1] === undefined) throw new Error("the sent note links to no proposal");
      proposal = Number(match[1]);
      check();
      // The sent proposal refetches the refs: a fixed answer still pending when the window
      // closes is dropped, not reported.
      await keyUser.unrouteAll({ behavior: "ignoreErrors" });
    } finally {
      await context.close();
    }
  });

  await test.step("an Expert opens its review page", async () => {
    await fixCommittedAt(page);
    await showMode(page, "expert");
    // The page names the proposal's age: the browser's clock stands 20 minutes after its
    // creation ("created 20 min ago", not "just now").
    const answer = await page.request.get(`/api/v1/proposals/${proposal}`);
    expect(answer.status()).toBe(200);
    const detail = (await answer.json()) as ProposalDetail;
    await page.clock.setFixedTime(new Date(Date.parse(detail.createdAt) + AGE));
    await page.goto(`/r/main/review/proposals/${proposal}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(TITLE);
    // The merge check and the compared commit come with the review's own answer: the commit ids
    // are replaced once both are drawn.
    await expect(
      page.getByText(tr("proposals.review.merge.noConflicts"), { exact: true }),
    ).toBeVisible();
    const merged = tr("proposals.review.changes.compared.merge", { target: "", from: "" })
      .split("</commit>")
      .at(-1)
      ?.trim();
    if (!merged) throw new Error("no text after the compared commit");
    await expect(page.getByText(merged)).toBeVisible();
    await expect(page.locator('[data-code="C4V-LOC-001"]').first()).toBeVisible();
    await fixCommitIds(page);
    await shootReadme(page, "proposal-review");
  });
});
