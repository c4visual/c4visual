// „Prozess archivieren“ and „Wiederherstellen“ against the Docker stack (#272, ADR-0022 update
// 2026-12-06). The local admin adds a run-unique process to Vertrieb. The OIDC `expert` opens it,
// chooses Weitere Aktionen › „Prozess archivieren“ and saves: the page marks it „Archiviert“, main's
// file says `lifecycle "end_of_life"`, the active cards no longer show it and the filter
// „Archiviert“ does. „Wiederherstellen“ under its card saves the restore: main's file is as it was
// added, and the active cards show it again. The local admin restores Vertrieb's file afterwards,
// so a kept stack looks as before.
import type { Page } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId, workspace } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const id = runId();
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const PROCESS = { id: `archiv_${id}`, name: `Archivprozess ${id}` } as const;
const DECLARATION = [
  `  process ${PROCESS.id} "${PROCESS.name}" {`,
  "    category support",
  `    step erledigen "Erledigen"`,
  "  }",
  "",
].join("\n");

/** Vertrieb's file before the run: what the clean-up restores. */
let before = "";

test.beforeAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    const main = await workspace(admin, "main");
    before = main.file(VERTRIEB_FILE);
    const end = before.lastIndexOf("}");
    const response = await admin.post("/api/v1/refs/main/commits", {
      data: {
        expectedParent: main.commit,
        changes: {
          upsert: [
            {
              path: VERTRIEB_FILE,
              content: `${before.slice(0, end)}\n${DECLARATION}${before.slice(end)}`,
            },
          ],
          delete: [],
        },
        message: `E2E ${id}: Archivprozess anlegen`,
        origin: "editor",
      },
    });
    expect(response.status(), await response.text()).toBe(201);
  });
});

test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    const { commit, files } = await workspace(admin, "main");
    if (files.get(VERTRIEB_FILE) === before) return;
    const response = await admin.post("/api/v1/refs/main/commits", {
      data: {
        expectedParent: commit,
        changes: { upsert: [{ path: VERTRIEB_FILE, content: before }], delete: [] },
        message: `E2E ${id}: aufräumen`,
        origin: "editor",
      },
    });
    expect(response.status(), await response.text()).toBe(201);
  });
});

function dialog(page: Page, restore: boolean) {
  const key = restore
    ? "explore.archiveProcess.restore.title"
    : "explore.archiveProcess.archive.title";
  return page.getByRole("dialog", { name: t(key), exact: true });
}

/** Saves the open dialog's change and closes it once it says so. */
async function save(page: Page, restore: boolean): Promise<void> {
  const open = dialog(page, restore);
  await expect(open.locator('[data-preview-state="ready"]')).toBeVisible();
  const button = open.getByRole("button", { name: t("edit.submit.commit"), exact: true });
  await expect(button).toBeEnabled();
  await button.click();
  await expect(open.getByRole("status")).toBeVisible();
  await open.getByRole("button", { name: t("proposals.local.promote.close"), exact: true }).click();
  await expect(open).toBeHidden();
}

/** Vertrieb's card list under the process map. */
function vertrieb(page: Page) {
  return page.getByRole("region", { name: "Vertrieb", exact: true });
}

test("the expert archives the process and restores it from the list", async ({ page }) => {
  await signIn(page, "expert", `/r/main/process/${PROCESS.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(PROCESS.name);

  await test.step("Weitere Aktionen › „Prozess archivieren“ saves the archive", async () => {
    await page.getByRole("button", { name: t("explore.removeProcess.menu"), exact: true }).click();
    await page
      .getByRole("menuitem", { name: t("explore.archiveProcess.archive.action"), exact: true })
      .click();
    await expect(dialog(page, false)).toContainText(
      t("explore.archiveProcess.archive.description", {
        process: PROCESS.name,
        department: "Vertrieb",
      }),
    );
    await save(page, false);
    await expect(
      page.getByText(t("explore.processes.archived.chip"), { exact: true }),
    ).toBeVisible();
    const main = await workspace(page.request, "main");
    expect(main.file(VERTRIEB_FILE)).toContain(
      `  process ${PROCESS.id} "${PROCESS.name}" {\n    category support\n    properties {\n      lifecycle "end_of_life"\n    }\n`,
    );
  });

  await test.step("the active cards leave it out, „Archiviert“ lists it", async () => {
    await page.goto("/r/main/process");
    await expect(vertrieb(page)).toBeVisible();
    await expect(vertrieb(page).getByRole("link", { name: PROCESS.name })).toHaveCount(0);
    await page.locator('[data-process-filter="archived"]').click();
    await expect(page).toHaveURL(/list=archived/);
    await expect(vertrieb(page).getByRole("link", { name: PROCESS.name })).toBeVisible();
  });

  await test.step("„Wiederherstellen“ saves the restore", async () => {
    await vertrieb(page)
      .getByRole("button", {
        name: t("explore.processes.archived.restoreNamed", { process: PROCESS.name }),
        exact: true,
      })
      .click();
    await save(page, true);
    await expect(vertrieb(page).getByRole("link", { name: PROCESS.name })).toHaveCount(0);
    const main = await workspace(page.request, "main");
    expect(main.file(VERTRIEB_FILE)).toContain(DECLARATION);
    await page.locator('[data-process-filter="active"]').click();
    await expect(vertrieb(page).getByRole("link", { name: PROCESS.name })).toBeVisible();
  });
});
