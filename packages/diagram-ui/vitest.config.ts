import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    // Test files share their worker, its jsdom and its modules, as in apps/web. With
    // a fresh worker per file, jsdom and the module graph (React Flow, bpmn-js, ELK) were set up
    // again for every file: on a 2-vCPU runner one worker runs the files one after the other and
    // spends a third to a half of its time creating jsdom. test/setup.ts
    // resets the shared state after each test.
    //
    // No test file mocks a module. A module mock (`vi.mock`) applies only to modules evaluated
    // after it, so a file that needs one gets an isolated project of its own, like `web-mocking`
    // in apps/web/vitest.config.ts; test/shared-workers.test.ts fails on a mock in a shared file.
    isolate: false,
    // At most four workers: the three files that take most of the time (BPMN view, canvas,
    // heatmap) get one each and the quick ones fill in, so the package takes about as long as its
    // slowest file and creates jsdom four times, not once per file. Two cores give one worker.
    maxWorkers: Math.max(1, Math.min(4, availableParallelism() - 1)),
  },
});
