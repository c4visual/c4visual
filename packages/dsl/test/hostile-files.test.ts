import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import {
  buildPartialModels,
  convertTextBlock,
  type Diagnostic,
  isSyntaxError,
  type LinkedWorkspace,
  NESTED_TOO_DEEP,
  SYNTAX_ERROR,
  UNKNOWN_CHARACTER,
  UNREADABLE_FILE,
} from "../src/index.js";
import { MAX_BLOCK_DEPTH, stringLiteral } from "../src/lexer.js";
import { MAX_SYNTAX_DIAGNOSTICS } from "../src/syntax-errors.js";
import { parse, services } from "./helpers.js";
import { link } from "./link-helpers.js";

// Files built to stop or slow down the compile: each gives diagnostics, never a thrown
// error, and the same ones in every runtime (none depends on the stack size).

/** `depth` capabilities, each in the one before: `c0 { c1 { … } }`, one per line. */
function nested(depth: number): string {
  const open = Array.from({ length: depth }, (_, level) => `capability c${level} "C${level}" {`);
  return `${open.join("\n")}\n${"}\n".repeat(depth)}`;
}

/** How many capabilities the tree holds along its one branch. */
function capabilityDepth(text: string): number {
  let node: { readonly children?: readonly unknown[] } | undefined = parse(text).ast
    .declarations[0] as { readonly children?: readonly unknown[] } | undefined;
  let depth = 0;
  while (node !== undefined) {
    depth++;
    node = node.children?.[0] as typeof node;
  }
  return depth;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("C4V-SYN-005: blocks nest at most 32 levels deep (spec §2)", () => {
  test(`${MAX_BLOCK_DEPTH} nested blocks are valid`, () => {
    expect(MAX_BLOCK_DEPTH).toBe(32);
    expect(parse(nested(MAX_BLOCK_DEPTH)).diagnostics).toEqual([]);
    expect(capabilityDepth(nested(MAX_BLOCK_DEPTH))).toBe(MAX_BLOCK_DEPTH);
  });

  test("one block more is one error at its opening brace; the file is read up to it", () => {
    const text = nested(MAX_BLOCK_DEPTH + 1);
    const line = MAX_BLOCK_DEPTH;
    const character = (text.split("\n")[line] ?? "").length - 1;
    expect(parse(text).diagnostics).toEqual([
      {
        code: NESTED_TOO_DEEP,
        severity: "error",
        params: { max: "32" },
        source: {
          file: "test.c4v",
          range: { start: { line, character }, end: { line, character: character + 1 } },
        },
      } satisfies Diagnostic,
    ]);
    // The capability whose block is one too deep is still declared, without its block.
    expect(capabilityDepth(text)).toBe(MAX_BLOCK_DEPTH + 1);
  });

  test.each([250, 1000, 100_000])(
    "%i nested blocks report the same one error, they do not overflow the stack",
    (depth) => {
      const diagnostics = parse(nested(depth)).diagnostics;
      expect(diagnostics.map(({ code, source }) => [code, source.range.start.line])).toEqual([
        [NESTED_TOO_DEEP, MAX_BLOCK_DEPTH],
      ]);
    },
  );

  test("the depth counts open blocks, not blocks in a row, and ignores braces in strings and comments", () => {
    const flat = Array.from({ length: 200 }, (_, index) => `capability c${index} "{{{" { }`);
    expect(parse(flat.join("\n")).diagnostics).toEqual([]);
    const commented = `/* ${"{ ".repeat(100)} */\n// ${"{ ".repeat(100)}\n${nested(MAX_BLOCK_DEPTH)}`;
    expect(parse(commented).diagnostics).toEqual([]);
  });

  test("errors before the block stay, the file after it is not read", () => {
    const text = `actor kunde {}\n${nested(MAX_BLOCK_DEPTH + 1)}actor zwei {}\n`;
    expect(
      parse(text).diagnostics.map(({ code, source }) => [code, source.range.start.line]),
    ).toEqual([
      [SYNTAX_ERROR, 0],
      [NESTED_TOO_DEEP, MAX_BLOCK_DEPTH + 1],
    ]);
  });

  test("it is a syntax error: planners and the rename leave the file alone", () => {
    expect(isSyntaxError(NESTED_TOO_DEEP)).toBe(true);
    expect(isSyntaxError(UNREADABLE_FILE)).toBe(true);
  });
});

describe("an unclosed block comment (spec §2)", () => {
  test("runs to the end of the file: one C4V-SYN-001 at its opening, what follows is comment", () => {
    const result = parse(`actor a "A"\n/* unclosed\nactor b "B"\n/* again`);
    expect(
      result.diagnostics.map(({ code, params, source }) => [code, params.found, source.range]),
    ).toEqual([
      [SYNTAX_ERROR, "/*", { start: { line: 1, character: 0 }, end: { line: 1, character: 2 } }],
    ]);
    expect(result.ast.declarations.map((declaration) => declaration.$cstNode?.text)).toEqual([
      `actor a "A"`,
    ]);
  });

  test.each(["/*", "/*/", "/* *", 'actor a "A" /*'])("%s is unclosed", (text) => {
    expect(parse(text).diagnostics.map(({ code, params }) => [code, params.found])).toEqual([
      [SYNTAX_ERROR, "/*"],
    ]);
  });

  test.each(["/**/", "/***/", "/* a */ /* b */", "/* /* */"])("%s is closed", (text) => {
    expect(parse(text).diagnostics).toEqual([]);
  });

  test("a file of 80,000 unclosed comments is one comment and one error, read once", () => {
    // 240 KB: every `/*` searched to the end of the file before (quadratic, 7 s).
    const text = "/* ".repeat(80_000);
    const lexed = services.parser.Lexer.tokenize(text);
    expect(lexed.hidden).toHaveLength(1);
    expect(lexed.hidden[0]?.image).toHaveLength(text.length);
    expect(parse(text).diagnostics).toHaveLength(1);
  });
});

describe(`a file reports at most ${MAX_SYNTAX_DIAGNOSTICS} syntax errors (spec §15)`, () => {
  test("the first ones by position, lexer and parser errors together", () => {
    // Each line: an unknown character (lexer) and a declaration without a name (parser).
    const text = "§ actor\n".repeat(1000);
    const diagnostics = parse(text).diagnostics;
    expect(diagnostics).toHaveLength(MAX_SYNTAX_DIAGNOSTICS);
    const positions = diagnostics.map(({ source }) => source.range.start);
    expect(positions).toEqual(
      [...positions].sort((a, b) => a.line - b.line || a.character - b.character),
    );
    // Both kinds are among them, from the first lines of the file only.
    expect(new Set(diagnostics.map(({ code }) => code))).toEqual(
      new Set([SYNTAX_ERROR, UNKNOWN_CHARACTER]),
    );
    expect(Math.max(...positions.map(({ line }) => line))).toBeLessThan(MAX_SYNTAX_DIAGNOSTICS);
  });

  test("a file below the limit reports every error", () => {
    expect(parse("§\n".repeat(MAX_SYNTAX_DIAGNOSTICS)).diagnostics).toHaveLength(
      MAX_SYNTAX_DIAGNOSTICS,
    );
  });
});

describe("C4V-SYN-006: a parse that runs out of stack is a diagnostic, not a thrown error", () => {
  const unreadable: Diagnostic = {
    code: UNREADABLE_FILE,
    severity: "error",
    params: {},
    source: {
      file: "test.c4v",
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
    },
  };

  test("the file counts as empty, with one error at its start", () => {
    vi.spyOn(services.parser.Lexer, "tokenize").mockImplementationOnce(() => {
      throw new RangeError("Maximum call stack size exceeded");
    });
    const result = parse(`actor a "A"`);
    expect(result.diagnostics).toEqual([unreadable]);
    expect(result.ast.declarations).toEqual([]);
    // The next parse is a normal one.
    expect(parse(`actor a "A"`).diagnostics).toEqual([]);
    expect(parse(`actor a "A"`).ast.declarations).toHaveLength(1);
  });

  test("SpiderMonkey's InternalError counts too; any other error is still thrown", () => {
    const tokenize = vi.spyOn(services.parser.Lexer, "tokenize");
    tokenize.mockImplementationOnce(() => {
      throw Object.assign(new Error("too much recursion"), { name: "InternalError" });
    });
    expect(parse(`actor a "A"`).diagnostics).toEqual([unreadable]);
    tokenize.mockImplementationOnce(() => {
      throw new TypeError("a bug");
    });
    expect(() => parse(`actor a "A"`)).toThrow(TypeError);
    expect(parse(`actor a "A"`).diagnostics).toEqual([]);
  });

  test("a string literal of 8 million characters is read, in every runtime", () => {
    // The grammar's regular expression ran out of stack on it in V8 (C4V-SYN-006); the lexer
    // scans a literal instead (`stringLiteral`).
    const name = `${"x".repeat(4_000_000)}\\"${"y".repeat(4_000_000)}`;
    const result = parse(`actor a "${name}"`);
    expect(result.diagnostics).toEqual([]);
    expect(result.ast.declarations[0]).toMatchObject({ name: "a" });
    expect((result.ast.declarations[0] as { displayName?: string }).displayName).toHaveLength(
      8_000_001,
    );
  });
});

describe("a string literal is scanned as the grammar's STRING matches it", () => {
  /** The grammar's terminal (`c4visual.langium`), sticky so it matches at an offset only. */
  const GRAMMAR = /"(\\.|[^"\\\r\n])*"/y;

  function byGrammar(text: string, offset: number): string | null {
    GRAMMAR.lastIndex = offset;
    return GRAMMAR.exec(text)?.[0] ?? null;
  }

  const samples = [
    `"plain"`,
    `""`,
    `"a \\" b"`,
    `"ends in a backslash\\\\"`,
    `"escaped \\n and \\t"`,
    `"unclosed`,
    `"raw\nline feed"`,
    `"raw\rcarriage return"`,
    `"backslash before a line feed\\\n"`,
    `"backslash at the end\\`,
    `"line separator ${String.fromCharCode(0x2028)} inside"`,
    `"backslash before a line separator \\${String.fromCharCode(0x2028)}"`,
    `"backslash before a paragraph separator \\${String.fromCharCode(0x2029)}"`,
    `"two" "literals"`,
    `x "not at the offset"`,
    `"""text block"""`,
    `"emoji 😀 and \\😀"`,
  ];

  test.each(samples)("%j", (text) => {
    expect(stringLiteral(text, 0)?.[0] ?? null).toBe(byGrammar(text, 0));
  });
});

describe("string literals in a file", () => {
  test("unchanged: values, escapes, an unclosed literal and a raw line break", () => {
    const at = (text: string) =>
      parse(text).diagnostics.map(({ code, source }) => `${code} ${source.range.start.character}`);
    expect(parse(`actor a "A \\"B\\""`).ast.declarations[0]).toMatchObject({
      displayName: `A "B"`,
    });
    expect(at(`actor a "A`)).toEqual([`${SYNTAX_ERROR} 8`, `${SYNTAX_ERROR} 9`]);
    expect(at(`actor a "A\nB"`).slice(0, 2)).toEqual([`${SYNTAX_ERROR} 8`, `${SYNTAX_ERROR} 9`]);
    expect(at(`actor a "A\\`)).toEqual([
      `${SYNTAX_ERROR} 8`,
      `${SYNTAX_ERROR} 9`,
      `${UNKNOWN_CHARACTER} 10`,
    ]);
  });
});

describe("a text block of 150,000 lines", () => {
  const lines = 150_000;
  const body = "  x\n".repeat(lines);

  test("converts: the indentation is found in a loop, not by spreading the lines", () => {
    const converted = convertTextBlock(`"""\n${body}  """`);
    expect(converted).toHaveLength(lines * 2 - 1);
    expect(converted.startsWith("x\nx\n")).toBe(true);
  });

  test("parses without a diagnostic", () => {
    expect(parse(`actor a "A" { description """\n${body}  """ }`).diagnostics).toEqual([]);
  });
});

describe("many declarations beside many lexer and parser errors", () => {
  // `recoveredNames` looks each identifier up in the file's errors once (sets, a binary search),
  // not by a scan of every error per identifier.
  const COUNT = 500;
  const lines = Array.from(
    { length: COUNT },
    (_, index) => `actor a${index} "A" §\nactor 2b${index} "B"\nactor c${index}§x "C"`,
  );
  let linked: LinkedWorkspace;
  beforeAll(async () => {
    linked = await link({ "catalog/actors.c4v": lines.join("\n") });
  });

  test("ids beside an unknown character that ends them stay; recovered ids are left out", () => {
    const keys = buildPartialModels(linked).flatMap((model) =>
      model.elements.map((element) => element.key),
    );
    expect(keys).toHaveLength(COUNT);
    expect(keys.slice(0, 2)).toEqual(["element:a0", "element:a1"]);
    expect(linked.diagnostics).toHaveLength(MAX_SYNTAX_DIAGNOSTICS);
  });
});
