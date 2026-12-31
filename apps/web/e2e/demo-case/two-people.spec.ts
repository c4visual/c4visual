// Two people one after the other on one page of the browser (#1063): whoever leaves while files are still going to a knowledge source leaves nothing behind that goes on in
// the name of the next one. Only without a company login do both sign in on the same page, so this needs the local accounts of the demo company's stack.
//
// The stack has no knowledge container: the answers to the upload are played, the sign-ins and sign-outs are real.
import {
  KnowledgeFilesResponse,
  KnowledgeSourcesResponse,
  LocalAccountPassword,
} from "@c4visual/api-contract";
import type { APIRequestContext, Page } from "@playwright/test";
import { demoAdmin } from "../support/demo-case";
import { BASE_URL } from "../support/env";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { runId } from "../support/writes";

// The accounts are made once for both.
test.describe.configure({ mode: "serial" });

const id = runId();
const password = `vier wörter für ${id}`;
const CRM = "/r/main/e/element%3Acrm";
const STATE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0002";
const PLACE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0003";
const FILES = ["eins.pdf", "zwei.pdf"];

let admin: APIRequestContext;
const accounts = new Map<string, string>();

test.beforeAll(async ({ playwright }) => {
  admin = await demoAdmin(playwright);
  for (const name of ["anna", "ben"]) {
    const username = `${name}.${id}`;
    const made = await admin.post("/api/v1/admin/local-accounts", {
      data: { username, displayName: `${name} ${id}`, role: "expert" },
    });
    expect(made.status(), await made.text()).toBe(201);
    const { password: once } = LocalAccountPassword.parse(await made.json());
    const person = await playwright.request.newContext({ baseURL: BASE_URL });
    const set = await person.post("/api/v1/auth/login/password", {
      data: { username, password: once, newPassword: password },
    });
    expect(set.status(), await set.text()).toBe(200);
    accounts.set(username, ((await set.json()) as { user: { id: string } }).user.id);
    await person.dispose();
  }
});
test.afterAll(async () => admin.dispose());

/** Fills the form that stands on the page: no address is opened, as for a person who sits down at it. */
async function signInHere(page: Page, name: string) {
  await page.getByLabel(t("shell.signIn.local.username"), { exact: true }).fill(`${name}.${id}`);
  await page.getByLabel(t("shell.signIn.local.password"), { exact: true }).fill(password);
  await page.getByRole("button", { name: t("shell.signIn.local.submit"), exact: true }).click();
  await expect(
    page.getByRole("button", { name: t("shell.account.signedInAs", { name: `${name} ${id}` }) }),
  ).toBeVisible();
}

/** Plays the upload; the first file is on its way until `arrive`. `asked`: what the page asks about the upload, in order. */
async function playUpload(page: Page) {
  const asked: string[] = [];
  const arrived = Promise.withResolvers<void>();
  let isOpen = false;
  let sent = 0;
  await page.route("**/api/v1/knowledge/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    if (method === "GET" && pathname.endsWith("/knowledge/sources")) {
      const answer = await route.fetch();
      if (!answer.ok()) return route.fulfill({ response: answer });
      const listed = KnowledgeSourcesResponse.parse(await answer.json());
      return route.fulfill({ response: answer, json: { ...listed, container: true } });
    }
    if (pathname.endsWith("/files")) {
      if (method === "POST") isOpen = true;
      else if (isOpen) asked.push("list");
      const answer = await route.fetch({ method: "GET", postData: null });
      if (!isOpen || !answer.ok()) return route.fulfill({ response: answer });
      const now = KnowledgeFilesResponse.parse(await answer.json());
      const open: KnowledgeFilesResponse["open"] = {
        ...{ state: STATE, changedAt: "2026-12-31T08:00:00.000Z", live: null, fallingAway: [] },
        answers: { basis: "own", text: "x", ai: false, rightsHolder: "Beispiel CRM GmbH" },
        counts: null,
        files: FILES.map((name, at) => ({
          ...{ id: `0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5c000${at}`, name, bytes: 5, title: name },
          ...{ version: null, edition: null, reason: null, page: null, lost: [] },
          ...{ pictures: true, restricted: false, copyConfirmed: false, pages: 0, textless: 0 },
          ...{ tables: 0, pictureCount: 0, status: at < sent ? "no-text" : "waiting" },
        })),
      };
      return route.fulfill({ status: method === "POST" ? 201 : 200, json: { ...now, open } });
    }
    if (pathname.endsWith("/place")) {
      asked.push("place");
      return route.fulfill({ status: 201, json: { place: PLACE } });
    }
    if (pathname.endsWith(PLACE)) {
      asked.push("send");
      await arrived.promise;
      sent++;
      // The page that waited for it may be gone.
      return route.fulfill({ json: { job: STATE, lost: false } }).catch(() => undefined);
    }
    return route.continue();
  });
  return { asked, arrive: arrived.resolve };
}

for (const [how, leave] of [
  [
    "signs out",
    async (page: Page) => {
      await page
        .getByRole("button", { name: t("shell.account.signedInAs", { name: `anna ${id}` }) })
        .click();
      await page.getByRole("menuitem", { name: t("shell.account.signOut"), exact: true }).click();
      await expect(page.getByText(t("shell.signIn.signedOut"))).toBeVisible();
    },
  ],
  [
    "is signed out by an admin",
    async (page: Page) => {
      const ended = await admin.delete(
        `/api/v1/admin/users/${accounts.get(`anna.${id}`)}/sessions`,
      );
      expect(ended.status()).toBe(200);
      await page.getByRole("link", { name: t("proposals.nav") }).click();
      await expect(page).toHaveURL(/\/login\?/);
    },
  ],
] as const) {
  test(`somebody ${how} while files are on their way: the next person on the page sends none of them`, async ({
    page,
  }) => {
    const { asked, arrive } = await playUpload(page);
    await page.goto(CRM);
    await signInHere(page, "anna");
    await page.getByRole("button", { name: t("knowledge.files.replace"), exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(t("knowledge.files.choose")).setInputFiles(
      FILES.map((name) => ({
        ...{ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-") },
      })),
    );
    await dialog.getByRole("button", { name: t("knowledge.files.send") }).click();
    await expect.poll(() => asked).toContain("send");
    await page.evaluate(() => Object.assign(window, { before: true }));

    await leave(page);
    await signInHere(page, "ben");
    asked.length = 0;
    arrive();
    // They go on reading without another load, which would end it as well.
    await page.getByRole("link", { name: t("nav.capabilities"), exact: true }).click();
    await expect(page).toHaveURL(/\/capabilities$/);
    await expect(page.locator("main").getByRole("heading").nth(1)).toBeVisible();
    expect(asked).toEqual([]);
    // Nothing of the page before is there any more, whatever it may have been.
    expect(await page.evaluate(() => "before" in window)).toBe(false);
  });
}
