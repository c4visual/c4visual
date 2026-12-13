// The first-run journey, second half: after the upload (upload.setup.ts) all
// four views render in a real browser, with the view worker, ELK, React Flow and bpmn-js, and the
// Order-to-Cash journey shows the Medienbruch between CRM and ERP. Each test starts on the landscape
// and opens its view from the sidebar, as a user does; so do Mein Bereich and Architektur.
import { readFile } from "node:fs/promises";
import { UpdateUserPreferencesRequest, type UserPreferences } from "@c4visual/api-contract";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { t } from "./support/texts";

/** A React Flow node by its view-graph id (the element key for element nodes). */
const NODE = (id: string) => `.react-flow__node[data-id="${id}"]`;

/**
 * How far (px, the largest difference of its box) a canvas button lies from its anchor in the
 * item: the buttons are drawn in an action layer beside the items, each over the hidden
 * anchor that keeps its place in the item. jsdom has no boxes, so only a browser checks this.
 */
async function offAnchor(item: Locator, kind: "open" | "toggle", button: Locator) {
  const box = (element: Element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return [x, y, width, height];
  };
  const [anchor, own] = [
    await item.locator(`[data-action-anchor="${kind}"]`).evaluate(box),
    await button.evaluate(box),
  ];
  return Math.max(...anchor.map((value, index) => Math.abs(value - (own[index] ?? 0))));
}

async function openFromSidebar(page: Page, label: string) {
  await page.goto("/r/main/landscape");
  const nav = page.getByRole("navigation", { name: t("shell.nav.label") });
  await nav.getByRole("link", { name: label, exact: true }).click();
}

test("the landscape starts as the overview; expanded it shows the systems in their ISA-95 lanes, and the KPIs", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/r\/main\/landscape$/);
  await expect(
    page.getByRole("heading", { level: 1, name: t("shell.pages.landscape") }),
  ).toBeVisible();
  await expect(page.getByText(t("explore.landscape.kpi.medienbrueche"))).toBeVisible();

  const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
  // Management mode (the admin's default) starts with the overview: every ISA-95 band is
  // one collapsed card, the interfaces between them bundled with their count.
  for (const band of ["group:level:isa4", "group:level:isa3", "group:level:ot", "group:external"]) {
    await expect(diagram.locator(`${NODE(band)} [data-collapsed]`)).toBeVisible();
  }
  await expect(diagram.locator(NODE("element:erp"))).toHaveCount(0);
  await expect(diagram.locator(".react-flow__edge path[data-bundle]").first()).toBeAttached();
  await expect(page.getByText(t("explore.landscape.hint"), { exact: true })).toBeVisible();

  // "Alle aufklappen": the systems in their lanes; the URL says so, and can be shared.
  await diagram
    .getByRole("button", { name: t("explore.landscape.expandAll"), exact: true })
    .click();
  await expect(page).toHaveURL(/[?&]collapsed=none/);
  for (const system of ["element:erp", "element:crm", "element:mes", "element:wms"]) {
    await expect(diagram.locator(NODE(system))).toBeVisible();
  }
  // The laid-out edges are drawn (ELK in the view worker, React Flow in the page).
  await expect(diagram.locator(".react-flow__edge").first()).toBeAttached();

  // The chevron of a band collapses it again, alone. It is drawn beside the band, over its
  // anchor in the band's title row, at the fitted zoom and zoomed in.
  const external = diagram.locator(NODE("group:external"));
  const chevron = diagram.getByRole("button", {
    name: t("canvas.group.collapse", { name: t("views.landscape.group.external") }),
    exact: true,
  });
  await expect.poll(() => offAnchor(external, "toggle", chevron)).toBeLessThanOrEqual(1);
  const zoom = (key: "canvas.controls.zoomIn" | "canvas.controls.zoomOut") =>
    diagram.getByRole("button", { name: t(key), exact: true }).click();
  await zoom("canvas.controls.zoomIn");
  await expect.poll(() => offAnchor(external, "toggle", chevron)).toBeLessThanOrEqual(1);
  await zoom("canvas.controls.zoomOut");
  await chevron.click();
  await expect(page).toHaveURL(/[?&]collapsed=external/);
  await expect(external.locator("[data-collapsed]")).toBeVisible();
  await expect(diagram.locator(NODE("element:erp"))).toBeVisible();
});

test("the compact landscape filters keep their URL state and removable chips", async ({ page }) => {
  await page.goto("/r/main/landscape?grouping=site");
  const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
  const filters = diagram.getByRole("button", { name: t("explore.filters.label"), exact: true });
  await expect(filters).toBeVisible();
  await expect(page.getByRole("combobox", { name: t("explore.filters.origin.label") })).toHaveCount(
    0,
  );
  await filters.click();
  const popover = page.getByRole("dialog", { name: t("explore.filters.label"), exact: true });
  await expect(popover).toBeVisible();
  await popover
    .getByRole("combobox", { name: t("explore.filters.origin.label") })
    .selectOption("local");
  await expect.poll(() => new URL(page.url()).searchParams.get("origin")).toBe("local");
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  await expect(
    diagram.getByRole("button", { name: `${t("explore.filters.label")} · 1`, exact: true }),
  ).toBeFocused();
  const remove = diagram.getByRole("button", {
    name: t("explore.filters.remove", {
      filter: `${t("explore.filters.origin.label")}: ${t("explore.filters.origin.local")}`,
    }),
  });
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/r\/main\/landscape\?grouping=site$/);
  await expect(filters).toBeFocused();
});

test("click-through by single clicks: overview, department, system, modules and back", async ({
  page,
}) => {
  const open = (name: string) => ({ name: t("canvas.open", { name }), exact: true });
  // The pointer goes to a card's title row: the middle of a system card may lie on one of the
  // modules drawn inside it, which are cards of their own.
  const title = { position: { x: 24, y: 16 } };
  await page.goto("/r/main/landscape?grouping=department");
  const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
  const trail = page.getByRole("navigation", { name: t("explore.landscape.breadcrumb.label") });

  await test.step("company: the collapsed overview by department", async () => {
    const vertrieb = diagram.locator(NODE("group:org:vertrieb"));
    await expect(vertrieb.locator("[data-collapsed]")).toBeVisible();
    await expect(diagram.locator(NODE("element:crm"))).toHaveCount(0);
    // The open button of a collapsed group card is always shown: one click opens the department.
    // The buttons are drawn beside their items, not inside them.
    await diagram.getByRole("button", open("Vertrieb")).click();
    await expect(page).toHaveURL(/level=L1&focus=org%3Avertrieb/);
    await expect(page.getByRole("heading", { level: 1, name: "Vertrieb" })).toBeVisible();
    await expect(trail.getByRole("link")).toHaveText([t("nav.landscape"), "Vertrieb"]);
  });

  await test.step("department: the open button of a system card opens its context", async () => {
    const erp = diagram.locator(NODE("element:erp"));
    await erp.hover(title);
    // Shown on the hover, over its anchor at the card's title row.
    const button = diagram.getByRole("button", open("ERP"));
    await expect(button).toBeVisible();
    await expect.poll(() => offAnchor(erp, "open", button)).toBeLessThanOrEqual(1);
    await button.click();
    await expect(page).toHaveURL(/level=L2&focus=element%3Aerp/);
    await expect(page.getByRole("heading", { level: 1, name: "ERP" })).toBeVisible();
    await expect(trail.getByRole("link")).toHaveText([t("nav.landscape"), "ERP"]);
  });

  await test.step("system: the context's own system opens its modules", async () => {
    const erp = diagram.locator(NODE("element:erp"));
    await erp.hover(title);
    await diagram.getByRole("button", open("ERP")).click();
    await expect(page).toHaveURL(/level=L3&focus=element%3Aerp/);
    await expect(diagram.locator(NODE("element:erp.vertrieb"))).toBeVisible();
    await expect(trail.getByRole("link")).toHaveText([
      t("nav.landscape"),
      "ERP",
      t("explore.landscape.breadcrumb.functional"),
    ]);
  });

  await test.step("and back: the breadcrumb leads up, a step at a time", async () => {
    await trail.getByRole("link", { name: "ERP", exact: true }).click();
    await expect(page).toHaveURL(/level=L2&focus=element%3Aerp/);
    await expect(diagram.locator(NODE("element:erp.vertrieb"))).toHaveCount(0);
    await trail.getByRole("link", { name: t("nav.landscape"), exact: true }).click();
    await expect(page).toHaveURL(/\/r\/main\/landscape\?grouping=department$/);
    await expect(diagram.locator(`${NODE("group:org:vertrieb")} [data-collapsed]`)).toBeVisible();
  });

  await test.step("a click on a card shows its details beside the diagram's frame", async () => {
    await page.goto("/r/main/landscape?grouping=department&collapsed=none");
    await diagram.locator(NODE("element:crm")).click();
    const details = page.getByRole("complementary", {
      name: t("explore.element.panel", { name: "CRM" }),
    });
    await expect(details).toBeVisible();
    // A column right of the frame at 1440px, not above its top (sticky further down while the
    // page scrolls), as tall as its content: no scroller of its own (#449).
    const frame = await diagram.boundingBox();
    const sheet = await details.boundingBox();
    if (frame === null || sheet === null) throw new Error("no box");
    expect(sheet.x).toBeGreaterThanOrEqual(frame.x + frame.width);
    expect(sheet.y).toBeGreaterThanOrEqual(frame.y - 1);
    expect(
      await details.evaluate((element) => element.scrollHeight <= element.clientHeight + 1),
    ).toBe(true);
    await expect(
      details.getByRole("button", { name: t("explore.element.links.systemContext"), exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);
  });
});

test("the landscape starts readable, Fit shows all of it, a double click opens ERP", async ({
  page,
}) => {
  // Expanded (`collapsed=none`): Management's overview is small and draws no system cards.
  await page.goto("/r/main/landscape?collapsed=none");
  const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
  const viewport = diagram.locator(".react-flow__viewport");
  // At 1440px the whole landscape fits only at about 0.55: it starts at the readable zoom
  // (READABLE_ZOOM, 0.8) and is panned.
  await expect(viewport).toHaveAttribute("style", /scale\(0\.8\)/);
  await diagram.getByRole("button", { name: t("canvas.controls.fitView") }).click();
  await expect(viewport).not.toHaveAttribute("style", /scale\(0\.8\)/);
  const zoom = await viewport.evaluate((element) =>
    Number(/scale\(([\d.]+)\)/.exec((element as HTMLElement).style.transform)?.[1]),
  );
  expect(zoom).toBeLessThan(0.8);

  // The first click of a double click selects ERP and opens the element panel, which narrows
  // the canvas, so the second click lands beside the card; the double click still opens ERP's
  // context. A real mouse, so the browser counts the clicks.
  await page.goto("/r/main/landscape?collapsed=none");
  await expect(viewport).toHaveAttribute("style", /scale\(0\.8\)/);
  await diagram.evaluate((element) => element.scrollIntoView({ block: "end" }));
  const box = await diagram.locator(NODE("element:erp")).boundingBox();
  if (box === null) throw new Error("ERP has no box");
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page).toHaveURL(/level=L2&focus=element%3Aerp/);
  await expect(page.getByRole("heading", { level: 1, name: "ERP" })).toBeVisible();
});

test("a wheel over the landscape scrolls the page; Ctrl + wheel zooms the diagram", async ({
  page,
}) => {
  // The diagram sits in a page that scrolls, so a plain wheel over it must scroll the page
  // (the embedded-map pattern); zooming takes Ctrl. A real mouse wheel, as a user's.
  // Expanded (`collapsed=none`): Management's overview is small and starts at zoom 1.
  await page.goto("/r/main/landscape?collapsed=none");
  const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
  const viewport = diagram.locator(".react-flow__viewport");
  await expect(viewport).toHaveAttribute("style", /scale\(0\.8\)/);
  const start = await viewport.getAttribute("style");
  // The canvas fits the window (900px high): at most the window minus the 24px margin.
  const canvas = diagram.locator(".c4v-canvas");
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("the canvas has no box");
  expect(box.height).toBeLessThanOrEqual(900 - 24);
  const scrollY = () => page.evaluate(() => window.scrollY);
  expect(await scrollY()).toBe(0);

  await page.mouse.move(box.x + box.width / 2, box.y + 120);
  await page.mouse.wheel(0, 240);
  await expect.poll(scrollY).toBeGreaterThan(0);
  // The zoom and the position stayed, and the hint names the gesture.
  await expect(viewport).toHaveAttribute("style", start ?? "");
  await expect(diagram.getByText(t("canvas.wheelHint.ctrl"))).toBeVisible();

  // Ctrl + wheel zooms in; the page stays where it is.
  const scrolled = await scrollY();
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -240);
  await page.keyboard.up("Control");
  await expect(viewport).not.toHaveAttribute("style", /scale\(0\.8\)/);
  const zoom = await viewport.evaluate((element) =>
    Number(/scale\(([\d.]+)\)/.exec((element as HTMLElement).style.transform)?.[1]),
  );
  expect(zoom).toBeGreaterThan(0.8);
  expect(await scrollY()).toBe(scrolled);
});

test("the keyboard keeps the focused landscape item inside the diagram", async ({ page }) => {
  // The focused item stays on the canvas after Tab and after arrow keys, also when a
  // node's position is relative to its lane. Real keys, as a keyboard user's.
  // Expanded: Management's collapsed overview fits at zoom 1; this needs off-screen items.
  await page.goto("/r/main/landscape?collapsed=none");
  const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
  await expect(diagram.locator(".react-flow__viewport")).toHaveAttribute("style", /scale\(0\.8\)/);

  /**
   * "inside", or where the focused item is drawn against the diagram area. A line is an item too
   * (`edgesFocusable`): its route's midpoint, where the keyboard order places it, is shown.
   */
  const focused = () =>
    page.evaluate(() => {
      const item = document.activeElement;
      const area = item?.closest(".react-flow");
      if (item instanceof SVGElement && item.classList.contains("react-flow__edge") && area) {
        const route = item.querySelector<SVGPathElement>(".react-flow__edge-interaction");
        const matrix = route?.getScreenCTM();
        if (!route || !matrix) return `${item.dataset.id} is not drawn`;
        const at = route.getPointAtLength(route.getTotalLength() / 2);
        const point = new DOMPoint(at.x, at.y).matrixTransform(matrix);
        const within = area.getBoundingClientRect();
        const shown =
          point.x >= within.left - 1 &&
          point.x <= within.right + 1 &&
          point.y >= within.top - 1 &&
          point.y <= within.bottom + 1 &&
          point.y > 0 &&
          point.y < window.innerHeight;
        return shown
          ? "inside"
          : `${item.dataset.id} at ${Math.round(point.x)},${Math.round(point.y)}, area ${Math.round(within.left)},${Math.round(within.top)} ${Math.round(within.width)}x${Math.round(within.height)}`;
      }
      if (!(item instanceof HTMLElement) || !item.classList.contains("react-flow__node") || !area) {
        return "no item has the focus";
      }
      const box = item.getBoundingClientRect();
      const within = area.getBoundingClientRect();
      // An item larger than the area (a lane) is shown from its top left corner.
      const across = box.right <= within.right + 1 || box.width > within.width * 0.9;
      const down = box.bottom <= within.bottom + 1 || box.height > within.height * 0.9;
      const shown = box.left >= within.left - 1 && box.top >= within.top - 1 && across && down;
      const onScreen = box.bottom > 0 && box.top < window.innerHeight;
      return shown && onScreen
        ? "inside"
        : `${item.dataset.id} at ${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.width)}x${Math.round(box.height)}, area ${Math.round(within.left)},${Math.round(within.top)} ${Math.round(within.width)}x${Math.round(within.height)}`;
    });

  // Tab from the control before the diagram's item: the last one that is not in the canvas.
  const stop = diagram.locator('.react-flow__node[tabindex="0"]');
  await expect(stop).toHaveCount(1);
  await stop.evaluate((element) => {
    const stops = [
      ...document.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input, select, textarea, [tabindex="0"]',
      ),
    ].filter((candidate) => candidate.offsetParent !== null);
    stops[stops.indexOf(element as HTMLElement) - 1]?.focus();
  });
  for (let presses = 0; presses < 60; presses += 1) {
    await page.keyboard.press("Tab");
    if ((await diagram.locator(".react-flow__node:focus").count()) > 0) break;
  }
  await expect.poll(focused).toBe("inside");

  for (const key of [
    "ArrowDown",
    "ArrowDown",
    "ArrowRight",
    "End",
    "ArrowUp",
    "Home",
    "ArrowLeft",
  ]) {
    await page.keyboard.press(key);
    await expect.poll(focused, { message: `after ${key}` }).toBe("inside");
  }
});

test("Escape in the command palette returns the focus to the search field; the tab names the page", async ({
  page,
}) => {
  // The app's dialogs have no Radix trigger, so closing one must return the focus
  // by hand; and every tab names its page, not just "C4visual".
  await page.goto("/r/main/landscape");
  await expect(page).toHaveTitle(new RegExp(`^${t("shell.pages.landscape")} · C4visual`));
  const search = page.getByRole("button", {
    name: new RegExp(`^${t("shell.search.placeholder")}`),
  });
  await search.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(search).toBeFocused();

  // A page change renames the tab and is announced to screen readers.
  const nav = page.getByRole("navigation", { name: t("shell.nav.label") });
  await nav.getByRole("link", { name: t("nav.processes"), exact: true }).click();
  await expect(page).toHaveTitle(new RegExp(`^${t("shell.pages.processes")} · C4visual`));
  await expect(page.locator('[aria-live="polite"][data-slot="route-announcer"]')).toHaveText(
    t("shell.pageAnnouncement", { page: t("shell.pages.processes") }),
  );
});

test("the process journey of Order-to-Cash opens from the process list", async ({ page }) => {
  await openFromSidebar(page, t("nav.processes"));
  await expect(page).toHaveURL(/\/r\/main\/process$/);
  await expect(
    page.getByRole("heading", { level: 1, name: t("explore.processes.title"), exact: true }),
  ).toBeVisible();
  const process = page
    .getByRole("region", { name: "Vertrieb", exact: true })
    .getByRole("link", { name: /Order-to-Cash/ });
  await expect(process).toHaveCount(1);
  await process.click();
  await expect(page).toHaveURL(/\/r\/main\/process\/o2c$/);
  await expect(page.getByRole("heading", { level: 1, name: "Order-to-Cash" })).toBeVisible();

  // bpmn-js draws the BPMN file of the process, with the bpmn.io watermark (its license).
  const flow = page.getByRole("region", { name: t("explore.journey.flow") });
  await expect(flow.locator('.djs-element[data-element-id="Task_Angebot"]')).toBeVisible();
  await expect(flow.locator(".bjs-powered-by")).toBeVisible();
  // The journey pane: the systems the process touches.
  const path = page.getByRole("region", { name: t("explore.journey.path") });
  for (const system of ["element:crm", "element:wms", "element:speditionsportal", "element:dms"]) {
    await expect(path.locator(NODE(system))).toBeVisible();
  }
});

test("the Stammdaten view shows the Datenhoheitsmatrix and an object's data flow", async ({
  page,
}) => {
  await openFromSidebar(page, t("nav.masterData"));
  await expect(page).toHaveURL(/\/r\/main\/masterdata\/data-ownership$/);
  const matrix = page.getByRole("region", { name: t("shell.pages.masterDataMatrix") });
  // A column per object (the example has fewer objects than systems), the systems
  // down; the object's chevron opens its groups.
  await expect(matrix.getByRole("rowheader", { name: "ERP", exact: true })).toBeVisible();
  await matrix
    .getByRole("button", { name: t("views.matrix.fold.expand", { name: "Materialstamm" }) })
    .click();
  const konstruktion = matrix.locator('thead th[data-column="data:material.konstruktion"]');
  await expect(konstruktion).toBeVisible();

  await matrix
    .locator('thead th[data-object="data:material"][scope="colgroup"]')
    .getByRole("link")
    .click();
  await expect(page).toHaveURL(/\/r\/main\/masterdata\/material$/);
  await expect(page.getByRole("heading", { level: 1, name: "Materialstamm" })).toBeVisible();
  const flow = page.getByRole("region", {
    name: t("explore.masterData.flowLabel", { name: "Materialstamm" }),
  });
  for (const id of ["data:material", "element:plm", "element:erp"]) {
    await expect(flow.locator(NODE(id))).toBeVisible();
  }
});

test("the capability heatmap shows the tiles with the Qualitätsprüfung gap", async ({ page }) => {
  await openFromSidebar(page, t("nav.capabilities"));
  await expect(page).toHaveURL(/\/r\/main\/capabilities$/);
  await expect(
    page.getByRole("heading", { level: 1, name: t("shell.pages.capabilities") }),
  ).toBeVisible();
  // "… 14 unterstützt 1 Lücke …": exactly one gap.
  const summary = page.getByRole("region", { name: t("explore.capabilities.summary") });
  const gaps = t("explore.capabilities.counts.gaps", { count: 1 });
  await expect(summary).toContainText(new RegExp(`(^|\\D)1\\s*${gaps}`));
  // Each tile names its coverage, never colour alone: the gap, Bestandsführung's two
  // systems (ERP and WMS), and Auftragsabwicklung's module and process.
  await expect(page.locator(NODE("capability:qualitaetspruefung"))).toContainText(
    t("views.heatmap.tile.gap"),
  );
  await expect(page.locator(NODE("capability:bestandsfuehrung"))).toContainText(
    t("views.heatmap.tile.systems", { count: 2 }),
  );
  const auftrag = page.locator(NODE("capability:auftragsabwicklung"));
  await expect(auftrag).toContainText("ERP · Vertrieb");
  await expect(auftrag).toContainText(
    `${t("views.heatmap.tile.processes", { count: 1 })} Order-to-Cash`,
  );
});

test("Mein Bereich opens from the sidebar and shows the KeyUser page of Vertrieb", async ({
  page,
}) => {
  await openFromSidebar(page, t("nav.myArea"));
  await expect(page).toHaveURL(/\/r\/main\/my-area$/);
  const nav = page.getByRole("navigation", { name: t("shell.nav.label") });
  await expect(nav.getByRole("link", { name: t("nav.myArea"), exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // The admin has no department scope: the page starts on the model's first department and
  // offers the department select (apps/web/CLAUDE.md, Routes).
  await expect(page.getByRole("heading", { level: 1, name: "Einkauf" })).toBeVisible();
  await page
    .getByRole("combobox", { name: t("explore.myArea.department") })
    .selectOption("org:vertrieb");
  await expect(page).toHaveURL(/\/r\/main\/my-area\?department=org(%3A|:)vertrieb$/);

  // The KeyUser design's page of Vertrieb: the header, its processes and who uses what.
  await expect(page.getByRole("heading", { level: 1, name: "Vertrieb" })).toBeVisible();
  await expect(
    page.getByText(
      [
        t("explore.myArea.roles", { count: 2 }),
        t("explore.myArea.people", { count: 12 }),
        "Werk A",
        t("explore.myArea.partOf", { name: "Geschäftsführung" }),
      ].join(" · "),
      { exact: true },
    ),
  ).toBeVisible();
  // Processes open from their panel; the header has no process button.
  const processes = page.getByRole("region", { name: t("explore.myArea.processes.title") });
  await expect(processes.getByRole("link", { name: /Order-to-Cash/ })).toHaveAttribute(
    "href",
    "/r/main/process/o2c",
  );
  const usage = page.getByRole("region", { name: t("explore.myArea.usage.label") });
  const innendienst = usage.locator("[data-role='role:vertrieb.innendienst']");
  await expect(innendienst).toContainText("Vertriebsinnendienst");
  for (const system of ["CRM", "ERP · Vertrieb", "DMS"]) {
    await expect(innendienst.getByText(system, { exact: true })).toBeVisible();
  }
});

test("the menu collapses to the rail and expands again; every page, the editor too, follows it", async ({
  page,
}) => {
  const nav = page.getByRole("navigation", { name: t("shell.nav.label") });
  const width = async () => (await nav.boundingBox())?.width ?? 0;
  const besideContent = async () => {
    const box = await nav.boundingBox();
    const content = await page.locator("#content").boundingBox();
    expect(content?.x).toBeGreaterThanOrEqual((box?.x ?? 0) + (box?.width ?? 0) - 1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);
  };
  await page.goto("/r/main/landscape");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await width()).toBeGreaterThan(200);
  const collapse = nav.getByRole("button", { name: t("shell.nav.collapse"), exact: true });
  await collapse.click();
  const expand = nav.getByRole("button", { name: t("shell.nav.expand"), exact: true });
  await expect(expand).toBeFocused();
  await expect.poll(width).toBeLessThan(70);
  await besideContent();

  // Another page and a reload keep it; so does the editor, which follows the menu's state.
  await nav.getByRole("link", { name: t("nav.myArea"), exact: true }).click();
  await expect(page).toHaveURL(/\/r\/main\/my-area/);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect.poll(width).toBeLessThan(70);
  await page.goto("/r/main/editor");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect.poll(width).toBeLessThan(70);
  await besideContent();

  // Ctrl+B outside a text field expands it again, on the editor page as everywhere.
  await expand.focus();
  await page.keyboard.press("Control+b");
  await expect(collapse).toBeVisible();
  await expect.poll(width).toBeGreaterThan(200);
  await besideContent();
  expect(await page.evaluate(() => localStorage.getItem("c4v.navigation"))).toBe("expanded");
});

test("Architektur opens from the sidebar, shows the catalog tree and opens ERP", async ({
  page,
}) => {
  await openFromSidebar(page, t("nav.architecture"));
  await expect(page).toHaveURL(/\/r\/main\/e$/);
  await expect(
    page.getByRole("heading", { level: 1, name: t("shell.pages.catalog") }),
  ).toBeVisible();

  // The catalog tree: "Systeme" starts open; the other groups and the departments are closed.
  const tree = page.getByRole("complementary", { name: t("explore.catalog.label") });
  /** A catalog group's disclosure button: its label, then the count of its elements. */
  const group = (label: string) =>
    tree.getByRole("button", { name: new RegExp(`^${label} \\d+$`) });
  await expect(group(t("explore.catalog.groups.systems"))).toHaveAttribute("aria-expanded", "true");
  await expect(group(t("explore.catalog.groups.masterData"))).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(tree.getByRole("button", { name: "Vertrieb", exact: true })).toHaveAttribute(
    "aria-expanded",
    "false",
  );

  const erp = tree.getByRole("link", { name: "ERP", exact: true });
  await expect(erp).toHaveAttribute("href", "/r/main/e/element%3Aerp");
  await erp.click();
  await expect(page).toHaveURL(/\/r\/main\/e\/element%3Aerp$/);
  await expect(page.getByRole("heading", { level: 1, name: "ERP" })).toBeVisible();
  const nav = page.getByRole("navigation", { name: t("shell.nav.label") });
  await expect(nav.getByRole("link", { name: t("nav.architecture"), exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("Architektur · Schnittstellen lists the interfaces, filters them and saves them as CSV", async ({
  page,
}) => {
  // The tab under the page header, the table from the compiled model, a filter in the URL
  // and the download of the shown rows, under the server's Content-Security-Policy.
  await page.goto("/r/main/e");
  const tabs = page.getByRole("group", { name: t("nav.architecture") });
  await tabs.getByRole("button", { name: t("explore.catalog.tabs.interfaces") }).click();
  await expect(page).toHaveURL(/\/r\/main\/e\/interfaces$/);
  await expect(
    page.getByRole("heading", { level: 1, name: t("explore.interfaces.title") }),
  ).toBeVisible();

  const table = page.getByRole("table", { name: t("explore.interfaces.title") });
  const rows = table.locator("tbody tr[data-interface]");
  await expect(rows).toHaveCount(20);
  await expect(
    page.getByText(
      `${t("explore.interfaces.count", { count: 20 })} · ${t("explore.interfaces.manualCount", { count: 2 })}`,
    ),
  ).toBeVisible();
  const orders = table.locator('[data-interface="interface:erp_mes_fa"]');
  await expect(orders.getByRole("link", { name: "ERP", exact: true })).toHaveAttribute(
    "href",
    "/r/main/e/element%3Aerp",
  );

  await page.getByRole("button", { name: t("explore.filters.label"), exact: true }).click();
  await page.getByRole("checkbox", { name: t("explore.interfaces.filter.manual") }).check();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/r\/main\/e\/interfaces\?manual=true$/);
  await expect(rows).toHaveCount(2);
  await expect(table.locator('[data-interface="interface:einkauf.erp_bewertung"]')).toContainText(
    t("explore.interfaces.local"),
  );

  await page.getByRole("button", { name: t("export.button"), exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: t("export.csv"), exact: true }).click();
  const file = await download;
  const localDate = await page.evaluate(() => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  });
  expect(file.suggestedFilename()).toBe(
    `${t("explore.interfaces.fileName")}-main-${localDate}.csv`,
  );
  const bytes = await readFile(await file.path());
  // UTF-8 with the byte order mark Excel needs, then the header and the two shown rows.
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const lines = bytes.subarray(3).toString("utf8").split("\r\n");
  expect(lines).toHaveLength(4);
  expect(lines[0]).toContain(
    `${t("explore.interfaces.column.name")};${t("explore.interfaces.column.from")};${t("explore.interfaces.column.to")};`,
  );
  expect(lines[2]).toContain("Umsätze je Lieferant;ERP;Lieferantenbewertung.xlsx;");
});

test("Architektur · Prozesse × Systeme counts the steps and opens the journey with them", async ({
  page,
}) => {
  // The matrix from the compiled model; a cell opens the journey with its steps marked.
  await page.goto("/r/main/e");
  const tabs = page.getByRole("group", { name: t("nav.architecture") });
  await tabs.getByRole("button", { name: t("explore.catalog.tabs.processMatrix") }).click();
  await expect(page).toHaveURL(/\/r\/main\/e\/process-matrix$/);

  // The longer list goes down: here the systems, so the processes move to the rows.
  await page
    .getByRole("button", { name: t("explore.processMatrix.rows.processes"), exact: true })
    .click();
  const table = page.getByRole("table", { name: t("explore.processMatrix.title") });
  await expect(table.locator("tbody tr[data-row]")).toHaveCount(3);
  await expect(table.locator('thead th[data-system="element:erp"]')).toContainText(
    t("explore.processMatrix.columnTotal", { count: 3 }),
  );
  const cell = table.locator('[data-row="process:p2p"] td[data-system="element:erp"]');
  await expect(cell).toHaveText("3");
  await cell.getByRole("link").click();
  await expect(page).toHaveURL(/\/r\/main\/process\/p2p\?system=element%3Aerp$/);
  await expect(page.getByRole("heading", { level: 1, name: "Procure-to-Pay" })).toBeVisible();
  // Procure-to-Pay has no BPMN: its step list marks the three steps on the ERP.
  const flow = page.getByRole("region", { name: t("explore.journey.flow") });
  await expect(flow.locator('button[aria-current="true"]')).toHaveCount(3);
  await expect(flow.locator('button[aria-current="true"]').first()).toContainText(
    "Bedarf ermitteln",
  );
});

test("Architektur rows keep the space before their count in their accessible names", async ({
  page,
}) => {
  // The count, "· n lokal" and "· Abteilung" follow the row's name in spans of their own; the
  // browser's accessible name keeps the space: "Stammdaten 5", not "Stammdaten5".
  await page.goto("/r/main/e");
  const systems = t("explore.catalog.groups.systems");
  const masterData = t("explore.catalog.groups.masterData");
  const local = t("explore.catalog.local", { count: 2 });
  const tree = page.getByRole("complementary", { name: t("explore.catalog.label") });
  await expect(tree).toMatchAriaSnapshot(`
    - button /^${systems} \\d+$/
    - button /^${masterData} \\d+$/
    - button "Einkauf · ${local}"
  `);
  const overview = page.getByRole("region", { name: t("explore.catalog.overview.title") });
  await expect(overview).toMatchAriaSnapshot(`
    - region "${t("explore.catalog.catalog")}":
      - list:
        - listitem:
          - button /^${systems} \\d+$/
        - listitem:
          - button /^${masterData} \\d+$/
    - region "${t("explore.catalog.departments")}":
      - list:
        - listitem:
          - button /^Einkauf \\d+ · ${local}$/
    - region /^${t("explore.catalog.overview.review")} · \\d+$/:
      - list:
        - listitem:
          - link "Lieferantenbewertung.xlsx · Einkauf"
  `);
});

test("the Order-to-Cash journey shows the Medienbruch between CRM and ERP", async ({ page }) => {
  await page.goto("/r/main/process/o2c");
  const medienbruch = t("explore.journey.chip.medienbruch");

  // The header counts it.
  await expect(
    page.getByText(t("explore.journey.medienbrueche", { count: 1 }), { exact: true }),
  ).toBeVisible();

  // The BPMN pane marks the reading task, Task_Auftrag, with the finding chip.
  const flow = page.getByRole("region", { name: t("explore.journey.flow") });
  const chip = flow.locator('[data-code="C4V-PR-003"][data-severity="warning"]');
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveText(medienbruch);

  // The step details open on that step: its finding names both systems.
  const details = page.getByRole("region", { name: t("explore.journey.step.label") });
  const finding = details.locator('[data-code="C4V-PR-003"]');
  await expect(finding).toContainText(medienbruch);
  await expect(finding).toContainText("CRM");
  await expect(finding).toContainText("ERP");

  // The journey pane draws the manual handover from the CRM into the ERP as a risk edge.
  const path = page.getByRole("region", { name: t("explore.journey.path") });
  await expect(path.locator(NODE("element:crm"))).toBeVisible();
  await expect(path.locator(NODE("element:erp.vertrieb"))).toBeVisible();
  const handover = path.locator(
    '.react-flow__edge[data-id="edge:handover:element:crm|element:erp.vertrieb"]',
  );
  await expect(handover).toHaveCount(1);
  await expect(handover.locator('path[data-tone="warning"]')).toBeAttached();
  const edgeId = await handover.getAttribute("data-id");
  await expect(path.locator(`[data-edge-label="${edgeId}"]`)).toContainText("Angebot");
});

// Native titles on HTML edge labels need real pointer hits; jsdom cannot establish that.
// CI checks the actual computed style/hit target and hover, not the operating-system tooltip UI.
test("a Key-User Systemweg finding badge receives hover and names the real finding", async ({
  page,
}, info) => {
  // Isolate this page's presentation choice; parallel read-only specs share the admin account.
  // Model, diagnostics, view worker, diagram rendering and hit-testing remain real.
  let preferences: UserPreferences = { audience: "management" };
  await page.route("**/api/v1/me/preferences", async (route) => {
    if (route.request().method() === "PUT") {
      preferences = UpdateUserPreferencesRequest.parse(route.request().postDataJSON());
    } else if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    await route.fulfill({ json: preferences });
  });
  await page.goto("/r/main/process/o2c");
  const mode = page
    .getByRole("group", { name: t("shell.mode.label") })
    .getByRole("button", { name: t("audience.keyUser.label"), exact: true });
  await mode.click();
  await expect(mode).toHaveAttribute("aria-pressed", "true");
  const path = page.getByRole("region", { name: t("explore.journey.path"), exact: true });
  const edgeId = "edge:handover:element:crm|element:erp.vertrieb";
  const label = path.locator(`[data-edge-label="${edgeId}"]`);
  const badge = label.locator('[data-badge="finding"]').filter({ hasText: "C4V-PR-003" });
  await expect(badge).toHaveCount(1);
  await expect(badge).toHaveAttribute("title", /Order-to-Cash/);
  await expect(badge).toHaveAttribute("title", /Angebot erstellen/);
  await badge.scrollIntoViewIfNeeded();
  const hit = await badge.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return {
      pointerEvents: getComputedStyle(element).pointerEvents,
      receivesHit: target !== null && element.contains(target),
      hasTabIndex: element.hasAttribute("tabindex"),
      width: box.width,
      height: box.height,
    };
  });
  expect(hit.pointerEvents).toBe("auto");
  expect(hit.receivesHit).toBe(true);
  expect(hit.hasTabIndex).toBe(false);
  expect(hit.width).toBeGreaterThan(0);
  expect(hit.height).toBeGreaterThan(0);
  expect(await label.evaluate((element) => getComputedStyle(element).pointerEvents)).toBe("none");
  await badge.hover();
  expect(await badge.evaluate((element) => element.matches(":hover"))).toBe(true);
  const title = await badge.getAttribute("title");
  if (title === null) throw new Error("Missing finding message");
  await expect(path.locator(`.react-flow__edge[data-id="${edgeId}"]`)).toHaveAttribute(
    "aria-description",
    title,
  );
  await badge.click();
  await expect(path.locator(`.react-flow__edge[data-id="${edgeId}"]`)).toHaveClass(/selected/);
  await expect(
    page
      .getByRole("region", { name: t("explore.journey.step.label") })
      .getByRole("heading", { level: 2, name: "Auftrag erfassen", exact: true }),
  ).toBeVisible();
  const flow = page.getByRole("region", { name: t("explore.journey.flow") });
  await expect(flow.locator('.djs-element[data-element-id="Task_Angebot"]')).not.toHaveClass(
    /c4v-bpmn-highlight/,
  );
  await expect(flow.locator('.djs-element[data-element-id="Task_Auftrag"]')).toHaveClass(
    /c4v-bpmn-highlight/,
  );
  await info.attach("key-user-edge-finding-hit-test", {
    body: Buffer.from(
      JSON.stringify(
        { ...hit, title, hovered: true, correctEdgeSelected: true, correctStepShown: true },
        null,
        2,
      ),
    ),
    contentType: "application/json",
  });
});

/** The zoom of a diagram's viewport, from React Flow's transform. */
async function zoomOf(viewport: Locator): Promise<number> {
  return viewport.evaluate((element) =>
    Number(/scale\(([\d.]+)\)/.exec((element as HTMLElement).style.transform)?.[1]),
  );
}

/** How far (px) the boxes of `inner` reach outside the box of `outer`; at most 0 when inside. */
async function outside(page: Page, outer: string, inner: string): Promise<number> {
  return page.evaluate(
    ([outerSelector, innerSelector]) => {
      const frame = document.querySelector(outerSelector)?.getBoundingClientRect();
      if (frame === undefined) return Number.POSITIVE_INFINITY;
      let worst = Number.NEGATIVE_INFINITY;
      for (const element of document.querySelectorAll(innerSelector)) {
        const box = element.getBoundingClientRect();
        worst = Math.max(
          worst,
          frame.left - box.left,
          frame.top - box.top,
          box.right - frame.right,
          box.bottom - frame.bottom,
        );
      }
      return worst;
    },
    [outer, inner] as const,
  );
}

test("at 1920×1080 an opened lane is inside the visible canvas, and the fit control fits all", async ({
  page,
}) => {
  // Expanding a group keeps it where the pointer was, refits around it down to the readable zoom
  // and scrolls the page just enough to show the whole canvas, instead of letting the canvas grow
  // below the window.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/r/main/landscape");
  const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
  const lane = diagram.locator(NODE("group:level:isa4"));
  await expect(lane.locator("[data-collapsed]")).toBeVisible();
  await diagram
    .getByRole("button", {
      name: t("canvas.group.expand", { name: t("views.landscape.group.level.isa4") }),
      exact: true,
    })
    .click();
  await expect(page).toHaveURL(/[?&]collapsed=/);
  await expect(lane.locator("[data-collapsed]")).toHaveCount(0);
  await expect(diagram.locator(NODE("element:erp"))).toBeVisible();
  // The whole canvas is in the window (the page scrolled), and the opened lane inside the canvas.
  const canvas = diagram.locator(".c4v-canvas");
  await expect
    .poll(async () => {
      const box = await canvas.boundingBox();
      return box === null ? Number.POSITIVE_INFINITY : Math.max(-box.y, box.y + box.height - 1080);
    })
    .toBeLessThanOrEqual(0);
  const area = ".c4v-canvas .react-flow";
  await expect.poll(() => outside(page, area, NODE("group:level:isa4"))).toBeLessThanOrEqual(1);

  // Zoomed in, „Alles einpassen“ changes the view: the whole diagram is in the canvas again.
  const viewport = diagram.locator(".react-flow__viewport");
  const zoomIn = diagram.getByRole("button", { name: t("canvas.controls.zoomIn"), exact: true });
  await zoomIn.click();
  await zoomIn.click();
  await expect.poll(() => outside(page, area, `${area} .react-flow__node`)).toBeGreaterThan(1);
  const zoomed = await viewport.getAttribute("style");
  await diagram.getByRole("button", { name: t("canvas.controls.fitView"), exact: true }).click();
  await expect(viewport).not.toHaveAttribute("style", zoomed ?? "");
  await expect.poll(() => outside(page, area, `${area} .react-flow__node`)).toBeLessThanOrEqual(1);
});

test("Präsentieren shows only the whole diagram, with its bar; Esc ends it", async ({ page }) => {
  // The focus mode: no sidebar, header, KPI cards,
  // filter row, legend or findings; the diagram fits the screen in width and height.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/r/main/landscape?collapsed=none");
  const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
  const viewport = diagram.locator(".react-flow__viewport");
  await expect(diagram.locator(NODE("element:erp"))).toBeVisible();
  const kpi = page.getByText(t("explore.landscape.kpi.medienbrueche"));
  await expect(kpi).toBeVisible();
  const sidebar = await page.getByRole("navigation", { name: t("shell.nav.label") }).boundingBox();
  if (sidebar === null) throw new Error("the sidebar has no box");
  await page.getByRole("button", { name: t("explore.present.start"), exact: true }).click();
  const focus = page.locator('[data-focus-mode="true"]');
  await expect(focus).toBeVisible();
  const bar = focus.getByRole("group", { name: t("explore.present.bar") });
  await expect(
    bar.getByRole("button", { name: t("explore.present.end"), exact: true }),
  ).toBeFocused();
  await expect(bar.getByRole("heading", { name: t("shell.pages.landscape") })).toBeVisible();
  // The KPI cards and the hint are hidden; the panel covers the whole screen, the sidebar too.
  await expect(kpi).toBeHidden();
  await expect(page.getByText(t("explore.landscape.hint"), { exact: true })).toBeHidden();
  const size = page.viewportSize() ?? { width: 1920, height: 1080 };
  await expect
    .poll(() => focus.boundingBox())
    .toEqual({ x: 0, y: 0, width: size.width, height: size.height });
  const covered = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-focus-mode="true"]') !== null,
    { x: sidebar.x + sidebar.width / 2, y: sidebar.y + sidebar.height / 2 },
  );
  expect(covered).toBe(true);
  // The whole diagram: every card on the screen, at most at zoom 1.
  await expect.poll(() => zoomOf(viewport)).toBeLessThanOrEqual(1);
  const shown = '[data-focus-mode="true"]';
  await expect
    .poll(() => outside(page, shown, `${shown} .react-flow__node`))
    .toBeLessThanOrEqual(1);
  // „Legende“ shows the legend over the diagram.
  await bar.getByRole("button", { name: t("explore.present.legend"), exact: true }).click();
  await expect(focus.getByRole("region", { name: t("canvas.legend.title") })).toBeVisible();
  // Esc ends it: the page is back.
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-focus-mode="true"]')).toHaveCount(0);
  await expect(kpi).toBeVisible();
});

test("Präsentieren on a process page shows only its BPMN diagram, whole below the bar", async ({
  page,
}) => {
  // The Flow pane's focus mode: no header, hand-offs, step details or journey pane; the drawing
  // fits the screen below the floating bar, the bpmn.io watermark stays; Esc ends it.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/r/main/process/o2c");
  const flow = page.getByRole("region", { name: t("explore.journey.flow") });
  await expect(flow.locator('.djs-element[data-element-id="Task_Angebot"]')).toBeVisible();
  const heading = page.getByRole("heading", { level: 1, name: "Order-to-Cash" });
  const details = page.getByRole("region", { name: t("explore.journey.step.label") });
  await expect(details).toBeVisible();
  const start = flow.getByRole("button", { name: t("explore.present.start"), exact: true });
  await start.click();
  const shown = '[data-focus-mode="true"]';
  const focus = page.locator(shown);
  await expect(focus).toHaveCount(1);
  const bar = focus.getByRole("group", { name: t("explore.present.bar") });
  await expect(
    bar.getByRole("button", { name: t("explore.present.end"), exact: true }),
  ).toBeFocused();
  await expect(bar.getByRole("heading", { name: "Order-to-Cash" })).toBeVisible();
  await expect(
    bar.getByRole("button", { name: t("explore.journey.showSystemNames"), exact: true }),
  ).toBeVisible();
  await expect(heading).toBeHidden();
  await expect(details).toBeHidden();
  await expect(page.getByRole("region", { name: t("explore.journey.path") })).toBeHidden();
  const size = page.viewportSize() ?? { width: 1920, height: 1080 };
  await expect
    .poll(() => focus.boundingBox())
    .toEqual({ x: 0, y: 0, width: size.width, height: size.height });
  await expect(focus.locator(".bjs-powered-by")).toBeVisible();
  // The whole drawing on the screen, below the bar.
  const shapes = `${shown} .djs-element.djs-shape`;
  await expect.poll(() => outside(page, shown, shapes)).toBeLessThanOrEqual(1);
  const barBottom = await bar.evaluate((element) => element.getBoundingClientRect().bottom);
  await expect
    .poll(() =>
      page.evaluate(
        (selector) =>
          Math.min(
            ...[...document.querySelectorAll(selector)]
              .map((element) => element.getBoundingClientRect())
              .filter((box) => box.width > 0 && box.height > 0)
              .map((box) => box.top),
          ),
        shapes,
      ),
    )
    .toBeGreaterThanOrEqual(barBottom);
  // Esc ends it: the page is back and the focus on „Präsentieren“.
  await page.keyboard.press("Escape");
  await expect(focus).toHaveCount(0);
  await expect(heading).toBeVisible();
  await expect(details).toBeVisible();
  await expect(start).toBeFocused();
});
