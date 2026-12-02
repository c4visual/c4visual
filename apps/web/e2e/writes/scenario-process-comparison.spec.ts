// A real BPMN-only scenario change has an accurate count and a read-only marked diagram.
// on the journey it opens, "Änderungen zeigen" marks the live Flow pane the same way, and
// task selection keeps working. No model/compare/file responses are intercepted, and no provider
// is called. The run owns its files and scenario.
import { CompareResponse } from "@c4visual/api-contract";
import { generateBpmn } from "@c4visual/bpmn";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId, workspace } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test("drawing-only scenario changes count once, show real marks and open the journey with the same direct baseline", async ({
  page,
  playwright,
}) => {
  const id = runId("flow_compare");
  const slug = id.replaceAll("_", "-");
  const ref = `scenario/${slug}`;
  const dslPath = `departments/vertrieb/${id}.c4v`;
  const bpmnPath = `departments/vertrieb/processes/${id}.bpmn`;
  const name = "Bestellung vergleichen";
  const diagram = (extra: boolean) => {
    const lane = `${id}_lane`;
    const chain = [`${id}_start`, `${id}_check`, ...(extra ? [`${id}_extra`] : []), `${id}_end`];
    const result = generateBpmn({
      id,
      name,
      department: "org:vertrieb",
      pool: { id: `${id}_pool` },
      lanes: [{ id: lane, name: "Vertrieb", performer: "org:vertrieb" }],
      nodes: [
        { id: `${id}_start`, kind: "noneStart", lane },
        { id: `${id}_check`, kind: "task", name: "Prüfen", lane },
        ...(extra ? [{ id: `${id}_extra`, kind: "task" as const, name: "Freigeben", lane }] : []),
        { id: `${id}_end`, kind: "noneEnd", lane },
      ],
      flows: chain.slice(1).map((target, index) => {
        const source = chain[index];
        if (source === undefined) throw new Error("Invalid flow-chain fixture");
        return { id: `${id}_f${index}`, source, target };
      }),
      openPoints: [],
    });
    if (!result.ok) throw new Error("Invalid comparison fixture");
    return result.xml;
  };
  let seeded = false;
  let created = false;
  try {
    await asAdmin(playwright, async (admin) => {
      const main = await workspace(admin, "main");
      const seed = await admin.post("/api/v1/refs/main/commits", {
        data: {
          expectedParent: main.commit,
          changes: {
            upsert: [
              {
                path: dslPath,
                // Two steps, the first on the start event so the drawing keeps its shapes: the
                // journey opens on that one, a click on the task opens the other.
                content: `department vertrieb {\n  process ${id} "${name}" {\n    bpmn "processes/${id}.bpmn"\n    step ${id}_start {\n      system crm\n    }\n    step ${id}_check {\n      system crm\n    }\n  }\n}\n`,
              },
              { path: bpmnPath, content: diagram(false) },
            ],
            delete: [],
          },
          message: `E2E ${id}: comparison base`,
          origin: "editor",
        },
      });
      expect(seed.status(), await seed.text()).toBe(201);
      seeded = true;
      const scenario = await admin.post("/api/v1/scenarios", {
        data: { name: slug, from: "main" },
      });
      expect(scenario.status(), await scenario.text()).toBe(201);
      created = true;
      const before = await workspace(admin, ref);
      const change = await admin.post(`/api/v1/refs/${encodeURIComponent(ref)}/commits`, {
        data: {
          expectedParent: before.commit,
          changes: { upsert: [{ path: bpmnPath, content: diagram(true) }], delete: [] },
          message: `E2E ${id}: drawing-only change`,
          origin: "editor",
        },
      });
      expect(change.status(), await change.text()).toBe(201);
      const comparison = await admin.get("/api/v1/compare", {
        params: { base: "main", head: ref, mode: "direct" },
      });
      expect(comparison.status(), await comparison.text()).toBe(200);
      const answer = CompareResponse.parse(await comparison.json());
      expect(answer.diff.added).toEqual([]);
      expect(answer.diff.removed).toEqual([]);
      expect(answer.diff.changed).toEqual([]);
      expect(answer.changeCount).toBe(1);
      expect(answer.diagrams).toEqual([
        { process: `process:${id}`, bpmnFile: bpmnPath, file: "modified", comparison: "available" },
      ]);
    });
    await signIn(page, "viewer");
    await page.goto(`/r/${encodeURIComponent(ref)}/landscape?compare=main&changeList=true`);
    const panel = page.locator("#comparison-changes");
    await expect(panel).toBeVisible();
    const drawing = panel.locator(`[data-process-change="process:${id}"]`);
    const figure = drawing.getByRole("figure", {
      name: t("scenarios.changes.diagramLabel", { name }),
      exact: true,
    });
    await expect(figure).toBeVisible();
    const measure = () =>
      figure.evaluate(
        (root, ids) => {
          const box = (element: Element) => {
            const value = element.getBoundingClientRect();
            return { x: value.x, y: value.y, width: value.width, height: value.height };
          };
          const canvas = root.querySelector(".djs-container");
          if (canvas === null) throw new Error("Comparison canvas is missing");
          const task = (id: string) => {
            const shape = root.querySelector(`.djs-shape[data-element-id="${id}"]`);
            const rect = shape?.querySelector(":scope > .djs-visual > rect");
            const label = shape?.querySelector<SVGTextElement>(":scope > .djs-visual > text");
            const matrix = label?.getScreenCTM();
            if (!rect || !label || !matrix)
              throw new Error("Comparison task text/geometry is missing");
            const zoom = Math.hypot(matrix.c, matrix.d);
            return {
              bounds: box(rect),
              zoom,
              physicalFontPx: Number.parseFloat(getComputedStyle(label).fontSize) * zoom,
            };
          };
          return { canvas: box(canvas), first: task(ids.first), next: task(ids.next) };
        },
        { first: `${id}_check`, next: `${id}_extra` },
      );
    const first = figure.locator(`button[data-bpmn-id="${id}_check"]`);
    const next = figure.locator(`button[data-bpmn-id="${id}_extra"]`);
    await expect(first).toBeVisible();
    const initial = await measure();
    // The existing READABLE_ZOOM is 0.8: 12px task/chip text physically renders at 9.6px.
    // Measure before focus, pan or an explicit Fit/zoom control can change the initial viewport.
    expect(initial.first.zoom).toBeCloseTo(0.8, 3);
    expect(initial.first.physicalFontPx).toBeGreaterThanOrEqual(9.5);
    expect(initial.first.bounds.x).toBeGreaterThanOrEqual(initial.canvas.x);
    expect(initial.first.bounds.x + initial.first.bounds.width).toBeLessThanOrEqual(
      initial.canvas.x + initial.canvas.width,
    );
    expect(initial.next.bounds.x + initial.next.bounds.width).toBeGreaterThan(
      initial.canvas.x + initial.canvas.width,
    );
    await first.focus();
    await page.keyboard.press("Tab");
    await expect(next).toBeFocused();
    const panned = await measure();
    expect(panned.next.zoom).toBeCloseTo(initial.first.zoom, 3);
    expect(panned.next.physicalFontPx).toBeGreaterThanOrEqual(9.5);
    expect(panned.next.bounds.x).toBeGreaterThanOrEqual(panned.canvas.x);
    expect(panned.next.bounds.x + panned.next.bounds.width).toBeLessThanOrEqual(
      panned.canvas.x + panned.canvas.width,
    );
    const slot = figure.locator(".c4v-bpmn-slot", {
      has: page.locator(`button[data-bpmn-id="${id}_extra"]`),
    });
    const added = slot.locator('[data-change="added"]');
    await expect(added).toBeVisible();
    const chipFont = await added.evaluate(
      (element) =>
        (Number.parseFloat(getComputedStyle(element).fontSize) *
          element.getBoundingClientRect().height) /
        (element as HTMLElement).offsetHeight,
    );
    expect(chipFont).toBeGreaterThanOrEqual(9.5);
    await expect(figure.locator(".bjs-powered-by")).toBeVisible();
    await expect(
      figure.getByRole("button", { name: t("canvas.controls.zoomIn"), exact: true }),
    ).toBeVisible();
    await expect(
      figure.getByRole("button", { name: t("canvas.controls.zoomOut"), exact: true }),
    ).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    // Explicit Fit retains its existing whole-diagram meaning; only the first import opts in.
    await figure.getByRole("button", { name: t("canvas.controls.fitView"), exact: true }).click();
    const fitted = await measure();
    expect(fitted.next.bounds.x).toBeGreaterThanOrEqual(fitted.canvas.x);
    expect(fitted.next.bounds.x + fitted.next.bounds.width).toBeLessThanOrEqual(
      fitted.canvas.x + fitted.canvas.width,
    );
    const link = drawing.getByRole("link", {
      name: t("scenarios.changes.openProcess", { name }),
      exact: true,
    });
    await expect(link).toHaveAttribute(
      "href",
      `/r/${encodeURIComponent(ref)}/process/${id}?compare=main`,
    );
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/process/${id}\\?compare=main$`));
    await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
    // Until "Änderungen zeigen" is on, the live Flow is unmarked.
    const flow = page.getByRole("figure", {
      name: t("explore.journey.bpmnLabel", { name }),
      exact: true,
    });
    await expect(flow.locator(`button[data-bpmn-id="${id}_extra"]`)).toBeVisible();
    await expect(flow.locator('.c4v-bpmn-slot [data-change="added"]')).toHaveCount(0);
    await expect(flow.locator('[data-legend="changes"]')).toHaveCount(0);
    // The header toggle marks the live Flow with the review's chip, outline and legend line.
    await page.getByRole("button", { name: t("scenarios.changes.show"), exact: true }).click();
    await expect(page).toHaveURL(/changes=true/);
    const extraSlot = flow.locator(".c4v-bpmn-slot", {
      has: page.locator(`button[data-bpmn-id="${id}_extra"]`),
    });
    await expect(extraSlot.locator('[data-change="added"]')).toBeVisible();
    await expect(
      flow.locator(`.djs-shape.c4v-bpmn-changed[data-element-id="${id}_extra"]`),
    ).toHaveCount(1);
    await expect(
      flow.locator(`.djs-shape.c4v-bpmn-changed[data-element-id="${id}_check"]`),
    ).toHaveCount(0);
    await expect(flow.locator('[data-legend="changes"]')).toContainText(
      t("bpmn.change.legend", { against: "main" }),
    );
    // Selecting a task (the card in the SVG, through its overlay) still opens its details and
    // moves the highlight there beside the marks: the journey opens on the first step.
    await expect(flow.locator(`button[data-bpmn-id="${id}_start"]`)).toHaveAttribute(
      "aria-current",
      "true",
    );
    await flow.locator(`.djs-element[data-element-id="${id}_check"]`).click();
    await expect(flow.locator(`button[data-bpmn-id="${id}_check"]`)).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(flow.locator(`button[data-bpmn-id="${id}_start"]`)).not.toHaveAttribute(
      "aria-current",
    );
    await expect(
      page
        .getByRole("region", { name: t("explore.journey.step.label"), exact: true })
        .getByRole("heading", { level: 2, name: "Prüfen" }),
    ).toBeVisible();
    await expect(
      flow.locator(`.djs-shape.c4v-bpmn-highlight[data-element-id="${id}_check"]`),
    ).toHaveCount(1);
    await expect(extraSlot.locator('[data-change="added"]')).toBeVisible();
  } finally {
    await asAdmin(playwright, async (admin) => {
      if (created) {
        const archived = await admin.post(`/api/v1/scenarios/${slug}/archive`);
        expect(archived.status(), await archived.text()).toBe(200);
      }
      if (seeded) {
        const main = await workspace(admin, "main");
        const cleanup = await admin.post("/api/v1/refs/main/commits", {
          data: {
            expectedParent: main.commit,
            changes: {
              upsert: [],
              delete: [dslPath, bpmnPath].filter((path) => main.files.has(path)),
            },
            message: `E2E ${id}: cleanup`,
            origin: "editor",
          },
        });
        expect(cleanup.status(), await cleanup.text()).toBe(201);
      }
    });
  }
});
