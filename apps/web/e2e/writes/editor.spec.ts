// The DSL editor end to end, as an expert in a real browser against the Docker image, under
// the server's CSP (`test` of support/test.ts fails on a violation or an uncaught page error).
// Monaco is reached through the keyboard and its own DOM only, never through eval (the CSP forbids
// it): Ctrl+G places the cursor, `keyboard.insertText` types, and the widgets are read as they are
// drawn. The first test only edits the working copy (its last step picks a declaration snippet
// and `schedule` in Monaco's own suggest widget); the second saves files named after its
// run id, so a kept stack can run it again, and finds its save in the audit log (origin `editor`).
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { commit } from "../support/documents";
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
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, auditFor, runId, workspace } from "../support/writes";

// The expert signs in through the IdP.
test.use({ storageState: { cookies: [], origins: [] } });

// The workers (the working copy's compiler and language server, Monaco's editor worker, the view
// worker) have consoles of their own, where Chromium reports what their CSP blocks (eval, wasm):
// an error there fails the test as one in the page does.
let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = workerErrors(page);
});
test.afterEach(() => {
  expect(errors, "errors in the workers").toEqual([]);
});

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const SYSTEMS = "catalog/systems.c4v";

/** A file of the example workspace, as the setup uploaded it to `main`. */
function exampleUrl(file: string): URL {
  return new URL(`../../../../examples/muster-fertigung/${file}`, import.meta.url);
}

/** 1-based line of the first line of an example file that starts with `start`. */
function exampleLine(file: string, start: string): number {
  const index = readFileSync(exampleUrl(file), "utf8")
    .split("\n")
    .findIndex((line) => line.startsWith(start));
  if (index < 0) throw new Error(`${file} has no line starting with ${start}`);
  return index + 1;
}

/** Opens the "Neue Datei" dialog, creates `path` and types `text` into it. */
async function createFile(page: Page, path: string, text: string): Promise<void> {
  await page.getByRole("button", { name: t("editor.files.new"), exact: true }).click();
  const dialog = page.getByRole("dialog", { name: t("editor.fileDialog.newTitle") });
  await dialog.getByLabel(t("editor.fileDialog.path"), { exact: true }).fill(path);
  await dialog.getByRole("button", { name: t("editor.fileDialog.create"), exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(tab(page, path)).toHaveAttribute("aria-selected", "true");
  await source(page, path).focus();
  // One input event: Monaco indents the lines after a `{`, but closes no bracket or quote.
  await page.keyboard.insertText(text);
}

test("markers, hover, completion, a definition in another file, references and refused renames", async ({
  page,
}) => {
  // Line 8 of vertrieb.c4v is `    uses crm`: the cursor after `crm`.
  const uses = exampleLine(VERTRIEB, "    uses crm");
  await signIn(page, "expert", editorUrl(VERTRIEB, { line: uses, column: 13 }));
  await expect(page.getByRole("heading", { level: 1, name: t("editor.page.title") })).toBeVisible();
  const vertrieb = source(page, VERTRIEB);
  await expect(vertrieb).toBeAttached();
  const tabHint = page.locator('span[id$="-tab-hint"]');
  await expect(tabHint).toContainText("Strg+M");
  await expect(tabHint).toContainText("Control+Shift+M");
  await expect(vertrieb).toHaveAttribute(
    "aria-describedby",
    (await tabHint.getAttribute("id")) ?? "",
  );
  await vertrieb.focus();
  // CI is Linux. Exercise its actual key, then restore indentation mode for the existing snippet cases.
  await page.keyboard.press("Control+m");
  await page.keyboard.press("Tab");
  await expect(vertrieb).not.toBeFocused();
  await vertrieb.focus();
  await page.keyboard.press("Control+m");

  await expect(statusAt(page, uses, 13)).toBeVisible();
  const usesCrm = viewLine(page, /^\s*uses\scrm$/);
  await expect(usesCrm).toHaveCount(1);
  const diagnostics = page.getByRole("region", { name: t("editor.diagnostics.title") });

  await test.step("a broken reference gets a marker with the coded German message", async () => {
    await vertrieb.focus();
    await page.keyboard.insertText("x");
    await expect(viewLine(page, /^\s*uses\scrmx$/)).toHaveCount(1);
    await expect(page.locator(".monaco-editor .squiggly-error")).toHaveCount(1);
    // F8: Monaco's marker widget with the engine's finding, its message from packages/i18n.
    await page.keyboard.press("F8");
    const marker = page.locator(".marker-widget");
    await expect(marker).toContainText(t("C4V-REF-001", { ns: "diagnostics", reference: "crmx" }));
    await expect(marker).toContainText("C4V-REF-001");
    await page.keyboard.press("Escape");
    await expect(marker).toBeHidden();
    // The diagnostics panel counts it as new against the loaded commit.
    const row = diagnostics.locator('tr[data-code="C4V-REF-001"][data-state="introduced"]');
    await expect(row).toContainText(t("editor.save.introduced"));
    await expect(row).toContainText(`${VERTRIEB}:${uses}`);

    // Fixed again: the marker and the row go.
    await expect(vertrieb).toBeFocused();
    await page.keyboard.press("Backspace");
    await expect(usesCrm).toHaveCount(1);
    await expect(page.locator(".monaco-editor .squiggly-error")).toHaveCount(0);
    await expect(row).toHaveCount(0);
  });

  await test.step("Ctrl+Space completes a reference with the system's name", async () => {
    await page.keyboard.press("Backspace");
    await expect(viewLine(page, /^\s*uses\scr$/)).toHaveCount(1);
    await page.keyboard.press("Control+Space");
    const suggestion = page
      .locator(".suggest-widget .monaco-list-row")
      .filter({ hasText: /^crm/ })
      .filter({ hasText: "CRM" });
    await expect(suggestion).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.locator(".suggest-widget")).toBeHidden();
    await expect(usesCrm).toHaveCount(1);
    await expect(statusAt(page, uses, 13)).toBeVisible();
  });

  await test.step("the hover of a reference names the element in German", async () => {
    // The end of the line is `crm`. The mouse moves to its coordinates: with the semantic tokens the
    // line has several spans, and Playwright's hover refuses when Monaco's view-line takes the hit.
    const hover = page.locator(".monaco-hover").filter({ hasText: "element:crm" });
    // The semantic tokens redraw the line once the compile result has come: measure and hover
    // again until the hover stays.
    await expect(async () => {
      const box = await usesCrm.locator("span > span").last().boundingBox();
      if (box === null) throw new Error("the line `uses crm` is not drawn");
      await page.mouse.move(0, 0);
      await page.mouse.move(box.x + box.width - 8, box.y + box.height / 2);
      await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2, { steps: 4 });
      await expect(hover).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 30000 });
    await expect(hover).toContainText(t("elementKind.system", { ns: "enums" }));
    await expect(hover).toContainText(t("editor.hover.key"));
    await expect(hover).toContainText(t("editor.hover.file"));
    await expect(hover).toContainText(SYSTEMS);
    await page.mouse.move(0, 0);
    await expect(hover).toBeHidden();
  });

  await test.step("F12 opens the definition in catalog/systems.c4v in a new tab", async () => {
    await vertrieb.focus();
    await expect(statusAt(page, uses, 13)).toBeVisible();
    await page.keyboard.press("F12");
    await expect(tab(page, SYSTEMS)).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(new RegExp(`file=${literal(encodeURIComponent(SYSTEMS))}`));
    const crm = exampleLine(SYSTEMS, 'system crm "CRM"');
    await expect(statusAt(page, crm, 8)).toBeVisible();
    await expect(source(page, SYSTEMS)).toBeFocused();
  });

  await test.step("Shift+F12 peeks at the references in every file", async () => {
    await tab(page, VERTRIEB).click();
    await goTo(page, VERTRIEB, uses, 11);
    await page.keyboard.press("Shift+F12");
    const peek = page.locator(".peekview-widget");
    await expect(peek).toBeVisible();
    const files = peek.locator(".monaco-list-row");
    for (const file of ["systems.c4v", "interfaces.c4v", "masterdata.c4v", "vertrieb.c4v"]) {
      await expect(files.filter({ hasText: file })).toHaveCount(1);
    }
    await page.keyboard.press("Escape");
    await expect(peek).toBeHidden();
  });

  await test.step("F2 on the department id is refused with the reason", async () => {
    // `department vertrieb "Vertrieb" {`: the id starts at column 12.
    await goTo(page, VERTRIEB, 1, 13);
    await page.keyboard.press("F2");
    await expect(page.locator(".monaco-editor-overlaymessage")).toContainText(
      t("editor.rename.department_id", { key: "vertrieb" }),
    );
    await expect(page.locator(".monaco-editor.rename-box")).toBeHidden();
  });

  await test.step("F2 to a reserved word is refused with the reason", async () => {
    // The server refuses the new name only after the box is accepted; the reason is drawn as the
    // department's was, and the file keeps `crm`.
    await goTo(page, VERTRIEB, uses, 11);
    await page.keyboard.press("F2");
    const input = page.locator(".monaco-editor.rename-box input");
    // Typing before the box has the focus would type into the file.
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("crm");
    await input.fill("system");
    await page.keyboard.press("Enter");
    await expect(page.locator(".monaco-editor.rename-box")).toBeHidden();
    const reason = t("editor.rename.invalid_id", { id: "system" });
    await expect(
      page.locator(".monaco-editor-overlaymessage").filter({ hasText: reason }),
    ).toBeVisible();
    await expect(usesCrm).toHaveCount(1);
  });

  await test.step("Ctrl+. offers a typo's suggestion in German and fixes the reference", async () => {
    await goTo(page, VERTRIEB, uses, 13);
    await page.keyboard.insertText("x");
    await expect(viewLine(page, /^\s*uses\scrmx$/)).toHaveCount(1);
    await expect(page.locator(".monaco-editor .squiggly-error")).toHaveCount(1);
    // Monaco's quick fix menu with the language server's fix, its title from packages/i18n.
    await page.keyboard.press("Control+.");
    const fix = page
      .locator(".action-widget")
      .getByText(t("editor.codeAction.replaceReference", { suggestion: "crm" }));
    await expect(fix).toBeVisible();
    await page.keyboard.press("Enter");
    // Monaco also keeps an empty `.action-list-submenu-panel action-widget`: wait for the fix.
    await expect(fix).toBeHidden();
    await expect(usesCrm).toHaveCount(1);
    await expect(page.locator(".monaco-editor .squiggly-error")).toHaveCount(0);
  });

  await test.step("the example's own warning is a marker: the Medienbruch of Order-to-Cash", async () => {
    // Of vertrieb.c4v's findings in the example (its README, the golden test) the one near this line is
    // C4V-PR-003 on `step Task_Auftrag`, drawn as Monaco's warning squiggle.
    const step = exampleLine(VERTRIEB, "    step Task_Auftrag");
    await goTo(page, VERTRIEB, step, 10);
    await expect(page.locator(".monaco-editor .squiggly-warning")).toHaveCount(1);
    await expect(page.locator(".monaco-editor .squiggly-error")).toHaveCount(0);
    // F8 from the line above goes to that marker.
    await goTo(page, VERTRIEB, step - 1, 1);
    await page.keyboard.press("F8");
    const marker = page.locator(".marker-widget");
    await expect(marker).toContainText("C4V-PR-003");
    await page.keyboard.press("Escape");
    await expect(marker).toBeHidden();
  });

  await test.step("a click on the finding selects its range and focuses Monaco, a second click again", async () => {
    // The jsdom tests replace Monaco with a stub; here the real editor selects the range. The
    // example's C4V-PR-003 is unchanged against the loaded commit: listed under "Alle".
    const all = literal(t("editor.diagnostics.all", { number: 999 })).replace("999", "\\d+");
    await diagnostics.getByRole("button", { name: new RegExp(`^${all}$`) }).click();
    const step = exampleLine(VERTRIEB, "    step Task_Auftrag");
    const finding = diagnostics
      .locator('tr[data-code="C4V-PR-003"]')
      .getByRole("button", { name: `${VERTRIEB}:${step}`, exact: true });
    // Its range is `Task_Auftrag` in `    step Task_Auftrag {`: columns 10 up to 22, the cursor
    // at its end, as in VS Code's problems panel.
    const selection = page.locator(".monaco-editor .selected-text");
    await finding.click();
    await expect(statusAt(page, step, 22)).toBeVisible();
    await expect(selection).toHaveCount(1);
    await expect(vertrieb).toBeFocused();

    // The cursor moves away: no selection.
    await goTo(page, VERTRIEB, 1, 1);
    await expect(selection).toHaveCount(0);

    // The same finding, the same URL: the range is selected again and Monaco has the focus, so
    // typing replaces exactly `Task_Auftrag` (the same name typed over it leaves the line).
    await finding.click();
    await expect(statusAt(page, step, 22)).toBeVisible();
    await expect(selection).toHaveCount(1);
    await expect(vertrieb).toBeFocused();
    await page.keyboard.insertText("Task_Auftrag");
    await expect(selection).toHaveCount(0);
    await expect(viewLine(page, /^\s*step\sTask_Auftrag\s\{$/)).toHaveCount(1);
    await expect(statusAt(page, step, 22)).toBeVisible();
  });

  await test.step("Ctrl+Space picks the system snippet and schedule in Monaco's own snippet session", async () => {
    // The jsdom tests parse the snippet with Monaco's SnippetParser; here the real suggest widget
    // inserts it: the `\t` becomes the file's two spaces and Tab walks the tab stops. The snippet
    // is the „Bausteine“ panel's template; its row names it („System“).
    const snippetText = t("editor.blocks.templates.system.name");
    const rows = page.locator(".suggest-widget .monaco-list-row");
    const focused = page.locator(".suggest-widget .monaco-list-row.focused");

    // A new last line `sy` in catalog/systems.c4v (opened by F12 above).
    await tab(page, SYSTEMS).click();
    const last = readFileSync(exampleUrl(SYSTEMS), "utf8").split("\n").length;
    await goTo(page, SYSTEMS, last, 1);
    await page.keyboard.insertText("sy");
    await expect(statusAt(page, last, 3)).toBeVisible();
    await page.keyboard.press("Control+Space");
    // Two `system` rows: the keyword, and the snippet that names its template.
    const system = rows.filter({ hasText: /^system/ });
    const named = new RegExp(snippetText);
    await expect(system.filter({ hasText: named })).toHaveCount(1);
    await expect(system.filter({ hasNotText: named })).toHaveCount(1);
    for (let row = 0; row < 5; row += 1) {
      if ((await focused.textContent())?.includes(snippetText)) break;
      await page.keyboard.press("ArrowDown");
    }
    await expect(focused).toContainText(snippetText);
    await page.keyboard.press("Enter");
    await expect(page.locator(".suggest-widget")).toBeHidden();
    // `system ${1:id} "${2:Name}" {…}` in place of `sy`: the id selected, Tab into the quotes,
    // Tab to the category in the block, indented by two spaces (the model's tab size), not by a tab.
    await expect(viewLine(page, /^system\sid\s"Name"\s\{$/)).toHaveCount(1);
    await page.keyboard.insertText("snippet_e2e");
    await expect(statusAt(page, last, 19)).toBeVisible();
    await page.keyboard.press("Tab");
    await page.keyboard.insertText("Snippet");
    await expect(viewLine(page, /^system\ssnippet_e2e\s"Snippet"\s\{$/)).toHaveCount(1);
    await expect(statusAt(page, last, 28)).toBeVisible();
    await page.keyboard.press("Tab");
    await page.keyboard.insertText("mes");
    await expect(viewLine(page, /^\s{2}category\smes$/)).toHaveCount(1);

    // `trigger sch` in place of the first `  trigger event` of catalog/interfaces.c4v.
    const interfaces = "catalog/interfaces.c4v";
    await page.locator(`[role="treeitem"][data-path="${interfaces}"]`).click();
    await expect(tab(page, interfaces)).toHaveAttribute("aria-selected", "true");
    const trigger = exampleLine(interfaces, "  trigger event");
    // The cursor after `event`, which goes letter by letter.
    await goTo(page, interfaces, trigger, 16);
    for (let letter = 0; letter < "event".length; letter += 1) {
      await page.keyboard.press("Backspace");
    }
    await page.keyboard.insertText("sch");
    await expect(statusAt(page, trigger, 14)).toBeVisible();
    await page.keyboard.press("Control+Space");
    await expect(focused).toContainText(/^schedule/);
    await page.keyboard.press("Enter");
    await expect(page.locator(".suggest-widget")).toBeHidden();
    // `schedule ""`, the cursor between the quotes.
    await expect(viewLine(page, /^\s*trigger\sschedule\s""$/)).toHaveCount(1);
    await expect(statusAt(page, trigger, 21)).toBeVisible();
  });
});

test("a new system: F2 renames it in every file, the preview follows the cursor, the save reaches the landscape", async ({
  page,
  playwright,
}) => {
  const id = runId();
  const system = `${id}_sys`;
  const renamed = `${id}_neu`;
  const department = `${id}_abt`;
  const name = `E2E ${id}`;
  const catalogFile = `catalog/${id}.c4v`;
  const departmentFile = `departments/${department}/${department}.c4v`;

  await signIn(page, "expert", "/r/main/editor");
  await expect(page.getByRole("heading", { level: 1, name: t("editor.page.title") })).toBeVisible();
  const preview = page.getByRole("region", { name: t("editor.preview.label"), exact: true });

  await test.step("create a system and a department that uses it", async () => {
    await createFile(page, catalogFile, `system ${system} "${name}" { owner it level 4 }\n`);
    await createFile(
      page,
      departmentFile,
      `department ${department} "${name}" { partOf geschaeftsfuehrung\nrole nutzer "E2E-Nutzer" { uses ${system}\n}\n}\n`,
    );
    await expect(
      viewLine(page, new RegExp(`^\\s*role\\snutzer\\s.*\\suses\\s${system}$`)),
    ).toHaveCount(1);
    await expect(
      page.getByText(t("editor.page.unsaved", { count: 2 }), { exact: false }),
    ).toBeVisible();
  });

  await test.step("the preview follows the cursor from the department to the system", async () => {
    // `department <id>_abt "…" {`: the id from column 12.
    await goTo(page, departmentFile, 1, 13);
    await expect(preview).toContainText(t("editor.preview.view.landscape", { name }));
    await expect(preview).toContainText(t("editor.preview.following"));

    await tab(page, catalogFile).click();
    // `system <id>_sys "…" {`: the id from column 8.
    await goTo(page, catalogFile, 1, 9);
    const view = t("editor.preview.view.systemContext", { name });
    await expect(preview).toContainText(view);
    const canvas = preview.getByRole("application", { name: t("editor.preview.canvas", { view }) });
    await expect(canvas.locator(`.react-flow__node[data-id="element:${system}"]`)).toBeVisible();
  });

  await test.step("F2 renames the system in both files", async () => {
    await page.keyboard.press("F2");
    const input = page.locator(".monaco-editor.rename-box input");
    // Typing before the box has the focus would type into the file.
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(system);
    await input.fill(renamed);
    await page.keyboard.press("Enter");
    await expect(page.locator(".monaco-editor.rename-box")).toBeHidden();
    await expect(viewLine(page, new RegExp(`^system\\s${renamed}\\s`))).toHaveCount(1);
    // The preview follows the new key.
    await expect(preview.locator(`.react-flow__node[data-id="element:${renamed}"]`)).toBeVisible();

    await tab(page, departmentFile).click();
    await expect(viewLine(page, new RegExp(`\\suses\\s${renamed}$`))).toHaveCount(1);
    await expect(page.locator(".monaco-editor .squiggly-error")).toHaveCount(0);
  });

  /** main's head the save is based on, and the short id of its commit. */
  let parent = "";
  let saved = "";
  await test.step("Ctrl+S saves both files as one commit on main", async () => {
    // Nothing else writes while the write specs run: main's head is the one the editor loaded.
    parent = (await workspace(page, "main")).commit;
    await source(page, departmentFile).focus();
    await page.keyboard.press("Control+S");
    const dialog = page.getByRole("dialog", { name: t("editor.save.title") });
    await expect(dialog.getByText(t("editor.save.gate.ok"), { exact: true })).toBeVisible();
    await expect(dialog.getByText(catalogFile, { exact: true })).toBeVisible();
    await expect(dialog.getByText(departmentFile, { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: t("editor.save.submit"), exact: true }).click();
    await expect(dialog).toBeHidden();
    const message = t("editor.save.saved", { ref: "main", commit: "COMMIT" });
    const withCommit = literal(message).replace("COMMIT", "([0-9a-f]{7})");
    const status = page.getByRole("status").filter({ hasText: new RegExp(`^${withCommit}$`) });
    await expect(status).toHaveCount(1);
    saved = new RegExp(withCommit).exec((await status.textContent()) ?? "")?.[1] ?? "";
    expect(saved).toMatch(/^[0-9a-f]{7}$/);
    await expect(
      page.getByText(t("editor.page.unsaved", { count: 2 }), { exact: false }),
    ).toBeHidden();
  });

  await test.step("the landscape of main shows the renamed system", async () => {
    await page.goto("/r/main/landscape");
    const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
    await expect(diagram.locator(`.react-flow__node[data-id="element:${renamed}"]`)).toBeVisible();
    await expect(diagram.locator(`.react-flow__node[data-id="element:${system}"]`)).toHaveCount(0);
  });

  await test.step("the audit log has the save: one ref update of main, origin editor", async () => {
    const events = await asAdmin(playwright, (admin) =>
      auditFor(admin, { runId: id, origin: "editor" }),
    );
    expect(events).toEqual([
      expect.objectContaining({
        type: "ref-update",
        origin: "editor",
        transport: "rest",
        actor: expect.objectContaining({ displayName: OIDC_USERS.expert.name }),
        token: null,
        ref: "main",
        old: parent,
        new: expect.stringMatching(new RegExp(`^${saved}[0-9a-f]{33}$`)),
        // Sorted, both files of the one commit.
        paths: [catalogFile, departmentFile],
        proposal: null,
      }),
    ]);
  });
});

test("a save that adds an error is refused, in the browser and by the server", async ({
  page,
  playwright,
}) => {
  const id = runId();
  const file = `catalog/${id}.c4v`;
  const content = `system ${id} "E2E ${id}" { owner ${id}_fehlt }\n`;
  const message = t("C4V-REF-001", { ns: "diagnostics", reference: `${id}_fehlt` });

  await signIn(page, "expert", "/r/main/editor");
  await expect(page.getByRole("heading", { level: 1, name: t("editor.page.title") })).toBeVisible();
  await createFile(page, file, content);
  await expect(page.locator(".monaco-editor .squiggly-error")).toHaveCount(1);

  await test.step("the save dialog names the new error and saves nothing", async () => {
    await page.getByRole("button", { name: t("editor.save.action"), exact: true }).click();
    const dialog = page.getByRole("dialog", { name: t("editor.save.title") });
    await expect(dialog.getByRole("alert")).toContainText(message);
    await expect(
      dialog.getByRole("button", { name: t("editor.save.submit"), exact: true }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: t("editor.save.propose"), exact: true }),
    ).toBeDisabled();
    await dialog.getByRole("button", { name: t("editor.save.cancel"), exact: true }).click();
    await expect(dialog).toBeHidden();
  });

  await test.step("the server refuses the same change set with compile_errors", async () => {
    const { commit } = await workspace(page, "main");
    const refused = await page.request.post("/api/v1/refs/main/commits", {
      data: {
        expectedParent: commit,
        changes: { upsert: [{ path: file, content }], delete: [] },
        origin: "editor",
      },
    });
    expect(refused.status(), await refused.text()).toBe(422);
    const body = (await refused.json()) as {
      code: string;
      details: { introduced: { code: string; path?: string }[] };
    };
    expect(body.code).toBe("compile_errors");
    expect(body.details.introduced.map((diagnostic) => diagnostic.code)).toEqual(["C4V-REF-001"]);

    const { files } = await workspace(page, "main");
    expect([...files.keys()]).not.toContain(file);
    // Nothing was committed, so nothing is audited.
    const events = await asAdmin(playwright, (admin) =>
      auditFor(admin, { runId: id, origin: "editor" }),
    );
    expect(events).toEqual([]);
  });
});

test("the text of a document opens as plain text, is edited and saved as it is", async ({
  page,
  playwright,
}) => {
  const id = runId();
  const slug = id.replace(/_/g, "-");
  const ref = `scenario/${slug}`;
  const file = `departments/vertrieb/${id}.md`;
  // Two spaces at the end of a line are a line break in Markdown: nothing may tidy them away.
  const text = `# Auftrag ${id}\n\nMenge prüfen  \nund speichern\n`;
  await asAdmin(playwright, async (admin) => {
    const made = await admin.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
    expect(made.status(), await made.text()).toBe(201);
    await commit(admin, ref, {
      upsert: [
        {
          path: `departments/vertrieb/${id}.c4v`,
          content: `department vertrieb {\n  document ${id} "Auftrag ${id}" {\n    kind work_instruction\n    file "${id}.md"\n  }\n}\n`,
        },
        { path: file, content: text },
      ],
    });
  });
  try {
    await signIn(page, "expert", editorUrl(file, { line: 3, column: 1 }, encodeURIComponent(ref)));
    await expect(viewLine(page, /^Menge\sprüfen/)).toHaveCount(1);
    await expect(statusAt(page, 3, 1)).toBeVisible();
    await source(page, file).focus();
    await page.keyboard.insertText("Preis und ");
    await expect(viewLine(page, /^Preis\sund\sMenge\sprüfen/)).toHaveCount(1);
    await page.keyboard.press("Control+S");
    await saveFromDialog(page, [file], ref);
    const saved = await page.request.get(
      `/api/v1/refs/${encodeURIComponent(ref)}/files/${encodeURIComponent(file)}`,
    );
    expect(((await saved.json()) as { content: string }).content).toBe(
      text.replace("Menge", "Preis und Menge"),
    );
  } finally {
    await asAdmin(playwright, (admin) =>
      admin.post(`/api/v1/scenarios/${slug}/archive`, { data: {} }),
    );
  }
});

test("nothing is lost of what is typed quickly, and undo takes it back (#1074)", async ({
  page,
}) => {
  const path = SYSTEMS;
  await signIn(page, "expert", editorUrl(path, { line: 1, column: 1 }));
  await expect(statusAt(page, 1, 1)).toBeVisible();
  await source(page, path).focus();
  const text = "// The quick brown fox (1) jumps over 13 lazy dogs, and none of it is lost. ";
  // Ten milliseconds between two keys: the page is still busy with the first one when the next ones come, as at a normal speed on a slow computer.
  for (const round of [1, 2, 3]) {
    await page.keyboard.type(text, { delay: 10 });
    await expect(statusAt(page, 1, round * text.length + 1)).toBeVisible();
  }
  // The page has caught up and offers to save; where the cursor stands says that the editor still has every letter.
  const save = page.getByRole("button", { name: t("editor.save.action"), exact: true });
  await expect(save).toBeEnabled();
  await expect(statusAt(page, 1, 3 * text.length + 1)).toBeVisible();
  await expect(viewLine(page, /none\sof\sit\sis\slost/)).not.toHaveCount(0);
  for (let undone = 0; undone < 60; undone++) await page.keyboard.press("Control+Z");
  await expect(viewLine(page, /quick\sbrown\sfox/)).toHaveCount(0);
  await expect(save).toBeDisabled();
});

test("one undo after a discard brings back all that was typed, one redo discards it again (#1078)", async ({
  page,
}) => {
  await signIn(page, "expert", editorUrl(SYSTEMS, { line: 1, column: 1 }));
  await expect(statusAt(page, 1, 1)).toBeVisible();
  await source(page, SYSTEMS).focus();
  await page.keyboard.type("// one two three ", { delay: 40 });
  const save = page.getByRole("button", { name: t("editor.save.action"), exact: true });
  await expect(save).toBeEnabled();

  await page.getByRole("button", { name: t("editor.actions.discard"), exact: true }).click();
  const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await dialog.getByRole("button", { name: t("editor.leave.discard"), exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(viewLine(page, /\/\/\sone/)).toHaveCount(0);
  await expect(save).toBeDisabled();

  await source(page, SYSTEMS).focus();
  await page.keyboard.press("Control+Z");
  await expect(viewLine(page, /\/\/\sone\stwo\sthree/)).not.toHaveCount(0);
  // It counts as the person's own change again, and says so.
  await expect(save).toBeEnabled();
  await page.keyboard.press("Control+Y");
  await expect(viewLine(page, /\/\/\sone/)).toHaveCount(0);
  await expect(save).toBeDisabled();
});

test("a commit id opens read-only", async ({ page }) => {
  await signIn(page, "expert", "/r/main/landscape");
  const { commit } = await workspace(page, "main");

  await page.goto(editorUrl(SYSTEMS, { line: 1, column: 1 }, commit));
  await expect(page.getByText(t("editor.readOnly.label"), { exact: true })).toBeVisible();
  // "<short id> ist ein fester Stand (Commit). …" (the markup of the resource is drawn as elements).
  const short = commit.slice(0, 7);
  await expect(
    page.getByText(t("editor.readOnly.commit", { ref: short }).replace(/<\/?ref>/g, ""), {
      exact: false,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: t("editor.readOnly.toMain"), exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: t("editor.save.action"), exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: t("editor.actions.discard"), exact: true }),
  ).toHaveCount(0);

  const systems = source(page, SYSTEMS);
  await expect(statusAt(page, 1, 1)).toBeVisible();
  // The file's first line, as the example has it.
  const firstLine = readFileSync(exampleUrl(SYSTEMS), "utf8").split("\n")[0] ?? "";
  const drawn = (prefix: string) =>
    viewLine(page, new RegExp(`^${literal(prefix + firstLine).replace(/ /g, "\\s")}$`));
  await expect(drawn("")).toHaveCount(1);
  await systems.focus();
  await page.keyboard.insertText("x");
  await expect(page.locator(".monaco-editor-overlaymessage")).toContainText(
    t("editor.panel.readOnlyMessage"),
  );
  await expect(drawn("x")).toHaveCount(0);
  await expect(drawn("")).toHaveCount(1);
  await expect(
    page.getByText(t("editor.page.unsaved", { count: 1 }), { exact: false }),
  ).toHaveCount(0);

  await test.step("F1 lists no Ctrl+K chord; Shift+Alt+0 folds all, Shift+Alt+J unfolds", async () => {
    // Monaco's own German texts: "Alle falten", its keys "UMSCHALTTASTE+ALT+0".
    await systems.focus();
    await page.keyboard.press("F1");
    const commands = page.locator(".quick-input-widget");
    await expect(commands).toBeVisible();
    await page.keyboard.insertText("falten");
    const foldAll = commands
      .locator(".monaco-list-row")
      .filter({ has: page.locator(".label-name", { hasText: /^Alle falten$/ }) });
    await expect(foldAll.locator(".monaco-keybinding-key")).toHaveText([
      "UMSCHALTTASTE",
      "ALT",
      "0",
    ]);
    // Every fold command had a Ctrl+K chord (Ctrl+K Ctrl+1, …): none is drawn any more.
    await expect(commands.locator(".monaco-keybinding-key-chord-separator")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(commands).toBeHidden();

    const collapsed = page.locator(".monaco-editor .codicon-folding-collapsed");
    await expect(collapsed).toHaveCount(0);
    await systems.focus();
    await page.keyboard.press("Shift+Alt+0");
    await expect(collapsed).not.toHaveCount(0);
    await page.keyboard.press("Shift+Alt+J");
    await expect(collapsed).toHaveCount(0);
  });

  await test.step("Ctrl+P opens a file by path and puts the focus into it", async () => {
    await systems.focus();
    await page.keyboard.press("Control+P");
    const dialog = page.getByRole("dialog", { name: t("editor.quickOpen.title") });
    await expect(dialog).toBeVisible();
    await page.keyboard.insertText(VERTRIEB);
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(tab(page, VERTRIEB)).toHaveAttribute("aria-selected", "true");
    // Not on <body>: the next key (Ctrl+F, F12, typing) goes to the opened file.
    await expect(source(page, VERTRIEB)).toBeFocused();
  });
});
