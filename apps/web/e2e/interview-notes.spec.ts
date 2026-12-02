// Built SPA/CSP with real OIDC roleless identity. Only interview transport DTOs are intercepted;
// this is browser/keyboard/layout proof, not provider execution or durable accounting proof.

import type {
  InterviewInvitation,
  InterviewSessionResponse,
  InterviewStreamEvent,
  InterviewTurnRequest,
} from "@c4visual/api-contract";
import { InterviewDraftResponse } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { INTERVIEW_NOTICE, INTERVIEW_STARTED } from "../test/interview-fixtures";
import { signIn } from "./support/oidc";
import { expect, test } from "./support/test";
import { t, tEn } from "./support/texts";

test.use({ storageState: { cookies: [], origins: [] } });
const ID = "00000000-0000-4000-8000-000000000010";
const USER = "00000000-0000-4000-8000-000000000001";
const AT = "2026-11-08T12:00:00.000Z";
const PREFIX = `/api/v1/interviews/${ID}`;
const NOTES = "NOTES_BROWSER_CANARY: Anna prüft Aufträge.\nOffene Ausnahme 🧭";
const frame = (event: InterviewStreamEvent) =>
  `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
async function fixture(page: Page, locale: "de" | "en", deny: boolean | "stale" = false) {
  let row: InterviewInvitation = {
    id: ID,
    userId: USER,
    department: "org:vertrieb",
    departmentName: "Vertrieb",
    status: "invited",
    invitedBy: null,
    createdAt: AT,
    updatedAt: AT,
    expiresAt: "2026-11-22T12:00:00.000Z",
    lastParticipantActivityAt: null,
  };
  let saved: InterviewSessionResponse["session"] = null;
  let denied = false;
  const requests: InterviewTurnRequest[] = [];
  const outcomes = new Map<string, Extract<InterviewStreamEvent, { type: "complete" }>>();
  const question =
    locale === "de"
      ? "Welche Ausnahme muss Anna klären?"
      : "Which exception does Anna need to clarify?";
  await page.route("**/api/v1/interviews**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/interviews")
      return route.fulfill({ json: { items: [row], nextCursor: null } });
    if (path === `${PREFIX}/participation`) return route.fulfill({ json: row });
    if (path === PREFIX && request.method() === "GET")
      return denied
        ? route.fulfill({ status: 403, json: { code: "forbidden", message: "PRIVATE_CANARY" } })
        : route.fulfill({
            json: {
              invitation: row,
              session: saved,
              dataNotice: INTERVIEW_NOTICE,
              aiAvailable: true,
            },
          });
    if (path === `${PREFIX}/draft` && request.method() === "GET")
      return denied
        ? route.fulfill({ status: 403, json: { code: "forbidden", message: "PRIVATE_CANARY" } })
        : route.fulfill({
            json: InterviewDraftResponse.parse({
              revision: saved?.revision ?? 0,
              stale: false,
              preview: null,
              processSummaries: [],
            }),
          });
    if (path.endsWith("/begin")) {
      row = { ...row, status: "active" };
      saved = { ...INTERVIEW_STARTED, transcript: [] };
      return route.fulfill({
        json: { invitation: row, session: saved, dataNotice: INTERVIEW_NOTICE, aiAvailable: true },
      });
    }
    if (path.endsWith("/writer")) {
      if (saved) saved = { ...saved, generation: 2 };
      return route.fulfill({
        json: {
          writable: true,
          writer: { token: "a".repeat(43), generation: 2 },
          leaseExpiresAt: AT,
        },
      });
    }
    if (path.endsWith("/heartbeat")) return route.fulfill({ json: { leaseExpiresAt: AT } });
    if (path.endsWith("/pause") || path.endsWith("/resume")) {
      row = { ...row, status: path.endsWith("/pause") ? "paused" : "active" };
      return route.fulfill({
        json: { invitation: row, session: saved, dataNotice: INTERVIEW_NOTICE, aiAvailable: true },
      });
    }
    if (!path.endsWith("/turn")) return route.fallback();
    const body = request.postDataJSON() as InterviewTurnRequest;
    requests.push(body);
    if (deny === "stale" && requests.length === 1) {
      if (!saved) throw new Error("Stale fixture requires Begin");
      saved = { ...saved, revision: saved.revision + 1 };
      return route.fulfill({
        status: 409,
        json: {
          code: "conflict",
          message: "Saved revision changed",
          details: { reason: "revision_changed" },
        },
      });
    }
    if (deny === true) {
      denied = true;
      return route.fulfill({ status: 403, json: { code: "forbidden", message: "PRIVATE_CANARY" } });
    }
    const prior = outcomes.get(body.requestId);
    if (prior)
      return route.fulfill({
        contentType: "text/event-stream",
        body: frame({ ...prior, sequence: 0, outcome: "duplicate" }),
      });
    if (!saved) throw new Error("Browser fixture requires Begin");
    const turnId = "00000000-0000-4000-8000-000000000020";
    const identity = { interviewId: ID, requestId: body.requestId, turnId };
    const revision = saved.revision;
    saved = {
      ...saved,
      revision: revision + 2,
      transcript: [
        ...saved.transcript,
        { id: turnId, role: "user", text: body.text ?? "", createdAt: AT, complete: true },
        {
          id: "00000000-0000-4000-8000-000000000021",
          role: "assistant",
          text: question,
          createdAt: AT,
          complete: true,
        },
      ],
    };
    outcomes.set(body.requestId, {
      ...identity,
      type: "complete",
      sequence: 2,
      revision: saved.revision,
      turnRevision: saved.revision,
      outcome: "complete",
    });
    // Deliberately lost final frame; GET already carries the accepted result. Same-ID recovery
    // returns the stored outcome without adding another transcript entry.
    return route.fulfill({
      contentType: "text/event-stream",
      body:
        frame({ ...identity, type: "started", sequence: 0, revision }) +
        frame({
          ...identity,
          type: "text",
          sequence: 1,
          revision: revision + 1,
          text: question.slice(0, 12),
        }),
    });
  });
  return { requests, question };
}
async function overflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  for (const field of await page.locator("textarea, button").all()) {
    if (!(await field.isVisible())) continue;
    const box = await field.boundingBox();
    expect(box?.x ?? 0).toBeGreaterThanOrEqual(-1);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
      (page.viewportSize()?.width ?? 1440) + 1,
    );
  }
}
for (const variant of [
  { locale: "de", theme: "light", width: 1440 },
  { locale: "en", theme: "dark", width: 1440 },
  { locale: "de", theme: "dark", width: 390 },
  { locale: "en", theme: "light", width: 390 },
] as const) {
  const { locale, theme, width } = variant;
  const text = locale === "de" ? t : tEn;
  const label = `${locale}-${theme}-${width}`;
  test(`bounded pasted notes, keyboard and same-ID recovery (${label})`, async ({ page }, info) => {
    await page.addInitScript((value) => localStorage.setItem("c4v.locale", value), locale);
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width, height: 900 });
    const api = await fixture(page, locale);
    const architecture: string[] = [];
    page.on("request", (request) => {
      if (/\/api\/v1\/(refs|proposals)/.test(new URL(request.url()).pathname))
        architecture.push(request.url());
    });
    await signIn(page, "invitee", `/interviews/${ID}`);
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expect(
      page.getByText(text("interview.dataNotice.counting"), { exact: true }),
    ).toBeVisible();
    expect(api.requests).toEqual([]);
    await overflow(page);
    await page.screenshot({ path: info.outputPath(`notice-${label}.png`), fullPage: true });
    // The explicit consent (ADR-0017, 2026-11-17) enables "Interview beginnen".
    await page
      .getByRole("checkbox", { name: text("interview.participant.consent"), exact: true })
      .check();
    await page
      .getByRole("button", { name: text("interview.participant.begin"), exact: true })
      .click();
    const field = page.getByRole("textbox", { name: text("interview.answer.label"), exact: true });
    await expect(field).toBeEditable();
    await field.focus();
    await page.keyboard.insertText(NOTES);
    expect(api.requests).toEqual([]);
    await expect(field).toHaveValue(NOTES);
    await field.fill("ä".repeat(8001));
    await expect(field).toHaveValue(NOTES);
    await expect(page.getByRole("alert")).toHaveText(text("interview.answer.limitRejected"));
    await overflow(page);
    await page.screenshot({
      path: info.outputPath(`bounded-composer-${label}.png`),
      fullPage: true,
    });
    const pause = page.getByRole("button", {
      name: text("interview.participant.pause"),
      exact: true,
    });
    await pause.click();
    const dialog = page.getByRole("dialog", {
      name: text("interview.answer.pauseTitle"),
      exact: true,
    });
    await expect(dialog).toBeVisible();
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(
        true,
      );
    }
    await overflow(page);
    await page.screenshot({ path: info.outputPath(`pause-unsent-${label}.png`), fullPage: true });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(pause).toBeFocused();
    await expect(field).toHaveValue(NOTES);
    const back = page.getByRole("link", { name: text("interview.participant.back"), exact: false });
    await back.click();
    await expect(
      page.getByRole("dialog", { name: text("interview.answer.leaveTitle"), exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(back).toBeFocused();
    await field.focus();
    await page.keyboard.press("Enter");
    await expect(field).toHaveValue(`${NOTES}\n`);
    expect(api.requests).toEqual([]);
    await page.keyboard.press("Control+Enter");
    const retry = page.getByRole("button", {
      name: text("interview.answer.tryAgain"),
      exact: true,
    });
    await expect(retry).toBeEnabled();
    await expect(field).toHaveValue(`${NOTES}\n`);
    await retry.click();
    // The running turn shows the field empty too: read the value once the turn has ended.
    await expect(page.getByRole("log")).toContainText(api.question);
    await expect(field).toBeEditable();
    await expect(field).toHaveValue("");
    expect(api.requests).toHaveLength(2);
    expect(api.requests[1]).toEqual(api.requests[0]);
    expect(architecture).toEqual([]);
    expect(
      await page.evaluate(
        (canary) => Object.values(localStorage).some((value) => value.includes(canary)),
        "NOTES_BROWSER_CANARY",
      ),
    ).toBe(false);
    await overflow(page);
    await page.screenshot({ path: info.outputPath(`recovered-${label}.png`), fullPage: true });
  });
}
test("withdrawn send removes a focused composer and private error text (en-dark-narrow)", async ({
  page,
}, info) => {
  await page.addInitScript(() => localStorage.setItem("c4v.locale", "en"));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 390, height: 900 });
  await fixture(page, "en", true);
  await signIn(page, "invitee", `/interviews/${ID}`);
  // The explicit consent (ADR-0017, 2026-11-17) enables "Interview beginnen".
  await page
    .getByRole("checkbox", { name: tEn("interview.participant.consent"), exact: true })
    .check();
  await page.getByRole("button", { name: tEn("interview.participant.begin"), exact: true }).click();
  const field = page.getByRole("textbox", { name: tEn("interview.answer.label"), exact: true });
  await expect(field).toBeEditable();
  await field.fill(NOTES);
  await page.getByRole("button", { name: tEn("interview.answer.send"), exact: true }).click();
  await expect(
    page.getByRole("heading", { name: tEn("interview.participant.accessLost"), exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("NOTES_BROWSER_CANARY");
  await expect(page.locator("body")).not.toContainText("PRIVATE_CANARY");
  expect(
    await page.evaluate(() =>
      document.activeElement?.textContent?.includes("Your access has changed"),
    ),
  ).toBe(true);
  await overflow(page);
  await page.screenshot({ path: info.outputPath("denied-en-dark-390.png"), fullPage: true });
});

test("stale notes refusal offers explicit recovery and discard focus without resending (en-dark-narrow)", async ({
  page,
}, info) => {
  await page.addInitScript(() => localStorage.setItem("c4v.locale", "en"));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 390, height: 900 });
  const api = await fixture(page, "en", "stale");
  await signIn(page, "invitee", `/interviews/${ID}`);
  // The explicit consent (ADR-0017, 2026-11-17) enables "Interview beginnen".
  await page
    .getByRole("checkbox", { name: tEn("interview.participant.consent"), exact: true })
    .check();
  await page.getByRole("button", { name: tEn("interview.participant.begin"), exact: true }).click();
  const field = page.getByRole("textbox", { name: tEn("interview.answer.label"), exact: true });
  await expect(field).toBeEditable();
  await field.fill(NOTES);
  await page.getByRole("button", { name: tEn("interview.answer.send"), exact: true }).click();
  await page
    .getByRole("button", { name: tEn("interview.participant.continue"), exact: true })
    .click();
  const different = page.getByRole("button", {
    name: tEn("interview.answer.another"),
    exact: true,
  });
  await expect(different).toBeVisible();
  await expect(
    page.getByRole("button", { name: tEn("interview.answer.tryAgain"), exact: true }),
  ).toHaveCount(0);
  await field.focus();
  await page.keyboard.press("Control+Enter");
  expect(api.requests).toHaveLength(1);
  await expect(field).toHaveValue(NOTES);
  await overflow(page);
  await page.screenshot({
    path: info.outputPath("stale-recovery-en-dark-390.png"),
    fullPage: true,
  });
  await different.click();
  const dialog = page.getByRole("dialog", {
    name: tEn("interview.answer.discardTitle"),
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Tab");
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await overflow(page);
  await page.screenshot({
    path: info.outputPath("discard-unverified-en-dark-390.png"),
    fullPage: true,
  });
  await page.keyboard.press("Escape");
  await expect(different).toBeFocused();
  await expect(field).toHaveValue(NOTES);
  await different.click();
  await dialog.getByRole("button", { name: tEn("interview.answer.discard"), exact: true }).click();
  await expect(field).toHaveValue("");
  await expect(field).toBeEditable();
  await expect(field).toBeFocused();
  expect(api.requests).toHaveLength(1);
});
