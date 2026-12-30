// #807: whoever comes to „Wissen“ over the link from a step and types into its search is not thrown to the top of a short
// page: the field stays where it is, while the answer is on its way and with a short one. Only a real browser scrolls. The
// sources and the answers are invented here, so that the page is as short as the test needs it.
import type {
  KnowledgePageHit,
  KnowledgeSearchResponse,
  KnowledgeSource,
} from "@c4visual/api-contract";
import { expect, test } from "./support/test";
import { t } from "./support/texts";

const ID = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0001";
const AT = "2026-11-03T08:00:00.000Z";
const SOURCES: KnowledgeSource[] = [1, 2, 3].map((number) => ({
  id: ID.replace(/1$/, `${number}`),
  element: "element:erp",
  name: `Handbuch ${number}`,
  ai: false,
  details: {
    ...{ kind: "files", publisher: "vendor", version: null, language: null, licence: null },
    ...{ rightsHolder: null, responsible: null, ended: false, outdatedMonths: 12 },
    live: { state: ID, pages: 3, since: AT, incomplete: false, dictionary: null },
    maintenance: null,
  },
}));
const NONE = { hits: [], more: false };
const NOTHING: KnowledgeSearchResponse = {
  ...{ documents: NONE, tables: NONE, pages: NONE, systems: [], complete: true, by: "words" },
};

const PASSAGE = "Ein langer Absatz aus dem Handbuch. ".repeat(12);
const LONG: KnowledgeSearchResponse = {
  ...NOTHING,
  pages: {
    hits: [1, 2, 3, 4, 5].map(
      (number): KnowledgePageHit => ({
        ...{ source: ID, sourceName: "Handbuch 1", element: "element:erp", lifecycle: null },
        ...{ ai: false, key: `${number}`.repeat(32), title: `Seite ${number}`, version: null },
        publisher: "vendor",
        ...{ date: null, original: { kind: "file", file: "handbuch.pdf", page: number } },
        ...{ readAt: AT, outdated: false, heading: 0, weak: false, path: [] },
        passage: [{ text: PASSAGE, found: false }],
      }),
    ),
    more: false,
  },
};

for (const [name, size] of [
  ["a wide window", { width: 1440, height: 900 }],
  ["a phone", { width: 390, height: 844 }],
] as const) {
  test(`typing into the search of „Wissen“ moves nothing on a short page, on ${name}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.route("**/api/v1/knowledge/sources?*", (route) =>
      route.fulfill({ json: { sources: SOURCES } }),
    );
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route("**/api/v1/knowledge/search", async (route) => {
      await answered;
      const isLong = route.request().postData()?.includes("lang") === true;
      await route.fulfill({ json: isLong ? LONG : NOTHING });
    });

    await page.goto("/r/main/process/p2p?step=bestellen&rail=instructions");
    await page.locator("[data-step-knowledge]").getByRole("link").click();
    const field = page.locator("[data-knowledge-section]").getByRole("searchbox");
    await expect(field).toBeInViewport();
    await field.click();
    const top = () => field.evaluate((input) => Math.round(input.getBoundingClientRect().top));
    const before = await top();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

    const results = page.locator("[data-knowledge-results]");
    for (const letter of "xyz") {
      await page.keyboard.type(letter);
      expect(await top()).toBe(before);
    }
    await expect(results.getByRole("status")).toHaveText(t("knowledge.search.pending"));
    expect(await top()).toBe(before);
    answer();
    await expect(results.getByRole("status")).toContainText(
      t("knowledge.search.nothing", { text: "xyz" }),
    );
    expect(await top()).toBe(before);
    // The page keeps its length below the card, which is no higher than what it says.
    const card = page.locator("[data-knowledge-section]");
    const spare = await card.evaluate(
      (section) =>
        section.getBoundingClientRect().bottom -
        (section.querySelector("[data-knowledge-results]")?.getBoundingClientRect().bottom ?? 0),
    );
    expect(spare).toBeLessThan(5);

    // The field emptied again: the sources are back, in the same place.
    await field.fill("");
    await expect(page.getByRole("link", { name: "Handbuch 1", exact: true })).toBeVisible();
    expect(await top()).toBe(before);

    // A long answer lets the page scroll further than it could before; then another word takes the place of the first.
    await field.fill("lang");
    await expect(results.getByRole("link", { name: "Seite 5", exact: true })).toBeVisible();
    await field.evaluate((input) => window.scrollBy(0, input.getBoundingClientRect().top - 80));
    expect(await top()).toBe(80);
    await field.press("ControlOrMeta+a");
    await page.keyboard.type("x");
    await expect(results).toHaveCount(0);
    expect(await top()).toBe(80);
    await page.keyboard.type("y");
    await expect(results.getByRole("status")).toContainText(
      t("knowledge.search.nothing", { text: "xy" }),
    );
    expect(await top()).toBe(80);
    await field.fill("");
    await expect(page.getByRole("link", { name: "Handbuch 1", exact: true })).toBeVisible();
    expect(await top()).toBe(80);
    // Nothing is held any longer than the page needs it.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.locator("[data-knowledge-room]")).not.toHaveAttribute("style", /min-height/);
  });
}
