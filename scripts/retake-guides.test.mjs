// `pnpm e2e --retake-guides` (scripts/retake-guides.mjs): the pictures of docs/img/ taken again in
// Playwright's Linux image, as the CI job `e2e` compares them.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { expect, test } from "vitest";
import { parseArgs } from "./e2e.mjs";
import { forwarder, playwrightArgs, playwrightImage, pnpmPackage } from "./retake-guides.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("--retake-guides runs on a demo stack of its own", () => {
  expect(parseArgs(["--retake-guides", "--port", "4515"])).toMatchObject({
    demo: true,
    retakeGuides: true,
    port: 4515,
    playwright: [],
  });
  expect(parseArgs(["--retake-guides", "--", "--grep", "landscape"]).playwright).toEqual([
    "--grep",
    "landscape",
  ]);
  expect(parseArgs(["--demo"])).not.toHaveProperty("retakeGuides");
  expect(() => parseArgs(["--retake-guides", "--retake-guides"])).toThrow(/once/);
  for (const flag of ["--demo", "--interview-mock", "--public-demo"])
    expect(() => parseArgs(["--retake-guides", flag]), flag).toThrow(/stacks of their own/);
});

test("the image is the installed Playwright's, whose browsers CI installs", () => {
  const { version } = createRequire(new URL("../apps/web/package.json", import.meta.url))(
    "@playwright/test/package.json",
  );
  expect(playwrightImage(version)).toBe(`mcr.microsoft.com/playwright:v${version}-resolute`);
  expect(() => playwrightImage("latest")).toThrow();
  expect(pnpmPackage(JSON.parse(read("package.json")).packageManager)).toMatch(/^pnpm@\d+\.\d+/);
  expect(pnpmPackage("pnpm@12.16.1+sha512.abc")).toBe("pnpm@12.16.1");
  expect(() => pnpmPackage("npm@11.0.0")).toThrow();
});

test("only pictures that differ are replaced, with CI's comparison", () => {
  expect(playwrightArgs(["--grep", "x"])).toEqual([
    "test",
    "--project",
    "guides",
    "--update-snapshots=changed",
    "--grep",
    "x",
  ]);
  // Without CI the suite skips every picture comparison, and nothing would be replaced.
  expect(read("scripts/retake-guides.mjs")).toContain('Object.entries({ ...env, CI: "1" })');
  expect(read("apps/web/playwright.config.ts")).toContain("ignoreSnapshots: !ci,");
});

test("the forwarder hands a request on the public port to the server's port", async () => {
  const listen = (server) =>
    new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
  const server = createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "text/plain" });
    response.end(`served ${request.url}`);
  });
  const target = await listen(server);
  // A free port: taken and given back.
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  const child = spawn(process.execPath, ["-e", forwarder(port, target)], { stdio: "inherit" });
  try {
    await expect
      .poll(
        () =>
          fetch(`http://127.0.0.1:${port}/health`).then(
            (answer) => answer.text(),
            () => "refused",
          ),
        { timeout: 4000 },
      )
      .toBe("served /health");
  } finally {
    child.kill();
    server.closeAllConnections();
    server.close();
  }
  // The server's own port in compose.yaml, the default target.
  expect(forwarder(4515)).toContain('connect(3000,"127.0.0.1")');
  expect(read("compose.yaml")).toMatch(/^ {6}- "?\S*C4V_HTTP_PORT\S*:3000"?$/m);
});
