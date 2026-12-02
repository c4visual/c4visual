// Local accounts end to end (ADR-0038), a second person without a company login: the
// local admin creates a Key-User account for Vertrieb on Administration · Lokale Konten and gets
// its one-time password, shown once. The Key-User signs in with it, is asked for a new password
// before anything else ("Neues Passwort festlegen"), and sends a proposal from Mein Bereich. The
// admin reviews the proposal, which names the Key-User as its author, and declines it with a
// reason. The audit log has the account's events, never a password.
//
// Part of the Playwright project `demo` (`pnpm e2e --demo`, CI job e2e), after demo-load.spec.ts
// (one worker, files in alphabetical order): it needs the demo company's Vertrieb, and that
// stack runs with `C4V_LOCAL_ACCOUNTS=true` beside its mock IdP (scripts/e2e.mjs). The proposal
// is declined, not merged: the guides' screenshots of `main` follow on the same stack.
import type {
  AuditEventsResponse,
  ProposalDetail,
  RoleAssignmentsResponse,
  Session,
} from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { adminCredentials } from "../support/env";
import { expect, guardPage, test } from "../support/test";
import { t } from "../support/texts";
import { runId } from "../support/writes";

// Each test needs what the one before created; after a failure the rest is skipped.
test.describe.configure({ mode: "serial" });

const id = runId();
const ACCOUNT = { username: `kai.${id}`, name: `Kai ${id}` } as const;
const NEW_PASSWORD = `vier wörter für ${id}`;
const DEPARTMENT = { id: "vertrieb", name: "Vertrieb" } as const;
const ROLE = "role:vertrieb.innendienst";
const TOOL = `Werkzeug ${id}`;
const TITLE = `Vertrieb: Werkzeug ${id}`;
const REASON = `E2E ${id}: geprüft, wird nicht übernommen.`;

/** The one-time password of the dialog, kept for the Key-User's first sign-in. */
let oneTimePassword = "";
/** The number of the Key-User's proposal. */
let proposalNumber = 0;

const PREFERENCES = "/api/v1/me/preferences";

/** The mode switcher's button of `label`, in the top bar. */
function modeButton(page: Page, label: string) {
  return page
    .getByRole("group", { name: t("shell.mode.label") })
    .getByRole("button", { name: label, exact: true });
}

/** Clicks the mode `label` and waits until the server stored it (the mode follows the user). */
async function switchMode(page: Page, label: string): Promise<void> {
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && new URL(response.url()).pathname === PREFERENCES,
  );
  await modeButton(page, label).click();
  expect((await saved).status()).toBe(200);
  await expect(modeButton(page, label)).toHaveAttribute("aria-pressed", "true");
}

/** The local admin's sign-in: `?method=local`, the form alone. */
async function signInAsAdmin(page: Page): Promise<void> {
  const admin = adminCredentials();
  await page.goto("/login?method=local");
  await page.getByLabel(t("shell.signIn.local.username")).fill(admin.username);
  await page.getByLabel(t("shell.signIn.local.password"), { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: t("shell.signIn.local.submit"), exact: true }).click();
  await expect(page).toHaveURL(/\/r\/main\/landscape$/);
}

test("the admin creates a Key-User account and gets its one-time password once", async ({
  page,
}) => {
  await signInAsAdmin(page);
  await page.goto("/admin/local-accounts");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("admin.localAccounts.title"));

  await page.getByRole("button", { name: t("admin.localAccounts.add"), exact: true }).click();
  const dialog = page.getByRole("dialog");
  // Exact: "Name" is also the end of "Benutzername".
  await dialog
    .getByLabel(t("admin.localAccounts.create.username"), { exact: true })
    .fill(ACCOUNT.username);
  await dialog
    .getByLabel(t("admin.localAccounts.create.displayName"), { exact: true })
    .fill(ACCOUNT.name);
  await dialog.getByRole("button", { name: t("role.keyuser"), exact: true }).click();
  await dialog.getByLabel(t("admin.add.department"), { exact: true }).selectOption(DEPARTMENT.id);
  await dialog
    .getByRole("button", { name: t("admin.localAccounts.create.submit"), exact: true })
    .click();

  await expect(
    dialog.getByRole("heading", { name: t("admin.localAccounts.oneTime.titleCreated") }),
  ).toBeVisible();
  const password = dialog
    .getByRole("region", { name: t("admin.localAccounts.oneTime.password"), exact: true })
    .locator("pre");
  oneTimePassword = (await password.textContent()) ?? "";
  expect(oneTimePassword).toMatch(/^[a-z2-9]{5}(-[a-z2-9]{5}){3}$/);
  await dialog.getByRole("button", { name: t("account.created.done"), exact: true }).click();
  await expect(dialog).toBeHidden();
  // Closing drops it: the page no longer shows the password.
  await expect(page.getByText(oneTimePassword)).toHaveCount(0);

  const row = page.getByRole("row").filter({ hasText: ACCOUNT.username });
  await expect(row).toContainText(ACCOUNT.name);
  await expect(row).toContainText(t("admin.localAccounts.state.oneTime"));
  await expect(row).toContainText(t("admin.localAccounts.never"));
});

test("the Key-User signs in, sets a new password first and sends a proposal", async ({ page }) => {
  await test.step("the one-time password leads to Neues Passwort festlegen", async () => {
    // A company login is configured too: the page shows its button and the form.
    await page.goto("/r/main/my-area");
    await expect(page).toHaveURL(/\/login\?/);
    await page.getByLabel(t("shell.signIn.local.username"), { exact: true }).fill(ACCOUNT.username);
    await page.getByLabel(t("shell.signIn.local.password"), { exact: true }).fill(oneTimePassword);
    await page.getByRole("button", { name: t("shell.signIn.local.submit"), exact: true }).click();
    await expect(
      page.getByRole("heading", { name: t("shell.signIn.newPassword.title"), exact: true }),
    ).toBeVisible();
    // No session yet: the one-time password opens nothing.
    expect((await page.request.get("/api/v1/identity")).status()).toBe(401);
  });

  await test.step("a password that breaks the rules is refused; a good one signs in", async () => {
    const next = page.getByLabel(t("account.password.new"), { exact: true });
    const repeat = page.getByLabel(t("account.password.repeat"), { exact: true });
    const submit = page.getByRole("button", {
      name: t("shell.signIn.newPassword.submit"),
      exact: true,
    });
    await next.fill("zu kurz");
    await repeat.fill("zu kurz");
    await submit.click();
    await expect(
      page.getByText(t("account.password.problem.too_short", { min: 12 })),
    ).toBeVisible();
    await next.fill(NEW_PASSWORD);
    await repeat.fill(NEW_PASSWORD);
    await submit.click();
    await expect(page).toHaveURL(/\/r\/main\/my-area$/);
    const session = (await (await page.request.get("/api/v1/session")).json()) as Session;
    expect(session).toMatchObject({
      user: { displayName: ACCOUNT.name },
      role: "keyuser",
      departments: [`org:${DEPARTMENT.id}`],
      localAccount: true,
    });
  });

  await test.step("Mein Bereich: a local tool, sent as a proposal", async () => {
    await expect(page.getByRole("heading", { level: 1 })).toContainText(DEPARTMENT.name);
    // The header's button opens the form at the top of the rail.
    await page.getByRole("button", { name: t("edit.panel.open"), exact: true }).click();
    const panel = page.getByRole("region", { name: t("edit.panel.title"), exact: true });
    await panel
      .getByRole("textbox", { name: t("edit.forms.localTool.name"), exact: true })
      .fill(TOOL);
    await panel
      .getByRole("combobox", { name: t("edit.forms.localTool.kind"), exact: true })
      .selectOption("spreadsheet");
    await panel
      .getByRole("combobox", { name: t("edit.forms.localTool.user"), exact: true })
      .selectOption(ROLE);
    await panel.getByRole("textbox", { name: t("edit.proposal.title"), exact: true }).fill(TITLE);
    const send = panel.getByRole("button", { name: t("edit.submit.propose"), exact: true });
    await expect(send).toBeEnabled();
    await send.click();
    await expect(
      panel.getByRole("status").filter({ hasText: t("edit.sent.proposal") }),
    ).toBeVisible();
    const open = panel.getByRole("link", { name: t("edit.panel.openProposal"), exact: true });
    const match = /\/r\/main\/review\/proposals\/(\d+)$/.exec(
      (await open.getAttribute("href")) ?? "",
    );
    if (match?.[1] === undefined) throw new Error("the sent note links to no proposal");
    proposalNumber = Number(match[1]);
    const detail = (await (
      await page.request.get(`/api/v1/proposals/${proposalNumber}`)
    ).json()) as ProposalDetail;
    expect(detail).toMatchObject({ title: TITLE, status: "open", origin: "form", target: "main" });
    expect(detail.createdBy.displayName).toBe(ACCOUNT.name);
  });

  await test.step("the new password signs in again; the one-time password is spent", async () => {
    const again = await page.request.post("/api/v1/auth/login", {
      data: { username: ACCOUNT.username, password: oneTimePassword },
    });
    expect(again.status()).toBe(401);
    const login = await page.request.post("/api/v1/auth/login", {
      data: { username: ACCOUNT.username, password: NEW_PASSWORD },
    });
    expect(login.status()).toBe(200);
  });
});

test("the admin reviews the Key-User's proposal and declines it with a reason", async ({
  page,
}) => {
  await signInAsAdmin(page);
  await page.goto(`/r/main/review/proposals/${proposalNumber}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(TITLE);
  // The review names the Key-User of the local account and what the proposal adds.
  await expect(page.locator("body")).toContainText(ACCOUNT.name);
  await expect(page.locator("body")).toContainText(TOOL);

  // An admin starts in Management mode, which shows no review actions: "Ablehnen" is Expert
  // mode's. The mode is stored for the admin on the server, and the guides' screenshots follow on
  // this stack in the admin's default mode: it is put back and the stored mode cleared, also
  // when the decline fails.
  const decline = page.getByRole("button", {
    name: t("proposals.actions.decline.button"),
    exact: true,
  });
  await expect(modeButton(page, t("audience.management.label"))).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(decline).toHaveCount(0);
  await switchMode(page, t("audience.expert.label"));
  try {
    await decline.click();
    const dialog = page.getByRole("dialog", {
      name: t("proposals.actions.decline.title", { number: proposalNumber }),
      exact: true,
    });
    await dialog.getByLabel(t("proposals.actions.decline.reason"), { exact: true }).fill(REASON);
    await dialog
      .getByRole("button", { name: t("proposals.actions.decline.confirm"), exact: true })
      .click();
    await expect(dialog).toBeHidden();
  } finally {
    await switchMode(page, t("audience.management.label"));
    const reset = await page.request.put(PREFERENCES, { data: {} });
    expect(reset.status(), await reset.text()).toBe(200);
  }
  await expect
    .poll(async () => {
      const answer = await page.request.get(`/api/v1/proposals/${proposalNumber}`);
      return ((await answer.json()) as ProposalDetail).status;
    })
    .toBe("declined");
  // main is as the demo loaded it: nothing of the run reached it.
  const main = await page.request.get("/api/v1/refs/main/workspace");
  expect(await main.text()).not.toContain(id);

  await test.step("the audit log has the account's events, never a password", async () => {
    const answer = await page.request.get("/api/v1/admin/audit?kind=local-accounts");
    expect(answer.status()).toBe(200);
    const body = await answer.text();
    const mine = (JSON.parse(body) as AuditEventsResponse).events
      .filter((event) => event.account?.username === ACCOUNT.username)
      .map((event) => event.account?.action)
      .reverse();
    // Created by the admin, then the Key-User's own password at the first sign-in.
    expect(mine).toEqual(["create", "password-change"]);
    expect(body).not.toContain(oneTimePassword);
    expect(body).not.toContain(NEW_PASSWORD);
  });
});

test("a local account whose company role was removed changes its own password in the participant shell", async ({
  page: adminPage,
  browser,
}) => {
  await signInAsAdmin(adminPage);
  const assignments = await adminPage.request.get("/api/v1/admin/role-assignments");
  expect(assignments.status()).toBe(200);
  const ownRoles = ((await assignments.json()) as RoleAssignmentsResponse).assignments.filter(
    (assignment) => assignment.user.displayName === ACCOUNT.name,
  );
  expect(ownRoles).toHaveLength(1);
  const removed = await adminPage.request.delete(
    `/api/v1/admin/role-assignments/${ownRoles[0]?.id}`,
  );
  expect(removed.status()).toBe(204);

  // The participant signs in in a browser of their own. The admin's landscape, where the
  // sign-in above ends, goes on loading and polling (`/api/v1/refs`, the model, the proposals'
  // activity) while this test runs; on the same page, those requests were counted as the
  // participant's company reads now and then.
  const participant = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const page = await participant.newPage();
    const check = await guardPage(page);
    await changePasswordInParticipantShell(page);
    check();
  } finally {
    await participant.close();
  }
});

/**
 * The Key-User, now without a company role, signs in on a fresh `page` and changes their own
 * password in the participant shell; the page reads nothing of the company meanwhile.
 */
async function changePasswordInParticipantShell(page: Page): Promise<void> {
  const companyReads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/^\/api\/v1\/(refs|proposals|interview-invitations|admin)(?:\/|$)/.test(path))
      companyReads.push(path);
  });
  await page.goto("/interviews");
  await expect(page).toHaveURL(/\/login\?/);
  await page.getByLabel(t("shell.signIn.local.username"), { exact: true }).fill(ACCOUNT.username);
  await page.getByLabel(t("shell.signIn.local.password"), { exact: true }).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: t("shell.signIn.local.submit"), exact: true }).click();
  await expect(page).toHaveURL(/\/interviews$/);
  const identity = await page.request.get("/api/v1/identity");
  expect(identity.status()).toBe(200);
  expect(await identity.json()).toMatchObject({ role: null, localAccount: true });
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("group", { name: t("shell.mode.label") })).toHaveCount(0);
  await page
    .getByRole("button", {
      name: t("shell.account.signedInAs", { name: ACCOUNT.name }),
      exact: true,
    })
    .click();
  await page.getByRole("menuitem", { name: t("shell.account.password"), exact: true }).click();
  await expect(page).toHaveURL(/\/interviews\/password$/);
  const changedPassword = `another four words ${id}`;
  await page.getByLabel(t("account.password.current"), { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel(t("account.password.new"), { exact: true }).fill(changedPassword);
  await page.getByLabel(t("account.password.repeat"), { exact: true }).fill(changedPassword);
  const changed = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/v1/account/password",
  );
  await page.getByRole("button", { name: t("account.password.submit"), exact: true }).click();
  expect((await changed).status()).toBe(204);
  await expect(page.getByText(t("account.password.changed"), { exact: true })).toBeVisible();
  for (const key of [
    "account.password.current",
    "account.password.new",
    "account.password.repeat",
  ] as const) {
    await expect(page.getByLabel(t(key), { exact: true })).toHaveValue("");
  }
  expect(companyReads).toEqual([]);
  // The current identity remains signed in without gaining a role or an interview grant.
  const after = await page.request.get("/api/v1/identity");
  expect(after.status()).toBe(200);
  expect(await after.json()).toMatchObject({ role: null, localAccount: true });
}
