// main moves under the process editor's unsaved work, in a real browser against the Docker image.
// jsdom stubs the modeler, so only here the drawing that survives the move is a real one: the
// expert links a step of Order-to-Cash to the process that describes it, which draws its task as a
// call activity, and does not save yet; the local admin commits another file to main. The save is
// refused with `ref_changed`, "main wurde inzwischen geändert" opens, "Aktualisieren" moves the
// editor to the new head with the drawing and the link, and the next save goes onto it. Main is put
// back at the end, so the other write specs find Order-to-Cash as it was.
import type { Locator } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId, workspace } from "../support/writes";

// The expert signs in through the IdP.
test.use({ storageState: { cookies: [], origins: [] } });

const BPMN_FILE = "departments/vertrieb/processes/order-to-cash.bpmn";
const C4V_FILE = "departments/vertrieb/vertrieb.c4v";
const TASK = "Task_Rechnung";
const CALLED = { name: "Procure-to-Pay", id: "p2p" } as const;

const id = runId();
const FILE = `catalog/${id}.c4v`;
/** Both files as they were before the test: what `afterAll` puts back. */
const before = new Map<string, string>();

test.afterAll(async ({ playwright }) => {
  if (before.size === 0) return;
  await asAdmin(playwright, async (admin) => {
    const { commit, files } = await workspace(admin, "main");
    const upsert = [...before]
      .filter(([path, content]) => files.get(path) !== content)
      .map(([path, content]) => ({ path, content }));
    const remove = files.has(FILE) ? [FILE] : [];
    if (upsert.length === 0 && remove.length === 0) return;
    const restored = await admin.post("/api/v1/refs/main/commits", {
      data: { expectedParent: commit, changes: { upsert, delete: remove }, origin: "editor" },
    });
    expect(restored.status(), await restored.text()).toBe(201);
  });
});

/** The rectangles of a task: one, and a call activity's "+" marker is a second. */
function rectanglesOf(diagram: Locator): Locator {
  return diagram.locator(`.djs-element[data-element-id="${TASK}"] > .djs-visual > rect`);
}

test("main moved under a linked step: 'Aktualisieren' keeps the drawing and the link, and the save goes onto the new head", async ({
  page,
  playwright,
}) => {
  await signIn(page, "expert", `/r/main/process/o2c/edit?task=${TASK}`);
  const diagram = page.getByRole("region", { name: t("processEdit.diagram.title") });
  const panel = page.getByRole("complementary", { name: t("processEdit.link.title") });
  const saveBar = page.getByRole("region", { name: t("processEdit.save.label") });
  const calls = panel.getByRole("button", {
    name: new RegExp(`^${t("processEdit.link.calls")} `),
  });
  const loaded = await workspace(page, "main");
  for (const path of [C4V_FILE, BPMN_FILE]) before.set(path, loaded.file(path));

  await test.step("the expert links the step to the process that describes it", async () => {
    await expect(rectanglesOf(diagram)).toHaveCount(1);
    await calls.click();
    const search = page.getByRole("combobox", { name: t("processEdit.link.searchProcesses") });
    await expect(search).toBeFocused();
    await search.fill(CALLED.name);
    await search.press("Enter");
    await expect(calls).toContainText(CALLED.name);
    await expect(rectanglesOf(diagram)).toHaveCount(2);
    await expect(saveBar).toContainText(t("processEdit.save.linksChanged", { count: 1 }));
  });

  let head = "";
  await test.step("the admin commits another file to main", async () => {
    head = await asAdmin(playwright, async (admin) => {
      const created = await admin.post("/api/v1/refs/main/commits", {
        data: {
          expectedParent: loaded.commit,
          changes: {
            upsert: [{ path: FILE, content: `system ${id} "E2E ${id}" { owner it level 4 }\n` }],
            delete: [],
          },
          origin: "editor",
        },
      });
      expect(created.status(), await created.text()).toBe(201);
      return (await workspace(admin, "main")).commit;
    });
    expect(head).not.toBe(loaded.commit);
  });

  const save = saveBar.getByRole("button", { name: t("editor.save.action"), exact: true });
  const dialog = page.getByRole("dialog", { name: t("editor.save.title") });
  const submit = dialog.getByRole("button", { name: t("editor.save.submit"), exact: true });

  await test.step("the save is refused, and the update keeps the drawing and the link", async () => {
    await expect(save).toBeEnabled();
    await save.click();
    await expect(dialog.getByText(t("editor.save.gate.ok"), { exact: true })).toBeVisible();
    await submit.click();
    const rebase = page.getByRole("dialog", { name: t("editor.rebase.title", { ref: "main" }) });
    await expect(rebase).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(rebase).toContainText(head.slice(0, 7));
    await expect(rebase).toContainText(t("processEdit.rebase.links", { count: 1 }));
    await rebase.getByRole("button", { name: t("editor.rebase.update"), exact: true }).click();
    await expect(rebase).toBeHidden();
    await expect(page.getByText(head.slice(0, 7), { exact: true })).toBeVisible();
    await expect(rectanglesOf(diagram)).toHaveCount(2);
    await expect(calls).toContainText(CALLED.name);
    await expect(saveBar).toContainText(t("processEdit.save.linksChanged", { count: 1 }));
  });

  await test.step("the save goes onto the new head", async () => {
    await expect(save).toBeEnabled();
    await save.click();
    await expect(dialog.getByText(t("editor.save.gate.ok"), { exact: true })).toBeVisible();
    await submit.click();
    // Everything is saved: the journey opens.
    await expect(page).toHaveURL(/\/r\/main\/process\/o2c$/);
    const saved = await workspace(page, "main");
    expect(saved.commit).not.toBe(head);
    expect(saved.file(FILE)).toContain(id);
    expect(saved.file(C4V_FILE)).toContain(`calls ${CALLED.id}`);
    expect(saved.file(BPMN_FILE)).toContain(`<bpmn:callActivity id="${TASK}"`);
  });
});
