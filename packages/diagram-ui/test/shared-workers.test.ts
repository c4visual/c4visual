// Test files share their worker and its modules (`isolate: false` in vitest.config.ts). A
// module mock (`vi.mock`, `vi.doMock`) applies only to modules evaluated after it, so in a shared
// worker it misses the modules an earlier file loaded, and the file passes or fails depending on
// which files ran before it. A file that needs one gets an isolated project of its own in
// vitest.config.ts (like `web-mocking` in apps/web/vitest.config.ts) and is skipped here.
import { expect, test } from "vitest";

/** The other test sources (Vite leaves the importing file out of its own glob). */
const sources = import.meta.glob<string>("./**/*.{ts,tsx}", {
  eager: true,
  query: "?raw",
  import: "default",
});

const MODULE_MOCK = /\bvi\s*\.\s*(?:mock|doMock)\s*\(/;

test("the test sources are read", () => {
  expect(Object.keys(sources)).toEqual(
    expect.arrayContaining(["./setup.ts", "./bpmn-view.test.tsx", "./view-canvas.test.tsx"]),
  );
  for (const [file, source] of Object.entries(sources)) {
    expect(source.length, file).toBeGreaterThan(0);
  }
});

test("no test file in the shared workers mocks a module", () => {
  const mocking = Object.entries(sources)
    .filter(([, source]) => MODULE_MOCK.test(source))
    .map(([file]) => file);
  expect(mocking).toEqual([]);
});
