// Actual working-copy/view workers, native canvas bounds and Radix focus under CSP.
// Only unsaved edits; no repository mutation, browser eval, mocked model or local browser run.
import type { Page } from "@playwright/test";
import { editorUrl, goTo, source, workerErrors } from "../support/editor";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { workspace } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });

async function retain(page: Page, name: string) {
  const actual = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path: actual, animations: "disabled", caret: "hide" });
  await test.info().attach(`${name}.png`, { path: actual, contentType: "image/png" });
}

test("the live preview uses its panel, opens the unsaved model large and fits a phone", async ({
  page,
}) => {
  const errors = workerErrors(page);
  const file = "catalog/systems.c4v";
  await page.setViewportSize({ width: 1440, height: 1100 });
  await signIn(page, "expert", editorUrl(file));
  await expect(source(page, file)).toBeAttached();
  const before = await workspace(page.request, "main");
  const text = before.file(file);
  const lines = text.split("\n");
  const at = lines.findIndex((line) => /^\s*system erp "/.test(line));
  const line = lines[at];
  const name = line?.match(/\bsystem erp "([^"]*)"/)?.[1];
  if (at < 0 || line === undefined || name === undefined)
    throw new Error("Missing actual ERP declaration");
  await goTo(page, file, at + 1, line.indexOf('"') + name.length + 2);
  const preview = page.getByRole("region", { name: t("editor.preview.label"), exact: true });
  const initialView = t("editor.preview.view.systemContext", { name });
  const canvas = preview.getByLabel(t("editor.preview.canvas", { view: initialView }), {
    exact: true,
  });
  await expect(canvas).toBeVisible();
  await expect(preview.locator("[data-legend]")).toHaveCount(0);
  const canvasBox = await canvas.boundingBox();
  if (canvasBox === null) throw new Error("Missing native preview canvas");
  expect(canvasBox.height).toBeGreaterThanOrEqual(300);
  const legend = preview.getByRole("button", { name: t("editor.preview.showLegend"), exact: true });
  await legend.click();
  await expect(
    preview.getByRole("button", { name: t("editor.preview.hideLegend") }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(preview.locator("[data-legend]").first()).toBeVisible();
  await preview.getByRole("button", { name: t("editor.preview.hideLegend") }).click();
  await goTo(page, file, at + 1, line.indexOf('"') + name.length + 2);
  await page.keyboard.insertText(" Preview");
  const view = t("editor.preview.view.systemContext", { name: `${name} Preview` });
  await expect(
    preview.getByLabel(t("editor.preview.canvas", { view }), { exact: true }),
  ).toBeVisible();
  const opener = preview.getByRole("button", { name: t("editor.preview.openLarge"), exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: view, exact: true });
  await expect(dialog).toBeVisible();
  try {
    const large = dialog.getByLabel(t("editor.preview.largeCanvas", { view }), { exact: true });
    await expect(large).toBeVisible();
    const box = await large.boundingBox();
    if (box === null) throw new Error("Missing large native canvas");
    expect(box.width).toBeGreaterThan(1000);
    expect(box.height).toBeGreaterThan(600);
    await expect(dialog.locator(".react-flow__attribution")).toBeVisible();
  } finally {
    await retain(page, "editor-preview-large");
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await opener.click();
  await expect(dialog).toBeVisible();
  try {
    const box = await dialog.boundingBox();
    if (box === null) throw new Error("Missing narrow native dialog");
    expect(box.x).toBeGreaterThanOrEqual(15.5);
    expect(box.x + box.width).toBeLessThanOrEqual(374.5);
    await expect(
      dialog.getByRole("button", { name: t("editor.preview.closeLarge"), exact: true }),
    ).toBeVisible();
    await expect(dialog.locator(".react-flow__attribution")).toBeVisible();
  } finally {
    await retain(page, "editor-preview-phone");
  }
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  // Short CSS heights occur on zoomed laptops and landscape phones. The footer stays outside
  // the scroll body; its canvas controls/watermark remain reachable without clipping the close.
  await page.setViewportSize({ width: 900, height: 450 });
  await opener.click();
  await expect(dialog).toBeVisible();
  try {
    const close = dialog.getByRole("button", { name: t("editor.preview.closeLarge"), exact: true });
    const host = await dialog.boundingBox();
    const button = await close.boundingBox();
    if (host === null || button === null) throw new Error("Missing short-height dialog/footer");
    expect(host.y + host.height).toBeLessThanOrEqual(450);
    expect(button.y + button.height).toBeLessThanOrEqual(host.y + host.height);
    const mark = dialog.locator(".react-flow__attribution");
    await mark.scrollIntoViewIfNeeded();
    const body = await dialog.locator("[data-preview-scroll]").boundingBox();
    const watermark = await mark.boundingBox();
    if (body === null || watermark === null) throw new Error("Missing short-height scroll body");
    expect(watermark.y).toBeGreaterThanOrEqual(body.y - 0.5);
    expect(watermark.y + watermark.height).toBeLessThanOrEqual(body.y + body.height + 0.5);
    await expect(close).toBeInViewport({ ratio: 1 });
  } finally {
    await retain(page, "editor-preview-short");
  }
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  const after = await workspace(page.request, "main");
  expect(after.commit).toBe(before.commit);
  expect(after.file(file)).toBe(text);
  expect(errors, "working-copy, LSP, view and Monaco worker errors").toEqual([]);
});
