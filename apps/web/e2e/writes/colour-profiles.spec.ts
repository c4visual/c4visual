// ADR-0039: an admin's colour profile reaches every viewer. The local admin (the project's state)
// creates a profile named after the run id on Administration · Farben, gives „Hosting“ SaaS the
// palette's red, saves it and makes it the company default. A viewer then sees the SaaS system
// (CRM) in red on the landscape coloured by Hosting, and its legend row too; „Standard“ in
// „Farbprofil“ restores Standard's look (SaaS in its default teal). The clean-up puts the
// default back to „Standard“ and deletes the profile, so later specs see the Standard colours.
import type { ColourProfilesResponse } from "@c4visual/api-contract";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { runId } from "../support/writes";

const id = runId();
const NAME = `E2E ${id} Cloud`;
/** The ERP's context: CRM, the example's SaaS system, is one line away. */
const HOSTING = "/r/main/landscape?level=L2&focus=element%3Aerp&colorBy=property&property=hosting";
const CRM_CARD = '.react-flow__node[data-id="element:crm"] [data-kind]';
/** `--c4v-palette-red-tint` of the light theme, as the browser computes it. */
const RED_TINT = "rgb(251, 224, 221)";

async function profiles(request: APIRequestContext): Promise<ColourProfilesResponse> {
  const response = await request.get("/api/v1/colour-profiles");
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as ColourProfilesResponse;
}

function background(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).backgroundColor);
}

/** The row of one value in the editor. */
function valueRow(page: Page, value: string): Locator {
  return page.locator(`[data-colour-value="${value}"]`);
}

test("an admin's profile colours SaaS red for a viewer; „Standard“ restores", async ({
  page,
  browser,
}) => {
  const admin = page.request;
  try {
    await test.step("the admin saves a profile with SaaS in red and makes it the default", async () => {
      await page.goto("/admin/colours");
      await expect(
        page.getByRole("heading", { level: 1, name: t("admin.colours.title") }),
      ).toBeVisible();
      await page.getByRole("button", { name: t("admin.colours.create"), exact: true }).click();
      const dialog = page.getByRole("dialog", { name: t("admin.colours.dialog.createTitle") });
      await dialog.getByRole("textbox", { name: t("admin.colours.dialog.name") }).fill(NAME);
      await dialog
        .getByRole("button", { name: t("admin.colours.dialog.createConfirm"), exact: true })
        .click();
      await expect(
        page.getByText(t("admin.colours.created", { name: NAME }), { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: t("admin.colours.editorTitle", { name: NAME }) }),
      ).toBeVisible();

      const saas = valueRow(page, "saas");
      await saas.getByTitle(t("admin.colours.palette.red"), { exact: true }).click();
      await expect(saas.getByRole("radio", { name: t("admin.colours.palette.red") })).toBeChecked();
      await expect(saas).toHaveAttribute("data-palette", "red");
      await page.getByRole("button", { name: t("admin.colours.save"), exact: true }).click();
      await expect(
        page.getByText(t("admin.colours.saved", { name: NAME }), { exact: true }),
      ).toBeVisible();

      const row = page.locator(`li[data-profile="${NAME}"]`);
      await row.getByRole("button", { name: t("admin.colours.makeDefault"), exact: true }).click();
      await expect(
        page.getByText(t("admin.colours.defaultSet", { name: NAME }), { exact: true }),
      ).toBeVisible();
      await expect(row.getByText(t("admin.colours.companyDefault"), { exact: true })).toBeVisible();
      const saved = await profiles(admin);
      const profile = saved.profiles.find((entry) => entry.name === NAME);
      expect(profile?.colours).toEqual({ hosting: { saas: "red" } });
      expect(saved.defaultProfile).toBe(profile?.id);
    });

    await test.step("a viewer sees SaaS in red on the landscape and in the legend", async () => {
      const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      try {
        const viewer = await context.newPage();
        await signIn(viewer, "viewer", HOSTING);
        const crm = viewer.locator(CRM_CARD);
        await expect(crm).toHaveAttribute("data-palette", "red");
        expect(await background(crm)).toBe(RED_TINT);
        const legend = viewer.getByRole("region", { name: t("canvas.legend.title") }).first();
        const sample = legend.locator('[data-legend="landscape:property:saas"] span');
        await expect(sample).toHaveAttribute("data-palette", "red");
        expect(await background(sample)).toBe(RED_TINT);

        const select = viewer.getByRole("combobox", { name: t("explore.landscape.colourProfile") });
        await expect(select).toHaveValue(/^[0-9a-f-]{36}$/);
        await select.selectOption({ label: t("explore.landscape.colourProfileStandard") });
        // „Standard“ draws its default colour for SaaS, teal.
        await expect(crm).toHaveAttribute("data-palette", "teal");
        expect(await background(crm)).not.toBe(RED_TINT);
        await expect(sample).toHaveAttribute("data-palette", "teal");
        // The choice is the viewer's own preference: the company default stays the profile.
        await expect
          .poll(
            async () =>
              (await (await viewer.request.get("/api/v1/me/preferences")).json()).colourProfile,
          )
          .toBe("standard");
      } finally {
        await context.close();
      }
    });
  } finally {
    // Back to „Standard“ for every later spec, whatever failed above.
    const listed = await profiles(admin);
    await admin.put("/api/v1/admin/colour-profile-default", { data: { profile: "standard" } });
    for (const entry of listed.profiles.filter((profile) => profile.name.startsWith(`E2E ${id}`)))
      await admin.delete(`/api/v1/admin/colour-profiles/${entry.id}`);
  }
});
