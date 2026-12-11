// Real Chromium/ordinary OIDC shell, with ONLY the invitation DTO transport mocked.
// This proves browser UI/keyboard/layout, not a server authorization or participant-chat flow.
// Actual authorization is covered by server interview-invitations.test.ts. No model calls.
import type { InterviewInvitation } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import {
  INTERVIEW_NOTICE as NOTICE,
  INTERVIEW_STARTED as STARTED,
} from "../test/interview-fixtures";
import { signIn } from "./support/oidc";
import { expect, test } from "./support/test";
import { t, tEn } from "./support/texts";

test.use({ storageState: { cookies: [], origins: [] } });
const uuid = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const expiry = "2026-11-22T12:00:00.000Z";
const activity = "2026-11-08T10:45:00.000Z";
const row = (n: number, userId = uuid(1)): InterviewInvitation => ({
  id: uuid(n),
  userId,
  department: "org:vertrieb",
  status: "invited",
  invitedBy: uuid(99),
  createdAt: "2026-11-08T12:00:00.000Z",
  updatedAt: "2026-11-08T12:00:00.000Z",
  expiresAt: expiry,
  lastParticipantActivityAt: null,
});
async function fixture(page: Page, locale: "de" | "en") {
  let rows: InterviewInvitation[] = [
    { ...row(10), status: "active", lastParticipantActivityAt: activity },
  ];
  const writes: unknown[] = [];
  let denyCreate: "conflict" | "forbidden" | null = null;
  await page.addInitScript((value) => localStorage.setItem("c4v.locale", value), locale);
  await page.route("**/api/v1/identity", async (route) => {
    const response = await route.fetch();
    if (response.status() !== 200) return route.fulfill({ response });
    return route.fulfill({ response, json: { ...(await response.json()), aiAvailable: true } });
  });
  await page.route("**/api/v1/interview-invitations**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/users"))
      return route.fulfill({
        json: {
          users: [
            { id: uuid(1), displayName: "Anna Weber", login: "anna.weber@example.com" },
            { id: uuid(2), displayName: null, login: "lager" },
            { id: uuid(3), displayName: null, login: null },
          ],
          nextCursor: null,
        },
      });
    if (request.method() === "GET")
      return route.fulfill({ json: { items: rows, nextCursor: null } });
    const body = request.postDataJSON() as { userId: string; department: `org:${string}` };
    writes.push(body);
    if (denyCreate)
      return route.fulfill({
        status: denyCreate === "forbidden" ? 403 : 409,
        json: { code: denyCreate, message: "PRIVATE_BACKEND_MESSAGE" },
      });
    const invitation = { ...row(11, body.userId), department: body.department };
    rows = [...rows, invitation];
    return route.fulfill({ status: 201, json: { invitation, otherOpenInterviews: 1 } });
  });
  await page.route("**/api/v1/interviews**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/cancel")) {
      writes.push({ cancel: path });
      const id = path.split("/").at(-2);
      const invitation = rows.find((item) => item.id === id);
      if (!invitation)
        return route.fulfill({ status: 404, json: { code: "not_found", message: "gone" } });
      const cancelled = { ...invitation, status: "cancelled" as const };
      rows = rows.map((item) => (item.id === id ? cancelled : item));
      return route.fulfill({ json: cancelled });
    }
    if (path === `/api/v1/interviews/${uuid(20)}/participation`)
      return route.fulfill({ json: { ...row(20), status: "paused", departmentName: "Vertrieb" } });
    if (path === `/api/v1/interviews/${uuid(20)}`)
      return route.fulfill({
        json: {
          invitation: { ...row(20), status: "paused" },
          session: STARTED,
          aiAvailable: true,
          dataNotice: NOTICE,
        },
      });
    if (route.request().method() === "GET")
      return route.fulfill({ json: { items: [], nextCursor: null } });
    writes.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        invitation: { ...row(20), status: "paused" },
        created: false,
        otherOpenInterviews: 2,
      },
    });
  });
  return {
    writes,
    deny: (code: "conflict" | "forbidden" = "conflict") => {
      denyCreate = code;
    },
    allow: () => {
      denyCreate = null;
    },
  };
}
for (const locale of ["de", "en"] as const)
  for (const scheme of ["light", "dark"] as const) {
    const text = locale === "de" ? t : tEn;
    test(`invitation picker, refusal and revoke work in the browser (${locale},${scheme})`, async ({
      page,
    }, info) => {
      const api = await fixture(page, locale);
      await page.emulateMedia({ colorScheme: scheme });
      await signIn(page, "expert", "/r/main/review/interviews");
      await expect(
        page.getByRole("heading", {
          name: text("interview.invitations.title"),
          exact: true,
          level: 1,
        }),
      ).toBeVisible();
      const original = page.getByRole("row").filter({ hasText: "Anna Weber" });
      await expect(original).toBeVisible();
      // A started interview's expiry follows the installation deadlines: the cell
      // reads the policy text, and only the activity cell carries a date.
      await expect(original).toContainText(text("interview.invitations.perInstallationPolicy"));
      await expect(original.locator("time")).toHaveCount(1);
      expect(
        await original
          .locator("time")
          .evaluateAll((elements) => elements.map((element) => element.getAttribute("datetime"))),
      ).toEqual([activity]);
      await expect(original.locator('time[datetime="2026-11-08T12:00:00.000Z"]')).toHaveCount(0);
      const opener = page.getByRole("button", {
        name: text("interview.invitations.invite"),
        exact: true,
      });
      await opener.click();
      const initialDialog = page.getByRole("dialog", {
        name: text("interview.invitations.inviteTitle"),
        exact: true,
      });
      // The dialog opens on its first control: the chosen „Einladen über“ option, Known account
      // (ADR-0017, 2026-12-10: an email address is the other option).
      const initialPerson = initialDialog.getByRole("radio", {
        name: text("interview.invitations.byAccount"),
        exact: true,
      });
      await expect(initialPerson).toBeChecked();
      await expect(initialPerson).toBeFocused();
      // main's department choices may still be loading: a disabled submit is correctly
      // skipped by Tab. Prove the wrap only after the actual final control is enabled.
      await expect(
        initialDialog.getByRole("button", {
          name: text("interview.invitations.invite"),
          exact: true,
        }),
      ).toBeEnabled();
      await page.keyboard.press("Shift+Tab");
      await expect(
        initialDialog.getByRole("button", {
          name: text("interview.invitations.invite"),
          exact: true,
        }),
      ).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(initialPerson).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(initialDialog).toBeHidden();
      await expect(opener).toBeFocused();
      await opener.click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: text("interview.invitations.back"), exact: true })
        .click();
      await expect(opener).toBeFocused();
      await opener.click();
      const dialog = page.getByRole("dialog", {
        name: text("interview.invitations.inviteTitle"),
        exact: true,
      });
      await dialog
        .getByRole("combobox", { name: text("interview.invitations.person"), exact: true })
        .selectOption(uuid(2));
      await dialog
        .getByRole("combobox", { name: text("interview.invitations.department"), exact: true })
        .selectOption("org:vertrieb");
      const options = await dialog
        .getByRole("combobox", { name: text("interview.invitations.person"), exact: true })
        .getByRole("option")
        .allTextContents();
      // Name and login, never an account id (2026-11-17).
      expect(options.slice(1)).toEqual([
        "Anna Weber · anna.weber@example.com",
        "lager",
        text("interview.invitations.unnamedAccount"),
      ]);
      expect(options.some((label) => label.includes(uuid(2)) || label.includes(uuid(3)))).toBe(
        false,
      );
      api.deny();
      const send = dialog.getByRole("button", {
        name: text("interview.invitations.invite"),
        exact: true,
      });
      await send.focus();
      await page.keyboard.press("Enter");
      await expect(dialog.getByRole("alert")).toContainText(
        text("interview.invitations.error.conflict"),
      );
      await expect(dialog).not.toContainText("PRIVATE_BACKEND_MESSAGE");
      await expect(
        dialog.getByRole("combobox", { name: text("interview.invitations.person"), exact: true }),
      ).toHaveValue(uuid(2));
      await page.screenshot({
        path: info.outputPath(`invitation-refusal-${locale}-${scheme}.png`),
        fullPage: true,
      });
      api.allow();
      await dialog
        .getByRole("combobox", { name: text("interview.invitations.person"), exact: true })
        .selectOption(uuid(3));
      await send.focus();
      await page.keyboard.press("Enter");
      await expect(dialog).toBeHidden();
      await expect(
        page.getByText(text("interview.invitations.otherOpen", { count: 1 }), { exact: false }),
      ).toBeVisible();
      const invited = page
        .getByRole("row")
        .filter({ hasText: text("interview.invitations.unnamedAccount") });
      // An invited row keeps the invitation's own expiry date.
      await expect(invited.locator(`time[datetime="${expiry}"]`)).toHaveCount(1);
      await expect(invited).not.toContainText(text("interview.invitations.perInstallationPolicy"));
      const revokeOpener = invited.getByRole("button", {
        name: text("interview.invitations.revoke"),
        exact: true,
      });
      await revokeOpener.click();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(revokeOpener).toBeFocused();
      await revokeOpener.click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: text("interview.invitations.back"), exact: true })
        .click();
      await expect(revokeOpener).toBeFocused();
      await revokeOpener.click();
      const revoke = page.getByRole("dialog", {
        name: text("interview.invitations.revokeTitle"),
        exact: true,
      });
      await revoke
        .getByRole("button", { name: text("interview.invitations.revoke"), exact: true })
        .click();
      await expect(revoke).toBeHidden();
      await expect(invited).toContainText(text("interview.status.cancelled"));
      // An ended interview has no running deadline: its expiry cell says so in words.
      await expect(invited).toContainText(text("interview.invitations.notApplicable"));
      await expect(invited.locator("time")).toHaveCount(0);
      await expect(
        page.getByRole("columnheader", {
          name: text("interview.invitations.activity"),
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("columnheader", {
          name: text("interview.invitations.updated"),
          exact: true,
        }),
      ).toHaveCount(0);
      expect(api.writes).toHaveLength(3);
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(
        page.getByRole("heading", {
          name: text("interview.invitations.title"),
          exact: true,
          level: 1,
        }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      ).toBe(true);
      await page.screenshot({
        path: info.outputPath(`invitations-narrow-${locale}-${scheme}.png`),
        fullPage: true,
      });
    });
  }
test("real role guards hide invitation management for a KeyUser; own start remains scoped transport only", async ({
  page,
}) => {
  const api = await fixture(page, "en");
  await signIn(page, "keyuser-vertrieb", "/r/main/review/interviews");
  await expect(
    page.getByText(tEn("interview.invitations.onlyExperts"), { exact: true }),
  ).toBeVisible();
  expect(api.writes).toEqual([]);
  await page.goto("/r/main/my-area?department=org:vertrieb");
  await page.getByRole("button", { name: tEn("interview.start.action"), exact: true }).click();
  await expect(page.getByText(tEn("interview.start.existing"), { exact: false })).toBeVisible();
  await expect(page).toHaveURL(/\/r\/main\/my-area/);
  // One action per state: the paused interview continues; no second start (2026-11-17).
  await expect(
    page.getByRole("button", { name: tEn("interview.start.action"), exact: true }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: tEn("interview.next.resume"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/interviews/${uuid(20)}$`));
  await expect(
    page.getByText(tEn("interview.participant.readonly"), { exact: true }),
  ).toBeVisible();
  expect(api.writes).toEqual([{ department: "org:vertrieb" }]);
});

test("a mutation 403 withdraws cached management rows and the open picker in the real browser", async ({
  page,
}) => {
  const api = await fixture(page, "en");
  await signIn(page, "expert", "/r/main/review/interviews");
  await expect(page.getByRole("row").filter({ hasText: "Anna Weber" })).toBeVisible();
  await page
    .getByRole("button", { name: tEn("interview.invitations.invite"), exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("combobox", { name: tEn("interview.invitations.person"), exact: true })
    .selectOption(uuid(2));
  await dialog
    .getByRole("combobox", { name: tEn("interview.invitations.department"), exact: true })
    .selectOption("org:vertrieb");
  api.deny("forbidden");
  const refreshedSession = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/v1/identity") && response.request().method() === "GET",
  );
  await dialog
    .getByRole("button", { name: tEn("interview.invitations.invite"), exact: true })
    .click();
  await refreshedSession;
  await expect(
    page.getByText(tEn("interview.invitations.onlyExperts"), { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: tEn("interview.invitations.invite"), exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("PRIVATE_BACKEND_MESSAGE")).toHaveCount(0);
});
