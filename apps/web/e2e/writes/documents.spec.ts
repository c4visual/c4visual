// The page of a document (#559) in the running app, under its Content-Security-Policy: the text is read in a worker,
// a picture shows and enlarges inside the window, the printed sheet stands alone on A4, a printed code opens the
// document after a rename and after a sign-in, and a scenario's text stands beside main's. Everything carries the
// run's id and is removed at the end.
import { crc32, deflateSync } from "node:zlib";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { runId } from "../support/writes";

test.describe.configure({ mode: "serial" });

const id = runId();
const slug = id.replace(/_/g, "-");
const FILE = `departments/vertrieb/${id}.c4v`;
const TEXT = `departments/vertrieb/${id}.md`;
const key = (name: string) => `document:vertrieb.${name}`;
const NAME = `Angebot prüfen ${id}`;
const [WIDTH, HEIGHT] = [1600, 1200];

/** A grey picture larger than the window, another one for each run. */
function drawing(): Buffer {
  const chunk = (type: string, content: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), content]);
    const frame = Buffer.alloc(8);
    frame.writeUInt32BE(content.length, 0);
    frame.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header.set([8, 0], 8);
  const seed = crc32(Buffer.from(`${id} ${Date.now()}`));
  const rows = Buffer.alloc(HEIGHT * (1 + WIDTH), 0xd0);
  for (let y = 0; y < HEIGHT; y++) {
    rows[y * (1 + WIDTH)] = 0;
    for (let x = 0; x < 32; x++) rows[y * (1 + WIDTH) + 1 + x] = (seed >>> x) & 1 ? 0x40 : 0xb0;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const declaration = (name: string) => `department vertrieb {
  process ${id} "Angebote ${id}" {
    step pruefen "Angebot prüfen" { role aussendienst  system erp }
  }
  document ${name} "${NAME}" {
    kind work_instruction
    file "${id}.md"
    describes ${id} step "pruefen"
  }
}
`;
let hash = "";
const text = (more = "") => `# Vorbereitung

Die Pr&uuml;fung dauert **zwei Minuten**. <b>Kein HTML</b>

1. Maske öffnen

   ![Die Maske mit dem Angebot](picture:${hash})

2. Rabatt mit der [Preisliste](https://example.com/preise) vergleichen${more}

| Rabatt | Wer entscheidet |
| --- | --- |
| bis 5 % | Außendienst |
| darüber | Vertriebsleitung |
`;

async function commit(
  request: APIRequestContext,
  ref: string,
  changes: { upsert?: object[]; delete?: string[] },
  more: object = {},
) {
  const refs = (await (await request.get("/api/v1/refs")).json()) as {
    refs: { name: string; commit: string }[];
  };
  const answer = await request.post(`/api/v1/refs/${encodeURIComponent(ref)}/commits`, {
    data: {
      expectedParent: refs.refs.find(({ name }) => name === ref)?.commit,
      origin: "editor",
      changes,
      ...more,
    },
  });
  expect(answer.status(), await answer.text()).toBe(201);
}

const heading = (page: Page) =>
  page.getByRole("heading", { level: 2, name: "Vorbereitung", exact: true });

test.beforeAll(async ({ request }) => {
  const stored = await request.post("/api/v1/pictures", {
    data: { data: drawing().toString("base64") },
  });
  expect(stored.status(), await stored.text()).toBe(201);
  hash = ((await stored.json()) as { hash: string }).hash;
  await commit(request, "main", {
    upsert: [
      { path: FILE, content: declaration(id) },
      { path: TEXT, content: text() },
    ],
  });
});

test.afterAll(async ({ request }) => {
  const scenario = await request.get(
    `/api/v1/refs/${encodeURIComponent(`scenario/${slug}`)}/model`,
  );
  if (scenario.ok()) await request.post(`/api/v1/scenarios/${slug}/archive`, { data: {} });
  await commit(request, "main", { delete: [FILE, TEXT] });
  await request.post("/api/v1/admin/pictures/remove", {
    data: { hashes: [hash], mode: "for-good" },
  });
});

test("the page shows the text and its picture, which enlarges inside the window", async ({
  page,
}, info) => {
  await page.goto(`/r/main/e/${encodeURIComponent(key(id))}`);
  await expect(page).toHaveURL(/\/e\/documents\//);
  await expect(heading(page)).toBeVisible();
  // The worker knows character names without a DOM; HTML is the text it is.
  await expect(page.getByText("Die Prüfung dauert zwei Minuten. <b>Kein HTML</b>")).toBeVisible();
  await expect(page.locator("[data-approval]")).toBeVisible();
  await expect(page.getByRole("link", { name: `Angebote ${id}` })).toBeVisible();
  const picture = page.getByRole("img", { name: "Die Maske mit dem Angebot" });
  await expect
    .poll(() => picture.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBe(WIDTH);
  await info.attach("document-page", { body: await page.screenshot(), contentType: "image/png" });
  for (const size of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await page
      .getByRole("button", {
        name: t("documents.picture.enlarge", { alt: "Die Maske mit dem Angebot" }),
      })
      .click();
    const dialog = page.getByRole("dialog", { name: t("documents.picture.title") });
    const close = dialog.getByRole("button", { name: t("documents.picture.close"), exact: true });
    await expect(close).toBeInViewport({ ratio: 1 });
    // The picture is larger than the window: the arrow keys move it.
    const area = dialog.getByRole("group");
    await area.focus();
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => area.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await close.click();
    await expect(dialog).toHaveCount(0);
  }
  // On a phone nothing is wider than the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await info.attach("document-page-phone", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});

test("the sheet stands alone, with its approval and its code", async ({ page }, info) => {
  await page.goto(`/r/main/e/documents/${encodeURIComponent(key(id))}`);
  await expect(heading(page)).toBeVisible();
  const head = page.locator("[data-print-head]");
  await expect(head).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(head).toBeVisible();
  await expect(head).toContainText(NAME);
  await expect(head.locator("svg")).toHaveAttribute("data-address", new RegExp(`/d/${key(id)}$`));
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.locator("header")).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeHidden();
  await expect(page.locator("[data-rail]")).toBeHidden();
  // Nothing of the app's page colour around the text.
  const painted = await page.locator("[data-document-page]").evaluate((sheet) => {
    const colours: string[] = [];
    for (let at = sheet.parentElement; at !== null; at = at.parentElement)
      colours.push(getComputedStyle(at).backgroundColor);
    return colours.filter((colour) => colour !== "rgba(0, 0, 0, 0)");
  });
  expect(painted).toEqual([]);
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  await info.attach("document-sheet", { body: pdf, contentType: "application/pdf" });
  // A4 in points, and one sheet for this text.
  const source = pdf.toString("latin1");
  expect(source).toMatch(/\/MediaBox\s*\[0 0 59[45](\.\d+)? 84[12](\.\d+)?\]/);
  expect(source.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  // Every other page prints as it always did.
  await page.goto("/r/main/e/element%3Aerp");
  await expect(page.locator("[data-rail]")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("a printed code opens the document after a rename, also for somebody who signs in first", async ({
  page,
  browser,
  request,
}) => {
  const renamed = `${id}_neu`;
  await commit(
    request,
    "main",
    { upsert: [{ path: FILE, content: declaration(renamed) }] },
    { renamedKeys: { [key(id)]: key(renamed) } },
  );
  const opened = new RegExp(`/r/main/e/documents/document(%3A|:)vertrieb\\.${renamed}$`);
  await page.goto(`/d/${key(id)}`);
  await expect(page).toHaveURL(opened);
  await expect(heading(page)).toBeVisible();

  const stranger = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const other = await stranger.newPage();
    await other.goto(`/d/${key(id)}`);
    await expect(other).toHaveURL(/returnTo=/);
    expect(new URL(other.url()).searchParams.get("returnTo")).toBe(`/d/${key(id)}`);
  } finally {
    await stranger.close();
  }
  await page.goto(`/d/${key("nie_da")}`);
  await expect(page.getByRole("heading", { name: t("documents.gone.title") })).toBeVisible();
});

test("a scenario's text stands beside main's", async ({ page, request }, info) => {
  const made = await request.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
  expect(made.status(), await made.text()).toBe(201);
  await commit(request, `scenario/${slug}`, {
    upsert: [{ path: TEXT, content: text(" und im neuen ERP eintragen") }],
  });
  const name = `${id}_neu`;
  await page.goto(
    `/r/${encodeURIComponent(`scenario/${slug}`)}/e/documents/${encodeURIComponent(key(name))}`,
  );
  await expect(page.getByText(t("documents.page.otherOnMain"))).toBeVisible();
  await page.getByRole("button", { name: t("documents.compare.open"), exact: true }).click();
  const dialog = page.getByRole("dialog", { name: t("documents.compare.title") });
  const here = dialog.getByRole("region", {
    name: t("documents.compare.scenario", { name: slug }),
  });
  await expect(here.getByText(/und im neuen ERP eintragen/)).toBeVisible();
  await expect(dialog.getByText(t("documents.compare.different"))).toHaveCount(2);
  await info.attach("document-compare", {
    body: await page.screenshot(),
    contentType: "image/png",
  });

  await page.goto(`/d/${key(name)}?scenario=${slug}`);
  await expect(page).toHaveURL(/\/r\/main\/e\/documents\//);
  await expect(
    page.getByRole("link", { name: t("documents.page.openScenario"), exact: true }),
  ).toBeVisible();
});
