import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { readWordFile } from "../src/index";
import { TEST_LIMITS } from "./word-fixtures";

// The Word templates the guide „Eine Anweisung schreiben, die hilft“ offers (docs/use/write-instructions.md,
// docs/public/files/): the import reads each one without losing anything, and its headings are those
// the guide names.

const DOCS = new URL("../../../docs/", import.meta.url);
const FILES = new URL("public/files/", DOCS);
const guide = (path: string) => readFileSync(new URL(path, DOCS), "utf8").replaceAll("\r\n", "\n");

describe.each([
  ["work-instruction-template.docx", "test-case-template.docx", "use/write-instructions.md"],
  ["vorlage-arbeitsanweisung.docx", "vorlage-testfall.docx", "de/use/write-instructions.md"],
])("%s and %s", (instruction, testCase, page) => {
  const read = (name: string) =>
    readWordFile(new Uint8Array(readFileSync(new URL(name, FILES))), TEST_LIMITS);
  const headings = (name: string) =>
    [...read(name).markdown.matchAll(/^# (.+)$/gm)].map(([, heading]) => heading);

  test("nothing is lost, and no picture or author comes along", () => {
    for (const name of [instruction, testCase]) {
      expect(read(name).lost, name).toEqual([]);
      expect(read(name).pictures, name).toEqual([]);
      expect(guide(page), name).toContain(`public/files/${name}`);
    }
  });

  test("the headings are the guide's", () => {
    const rows = [...guide(page).matchAll(/^\| \*([^*]+)\* \|/gm)].map(([, heading]) => heading);
    expect(headings(instruction)).toEqual(rows);
    const sentence = /\*([^*]+)\*, \*([^*]+)\* (?:and|und) \*([^*]+)\*, (?:with|mit)/.exec(
      guide(page),
    );
    expect(headings(testCase)).toEqual(sentence?.slice(1));
  });

  test("steps are numbered, and the test case has its table", () => {
    expect(read(instruction).markdown).toMatch(/^1\. .+\n(?:\n)?2\. .+\n(?:\n)?3\. /m);
    expect(read(testCase).markdown).toMatch(/^\| .+ \| .+ \|\n\|(?: ?-+ ?\|){2}/m);
  });
});

test("every template is offered", () => {
  expect(readdirSync(FILES).sort()).toEqual([
    "test-case-template.docx",
    "vorlage-arbeitsanweisung.docx",
    "vorlage-testfall.docx",
    "work-instruction-template.docx",
  ]);
});
