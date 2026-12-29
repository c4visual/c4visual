// The options of scripts/e2e.mjs (`pnpm e2e`). The run itself needs Docker and a browser: CI job
// `e2e` does it.

import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  DEMO_SETTINGS,
  INTERVIEW_COMPOSE_FILE,
  INTERVIEW_TEST_KEY,
  interviewMockSettings,
  KNOWLEDGE_COMPOSE_FILE,
  knowledgeSettings,
  OIDC_COMPOSE_FILE,
  oidcSettings,
  PUBLIC_DEMO_SETTINGS,
  parseArgs,
} from "./e2e.mjs";

const defaults = { port: 3998, project: "c4visual-e2e", image: "c4visual:e2e", keepImage: false };

test("defaults: build, port 3998, project c4visual-e2e, image c4visual:e2e, tear down", () => {
  expect(parseArgs([])).toEqual({ ...defaults, build: true, keep: false, playwright: [] });
  // --keep-image leaves the image for later runs with --no-build (CI job e2e).
  expect(parseArgs(["--keep-image"])).toMatchObject({ build: true, keepImage: true });
});

test("options before --, Playwright's arguments after it", () => {
  expect(
    parseArgs(["--port", "3127", "--no-build", "--keep", "--", "--headed", "-g", "journey"]),
  ).toEqual({
    ...defaults,
    port: 3127,
    build: false,
    keep: true,
    playwright: ["--headed", "-g", "journey"],
  });
  // After `--` nothing is the runner's: `--keep` goes to Playwright.
  expect(parseArgs(["--", "--keep"])).toEqual({
    ...defaults,
    build: true,
    keep: false,
    playwright: ["--keep"],
  });
});

test("--project and --image give a parallel session its own stack and image", () => {
  expect(
    parseArgs(["--project", "c4visual-e2e-151", "--image", "c4visual:e2e-151", "--port", "3151"]),
  ).toEqual({
    port: 3151,
    project: "c4visual-e2e-151",
    image: "c4visual:e2e-151",
    build: true,
    keep: false,
    keepImage: false,
    playwright: [],
  });
  // After `--` they are Playwright's.
  expect(parseArgs(["--", "--project", "chromium"])).toMatchObject({
    project: "c4visual-e2e",
    playwright: ["--project", "chromium"],
  });
});

test("refuses unknown arguments, bad ports, project names and image tags", () => {
  expect(() => parseArgs(["--project", "E2E"])).toThrow(/--project needs/);
  expect(() => parseArgs(["--image", "-x"])).toThrow(/--image needs/);
  expect(() => parseArgs(["--headed"])).toThrow(/unknown argument --headed/);
  expect(() => parseArgs(["--port"])).toThrow(/port number/);
  expect(() => parseArgs(["--port", "0"])).toThrow(/port number/);
  expect(() => parseArgs(["--port", "70000"])).toThrow(/port number/);
  // The mock IdP takes the port below.
  expect(() => parseArgs(["--port", "1"])).toThrow(/above 1/);
});

test("the mock IdP: on the port below the stack's, the server's issuer, a random secret", () => {
  const settings = oidcSettings(3998);
  expect(settings).toEqual({
    origin: "http://127.0.0.1:3997",
    env: {
      C4V_OIDC_PROVIDER: "generic",
      C4V_OIDC_ISSUER: "http://127.0.0.1:3997/realms/c4v",
      C4V_OIDC_CLIENT_ID: "c4visual-e2e",
      C4V_OIDC_CLIENT_SECRET: expect.stringMatching(/^[0-9a-f]{48}$/),
      MOCK_OIDC_PORT: "3997",
    },
  });
  expect(oidcSettings(3998).env.C4V_OIDC_CLIENT_SECRET).not.toBe(
    settings.env.C4V_OIDC_CLIENT_SECRET,
  );
});

/** How the compose file reads the mock IdP's port. */
const PORT_VARIABLE = "$" + "{MOCK_OIDC_PORT:?Set MOCK_OIDC_PORT}";

test("the compose file of the mock IdP shares the server's network and waits on health", () => {
  const file = readFileSync(new URL(`../${OIDC_COMPOSE_FILE}`, import.meta.url), "utf8");
  expect(file).toContain("network_mode: service:c4visual");
  expect(file).toContain(`"127.0.0.1:${PORT_VARIABLE}:${PORT_VARIABLE}"`);
  expect(file).toContain("context: apps/server/test");
  expect(file).toContain("COPY mock-oidc-provider.ts mock-oidc-server.ts ./");
  expect(file).toContain("healthcheck:");
  // Its issuer is the one oidcSettings gives the server.
  expect(file).toContain(`MOCK_OIDC_ORIGIN: http://127.0.0.1:${PORT_VARIABLE}`);
});

test("the knowledge container of the suite is the real program with an invented wiki, and no setting leads there", () => {
  expect(knowledgeSettings("c4visual-e2e-7")).toEqual({
    COMPOSE_PROFILES: "knowledge",
    C4V_KNOWLEDGE_MEANING: "false",
    C4V_KNOWLEDGE_IMAGE: "c4visual-e2e-7-knowledge",
    C4V_KNOWLEDGE_TOKEN: expect.stringMatching(/^\S{40,}$/),
    C4V_KNOWLEDGE_HOSTS: "wiki.example.com, hilfe.example.com",
  });
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  // It changes nothing of the service but its build and its look at its own health.
  expect(read(KNOWLEDGE_COMPOSE_FILE).match(/^ {4}\w+:/gm)).toEqual([
    "    build:",
    "    healthcheck:",
  ]);
  // The program as it is shipped hands nothing over, and nothing in it names the way to.
  expect(read("apps/knowledge/src/main.ts")).toMatch(/^await runContainer\(\);$/m);
  expect(read("Dockerfile")).not.toContain("test/e2e");
});

test("the CI job runs the suite and keeps the report on failure", () => {
  const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  const job = ci.slice(ci.indexOf("\n  e2e:"));
  // The browsers; a GitHub-hosted runner installs their system packages with apt in the step
  // before, which stops after 5 minutes (scripts/ci.test.mjs).
  expect(job).toContain("playwright install chromium");
  // The suite's build stays for the stacks after it.
  expect(job).toContain("run: pnpm e2e --keep-image\n");
  expect(job).toMatch(/if: failure\(\)\s+uses: actions\/upload-artifact@[0-9a-f]{40} # v[\d.]+/);
  // With test-results: a failed screenshot's `-actual.png` under its own name.
  expect(job).toMatch(
    /path: \|\n {12}apps\/web\/playwright-report\n {12}apps\/web\/test-results\n/,
  );
  // The demo load on a fresh stack of its own, from the image the suite built, then the
  // guides' screenshots of the demo company (project `guides`, after `demo`).
  expect(job).toContain(
    "run: node scripts/e2e.mjs --demo --no-build --project c4visual-e2e-demo --image c4visual:e2e --port 4348 -- --project guides",
  );
  // The case that changes the demo company, on a stack apart from the compared pictures.
  expect(job).toContain(
    "run: node scripts/e2e.mjs --demo --no-build --project c4visual-e2e-demo-case --image c4visual:e2e --port 4356 -- --project demo-case",
  );
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  expect(pkg.scripts.e2e).toBe("node scripts/e2e.mjs");
});

test("guide assertions retain actual screenshots and compare them pixel for pixel", () => {
  const spec = readFileSync(
    new URL("../apps/web/e2e/guides/guide-screenshots.spec.ts", import.meta.url),
    "utf8",
  );
  const shoot = spec.slice(
    spec.indexOf("async function shoot("),
    spec.indexOf("async function retainActual("),
  );
  const emitter = spec.slice(
    spec.indexOf("async function retainActual("),
    spec.indexOf("for (const locale of LOCALES)"),
  );
  expect(shoot).toMatch(/} finally \{[\s\S]*await retainActual\(page, name, locale\)/);
  expect(emitter).toMatch(/test\.info\(\)\.outputPath\(`\$\{name\}-\$\{locale\}-actual\.png`\)/);
  expect(emitter).toContain(
    'await page.screenshot({ path: actual, animations: "disabled", caret: "hide" })',
  );
  // Biome may wrap the method chain; its exact emitter arguments/settings still must remain.
  expect(emitter).toMatch(
    /await test\s*\.info\(\)\s*\.attach\(`\$\{name\}-\$\{locale\}-actual\.png`, \{/,
  );
  expect(emitter).toContain('path: actual, contentType: "image/png"');
  expect(shoot).toMatch(
    /await expect\(page\)\.toHaveScreenshot\(`\$\{name\}-\$\{locale\}\.png`, \{/,
  );
  // Pixel for pixel: a share of 1 % let a changed filter row and stronger borders pass.
  expect(shoot).toContain("maxDiffPixels: 0,");
  expect(spec).not.toContain("maxDiffPixelRatio");
  expect(spec).toMatch(
    /catch \(error\) \{\s*await retainActual\(page, "process-journey", locale\);\s*throw error;/,
  );
});

test("--demo defines the demo project for a stack of its own, apart from the interview mock", () => {
  expect(parseArgs(["--demo", "--port", "4348", "--", "--project", "demo"])).toEqual({
    ...defaults,
    port: 4348,
    build: true,
    keep: false,
    demo: true,
    playwright: ["--project", "demo"],
  });
  expect(parseArgs([])).not.toHaveProperty("demo");
  // After `--` it is Playwright's.
  expect(parseArgs(["--", "--demo"])).not.toHaveProperty("demo");
  expect(() => parseArgs(["--demo", "--demo"])).toThrow(/once/);
  expect(() => parseArgs(["--demo", "--interview-mock"])).toThrow(/stacks of their own/);
  expect(() => parseArgs(["--demo", "--public-demo"])).toThrow(/stacks of their own/);
  // The project exists only with the flag: the default run uploads into the empty main instead.
  const config = readFileSync(new URL("../apps/web/playwright.config.ts", import.meta.url), "utf8");
  expect(config).toContain('process.env.C4V_E2E_DEMO === "1"');
  const ignored = config.match(/testIgnore:\s*\[([^\]]+)\]/)?.[1];
  for (const dir of [
    "browser-smoke",
    "writes",
    "interview",
    "demo",
    "demo-case",
    "guides",
    "public-demo",
  ])
    expect(ignored).toContain(`"${dir}/**"`);
  // The guides' screenshots of the demo company, after `demo`, into docs/img/.
  expect(config).toContain('dependencies: ["demo"]');
  expect(config).toContain('snapshotPathTemplate: "{testDir}/../../../docs/img/{arg}{ext}"');
  // Named as a path: a pull request that retakes only them runs e2e (ci-scope.mjs).
  expect(config).toContain("docs/img/");
  const e2e = readFileSync(new URL("./e2e.mjs", import.meta.url), "utf8");
  expect(e2e).toContain('C4V_E2E_DEMO: options.demo ? "1" : ""');
  // Local accounts on purpose beside the stack's mock IdP (ADR-0038): the `demo` project's
  // local-accounts.spec.ts creates a Key-User account and signs in with it.
  expect(DEMO_SETTINGS).toEqual({ C4V_LOCAL_ACCOUNTS: "true" });
  expect(e2e).toContain("...(options.demo ? DEMO_SETTINGS : {})");
});

test("--public-demo starts a public demo without the mock IdP and defines its project", () => {
  expect(parseArgs(["--public-demo", "--port", "4352", "--", "--project", "public-demo"])).toEqual({
    ...defaults,
    port: 4352,
    build: true,
    keep: false,
    publicDemo: true,
    playwright: ["--project", "public-demo"],
  });
  expect(parseArgs([])).not.toHaveProperty("publicDemo");
  expect(parseArgs(["--", "--public-demo"])).not.toHaveProperty("publicDemo");
  expect(() => parseArgs(["--public-demo", "--public-demo"])).toThrow(/once/);
  expect(() => parseArgs(["--public-demo", "--interview-mock"])).toThrow(/stacks of their own/);
  // The mode refuses OIDC (ADR-0037): the stack's settings carry no C4V_OIDC_* variable, and the
  // admin's flag lets the spec load the demo company into the empty install.
  expect(PUBLIC_DEMO_SETTINGS).toEqual({
    C4V_PUBLIC_DEMO: "true",
    C4V_PUBLIC_DEMO_ADMIN_LOGIN: "true",
  });
  const e2e = readFileSync(new URL("./e2e.mjs", import.meta.url), "utf8");
  expect(e2e).toContain("files: options.publicDemo\n      ? []");
  expect(e2e).toContain('C4V_E2E_PUBLIC_DEMO: options.publicDemo ? "1" : ""');
  // A renderer crash names its cause in the job log: the browser's stderr.
  expect(e2e).toContain('...(options.publicDemo ? { DEBUG: "pw:browser" } : {}),');
  const config = readFileSync(new URL("../apps/web/playwright.config.ts", import.meta.url), "utf8");
  expect(config).toContain('process.env.C4V_E2E_PUBLIC_DEMO === "1"');
  expect(config).toContain('testMatch: "public-demo/**/*.spec.ts"');
  // compose.yaml passes the mode's variables to the server.
  const compose = readFileSync(new URL("../compose.yaml", import.meta.url), "utf8");
  for (const name of Object.keys(PUBLIC_DEMO_SETTINGS)) {
    expect(compose).toContain(`      ${name}: \${${name}:-}`);
  }
  // CI runs it after the suite, from the image the suite built, on a port of its own.
  const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  expect(ci.slice(ci.indexOf("\n  e2e:"))).toContain(
    "run: node scripts/e2e.mjs --public-demo --no-build --project c4visual-e2e-public-demo --image c4visual:e2e --port 4352 -- --project public-demo",
  );
});

test("explicit interview mode reserves only its adjacent mock port and preserves ordinary defaults", () => {
  expect(
    parseArgs(["--interview-mock", "--port", "4344", "--", "--project", "interview"]),
  ).toMatchObject({
    interviewMock: true,
    port: 4344,
    playwright: ["--project", "interview"],
  });
  expect(parseArgs(["--", "--interview-mock"])).not.toHaveProperty("interviewMock");
  expect(() => parseArgs(["--interview-mock", "--interview-mock"])).toThrow(/once/);
  expect(() => parseArgs(["--interview-mock", "--port", "65535"])).toThrow(/below/);
  // The demo company's stacks have the stand-in AI too, on the port above their own (#581).
  expect(() => parseArgs(["--demo", "--port", "65535"])).toThrow(/below/);
  const runner = readFileSync(new URL("./e2e.mjs", import.meta.url), "utf8");
  expect(runner).toContain("const standInAi = options.interviewMock || options.demo;");
  expect(runner).toContain("C4V_E2E_MOCK_ORIGIN: standInAi ?");
  const config = interviewMockSettings(4344);
  expect(config.ANTHROPIC_API_KEY).toBe(INTERVIEW_TEST_KEY);
  expect(config.MOCK_ANTHROPIC_PORT).toBe("4345");
  expect(config.C4V_E2E_PROVIDER_PRELOAD).toMatch(/^data:text\/javascript;base64,/);
  const code = Buffer.from(config.C4V_E2E_PROVIDER_PRELOAD.split(",")[1], "base64").toString(
    "utf8",
  );
  expect(code).toBe(
    readFileSync(
      new URL("../apps/web/e2e/support/interview-provider-preload.mjs", import.meta.url),
      "utf8",
    ),
  );
  expect(code).toContain(INTERVIEW_TEST_KEY);
  const composition = readFileSync(
    new URL(`../${INTERVIEW_COMPOSE_FILE}`, import.meta.url),
    "utf8",
  );
  expect(composition).toContain("network_mode: service:c4visual");
  expect(composition).toContain('"--import"');
  expect(composition).not.toContain("volumes:");
});

test("every write spec stands in the table of the write paths, and what stands there exists", () => {
  // Specs that save nothing of their own: the helpers, the editor's layout, marks in a comparison.
  const exceptions = ["editor-layout", "harness", "scenario-process-comparison"];
  const note = readFileSync(new URL("../apps/web/notes/e2e.md", import.meta.url), "utf8");
  const table = note.split("\n").filter((line) => /^\| \d+ \|/.test(line));
  expect(table.length).toBeGreaterThan(30);
  const named = table.flatMap((line) =>
    [...line.matchAll(/`((?:[\w-]+\/)?[\w-]+)\.(?:spec|setup)\.ts`/g)].map(([, name]) => name),
  );
  const specsIn = (folder) =>
    readdirSync(new URL(`../apps/web/e2e/${folder}`, import.meta.url))
      .filter((file) => /\.(?:spec|setup)\.ts$/.test(file))
      .map((file) => `${folder}${file.replace(/\.(?:spec|setup)\.ts$/, "")}`);
  const folders = new Set(named.map((name) => name.replace(/[^/]+$/, "")));
  const there = new Set([...folders].flatMap(specsIn));
  expect(named.filter((name) => !there.has(name))).toEqual([]);
  const writes = specsIn("writes/").filter((name) => !named.includes(name));
  expect(writes.sort()).toEqual(exceptions.map((name) => `writes/${name}`));
});
