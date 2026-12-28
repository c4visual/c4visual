import { expect, test } from "vitest";
import { numberedHeadings } from "../src/index";

test("headings are numbered as they stand in the text, with those in code left out", () => {
  const text =
    "# A\n\n```sh\n# comment\n```\n\nB\n---\n\nText.\n\n---\n\n#tag\n\n#\n\n> # quoted\n\n  ### `C` *d*";
  expect(numberedHeadings(text)).toEqual(["A", "B", "`C` *d*"]);
});

// A time that grows with the square of the length does not come to its end here.
test("a long line of tabs costs no more than its length", () => {
  expect(numberedHeadings(`#${"\t".repeat(500_000)}\rx`)).toEqual(["x"]);
});
