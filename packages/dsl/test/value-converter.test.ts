import { describe, expect, test } from "vitest";
import { convertString, convertTextBlock } from "../src/index.js";

describe("convertString", () => {
  test.each([
    ['""', ""],
    ['"Werk B"', "Werk B"],
    [String.raw`"a\"b"`, 'a"b'],
    [String.raw`"a\\b"`, "a\\b"],
    [String.raw`"a\nb"`, "a\nb"],
    [String.raw`"\\n"`, "\\n"],
    // Other escapes are not defined (spec §2) and stay as written.
    [String.raw`"C:\temp\x"`, "C:\\temp\\x"],
  ])("%s", (input, expected) => {
    expect(convertString(input)).toBe(expected);
  });
});

describe("convertTextBlock", () => {
  test.each([
    ["delimiters on their own lines", '"""\n    a\n    b\n    """', "a\nb"],
    ["closing delimiter after the text", '"""\n    a\n    b"""', "a\nb"],
    ["relative indentation is kept", '"""\n  a\n    b\n  """', "a\n  b"],
    ["closing delimiter sets the indentation", '"""\n    a\n  """', "  a"],
    ["blank lines in between", '"""\n    a\n\n    b\n    """', "a\n\nb"],
    ["trailing whitespace is dropped", '"""\n  a  \n  """', "a"],
    ["text on the opening line", '"""Kurz\n    und lang\n    """', "Kurz\nund lang"],
    ["single line", '"""Kurz"""', "Kurz"],
    ["empty", '""""""', ""],
    ["only a line break", '"""\n"""', ""],
    ["Windows line breaks", '"""\r\n    a\r\n    b\r\n    """', "a\nb"],
    ["quotes inside", '"""\n  "zitiert" und ""doppelt""\n  """', '"zitiert" und ""doppelt""'],
  ])("%s", (_name, input, expected) => {
    expect(convertTextBlock(input)).toBe(expected);
  });
});
