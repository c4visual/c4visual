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
const executable = process.argv[2];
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
  await page.bringToFront();
  // Give both editor groups a desktop viewport on headless and interactive displays.
  await page.setViewportSize({ width: 1600, height: 1000 });
  const editor = page.locator(".editor-instance .monaco-editor").first();
  await editor.waitFor();
  await page
    .getByRole("tab", { name: /systems\.c4v/ })
    .first()
    .click();
  await page.keyboard.press("F1");
  const commands = page.locator(".quick-input-widget");
  await commands.locator("input").fill(">C4visual: Open Preview");
  const command = commands.getByText("C4visual: Open Preview", { exact: true });
  try {
    await command.click();
  } catch (error) {
    console.error("Command palette", await commands.textContent({ timeout: 1000 }));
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
  console.log("Installed VSIX activated and its language server populated the ERP system preview.");
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    const window = browser?.contexts()[0]?.pages()[0];
    if (window) {
      // Let the workbench stop its extension host and release the isolated profile.
      await window.close().catch(() => {});
      await Promise.race([exited, delay(5000, undefined, { ref: false })]);
    }
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  }
  await browser?.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
}
