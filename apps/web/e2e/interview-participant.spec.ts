// Real OIDC roleless identity + built SPA/CSP. Lifecycle DTOs are intercepted explicitly;
// this proves browser navigation/keyboard/layout, not server ownership or provider execution.
// Real owner/lifetime/canonical-right checks live in interview-participation/proposal server tests.

import type {
  InterviewInvitation,
  InterviewSessionResponse,
  ProposalComment,
  ProposalDetail,
} from "@c4visual/api-contract";
import { InterviewDraftResponse } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { interviewReviewFixture } from "./support/interview-review";
import { signIn } from "./support/oidc";
import { expect, test } from "./support/test";
import { t, tEn } from "./support/texts";

test.use({ storageState: { cookies: [], origins: [] } });
const ID = "00000000-0000-4000-8000-000000000010";
const USER = "00000000-0000-4000-8000-000000000001";
const AT = "2026-11-08T12:00:00.000Z";
const ROW: InterviewInvitation = {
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
const NOTICE: InterviewSessionResponse["dataNotice"] = {
  version: "7",
  provider: "Anthropic",
  fields: ["answers", "pasted-notes", "department-excerpt", "catalog-summary"],
  retention: {
    invitationExpiryDays: 12,
    activeInactivityDays: 7,
    activeAbsoluteExpiryDays: 90,
    pausedInactivityDays: 30,
    pausedAbsoluteExpiryDays: 90,
    cancelledCleanupDays: 8,
    expiredCleanupDays: 9,
    abandonedCleanupDays: 10,
    closedProposalTranscriptDays: 47,
  },
};
const STARTED: NonNullable<InterviewSessionResponse["session"]> = {
  firstStartedAt: AT,
  lastParticipantActivityAt: AT,
  revision: 0,
  generation: 1,
  leaseExpiresAt: null,
  turnRunning: false,
  replanState: "ready",
  needsReconfirmation: false,
  noticeAccepted: true,
  originalBaseCommit: "a".repeat(40),
  acceptedBaseCommit: "a".repeat(40),
  candidateMainCommit: null,
  contentPrunedAt: null,
  transcript: [
    {
      id: ID,
      role: "user",
      text: "Unsere Bestellungen prüft die Einkaufsleitung.",
      createdAt: AT,
      complete: true,
    },
  ],
  summaries: [],
  openPoints: [],
  replanIssues: [],
};
const PREFIX = `/api/v1/interviews/${ID}`;
async function fixture(page: Page) {
  let row = { ...ROW };
  let saved: InterviewSessionResponse["session"] = null;
  let anotherWriter = false;
  const writes: { path: string; body: unknown }[] = [];
  await page.route("**/api/v1/interviews**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/interviews")
      return route.fulfill({ json: { items: [row], nextCursor: null } });
    if (path === `${PREFIX}/participation`) return route.fulfill({ json: row });
    if (path === PREFIX)
      return route.fulfill({
        json: { invitation: row, session: saved, aiAvailable: true, dataNotice: NOTICE },
      });
    if (path === `${PREFIX}/draft` && request.method() === "GET")
      return route.fulfill({
        json: InterviewDraftResponse.parse({
          revision: saved?.revision ?? 0,
          stale: false,
          preview: null,
          processSummaries: [],
        }),
      });
    // The writer's lease, renewed as soon as the tab writes (#421): no participant write.
    if (path === `${PREFIX}/heartbeat`) return route.fulfill({ json: { leaseExpiresAt: AT } });
    const body = request.postDataJSON();
    writes.push({ path, body });
    if (path.endsWith("/begin")) {
      row = { ...row, status: "active" };
      saved = { ...STARTED };
      return route.fulfill({
        json: { invitation: row, session: saved, aiAvailable: true, dataNotice: NOTICE },
      });
    }
    if (path.endsWith("/writer")) {
      if (anotherWriter && !body.takeover)
        return route.fulfill({ json: { writable: false, writer: null, leaseExpiresAt: AT } });
      anotherWriter = false;
      saved = { ...(saved ?? STARTED), generation: 2 };
      return route.fulfill({
        json: {
          writable: true,
          writer: { token: "a".repeat(43), generation: 2 },
          leaseExpiresAt: AT,
        },
      });
    }
    if (path.endsWith("/pause")) {
      row = { ...row, status: "paused" };
      return route.fulfill({
        json: { invitation: row, session: saved, aiAvailable: true, dataNotice: NOTICE },
      });
    }
    if (path.endsWith("/resume")) {
      row = { ...row, status: "active" };
      return route.fulfill({
        json: { invitation: row, session: saved, aiAvailable: true, dataNotice: NOTICE },
      });
    }
    return route.fallback();
  });
  return {
    writes,
    busy: () => {
      row = { ...row, status: "paused" };
      saved = { ...STARTED };
      anotherWriter = true;
    },
    expire: () => {
      row = { ...row, status: "expired" };
      saved = null;
    },
  };
}
async function overflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
}

for (const locale of ["de", "en"] as const)
  for (const scheme of ["light", "dark"] as const) {
    const text = locale === "de" ? t : tEn;
    test(`roleless consent, begin, pause and second-tab takeover (${locale},${scheme})`, async ({
      page,
    }, info) => {
      await page.addInitScript((value) => localStorage.setItem("c4v.locale", value), locale);
      await page.emulateMedia({ colorScheme: scheme });
      const api = await fixture(page);
      await signIn(page, "invitee", `/interviews/${ID}`);
      await expect(
        page.getByRole("heading", { name: "Vertrieb", level: 1, exact: true }),
      ).toBeVisible();
      await expect(page.getByRole("navigation")).toHaveCount(0);
      await expect(
        page.getByText(text("interview.participant.notice"), { exact: true }),
      ).toBeVisible();
      expect(api.writes).toEqual([]);
      await overflow(page);
      await page.screenshot({
        path: info.outputPath(`notice-${locale}-${scheme}.png`),
        fullPage: true,
      });
      // The explicit consent (ADR-0017, 2026-11-17) enables "Interview beginnen".
      await page
        .getByRole("checkbox", { name: text("interview.participant.consent"), exact: true })
        .check();
      await page
        .getByRole("button", { name: text("interview.participant.begin"), exact: true })
        .click();
      await expect(
        page.getByText(STARTED.transcript[0]?.text ?? "", { exact: true }),
      ).toBeVisible();
      expect(api.writes[0]).toEqual({ path: `${PREFIX}/begin`, body: { noticeVersion: "7" } });
      await page
        .getByRole("button", { name: text("interview.participant.pause"), exact: true })
        .click();
      await expect(page).toHaveURL(/\/interviews$/);
      api.busy();
      await page.getByRole("link", { name: text("interview.next.resume"), exact: true }).click();
      await page
        .getByRole("button", { name: text("interview.participant.continue"), exact: true })
        .click();
      const opener = page.getByRole("button", {
        name: text("interview.participant.takeover"),
        exact: true,
      });
      await opener.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
      await opener.click();
      await page.screenshot({
        path: info.outputPath(`takeover-${locale}-${scheme}.png`),
        fullPage: true,
      });
      await dialog
        .getByRole("button", { name: text("interview.participant.takeover"), exact: true })
        .click();
      await expect(dialog).toBeHidden();
      await expect(
        page.getByRole("button", { name: text("interview.participant.pause"), exact: true }),
      ).toBeVisible();
      expect(api.writes.some((call) => call.path.endsWith("/resume"))).toBe(true);
      api.expire();
      await page.reload();
      await expect(
        page.getByText(text("interview.participant.ended"), { exact: true }),
      ).toBeVisible();
      await expect(page.getByText(STARTED.transcript[0]?.text ?? "", { exact: true })).toHaveCount(
        0,
      );
    });
    test(`real roleless identity has no-role guidance and no workspace access (${locale},${scheme})`, async ({
      page,
    }, info) => {
      await page.addInitScript((value) => localStorage.setItem("c4v.locale", value), locale);
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 390, height: 844 });
      const fetched: string[] = [];
      page.on("request", (request) => {
        if (request.url().includes("/api/v1/")) fetched.push(new URL(request.url()).pathname);
      });
      await signIn(page, "invitee", "/interviews");
      await expect(
        page.getByRole("heading", {
          name: text("interview.participant.title"),
          level: 1,
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByText(text("shell.noAccess.description"), { exact: true }),
      ).toBeVisible();
      await expect(page.getByText(text("shell.noAccess.title"), { exact: true })).toBeVisible();
      await expect(
        page.getByText(text("interview.participant.unavailable"), { exact: true }),
      ).toHaveCount(0);
      expect(fetched.some((path) => /^\/api\/v1\/(refs|proposals)/.test(path))).toBe(false);
      expect((await page.request.get("/api/v1/identity")).status()).toBe(200);
      expect((await page.request.get("/api/v1/session")).status()).toBe(403);
      expect((await page.request.get("/api/v1/refs/main/model")).status()).toBe(403);
      await overflow(page);
      await page.screenshot({
        path: info.outputPath(`history-narrow-${locale}-${scheme}.png`),
        fullPage: true,
      });
      await page.goto("/r/main/landscape");
      await expect(
        page.getByRole("heading", { name: text("shell.noAccess.title"), level: 1, exact: true }),
      ).toBeVisible();
      await page
        .getByRole("link", { name: text("interview.participant.title"), exact: true })
        .click();
      await expect(
        page.getByRole("heading", {
          name: text("interview.participant.title"),
          level: 1,
          exact: true,
        }),
      ).toBeVisible();
    });
  }

for (const locale of ["de", "en"] as const) {
  const text = locale === "de" ? t : tEn;
  test(`roleless scoped proposal reply and closure (${locale})`, async ({ page }, info) => {
    await page.addInitScript((value) => localStorage.setItem("c4v.locale", value), locale);
    await page.emulateMedia({ colorScheme: locale === "de" ? "light" : "dark" });
    let ended = false;
    let proposal: ProposalDetail = {
      number: 10,
      ref: "proposal/10",
      title: "Interview Vertrieb",
      status: "open",
      origin: "interview",
      target: "main",
      departments: ["org:vertrieb"],
      touchesCatalog: false,
      createdBy: { id: USER, displayName: "Anna Interview" },
      createdAt: AT,
      updatedAt: AT,
      head: "a".repeat(40),
      base: "b".repeat(40),
      stale: false,
      commentCount: 1,
      reviewState: "changes_requested",
      description: "",
      events: [],
    };
    let comments: ProposalComment[] = [
      {
        id: "q1",
        proposal: 10,
        author: { id: "expert", displayName: "Thomas Wagner" },
        body: "Welche Rolle prüft die Bestellung?",
        requestsChanges: true,
        createdAt: AT,
        editedAt: null,
        deletedAt: null,
      },
    ];
    const writes: unknown[] = [];
    await page.route(`**${PREFIX}/proposal**`, async (route) => {
      if (ended)
        return route.fulfill({ status: 403, json: { code: "forbidden", message: "unavailable" } });
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === "GET")
        return route.fulfill({ json: path.endsWith("/comments") ? { comments } : proposal });
      const body = request.postDataJSON() as { body: string };
      writes.push(body);
      const reply: ProposalComment = {
        id: "reply",
        proposal: 10,
        author: { id: USER, displayName: "Anna Interview" },
        body: body.body,
        requestsChanges: false,
        createdAt: AT,
        editedAt: null,
        deletedAt: null,
      };
      comments = [...comments, reply];
      const { reviewState: _, ...reset } = proposal;
      proposal = reset;
      return route.fulfill({ status: 201, json: reply });
    });
    // The synthetic conversation also supplies its separately authorized private projection.
    await page.route("**/api/v1/proposals/10/interview", (route) =>
      ended
        ? route.fulfill({ status: 403, json: { code: "forbidden", message: "unavailable" } })
        : route.fulfill({ json: interviewReviewFixture() }),
    );
    await signIn(page, "invitee", `/interviews/${ID}/proposal`);
    await expect(page.getByText(comments[0]?.body ?? "", { exact: true })).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(
      page.getByText(text("interview.participant.replyOnly"), { exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath(`reply-${locale}.png`), fullPage: true });
    await page
      .getByRole("textbox", { name: text("interview.participant.reply"), exact: true })
      .fill("Die Einkaufsleitung prüft.");
    await page
      .getByRole("button", { name: text("interview.participant.send"), exact: true })
      .click();
    await expect(page.getByText("Die Einkaufsleitung prüft.", { exact: true })).toBeVisible();
    expect(writes).toEqual([{ body: "Die Einkaufsleitung prüft." }]);
    ended = true;
    await page.reload();
    await expect(
      page.getByText(text("interview.participant.proposalUnavailable"), { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expect(page.getByText("Die Einkaufsleitung prüft.", { exact: true })).toHaveCount(0);
  });
}
