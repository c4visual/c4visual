// Actual browser worker → modeler → proposal/CAS, in an isolated E2E deployment.
// Fixtures are run-unique authored DSL. No provider calls and no fake save responses.
import { generateBpmn, parseBpmn, stepOrder } from "@c4visual/bpmn";
import type { Locator, PlaywrightWorkerArgs, TestInfo } from "@playwright/test";
import { expectFitClearOfPalette } from "../support/modeler-fit";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t, tEn } from "../support/texts";
import { asAdmin, runId, workspace } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
function fixture() {
  const id = runId("dsl_diagram");
  const dslPath = `departments/vertrieb/${id}.c4v`;
  const bpmnPath = `departments/vertrieb/processes/${id}.bpmn`;
  const steps = `    // Keep authored order, IDs, links and manual intent.
    step ${id}_z "Anfrage prüfen / Check request" { system crm writes angebot role innendienst manual }
    step ${id}_a "Angebot erfassen / Record quote" { system crm reads angebot role aussendienst }
`;
  const dsl = `department vertrieb {
  process ${id} "Vorhandener Ablauf / Existing process" {
    category support
${steps}  }
}
`;
  return { id, dslPath, bpmnPath, dsl, steps };
}
async function seed(
  playwright: PlaywrightWorkerArgs["playwright"],
  value: ReturnType<typeof fixture>,
) {
  return asAdmin(playwright, async (admin) => {
    const before = await workspace(admin, "main");
    const response = await admin.post("/api/v1/refs/main/commits", {
      data: {
        expectedParent: before.commit,
        changes: { upsert: [{ path: value.dslPath, content: value.dsl }], delete: [] },
        message: `E2E ${value.id}: DSL-only process`,
        origin: "editor",
      },
    });
    expect(response.status(), await response.text()).toBe(201);
    return (await workspace(admin, "main")).commit;
  });
}
async function cleanup(
  playwright: PlaywrightWorkerArgs["playwright"],
  value: ReturnType<typeof fixture>,
  proposal = 0,
) {
  await asAdmin(playwright, async (admin) => {
    if (proposal) {
      const response = await admin.post(`/api/v1/proposals/${proposal}/decline`, {
        data: { reason: `E2E ${value.id}: cleanup` },
      });
      expect(response.status(), await response.text()).toBe(200);
    }
    const before = await workspace(admin, "main");
    const remove = [value.dslPath, value.bpmnPath].filter((path) => before.files.has(path));
    const response = await admin.post("/api/v1/refs/main/commits", {
      data: {
        expectedParent: before.commit,
        changes: { upsert: [], delete: remove },
        message: `E2E ${value.id}: cleanup`,
        origin: "editor",
      },
    });
    expect(response.status(), await response.text()).toBe(201);
  });
}

/** Validation-only native first-fit evidence: no canvas zoom, pan or layout mutation. */
async function measureInitialFit(diagram: Locator, id: string, info: TestInfo, name: string) {
  const metrics = await diagram.evaluate((root, id) => {
    const rect = (element: Element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    const palette = root.querySelector<HTMLElement>(".djs-palette");
    const start = root.querySelector<SVGGElement>('.djs-shape[data-element-id="Start"]');
    const circle = start?.querySelector<SVGCircleElement>(":scope > .djs-visual > circle");
    if (!palette || !start || !circle) throw new Error("Initial-fit palette/start fixture missing");
    const paletteBox = rect(palette);
    const startBox = rect(circle);
    const overlaps = (a: ReturnType<typeof rect>, b: ReturnType<typeof rect>) =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    const hit = document.elementFromPoint(
      startBox.x + startBox.width / 2,
      startBox.y + startBox.height / 2,
    );
    const startReceivesHit =
      hit !== null &&
      (start.contains(hit) ||
        hit.closest("[data-bpmn-id]")?.getAttribute("data-bpmn-id") === "Start");
    const tasks = [`${id}_z`, `${id}_a`].map((task) => {
      const shape = root.querySelector<SVGGElement>(`.djs-shape[data-element-id="${task}"]`);
      const label = shape?.querySelector<SVGTextElement>(":scope > .djs-visual > text");
      const matrix = label?.getScreenCTM();
      if (!shape || !label || !matrix) throw new Error("Task label fixture missing");
      const font = Number.parseFloat(getComputedStyle(label).fontSize);
      const scale = Math.hypot(matrix.c, matrix.d);
      const overlay = root.querySelector<HTMLElement>(`.djs-overlays[data-container-id="${task}"]`);
      if (!overlay) throw new Error("Task badge fixture missing");
      const badges = [
        ...overlay.querySelectorAll<HTMLElement>(
          '[data-chip="systems"] > span, [aria-hidden="true"] span.truncate',
        ),
      ].map((badge) => {
        const bounds = rect(badge);
        const ratio = badge.offsetHeight > 0 ? bounds.height / badge.offsetHeight : 0;
        return {
          text: badge.textContent,
          bounds,
          cssFontPx: Number.parseFloat(getComputedStyle(badge).fontSize),
          renderedFontPx: Number.parseFloat(getComputedStyle(badge).fontSize) * ratio,
        };
      });
      return {
        id: task,
        text: label.textContent,
        bounds: rect(label),
        cssFontPx: font,
        renderedFontPx: font * scale,
        scale,
        badges,
      };
    });
    return {
      viewport: { width: innerWidth, height: innerHeight },
      palette: paletteBox,
      start: startBox,
      paletteOverlapsStart: overlaps(paletteBox, startBox),
      startReceivesHit,
      tasks,
    };
  }, id);
  await info.attach(name, {
    body: Buffer.from(JSON.stringify(metrics, null, 2)),
    contentType: "application/json",
  });
  expect(metrics.paletteOverlapsStart).toBe(false);
  expect(metrics.startReceivesHit).toBe(true);
  for (const task of metrics.tasks) {
    // A bounded two-task fixture floor, not a promise for all diagrams. Its whole fit
    // beside the palette (about 8.3px) is below the editor's readable minimum, so it
    // starts at 0.8 (9.6px) at its first task.
    expect(task.renderedFontPx).toBeGreaterThanOrEqual(9);
    expect(task.badges).toHaveLength(2);
    for (const badge of task.badges) expect(badge.renderedFontPx).toBeGreaterThanOrEqual(9);
  }
  // The lane titles (the fixture's two roles) and the flow lie beside the palette:
  // the first task is in view.
  await expectFitClearOfPalette(
    diagram,
    info,
    `${name}-lanes`,
    ["Vertriebsinnendienst", "Außendienst"],
    `${id}_z`,
  );
}

for (const locale of ["de", "en"] as const)
  for (const theme of ["light", "dark"] as const) {
    test(`DSL preview, discard and real proposal (${locale}, ${theme})`, async ({
      page,
      playwright,
    }, info) => {
      const text = locale === "de" ? t : tEn;
      const value = fixture();
      const base = await seed(playwright, value);
      let proposal = 0;
      const workerErrors: string[] = [];
      const workers: string[] = [];
      page.on("worker", (worker) => {
        workers.push(worker.url());
        worker.on("console", (message) => {
          if (message.type() === "error") workerErrors.push(message.text());
        });
      });
      try {
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript((locale) => localStorage.setItem("c4v.locale", locale), locale);
        await signIn(page, "keyuser-vertrieb", `/r/main/process/${value.id}`);
        await page
          .getByRole("link", { name: text("processEdit.entry.generator"), exact: true })
          .click();
        const generate = page.getByRole("button", {
          name: text("processEdit.entry.generator"),
          exact: true,
        });
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        if (theme === "dark") await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
        else await expect(page.locator("html")).not.toHaveClass(/(^|\s)dark(\s|$)/);
        await expect(generate).toBeEnabled();
        await expect(generate).toHaveCSS("min-height", "40px");
        await expect(page.locator(".bjs-container")).toHaveCount(0);
        await page.setViewportSize({ width: 390, height: 844 });
        await info.attach(`generator-${locale}-${theme}-narrow`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
        await page.setViewportSize({ width: 1440, height: 1000 });
        await generate.click();
        const diagram = page.getByRole("region", { name: text("processEdit.diagram.title") });
        await expect(
          diagram.locator(`.djs-element[data-element-id="${value.id}_z"]`).first(),
        ).toBeVisible();
        await expect(
          diagram.locator(`.djs-element[data-element-id="${value.id}_a"]`).first(),
        ).toBeAttached();
        const linked = diagram.locator(`.djs-overlays[data-container-id="${value.id}_a"]`);
        await expect(linked.locator('[data-chip="systems"]')).toHaveText("CRM");
        await expect(linked.locator('[data-chip="unmapped"]')).toHaveCount(0);
        await expect(linked).toContainText("Angebot");
        expect(workers.some((url) => url.includes("process-diagram.worker"))).toBe(true);
        await measureInitialFit(diagram, value.id, info, `initial-fit-${locale}-${theme}`);
        await info.attach(`generated-${locale}-${theme}-desktop`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
        const bar = page.getByRole("region", { name: text("processEdit.save.label") });
        await bar
          .getByRole("button", { name: text("processEdit.save.discard"), exact: true })
          .click();
        // "Verwerfen" asks first.
        await page
          .getByRole("dialog", { name: text("processEdit.leave.title") })
          .getByRole("button", { name: text("processEdit.leave.discard"), exact: true })
          .click();
        await expect(generate).toBeVisible();
        await expect(page.locator(".bjs-container")).toHaveCount(0);
        expect((await workspace(page, "main")).commit).toBe(base);
        await generate.click();
        await expect(
          diagram.locator(`.djs-element[data-element-id="${value.id}_z"]`).first(),
        ).toBeVisible();
        await expect(
          bar.getByRole("button", { name: text("editor.save.action"), exact: true }),
        ).toBeEnabled();
        await bar.getByRole("button", { name: text("editor.save.action"), exact: true }).click();
        const dialog = page.getByRole("dialog", { name: text("editor.save.propose") });
        await expect(dialog.getByText(text("editor.save.gate.ok"), { exact: true })).toBeVisible();
        await expect(
          dialog.getByText(text("processEdit.saveDialog.diagramGenerated"), { exact: true }),
        ).toBeVisible();
        await dialog
          .getByLabel(text("processEdit.saveDialog.titleLabel"), { exact: true })
          .fill(`E2E ${value.id}: generate existing process`);
        await dialog
          .getByRole("button", { name: text("processEdit.saveDialog.send"), exact: true })
          .click();
        await expect(page).toHaveURL(new RegExp(`/r/proposal%2F(\\d+)/process/${value.id}$`));
        proposal = Number(/proposal%2F(\d+)/.exec(page.url())?.[1]);
        expect(proposal).toBeGreaterThan(0);
        const saved = await workspace(page, `proposal/${proposal}`);
        expect(saved.files.get(value.dslPath)).toContain(value.steps);
        const xml = saved.files.get(value.bpmnPath);
        const parsed = await parseBpmn(xml ?? "");
        if (!parsed.ok) throw new Error("Saved generated diagram does not parse");
        expect(
          stepOrder(parsed.document).filter((id) =>
            [`${value.id}_z`, `${value.id}_a`].includes(id),
          ),
        ).toEqual([`${value.id}_z`, `${value.id}_a`]);
        const main = await workspace(page, "main");
        expect(main.commit).toBe(base);
        expect(main.files.get(value.dslPath)).toBe(value.dsl);
        expect(main.files.has(value.bpmnPath)).toBe(false);
        expect(workerErrors).toEqual([]);
      } finally {
        await cleanup(playwright, value, proposal);
      }
    });
  }

test("a real concurrent BPMN commit refuses stale save and requires a diagram choice", async ({
  page,
  playwright,
}, info) => {
  const value = fixture();
  await seed(playwright, value);
  try {
    await signIn(page, "expert", `/r/main/process/${value.id}/edit`);
    await page.getByRole("button", { name: t("processEdit.entry.generator"), exact: true }).click();
    const diagram = page.getByRole("region", { name: t("processEdit.diagram.title") });
    await expect(
      diagram.locator(`.djs-element[data-element-id="${value.id}_z"]`).first(),
    ).toBeVisible();
    const generated = generateBpmn({
      id: value.id,
      name: "Concurrent diagram",
      department: "org:vertrieb",
      pool: { id: `${value.id}_pool` },
      lanes: [{ id: `${value.id}_lane`, name: "Vertrieb", performer: "org:vertrieb" }],
      nodes: [
        { id: `${value.id}_start`, kind: "noneStart", lane: `${value.id}_lane` },
        {
          id: `${value.id}_z`,
          kind: "task",
          name: "Anfrage prüfen / Check request",
          lane: `${value.id}_lane`,
        },
        {
          id: `${value.id}_a`,
          kind: "task",
          name: "Angebot erfassen / Record quote",
          lane: `${value.id}_lane`,
        },
        { id: `${value.id}_concurrent_end`, kind: "noneEnd", lane: `${value.id}_lane` },
      ],
      flows: [
        { id: `${value.id}_f1`, source: `${value.id}_start`, target: `${value.id}_z` },
        { id: `${value.id}_f2`, source: `${value.id}_z`, target: `${value.id}_a` },
        { id: `${value.id}_f3`, source: `${value.id}_a`, target: `${value.id}_concurrent_end` },
      ],
      openPoints: [],
    });
    if (!generated.ok) throw new Error("Invalid concurrent fixture");
    const concurrent = await asAdmin(playwright, async (admin) => {
      const before = await workspace(admin, "main");
      const response = await admin.post("/api/v1/refs/main/commits", {
        data: {
          expectedParent: before.commit,
          changes: {
            upsert: [
              { path: value.bpmnPath, content: generated.xml },
              {
                path: value.dslPath,
                content: value.dsl.replace(
                  "    category support",
                  `    bpmn "processes/${value.id}.bpmn"\n    category support`,
                ),
              },
            ],
            delete: [],
          },
          message: `E2E ${value.id}: concurrent diagram`,
          origin: "editor",
        },
      });
      expect(response.status(), await response.text()).toBe(201);
      return (await workspace(admin, "main")).commit;
    });
    await page
      .getByRole("region", { name: t("processEdit.save.label") })
      .getByRole("button", { name: t("editor.save.action"), exact: true })
      .click();
    const save = page.getByRole("dialog", { name: t("editor.save.title") });
    await expect(save.getByText(t("editor.save.gate.ok"), { exact: true })).toBeVisible();
    const conflict = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/api/v1/refs/main/commits") &&
        response.status() === 409,
    );
    await save.getByRole("button", { name: t("editor.save.action"), exact: true }).click();
    await conflict;
    const rebase = page.getByRole("dialog", { name: t("editor.rebase.title", { ref: "main" }) });
    await expect(rebase).toBeVisible();
    await info.attach("generated-concurrent-choice", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await rebase
      .getByRole("button", {
        name: t("processEdit.rebase.meanwhile.resolution.theirs", { ref: "main" }),
        exact: true,
      })
      .click();
    await rebase.getByRole("button", { name: t("editor.rebase.update"), exact: true }).click();
    await expect(rebase).toBeHidden();
    await expect(
      diagram.locator(`.djs-element[data-element-id="${value.id}_concurrent_end"]`).first(),
    ).toBeAttached();
    await expect(
      page
        .getByRole("region", { name: t("processEdit.save.label") })
        .getByRole("button", { name: t("editor.save.action"), exact: true }),
    ).toBeDisabled();
    const main = await workspace(page, "main");
    expect(main.commit).toBe(concurrent);
    expect(main.files.get(value.bpmnPath)).toBe(generated.xml);
  } finally {
    await cleanup(playwright, value);
  }
});
