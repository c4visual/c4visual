import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

// The engine runs in browser workers, the server, the CLI and VS Code (root CLAUDE.md): `src`
// does no IO and imports no Node built-ins. `tsconfig.json` also leaves out the Node types.
const src = new URL("../src/", import.meta.url);

test("src imports no Node built-ins and uses no clock or randomness", () => {
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((name) =>
    name.endsWith(".ts"),
  );
  expect(files.length).toBeGreaterThan(0);
  for (const name of files) {
    const text = readFileSync(new URL(name.replaceAll("\\", "/"), src), "utf8");
    expect(text, name).not.toMatch(
      /from\s+["']node:|\brequire\(|\bprocess\.(env|cwd)\b|Date\.now|new Date\(|Math\.random/,
    );
  }
});
