import { readFileSync } from "node:fs";
import * as markdown from "@c4visual/markdown";
import * as parse from "@c4visual/markdown/parse";
import { expect, test } from "vitest";

// Changing the lists is fine, but deliberate: update packages/markdown/CLAUDE.md in the same change.
test("the package exports exactly the documented runtime API", () => {
  expect(Object.keys(markdown).sort()).toEqual([
    "changedFigures",
    "cleanForeignText",
    "creditsOf",
    "hasContent",
    "numberedHeadings",
    "picturesIn",
    "picturesOf",
    "renamePictures",
    "safeHref",
    "withoutPictures",
    "withoutPicturesOf",
  ]);
  expect(Object.keys(parse).sort()).toEqual([
    "MAX_PARTS",
    "checkMarkdown",
    "parseMarkdown",
    "readMarkdown",
  ]);
});

/** The files `entry` of `src/` loads with it, and the packages these name. */
function loads(entry: string) {
  const files = new Set<string>();
  const packages = new Set<string>();
  const open = [entry];
  for (let file = open.pop(); file !== undefined; file = open.pop()) {
    if (files.has(file)) continue;
    files.add(file);
    const text = readFileSync(new URL(`../src/${file}.ts`, import.meta.url), "utf8");
    for (const [, name = ""] of text.matchAll(/\b(?:from|import)\s*\(?\s*"([^"]+)"/g))
      if (name.startsWith("./")) open.push(name.slice(2));
      else packages.add(name);
  }
  return { files: [...files].sort(), packages: [...packages].sort() };
}

test("the main entry loads no parser: a page that draws a tree must stay small", () => {
  expect(loads("index")).toEqual({
    files: [
      "clean",
      "figures",
      "heading-numbers",
      "headings",
      "index",
      "number-words",
      "pictures",
      "table-rows",
      "tree",
      "units",
    ],
    packages: [],
  });
  expect(loads("parse").packages).toContain("mdast-util-from-markdown");
});
