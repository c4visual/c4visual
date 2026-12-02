import { beforeAll, describe, expect, test } from "vitest";
import {
  isRenameFailure,
  type LinkedWorkspace,
  PARENTHESES_TOO_DEEP,
  renameDeclaration,
  SYNTAX_ERROR,
  UNKNOWN_CHARACTER,
} from "../src/index.js";
import { MAX_PARENTHESIS_DEPTH } from "../src/lexer.js";
import { type Built, build, elementOf } from "./build-helpers.js";
import { roundTrip } from "./edit-helpers.js";
import { parse } from "./helpers.js";
import { link, only, target } from "./link-helpers.js";

// A measure's `formula` over other measures (spec 1.1, ADR-0040 §5): an expression of
// measure references, numbers and `+ - * / ( )`, with the usual precedence. Its operands are
// references (rename, C4V-REF-001), its parentheses nest at most 32 levels (C4V-SYN-007). The
// cycle and `from` checks (C4V-KPI-005, -014) are `@c4visual/model`'s.

const CONTROLLING = "departments/controlling/controlling.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

const KENNZAHLEN = `department controlling "Controlling" {
  measure nettoumsatz "Nettoumsatz"
  measure offene_posten "Offene Posten"
  measure dso "Forderungslaufzeit (DSO)" {
    unit "Tage"
    formula offene_posten / nettoumsatz * 90
  }
  measure marge "Marge" {
    // a comment beside the formula, /* and one inside */
    formula (nettoumsatz - umsatz) / nettoumsatz * 100 + 0.5
  }
  measure gemischt "Gemischt" {
    formula nettoumsatz + umsatz * 2 - (offene_posten) / ((umsatz + 1))
  }
  measure einfach "Einfach" {
    formula 42
  }
  measure wie_geschrieben "Wie geschrieben" {
    formula 007 + 12345678901234567890123 * 1.50
  }
}
`;

const VERKAUF = `department vertrieb "Vertrieb" {
  measure umsatz "Umsatz" {
    formula nettoumsatz * 1.19
  }
}
`;

/** A department with the measures `a`, `b` and `m`, `m` with the formula `formula`. */
function withFormula(formula: string): string {
  return `department controlling "Controlling" {\n  measure a "A"\n  measure b "B"\n  measure m "M" {\n    formula ${formula}\n  }\n}\n`;
}

describe("formula in the model (spec 1.1)", () => {
  let built: Built;
  beforeAll(async () => {
    built = await build({ [CONTROLLING]: KENNZAHLEN, [VERTRIEB]: VERKAUF });
  });

  test("the workspace links without findings; operands name measures of any department", () => {
    expect(built.workspace.diagnostics).toEqual([]);
    expect(target(built.workspace, VERTRIEB, "nettoumsatz")).toBe("measure:nettoumsatz");
  });

  test("`*` and `/` bind before `+` and `-`, left to right in one operation", () => {
    expect(elementOf(built, "measure:dso", "measure").formula).toEqual({
      operands: [
        { measure: "measure:offene_posten" },
        { measure: "measure:nettoumsatz" },
        { number: "90" },
      ],
      operators: ["/", "*"],
    });
    expect(elementOf(built, "measure:gemischt", "measure").formula).toEqual({
      operands: [
        { measure: "measure:nettoumsatz" },
        { operands: [{ measure: "measure:umsatz" }, { number: "2" }], operators: ["*"] },
        {
          operands: [
            { measure: "measure:offene_posten" },
            { operands: [{ measure: "measure:umsatz" }, { number: "1" }], operators: ["+"] },
          ],
          operators: ["/"],
        },
      ],
      operators: ["+", "-"],
    });
  });

  test("parentheses nest an operation; numbers stay as written, decimals too", () => {
    expect(elementOf(built, "measure:marge", "measure").formula).toEqual({
      operands: [
        {
          operands: [
            {
              operands: [{ measure: "measure:nettoumsatz" }, { measure: "measure:umsatz" }],
              operators: ["-"],
            },
            { measure: "measure:nettoumsatz" },
            { number: "100" },
          ],
          operators: ["/", "*"],
        },
        { number: "0.5" },
      ],
      operators: ["+"],
    });
    expect(elementOf(built, "measure:umsatz", "measure").formula).toEqual({
      operands: [{ measure: "measure:nettoumsatz" }, { number: "1.19" }],
      operators: ["*"],
    });
    expect(elementOf(built, "measure:einfach", "measure").formula).toEqual({ number: "42" });
    // An integer is not read as a JavaScript number: no leading zero dropped, no digit rounded.
    expect(elementOf(built, "measure:wie_geschrieben", "measure").formula).toEqual({
      operands: [
        { number: "007" },
        { operands: [{ number: "12345678901234567890123" }, { number: "1.50" }], operators: ["*"] },
      ],
      operators: ["+"],
    });
    // A measure without `formula` has none; the formula is plain data.
    expect(elementOf(built, "measure:nettoumsatz", "measure")).not.toHaveProperty("formula");
    const formula = elementOf(built, "measure:marge", "measure").formula;
    expect(JSON.parse(JSON.stringify(formula))).toEqual(formula);
  });
});

describe("formula checks", () => {
  let workspace: LinkedWorkspace;
  beforeAll(async () => {
    workspace = await link({
      [CONTROLLING]: `department controlling "Controlling" {
  measure nettoumsatz "Nettoumsatz"
  measure tippfehler "Tippfehler" {
    formula nettoumstaz / 2 + (fehlt * nettoumsatz)
  }
}
`,
    });
  });

  test("an unknown operand is C4V-REF-001 and stays a key no element has", () => {
    expect(
      workspace.diagnostics
        .filter((d) => d.code === "C4V-REF-001")
        .map((d) => [d.params.reference, d.target]),
    ).toEqual([
      ["nettoumstaz", "measure:tippfehler"],
      ["fehlt", "measure:tippfehler"],
    ]);
    expect(workspace.diagnostics.map((d) => d.code)).toEqual(["C4V-REF-001", "C4V-REF-001"]);
  });

  test("a second `formula` is C4V-SYN-002", async () => {
    const repeated = await link({
      [CONTROLLING]: `department controlling "Controlling" {
  measure a "A"
  measure m "M" {
    formula a
    formula a * 2
  }
}
`,
    });
    expect(only(repeated, "C4V-SYN-002")).toEqual([
      {
        code: "C4V-SYN-002",
        params: { keyword: "formula" },
        at: `${CONTROLLING}:4:4`,
        target: "measure:m",
      },
    ]);
  });
});

describe("a malformed formula is C4V-SYN-001 (spec §15)", () => {
  test.each([
    ["a dangling operator", "a +", "}"],
    ["two operators in a row", "a * / b", "/"],
    ["an unclosed parenthesis", "(a + b", "}"],
    ["a parenthesis closed too often", "a + b)", ")"],
    ["an empty pair of parentheses", "()", ")"],
    ["two operands without an operator", "a b", "b"],
    ["a text operand", '"a" + b', '"a"'],
    ["a point without digits", "a * 1.", "."],
    ["a sign before an operand", "-a", "-"],
  ])("%s", (_, formula, found) => {
    const diagnostics = parse(withFormula(formula)).diagnostics;
    expect(diagnostics.length, formula).toBeGreaterThan(0);
    expect(
      diagnostics.every(({ code }) => code === SYNTAX_ERROR),
      formula,
    ).toBe(true);
    expect(
      diagnostics.some(({ params }) => typeof params.found === "string" && params.found !== ""),
      formula,
    ).toBe(true);
    expect(String(diagnostics[0]?.params.found), formula).toContain(found);
  });

  test("comments may stand beside `/` and `*`", async () => {
    const commented = await build({
      [CONTROLLING]: withFormula("a /* geteilt */ / b /**/ * 2 // je Stück"),
    });
    expect(commented.workspace.diagnostics).toEqual([]);
    expect(elementOf(commented, "measure:m", "measure").formula).toEqual({
      operands: [{ measure: "measure:a" }, { measure: "measure:b" }, { number: "2" }],
      operators: ["/", "*"],
    });
  });

  test("the formula of a malformed statement is left out of the model", async () => {
    const malformed = await build({ [CONTROLLING]: withFormula("a +") });
    expect(elementOf(malformed, "measure:m", "measure")).not.toHaveProperty("formula");
  });

  test("outside a formula the operators stay unknown characters, as in spec 1.0", () => {
    expect(
      parse(`system erp "ERP" { owner (it)*2 }`).diagnostics.map(({ code, params }) => [
        code,
        params.found,
      ]),
    ).toEqual([
      [UNKNOWN_CHARACTER, "("],
      [UNKNOWN_CHARACTER, ")*"],
      [SYNTAX_ERROR, "2"],
    ]);
    // A hyphen still cuts an id: `it` of `it-ops` declares nothing.
    expect(parse(`system it-ops "IT" {}`).diagnostics.map(({ code }) => code)).toContain(
      UNKNOWN_CHARACTER,
    );
    // A formula ends at the next statement: an operator after it is outside again.
    const after = parse(withFormula("a / b\n    unit - ")).diagnostics;
    expect(after.map(({ code, params }) => [code, params.found])).toEqual([
      [UNKNOWN_CHARACTER, "-"],
      [SYNTAX_ERROR, "}"],
    ]);
    // A run of operators and other unknown characters stays one finding, as on main.
    const run = parse(`system a "A" { tags "x" } +%`).diagnostics.filter(
      ({ code }) => code === UNKNOWN_CHARACTER,
    );
    expect(run.map(({ params }) => params.found)).toEqual(["+%"]);
    const before = parse(`system a "A" { tags "x" } %-`).diagnostics.filter(
      ({ code }) => code === UNKNOWN_CHARACTER,
    );
    expect(before.map(({ params }) => params.found)).toEqual(["%-"]);
  });
});

describe("C4V-SYN-007: formula parentheses nest at most 32 levels deep", () => {
  const nested = (depth: number) => `${"(".repeat(depth)}a${")".repeat(depth)}`;

  test(`${MAX_PARENTHESIS_DEPTH} nested parentheses are valid`, () => {
    expect(MAX_PARENTHESIS_DEPTH).toBe(32);
    expect(parse(withFormula(nested(MAX_PARENTHESIS_DEPTH))).diagnostics).toEqual([]);
  });

  test("one more is one error at its opening parenthesis; the file is read up to it", () => {
    const text = withFormula(nested(MAX_PARENTHESIS_DEPTH + 1));
    const line = 4;
    const character = "    formula ".length + MAX_PARENTHESIS_DEPTH;
    expect(parse(text).diagnostics).toEqual([
      {
        code: PARENTHESES_TOO_DEEP,
        severity: "error",
        params: { max: "32" },
        source: {
          file: "test.c4v",
          range: { start: { line, character }, end: { line, character: character + 1 } },
        },
      },
    ]);
  });

  test("unclosed parentheses of separate formulas do not add up", () => {
    const nl = "\n";
    const measures = Array.from({ length: 40 }, (_, index) =>
      ["  measure m" + index + ' "M" {', "    formula (a + b", "  }"].join(nl),
    ).join(nl);
    const diagnostics = parse(
      ['department controlling "C" {', measures, '  measure last "Last"', "}", ""].join(nl),
    ).diagnostics;
    expect(diagnostics.some(({ code }) => code === PARENTHESES_TOO_DEEP)).toBe(false);
    expect(diagnostics.length).toBeGreaterThan(0);
  });

  test.each([250, 100_000])(
    "%i nested parentheses report the same one error, they do not overflow the stack",
    (depth) => {
      expect(parse(withFormula(nested(depth))).diagnostics.map(({ code }) => code)).toEqual([
        PARENTHESES_TOO_DEEP,
      ]);
    },
  );

  test("the depth counts open parentheses, not parentheses in a row or in strings and comments", () => {
    const flat = Array.from({ length: 200 }, () => "(a)").join(" + ");
    expect(parse(withFormula(flat)).diagnostics).toEqual([]);
    const commented = `// ${"(".repeat(100)}\n/* ${"(".repeat(100)} */\n${withFormula(nested(MAX_PARENTHESIS_DEPTH))}`;
    expect(parse(commented).diagnostics).toEqual([]);
  });

  test("a long chain of operands is one flat operation, whatever its length", async () => {
    const operands = 5_000;
    const chain = Array.from({ length: operands }, (_, index) => (index % 2 === 0 ? "a" : "b"));
    const long = await build({ [CONTROLLING]: withFormula(chain.join(" + ")) });
    expect(long.workspace.diagnostics).toEqual([]);
    const formula = elementOf(long, "measure:m", "measure").formula;
    expect(formula !== undefined && "operands" in formula && formula.operands).toHaveLength(
      operands,
    );
  });
});

describe("rename (invariant 3)", () => {
  const files = { [CONTROLLING]: KENNZAHLEN, [VERTRIEB]: VERKAUF };
  let linked: LinkedWorkspace;
  beforeAll(async () => {
    linked = await link(files);
  });

  test("renaming a measure rewrites every operand that names it, in every department", async () => {
    const result = await roundTrip(
      files,
      async (before) => {
        const edit = await renameDeclaration(before, "measure:nettoumsatz", "umsatz_netto");
        if (isRenameFailure(edit)) throw new Error(edit.reason);
        return edit;
      },
      { idempotent: false, linked },
    );
    expect(result.edit.renamedKeys).toEqual({ "measure:nettoumsatz": "measure:umsatz_netto" });
    const controlling = result.files[CONTROLLING] ?? "";
    expect(controlling).toContain('  measure umsatz_netto "Nettoumsatz"\n');
    expect(controlling).toContain("    formula offene_posten / umsatz_netto * 90\n");
    expect(controlling).toContain(
      "    formula (umsatz_netto - umsatz) / umsatz_netto * 100 + 0.5\n",
    );
    expect(controlling).toContain(
      "    formula umsatz_netto + umsatz * 2 - (offene_posten) / ((umsatz + 1))\n",
    );
    expect(controlling).not.toMatch(/\bnettoumsatz\b/);
    // The comment beside the formula is kept as written.
    expect(controlling).toContain("    // a comment beside the formula, /* and one inside */\n");
    expect(result.files[VERTRIEB]).toContain("    formula umsatz_netto * 1.19\n");
    expect(result.linked.diagnostics).toEqual([]);
  });
});
