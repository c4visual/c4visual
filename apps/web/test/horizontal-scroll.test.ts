// A strip or table wrapper that scrolls sideways (`overflow-x-auto`) also gets a vertical overflow
// of `auto` by CSS's rules. With fractional heights (a display scaled to 125 % or 170 %) its content
// is then a pixel taller than its box, and Windows draws a tiny vertical scrollbar with arrows in it
// (the DSL editor's file tabs). Every such class list says how it scrolls
// vertically: `overflow-y-hidden`, or a deliberate `overflow-y-auto`.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// Vitest runs in apps/web.
const roots = [join(process.cwd(), "src"), join(process.cwd(), "../../packages/diagram-ui/src")];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("horizontal scrolling", () => {
  test("every overflow-x-auto names its vertical overflow", () => {
    const missing = roots
      .flatMap((root) => sources(root))
      .flatMap((file) =>
        readFileSync(file, "utf8")
          .split("\n")
          .map((line, index) => ({ file, line: index + 1, text: line }))
          .filter(({ text }) => /\boverflow-x-auto\b/.test(text) && !/\boverflow-y-/.test(text)),
      )
      .map(({ file, line }) => `${file}:${line}`);
    expect(missing).toEqual([]);
  });
});
