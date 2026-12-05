import { readFile } from "node:fs/promises";
import { editorUrl, source, viewLine } from "../support/editor";
import { signIn } from "../support/oidc";
import { expect, guardPage, test } from "../support/test";
import { t } from "../support/texts";

test("sign in and export the data ownership matrix", async ({ page }) => {
  await signIn(page, "expert", "/r/main/masterdata/data-ownership");
  await page.getByRole("button", { name: t("export.button"), exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: t("export.csv"), exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const path = await download.path();
  if (!path) throw new Error("Missing CSV download");
  expect(await readFile(path, "utf8")).toContain("ERP");
});

test("reopen a persisted DSL editor draft", async ({ page, context }) => {
  const file = "catalog/systems.c4v";
  await signIn(page, "expert", editorUrl(file));
  await source(page, file).focus();
  await page.keyboard.press("Control+Home");
  await page.keyboard.insertText("// browser-smoke-draft\n");
  await expect(viewLine(page, /browser-smoke-draft/).first()).toBeVisible();
  // Wait for the debounced IndexedDB write before reloading the document.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve, reject) => {
            const open = indexedDB.open("c4v.editor");
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const db = open.result;
              const drafts = db.transaction("drafts").objectStore("drafts").getAll();
              drafts.onsuccess = () => {
                db.close();
                resolve(JSON.stringify(drafts.result).includes("browser-smoke-draft"));
              };
              drafts.onerror = () => {
                db.close();
                reject(drafts.error);
              };
            };
          }),
      ),
    )
    .toBe(true);
  const reopened = await context.newPage();
  const check = await guardPage(reopened);
  try {
    await reopened.goto(editorUrl(file));
    await expect(
      reopened.getByText(t("editor.drafts.restored.label"), { exact: true }),
    ).toBeVisible();
    await expect(viewLine(reopened, /browser-smoke-draft/).first()).toBeVisible();
  } finally {
    try {
      check();
    } finally {
      await reopened.close();
    }
  }
});

test("append a task in the BPMN modeler", async ({ page }) => {
  await signIn(page, "expert", "/r/main/process/o2c/edit?task=Task_Auftrag");
  const diagram = page.getByRole("region", { name: t("processEdit.diagram.title") });
  await diagram.locator('.djs-context-pad [data-action="append.append-task"]').click();
  const saveBar = page.getByRole("region", { name: t("processEdit.save.label") });
  await expect(saveBar).toContainText(t("processEdit.save.tasksAdded", { count: 1 }));
});
