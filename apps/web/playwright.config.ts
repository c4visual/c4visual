// Playwright E2E suite (e2e/) against a running C4visual server: the core journeys
// (docs/product/roadmap.md), then the specs that change the repository (`writes`).
// `pnpm e2e` (scripts/e2e.mjs) starts the compose deployment and runs it; the variables are
// described in e2e/support/env.ts.
import { defineConfig, devices } from "@playwright/test";
import { ADMIN_STATE, BASE_URL } from "./e2e/support/env";
import { LOCALE } from "./e2e/support/texts";

const ci = process.env.CI !== undefined;

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  // Deterministic: no retries that would hide a flaky step; waits are on state, never on time.
  retries: 0,
  forbidOnly: ci,
  // Screenshot baselines are Linux files taken on the CI runner image: only CI compares
  // them; a local run skips `toHaveScreenshot` and still runs every other assertion.
  ignoreSnapshots: !ci,
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [
    [ci ? "github" : "list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
  ],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: BASE_URL,
    locale: LOCALE,
    // The width of the design designs.
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    ...(process.env.C4V_E2E_INTERVIEW_MOCK === "1"
      ? [
          {
            name: "interview",
            testMatch: "interview/**/*.spec.ts",
            dependencies: ["setup"],
            workers: 1,
            use: { storageState: ADMIN_STATE },
          },
        ]
      : []),
    // "Beispielunternehmen laden" on a stack of its own (`pnpm e2e --demo`): the other
    // projects need the empty `main` for the upload, and the load needs a repository without refs.
    // The guides' screenshots of the demo company it loaded, after it on the same stack
    // (`pnpm e2e --demo -- --project guides`): compared with the files in docs/img/, the
    // README's in its readme/.
    ...(process.env.C4V_E2E_DEMO === "1"
      ? [
          { name: "demo", testMatch: "demo/**/*.spec.ts", workers: 1 },
          {
            name: "guides",
            testMatch: "guides/**/*.spec.ts",
            dependencies: ["demo"],
            workers: 1,
            snapshotPathTemplate: "{testDir}/../../../docs/img/{arg}{ext}",
          },
          // A case that changes the demo company's `main`, on another stack of its own (`pnpm e2e
          // --demo -- --project demo-case`): the guides' screenshots show `main` as it was loaded.
          { name: "demo-users", testMatch: /oidc\.setup\.ts$/ },
          {
            name: "demo-case",
            testMatch: "demo-case/**/*.spec.ts",
            dependencies: ["demo-users"],
            workers: 1,
          },
        ]
      : []),
    // The public read-only demo (ADR-0037) on a stack of its own (`pnpm e2e --public-demo`):
    // the mode refuses the mock IdP of the other projects, and its repository holds the demo only.
    ...(process.env.C4V_E2E_PUBLIC_DEMO === "1"
      ? [{ name: "public-demo", testMatch: "public-demo/**/*.spec.ts", workers: 1 }]
      : []),
    // Signs in and uploads the example into the empty `main`; saves the session for the specs.
    { name: "setup", testMatch: /\.setup\.ts$/ },
    ...(["firefox", "webkit"] as const).map((browserName) => ({
      name: browserName,
      testMatch:
        browserName === "webkit"
          ? ["browser-smoke/**/*.spec.ts", "navigation-input.spec.ts"]
          : "browser-smoke/**/*.spec.ts",
      dependencies: ["setup"],
      use: {
        ...devices[browserName === "firefox" ? "Desktop Firefox" : "Desktop Safari"],
        viewport: { width: 1440, height: 900 },
      },
    })),
    // The read-only specs, in parallel: they see main as the setup uploaded it.
    {
      name: "chromium",
      testMatch: /\.spec\.ts$/,
      testIgnore: [
        "browser-smoke/**",
        "writes/**",
        "interview/**",
        "demo/**",
        "demo-case/**",
        "guides/**",
        "public-demo/**",
      ],
      dependencies: ["setup"],
      use: { storageState: ADMIN_STATE },
    },
    // Specs that change the repository (save, propose, push, merge): after every read-only
    // spec, one at a time, each on run-unique files and ids (e2e/support/writes.ts).
    {
      name: "writes",
      testMatch: "writes/**/*.spec.ts",
      dependencies: ["chromium", "firefox", "webkit"],
      workers: 1,
      use: { storageState: ADMIN_STATE },
    },
  ],
});
