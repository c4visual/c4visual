// The pictures a document's text names (ADR-0049 §6).
import { describe, expect, test } from "vitest";
import { picturesOf, replacePictures } from "../src";

const A = "a".repeat(64);
const B = "0123456789abcdef".repeat(4);
const mark = (text: string) => replacePictures(text, ({ alt, hash }) => `<${alt}|${hash[0]}>`);

describe("replacePictures", () => {
  test("replaces a picture and keeps everything else as written", () => {
    expect(mark(`# T\r\n\r\nText ![Maske](picture:${A}) weiter\n\n- ![](picture:${B})\n`)).toBe(
      "# T\r\n\r\nText <Maske|a> weiter\n\n- <|0>\n",
    );
  });

  test("reads escapes, brackets, a title, angle brackets, upper case and a line break", () => {
    expect(mark(`![a \\] b [c] d](picture:${A} "Titel (1)")`)).toBe("<a \\] b [c] d|a>");
    expect(mark(`![x](<picture:${B.toUpperCase()}>)`)).toBe("<x|0>");
    expect(mark(`![zwei\nZeilen](picture:${A})`)).toBe("<zwei\nZeilen|a>");
    const titles: string[] = [];
    replacePictures(`![x](picture:${A} 'T')`, ({ title }) => {
      titles.push(title);
      return "";
    });
    expect(titles).toEqual([" 'T'"]);
  });

  test("leaves what is no picture: code, another source, a short hash, an escape", () => {
    for (const text of [
      `\`![x](picture:${A})\``,
      `\`\`a \` ![x](picture:${A})\`\``,
      `\`\`\`\n![x](picture:${A})\n\`\`\`\n`,
      `~~~ md\n![x](picture:${A})\n\`\`\`\n`,
      `![x](https://example.org/${A}.png)`,
      `![x](picture:${A.slice(1)})`,
      `\\![x](picture:${A.slice(1)}0) \\\\`,
      `![x\n\ny](picture:${A})`,
      `a\n\n    ![x](picture:${A})\n`,
      `# a\n\t![x](picture:${A})\n`,
    ])
      expect(mark(text), text).toBe(text);
  });

  test("goes on after code, and a lone backtick opens none", () => {
    expect(mark(`\`\`\`\ncode\n\`\`\`\n![x](picture:${A})`)).toBe("```\ncode\n```\n<x|a>");
    expect(mark(`a \` b ![x](picture:${A}) \`\` c`)).toBe("a ` b <x|a> `` c");
    expect(mark(`\`\`\` x \`\`\` ![x](picture:${A})`)).toBe("``` x ``` <x|a>");
    expect(mark(`\`c\` ![x](picture:${A}) \`d\``)).toBe("`c` <x|a> `d`");
  });

  test("a heading's underline and a line across the page end what a backtick opened", () => {
    for (const rule of ["===", "---", "***", "_ _ _"])
      expect(mark(`a \` b\n${rule}\n![x](Picture:${A}) \``), rule).toBe(
        `a \` b\n${rule}\n<x|a> \``,
      );
    // In a paragraph an indented line is text; behind a line with `|` it counts as one.
    expect(mark(`a\n    ![x](picture:${A})`)).toBe("a\n    <x|a>");
    expect(mark(`| a |\n|---|\n    ![x](picture:${A})`)).toBe("| a |\n|---|\n    <x|a>");
  });

  test("reads an alternative text with brackets in brackets and in code", () => {
    expect(mark(`![a [b [c]]](picture:${A})`)).toBe("<a [b [c]]|a>");
    expect(mark(`![Feld \`]\`](picture:${A})`)).toBe("<Feld `]`|a>");
    expect(mark(`[![x](picture:${A})](https://example.org)`)).toBe("[<x|a>](https://example.org)");
    // The outer one is the picture, the inner one part of its text.
    expect(mark(`![a ![b](picture:${B})](picture:${A})`)).toBe(`<a ![b](picture:${B})|a>`);
    expect(mark(`![a [b](picture:${A})`)).toBe(`![a [b](picture:${A})`);
  });

  test("a code block in a list or a quote ends with it, and hides nothing after it", () => {
    const picture = `![x](picture:${A})`;
    for (const block of [
      "1. ```sql\n   select 1\n   ```\n2. Maske:\n\n",
      "- ```\n  code\n\n",
      "- a\n\n  ```\n  code\n\n",
      "- a\n  - ~~~\n    code\n- ",
      "> ```\n> code\n\n",
      "> - ```\n>   code\n> \n> ",
      "> ```\n> code\n",
      "- \n~~~\ncode\n~~~\n",
      "- ```\n  code\n\n> Zitat\n\n",
      "```\n> ```\ncode\n```\n",
      "- a\n\n  ```\n  code\n  ```\n\n  ",
    ]) {
      expect(mark(block + picture), block).toBe(`${block}<x|a>`);
      // Inside the block it is code.
      expect(mark(block.replace(/code|select 1/, picture)), block).toBe(
        block.replace(/code|select 1/, picture),
      );
    }
  });

  test("counts tabs and deep indentation as CommonMark does", () => {
    const picture = `![x](picture:${A})`;
    for (const before of [
      "1. ```sql\n\tselect 1\n\t```\n\n",
      "1. Text\n   ```\n\tcode\n   ```\n2. ",
      "-\t```\n\tcode\n\t```\n-\t",
      "- a\n\t- ```\n\t\tcode\n\t\t```\n\t- ",
      ">\t- ```\n>\t  code\n>\t  ```\n>\n> ",
      // A fence four columns further in neither closes a block nor opens one.
      "```\n    ```\n```\n\n",
      "Text\n\n    ```\n\n",
      "-   a\n\n    ```\n    code\n    ```\n\n",
    ])
      expect(mark(before + picture), before).toBe(`${before}<x|a>`);
    const inside = `\`\`\`\n    \`\`\`\n${picture}\n\`\`\`\n`;
    expect(mark(inside)).toBe(inside);
  });

  test("a lone backtick reaches no further than its list item, heading, table cell or quote", () => {
    const picture = `![x](picture:${A})`;
    for (const [before, after] of [
      ["- Taste ` drücken\n- ", "\n- Taste ` nochmals"],
      ["1. Taste ` drücken\n2. ", "\n3. Taste ` nochmals"],
      ["| Taste ` | b |\n|---|---|\n| ", " | c |\n| Taste ` | d |"],
      ["| Taste ` | ", " | Taste ` |"],
      ["a ` | b\n--|--\n", " | c\nd ` | e"],
      ["# Taste `\n", "\n## Taste `"],
      ["> Taste `\n\n", "\n\n> Taste `"],
    ])
      expect(mark(before + picture + after), before).toBe(`${before}<x|a>${after}`);
    // In one paragraph the two do belong together, across a line break as well.
    expect(mark(`a \`\n${picture}\nb \``)).toBe(`a \`\n${picture}\nb \``);
  });

  test("stays fast on a text made to be slow", () => {
    const runs = Array.from({ length: 2000 }, (_, n) => "`".repeat(n + 1)).join(" ");
    const text = `picture: ${runs} ${"![".repeat(300_000)} ${"![x](picture:".repeat(100_000)}`;
    // Quadratic work on it would run into the test's own time limit.
    expect(mark(text)).toBe(text);
  });

  test("takes any number of list items on one line, and stays fast on the lines that follow", () => {
    const before = `${"- ".repeat(170_000)}x\n${"y\n".repeat(300_000)}\n`;
    expect(mark(`${before}![x](picture:${A})`) === `${before}<x|a>`).toBe(true);
  });
});

test("picturesOf names each picture once, in the order of the text", () => {
  expect(picturesOf(`![x](picture:${B}) ![y](picture:${A})\n\n![z](picture:${B})`)).toEqual([B, A]);
  expect(picturesOf("Text")).toEqual([]);
});
