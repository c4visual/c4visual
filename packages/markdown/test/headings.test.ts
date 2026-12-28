import { expect, test } from "vitest";
import { numberedHeadings } from "../src/index";

test("headings are numbered as they stand in the text, with those in code left out", () => {
  const text =
    "# A\n\n```sh\n# comment\n```\n\nB\n---\n\nText.\n\n---\n\n#tag\n\n#\n\n> # quoted\n\n  ### `C` *d*";
  expect(numberedHeadings(text)).toEqual(["A", "B", "`C` *d*"]);
});
