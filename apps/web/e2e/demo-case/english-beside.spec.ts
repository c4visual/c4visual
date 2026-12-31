// The demo company in English (#1027), in the built image: an admin loads it beside a repository that holds the German one, from the ref switcher. The names, a drawing and an instruction with its
// picture are English then, and `main` stays as it was.
import { demoAdmin } from "../support/demo-case";
import { adminCredentials } from "../support/env";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

test("the demo company is loaded in English beside the German one", async ({
  page,
  playwright,
}) => {
  const admin = await demoAdmin(playwright);
  await admin.dispose();
  expect(
    (await page.request.post("/api/v1/auth/login", { data: adminCredentials() })).status(),
  ).toBe(200);

  await test.step("the dialog asks for the language, with the interface's chosen", async () => {
    await page.goto("/r/main/landscape");
    await page
      .getByRole("button", {
        name: t("shell.ref.label", { name: "main", kind: t("ref.asIs") }),
        exact: true,
      })
      .click();
    await page.getByRole("button", { name: t("scenarios.switcher.loadDemo"), exact: true }).click();
    const dialog = page.getByRole("dialog", { name: t("explore.demo.beside.title"), exact: true });
    const language = (name: "de" | "en") =>
      dialog.getByRole("radio", { name: t(`explore.demo.language.${name}`), exact: true });
    await expect(language("de")).toBeChecked();
    await language("en").check();
    await dialog
      .getByRole("button", { name: t("explore.demo.beside.confirm"), exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/r\/demo%2Fmain\/landscape$/);
  });

  await test.step("its names are English, and those of main are German", async () => {
    const nameIn = async (ref: string) => {
      const answer = await page.request.get(`/api/v1/refs/${encodeURIComponent(ref)}/model`);
      expect(answer.status()).toBe(200);
      const { model } = (await answer.json()) as {
        model: { elements: Record<string, { name: string }> };
      };
      return model.elements["org:einkauf"]?.name;
    };
    expect(await nameIn("demo/main")).toBe("Purchasing");
    expect(await nameIn("main")).toBe("Einkauf");
  });

  await test.step("a drawing and an instruction with its picture", async () => {
    await page.goto("/r/demo%2Fmain/process/auftrag_anlegen");
    await expect(page.getByText("Check the credit limit").first()).toBeVisible();
    const document = encodeURIComponent("document:einkauf.bestellung_anlegen");
    await page.goto(`/r/demo%2Fmain/e/documents/${document}`);
    await expect(page.getByRole("heading", { name: "Create a purchase order" })).toBeVisible();
    const picture = page.getByRole("img", { name: /“Create purchase order” screen/ });
    await expect(picture).toBeVisible();
    await expect
      .poll(() => picture.evaluate((image) => (image as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
  });
});
