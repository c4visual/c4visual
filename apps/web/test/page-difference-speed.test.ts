// How long the longest page a source may have takes (#936). A file of its own: the coverage run leaves out what checks a time (#993).
import { readMarkdown } from "@c4visual/markdown/parse";
import { expect, test } from "vitest";
import { comparable } from "../src/features/knowledge/page-difference";

const read = (text: string) => comparable(readMarkdown(text, { pageLinks: true }) ?? [], []);

test("the longest page a source may have is no longer cut than its sentences allow", () => {
  const text = "Ein Satz. ".repeat(100_000);
  const start = performance.now();
  expect(read(text)).toHaveLength(1);
  expect(performance.now() - start).toBeLessThan(5000);
});
