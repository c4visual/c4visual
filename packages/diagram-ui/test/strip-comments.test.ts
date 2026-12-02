// The comment scanner the source checks share: the raw-colour checks of this
// package and apps/web and the severity check skip comments with it. A `/*` or `//` inside a
// string, a template or a regular expression starts no comment, so it hides no code.
import { describe, expect, test } from "vitest";
import { rawColours } from "./raw-colours";
import { stripComments } from "./strip-comments";

describe("stripComments", () => {
  test("blanks comments in place: offsets and line numbers stay", () => {
    const source = "const a = 1; /* one\ntwo */ const b = 2; // three\nconst c = 3;";
    const code = stripComments(source, "script");
    expect(code).toHaveLength(source.length);
    expect(code.split("\n")).toEqual([
      "const a = 1;       ",
      "       const b = 2;         ",
      "const c = 3;",
    ]);
    expect(stripComments("/* #fff */ .a { color: var(--c4v-text); }", "css")).toBe(
      "           .a { color: var(--c4v-text); }",
    );
  });

  test("a /* in a regular expression or a string starts no comment", () => {
    for (const code of [
      'const slash = /[/*]/; const icon = "data-severity-icon"; /* */',
      'const text = "a/*b"; const icon = "data-severity-icon"; /* */',
      "const text = 'a/*b'; const icon = `data-severity-icon`; /* */",
      `const tpl = \`a/*\${"b"}\`; const icon = "data-severity-icon"; /* */`,
    ]) {
      expect(stripComments(code, "script"), code).toContain("icon = ");
      expect(stripComments(code, "script"), code).toContain("data-severity-icon");
    }
    const css = '.a { content: "/*"; color: var(--c4v-text); } /* the end */';
    expect(stripComments(css, "css")).toContain("color: var(--c4v-text);");
  });

  test("a // in a string after a space keeps the rest of the line", () => {
    const code = 'const note = "see //x #fff"; const icon = "data-severity-icon";';
    expect(stripComments(code, "script")).toBe(code);
    // In CSS, `//` is no comment at all (a URL).
    const css = '.a { background: url("//cdn/x.svg"); color: var(--c4v-text); }';
    expect(stripComments(css, "css")).toBe(css);
  });
});

describe("the raw-colour check reads past strings and regular expressions", () => {
  test("a colour after a /* in a regex or a string is still caught", () => {
    const script = [
      'const slash = /[/*]/; const fill = "#123456";',
      'const text = "a/*b"; const stroke = "#abcdef";',
      "/* a real comment: #fedcba */ const ink = '#000';",
    ].join("\n");
    expect(rawColours(script, "x.tsx")).toEqual(["#123456", "#abcdef", "#000"]);
  });

  test("a // in a string after a space hides no colour", () => {
    expect(rawColours('const note = "see //x #fff";', "x.tsx")).toEqual(["#fff"]);
    expect(rawColours('const note = "see //x"; const fill = "#fff"; // #000', "x.tsx")).toEqual([
      "#fff",
    ]);
    expect(rawColours('<path stroke="black" d="M0 0" /> // "white"', "x.tsx")).toEqual(["black"]);
  });
});
