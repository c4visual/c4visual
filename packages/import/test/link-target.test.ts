import { describe, expect, test } from "vitest";
import { linkTarget, MAX_LINK_LENGTH, withoutSignIn } from "../src/link-target";

// Where a link of a foreign file leads, for every reader. `word.test.ts` has it with real Word files.

const target = (address: string) => {
  const found = linkTarget(address);
  if (found === undefined) throw new Error(`no address: ${address}`);
  return found;
};

describe("linkTarget", () => {
  test.each([
    ["https://example.com/a?b=1#c", "https://example.com/a?b=1#c", false],
    [" https://example.com/a (b)|c ", "https://example.com/a%20%28b%29%7Cc", false],
    ["https://erika:geheim@example.com:8443/x", "https://example.com:8443/x", true],
    ["https://erika@example.com/x", "https://example.com/x", true],
    ["https://:geheim@example.com/", "https://example.com/", true],
    ["mailto:erika@example.com", "mailto:erika@example.com", false],
    ["https://example.com/@erika?an=a:b@c", "https://example.com/@erika?an=a:b@c", false],
    ["https://[::1]:80/x", "https://[::1]:80/x", false],
    ["https://bücher.example/", "https://xn--bcher-kva.example/", false],
  ])("%s", (address, clean, hadSignIn) => {
    expect(target(address)).toMatchObject({ address: clean, hadSignIn });
  });

  test.each([
    "file:///C:/x",
    "javascript:alert(1)",
    "seite.html",
    "",
    `https://example.com/${"x".repeat(MAX_LINK_LENGTH)}`,
  ])("no address to be opened: %.40s", (address) => {
    expect(linkTarget(address)).toBeUndefined();
  });
});

describe("withoutSignIn", () => {
  const link = target("https://erika:geh%40eim@example.com/x");
  const text = (...parts: string[]) =>
    withoutSignIn(
      parts.map((part, at) => ({ text: part, at })),
      link,
    );

  test("over several parts, which keep what else they have", () => {
    expect(text("https://eri", "ka:geh", "%40eim@", "example.com/x")).toEqual([
      { text: "https://", at: 0 },
      { text: "example.com/x", at: 3 },
    ]);
    expect(text("erika:geh@eim@example.com")).toEqual([{ text: "example.com", at: 0 }]);
  });

  test("something is always left to be seen, and any other text stays", () => {
    expect(text("erika:geh@eim@")).toEqual([{ text: "https://example.com/x", at: 0 }]);
    expect(text("Portal ", "erika@example.com")).toEqual([
      { text: "Portal ", at: 0 },
      { text: "erika@example.com", at: 1 },
    ]);
  });

  test("a user name alone is no secret", () => {
    const name = target("https://erika@example.com/");
    expect(withoutSignIn([{ text: "erika@example.com" }], name)).toEqual([
      { text: "erika@example.com" },
    ]);
  });
});
