import { KNOWN_SYSTEM_CATEGORIES } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { build, elementOf } from "./build-helpers.js";
import { link, linkClean, only } from "./link-helpers.js";

// C4V-VAL-002 (spec §2, §7, §15): system `category` is an open set, but a value close to a known
// one (`closestAllowedValue`) is likely a typo: an info at the value, targeting the system, with the
// known value as `suggestion`. A company's own category (close to no known value, or shorter than
// four characters such as `cam`) stays silent.

const ORG = `company muster "Muster GmbH" { }`;

/** The C4V-VAL-002 findings of `catalog/x.c4v` holding `text`. */
async function findings(text: string): Promise<unknown[]> {
  return only(await link({ "catalog/org.c4v": ORG, "catalog/x.c4v": text }), "C4V-VAL-002");
}

describe("C4V-VAL-002: a system category close to a known one", () => {
  test("a typo of a known category is an info at the value, with the known value", async () => {
    expect(
      await findings(`system leitstand "Leitstand" {\n  external\n  category scda\n}`),
    ).toEqual([
      {
        code: "C4V-VAL-002",
        params: { value: "scda", suggestion: "scada" },
        at: "catalog/x.c4v:2:11",
        target: "element:leitstand",
      },
    ]);
    const workspace = await link({ "catalog/x.c4v": `system s "S" { external category scda }` });
    const [finding] = workspace.diagnostics.filter((d) => d.code === "C4V-VAL-002");
    expect(finding?.severity).toBe("info");
    expect(finding?.source.range).toEqual({
      start: { line: 0, character: 33 },
      end: { line: 0, character: 37 },
    });
  });

  test("every known category links cleanly", async () => {
    await linkClean({
      "catalog/x.c4v": KNOWN_SYSTEM_CATEGORIES.map(
        (category) => `system s_${category} "S" { external category ${category} }`,
      ).join("\n"),
    });
  });

  test.each([
    ["SCADA", "a known value in other case"],
    ["plm", "a known value"],
    ["hausintern", "a company's own category, close to no known value"],
    ["cam", "a three-letter own category, one letter from cad"],
    ["pdm", "a three-letter own category, one letter from plm"],
  ])("category %s (%s) gives nothing", async (category) => {
    expect(await findings(`system s "S" { external category ${category} }`)).toEqual([]);
  });

  test("a local system's category is checked too", async () => {
    const workspace = await link({
      "catalog/org.c4v": ORG,
      "departments/it/it.c4v": `department it "IT" {\n  local system liste "Liste" { category spreadshet }\n}`,
    });
    expect(only(workspace, "C4V-VAL-002")).toEqual([
      {
        code: "C4V-VAL-002",
        params: { value: "spreadshet", suggestion: "spreadsheet" },
        at: "departments/it/it.c4v:1:40",
        target: "element:it.liste",
      },
    ]);
  });

  test("the builder keeps the value as written and applies no default in its place", async () => {
    const built = await build({
      "catalog/x.c4v": `system leitstand "L" { external category scda }`,
    });
    const system = elementOf(built, "element:leitstand", "system");
    expect(system.category).toBe("scda");
    expect(system.level).toBe(4);
  });
});
