/**
 * Helpers of the DSL editor specs (`e2e/writes/editor*.spec.ts`). Monaco is reached
 * through the keyboard and its own DOM only, never through eval (the page's CSP forbids it):
 * Ctrl+G places the cursor, `keyboard.insertText` types, and the widgets are read as they are
 * drawn.
 */
import type { Locator, Page } from "@playwright/test";
import { expect } from "./test";
import { t } from "./texts";

/** `text` as a literal in a regular expression. */
export function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The editor of `ref` with `file` open, the cursor at `line`/`column` when given. */
export function editorUrl(
  file: string,
  at?: { line: number; column: number },
  ref = "main",
): string {
  const search = new URLSearchParams({ file });
  if (at !== undefined) {
    search.set("line", String(at.line));
    search.set("column", String(at.column));
  }
  return `/r/${ref}/editor?${search.toString()}`;
}

/**
 * Monaco's text input of `path` (an EditContext: focusable, but drawn with no size). In a
 * comparison it is the input of the right-hand side, the file's own model.
 */
export function source(page: Page, path: string): Locator {
  return page.getByRole("textbox", { name: t("editor.panel.source", { path }), exact: true });
}

/** The status row under the editor at this position. */
export function statusAt(page: Page, line: number, column: number): Locator {
  return page.getByText(new RegExp(`^${literal(t("editor.status.position", { line, column }))} ·`));
}

/**
 * The drawn line whose text (spaces as Monaco draws them) matches `text`, in the shown editor or
 * inside `within` (one side of a comparison).
 */
export function viewLine(page: Page, text: RegExp, within?: Locator): Locator {
  const lines = within?.locator(".view-line") ?? page.locator(".monaco-editor .view-line");
  return lines.filter({ hasText: text });
}

/**
 * Puts the cursor of the shown file `path` at `line`:`column` with Ctrl+G. A key pressed while
 * the go-to-line input is still closing is lost, so this waits until Monaco's input has the focus
 * again (and the status row says where the cursor is).
 */
export async function goTo(page: Page, path: string, line: number, column: number): Promise<void> {
  const input = source(page, path);
  await input.focus();
  await page.keyboard.press("Control+G");
  const quickInput = page.locator(".quick-input-widget");
  await expect(quickInput).toBeVisible();
  await page.keyboard.type(`${line}:${column}`);
  await page.keyboard.press("Enter");
  await expect(quickInput).toBeHidden();
  await expect(statusAt(page, line, column)).toBeVisible();
  await expect(input).toBeFocused();
}

/** The tab of `path` (its name is the file name, then the unsaved marker). */
export function tab(page: Page, path: string): Locator {
  const name = path.split("/").at(-1) ?? path;
  return page.getByRole("tab", { name: new RegExp(`^${literal(name)}`) });
}

/**
 * Collects the errors in the consoles of `page`'s workers (the working copy's compiler and
 * language server, Monaco's editor worker, the view worker), where Chromium reports what their
 * CSP blocks (eval, wasm). Call it before the page opens the editor; the spec expects the list
 * empty at the end, as `test` of `./test` does for the page's own errors.
 */
export function workerErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("worker", (worker) => {
    worker.on("console", (message) => {
      if (message.type() === "error") errors.push(`${worker.url()}: ${message.text()}`);
    });
  });
  return errors;
}

/**
 * In the open save dialog: waits for the gate's "Keine neuen Fehler" and `files` in DATEIEN,
 * clicks "Speichern" and waits for "Gespeichert: <ref> steht jetzt auf …".
 */
export async function saveFromDialog(
  page: Page,
  files: readonly string[],
  ref = "main",
): Promise<void> {
  const dialog = page.getByRole("dialog", { name: t("editor.save.title") });
  await expect(dialog.getByText(t("editor.save.gate.ok"), { exact: true })).toBeVisible();
  for (const file of files) await expect(dialog.getByText(file, { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: t("editor.save.submit"), exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: savedText(ref) })).toHaveCount(1);
}

/** "Gespeichert: <ref> steht jetzt auf <short id>." with any commit id. */
export function savedText(ref: string): RegExp {
  const saved = t("editor.save.saved", { ref, commit: "COMMIT" });
  return new RegExp(`^${literal(saved).replace("COMMIT", "[0-9a-f]{7}")}$`);
}
