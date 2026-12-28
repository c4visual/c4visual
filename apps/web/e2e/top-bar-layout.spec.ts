import { RefsResponse } from "@c4visual/api-contract";
import { expect, test } from "./support/test";
import { t, tEn } from "./support/texts";

test("the top bar adapts to its available width and keeps compact actions accessible", async ({
  page,
}) => {
  const scenario = "scenario/finance-and-operations-platform-rollout-for-regional-offices";
  const path = encodeURIComponent(scenario);
  // Show the fixture's main model under a long scenario name, without creating a branch.
  await page.route("**/api/v1/refs", async (route) => {
    const { refs } = RefsResponse.parse(await (await route.fetch()).json());
    const main = refs.find((ref) => ref.name === "main");
    if (!main) throw new Error("Missing main ref");
    await route.fulfill({
      json: { refs: [...refs, { ...main, name: scenario, kind: "scenario" }] },
    });
  });
  await page.route(`**/api/v1/refs/${path}/model`, async (route) => {
    const url = new URL("/api/v1/refs/main/model", route.request().url());
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  await page.route("**/api/v1/compare?**", async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("head", "main");
    const response = await route.fetch({ url: url.href });
    const body = await response.json();
    await route.fulfill({ json: { ...body, head: { ...body.head, ref: scenario } } });
  });
  let preferences = { audience: "expert", locale: "de", theme: "light" };
  await page.route("**/api/v1/me/preferences", (route) => {
    if (route.request().method() === "PUT") {
      preferences = { ...preferences, ...route.request().postDataJSON() };
    }
    return route.fulfill({ json: preferences });
  });
  await page.goto(`/r/${path}/process`);
  const bar = page.getByRole("banner");
  const ref = bar.getByRole("button", { name: new RegExp(scenario) });
  const full = t("scenarios.changes.chip", { kind: t("ref.scenario"), count: 0, base: "main" });
  const chip = bar.getByRole("button", { name: full, exact: true });
  const compact = bar.getByRole("button", { name: new RegExp(t("shell.mode.label")) });
  const avatar = bar.getByRole("button", { name: /Angemeldet als/ });
  const short = t("views.badge.changes", { count: 0 });
  // At 768px the sidebar becomes a drawer, giving the bar more space than at 800px.
  for (const [width, label, compactMode] of [
    [1440, full, false],
    [1000, short, false],
    [800, "0", true],
    [768, short, false],
    [390, "0", true],
    [320, "0", true],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect(chip).toHaveAttribute("title", full);
    await expect(chip).toHaveText(label, { useInnerText: true });
    await expect(compact).toHaveCount(compactMode ? 1 : 0);
    await expect(bar.getByRole("button", { name: t("shell.theme.dark") })).toHaveCount(
      width === 1440 ? 1 : 0,
    );
    const geometry = await bar.evaluate((el) => {
      const buttons = Array.from(el.querySelectorAll("button"), (b) =>
        b.getBoundingClientRect(),
      ).filter((r) => r.width > 0);
      const centers = buttons.map((r) => r.y + r.height / 2);
      return {
        spread: Math.max(...centers) - Math.min(...centers),
        within: buttons.every(
          (r) =>
            r.left >= el.getBoundingClientRect().left &&
            r.right <= el.getBoundingClientRect().right,
        ),
      };
    });
    expect(geometry.within, `button bounds at ${width}px`).toBe(true);
    expect(geometry.spread, `button centers at ${width}px`).toBeLessThanOrEqual(1);
  }
  await expect(ref).toHaveAttribute("title", new RegExp(scenario));
  expect(
    await ref
      .locator("span")
      .evaluate((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth),
  ).toBe(true);
  await ref.press("Enter");
  const versions = page.getByRole("dialog", { name: t("scenarios.switcher.label") });
  await expect(versions.getByRole("button", { name: new RegExp(scenario) }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  // What closes gives the focus back to its button a moment later, also when another one has it by then: the next key
  // would go there. So each step waits until the focus is back.
  await expect(versions).toHaveCount(0);
  await expect(ref).toBeFocused();
  await compact.press("Enter");
  await page.getByRole("menuitemradio", { name: t("audience.management.label") }).press("Enter");
  await expect(compact).toHaveText(t("audience.management.label"));
  await expect(compact).toBeFocused();
  await avatar.press("Enter");
  await page.getByRole("menuitem", { name: t("shell.theme.dark") }).press("Enter");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(avatar).toBeFocused();
  await avatar.press("Enter");
  await page.getByRole("menuitem", { name: /DE \/ EN/ }).press("Enter");
  const signedIn = new RegExp(tEn("shell.account.signedInAs", { name: "" }).trim());
  await expect(bar.getByRole("button", { name: signedIn })).toBeFocused();
  const englishChip = bar.getByRole("button", {
    name: tEn("scenarios.changes.chip", { kind: tEn("ref.scenario"), count: 0, base: "main" }),
  });
  await englishChip.press("Enter");
  await expect(englishChip).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#comparison-changes")).toBeVisible();
});
