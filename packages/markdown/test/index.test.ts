import * as markdown from "@c4visual/markdown";
import * as parse from "@c4visual/markdown/parse";
import { expect, test } from "vitest";

// Changing the lists is fine, but deliberate: update packages/markdown/CLAUDE.md in the same change.
test("the package exports exactly the documented runtime API", () => {
  expect(Object.keys(markdown).sort()).toEqual([
    "cleanForeignText",
    "hasContent",
    "picturesIn",
    "safeHref",
  ]);
  expect(Object.keys(parse).sort()).toEqual([
    "MAX_PARTS",
    "checkMarkdown",
    "parseMarkdown",
    "readMarkdown",
  ]);
});
