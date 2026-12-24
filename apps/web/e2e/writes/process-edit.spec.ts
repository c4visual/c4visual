// The process editor end to end, in a real browser against the Docker image, under the
// server's CSP (`test` of support/test.ts fails on a violation or an uncaught page error; the
// workers' consoles are checked below). The Key-User of Vertrieb appends a task after "Auftrag
// erfassen" in Order-to-Cash with bpmn-js's context pad, names it after the run id, links a system
// and data and the process of Einkauf that describes it in the Verknüpfung panel, which draws the
// task as a call activity (undo takes back the drawing, not the link), and saves it as a proposal; its journey shows the badge while main stays as it was. The expert reads the linked
// process in the review and merges it, and main's journey shows the task with its badge.
// The next links a step of a process without a diagram to a process, in the journey's form, and one
// more closes a loop there; between them the form's fields with long paths on a phone.
// The watermark test checks the bpmn.io watermark (its license) with the palette and context pad
// open, light and dark; the next a link to a task on a phone, scrolled in beside the palette;
// the last one the first fit of the imported diagram beside the palette
// on a desktop and a phone, German and English, light and dark. Everything this spec creates
// carries its run id (the task's name and the proposal's title); bpmn-js picks the new task's id,
// which the spec reads from its focus button. The audit log finds the proposal's branch by its
// title: created by the save, origin `bpmn`.
import type { Locator, Page } from "@playwright/test";
import {
  expectFitClearOfPalette,
  insideBox,
  measureModelerFit,
  shownBesidePalette,
} from "../support/modeler-fit";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t, tEn } from "../support/texts";
import { asAdmin, auditFor, confirmMerge, runId, workspace } from "../support/writes";

// Each test signs its own user in through the IdP.
test.use({ storageState: { cookies: [], origins: [] } });

// The workers (the working copy's compiler, the view worker) have consoles of their own, where
// Chromium reports what their CSP blocks: an error there fails the test as one in the page does.
let workerErrors: string[] = [];
test.beforeEach(({ page }) => {
  workerErrors = [];
  page.on("worker", (worker) => {
    worker.on("console", (message) => {
      if (message.type() === "error") workerErrors.push(`${worker.url()}: ${message.text()}`);
    });
  });
});
test.afterEach(() => {
  expect(workerErrors, "errors in the workers").toEqual([]);
});

const PROCESS = "o2c";
const BPMN_FILE = "departments/vertrieb/processes/order-to-cash.bpmn";
const C4V_FILE = "departments/vertrieb/vertrieb.c4v";
/** The task the new one is appended to: "Auftrag erfassen". */
const AFTER = "Task_Auftrag";

/** What the new step links: the system (a module of ERP) and the data it reads. */
const SYSTEM = { label: "ERP · Vertrieb", path: "erp.vertrieb" } as const;
const READS = "Kundenauftrag";
/** The process that describes it: another department's. */
const CALLED = { name: "Procure-to-Pay", department: "Einkauf", id: "p2p" } as const;

/** The "Beschrieben in Prozess" button of a step-link form. */
function calledProcessButton(form: Locator): Locator {
  return form.getByRole("button", { name: new RegExp(`^${t("processEdit.link.calls")} `) });
}

/** Picks what `query` finds first in the process menu of `form`. */
async function linkProcess(page: Page, form: Locator, query: string): Promise<void> {
  await calledProcessButton(form).click();
  const search = page.getByRole("combobox", { name: t("processEdit.link.searchProcesses") });
  await expect(search).toBeFocused();
  await search.fill(query);
  await search.press("Enter");
  await expect(search).toBeHidden();
}

/** The process editor of `ref`, with `task` selected. */
function editUrl(ref: string, task?: string): string {
  const path = `/r/${encodeURIComponent(ref)}/process/${PROCESS}/edit`;
  return task === undefined ? path : `${path}?task=${encodeURIComponent(task)}`;
}

/** The overlays diagram-js draws for one BPMN element (badges, chips, the focus button). */
function overlaysOf(diagram: Locator, id: string): Locator {
  return diagram.locator(`.djs-overlays[data-container-id="${id}"]`);
}

/**
 * The rectangles bpmn-js draws a task with: one, and a call activity's "+" marker is a second. (Its
 * thick border does not tell them apart here: a selected task has the 2px accent line.)
 */
function rectanglesOf(diagram: Locator, id: string): Locator {
  return diagram.locator(`.djs-element[data-element-id="${id}"] > .djs-visual > rect`);
}

/** The centre of what `locator` draws, in page pixels. */
async function centreOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`${locator} is not drawn`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Whether the boxes of `a` and `b` overlap. */
async function overlapping(a: Locator, b: Locator): Promise<boolean> {
  const [first, second] = [await a.boundingBox(), await b.boundingBox()];
  if (first === null || second === null) return false;
  return (
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height
  );
}

/** The bpmn.io watermark answers a hit test at its centre and near its corners. */
async function watermarkOnTop(watermark: Locator): Promise<boolean[]> {
  return watermark.evaluate((link) => {
    const box = link.getBoundingClientRect();
    return [
      [0.5, 0.5],
      [0.2, 0.2],
      [0.8, 0.2],
      [0.2, 0.8],
      [0.8, 0.8],
    ].map(([x = 0, y = 0]) => {
      const hit = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y);
      return hit !== null && link.contains(hit);
    });
  });
}

/**
 * For every context pad entry and the watermark of `canvas` that lies in the viewport: whether a
 * hit test at its centre finds something outside the canvas (an open dialog or its backdrop).
 */
async function coveredByDialog(canvas: Locator): Promise<boolean[]> {
  return canvas.evaluate((region) => {
    const covered: boolean[] = [];
    for (const layer of region.querySelectorAll(".djs-context-pad.open .entry, .bjs-powered-by")) {
      const box = layer.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      // Outside the viewport there is nothing to hit.
      if (hit !== null) covered.push(!region.contains(hit));
    }
    return covered;
  });
}

test.describe("Order-to-Cash: a new task as a proposal, merged by an expert", () => {
  // The second test merges what the first proposed.
  test.describe.configure({ mode: "serial" });

  const id = runId();
  const taskName = `E2E ${id}`;
  const title = `E2E ${id}: Auftrag prüfen`;
  let proposal = 0;
  let taskId = "";

  test("a Key-User appends a task, links a system and data and saves it as a proposal", async ({
    page,
    playwright,
  }) => {
    await signIn(page, "keyuser-vertrieb", editUrl("main"));
    const before = await workspace(page, "main");
    await page.goto(editUrl("main", AFTER));
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: t("processEdit.page.title", { name: "Order-to-Cash" }),
      }),
    ).toBeVisible();
    const diagram = page.getByRole("region", { name: t("processEdit.diagram.title") });
    const panel = page.getByRole("complementary", { name: t("processEdit.link.title") });
    const saveBar = page.getByRole("region", { name: t("processEdit.save.label") });

    await test.step("append a task after 'Auftrag erfassen' with the context pad", async () => {
      // `?task=` selected the task, so the context pad is open beside it.
      await expect(panel).toContainText("Auftrag erfassen");
      const append = diagram.locator('.djs-context-pad [data-action="append.append-task"]');
      await expect(append).toBeVisible();
      await append.click();
      // bpmn-js places the task, selects it and opens its label for editing.
      const label = diagram.locator(".djs-direct-editing-parent");
      await expect(label).toBeVisible();
      // The page reads the drawing shortly after the change (the save bar counts the new task):
      // that read leaves the label edit open, so the name is typed after it, as a Key-User would.
      await expect(saveBar).toContainText(t("processEdit.save.tasksAdded", { count: 1 }));
      await expect(label).toBeVisible();
      await page.keyboard.type(taskName);
      await expect(label).toContainText(taskName);
      await page.keyboard.press("Enter");
      await expect(label).toBeHidden();

      // Its focus button carries the name and the id bpmn-js gave it.
      const button = diagram.getByRole("button", { name: taskName, exact: true });
      await expect(button).toBeAttached();
      taskId = (await button.getAttribute("data-bpmn-id")) ?? "";
      expect(taskId).not.toBe("");
      expect(before.file(BPMN_FILE)).not.toContain(taskId);
      // Not linked yet, and new: the panel shows the task as drawn.
      await expect(panel).toContainText(taskName);
      await expect(panel.getByText(t("processEdit.link.new"), { exact: true })).toBeVisible();
      await expect(panel.getByText(t("processEdit.link.unlinked"), { exact: true })).toBeVisible();
      await expect(overlaysOf(diagram, taskId).locator('[data-chip="unmapped"]')).toBeVisible();
      await expect(saveBar).toContainText(t("processEdit.save.tasksAdded", { count: 1 }));
    });

    await test.step("link a system and the data it reads", async () => {
      await panel
        .getByRole("button", {
          name: `${t("processEdit.link.system")} ${t("processEdit.link.chooseSystem")}`,
          exact: true,
        })
        .click();
      await page.getByRole("option", { name: SYSTEM.label, exact: true }).click();
      await expect(
        panel.getByRole("button", {
          name: `${t("processEdit.link.system")} ${SYSTEM.label}`,
          exact: true,
        }),
      ).toBeVisible();

      const reads = panel.getByRole("group", { name: t("processEdit.link.reads"), exact: true });
      await reads.getByRole("button", { name: t("processEdit.link.addData"), exact: true }).click();
      await page.getByRole("option", { name: READS, exact: true }).click();
      await expect(
        reads.getByRole("button", { name: t("processEdit.link.remove", { name: READS }) }),
      ).toBeVisible();

      // The working copy compiled the link: the canvas badge and the panel follow it.
      const overlays = overlaysOf(diagram, taskId);
      await expect(overlays.locator('[data-chip="systems"]')).toHaveText(SYSTEM.label);
      await expect(overlays.locator('[data-chip="unmapped"]')).toHaveCount(0);
      await expect(panel.getByText(t("processEdit.link.linked"), { exact: true })).toBeVisible();
      await expect(saveBar).toContainText(t("processEdit.save.linksChanged", { count: 1 }));
      await expect(
        saveBar.getByText(t("processEdit.save.newErrors", { count: 0 }), { exact: true }),
      ).toBeVisible();
    });

    await expect(rectanglesOf(diagram, taskId)).toHaveCount(1);
    await test.step("link the process that describes it", async () => {
      // The own process is not offered: it would be part of its own step.
      await calledProcessButton(panel).click();
      const list = page.getByRole("dialog", { name: t("processEdit.link.searchProcesses") });
      await list.getByRole("combobox").fill("Order-to-Cash");
      await expect(list.getByRole("option")).toHaveCount(0);
      await expect(list).toContainText(t("processEdit.link.noMatch"));
      await list.getByRole("combobox").press("Escape");
      await expect(list).toHaveCount(0);
      // Einkauf's, found by its department.
      await linkProcess(page, panel, CALLED.department);
      await expect(calledProcessButton(panel)).toContainText(
        `${CALLED.name} · ${CALLED.department}`,
      );
      await expect(calledProcessButton(panel)).toHaveAccessibleDescription(
        t("processEdit.link.callsHint"),
      );
      await expect(overlaysOf(diagram, taskId).locator('[data-chip="linkedProcess"]')).toHaveText(
        CALLED.name,
      );
      // The step keeps its system and data; it is still one changed link.
      await expect(overlaysOf(diagram, taskId).locator('[data-chip="systems"]')).toHaveText(
        SYSTEM.label,
      );
      await expect(saveBar).toContainText(t("processEdit.save.linksChanged", { count: 1 }));
    });

    await test.step("the task is a call activity now; undo takes back the drawing only", async () => {
      const marker = overlaysOf(diagram, taskId).locator('[data-chip="linkedProcess"]');
      await expect(rectanglesOf(diagram, taskId)).toHaveCount(2);
      // The selected task's focus button hands the focus to the canvas, whose shortcuts act there.
      await diagram.getByRole("button", { name: taskName, exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Control+z");
      await expect(rectanglesOf(diagram, taskId)).toHaveCount(1);
      await expect(marker).toHaveText(CALLED.name);
      await expect(calledProcessButton(panel)).toContainText(CALLED.name);
      await page.keyboard.press("Control+y");
      await expect(rectanglesOf(diagram, taskId)).toHaveCount(2);
      await expect(marker).toHaveText(CALLED.name);
    });

    await test.step("save it as a proposal", async () => {
      const save = saveBar.getByRole("button", { name: t("editor.save.action"), exact: true });
      await expect(save).toBeEnabled();
      await save.click();
      const dialog = page.getByRole("dialog", { name: t("editor.save.propose") });
      await expect(dialog.getByText(t("editor.save.gate.ok"), { exact: true })).toBeVisible();
      // The new task is still selected, so its context pad is open under the dialog: the dialog
      // and its backdrop cover the pad and the watermark, and no click reaches them. By
      // class, not by role: under a modal dialog the page is hidden from the accessibility tree,
      // so the "Diagramm" region matches nothing.
      const canvas = page.locator(".c4v-bpmn-modeler");
      await expect(canvas.locator(".djs-context-pad.open")).toBeVisible();
      const covered = await coveredByDialog(canvas);
      expect(covered.length, "pad entries and the watermark in the viewport").toBeGreaterThan(0);
      expect(covered).not.toContain(false);
      // ÄNDERUNGEN AM DIAGRAMM names the new task, VERKNÜPFUNGEN its links.
      await expect(dialog).toContainText(taskName);
      await expect(dialog).toContainText(SYSTEM.label);
      await expect(dialog).toContainText(t("processEdit.saveDialog.calls", { name: CALLED.name }));
      await dialog.getByLabel(t("processEdit.saveDialog.titleLabel"), { exact: true }).fill(title);
      await dialog
        .getByRole("button", { name: t("processEdit.saveDialog.send"), exact: true })
        .click();
      await expect(dialog).toBeHidden();
      // The new proposal's journey opens.
      await expect(page).toHaveURL(new RegExp(`/r/proposal%2F(\\d+)/process/${PROCESS}$`));
      proposal = Number(/proposal%2F(\d+)/.exec(page.url())?.[1]);
      expect(proposal).toBeGreaterThan(0);
    });

    await test.step("the proposal's journey shows the task with its badge", async () => {
      await expect(page.getByRole("heading", { level: 1, name: "Order-to-Cash" })).toBeVisible();
      const flow = page.getByRole("region", { name: t("explore.journey.flow") });
      const overlays = overlaysOf(flow, taskId);
      await expect(overlays.getByRole("button", { name: taskName, exact: true })).toBeAttached();
      await expect(overlays.locator('[data-chip="systems"]')).toHaveText(SYSTEM.label);
      await expect(overlays).toContainText(READS);
      await expect(overlays.locator('[data-chip="unmapped"]')).toHaveCount(0);

      const detail = await page.request.get(`/api/v1/proposals/${proposal}`);
      expect(detail.status(), await detail.text()).toBe(200);
      expect(await detail.json()).toMatchObject({
        number: proposal,
        title,
        status: "open",
        origin: "bpmn",
        target: "main",
      });
      const branch = await workspace(page, `proposal/${proposal}`);
      expect(branch.file(BPMN_FILE)).toContain(
        `<bpmn:callActivity id="${taskId}" name="${taskName}">`,
      );
      expect(branch.file(C4V_FILE)).toContain(`step ${taskId}`);
      expect(branch.file(C4V_FILE)).toContain(`calls ${CALLED.id}`);
    });

    await test.step("main is unchanged", async () => {
      const after = await workspace(page, "main");
      expect(after.commit).toBe(before.commit);
      expect(after.file(BPMN_FILE)).not.toContain(taskName);
      expect(after.file(C4V_FILE)).not.toContain(taskId);

      await page.goto(`/r/main/process/${PROCESS}`);
      const flow = page.getByRole("region", { name: t("explore.journey.flow") });
      await expect(flow.locator(`.djs-element[data-element-id="${AFTER}"]`)).toBeVisible();
      await expect(flow.locator(`.djs-element[data-element-id="${taskId}"]`)).toHaveCount(0);
    });

    await test.step("the audit log has the proposal's branch, created with origin bpmn", async () => {
      const branch = await workspace(page, `proposal/${proposal}`);
      const events = await asAdmin(playwright, (admin) =>
        auditFor(admin, { runId: id, origin: "bpmn" }),
      );
      // One commit with the drawing and its links; the run id is in the proposal's title.
      expect(events).toEqual([
        expect.objectContaining({
          type: "ref-update",
          origin: "bpmn",
          transport: "rest",
          actor: expect.objectContaining({ displayName: OIDC_USERS["keyuser-vertrieb"].name }),
          token: null,
          ref: `proposal/${proposal}`,
          old: null,
          new: branch.commit,
          paths: [BPMN_FILE, C4V_FILE].sort(),
          proposal: { number: proposal, title },
        }),
      ]);
    });
  });

  test("an expert merges the proposal; main's journey shows the task with its system badge", async ({
    page,
  }) => {
    expect(proposal, "the proposal of the first test").toBeGreaterThan(0);
    await signIn(page, "expert", `/r/main/review/proposals/${proposal}`);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();

    await test.step("the review names the new step's process", async () => {
      const flow = page.getByRole("region", { name: t("proposals.review.process.title") });
      await expect(
        flow.getByRole("button", { name: taskName, exact: true }),
      ).toHaveAccessibleDescription(new RegExp(t("bpmn.linkedProcess", { name: CALLED.name })));
    });

    await test.step("Übernehmen merges it into main", async () => {
      const merge = page.getByRole("button", {
        name: t("proposals.actions.merge.button"),
        exact: true,
      });
      // Enabled once the review says it is ready (no conflict, no new errors); then the
      // confirmation.
      await confirmMerge(page);
      // The page shows the closed note ("Übernommen. <Name> hat den Vorschlag in main
      // übernommen.", its markup drawn as elements), and only open proposals carry actions.
      const merged = t("proposals.review.closed.merged", {
        name: OIDC_USERS.expert.name,
        target: "main",
      }).replace(/<\/?b>/g, "");
      await expect(page.getByText(merged, { exact: false })).toBeVisible();
      await expect(
        page.getByRole("button", { name: t("proposals.actions.merge.pending") }),
      ).toHaveCount(0);
      await expect(merge).toHaveCount(0);
      const detail = await page.request.get(`/api/v1/proposals/${proposal}`);
      expect(detail.status(), await detail.text()).toBe(200);
      expect(await detail.json()).toMatchObject({ number: proposal, status: "merged" });
      const main = await workspace(page, "main");
      expect(main.file(BPMN_FILE)).toContain(taskName);
      expect(main.file(C4V_FILE)).toContain(`step ${taskId}`);
    });

    await test.step("main's Order-to-Cash journey shows the task with its system badge", async () => {
      await page.goto(`/r/main/process/${PROCESS}`);
      await expect(page.getByRole("heading", { level: 1, name: "Order-to-Cash" })).toBeVisible();
      const flow = page.getByRole("region", { name: t("explore.journey.flow") });
      await expect(flow.locator(`.djs-element[data-element-id="${taskId}"]`)).toBeVisible();
      const overlays = overlaysOf(flow, taskId);
      await expect(overlays.getByRole("button", { name: taskName, exact: true })).toBeAttached();
      // Expert mode names the system by its DSL path.
      await expect(overlays.locator('[data-chip="systems"]')).toHaveText(SYSTEM.path);
      await expect(overlays.locator('[data-chip="unmapped"]')).toHaveCount(0);
    });
  });
});

test("a step of a process without a diagram links a process in the journey's form", async ({
  page,
}) => {
  await signIn(page, "keyuser-einkauf", `/r/main/process/${CALLED.id}`);
  const steps = page.getByRole("region", { name: t("explore.journey.flow") });
  await steps.getByRole("button", { name: /Wareneingang buchen/ }).click();
  await page.getByRole("button", { name: t("edit.forms.stepLinks.edit"), exact: true }).click();
  const form = page.getByRole("region", { name: t("edit.forms.stepLinks.label") });
  // The example's own call; the form keeps the step's other links beside it.
  await expect(calledProcessButton(form)).toContainText("Ware annehmen und einlagern · Logistik");
  await expect(form).toContainText(t("processEdit.link.callsHint"));
  const send = form.getByRole("button", { name: t("edit.submit.propose"), exact: true });
  await expect(send).toBeDisabled();

  await linkProcess(page, form, "produktion");
  await expect(calledProcessButton(form)).toContainText("Plan-to-Produce · Produktion");
  const changes = form.locator("[data-changes-line]");
  await expect(changes).toContainText("Plan-to-Produce");
  await expect(send).toBeEnabled();

  await linkProcess(page, form, t("processEdit.link.noProcess"));
  await expect(calledProcessButton(form)).toContainText(t("processEdit.link.chooseProcess"));
  await expect(changes).toContainText("Wareneingang buchen");
  await expect(changes).not.toContainText("Plan-to-Produce");
  await form.getByRole("button", { name: t("edit.panel.cancel"), exact: true }).click();
  await expect(form).toHaveCount(0);
});

// The step form's closed fields in Expert mode on a phone: where a name and its path do not fit side
// by side, the path gives way. The example's ids are short, so the test lengthens the shown ones.
test("a long path leaves a step field's name readable on a phone", async ({ page }) => {
  await page.route("**/api/v1/me/preferences", (route) =>
    route.fulfill({ json: { audience: "expert" } }),
  );
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, "expert", `/r/main/process/${CALLED.id}?step=wareneingang`);
  await page.getByRole("button", { name: t("edit.forms.stepLinks.edit"), exact: true }).click();
  const form = page.getByRole("region", { name: t("edit.forms.stepLinks.label") });
  const paths = form.locator("[data-field-path]");
  // System, Rolle and "Beschrieben in Prozess".
  await expect(paths).toHaveCount(3);
  const fields = await paths.evaluateAll((elements) =>
    elements.map((path) => {
      path.textContent = "erp_produktivsystem_werk_sued.materialwirtschaft_bestandsfuehrung";
      const name = path.previousElementSibling as HTMLElement;
      const field = path.closest("button") as HTMLElement;
      return {
        name: name.textContent,
        shown: name.clientWidth / Math.min(name.scrollWidth, field.clientWidth),
        overflow: field.scrollWidth - field.clientWidth,
      };
    }),
  );
  for (const { name, shown, overflow } of fields) {
    expect(shown, `the part of "${name}" that shows`).toBeGreaterThan(0.75);
    expect(overflow, `"${name}" stays in its field`).toBeLessThanOrEqual(0);
  }
  await form.getByRole("button", { name: t("edit.panel.cancel"), exact: true }).click();
  await expect(form).toHaveCount(0);
});

test("a process that leads back shows while editing and blocks nothing", async ({ page }) => {
  await page.route("**/api/v1/me/preferences", (route) =>
    route.fulfill({ json: { audience: "keyuser" } }),
  );
  // Procure-to-Pay names this process, so naming Procure-to-Pay here closes a loop.
  await signIn(page, "expert", "/r/main/process/ware_annehmen?step=einlagern");
  await page.getByRole("button", { name: t("edit.forms.stepLinks.edit"), exact: true }).click();
  const form = page.getByRole("region", { name: t("edit.forms.stepLinks.label") });
  await linkProcess(page, form, "procure");
  await expect(form.locator("[data-section-footer]")).toContainText(
    "Procure-to-Pay → Ware annehmen und einlagern → Procure-to-Pay",
  );
  await expect(
    form.getByRole("button", { name: t("edit.submit.proposeAsExpert"), exact: true }),
  ).toBeEnabled();
  await form.getByRole("button", { name: t("edit.panel.cancel"), exact: true }).click();
  await expect(form).toHaveCount(0);
});

test("the bpmn.io watermark stays visible and on top with the palette and context pad open, light and dark", async ({
  page,
}) => {
  // The theme preference is "system" by default: the page starts light, the toggle switches it.
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page, "expert", editUrl("main"));
  await page.goto(editUrl("main", "Task_Rechnung"));
  const diagram = page.getByRole("region", { name: t("processEdit.diagram.title") });
  const palette = diagram.locator(".djs-palette");
  const contextPad = diagram.locator(".djs-context-pad");
  const watermark = diagram.locator(".bjs-powered-by");
  const html = page.locator("html");

  await test.step("scroll the canvas until the context pad lies over the watermark", async () => {
    // `?task=` selected "Rechnung stellen", so its context pad is open beside it.
    await expect(contextPad).toBeVisible();
    await expect(watermark).toBeVisible();
    const pad = await centreOf(contextPad);
    const mark = await centreOf(watermark);
    const container = await centreOf(diagram.locator(".djs-container"));
    // diagram-js scrolls the canvas by 0.75 times the wheel's pixels, against the wheel.
    await page.mouse.move(container.x, container.y);
    await page.mouse.wheel((pad.x - mark.x) / 0.75, (pad.y - mark.y) / 0.75);
    await expect.poll(() => overlapping(contextPad, watermark)).toBe(true);
  });

  for (const theme of ["light", "dark"] as const) {
    await test.step(theme, async () => {
      if (theme === "dark") {
        await page.getByRole("button", { name: t("shell.theme.dark"), exact: true }).click();
        await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
      } else {
        await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/);
      }
      await expect(palette).toBeVisible();
      await expect(palette.locator('[data-action="create.task"]')).toBeVisible();
      await expect(contextPad.locator('[data-action="append.append-task"]')).toBeVisible();
      expect(await overlapping(contextPad, watermark)).toBe(true);
      await expect(watermark).toBeVisible();
      await expect(watermark).toHaveAttribute("href", /bpmn\.io/);
      // On top: the watermark, not the context pad over it, answers a hit test anywhere on it.
      expect(await watermarkOnTop(watermark)).toEqual([true, true, true, true, true]);
    });
  }
});

// A link to a task scrolls it into the canvas beside the palette. On the phone the strip
// right of the palette (126px) is narrower than a task with diagram-js's own scroll padding, which
// put the task's corner at (100, 100), mostly under the palette: the first task, which the start
// leaves past the canvas's right edge, and the last one, far right of it.
test("a link to a task shows it whole beside the palette and the watermark on a phone", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "expert", editUrl("main"));
  const diagram = page.getByRole("region", { name: t("processEdit.diagram.title") });
  for (const task of ["Task_Angebot", "Task_Rechnung"]) {
    await page.goto(editUrl("main", task));
    await expect(diagram.locator(`.djs-element[data-element-id="${task}"]`).first()).toBeVisible();
    await expect
      .poll(async () => shownBesidePalette(await measureModelerFit(diagram), task), {
        message: `${task} beside the palette`,
      })
      .toBe(true);
    const fit = await measureModelerFit(diagram);
    await info.attach(`scrolled-${task}.json`, {
      body: Buffer.from(JSON.stringify(fit, null, 2)),
      contentType: "application/json",
    });
    // The example has variable task widths. Verify readable 0.8 from the unscaled SVG
    // rectangle attribute, independently of the measured screen bounds; whole-fit checks stay.
    const unscaledWidth = Number(
      await diagram
        .locator(`.djs-element[data-element-id="${task}"] > .djs-visual > rect`)
        .getAttribute("width"),
    );
    expect(unscaledWidth).toBeGreaterThan(0);
    expect(fit.shapes.find(({ id }) => id === task)?.box.width).toBeCloseTo(unscaledWidth * 0.8, 0);
  }
});

// one test per panel, language and theme, each with a fresh page load: the modeler's first
// import fits the diagram (later ones keep the viewbox). The order-to-cash's whole fit is
// below the readable minimum in both panels, so it starts at 0.8 with the pool's edge right of the
// palette and both lanes' titles: on the desktop with the first task whole, on the phone, where
// the strip beside the palette is narrower than the titles and the first task together, with the
// start event (the first task is panned to).
for (const [panel, viewport] of [
  ["desktop", { width: 1440, height: 1000 }],
  ["narrow", { width: 390, height: 844 }],
] as const)
  for (const locale of ["de", "en"] as const)
    for (const theme of ["light", "dark"] as const)
      test(`the first fit shows the pool and lane titles and the flow beside the palette (${panel}, ${locale}, ${theme})`, async ({
        page,
      }, info) => {
        const name = `imported-${panel}-${locale}-${theme}`;
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript((locale) => {
          localStorage.setItem("c4v.locale", locale);
          // The designs' 64px rail beside the editor: the menu collapsed by the user.
          localStorage.setItem("c4v.navigation", "collapsed");
        }, locale);
        await signIn(page, "expert", editUrl("main"));
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        if (theme === "dark") await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
        else await expect(page.locator("html")).not.toHaveClass(/(^|\s)dark(\s|$)/);
        const text = locale === "de" ? t : tEn;
        const diagram = page.getByRole("region", { name: text("processEdit.diagram.title") });
        await expect(
          diagram.locator(`.djs-element[data-element-id="${AFTER}"]`).first(),
        ).toBeVisible();
        const fit = await expectFitClearOfPalette(
          diagram,
          info,
          name,
          ["Vertriebsinnendienst", "Versand"],
          panel === "desktop" ? "Task_Angebot" : undefined,
        );
        // At the readable minimum: a 100px task is drawn 80px wide, wherever it lies.
        expect(fit.shapes.find(({ id }) => id === "Task_Angebot")?.box.width).toBeCloseTo(80, 0);
        const start = fit.shapes.find(({ id }) => id === "StartEvent_Anfrage");
        expect(start, "the start event is drawn").toBeDefined();
        if (start) expect(insideBox(start.box, fit.canvas), "the start event in view").toBe(true);
        // The collapsed desktop rail stays beside the content. The phone's navigation is a
        // closed-by-default sheet; it does not take a row or column from the phone's editor.
        // The sheet holds the wide sidebar's labelled entries, not the icon rail.
        const navigation = page.getByRole("navigation", { name: text("shell.nav.label") });
        const content = await page.locator("#content").boundingBox();
        if (panel === "desktop") {
          const rail = await navigation.boundingBox();
          expect(rail?.width).toBeLessThan(70);
          expect(content?.x).toBeGreaterThanOrEqual((rail?.x ?? 0) + (rail?.width ?? 0) - 1);
        } else {
          await expect(navigation).toHaveCount(0);
          const menu = page.getByRole("button", { name: text("shell.nav.open"), exact: true });
          await expect(menu).toBeVisible();
          expect(content).not.toBeNull();
          expect(content?.x).toBeGreaterThanOrEqual(0);
          expect(content?.x).toBeLessThan(64);
          await menu.click();
          const sheet = page.getByRole("dialog", { name: text("shell.nav.label"), exact: true });
          await expect(sheet).toBeVisible();
          const entries = await navigation.boundingBox();
          expect(entries).not.toBeNull();
          expect(entries?.width).toBeGreaterThan(200);
          await expect(
            navigation.getByRole("link", { name: text("nav.processes"), exact: true }),
          ).toHaveText(text("nav.processes"));
          await expect(
            sheet.getByRole("button", { name: text("shell.nav.close"), exact: true }),
          ).toBeFocused();
          await page.keyboard.press("Escape");
          await expect(sheet).toBeHidden();
          await expect(menu).toBeFocused();
        }
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          ),
        ).toBe(true);
        await info.attach(`${name}.png`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
      });
