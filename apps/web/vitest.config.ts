import { availableParallelism } from "node:os";
import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vitest/config";

/**
 * Test files that mock a module (`vi.mock`) and therefore need a module graph of their own, and those that change the
 * time zone of their process, which stays changed; test/shared-workers.test.ts fails on one that is missing here.
 */
const MOCKING = [
  "test/edit-step-links.test.tsx",
  "test/editor.test.tsx",
  "test/editor-blocks.test.tsx",
  "test/editor-documents.test.tsx",
  "test/editor-drafts-page.test.tsx",
  "test/editor-drafts-ref-switch.test.tsx",
  "test/editor-files.test.tsx",
  "test/editor-full-screen.test.tsx",
  "test/editor-monaco-opener.test.tsx",
  "test/editor-monaco-unavailable.test.tsx",
  "test/editor-preview.test.tsx",
  "test/editor-problems.test.tsx",
  "test/editor-save.test.tsx",
  "test/editor-save-pending.test.tsx",
  "test/editor-rebase.test.tsx",
  "test/editor-source-links.test.tsx",
  "test/interview-answer-declined.test.tsx",
  "test/interview-draft-layout.test.tsx",
  "test/journey-flow-changes.test.tsx",
  "test/local-days.test.ts",
  "test/process-edit-live-findings.test.tsx",
  "test/process-edit-replay.test.tsx",
  "test/process-edit.test.tsx",
  "test/process-edit-save.test.tsx",
  "test/process-edit-save-pending.test.tsx",
  "test/process-comments.test.tsx",
  "test/process-instructions.test.tsx",
  "test/process-journey.test.tsx",
  "test/process-new-diagram.test.tsx",
  "test/process-generate-state.test.tsx",
  "test/proposal-comments-compose.test.tsx",
  "test/proposal-file-diff.test.tsx",
  "test/proposal-refresh.test.tsx",
  "test/proposal-review-bpmn.test.tsx",
  "test/scenario-process-comparison.test.tsx",
  "test/scenario-diff-views.test.tsx",
  "test/scenario-refresh.test.tsx",
  "test/scenario-refresh-from.test.tsx",
  "test/step-linking.test.tsx",
  "test/step-linking-lanes.test.tsx",
];

/** The coverage run (`scripts/workspace-coverage.mjs`) leaves these out by `--exclude`, which Vitest does not pass on to projects. */
const NOT_MEASURED = process.env.C4V_MEASURE_COVERAGE === "1" ? ["**/*-speed.test.ts"] : [];

// Tests import the committed route tree (src/generated), so the router plugin is not needed here.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    // e2e/ is the Playwright suite (`pnpm e2e`), not Vitest's.
    exclude: [...configDefaults.exclude, "e2e/**"],
    setupFiles: ["./test/setup.ts"],
    // Vitest empties CSS by default, `?raw` imports included. The token tests read the theme files
    // and compile them with Tailwind's own stylesheet.
    css: { include: [/\/src\/theme\/[^/]+\.css/, /\/tailwindcss\/index\.css/] },
    // A few workers that each run several files: starting a worker (process, jsdom, the
    // app's module graph, the warm-ups of test/helpers.tsx and test/example.ts) costs more than
    // most test files, and a full parallel `pnpm test` runs every package at once.
    maxWorkers: Math.max(1, Math.min(6, availableParallelism() - 1)),
    projects: [
      {
        // Test files share their worker and its modules. With a fresh worker per file,
        // jsdom and the app's whole module graph were set up again for every file, about two
        // thirds of the package's time, and the first test of each file ran React, jsdom's style
        // engine and ELK cold, several times slower than the next ones: on a busy CI runner that
        // pushed it past its timeouts. test/setup.ts resets the shared state after each test.
        extends: true,
        test: { name: "web", isolate: false, exclude: [...MOCKING, ...NOT_MEASURED] },
      },
      {
        // A module mock applies only to modules evaluated after it, so these keep their own.
        extends: true,
        test: { name: "web-mocking", include: MOCKING },
      },
    ],
  },
});
