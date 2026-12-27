// The instructions beside the diagram (#561) in the running app: whoever reviews a process reads the text of a step in
// the rail, notes a comment on that step without leaving the page, and does the same while presenting. The marks stand
// in the diagram and never in its export, and a scenario shows its own text. Everything carries the run's id and is
// removed at the end. The screenshots are attachments for a look at the design, no baselines.
import { readFile } from "node:fs/promises";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { commit, drawing } from "../support/documents";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { runId } from "../support/writes";

test.describe.configure({ mode: "serial" });

const id = runId();
const slug = id.replace(/_/g, "-");
const FOLDER = "departments/vertrieb";
const FILES = [
  `${FOLDER}/${id}.c4v`,
  `${FOLDER}/${id}.bpmn`,
  `${FOLDER}/${id}.md`,
  `${FOLDER}/${id}_ablage.md`,
  `${FOLDER}/${id}_ablauf.md`,
] as const;
const PROCESS = `Angebot ${id}`;
const NAME = `Rabatt prüfen im ERP ${id}`;
const COMMENT = `Absatz 2 stimmt seit dem Update nicht mehr. ${id}`;
const [READ, PLAIN, DRAWN] = ["Task_Pruefen", "Task_Versenden", "Task_Ablegen"];

const DECLARATION = `department vertrieb {
  process ${id} "${PROCESS}" {
    bpmn "${id}.bpmn"
    step ${READ} "Rabatt prüfen" { role aussendienst  system erp }
    step ${PLAIN} "Angebot versenden" { role aussendienst  system erp }
  }
  document ${id} "${NAME}" {
    kind work_instruction
    file "${id}.md"
    describes ${id} step "${READ}"
  }
  document ${id}_ablage "Ablage der Angebote" {
    kind work_instruction
    file "${id}_ablage.md"
    describes ${id} step "${DRAWN}"
  }
  document ${id}_ablauf "Testfall: Angebot mit Rabatt" {
    kind test_case
    file "${id}_ablauf.md"
    describes ${id}
  }
}
`;
const task = (key: string, name: string, x: number) => ({
  node: `<bpmn:task id="${key}" name="${name}" />`,
  shape: `<bpmndi:BPMNShape id="${key}_di" bpmnElement="${key}"><dc:Bounds x="${x}" y="120" width="140" height="80" /></bpmndi:BPMNShape>`,
});
const TASKS = [
  task(READ, "Rabatt prüfen", 160),
  task(PLAIN, "Angebot versenden", 380),
  task(DRAWN, "Angebot ablegen", 600),
];
const flow = (key: string, from: string, to: string, x: number) => ({
  node: `<bpmn:sequenceFlow id="${key}" sourceRef="${from}" targetRef="${to}" />`,
  shape: `<bpmndi:BPMNEdge id="${key}_di" bpmnElement="${key}"><di:waypoint x="${x}" y="160" /><di:waypoint x="${x + 80}" y="160" /></bpmndi:BPMNEdge>`,
});
const FLOWS = [flow("Flow_1", READ, PLAIN, 300), flow("Flow_2", PLAIN, DRAWN, 520)];
const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">${[...TASKS, ...FLOWS].map(({ node }) => node).join("")}</bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_1"><bpmndi:BPMNPlane id="Plane_1" bpmnElement="Process_1">${[...TASKS, ...FLOWS].map(({ shape }) => shape).join("")}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
let hash = "";
const text = (more = "") => `# Rabatt prüfen

Der Außendienst prüft **jeden** Rabatt, bevor das Angebot das Haus verlässt.${more}

1. Transaktion öffnen und das Angebot aufrufen

   ![Die Maske mit dem Angebot](picture:${hash})

2. Rabatt mit der [Preisliste](https://example.com/preise) vergleichen
3. Grund des Rabatts eintragen

| Rabatt | Wer entscheidet | Frist |
| --- | --- | --- |
| bis 5 % | Außendienst | sofort |
| bis 15 % | Vertriebsleitung | 1 Tag |
| darüber | Geschäftsführung | 3 Tage |

## Wenn das Angebot gesperrt ist

- Eine Kollegin hat es noch offen.
- Die Kreditprüfung läuft: im Status steht dann „wartet“.
`;

const rail = (page: Page) =>
  page.getByRole("region", { name: t("explore.rail.title"), exact: true });
const flowPane = (page: Page) =>
  page.getByRole("region", { name: t("explore.journey.flow"), exact: true });
const card = (root: Locator) => root.locator(`[data-listed-document="document:vertrieb.${id}"]`);
const paragraph = (root: Locator) => root.getByText(/bevor das Angebot das Haus verlässt/);
const shape = (page: Page, key: string) =>
  page.locator(`.djs-element[data-element-id="${key}"]`).first();
const url = (ref = "main") => `/r/${encodeURIComponent(ref)}/process/${id}`;

async function shot(page: Page, info: TestInfo, name: string, fullPage = false) {
  await page.mouse.move(0, 0);
  await info.attach(name, {
    body: await page.screenshot({ fullPage, animations: "disabled" }),
    contentType: "image/png",
  });
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/me/preferences", (route) =>
    route.fulfill({ json: { audience: "keyuser" } }),
  );
});

test.beforeAll(async ({ request }) => {
  const stored = await request.post("/api/v1/pictures", {
    data: { data: drawing(id, 1200, 700).toString("base64") },
  });
  expect(stored.status(), await stored.text()).toBe(201);
  hash = ((await stored.json()) as { hash: string }).hash;
  const contents = [
    DECLARATION,
    BPMN,
    text(),
    "Angebote liegen im Archiv unter dem Kunden.\n",
    "Ein Angebot mit 12 % Rabatt.\n",
  ];
  await commit(request, "main", {
    upsert: FILES.map((path, index) => ({ path, content: contents[index] })),
  });
});

test.afterAll(async ({ request }) => {
  const scenario = await request.get(
    `/api/v1/refs/${encodeURIComponent(`scenario/${slug}`)}/model`,
  );
  if (scenario.ok()) await request.post(`/api/v1/scenarios/${slug}/archive`, { data: {} });
  const answer = await request.get("/api/v1/process-comments", {
    params: { process: `process:${id}` },
  });
  for (const comment of ((await answer.json()) as { comments: { id: string }[] }).comments)
    await request.delete(`/api/v1/process-comments/${comment.id}`);
  await commit(request, "main", { delete: [...FILES] });
  await request.post("/api/v1/admin/pictures/remove", {
    data: { hashes: [hash], mode: "for-good" },
  });
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the step's instruction is read beside the diagram (${colorScheme})`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(url());
    const slot = (key: string) =>
      flowPane(page).locator(".c4v-bpmn-slot", {
        has: page.locator(`button[data-bpmn-id="${key}"]`),
      });
    await expect(slot(READ).locator('[data-chip="documents"]')).toBeVisible();
    await expect(slot(DRAWN).locator('[data-chip="documents"]')).toBeVisible();
    await expect(slot(PLAIN).locator('[data-chip="documents"]')).toHaveCount(0);
    await expect(flowPane(page).locator('[data-legend="documents"]')).toBeVisible();
    // Collapsed at first, with both numbers.
    await shot(page, info, `a-collapsed-${colorScheme}`);
    await rail(page).getByRole("button", { expanded: false }).click();
    const instructions = rail(page).getByRole("tab", { name: t("documents.process.title") });
    await expect(instructions).toHaveText(`${t("documents.process.title")} (3)`);
    await instructions.click();
    await expect(rail(page).locator("[data-listed-document]")).toHaveCount(3);
    await shot(page, info, `b-whole-process-${colorScheme}`);

    await shape(page, READ).click();
    await expect(paragraph(rail(page))).toBeVisible();
    await expect(rail(page).locator("[data-approval]")).toBeVisible();
    await expect(rail(page).locator("[data-listed-document]")).toHaveCount(1);
    await shot(page, info, `c-step-${colorScheme}`);
    // The text scrolls in the rail; the page stays, and nothing is wider than the rail.
    const area = rail(page).getByRole("group", { name: t("documents.process.title"), exact: true });
    await area.focus();
    await page.keyboard.press("End");
    await expect.poll(() => area.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await area.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    // Another step starts at the top of its text.
    await shape(page, DRAWN).click();
    await expect(rail(page).getByText(/liegen im Archiv/)).toBeVisible();
    await shape(page, READ).click();
    await expect(paragraph(rail(page))).toBeInViewport();

    await rail(page)
      .getByRole("button", {
        name: t("documents.picture.enlarge", { alt: "Die Maske mit dem Angebot" }),
      })
      .click();
    const dialog = page.getByRole("dialog", { name: t("documents.picture.title") });
    await expect(dialog.getByRole("img")).toBeVisible();
    await dialog.getByRole("button", { name: t("documents.picture.close"), exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await shape(page, PLAIN).click();
    await expect(rail(page).locator("[data-listed-document]")).toHaveCount(0);
    await rail(page)
      .getByRole("button", { name: t("documents.process.all", { count: 3 }) })
      .click();
    await expect(rail(page).locator("[data-listed-document]")).toHaveCount(3);
  });
}

test("a remark on what was just read lands on its step, and typed text survives the reading", async ({
  page,
}) => {
  await page.goto(url());
  await rail(page).getByRole("button", { expanded: false }).click();
  await rail(page).getByLabel(t("explore.comments.entry.label")).fill(COMMENT);
  await rail(page)
    .getByRole("tab", { name: t("documents.process.title") })
    .click();
  // Opened from the whole list, the document chooses its step.
  await card(rail(page)).getByRole("button", { expanded: false }).click();
  await expect(paragraph(rail(page))).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`\\?step=${READ}$`));
  await rail(page)
    .getByRole("tab", { name: t("explore.comments.title") })
    .click();
  const field = rail(page).getByLabel(
    t("explore.comments.entry.labelStep", { step: "Rabatt prüfen" }),
  );
  await expect(field).toHaveValue(COMMENT);
  await rail(page)
    .getByRole("button", { name: t("explore.comments.entry.submit"), exact: true })
    .click();
  const thread = rail(page).getByRole("article").filter({ hasText: COMMENT });
  await expect(thread).toContainText(t("explore.comments.onStep", { step: "Rabatt prüfen" }));
  await expect(field).toHaveValue("");
  // „Öffnen“ leads to the document's page.
  await rail(page)
    .getByRole("tab", { name: t("documents.process.title") })
    .click();
  await card(rail(page))
    .getByRole("link", { name: t("documents.process.open") })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: NAME })).toBeVisible();
});

test("on a phone the rail stands below the diagram", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${url()}?step=${READ}`);
  await rail(page).getByRole("button", { expanded: false }).click();
  await rail(page)
    .getByRole("tab", { name: t("documents.process.title") })
    .click();
  await expect(paragraph(rail(page))).toBeVisible();
  const [pane, below] = [await flowPane(page).boundingBox(), await rail(page).boundingBox()];
  expect(below?.y ?? 0).toBeGreaterThanOrEqual((pane?.y ?? 0) + (pane?.height ?? 0));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await rail(page).scrollIntoViewIfNeeded();
  await shot(page, info, "d-phone", true);
});

test("presenting, the instruction opens beside the comment, and the export has no marks", async ({
  page,
}, info) => {
  await page.goto(url());
  await expect(flowPane(page).locator('[data-chip="documents"]').first()).toBeVisible();
  await page.getByRole("button", { name: t("export.button"), exact: true }).click();
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page
      .getByRole("menuitem", { name: t("export.svg"), exact: true })
      .first()
      .click(),
  ]);
  const path = info.outputPath("angebot.svg");
  await saved.saveAs(path);
  const svg = await readFile(path, "utf8");
  expect(svg).toContain("Rabatt");
  expect(svg).not.toContain('data-badge="documents"');
  expect(svg).not.toContain(t("bpmn.legend.documents"));

  await flowPane(page)
    .getByRole("button", { name: t("explore.present.start"), exact: true })
    .click();
  const presented = page.locator('[data-focus-mode="true"]');
  await expect(presented).toBeVisible();
  await shape(page, READ).click();
  await page
    .getByRole("button", { name: t("explore.comments.presentButton"), exact: true })
    .click();
  const field = page
    .locator("[data-slot=popover-content]")
    .getByLabel(t("explore.comments.entry.labelStep", { step: "Rabatt prüfen" }));
  await field.fill(COMMENT);
  await page.getByRole("button", { name: t("documents.process.present"), exact: true }).click();
  const popover = page.getByRole("dialog", { name: t("documents.process.title"), exact: true });
  await expect(paragraph(popover)).toBeInViewport();
  await shot(page, info, "e-presenting");
  // A picture enlarges over the popover, and closing it leaves the text open.
  await popover
    .getByRole("button", {
      name: t("documents.picture.enlarge", { alt: "Die Maske mit dem Angebot" }),
    })
    .click();
  const dialog = page.getByRole("dialog", { name: t("documents.picture.title") });
  await expect(dialog.getByRole("img")).toBeInViewport();
  await dialog.getByRole("button", { name: t("documents.picture.close"), exact: true }).click();
  await expect(paragraph(popover)).toBeVisible();
  await page
    .getByRole("button", { name: t("explore.comments.presentButton"), exact: true })
    .click();
  await expect(field).toHaveValue(COMMENT);
  // Esc closes the popover first, then the presentation.
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(presented).toBeVisible();
});

test("a scenario shows its own text, without comments", async ({ page, request }, info) => {
  const made = await request.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
  expect(made.status(), await made.text()).toBe(201);
  await commit(request, `scenario/${slug}`, {
    upsert: [{ path: FILES[2], content: text(" Ab dem Go-live prüft das neue ERP mit.") }],
  });
  await page.goto(`${url(`scenario/${slug}`)}?step=${READ}`);
  const alone = page.getByRole("region", { name: t("documents.process.title"), exact: true });
  await alone.getByRole("button", { expanded: false }).click();
  await expect(alone.getByText(/prüft das neue ERP mit/)).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await shot(page, info, "f-scenario");
});
