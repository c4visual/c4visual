// The generator-owned fixtures are pinned byte-for-byte by generate.test.ts. Import
// them into the real modeler, inspect rendered long DE/EN labels, rename a task and save a
// proposal. Run-unique IDs/files keep this proof independent of other write specs and demo data.
// The loop around a parallel block (`flows`) comes with its repeat flow and both answers.
import { readFileSync } from "node:fs";
import { flowGraph, parseBpmn, stepOrder } from "@c4visual/bpmn";
import type { Locator } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId, workspace } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });

const FIXTURES = {
  joined: {
    steps: ["Task_A_0_nested", "Task_B_0_nested", "Task_B_0"],
    english: "Task_B_0_nested",
    labels: [
      "Split_0",
      "Split_0_nested",
      "Branch_A_0",
      "Branch_B_0",
      "Branch_A_0_nested",
      "Branch_B_0_nested",
    ],
  },
  terminal: {
    steps: ["Task_A_0_nested", "Task_B_0_nested", "Task_B_0"],
    english: "Task_B_0_nested",
    labels: [
      "Split_0",
      "Split_0_nested",
      "Branch_A_0",
      "Branch_B_0",
      "Branch_A_0_nested",
      "Branch_B_0_nested",
    ],
  },
  flows: {
    steps: ["Task_A_Docs", "Task_B_Price", "Task_Check", "Task_Send"],
    english: "Task_B_Price",
    labels: ["Split_Parallel", "Split_Loop", "Repeat", "Leave"],
  },
} as const;

for (const kind of ["joined", "terminal", "flows"] as const) {
  const shape = FIXTURES[kind];
  test(`generated ${kind} ${kind === "flows" ? "loop and parallel" : "nested"} diagram imports, renders and saves`, async ({
    page,
    playwright,
  }, testInfo) => {
    const id = runId("generated");
    const prefix = `${id}_`;
    const process = `${prefix}Process`;
    const task = `${prefix}${shape.steps[0]}`;
    const bpmnPath = `departments/vertrieb/processes/${id}.bpmn`;
    const dslPath = `departments/vertrieb/${id}.c4v`;
    const name = `Generated ${id}`;
    const rename = `Geprüfte Anfrage ${id}`;
    const fixture = readFileSync(
      new URL(
        `../../../../packages/bpmn/test/fixtures/generated-interview-${kind}.bpmn`,
        import.meta.url,
      ),
      "utf8",
    );
    const original = fixture.replaceAll("Draft_", prefix);
    const dsl = `department vertrieb {
  process ${process} "${name}" {
    bpmn "processes/${id}.bpmn"
    lane ${prefix}Lane_Sales { role innendienst }
    lane ${prefix}Lane_Unknown { department vertrieb }
${shape.steps.map((step) => `    step ${prefix}${step} { manual }`).join("\n")}
  }
}
`;
    let proposal = 0;
    await asAdmin(playwright, async (admin) => {
      const before = await workspace(admin, "main");
      const response = await admin.post("/api/v1/refs/main/commits", {
        data: {
          expectedParent: before.commit,
          changes: {
            upsert: [
              { path: dslPath, content: dsl },
              { path: bpmnPath, content: original },
            ],
            delete: [],
          },
          message: `E2E ${id}: generated BPMN`,
          origin: "editor",
        },
      });
      expect(response.status(), await response.text()).toBe(201);
    });
    try {
      await page.setViewportSize({ width: 7200, height: 2600 });
      await signIn(page, "keyuser-vertrieb", `/r/main/process/${process}/edit`);
      const diagram = page.getByRole("region", { name: t("processEdit.diagram.title") });
      // A real wheel-pan that brings an element to the canvas centre. The pointer wheels over
      // the canvas centre, or with `overTarget` over the element itself: a selected task's
      // context pad may lie over the centre, and a wheel over the pad scrolls the page
      // instead of panning the diagram.
      const wheelToCentre = async (target: Locator, overTarget = false) => {
        const canvas = await diagram.locator(".djs-container").boundingBox();
        const box = await target.boundingBox();
        if (!canvas || !box) throw Error(`Missing rendered element ${target}`);
        const center = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };
        const pointer = overTarget
          ? { x: box.x + box.width / 2, y: box.y + box.height / 2 }
          : center;
        await page.mouse.move(pointer.x, pointer.y);
        // diagram-js's ordinary wheel pans at the configured default scale of 0.75.
        await page.mouse.wheel(
          (box.x + box.width / 2 - center.x) / 0.75,
          (box.y + box.height / 2 - center.y) / 0.75,
        );
        await expect
          .poll(async () => {
            const now = await target.boundingBox();
            return now
              ? Math.abs(now.x + now.width / 2 - center.x) +
                  Math.abs(now.y + now.height / 2 - center.y)
              : Infinity;
          })
          .toBeLessThan(3);
      };
      await expect(diagram.locator(`.djs-element[data-element-id="${task}"]`)).toBeAttached();
      // A large review image retains readable text at near-natural scale. The ordinary
      // viewport below still exercises editing and the visible/interactive attribution.
      const labelProblems = await diagram.evaluate((root) => {
        const shapeGroups = [...root.querySelectorAll<SVGGElement>(".djs-shape[data-element-id]")];
        const nodes = shapeGroups.filter(
          (group) =>
            /(?:Task_|Split_|Join_|Start|End)/.test(group.dataset.elementId ?? "") &&
            !group.dataset.elementId?.endsWith("_label"),
        );
        const text = shapeGroups.flatMap((group) =>
          [...group.querySelectorAll<SVGTextElement>(":scope > .djs-visual > text")].map(
            (label) => ({
              id: group.dataset.elementId ?? "",
              box: label.getBoundingClientRect(),
              element: label,
            }),
          ),
        );
        const overlaps = (a: DOMRect, b: DOMRect) =>
          a.left < b.right - 0.5 &&
          b.left < a.right - 0.5 &&
          a.top < b.bottom - 0.5 &&
          b.top < a.bottom - 0.5;
        const problems: string[] = [];
        for (const label of text) {
          for (const node of nodes) {
            const visual = node.querySelector(":scope > .djs-visual > :first-child");
            if (label.id === node.dataset.elementId) {
              if (visual && label.id.includes("Task_")) {
                const box = visual.getBoundingClientRect();
                if (
                  label.box.left < box.left ||
                  label.box.right > box.right ||
                  label.box.top < box.top ||
                  label.box.bottom > box.bottom
                )
                  problems.push(`${label.id} text overflows task`);
              }
              continue;
            }
            if (visual && overlaps(label.box, visual.getBoundingClientRect()))
              problems.push(`${label.id} overlaps ${node.dataset.elementId}`);
          }
        }
        for (let first = 0; first < text.length; first++)
          for (let second = first + 1; second < text.length; second++) {
            const a = text[first];
            const b = text[second];
            if (a && b && overlaps(a.box, b.box)) problems.push(`${a.id} label overlaps ${b.id}`);
          }
        for (const path of root.querySelectorAll<SVGPathElement>(
          ".djs-connection > .djs-visual > path",
        )) {
          const matrix = path.getScreenCTM();
          if (!matrix) {
            problems.push("Connector has no screen transform");
            continue;
          }
          const length = path.getTotalLength();
          const hitLabels = new Set<string>();
          for (let distance = 0; distance <= length; distance += 2) {
            const point = path.getPointAtLength(distance).matrixTransform(matrix);
            for (const label of text)
              if (
                point.x > label.box.left + 0.5 &&
                point.x < label.box.right - 0.5 &&
                point.y > label.box.top + 0.5 &&
                point.y < label.box.bottom - 0.5
              )
                hitLabels.add(label.id);
          }
          for (const label of hitLabels) problems.push(`Connector crosses rendered text ${label}`);
        }
        const rect = (box: DOMRect | SVGRect | undefined) =>
          box ? { x: box.x, y: box.y, width: box.width, height: box.height } : undefined;
        const diagnostics = {
          fontsStatus: document.fonts.status,
          fontLoaded: document.fonts.check('12px "IBM Plex Sans"'),
          tasks: text
            .filter(({ id }) => id.includes("Task_"))
            .map(({ id, box, element }) => {
              const shape = nodes
                .find((node) => node.dataset.elementId === id)
                ?.querySelector<SVGGraphicsElement>(":scope > .djs-visual > :first-child");
              const style = getComputedStyle(element);
              return {
                id,
                textScreen: box.toJSON(),
                textLocal: rect(element.getBBox()),
                shapeScreen: shape?.getBoundingClientRect().toJSON(),
                shapeLocal: rect(shape?.getBBox()),
                matrix: element.getScreenCTM()?.toString(),
                font: style.font,
                letterSpacing: style.letterSpacing,
                lines: [...element.querySelectorAll("tspan")].map((span) => ({
                  text: span.textContent,
                  x: span.getAttribute("x"),
                  width: span.getComputedTextLength(),
                })),
              };
            }),
        };
        return { count: text.length, problems, diagnostics };
      });
      expect(labelProblems.count).toBeGreaterThan(10);
      expect(labelProblems.problems, JSON.stringify(labelProblems.diagnostics)).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath(`generated-${kind}-overview.png`),
        fullPage: true,
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      for (const [element, screenshot] of [
        [`${prefix}${shape.english}`, "long-english-task.png"],
        [task, "long-german-task.png"],
      ]) {
        await page.goto(`/r/main/process/${process}/edit?task=${element}`);
        const visual = diagram.locator(`.djs-element[data-element-id="${element}"] > .djs-visual`);
        await expect(visual).toBeVisible();
        // The deep link selects the task and shows its context pad whole inside the canvas, also
        // when the task lies flush with the canvas's edge (the flows fixture's first task starts
        // 4px above the lower edge, where its pad would continue past it).
        const drawing = diagram.locator(".djs-container");
        const pad = diagram.locator(".djs-context-pad.open");
        await expect(pad).toBeVisible();
        await expect
          .poll(async () => {
            const [box, frame] = [await pad.boundingBox(), await drawing.boundingBox()];
            if (box === null || frame === null) return false;
            return (
              box.x >= frame.x &&
              box.y >= frame.y &&
              box.x + box.width <= frame.x + frame.width &&
              box.y + box.height <= frame.y + frame.height
            );
          })
          .toBe(true);
        // The deep link moves the task only as far as its context pad needs; the
        // zoom below can still push it over the canvas's edge. Playwright scrolls a
        // clipped element into view before it hovers or captures it, and that scrolls bpmn-js's
        // HTML canvas (overflow hidden), not the diagram; a later pan resets that scroll, and
        // the pan to a label below would miss its target by it. So the task comes to the centre
        // first, where the zoom keeps it whole. The wheel goes over the task, beside its pad.
        await wheelToCentre(diagram.locator(`.djs-element[data-element-id="${element}"]`), true);
        // Real mouse-wheel zoom, anchored at the selected task, retains natural-size
        // review images even though the editor's overview is bounded to 480px high.
        await diagram.locator(`.djs-element[data-element-id="${element}"]`).hover();
        await page.keyboard.down("Control");
        try {
          for (let step = 0; step < 20; step++) {
            if (((await visual.boundingBox())?.width ?? 0) >= 285) break;
            await page.mouse.wheel(0, -200);
          }
        } finally {
          await page.keyboard.up("Control");
        }
        expect((await visual.boundingBox())?.width).toBeGreaterThanOrEqual(285);
        await visual.screenshot({ path: testInfo.outputPath(screenshot ?? "task.png") });
      }
      for (const element of shape.labels) {
        const label = diagram.locator(`.djs-element[data-element-id="${prefix}${element}_label"]`);
        await expect(label).toBeAttached();
        await wheelToCentre(label);
        // The HTML canvas is still at its origin: only the diagram was panned.
        expect(
          await diagram
            .locator(".djs-container")
            .evaluate((canvas) => [canvas.scrollLeft, canvas.scrollTop]),
        ).toEqual([0, 0]);
        await label.screenshot({ path: testInfo.outputPath(`${element}-label.png`) });
      }
      // Return to the editable task through the same real wheel-pan interaction.
      const taskBox = await diagram
        .locator(`.djs-element[data-element-id="${task}"]`)
        .boundingBox();
      const canvasBox = await diagram.locator(".djs-container").boundingBox();
      if (!taskBox || !canvasBox) throw Error("Missing task after label inspection");
      await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
      await page.mouse.wheel(
        (taskBox.x + taskBox.width / 2 - canvasBox.x - canvasBox.width / 2) / 0.75,
        (taskBox.y + taskBox.height / 2 - canvasBox.y - canvasBox.height / 2) / 0.75,
      );
      const watermark = diagram.locator(".bjs-powered-by");
      await expect(watermark).toBeVisible();
      // The diagram pane follows the drawing up to the window's height (2026-11-17), so at
      // 1440 × 900 its bottom corner, where the watermark sits, lies below the page's fold: the
      // page is scrolled to it, as a reader would, before the hit test.
      await watermark.scrollIntoViewIfNeeded();
      expect(
        await watermark.evaluate((link) => {
          const box = link.getBoundingClientRect();
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return hit !== null && link.contains(hit);
        }),
      ).toBe(true);
      await diagram.locator(`.djs-element[data-element-id="${task}"]`).dblclick();
      const edit = diagram.locator(".djs-direct-editing-parent");
      await expect(edit).toBeVisible();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type(rename);
      await page.keyboard.press("Enter");
      await expect(edit).toBeHidden();
      await page
        .getByRole("region", { name: t("processEdit.save.label") })
        .getByRole("button", { name: t("editor.save.action"), exact: true })
        .click();
      const dialog = page.getByRole("dialog", { name: t("editor.save.propose") });
      await expect(dialog.getByText(t("editor.save.gate.ok"), { exact: true })).toBeVisible();
      await dialog
        .getByLabel(t("processEdit.saveDialog.titleLabel"), { exact: true })
        .fill(`E2E ${id}: generated diagram renamed`);
      await dialog
        .getByRole("button", { name: t("processEdit.saveDialog.send"), exact: true })
        .click();
      await expect(page).toHaveURL(new RegExp(`/r/proposal%2F(\\d+)/process/${process}$`));
      proposal = Number(/proposal%2F(\d+)/.exec(page.url())?.[1]);
      expect(proposal).toBeGreaterThan(0);
      const saved = (await workspace(page, `proposal/${proposal}`)).files.get(bpmnPath);
      expect(saved).toBeDefined();
      expect(saved).toContain(rename);
      expect(saved).not.toMatch(
        /metadata_only|extensionElements|manualTask|dataObject|messageFlow/,
      );
      // The real parser/analysis sees exactly the same node, lane and flow identities
      // after bpmn-js saveXML, including separately terminal branches.
      const before = await parseBpmn(original);
      const after = await parseBpmn(saved ?? "");
      if (!before.ok || !after.ok) throw Error("Generated/modeler-saved XML did not parse");
      expect(after.warnings).toEqual([]);
      expect(after.document.flowNodes.map(({ id, type, lane }) => ({ id, type, lane }))).toEqual(
        before.document.flowNodes.map(({ id, type, lane }) => ({ id, type, lane })),
      );
      expect(after.document.sequenceFlows).toEqual(before.document.sequenceFlows);
      expect(after.document.lanes).toEqual(before.document.lanes);
      expect(stepOrder(after.document)).toEqual(stepOrder(before.document));
      expect(flowGraph(after.document)).toEqual(flowGraph(before.document));
      expect(after.document.flowNodes.find(({ id }) => id === task)?.name).toBe(rename);
      expect((await workspace(page, "main")).files.get(bpmnPath)).toBe(original);
    } finally {
      await asAdmin(playwright, async (admin) => {
        if (proposal) {
          const declined = await admin.post(`/api/v1/proposals/${proposal}/decline`, {
            data: { reason: `E2E ${id}: clean up` },
          });
          expect(declined.status(), await declined.text()).toBe(200);
        }
        const before = await workspace(admin, "main");
        const response = await admin.post("/api/v1/refs/main/commits", {
          data: {
            expectedParent: before.commit,
            changes: { upsert: [], delete: [dslPath, bpmnPath] },
            message: `E2E ${id}: clean up generated diagram`,
            origin: "editor",
          },
        });
        expect(response.status(), await response.text()).toBe(201);
      });
    }
  });
}
