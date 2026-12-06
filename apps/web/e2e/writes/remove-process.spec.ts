// „Prozess löschen“ against the Docker stack (#264, ADR-0022 update 2026-12-06). The local admin
// adds a run-unique test process with its diagram to Vertrieb, and a second process of Vertrieb
// that names it as a follow-up. The OIDC `expert` opens the test process, chooses Weitere Aktionen ›
// „Prozess löschen“: the dialog names the process, lists the follow-up reference with the checkbox
// that takes it along (ticked), what ends with it (the diagram), and previews the delete without
// new errors. „Speichern“ commits it; closing goes to the process list. main has neither the
// process nor its diagram, and the other process no longer names it. The local admin restores
// Vertrieb's file afterwards (and deletes the diagram if a failure left it), so a kept stack
// looks as before.
import type { Page } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId, workspace } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const id = runId();
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const PROCESS = { id: `loeschen_${id}`, name: `Testprozess ${id}` } as const;
const OTHER = { id: `nennt_${id}`, name: `Nennt ${id}` } as const;
const BPMN_FILE = `departments/vertrieb/processes/${id}.bpmn`;

const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs_${id}" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="process_${id}" isExecutable="false">
    <bpmn:task id="pruefen" name="Prüfen" />
  </bpmn:process>
</bpmn:definitions>
`;

/** Vertrieb's file before the run: what the clean-up restores. */
let before = "";

test.beforeAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    const main = await workspace(admin, "main");
    before = main.file(VERTRIEB_FILE);
    const end = before.lastIndexOf("}");
    const added = [
      `  process ${PROCESS.id} "${PROCESS.name}" {`,
      `    bpmn "processes/${id}.bpmn"`,
      "    step pruefen {}",
      "  }",
      "",
      `  process ${OTHER.id} "${OTHER.name}" {`,
      `    triggers ${PROCESS.id}`,
      `    step erledigen "Erledigen"`,
      "  }",
      "",
    ].join("\n");
    const response = await admin.post("/api/v1/refs/main/commits", {
      data: {
        expectedParent: main.commit,
        changes: {
          upsert: [
            {
              path: VERTRIEB_FILE,
              content: `${before.slice(0, end)}\n${added}${before.slice(end)}`,
            },
            { path: BPMN_FILE, content: BPMN },
          ],
          delete: [],
        },
        message: `E2E ${id}: Testprozess anlegen`,
        origin: "editor",
      },
    });
    expect(response.status(), await response.text()).toBe(201);
  });
});

test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    const { commit, files } = await workspace(admin, "main");
    const upsert =
      files.get(VERTRIEB_FILE) === before ? [] : [{ path: VERTRIEB_FILE, content: before }];
    const remove = files.has(BPMN_FILE) ? [BPMN_FILE] : [];
    if (upsert.length === 0 && remove.length === 0) return;
    const response = await admin.post("/api/v1/refs/main/commits", {
      data: {
        expectedParent: commit,
        changes: { upsert, delete: remove },
        message: `E2E ${id}: aufräumen`,
        origin: "editor",
      },
    });
    expect(response.status(), await response.text()).toBe(201);
  });
});

function dialog(page: Page) {
  return page.getByRole("dialog", { name: t("explore.removeProcess.title"), exact: true });
}

test("the expert deletes the test process with its diagram and the own reference", async ({
  page,
}) => {
  await signIn(page, "expert", `/r/main/process/${PROCESS.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(PROCESS.name);

  await test.step("Weitere Aktionen › „Prozess löschen“ opens the confirmation", async () => {
    const diagram = page.getByRole("link", { name: t("processEdit.entry.edit"), exact: true });
    await expect(diagram).toHaveAttribute("href", `/r/main/process/${PROCESS.id}/edit`);
    const menuLabel = t("explore.removeProcess.menu");
    const more = page.getByRole("button", { name: menuLabel, exact: true });
    await expect(more).toHaveAttribute("title", menuLabel);
    await diagram.focus();
    await page.keyboard.press("Tab");
    await expect(more).toBeFocused();
    await page.keyboard.press("Enter");
    await page
      .getByRole("menuitem", { name: t("explore.removeProcess.action"), exact: true })
      .click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toContainText(
      t("explore.removeProcess.description", { process: PROCESS.name, department: "Vertrieb" }),
    );
  });

  await test.step("the references, what ends with it, and a preview without new errors", async () => {
    await expect(dialog(page)).toContainText(
      t("explore.removeProcess.references.triggers", { name: OTHER.name }),
    );
    const along = dialog(page).getByRole("checkbox", {
      name: t("explore.removeProcess.references.remove", { department: "Vertrieb" }),
    });
    await expect(along).toBeChecked();
    await expect(dialog(page)).toContainText(
      t("explore.removeProcess.ends.diagramFile", { file: BPMN_FILE }),
    );
    await expect(dialog(page).locator('[data-preview-state="ready"]')).toBeVisible();
    await expect(
      dialog(page).getByText(t("edit.preview.noNewErrors"), { exact: true }),
    ).toBeVisible();
  });

  await test.step("Speichern commits; closing goes to the process list", async () => {
    const save = dialog(page).getByRole("button", { name: t("edit.submit.commit"), exact: true });
    await expect(save).toBeEnabled();
    await save.click();
    await expect(dialog(page).getByRole("status")).toBeVisible();
    await dialog(page)
      .getByRole("button", { name: t("proposals.local.promote.close"), exact: true })
      .click();
    await expect(page).toHaveURL(/\/r\/main\/process$/);
  });

  await test.step("main has neither the process nor its diagram", async () => {
    const main = await workspace(page.request, "main");
    const text = main.file(VERTRIEB_FILE);
    expect(text).not.toContain(PROCESS.id);
    expect(text).toContain(`process ${OTHER.id} "${OTHER.name}" {`);
    expect(main.files.has(BPMN_FILE)).toBe(false);
  });
});
