// the Editor page's layouts by the content's width ("Preview below editor"). Wide: Dateien |
// Editor | Vorschau; medium: Dateien | Editor, the preview below the
// editor at its width; narrow: a "Dateien" button above the editor opens the list, the preview
// below. At 1920×1080, 1180×820 and 1000×700, the sidebar expanded and collapsed; Monaco fills
// its panel after every resize and the page never scrolls sideways. Full screen:
// „Vollbild“, Umschalt+Alt+V and Esc; at 1920×1080 the 640px preview, at 1280×800 the 384px one,
// the panels filling the window under the slim header. The „Bausteine | Elemente“ panel:
// the layouts above with its 48px rail between the file list and the editor; at
// 1920×1080 open between them (288px), at 1280×800 open in the file list's column or as the rail
// (the design, PNGs attached to the run), a click inserting a template and an element at
// the cursor. Only reads, the cursor and the working copy; no repository mutation.
import type { Locator, Page } from "@playwright/test";
import {
  BLOCKS_RAIL_MEDIUM_FROM,
  BLOCKS_RAIL_WIDE_FROM,
  type EditorLayout,
  FULL_GAP,
  type FullScreenLayout,
  fullScreenLayout,
} from "../../src/features/editor/editor-layout";
import { editorUrl, goTo, source, statusAt, tab, viewLine, workerErrors } from "../support/editor";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { workspace } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });

const FILE = "catalog/systems.c4v";
/** The gap between the panels (`PANEL_GAP`), with a pixel of rounding either way. */
const GAP = 16;
const NEAR = 1.5;

/**
 * The layout at a content width with the „Bausteine“ panel collapsed to its rail: the
 * editor's breakpoints plus the rail's 48px and its gap.
 */
function railLayout(width: number): EditorLayout {
  if (width >= BLOCKS_RAIL_WIDE_FROM) return "wide";
  if (width >= BLOCKS_RAIL_MEDIUM_FROM) return "medium";
  return "narrow";
}

/** The panel's preference (`c4v.editorBlocks`), set before the page loads. */
async function storeBlocks(page: Page, state: "open" | "closed") {
  await page.addInitScript((value) => {
    try {
      localStorage.setItem("c4v.editorBlocks", value);
    } catch {
      // A page without storage: the panel starts as the width decides.
    }
  }, state);
}

/** The windows of the issue and the layout each shows with the sidebar expanded or collapsed. */
const WINDOWS = [
  { width: 1920, height: 1080, expanded: "wide", collapsed: "wide" },
  { width: 1180, height: 820, expanded: "medium", collapsed: "medium" },
  { width: 1000, height: 700, expanded: "narrow", collapsed: "medium" },
] as const satisfies readonly {
  width: number;
  height: number;
  expanded: EditorLayout;
  collapsed: EditorLayout;
}[];

async function retain(page: Page, name: string) {
  const actual = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path: actual, animations: "disabled", caret: "hide", fullPage: true });
  await test.info().attach(`${name}.png`, { path: actual, contentType: "image/png" });
}

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (found === null) throw new Error(`${locator} is not drawn`);
  return { ...found, right: found.x + found.width, bottom: found.y + found.height };
}

function panels(page: Page) {
  return {
    workspace: page.locator("[data-editor-workspace]"),
    button: page.getByRole("button", { name: t("editor.files.label"), exact: true }),
    files: page.getByRole("complementary", { name: t("editor.files.label"), exact: true }),
    editor: page.getByRole("region", { name: t("editor.panel.label"), exact: true }),
    preview: page.getByRole("region", { name: t("editor.preview.label"), exact: true }),
    rail: page.getByRole("navigation", { name: t("editor.blocks.label"), exact: true }),
    blocks: page.getByRole("complementary", { name: t("editor.blocks.label"), exact: true }),
  };
}

/** Monaco fills its panel inside the panel's 1px border, also after a resize. */
async function expectMonacoFills(page: Page) {
  const { editor } = panels(page);
  const monaco = editor.locator(".monaco-editor").first();
  await expect
    .poll(async () => {
      const [outer, inner] = await Promise.all([box(editor), box(monaco)]);
      return Math.abs(inner.x - outer.x - 1) + Math.abs(inner.width - (outer.width - 2));
    })
    .toBeLessThanOrEqual(NEAR);
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(sideways).toBeLessThanOrEqual(0);
}

async function expectNoPageScroll(page: Page) {
  const down = await page.evaluate(
    () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
  );
  expect(down).toBeLessThanOrEqual(0);
}

/**
 * The panels follow the rule of `layout`, with no empty cell beside the file list; the
 * „Bausteine“ rail sits between the file list and the editor, above the editor when
 * narrow.
 */
async function expectLayout(page: Page, layout: EditorLayout) {
  const { workspace: room, button, files, editor, preview, rail } = panels(page);
  const width = (await box(room)).width;
  expect(railLayout(width), `content ${width}px`).toBe(layout);
  const e = await box(editor);
  const p = await box(preview);
  const r = await box(rail);
  if (layout === "narrow") {
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(files).toBeHidden();
    const b = await box(button);
    expect(r.y).toBeGreaterThanOrEqual(b.bottom + GAP - NEAR);
    expect(e.y).toBeGreaterThanOrEqual(r.bottom + GAP - NEAR);
    expect(Math.abs(e.width - width)).toBeLessThanOrEqual(NEAR);
  } else {
    await expect(button).toBeHidden();
    await expect(files).toBeVisible();
    const f = await box(files);
    // The rail right beside the file list, the editor right beside the rail, both at its top: no
    // cell beside them is empty.
    expect(Math.abs(f.width - 232)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(r.x - (f.right + GAP))).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(r.width - 48)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(e.x - (r.right + GAP))).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(e.y - f.y)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(r.y - f.y)).toBeLessThanOrEqual(NEAR);
    expect(e.width).toBeGreaterThanOrEqual(500);
  }
  if (layout === "wide") {
    expect(Math.abs(p.x - (e.right + GAP))).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(p.y - e.y)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(p.width - 384)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(p.right - (await box(room)).right)).toBeLessThanOrEqual(NEAR);
  } else {
    // Below the editor, at the editor's width.
    expect(p.y).toBeGreaterThanOrEqual(e.bottom + GAP - NEAR);
    expect(Math.abs(p.x - e.x)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(p.width - e.width)).toBeLessThanOrEqual(NEAR);
  }
  // Where the preview sits beside the editor at 1920x1080, the page does not scroll and
  // „Diagnosen“ is at most 240px high.
  if (layout === "wide" && page.viewportSize()?.height === 1080) {
    await expectNoPageScroll(page);
    const d = await box(
      page.getByRole("region", { name: t("editor.diagnostics.title"), exact: true }),
    );
    expect(d.height).toBeLessThanOrEqual(240 + NEAR);
  }
  // The canvas keeps its height also where the preview has none of its own (below the editor).
  const canvas = await box(preview.locator(".react-flow").first());
  expect(canvas.height).toBeGreaterThanOrEqual(300);
  await expectMonacoFills(page);
}

/** Narrow: the button opens the list above the editor; a file picked there closes it. */
async function expectFilesButton(page: Page, name: string) {
  const { button, files, editor } = panels(page);
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(files).toBeVisible();
  const [b, f, e] = await Promise.all([box(button), box(files), box(editor)]);
  expect(f.y).toBeGreaterThanOrEqual(b.bottom + GAP - NEAR);
  expect(e.y).toBeGreaterThanOrEqual(f.bottom + GAP - NEAR);
  expect(Math.abs(f.x - e.x)).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(f.width - e.width)).toBeLessThanOrEqual(NEAR);
  await retain(page, `${name}-files`);
  await files.locator('[role="treeitem"][data-path="c4visual.json"]').click();
  await expect(files).toBeHidden();
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(tab(page, "c4visual.json")).toHaveAttribute("aria-selected", "true");
  await expect(source(page, "c4visual.json")).toBeFocused();
  await tab(page, FILE).click();
  await expect(source(page, FILE)).toBeAttached();
  await expectMonacoFills(page);
}

test("long source lines wrap to the pane without moving the logical line or showing a bottom scrollbar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await signIn(page, "expert", editorUrl(FILE));
  const input = source(page, FILE);
  await input.focus();
  await page.keyboard.press("Control+a");
  const line = `// begin_marker ${"readable text ".repeat(20)}end_marker`;
  await page.keyboard.insertText(line);
  await expect(statusAt(page, 1, line.length + 1)).toBeVisible();

  const first = viewLine(page, /begin_marker/);
  const last = viewLine(page, /end_marker/);
  await expect(first).toBeVisible();
  await expect(last).toBeVisible();
  expect((await box(last)).y).toBeGreaterThan((await box(first)).y);
  const horizontal = panels(page)
    .editor.locator(".monaco-scrollable-element > .scrollbar.horizontal")
    .first();
  await first.hover();
  await expect(horizontal).toHaveClass(/\binvisible\b/);
});

test("the editor's panels follow the content's width; Monaco fills its panel after a resize", async ({
  page,
}) => {
  const errors = workerErrors(page);
  const [first] = WINDOWS;
  await page.setViewportSize({ width: first.width, height: first.height });
  // The „Bausteine“ panel as its rail; the open panel has a test of its own below.
  await storeBlocks(page, "closed");
  await signIn(page, "expert", editorUrl(FILE));
  await expect(source(page, FILE)).toBeAttached();
  const before = await workspace(page.request, "main");
  const lines = before.file(FILE).split("\n");
  const at = lines.findIndex((line) => /^\s*system erp "/.test(line));
  if (at < 0) throw new Error("Missing actual ERP declaration");
  // The cursor in the ERP's declaration, so the preview draws its context.
  await goTo(page, FILE, at + 1, (lines[at] ?? "").indexOf('"') + 2);
  await expect(panels(page).preview.locator(".react-flow").first()).toBeVisible();

  for (const sidebar of ["expanded", "collapsed"] as const) {
    if (sidebar === "collapsed") {
      await page.getByRole("button", { name: t("shell.nav.collapse"), exact: true }).click();
      await expect(
        page.getByRole("button", { name: t("shell.nav.expand"), exact: true }),
      ).toBeVisible();
    }
    for (const window of WINDOWS) {
      const name = `editor-layout-${window.width}x${window.height}-${sidebar}`;
      await test.step(name, async () => {
        await page.setViewportSize({ width: window.width, height: window.height });
        try {
          await expectLayout(page, window[sidebar]);
        } finally {
          await retain(page, name);
        }
        if (window[sidebar] === "narrow") await expectFilesButton(page, name);
      });
    }
  }
  const after = await workspace(page.request, "main");
  expect(after.commit).toBe(before.commit);
  expect(errors).toEqual([]);
});

/** The full screen's panels fill the window: Dateien | Editor | Vorschau above „Diagnosen“. */
async function expectFullScreen(page: Page, window: { width: number; height: number }) {
  const { workspace: room, button, files, editor, preview } = panels(page);
  const diagnostics = page.getByRole("region", {
    name: t("editor.diagnostics.title"),
    exact: true,
  });
  const header = page.locator("[data-full-screen-header]");
  await expect(page.getByRole("navigation", { name: t("shell.nav.label") })).toHaveCount(0);
  await expect(button).toBeHidden();
  const h = await box(header);
  expect(Math.abs(h.y)).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(h.width - window.width)).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(h.height - 56)).toBeLessThanOrEqual(NEAR);
  const r = await box(room);
  const layout: FullScreenLayout = fullScreenLayout(r.width - 2 * FULL_GAP);
  expect(layout).toBe(window.width >= 1920 ? "large" : "wide");
  const [f, e, p, d] = await Promise.all([box(files), box(editor), box(preview), box(diagnostics)]);
  // Dateien at the room's edge, as tall as the window allows.
  expect(Math.abs(f.x - FULL_GAP)).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(f.y - (h.bottom + FULL_GAP))).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(f.width - 232)).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(f.bottom - (window.height - FULL_GAP))).toBeLessThanOrEqual(NEAR);
  // The editor beside it, the preview beside the editor at the window's right edge.
  expect(Math.abs(e.x - (f.right + FULL_GAP))).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(e.y - f.y)).toBeLessThanOrEqual(NEAR);
  expect(e.width).toBeGreaterThanOrEqual(500);
  expect(Math.abs(p.x - (e.right + FULL_GAP))).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(p.width - (layout === "large" ? 640 : 384))).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(p.right - (window.width - FULL_GAP))).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(p.bottom - e.bottom)).toBeLessThanOrEqual(NEAR);
  // „Diagnosen“ under both, 240px, down to the window's edge.
  expect(Math.abs(d.y - (e.bottom + FULL_GAP))).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(d.x - e.x)).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(d.right - p.right)).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(d.height - 240)).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(d.bottom - (window.height - FULL_GAP))).toBeLessThanOrEqual(NEAR);
  const scroll = await page.evaluate(() => ({
    down: document.documentElement.scrollHeight - document.documentElement.clientHeight,
  }));
  expect(scroll.down).toBeLessThanOrEqual(0);
  await expectMonacoFills(page);
  // Monaco is as tall as its panel allows: it grew with the window.
  const monaco = await box(editor.locator(".monaco-editor").first());
  expect(monaco.height).toBeGreaterThan(e.height - 140);
}

test("full screen: „Vollbild“, Umschalt+Alt+V and Esc; the panels fill the window at 1920 and 1280", async ({
  page,
}) => {
  const errors = workerErrors(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page, "expert", editorUrl(FILE));
  await expect(source(page, FILE)).toBeAttached();
  const before = await workspace(page.request, "main");
  const lines = before.file(FILE).split("\n");
  const at = lines.findIndex((line) => /^\s*system erp "/.test(line));
  if (at < 0) throw new Error("Missing actual ERP declaration");
  await goTo(page, FILE, at + 1, (lines[at] ?? "").indexOf('"') + 2);
  await expect(panels(page).preview.locator(".react-flow").first()).toBeVisible();

  const enter = page.getByRole("button", { name: t("editor.fullScreen.enter"), exact: true });
  const leave = page.getByRole("button", { name: t("editor.fullScreen.leave"), exact: true });
  await enter.click();
  await expect(page).toHaveURL(/[?&]full=1(&|$)/);
  await expect(leave).toBeFocused();
  for (const window of [
    { width: 1920, height: 1080 },
    { width: 1280, height: 800 },
  ]) {
    const name = `editor-full-screen-${window.width}x${window.height}`;
    await test.step(name, async () => {
      await page.setViewportSize(window);
      try {
        await expectFullScreen(page, window);
      } finally {
        await retain(page, name);
      }
    });
  }

  await test.step("keys: Esc closes Monaco's widget first, then leaves; Umschalt+Alt+V toggles", async () => {
    const input = source(page, FILE);
    await input.focus();
    await page.keyboard.press("Control+G");
    const quickInput = page.locator(".quick-input-widget");
    await expect(quickInput).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(quickInput).toBeHidden();
    await expect(leave).toBeVisible();
    await expect(page).toHaveURL(/[?&]full=1(&|$)/);
    await input.focus();
    await page.keyboard.press("Escape");
    await expect(enter).toBeVisible();
    await expect(page).not.toHaveURL(/[?&]full=/);
    await expect(page.getByRole("navigation", { name: t("shell.nav.label") })).toBeVisible();
    // The editor kept its file and focus: the shortcut works from Monaco.
    await expect(input).toBeFocused();
    await page.keyboard.press("Shift+Alt+V");
    await expect(leave).toBeVisible();
    await expect(page).toHaveURL(/[?&]full=1(&|$)/);
    await expect(input).toBeFocused();
    await page.keyboard.press("Shift+Alt+V");
    await expect(enter).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`file=${encodeURIComponent(FILE)}`));
  });

  const after = await workspace(page.request, "main");
  expect(after.commit).toBe(before.commit);
  expect(errors).toEqual([]);
});

test("„Bausteine | Elemente“: open at 1920, in the file list's column or a rail at 1280; a click inserts at the cursor", async ({
  page,
}) => {
  const errors = workerErrors(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page, "expert", editorUrl(FILE));
  await expect(source(page, FILE)).toBeAttached();
  const before = await workspace(page.request, "main");
  const lines = before.file(FILE).split("\n");
  const { workspace: room, button, files, editor, preview, rail, blocks } = panels(page);

  await test.step("1920×1080: Dateien | Bausteine | Editor | Vorschau", async () => {
    // No choice stored: open, the wide layout fits.
    await expect(blocks).toBeVisible();
    const [f, k, e, p] = await Promise.all([box(files), box(blocks), box(editor), box(preview)]);
    expect(Math.abs(f.width - 232)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(k.x - (f.right + GAP))).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(k.width - 288)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(e.x - (k.right + GAP))).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(p.x - (e.right + GAP))).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(p.width - 384)).toBeLessThanOrEqual(NEAR);
    await expectNoPageScroll(page);
    expect(e.width).toBeGreaterThanOrEqual(500);
    await expectMonacoFills(page);
  });

  await test.step("„Elemente“: a click inserts the path at the cursor", async () => {
    // The file's last line is empty: the cursor there.
    await goTo(page, FILE, lines.length, 1);
    await blocks
      .getByRole("button", { name: t("editor.blocks.tabs.elements"), exact: true })
      .click();
    await blocks.getByRole("combobox").fill("erp");
    const option = blocks.getByRole("option", {
      name: t("editor.blocks.elements.insertLabel", { path: "erp" }),
      exact: true,
    });
    await expect(option).toBeVisible();
    await retain(page, "editor-blocks-elements-1920x1080");
    await option.click();
    await expect(viewLine(page, /^erp$/)).toHaveCount(1);
    await expect(source(page, FILE)).toBeFocused();
    await page.keyboard.press("Control+Z");
    await expect(viewLine(page, /^erp$/)).toHaveCount(0);
  });

  await test.step("„Bausteine“: the hover card, a click inserts the template with its tab stops", async () => {
    await goTo(page, FILE, lines.length, 1);
    await blocks.getByRole("button", { name: t("editor.blocks.tabs.blocks"), exact: true }).click();
    await expect(blocks.getByText(t("editor.blocks.at.catalog"), { exact: true })).toBeVisible();
    const row = blocks.getByRole("option", {
      name: new RegExp(`^${t("editor.blocks.templates.system.name")}`),
    });
    await row.first().hover();
    const card = page.getByRole("tooltip");
    await expect(card).toContainText('system id "Name" {');
    await retain(page, "editor-blocks-1920x1080");
    await row.first().click();
    // `system ${1:id} "${2:Name}" { … }` on the empty line, the id selected: typing replaces it.
    await expect(viewLine(page, /^system\sid\s"Name"\s\{$/)).toHaveCount(1);
    await expect(source(page, FILE)).toBeFocused();
    await page.keyboard.insertText("blocks_e2e");
    await expect(viewLine(page, /^system\sblocks_e2e\s"Name"\s\{$/)).toHaveCount(1);
    // Indented by the model's two spaces.
    await expect(viewLine(page, /^\s{2}category\serp$/)).toHaveCount(1);
  });

  await test.step("1280×800: the panel open in the file list's column, „Dateien“ above the editor", async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(button).toBeVisible();
    await expect(files).toBeHidden();
    const [r, k, b, e] = await Promise.all([box(room), box(blocks), box(button), box(editor)]);
    expect(Math.abs(k.x - r.x)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(k.width - 288)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(b.x - (k.right + GAP))).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(e.x - (k.right + GAP))).toBeLessThanOrEqual(NEAR);
    expect(e.y).toBeGreaterThanOrEqual(b.bottom + GAP - NEAR);
    expect(e.width).toBeGreaterThanOrEqual(500);
    await expectMonacoFills(page);
    await retain(page, "editor-blocks-1280x800-open");
  });

  await test.step("1280×800: collapsed to the rail between the file list and the editor, remembered", async () => {
    await blocks.getByRole("button", { name: t("editor.blocks.collapse"), exact: true }).click();
    await expect(rail).toBeVisible();
    await expect(files).toBeVisible();
    const [f, r, e] = await Promise.all([box(files), box(rail), box(editor)]);
    expect(Math.abs(r.x - (f.right + GAP))).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(r.width - 48)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(e.x - (r.right + GAP))).toBeLessThanOrEqual(NEAR);
    expect(e.width).toBeGreaterThanOrEqual(500);
    await expectMonacoFills(page);
    await retain(page, "editor-blocks-1280x800-rail");
    expect(await page.evaluate(() => localStorage.getItem("c4v.editorBlocks"))).toBe("closed");
    // The rail's „Elemente suchen“ opens the panel on that tab, its search focused.
    await rail.getByRole("button", { name: t("editor.blocks.openElements"), exact: true }).click();
    await expect(blocks.getByRole("combobox")).toBeFocused();
  });

  const after = await workspace(page.request, "main");
  expect(after.commit).toBe(before.commit);
  expect(errors).toEqual([]);
});
