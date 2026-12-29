// Management, KeyUsers and Experts sign in via OIDC (the mock IdP of compose.oidc.yaml, its
// users and role mappings from oidc.setup.ts). Each test starts without a session, goes through
// the app's login redirect and the IdP's sign-in page, and checks what its role may do (enforced
// by the server, invariant 8) and the audience mode it starts in (a presentation preset, ADR-0008).
import type { Page } from "@playwright/test";
import { BASE_URL } from "./support/env";
import { signIn } from "./support/oidc";
import { expect, guardPage, test } from "./support/test";
import { LOCALE, t, tEn } from "./support/texts";

// Not the setup's admin session: every test signs its own user in.
test.use({ storageState: { cookies: [], origins: [] } });

// In file order, one at a time: the mode follows the user on the server, so the viewer who
// switches to Expert mode below must not do so while the first test checks the viewer's default.
test.describe.configure({ mode: "default" });

const PREFERENCES = "/api/v1/me/preferences";

/** A React Flow node by its view-graph id (the element key for element nodes). */
const NODE = (id: string) => `.react-flow__node[data-id="${id}"]`;

/** The page action that opens the upload dialog (keyusers and up: experts commit, keyusers propose). */
function uploadButton(page: Page) {
  return page.getByRole("button", { name: t("review.upload.action"), exact: true });
}

/** The mode switcher's button of `label`, in the top bar. */
function modeButton(page: Page, label: string, translate = t) {
  return page
    .getByRole("group", { name: translate("shell.mode.label") })
    .getByRole("button", { name: label, exact: true });
}

/** The caller's session as the API reports it. */
async function session(page: Page) {
  const response = await page.request.get("/api/v1/session");
  expect(response.status()).toBe(200);
  return (await response.json()) as {
    user: { displayName: string };
    role: string | null;
    departments: string[];
  };
}

/** Stages one file at `path` onto main through the API, with the browser's session. */
function stage(page: Page, path: string) {
  return page.request.post("/api/v1/refs/main/uploads", {
    data: { kind: "files", files: [{ path, content: "// e2e\n" }] },
  });
}

/** Waits until the landscape shows the uploaded model: the page has settled. */
async function expectLandscape(page: Page) {
  await expect(
    page.getByRole("heading", { level: 1, name: t("shell.pages.landscape") }),
  ).toBeVisible();
  const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
  // The level-4 band: a lane with the ERP for Key users and Experts, one collapsed card in
  // Management's overview.
  await expect(diagram.locator(NODE("group:level:isa4"))).toBeVisible();
}

test("a viewer signs in via OIDC, reads in Management mode and gets no upload button", async ({
  page,
}) => {
  await signIn(page, "viewer");
  await expectLandscape(page);
  expect(await session(page)).toMatchObject({
    user: { displayName: "Vera Viewer" },
    role: "viewer",
    departments: [],
  });

  await expect(modeButton(page, t("audience.management.label"))).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(uploadButton(page)).toHaveCount(0);
  // Hiding the button is presentation; the server refuses the viewer's upload itself.
  const refused = await stage(page, "departments/vertrieb/e2e-viewer.c4v");
  expect(refused.status()).toBe(403);
});

test("a keyuser signs in via OIDC and stages into their department; other departments and the catalog are refused", async ({
  page,
}) => {
  await signIn(page, "keyuser-vertrieb", "/r/main/my-area");
  expect(await session(page)).toMatchObject({
    user: { displayName: "Kai Vertrieb" },
    role: "keyuser",
    departments: ["org:vertrieb"],
  });

  // Mein Bereich is their one department, without a switch to another.
  await expect(page.getByRole("heading", { level: 1, name: "Vertrieb" })).toBeVisible();
  await expect(page.getByLabel(t("explore.myArea.department"), { exact: true })).toHaveCount(0);
  await expect(modeButton(page, t("audience.keyUser.label"))).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Keyusers upload as proposals: the landscape offers the upload. The server stages
  // their own department's files (so the role lets them stage); another department's files and
  // the catalog (IT's) are refused by the department scope (apps/server/src/auth/permissions.ts),
  // not by the role. Staging writes nothing (the preview lives in the server's memory); the
  // proposal of an own-department upload is proven in writes/keyuser-upload.spec.ts.
  await page.goto("/r/main/landscape");
  await expectLandscape(page);
  await expect(uploadButton(page)).toBeVisible();
  const ownPath = "departments/vertrieb/e2e-keyuser.c4v";
  const own = await stage(page, ownPath);
  expect(own.status(), await own.text()).toBe(201);
  expect(await own.json()).toMatchObject({
    ref: "main",
    files: [{ path: ownPath, change: "added" }],
  });
  for (const path of ["departments/einkauf/e2e-keyuser.c4v", "catalog/e2e-keyuser.c4v"]) {
    const refused = await stage(page, path);
    expect(refused.status(), path).toBe(403);
    expect(await refused.json(), path).toMatchObject({
      code: "forbidden",
      details: { reason: "department" },
    });
  }
});

test("an expert signs in via OIDC, starts in Expert mode and may upload", async ({ page }) => {
  await signIn(page, "expert");
  await expectLandscape(page);
  expect(await session(page)).toMatchObject({ role: "expert", departments: [] });
  await expect(modeButton(page, t("audience.expert.label"))).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(uploadButton(page)).toBeVisible();
});

test("Expert mode in English shows the technical ids, for a viewer too, and follows them to another browser", async ({
  page,
  browser,
}) => {
  await signIn(page, "viewer");
  // The viewer's mode is back to their role's default afterwards, also when a step fails.
  try {
    await expertModeInEnglish(page);
    await test.step("another browser signs the viewer in in Expert mode", async () => {
      const context = await browser.newContext({
        baseURL: BASE_URL,
        locale: LOCALE,
        storageState: { cookies: [], origins: [] },
      });
      try {
        const other = await context.newPage();
        const checkOther = await guardPage(other);
        await signIn(other, "viewer");
        await expectLandscape(other);
        await expect(modeButton(other, t("audience.expert.label"))).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        checkOther();
      } finally {
        await context.close();
      }
    });
  } finally {
    const reset = await page.request.put(PREFERENCES, { data: {} });
    expect(reset.status(), await reset.text()).toBe(200);
  }
});

/** The viewer's Expert mode on the ERP's page, then in English. */
async function expertModeInEnglish(page: Page) {
  await expectLandscape(page);
  await page.goto(`/r/main/e/${encodeURIComponent("element:erp")}`);
  const title = page.getByRole("heading", { level: 1 });

  await test.step("Management mode names the system without its id", async () => {
    await expect(title).toContainText("ERP");
    await expect(title).not.toContainText("element:erp");
  });

  await test.step("Expert mode adds the element key and is stored for the viewer", async () => {
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" && new URL(response.url()).pathname === PREFERENCES,
    );
    await modeButton(page, t("audience.expert.label")).click();
    await expect(modeButton(page, t("audience.expert.label"))).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(title).toContainText("element:erp");
    expect((await saved).status()).toBe(200);
    const stored = await page.request.get(PREFERENCES);
    expect(await stored.json()).toEqual({ audience: "expert" });
  });

  await test.step("English keeps the mode and the ids", async () => {
    const english = t("shell.language.switchTo", {
      current: t("shell.language.short.de"),
      next: t("shell.language.short.en"),
      language: t("shell.language.names.en"),
    });
    await page.getByRole("button", { name: english, exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    const nav = page.getByRole("navigation", { name: tEn("shell.nav.label") });
    await expect(
      nav.getByRole("link", { name: tEn("nav.architecture"), exact: true }),
    ).toBeVisible();
    await expect(modeButton(page, tEn("audience.expert.label"), tEn)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(title).toContainText("ERP");
    await expect(title).toContainText("element:erp");
  });

  // The mode is presentation: the viewer still may not upload.
  await expect(
    page.getByRole("button", { name: tEn("review.upload.action"), exact: true }),
  ).toHaveCount(0);
}
