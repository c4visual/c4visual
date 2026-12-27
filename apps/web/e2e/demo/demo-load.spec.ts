// "Beispielunternehmen laden":
// the local admin of an empty install loads the demo company from the empty landscape and sees
// the landscape; "Vergleichen" on the snapshot shows what changed since `snapshot/ist-2026-q3`.
// The Playwright project `demo` of playwright.config.ts, on a compose stack of its own (`pnpm e2e
// --demo -- --project demo`, CI job e2e): the other projects upload the example into the empty
// `main` instead, and once a ref exists the load is refused.
import type { CompareResponse, RefInfo } from "@c4visual/api-contract";
import type { Diagnostic } from "@c4visual/model";
import { expectDemoPicture } from "../support/documents";
import { adminCredentials } from "../support/env";
import { demoCompanyCounts } from "../support/example";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

const SNAPSHOT = "snapshot/ist-2026-q3";
const SCENARIO = "scenario/soll-2027";

test("the local admin loads the demo company into the empty install", async ({ page }) => {
  const admin = adminCredentials();
  const button = page.getByRole("button", { name: t("explore.demo.action"), exact: true });
  const dialog = page.getByRole("dialog", { name: t("explore.demo.title"), exact: true });
  const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });

  await test.step("sign in: the empty landscape offers the demo under its text", async () => {
    // OIDC is configured (the mock IdP), so the local form is the first-setup way in.
    await page.goto("/login?method=local");
    await page.getByLabel(t("shell.signIn.local.username")).fill(admin.username);
    await page.getByLabel(t("shell.signIn.local.password")).fill(admin.password);
    await page.getByRole("button", { name: t("shell.signIn.local.submit"), exact: true }).click();
    await expect(page).toHaveURL(/\/r\/main\/landscape$/);
    await expect(page.getByText(t("explore.state.noModel"))).toBeVisible();
    // In the admin's default mode, Management: the demo load is no architecture edit entry.
    await expect(button).toBeVisible();
  });

  await test.step("the dialog says what is loaded and that it stays", async () => {
    await button.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(t("explore.demo.description"), { exact: true })).toBeVisible();
    await expect(dialog.getByText(t("explore.demo.note"), { exact: true })).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });

  await test.step("Laden: then the landscape of main", async () => {
    await dialog.getByRole("button", { name: t("explore.demo.confirm"), exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/r\/main\/landscape$/);
    // The admin's Management mode starts with the overview: the level-4 band as one card.
    await expect(
      diagram.locator('.react-flow__node[data-id="group:level:isa4"] [data-collapsed]'),
    ).toBeVisible();
    await expect(page.getByText(t("explore.state.noModel"))).toBeHidden();
    await expect(button).toHaveCount(0);
  });

  await test.step("main has the demo company's findings; the snapshot and the scenario exist", async () => {
    const refs = await page.request.get("/api/v1/refs");
    expect(refs.status()).toBe(200);
    const names = ((await refs.json()) as { refs: RefInfo[] }).refs.map((ref) => ref.name);
    expect(names).toEqual(expect.arrayContaining(["main", SNAPSHOT, SCENARIO]));
    const answer = await page.request.get("/api/v1/refs/main/diagnostics");
    expect(answer.status()).toBe(200);
    const { diagnostics } = (await answer.json()) as { diagnostics: Diagnostic[] };
    const count = (severity: Diagnostic["severity"]) =>
      diagnostics.filter((diagnostic) => diagnostic.severity === severity).length;
    expect({ error: count("error"), warning: count("warning"), info: count("info") }).toEqual(
      demoCompanyCounts(),
    );
  });

  await test.step("an instruction shows its picture", async () => {
    await expectDemoPicture(page);
    await page.goto("/r/main/landscape");
  });

  await test.step("Vergleichen on the snapshot: main against snapshot/ist-2026-q3", async () => {
    const compared = await page.request.get("/api/v1/compare", {
      params: { base: SNAPSHOT, head: "main", mode: "direct" },
    });
    expect(compared.status()).toBe(200);
    const diff = (await compared.json()) as CompareResponse;
    // The predecessor had no LVS → Speditionsportal interface (the demo layer's README).
    expect(diff.diff.added.map((entry) => entry.key)).toContain("interface:wms_spedition");
    expect(diff.changeCount).toBeGreaterThan(0);

    await page
      .getByRole("button", {
        name: t("shell.ref.label", { name: "main", kind: t("ref.asIs") }),
        exact: true,
      })
      .click();
    const switcher = page.getByRole("dialog", { name: t("scenarios.switcher.label"), exact: true });
    await expect(switcher).toBeVisible();
    const row = switcher.locator(`[data-ref=${JSON.stringify(SNAPSHOT)}]`);
    await row.getByRole("button", { name: t("scenarios.switcher.compare"), exact: true }).click();
    await expect(page).toHaveURL(/\/r\/main\/landscape\?/);
    await expect.poll(() => new URL(page.url()).searchParams.get("compare")).toBe(SNAPSHOT);

    await expect(
      page.getByRole("button", {
        name: t("scenarios.changes.chip", {
          kind: t("ref.asIs"),
          count: diff.changeCount,
          base: SNAPSHOT,
        }),
        exact: true,
      }),
    ).toBeVisible();
    const list = page.locator("#comparison-changes");
    await expect(list).toBeVisible();
    await expect(list.locator("h2 + span")).toHaveText(String(diff.changeCount));
    await expect(list.getByText(t("scenarios.changes.compareWith"), { exact: true })).toBeVisible();
    await expect(list).toContainText(SNAPSHOT);
    await expect(list.locator('[data-changes="added"]')).toContainText("Versandaufträge");
  });
});
