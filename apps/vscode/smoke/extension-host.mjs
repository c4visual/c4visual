import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

// Use an installed VSIX in an empty profile. Inspect the workbench and its real webview;
// a missing extension, language server, or webview bundle must fail the same journey.
// An optional second argument names a folder that keeps a trace and a screenshot of the window
// when the journey fails (CI uploads it).
const [executable, artifacts] = process.argv.slice(2);
if (!executable) throw new Error("Pass the absolute path of the VS Code desktop executable");
const app = fileURLToPath(new URL("../", import.meta.url));
const root = dirname(executable);
const cli = [
  root,
  ...readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => join(root, d.name)),
]
  .map((dir) => join(dir, "resources/app/out/cli.js"))
  .find(existsSync);
if (!cli) throw new Error("VS Code's bundled CLI was not found");
const { version } = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
const tmp = mkdtempSync(join(tmpdir(), "c4visual-host-"));
const profile = join(tmp, "profile");
const fixture = join(tmp, "muster-fertigung");
const args = ["--user-data-dir", profile, "--extensions-dir", join(tmp, "extensions")];
let child;
let browser;
let workbench;
let tracing;
try {
  cpSync(resolve(app, "../../examples/muster-fertigung"), fixture, { recursive: true });
  mkdirSync(join(profile, "User"), { recursive: true });
  writeFileSync(
    join(profile, "User/settings.json"),
    JSON.stringify({
      "workbench.startupEditor": "none",
      "workbench.welcomePage.walkthroughs.openOnInstall": false,
      "update.mode": "none",
      "extensions.autoUpdate": false,
      "telemetry.telemetryLevel": "off",
    }),
  );
  execFileSync(
    executable,
    [cli, ...args, "--install-extension", join(app, "dist", `c4visual-vscode-${version}.vsix`)],
    {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: "inherit",
      windowsHide: true,
      timeout: 60000,
    },
  );
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  child = spawn(
    executable,
    [
      ...args,
      "--locale=en",
      "--disable-workspace-trust",
      "--skip-welcome",
      "--skip-release-notes",
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      fixture,
      "--goto",
      `${join(fixture, "catalog/systems.c4v")}:4:9`,
    ],
    { env, windowsHide: true, stdio: ["ignore", "ignore", "inherit"] },
  );
  const started = Date.now();
  const portFile = join(profile, "DevToolsActivePort");
  while (!existsSync(portFile)) {
    if (child.exitCode !== null || child.signalCode !== null || Date.now() - started > 45000)
      throw new Error("VS Code did not start its test window");
    await delay(100);
  }
  const [port] = readFileSync(portFile, "utf8").split(/\r?\n/);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? (await context.waitForEvent("page"));
  workbench = page;
  if (artifacts) {
    tracing = await context.tracing
      .start({ screenshots: true, snapshots: true })
      .then(() => context.tracing)
      .catch((error) => console.error("No trace:", error.message));
  }
  await page.bringToFront();
  // Give both editor groups a desktop viewport on headless and interactive displays.
  await page.setViewportSize({ width: 1600, height: 1000 });
  const editor = page.locator(".editor-instance .monaco-editor").first();
  await editor.waitFor();
  // Open Preview is in the palette only while `editorLangId == c4visual`: the file opens before
  // VS Code has read the installed extension, as plain text, until the status bar names the
  // extension's language.
  await page.locator('[id="status.editor.mode"]').getByText("C4visual", { exact: true }).waitFor();
  await page
    .getByRole("tab", { name: /systems\.c4v/ })
    .first()
    .click();
  const commands = page.locator(".quick-input-widget");
  const input = commands.locator(".quick-input-box input");
  await page.keyboard.press("F1");
  // A key press that reaches the window before its keybindings do opens nothing: press it once more.
  if (
    !(await input.waitFor({ timeout: 5000 }).then(
      () => true,
      () => false,
    ))
  ) {
    console.error("The command palette did not open on F1; pressing it again.");
    await page.keyboard.press("F1");
  }
  await input.fill(">C4visual: Open Preview");
  const command = commands.getByText("C4visual: Open Preview", { exact: true });
  try {
    await command.waitFor();
    await command.click();
  } catch (error) {
    console.error("Command palette", await palette(page));
    throw error;
  }
  // The graph and this label require a successful declarationAt and view request over LSP.
  const view = page
    .frameLocator("iframe.webview")
    .frameLocator("#active-frame")
    .locator('[aria-label="Preview: System context ERP"]');
  try {
    await view.waitFor({ timeout: 45000 });
  } catch (error) {
    if (await view.count()) {
      console.error(
        "Preview layout",
        await view.evaluate((canvas) => {
          const sizes = [];
          for (let node = canvas; node; node = node.parentElement) {
            sizes.push([node.tagName, node.className, node.clientWidth, node.clientHeight]);
          }
          return sizes;
        }),
      );
    }
    throw error;
  }
  await view.getByText("ERP", { exact: true }).first().waitFor();
  // The Problems panel holds the example's findings, as the status bar counts them (errors, warnings,
  // infos): the server compiled the whole workspace and published its diagnostics.
  const problems = page.locator('[id="status.problems"]');
  try {
    await problems.filter({ hasText: expectedProblems() }).waitFor();
  } catch (error) {
    console.error("Problems in the status bar:", await problems.textContent().catch(() => "none"));
    throw error;
  }
  console.log(
    "Installed VSIX activated; its language server filled Problems and the ERP system preview.",
  );
  await tracing?.stop();
  tracing = undefined;
} catch (error) {
  if (artifacts && workbench) {
    mkdirSync(artifacts, { recursive: true });
    await workbench
      .screenshot({ path: join(artifacts, "window.png"), timeout: 5000 })
      .catch((e) => console.error("No screenshot:", e.message));
    await tracing
      ?.stop({ path: join(artifacts, "trace.zip") })
      .catch((e) => console.error("No trace:", e.message));
    tracing = undefined;
  }
  throw error;
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    await tracing?.stop().catch(() => {});
    const page = browser?.contexts()[0]?.pages()[0];
    if (page) {
      // Let the workbench stop its extension host and release the isolated profile.
      await page.close().catch(() => {});
      await Promise.race([exited, delay(5000, undefined, { ref: false })]);
    }
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  }
  await browser?.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
}

/** The counts of the example's findings, which its README lists and the engine's golden test holds. */
function expectedProblems() {
  const readme = readFileSync(join(fixture, "README.md"), "utf8");
  const [, ...counts] = /^(\d+) errors, (\d+) warnings, (\d+) infos$/m.exec(readme) ?? [];
  if (counts.length !== 3) throw new Error("The example's README lists no finding counts");
  return new RegExp(`^\\s*${counts.join("\\s+")}\\s*$`);
}

/**
 * What the command palette shows: whether it is open, the input's value, the visible entries'
 * labels (not the widget's text, whose first node is its stylesheet) and the status bar's
 * language of the active editor.
 */
async function palette(page) {
  return page
    .evaluate(() => {
      const widget = document.querySelector(".quick-input-widget");
      const shown = (element) => !!element && element.getClientRects().length > 0;
      return {
        visible: shown(widget),
        value: widget?.querySelector(".quick-input-box input")?.value,
        entries: [...(widget?.querySelectorAll(".quick-input-list .monaco-list-row") ?? [])]
          .filter(shown)
          .map((row) => row.getAttribute("aria-label") ?? row.textContent),
        message: widget?.querySelector(".quick-input-message")?.textContent,
        language: document.getElementById("status.editor.mode")?.textContent,
      };
    })
    .catch((error) => `not readable: ${error.message}`);
}
