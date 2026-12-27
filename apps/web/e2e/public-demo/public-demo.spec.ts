// The public read-only demo (ADR-0037): on a stack started with C4V_PUBLIC_DEMO=true the
// local admin (allowed by C4V_PUBLIC_DEMO_ADMIN_LOGIN) loads the demo company; an anonymous
// visitor then opens the address, gets the landscape with the banner instead of the sign-in page,
// switches the view mode and the language, and is refused every write by the server. The
// Playwright project `public-demo` of playwright.config.ts, on a compose stack of its own without
// the mock IdP (`pnpm e2e --public-demo -- --project public-demo`, CI job e2e).
import type { RefInfo, Session } from "@c4visual/api-contract";
import { expectDemoPicture } from "../support/documents";
import { adminCredentials, BASE_URL } from "../support/env";
import { expect, guardPage, test } from "../support/test";
import { t, tEn } from "../support/texts";

const REPOSITORY = "https://github.com/c4visual/c4visual";

// One stack, one order: the load first, then the visitor. Two tests, so that each stays inside
// the suite's budgets (60 s a test, 30 s a request), as the demo load of e2e/demo does.
test.describe.configure({ mode: "serial" });

test("the local admin signs in and loads the demo company", async ({ playwright }) => {
  const admin = await playwright.request.newContext({ baseURL: BASE_URL });
  const login = await admin.post("/api/v1/auth/login", { data: adminCredentials() });
  expect(login.status()).toBe(200);
  expect(((await login.json()) as Session).publicDemo).toBe(true);
  const loaded = await admin.post("/api/v1/admin/demo");
  expect(loaded.status()).toBe(201);
  await admin.dispose();
});

test("an anonymous visitor reads the demo company and can change nothing", async ({
  browser,
}, testInfo) => {
  // A browser that never signed in: no cookie, no stored state.
  const context = await browser.newContext();
  const page = await context.newPage();
  const check = await guardPage(page);
  const banner = page.getByRole("complementary", { name: t("shell.publicDemo.label") });
  const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });

  await test.step("the address opens the landscape with the banner, not the sign-in page", async () => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/r\/main\/landscape$/);
    // A visitor is a viewer and starts in Management mode: the overview, the level-4 band as
    // one collapsed card.
    await expect(
      diagram.locator('.react-flow__node[data-id="group:level:isa4"] [data-collapsed]'),
    ).toBeVisible();
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(
      `${t("shell.publicDemo.lead")} ${t("shell.publicDemo.text")}`,
    );
    const link = banner.getByRole("link", { name: t("shell.publicDemo.repository") });
    await expect(link).toHaveAttribute("href", REPOSITORY);
    // The visitor is „Gast“: a menu with „Über C4visual“ alone, no account entries.
    const guest = t("shell.account.signedInAs", { name: t("shell.publicDemo.visitor") });
    await page.getByRole("button", { name: guest }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem")).toHaveText([t("shell.about.title")]);
    await menu.getByRole("menuitem", { name: t("shell.about.title") }).click();
    const about = page.getByRole("dialog", { name: t("shell.about.title") });
    await expect(about.getByRole("link", { name: "MIT" })).toHaveAttribute("href", "/LICENSE.txt");
    await about.getByRole("button", { name: t("shell.about.close") }).click();
    await expect(about).toHaveCount(0);
    await testInfo.attach("public-demo-landscape", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  await test.step("search engines are asked to leave the demo out", async () => {
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute("content", "noindex");
  });

  await test.step("the visitor is a viewer; the demo's refs are all there", async () => {
    const identity = await page.request.get("/api/v1/identity");
    expect(identity.status()).toBe(200);
    expect((await identity.json()) as Session).toMatchObject({
      role: "viewer",
      visitor: true,
      publicDemo: true,
    });
    const refs = await page.request.get("/api/v1/refs");
    const names = ((await refs.json()) as { refs: RefInfo[] }).refs.map((ref) => ref.name);
    expect(names.sort()).toEqual(["main", "scenario/soll-2027", "snapshot/ist-2026-q3"]);
  });

  await test.step("an instruction shows its picture", async () => {
    await expectDemoPicture(page);
    await testInfo.attach("public-demo-instruction", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await page.goto("/r/main/landscape");
  });

  await test.step("the view mode and the language switch, in this browser only", async () => {
    const expert = page.getByRole("button", { name: t("audience.expert.label"), exact: true });
    await expert.click();
    await expect(expert).toHaveAttribute("aria-pressed", "true");
    // The demo company has more cards than an expanded landscape shows (COLLAPSE_AUTO_MAX_CARDS),
    // so Experts start with the overview too; opening the business band draws its systems. One
    // band, not „Alle aufklappen“ (views.spec.ts covers that on the example): the whole demo
    // company opened is the largest layout a browser of the suite computes (157 items, about
    // 3 s), on a busy runner up to 24 s, and its browser crashed there on `main`.
    const business = diagram.locator('.react-flow__node[data-id="group:level:isa4"]');
    await expect(business.locator("[data-collapsed]")).toBeVisible();
    await diagram
      .getByRole("button", {
        name: t("canvas.group.expand", { name: t("views.landscape.group.level.isa4") }),
        exact: true,
      })
      .click();
    await expect(diagram.locator('.react-flow__node[data-id="element:erp"]')).toBeVisible();
    const english = t("shell.language.switchTo", {
      current: t("shell.language.short.de"),
      next: t("shell.language.short.en"),
      language: t("shell.language.names.en"),
    });
    await page.getByRole("button", { name: english, exact: true }).click();
    await expect(
      page.getByRole("complementary", { name: tEn("shell.publicDemo.label") }),
    ).toContainText(`${tEn("shell.publicDemo.lead")} ${tEn("shell.publicDemo.text")}`);
    await testInfo.attach("public-demo-expert-en", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  await test.step("the server refuses every write, token, admin and MCP route for the visitor", async () => {
    const refused = async (method: "post" | "put" | "get", url: string) => {
      const response = await page.request[method](url, method === "get" ? {} : { data: {} });
      return response.status();
    };
    expect(await refused("post", "/api/v1/refs/main/uploads")).toBe(403);
    expect(await refused("post", "/api/v1/proposals")).toBe(403);
    expect(await refused("post", "/api/v1/api-tokens")).toBe(403);
    expect(await refused("get", "/api/v1/api-tokens")).toBe(403);
    expect(await refused("put", "/api/v1/me/preferences")).toBe(403);
    expect(await refused("post", "/api/v1/admin/demo")).toBe(403);
    expect(await refused("get", "/api/v1/admin/audit")).toBe(403);
    expect(await refused("post", "/mcp")).toBe(403);
    // Git over HTTP is off in a public demo: the path does not exist.
    expect(await refused("get", "/git/c4visual.git/info/refs?service=git-upload-pack")).toBe(404);
    // Nothing changed.
    const refs = await page.request.get("/api/v1/refs");
    expect(((await refs.json()) as { refs: RefInfo[] }).refs).toHaveLength(3);
  });

  check();
  await context.close();
});
