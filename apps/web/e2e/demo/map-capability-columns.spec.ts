// The Fähigkeitenlandkarte in value-chain columns on the demo company, in a 4K window
// (3840×1859) and at 1920×1080 and 1440×900: the
// domains in the declared order (catalog/capabilities.c4v) flow down balanced columns, a short one
// below another, each right below the one above it (no row alignment, no gaps); the column count
// follows the canvas's shape and the map fills the panel's width at a readable zoom, and its
// height where it is fitted below zoom 1; every card of the map equally wide; the tile names whole
// (wrapped to two lines, never cut). Each window attaches its screenshot. jsdom has no layout: test/capabilities-width.test.ts and
// packages/views test/capability-columns.test.ts check the numbers behind it.
//
// Part of the Playwright project `demo` (`pnpm e2e --demo`, CI job e2e), after demo-load.spec.ts
// (one worker, files in alphabetical order): it needs the demo company on main. It writes nothing.
import type { Page } from "@playwright/test";
import { adminCredentials } from "../support/env";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

/** The local admin's sign-in: `?method=local`, the form alone (the stack has a mock IdP too). */
async function signInAsAdmin(page: Page): Promise<void> {
  const admin = adminCredentials();
  await page.goto("/login?method=local");
  await page.getByLabel(t("shell.signIn.local.username")).fill(admin.username);
  await page.getByLabel(t("shell.signIn.local.password"), { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: t("shell.signIn.local.submit"), exact: true }).click();
  await expect(page).toHaveURL(/\/r\/main\/landscape$/);
}

/** The value chain as the demo company's catalog/capabilities.c4v declares it. */
const DOMAINS = [
  "capability:markt_kunde",
  "capability:entwicklung",
  "capability:supply_chain",
  "capability:fertigung",
  "capability:qualitaet",
  "capability:service",
  "capability:finanzen_verwaltung",
];

/** Five balanced columns: Entwicklung over Supply Chain, Qualität over Service. */
const FIVE = [
  ["capability:markt_kunde"],
  ["capability:entwicklung", "capability:supply_chain"],
  ["capability:fertigung"],
  ["capability:qualitaet", "capability:service"],
  ["capability:finanzen_verwaltung"],
];

const WINDOWS = [
  // wide and short: six columns at zoom 1 (packages/views test/capability-columns.test.ts)
  {
    name: "3840×1859",
    viewport: { width: 3840, height: 1859 },
    columns: [
      ["capability:markt_kunde"],
      ["capability:entwicklung"],
      ["capability:supply_chain"],
      ["capability:fertigung"],
      ["capability:qualitaet", "capability:service"],
      ["capability:finanzen_verwaltung"],
    ],
  },
  { name: "1920×1080", viewport: { width: 1920, height: 1080 }, columns: FIVE },
  { name: "1440×900", viewport: { width: 1440, height: 900 }, columns: FIVE },
] as const;

interface Drawn {
  readonly id: string;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly parent: string | undefined;
}

for (const size of WINDOWS) {
  test.describe(`the capability map in a window of ${size.name}`, () => {
    test.use({ viewport: size.viewport });

    test("value-chain columns across the width, no gaps, equal cards, names whole", async ({
      page,
    }) => {
      await signInAsAdmin(page);
      await page.goto("/r/main/capabilities");
      const map = page.getByRole("region", { name: t("shell.pages.capabilities") });
      await expect(map.locator(`.react-flow__node[data-id="${DOMAINS[0]}"]`)).toBeVisible();
      await page.mouse.move(0, 0);

      // Every node's box on screen and its parent (React Flow's `parentId` is in the graph only:
      // the parent is the domain or nested capability whose box holds it, smallest first).
      const drawn: Drawn[] = await map.evaluate((region) => {
        const boxes = [...region.querySelectorAll<HTMLElement>(".react-flow__node")].map(
          (element) => {
            const box = element.getBoundingClientRect();
            return {
              id: element.dataset.id ?? "",
              left: box.left,
              top: box.top,
              right: box.right,
              bottom: box.bottom,
              width: box.width,
              area: box.width * box.height,
            };
          },
        );
        return boxes.map((box) => {
          const holders = boxes
            .filter(
              (other) =>
                other.id !== box.id &&
                other.area > box.area &&
                other.left <= box.left + 0.5 &&
                other.right >= box.right - 0.5 &&
                other.top <= box.top + 0.5 &&
                other.bottom >= box.bottom - 0.5,
            )
            .sort((a, b) => a.area - b.area);
          const { area: _area, ...rest } = box;
          return { ...rest, parent: holders[0]?.id };
        });
      });
      const byId = new Map(drawn.map((box) => [box.id, box]));
      const domains = DOMAINS.map((id) => byId.get(id) as Drawn);
      for (const [i, domain] of domains.entries()) expect(domain, DOMAINS[i]).toBeDefined();

      // The columns: the domains grouped by their left edge, left to right.
      const columns = new Map<number, Drawn[]>();
      for (const domain of domains) {
        const left = Math.round(domain.left);
        columns.set(left, [...(columns.get(left) ?? []), domain]);
      }
      const ordered = [...columns]
        .sort(([a], [b]) => a - b)
        .map(([, column]) => column.sort((a, b) => a.top - b.top));
      // The declared order, down each column, then across.
      expect(ordered.flat().map((domain) => domain.id)).toEqual(DOMAINS);
      expect(ordered.map((column) => column.map((domain) => domain.id))).toEqual(size.columns);

      // No row alignment and no gaps: each column starts at the same top, and a domain below
      // another starts the columns' gap below it (32px at the map's zoom).
      const zoom = await map
        .locator(".react-flow__viewport")
        .evaluate((element) =>
          Number(/scale\(([\d.]+)\)/u.exec((element as HTMLElement).style.transform)?.[1] ?? "1"),
        );
      const tops = ordered.map((column) => Math.round((column[0] as Drawn).top));
      expect(new Set(tops).size, "the columns start level").toBe(1);
      for (const column of ordered) {
        for (const [i, domain] of column.slice(1).entries()) {
          const above = column[i] as Drawn;
          expect(Math.abs(domain.top - above.bottom - 32 * zoom), domain.id).toBeLessThan(1.5);
        }
      }

      // Readable: the map starts no smaller than the readable zoom (0.8) and at most at 1.
      expect(zoom).toBeGreaterThanOrEqual(0.8 - 0.005);
      expect(zoom).toBeLessThanOrEqual(1);

      // Across the width: the first column starts and the last ends within the fit's padding of
      // the panel's edges, the map centred in it.
      const panel = await map.locator(".react-flow").evaluate((element) => {
        const box = element.getBoundingClientRect();
        return {
          left: box.left,
          right: box.right,
          top: box.top,
          bottom: box.bottom,
          width: box.width,
        };
      });
      const first = Math.min(...domains.map((domain) => domain.left));
      const last = Math.max(...domains.map((domain) => domain.right));
      const inset = panel.width * 0.04 + (24 + 8) * zoom;
      expect(first - panel.left, "left edge").toBeLessThanOrEqual(inset);
      expect(panel.right - last, "right edge").toBeLessThanOrEqual(inset);
      // Fitted below zoom 1, the map fills the height too: its whole drawing is in the canvas.
      if (zoom < 1) {
        const lowest = Math.max(...domains.map((domain) => domain.bottom));
        expect(lowest, "the map's bottom in the canvas").toBeLessThanOrEqual(panel.bottom);
      }

      // Equal cards: every domain equally wide, every card in a domain equally wide.
      expect(new Set(domains.map((domain) => Math.round(domain.width))).size).toBe(1);
      const cards = drawn.filter((box) => box.parent !== undefined && DOMAINS.includes(box.parent));
      expect(cards.length).toBeGreaterThan(30);
      expect(new Set(cards.map((card) => Math.round(card.width))).size).toBe(1);

      // Names whole: no tile name is cut (two lines at most, `line-clamp-2`), at a readable size.
      const names = await map.locator("[data-tile-name]").evaluateAll((elements) =>
        elements.map((element) => ({
          name: element.textContent ?? "",
          cut: element.scrollHeight > element.clientHeight + 1,
          wide: element.scrollWidth > element.clientWidth + 1,
          // 18px lines, measured before the canvas's zoom (`offsetHeight`)
          lines: Math.round((element as HTMLElement).offsetHeight / 18),
        })),
      );
      expect(names.length).toBe(cards.length);
      expect(names.filter((name) => name.cut || name.wide).map((name) => name.name)).toEqual([]);
      for (const name of names) expect(name.lines, name.name).toBeLessThanOrEqual(2);

      // Präsentieren, the fit control and the legend are still there.
      await expect(map.getByRole("button", { name: t("canvas.controls.fitView") })).toBeVisible();
      await expect(map.getByRole("region", { name: t("canvas.legend.title") })).toBeVisible();

      const shot = test.info().outputPath(`capability-map-${size.name}.png`);
      await page.screenshot({ path: shot, animations: "disabled", caret: "hide" });
      await test.info().attach(`capability-map-${size.name}.png`, {
        path: shot,
        contentType: "image/png",
      });
    });
  });
}
