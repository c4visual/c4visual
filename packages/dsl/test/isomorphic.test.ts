import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

// The package source must run in browser workers too (root CLAUDE.md): no Node built-ins and no
// Langium entry points that pull in Node. `langium/lsp` (the language server) is allowed in
// `src/lsp/` only, and the main entry does not reach it. `tsconfig.json` also leaves out the Node
// types for `src`.
const src = new URL("../src/", import.meta.url);

const files = readdirSync(src, { recursive: true, encoding: "utf8" })
  .map((name) => name.replaceAll("\\", "/"))
  .filter((name) => name.endsWith(".ts"))
  .sort();

function read(name: string): string {
  return readFileSync(new URL(name, src), "utf8");
}

/** The module specifiers of every `import … from` and `export … from` in `text`. */
function specifiers(text: string): string[] {
  return [...text.matchAll(/(?:import|export)\s[^;]*?from\s+["']([^"']+)["']/g)].map(
    (match) => match[1] ?? "",
  );
}

/** `entry` and the `src`-relative files it imports, directly or transitively. */
function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const pending = [entry];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (seen.has(name)) continue;
    seen.add(name);
    const folder = new URL(name, src);
    for (const specifier of specifiers(read(name))) {
      if (!specifier.startsWith(".")) continue;
      const target = new URL(specifier.replace(/\.js$/, ".ts"), folder);
      pending.push(target.href.slice(src.href.length));
    }
  }
  return seen;
}

test("src imports neither Node built-ins nor langium/node", () => {
  expect(files.length).toBeGreaterThan(0);
  for (const name of files) {
    expect(read(name), name).not.toMatch(/from\s+["'](node:|langium\/node)/);
  }
});

test("langium/lsp only in src/lsp/", () => {
  const importers = files.filter((name) => /from\s+["']langium\/lsp["']/.test(read(name)));
  expect(importers.length).toBeGreaterThan(0);
  for (const name of importers) expect(name).toMatch(/^lsp\//);
});

test("the main entry reaches neither src/lsp/ nor langium/lsp", () => {
  const reached = [...reachable("index.ts")];
  expect(reached.length).toBeGreaterThan(10);
  expect(reached.filter((name) => name.startsWith("lsp/"))).toEqual([]);
  for (const name of reached) expect(read(name), name).not.toMatch(/["']langium\/lsp["']/);
});

test("the semantic tokens' legend is plain data, without imports", () => {
  expect([...reachable("semantic-tokens.ts")]).toEqual(["semantic-tokens.ts"]);
  expect(specifiers(read("semantic-tokens.ts"))).toEqual([]);
});

test("the declaration templates are plain data, without packages", () => {
  expect([...reachable("templates.ts")].sort()).toEqual(["source-files.ts", "templates.ts"]);
  for (const name of reachable("templates.ts")) {
    expect(specifiers(read(name)).filter((specifier) => !specifier.startsWith("."))).toEqual([]);
  }
});

test("the Monarch entry is plain data, without Langium", () => {
  const reached = [...reachable("monarch.ts")];
  expect(reached).toEqual(["monarch.ts", "generated/c4visual.monarch.ts"]);
  for (const name of reached) {
    const packages = specifiers(read(name)).filter((specifier) => !specifier.startsWith("."));
    expect(packages, name).toEqual([]);
  }
});
