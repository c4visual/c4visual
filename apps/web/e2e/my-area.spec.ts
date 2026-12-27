// Mein Bereich in a real browser at the design width of 1440px (playwright.config.ts); jsdom has no
// layout, so test/my-area.test.tsx only checks classes and titles.
// - "Wer nutzt was": a system chip longer than its role card stays inside the card, light
//   and dark. The example's Einkäufer/in uses the local system "Lieferantenbewertung.xlsx", one
//   word wider than the card: it ends in an ellipsis there.
// - Long single words elsewhere: the role name, the systems the department owns and the
//   Stammdaten table end such a word in an ellipsis inside their card or panel. The example has no
//   such names, so that test renames elements in the model the page loads.
// - Long single words in "Zu prüfen" and "Meine Prozesse": a finding's message, the process
//   card (name, step chain) and the foreign-step line break such a word inside their card or panel
//   (a finding has to be read in full, so no ellipsis).
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { t } from "./support/texts";

const LONG = "Lieferantenbewertung.xlsx";

for (const colorScheme of ["light", "dark"] as const) {
  test(`Wer nutzt was: system chips stay inside their role card (${colorScheme})`, async ({
    page,
  }) => {
    // The theme preference is "system" by default, so the emulated scheme picks the theme.
    await page.emulateMedia({ colorScheme });
    await page.goto("/r/main/my-area?department=org%3Aeinkauf");
    const html = page.locator("html");
    if (colorScheme === "dark") await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
    else await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/);

    const usage = page.getByRole("region", { name: t("explore.myArea.usage.label") });
    const card = usage.locator("[data-role='role:einkauf.einkaeufer']");
    const chip = card.getByText(LONG, { exact: true });
    await expect(chip).toBeVisible();

    // Every chip of every role card lies within its card.
    const boxes = await usage.locator("[data-role]").evaluateAll((cards) =>
      cards.flatMap((roleCard) => {
        const outer = roleCard.getBoundingClientRect();
        return [...roleCard.querySelectorAll(":scope > div > span")].map((node) => {
          const inner = node.getBoundingClientRect();
          return {
            chip: node.textContent,
            inside:
              inner.left >= outer.left - 0.5 &&
              inner.right <= outer.right + 0.5 &&
              inner.top >= outer.top - 0.5 &&
              inner.bottom <= outer.bottom + 0.5,
          };
        });
      }),
    );
    expect(boxes.map((box) => box.chip)).toContain(LONG);
    expect(boxes.filter((box) => !box.inside)).toEqual([]);

    // The case this covers: the name is wider than the room the card gives it, so it is cut with
    // an ellipsis rather than drawn past the card's edge.
    const cut = await chip.evaluate((node) => ({
      overflow: node.scrollWidth > node.clientWidth,
      textOverflow: getComputedStyle(node).textOverflow,
    }));
    expect(cut).toEqual({ overflow: true, textOverflow: "ellipsis" });

    // Its full name stays readable as the tooltip.
    await expect(chip).toHaveAttribute("title", LONG);
  });
}

// One word each, wider than a role card, the panel's text and a column of its table.
const LONG_ROLE = "Beschaffungsqualitätssicherungsbeauftragte";
const LONG_OWNED = "Lieferantenbewertungsauswertungsdatenbanktabellenkalkulation.xlsx";
const LONG_OBJECT = "Lieferantenstammdatenqualitätssicherungsverwaltung";
const LONG_CONSUMER = "Dokumentenmanagementsystemarchivierungsplattform";

/** The model of every ref with the elements of `names` (key to name) renamed. */
async function renameElements(page: Page, names: Readonly<Record<string, string>>) {
  await page.route(/\/api\/v1\/refs\/[^/]+\/model$/, async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    for (const [key, name] of Object.entries(names)) {
      expect(answer.model.elements[key], key).toBeDefined();
      answer.model.elements[key].name = name;
    }
    await route.fulfill({ response, json: answer });
  });
}

/** Whether `inner` lies within `outer` (half a pixel of rounding). */
function within(
  inner: { x: number; y: number; width: number; height: number } | null,
  outer: { x: number; y: number; width: number; height: number } | null,
) {
  if (inner === null || outer === null) return false;
  return (
    inner.x >= outer.x - 0.5 &&
    inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5
  );
}

/** Whether the element's text is cut with an ellipsis: wider than its box, `text-overflow`. */
function cutWithEllipsis(box: Locator) {
  return box.evaluate((node) => ({
    overflow: node.scrollWidth > node.clientWidth,
    textOverflow: getComputedStyle(node).textOverflow,
  }));
}

test("long single words end in an ellipsis inside their card and panel", async ({ page }) => {
  // Einkauf's role, its owned system, its Stammdaten object Lieferant and the system that object
  // flows to (DMS).
  await renameElements(page, {
    "role:einkauf.einkaeufer": LONG_ROLE,
    "element:einkauf.lieferantenbewertung": LONG_OWNED,
    "data:lieferant": LONG_OBJECT,
    "element:dms": LONG_CONSUMER,
  });
  await page.goto("/r/main/my-area?department=org%3Aeinkauf");

  // The role name: cut inside its card, the full name as the title.
  const usage = page.getByRole("region", { name: t("explore.myArea.usage.label") });
  const card = usage.locator("[data-role='role:einkauf.einkaeufer']");
  const role = card.locator("b").first();
  await expect(role).toHaveText(LONG_ROLE);
  await expect(role).toHaveAttribute("title", LONG_ROLE);
  const heading = card.locator("[data-cut]");
  await expect(heading).toBeVisible();
  expect(within(await heading.boundingBox(), await card.boundingBox())).toBe(true);
  expect(await cutWithEllipsis(heading)).toEqual({ overflow: true, textOverflow: "ellipsis" });

  // "Wir sind Eigentümer von …": the line is cut inside the panel, the name keeps its title.
  const owns = usage.locator("p", { has: page.locator(`b[title="${LONG_OWNED}"]`) });
  await expect(owns.locator("b")).toHaveText(LONG_OWNED);
  expect(within(await owns.boundingBox(), await usage.boundingBox())).toBe(true);
  expect(await cutWithEllipsis(owns)).toEqual({ overflow: true, textOverflow: "ellipsis" });

  // The Stammdaten table: two columns with such a word (the object; the status "fließt in …") are
  // cut in their cells, and the table stays as wide as the panel, without scrolling.
  const masterData = page.getByRole("region", { name: t("explore.myArea.data.title") });
  const object = masterData.locator(`[title="${LONG_OBJECT}"]`);
  await expect(object).toHaveText(LONG_OBJECT);
  const status = masterData.locator(`[title*="${LONG_CONSUMER}"]`);
  await expect(status).toContainText(LONG_CONSUMER);
  const scroller = masterData.locator("[data-compact]");
  await expect(scroller).toBeVisible();
  for (const cell of [object, status]) {
    expect(within(await cell.boundingBox(), await masterData.boundingBox())).toBe(true);
    expect(await cutWithEllipsis(cell)).toEqual({ overflow: true, textOverflow: "ellipsis" });
  }
  expect(await scroller.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
});

test("a role name that fits in its card with the padding stays whole", async ({ page }) => {
  // The KeyUser design: "Vertriebsinnendienst" runs a little into its card's padding at 1440px, and
  // is shown in full as before.
  await page.goto("/r/main/my-area?department=org%3Avertrieb");
  const usage = page.getByRole("region", { name: t("explore.myArea.usage.label") });
  const card = usage.locator("[data-role='role:vertrieb.innendienst']");
  const role = card.locator("b");
  await expect(role).toHaveText("Vertriebsinnendienst");
  // Measured once the fonts are in.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  expect(within(await role.boundingBox(), await card.boundingBox())).toBe(true);
  const heading = role.locator("xpath=..");
  await expect(heading).not.toHaveAttribute("data-cut");
  expect(await cutWithEllipsis(heading)).toEqual({ overflow: true, textOverflow: "clip" });
});

/** Whether the element's content stays inside its box: no scrolling width, no horizontal overflow. */
function fitsWidth(box: Locator) {
  return box.evaluate((node) => node.scrollWidth <= node.clientWidth);
}

/** How many lines `word` takes in the element's text: more than one once it is broken. */
function linesOf(box: Locator, word: string) {
  return box.evaluate((node, word) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
      const start = text.textContent?.indexOf(word) ?? -1;
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + word.length);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    }
    return 0;
  }, word);
}

// One word each, wider than a finding card, a process card and the process panel; the local
// system keeps LONG_OWNED, its name in the ellipsis test above.
const LONG_PROCESS = "Beschaffungsprozessdurchlaufzeitoptimierungsprogrammverwaltung";
const LONG_SYSTEM = "Elektronischerdatenaustauschkommunikationsplattformanbindung";
const LONG_FOREIGN_ROLE = "Wareneingangslagerverwaltungsmitarbeiterinnenvertretungsteamleitung";

test("long single words break inside the finding cards and the process panel", async ({ page }) => {
  // Einkauf's local system (its C4V-LOC-001 finding), its process Procure-to-Pay, a system of that
  // process's step chain (EDI) and the Logistik role that performs one of its steps.
  await renameElements(page, {
    "element:einkauf.lieferantenbewertung": LONG_OWNED,
    "process:p2p": LONG_PROCESS,
    "element:edi": LONG_SYSTEM,
    "role:logistik.lager": LONG_FOREIGN_ROLE,
  });
  await page.goto("/r/main/my-area?department=org%3Aeinkauf");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  // "Zu prüfen": the message breaks the word inside its card; every card stays in the panel.
  const review = page.getByRole("region", { name: t("explore.myArea.findings.title") });
  const local = review.locator("[data-code='C4V-LOC-001']", { hasText: LONG_OWNED });
  await expect(local).toBeVisible();
  const message = local.locator(":scope > span").nth(1);
  expect(await linesOf(message, LONG_OWNED)).toBeGreaterThan(1);
  expect(within(await message.boundingBox(), await local.boundingBox())).toBe(true);
  expect(await fitsWidth(message)).toBe(true);
  for (const card of await review.locator("[data-code]").all()) {
    expect(within(await card.boundingBox(), await review.boundingBox())).toBe(true);
    expect(await fitsWidth(card)).toBe(true);
  }

  // "Meine Prozesse": the card's name and step chain break inside the card, the foreign-step line
  // inside the panel.
  const processes = page.getByRole("region", { name: t("explore.myArea.processes.title") });
  const card = processes.getByRole("link", { name: new RegExp(LONG_PROCESS) });
  await expect(card).toBeVisible();
  expect(within(await card.boundingBox(), await processes.boundingBox())).toBe(true);
  expect(await fitsWidth(card)).toBe(true);
  const name = card.getByText(LONG_PROCESS, { exact: true });
  const chain = card.getByText(new RegExp(LONG_SYSTEM));
  expect(await linesOf(name, LONG_PROCESS)).toBeGreaterThan(1);
  expect(await linesOf(chain, LONG_SYSTEM)).toBeGreaterThan(1);
  for (const text of [name, chain]) {
    expect(within(await text.boundingBox(), await card.boundingBox())).toBe(true);
  }
  const foreign = processes.locator("p", { hasText: LONG_FOREIGN_ROLE });
  expect(await linesOf(foreign, LONG_FOREIGN_ROLE)).toBeGreaterThan(1);
  expect(within(await foreign.boundingBox(), await processes.boundingBox())).toBe(true);
  expect(await fitsWidth(foreign)).toBe(true);
});

interface Box {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
}

/** The boxes of the content cards, column by column, and of the rail's cards. */
async function contentBoxes(page: Page) {
  await expect(page.locator("[data-content-column] > section")).toHaveCount(5);
  return page.locator("[data-my-area]").evaluate((root) => {
    const box = (node: Element): Box => {
      const rect = node.getBoundingClientRect();
      return { x: rect.x, top: rect.top, bottom: rect.bottom };
    };
    return {
      columns: [...root.querySelectorAll("[data-content-column]")].map((column) =>
        [...column.children].map(box),
      ),
      rail: [...root.querySelectorAll("[data-rail] > section")].map(box),
    };
  });
}

/** Each box starts right below the one before it, the 16px gap, at the same left edge. */
function expectStacked(boxes: readonly Box[]) {
  boxes.forEach((box, index) => {
    const above = boxes[index - 1];
    if (above === undefined) return;
    expect(Math.abs(box.top - (above.bottom + 16))).toBeLessThan(1);
    expect(Math.abs(box.x - above.x)).toBeLessThan(1);
  });
}

// The content cards flow in two columns that share no rows. At the design width the
// middle column's cards stack right below each other with the 16px gap, whatever the height of
// "Meine Prozesse" beside them; in a narrow window one column in the reading order, then the rail.
test("Mein Bereich: the content cards flow in two columns that share no rows", async ({ page }) => {
  for (const department of ["org%3Aeinkauf", "org%3Avertrieb"]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/r/main/my-area?department=${department}`);
    const wide = await contentBoxes(page);
    expect(wide.columns.map((column) => column.length)).toEqual([2, 3]);
    const [left = [], middle = []] = wide.columns;
    const [processes] = left;
    const [usage] = middle;
    expect(Math.abs((usage?.top ?? 0) - (processes?.top ?? -1))).toBeLessThan(1);
    expect(usage?.x ?? 0).toBeGreaterThan(processes?.x ?? 0);
    expectStacked(left);
    expectStacked(middle);
    // „Meine Prozesse“ ends at its own content, never stretched to the middle column's height.
    const stretch = await page
      .locator("[data-content-column] > section")
      .first()
      .evaluate((section) => {
        const last = section.lastElementChild?.getBoundingClientRect().bottom ?? 0;
        return section.getBoundingClientRect().bottom - last;
      });
    expect(stretch).toBeLessThan(40);

    await page.setViewportSize({ width: 640, height: 900 });
    const narrow = await contentBoxes(page);
    const order = [...narrow.columns.flat(), ...narrow.rail.slice(0, 1)];
    expect(order).toHaveLength(6);
    expectStacked(order);
  }
});

// The case that matters most: a tall "Meine Prozesse" beside a shorter middle column. The
// left card is taller than "Wer nutzt was", and "Unsere Daten" still starts beside it, right below
// "Wer nutzt was", never below the bottom of "Meine Prozesse".
test("Mein Bereich: a tall Meine Prozesse leaves no gap under Wer nutzt was", async ({ page }) => {
  const longName = Array.from({ length: 300 }, (_, index) => `Schritt${index}`).join(" ");
  await renameElements(page, { "process:p2p": longName });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/r/main/my-area?department=org%3Aeinkauf");
  const wide = await contentBoxes(page);
  const [left = [], middle = []] = wide.columns;
  const [processes] = left;
  const [usage, data] = middle;
  expect(processes?.bottom ?? 0).toBeGreaterThan((usage?.bottom ?? 0) + 16);
  expectStacked(middle);
  expect(data?.top ?? Number.POSITIVE_INFINITY).toBeLessThan(processes?.bottom ?? 0);
});
