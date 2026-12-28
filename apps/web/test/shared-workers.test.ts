// Test files of the project `web` share their worker and its modules (`isolate: false` in
// vitest.config.ts). A module mock (`vi.mock`, `vi.doMock`) applies only to modules evaluated
// after it, and a shared worker resets neither the module cache nor the mock registry before a
// file, so there a mock misses the modules an earlier file loaded and leaks into the next files:
// such a file passes or fails depending on which files ran before it. Every file with a mock is
// listed in `MOCKING`, the isolated project `web-mocking`.
import { expect, test } from "vitest";

/** The test files (Vite leaves the importing file out of its own glob). */
const sources = import.meta.glob<string>("./*.test.{ts,tsx}", {
  eager: true,
  query: "?raw",
  import: "default",
});

const config = import.meta.glob<string>("../vitest.config.ts", {
  eager: true,
  query: "?raw",
  import: "default",
})["../vitest.config.ts"];

const MODULE_MOCK = /\bvi\s*\.\s*(?:mock|doMock)\s*\(/;
/** Node keeps the time zone when `TZ` is removed again: every later file of the worker would live in it. */
const TIME_ZONE = /\bprocess\s*\.\s*env\s*\.\s*TZ\b\s*=|\bstubEnv\s*\(\s*["']TZ["']/;

/** The files of `MOCKING` in vitest.config.ts, as `./<name>`. */
function mockingFiles(): string[] {
  const list = /const MOCKING = \[([^\]]*)\]/.exec(config ?? "")?.[1] ?? "";
  return [...list.matchAll(/"test\/([^"]+)"/g)].map((match) => `./${match[1]}`);
}

test("the test sources and the MOCKING list are read", () => {
  expect(Object.keys(sources)).toEqual(
    expect.arrayContaining(["./shell.test.tsx", "./editor.test.tsx"]),
  );
  for (const [file, source] of Object.entries(sources)) {
    expect(source.length, file).toBeGreaterThan(0);
  }
  expect(mockingFiles()).toContain("./editor.test.tsx");
});

test("every test file that mocks a module or changes the time zone runs in the isolated project", () => {
  const mocking = new Set(mockingFiles());
  const shared = Object.entries(sources)
    .filter(
      ([file, source]) =>
        (MODULE_MOCK.test(source) || TIME_ZONE.test(source)) && !mocking.has(file),
    )
    .map(([file]) => file);
  expect(shared).toEqual([]);
});

test("every file of MOCKING exists", () => {
  const files = new Set([...Object.keys(sources), "./shared-workers.test.ts"]);
  expect(mockingFiles().filter((file) => !files.has(file))).toEqual([]);
});
