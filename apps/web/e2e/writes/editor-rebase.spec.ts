// The rebase flow of the DSL editor in a real browser against the Docker image,
// under the server's CSP. jsdom stubs Monaco's surface; here the real diff editor shows the
// comparison. Two sessions edit one file on main: the local admin (the setup's session, in a
// browser context of its own) saves first; the OIDC expert's save is then refused with
// `ref_changed`, "main wurde inzwischen geändert" opens, the expert picks "Im Vergleich
// bearbeiten", takes the admin's hunk with the diff editor's revert arrow and saves onto the new
// head. The file is named after the run id, so a kept stack can run it again.

import {
  editorUrl,
  goTo,
  literal,
  saveFromDialog,
  source,
  statusAt,
  tab,
  viewLine,
  workerErrors,
} from "../support/editor";
import { ADMIN_STATE } from "../support/env";
import { signIn } from "../support/oidc";
import { expect, guardPage, test } from "../support/test";
import { t } from "../support/texts";
import { runId, workspace } from "../support/writes";

// The expert signs in through the IdP; the admin's page gets the setup's state.
test.use({ storageState: { cookies: [], origins: [] } });

test("main moved under unsaved work: the comparison takes the other session's hunk and saves onto the new head", async ({
  page,
  browser,
}) => {
  const id = runId();
  const file = `catalog/${id}.c4v`;
  /** One system per line (`<id>_a` … `<id>_d`); `mark` is appended to its name. */
  const system = (letter: string, mark = "") =>
    `system ${id}_${letter} "E2E ${id} ${letter.toUpperCase()}${mark}" { owner it level 4 }`;
  const text = (marks: Readonly<Record<string, string>> = {}) =>
    `${["a", "b", "c", "d"].map((letter) => system(letter, marks[letter])).join("\n")}\n`;
  // The admin renames the second system, the expert the fourth: two hunks apart from each other,
  // neither on line 1 (Monaco folds a small hunk's toolbar there into a "…" menu).
  const ADMIN = " Admin";
  const EXPERT = " Expert";
  /** 1-based column right after the name's capital letter on the line of `letter`. */
  const afterName = (letter: string) => {
    const line = system(letter);
    return line.indexOf(`${id} ${letter.toUpperCase()}"`) + id.length + 3;
  };
  /** A drawn line containing `part` (Monaco draws spaces as no-break spaces). */
  const drawn = (part: string) => new RegExp(literal(part).replace(/ /g, "\\s"));
  const renamed = (letter: string, mark: string) => drawn(`${letter.toUpperCase()}${mark}"`);

  const expertWorkers = workerErrors(page);
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  try {
    const other = await admin.newPage();
    const checkOther = await guardPage(other);
    const adminWorkers = workerErrors(other);

    await test.step("the admin puts a file of four systems on main", async () => {
      const { commit } = await workspace(admin, "main");
      const created = await admin.request.post("/api/v1/refs/main/commits", {
        data: {
          expectedParent: commit,
          changes: { upsert: [{ path: file, content: text() }], delete: [] },
          origin: "editor",
        },
      });
      expect(created.status(), await created.text()).toBe(201);
    });

    await test.step("both sessions open it in the editor", async () => {
      await signIn(page, "expert", editorUrl(file, { line: 4, column: 1 }));
      await expect(source(page, file)).toBeAttached();
      await expect(statusAt(page, 4, 1)).toBeVisible();
      await other.goto(editorUrl(file, { line: 2, column: 1 }));
      await expect(source(other, file)).toBeAttached();
      await expect(statusAt(other, 2, 1)).toBeVisible();
    });

    await test.step("the expert renames the fourth system and does not save yet", async () => {
      await goTo(page, file, 4, afterName("d"));
      await page.keyboard.insertText(EXPERT);
      await expect(viewLine(page, renamed("d", EXPERT))).toHaveCount(1);
      await expect(
        page.getByText(t("editor.page.unsaved", { count: 1 }), { exact: false }),
      ).toBeVisible();
    });

    let head = "";
    await test.step("the admin renames the second system and saves", async () => {
      await goTo(other, file, 2, afterName("b"));
      await other.keyboard.insertText(ADMIN);
      await expect(viewLine(other, renamed("b", ADMIN))).toHaveCount(1);
      await other.keyboard.press("Control+S");
      await saveFromDialog(other, [file]);
      head = (await workspace(admin, "main")).commit;
      expect(head).toMatch(/^[0-9a-f]{40}$/);
    });

    await test.step("the expert's save is refused: 'main wurde inzwischen geändert'", async () => {
      await source(page, file).focus();
      await page.keyboard.press("Control+S");
      const save = page.getByRole("dialog", { name: t("editor.save.title") });
      await expect(save.getByText(t("editor.save.gate.ok"), { exact: true })).toBeVisible();
      await save.getByRole("button", { name: t("editor.save.submit"), exact: true }).click();
      // The server answers `ref_changed`; once the new head is loaded, the rebase dialog
      // replaces the save dialog.
      const rebase = page.getByRole("dialog", { name: t("editor.rebase.title", { ref: "main" }) });
      await expect(rebase).toBeVisible();
      await expect(save).toBeHidden();
      await expect(rebase).toContainText(head.slice(0, 7));
      const conflict = rebase.getByRole("listitem").filter({ hasText: file });
      await expect(conflict).toContainText(t("editor.rebase.change.conflict"));
      const choice = conflict.getByRole("button", {
        name: t("editor.rebase.resolution.edit", { ref: "main" }),
        exact: true,
      });
      await choice.click();
      await expect(choice).toHaveAttribute("aria-pressed", "true");
      await expect(conflict).toContainText(t("editor.rebase.hint.edit"));
      await rebase.getByRole("button", { name: t("editor.rebase.update"), exact: true }).click();
      await expect(rebase).toBeHidden();
    });

    const diff = page.locator(".monaco-diff-editor");
    const original = diff.locator(".editor.original");
    const tabHintId = await page.locator('span[id$="-tab-hint"]').getAttribute("id");
    expect(tabHintId).toBeTruthy();
    await expect(diff.getByRole("textbox")).toHaveCount(2);
    for (const input of await diff.getByRole("textbox").all()) {
      await expect(input).toHaveAttribute("aria-describedby", tabHintId ?? "");
    }

    const modified = diff.locator(".editor.modified");
    // "Vergleich mit <short id>: links die Fassung aus main, rechts Ihre Fassung".
    const label = () =>
      page.getByText(
        t("editor.compare.label", { ref: "main", commit: head.slice(0, 7) }).replace(
          /<\/?commit>/g,
          "",
        ),
        { exact: true },
      );
    await test.step("the diff editor lays out in the editor panel, side by side", async () => {
      await expect(tab(page, file)).toHaveAttribute("aria-selected", "true");
      await expect(label()).toBeVisible();
      await expect(diff).toBeVisible();
      // The host swap: the plain editor's host is hidden while the diff editor's shows.
      await expect(
        page.locator(".monaco-editor:not(.monaco-diff-editor .monaco-editor)"),
      ).toBeHidden();
      // `automaticLayout`: created in a hidden host, the diff editor fills the panel once shown,
      // the new head on the left, the working copy on the right, each with its lines drawn.
      await expect(viewLine(page, renamed("b", ADMIN), original)).toHaveCount(1);
      await expect(viewLine(page, renamed("d", EXPERT), original)).toHaveCount(0);
      await expect(viewLine(page, renamed("d", EXPERT), modified)).toHaveCount(1);
      await expect(viewLine(page, renamed("b", ADMIN), modified)).toHaveCount(0);
      const panel = await page.getByRole("tabpanel").boundingBox();
      const host = await diff.boundingBox();
      const left = await original.boundingBox();
      const right = await modified.boundingBox();
      if (panel === null || host === null || left === null || right === null) {
        throw new Error("the comparison is not drawn");
      }
      expect(host.width).toBeGreaterThan(panel.width - 4);
      // The editor box is `max(420px, 100vh - 320px)` high.
      expect(host.height).toBeGreaterThanOrEqual(420);
      await expect(page.getByRole("region", { name: /^Vorschau/ })).toHaveCount(0);
      expect(left.width).toBeGreaterThan(350);
      expect(right.width).toBeGreaterThan(350);
      expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
      const actual = test.info().outputPath("editor-comparison.png");
      await page.screenshot({ path: actual, animations: "disabled", caret: "hide" });
      await test.info().attach("editor-comparison.png", { path: actual, contentType: "image/png" });
    });

    await test.step("the revert arrow takes the admin's hunk into the expert's file", async () => {
      // The hunk toolbar between both sides: one revert arrow per hunk, in line order.
      const arrows = diff.locator(".gutter .gutterItem .codicon-arrow-right");
      await expect(arrows).toHaveCount(2);
      await arrows.first().click();
      await expect(arrows).toHaveCount(1);
      await expect(viewLine(page, renamed("b", ADMIN), modified)).toHaveCount(1);
      await expect(viewLine(page, renamed("d", EXPERT), modified)).toHaveCount(1);
      await expect(page.locator(".monaco-editor .squiggly-error")).toHaveCount(0);
    });

    await test.step("the save goes onto the new head", async () => {
      await page.getByRole("button", { name: t("editor.save.action"), exact: true }).click();
      await saveFromDialog(page, [file]);
      // A save ends the comparison.
      await expect(label()).toBeHidden();
      await expect(diff).toBeHidden();
      await expect(viewLine(page, renamed("b", ADMIN))).toHaveCount(1);
      await expect(viewLine(page, renamed("d", EXPERT))).toHaveCount(1);

      const saved = await workspace(page, "main");
      expect(saved.commit).not.toBe(head);
      expect(saved.files.get(file)).toBe(text({ b: ADMIN, d: EXPERT }));
    });

    expect(adminWorkers, "errors in the admin's workers").toEqual([]);
    checkOther();
  } finally {
    await admin.close();
  }
  expect(expertWorkers, "errors in the expert's workers").toEqual([]);
});
