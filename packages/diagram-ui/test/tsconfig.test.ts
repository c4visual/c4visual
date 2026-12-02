// Node types are for the tests only: `tsconfig.json` type-checks src without them, so a Node
// API in src is a type error, and `test/tsconfig.json` adds them for the tests, which read
// stylesheets and tokens from disk, and for vitest.config.ts. `pnpm typecheck` runs both.
import { expect, test } from "vitest";

const files = import.meta.glob<string>(["../tsconfig.json", "./tsconfig.json", "../package.json"], {
  eager: true,
  query: "?raw",
  import: "default",
});

interface TsConfig {
  readonly extends?: string;
  readonly compilerOptions?: { readonly types?: readonly string[] };
  readonly include?: readonly string[];
}

function json<T>(path: string): T {
  const text = files[path];
  if (text === undefined) throw new Error(`${path} not found`);
  return JSON.parse(text) as T;
}

test("src is type-checked without the Node types", () => {
  const config = json<TsConfig>("../tsconfig.json");
  expect(config.compilerOptions?.types).toEqual([]);
  // Besides src only declaration files of the tests (the typed keys apps/web compiles src with).
  expect(config.include).toContain("src");
  for (const entry of config.include ?? []) {
    expect(entry === "src" || entry.endsWith(".d.ts"), entry).toBe(true);
  }
});

test("the tests and vitest.config.ts are type-checked with the Node types", () => {
  const config = json<TsConfig>("./tsconfig.json");
  expect(config.extends).toBe("../tsconfig.json");
  expect(config.compilerOptions?.types).toContain("node");
  // The test config reads the core count from `node:os`.
  expect(config.include).toEqual(expect.arrayContaining(["../src", ".", "../vitest.config.ts"]));
});

test("pnpm typecheck checks both projects", () => {
  const { scripts } = json<{ scripts: Record<string, string> }>("../package.json");
  expect(scripts.typecheck).toContain("tsc --noEmit -p .");
  expect(scripts.typecheck).toContain("tsc --noEmit -p test");
});
