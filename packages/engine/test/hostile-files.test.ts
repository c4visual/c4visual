import { compile } from "@c4visual/engine";
import { describe, expect, test } from "vitest";
import { fileSet, summary } from "./helpers";

// A `.c4v` file built to stop the compile gives findings, never a thrown error: the
// server answered 500 to such an upload, and the CLI and the workers disagreed on the depth that
// still compiled (invariant 2: same files, same result in every runtime).

const ORG = { "catalog/org.c4v": `company muster "Muster GmbH" { }` };

/** `depth` capabilities, each in the one before, one per line. */
function nested(depth: number): string {
  const open = Array.from({ length: depth }, (_, level) => `capability c${level} "C${level}" {`);
  return `${open.join("\n")}\n${"}\n".repeat(depth)}`;
}

function errors(findings: readonly string[]): string[] {
  return findings.filter((finding) => finding.startsWith("error "));
}

describe("compile() of hostile .c4v files", () => {
  test.each([250, 1000, 5000])(
    "%i nested capabilities: C4V-SYN-005 at the 33rd block, and the model of the first 33",
    async (depth) => {
      const result = await compile(fileSet({ ...ORG, "catalog/capabilities.c4v": nested(depth) }));
      // Line 32 is the 33rd capability; its `{` is the last character of the line.
      const brace = `capability c32 "C32" {`.length - 1;
      expect(errors(summary(result.diagnostics))).toEqual([
        `error C4V-SYN-005 - @catalog/capabilities.c4v:32:${brace}-32:${brace + 1}`,
      ]);
      const capabilities = Object.values(result.model.elements).filter(
        (element) => element.kind === "capability",
      );
      expect(capabilities).toHaveLength(33);
    },
  );

  test("the other files of the workspace compile as before", async () => {
    const result = await compile(
      fileSet({
        ...ORG,
        "catalog/capabilities.c4v": nested(1000),
        "catalog/systems.c4v": `system erp "ERP" { }`,
      }),
    );
    expect(Object.values(result.model.elements).map((element) => element.name)).toContain("ERP");
  });

  test("a description of 150,000 lines compiles", async () => {
    const text = `actor kunde "Kunde" {\n  description """\n${"    x\n".repeat(150_000)}  """\n}\n`;
    const result = await compile(fileSet({ ...ORG, "catalog/actors.c4v": text }));
    expect(errors(summary(result.diagnostics))).toEqual([]);
  });

  test("a file of unclosed block comments has one syntax error", async () => {
    const result = await compile(fileSet({ ...ORG, "catalog/comments.c4v": "/* ".repeat(80_000) }));
    expect(errors(summary(result.diagnostics))).toEqual([
      "error C4V-SYN-001 - @catalog/comments.c4v:0:0-0:2",
    ]);
  });
});
