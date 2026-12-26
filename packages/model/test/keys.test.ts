import {
  compareElementKeys,
  compareStrings,
  type DataKey,
  type ElementKey,
  elementKey,
  isElementKey,
  isNamespace,
  type LandscapeKey,
  NAMESPACES,
  type ParsedElementKey,
  parseElementKey,
} from "@c4visual/model";
import { describe, expect, expectTypeOf, test } from "vitest";

describe("elementKey", () => {
  test("builds keys of every namespace from spec §4", () => {
    expect(elementKey("org", "einkauf")).toBe("org:einkauf");
    expect(elementKey("element", "erp")).toBe("element:erp");
    expect(elementKey("data", "material")).toBe("data:material");
    expect(elementKey("interface", "erp_mes_fa")).toBe("interface:erp_mes_fa");
    expect(elementKey("capability", "beschaffung")).toBe("capability:beschaffung");
    expect(elementKey("process", "o2c")).toBe("process:o2c");
    expect(elementKey("role", "vertrieb", "innendienst")).toBe("role:vertrieb.innendienst");
  });

  test("joins segments and dot paths alike", () => {
    expect(elementKey("element", "erp", "pps")).toBe("element:erp.pps");
    expect(elementKey("element", "erp.pps")).toBe("element:erp.pps");
    expect(elementKey("element", "erp.app", "api")).toBe("element:erp.app.api");
    expect(elementKey("data", "einkauf", "lieferant_alt.basis")).toBe(
      "data:einkauf.lieferant_alt.basis",
    );
  });

  test("accepts every identifier the DSL accepts", () => {
    expect(elementKey("element", "_x")).toBe("element:_x");
    expect(elementKey("element", "ERP2")).toBe("element:ERP2");
    expect(elementKey("element", "a_1.B_2")).toBe("element:a_1.B_2");
  });

  test.each([
    ["empty path", [""]],
    ["empty segment", ["erp", ""]],
    ["leading dot", [".erp"]],
    ["trailing dot", ["erp."]],
    ["double dot", ["erp..pps"]],
    ["leading digit", ["1erp"]],
    ["hyphen", ["erp-mes"]],
    ["space", ["erp pps"]],
    ["umlaut", ["stückliste"]],
    ["colon", ["erp:pps"]],
    ["slash", ["erp/pps"]],
  ])("rejects an invalid path: %s", (_, path) => {
    expect(() => elementKey("element", ...(path as [string, ...string[]]))).toThrow(RangeError);
  });

  test("rejects an unknown namespace", () => {
    expect(() => elementKey("system" as "element", "erp")).toThrow(RangeError);
  });

  test("is typed by namespace", () => {
    expectTypeOf(elementKey("data", "material")).toEqualTypeOf<DataKey>();
    expectTypeOf(elementKey("element", "erp")).toEqualTypeOf<LandscapeKey>();
  });
});

describe("parseElementKey", () => {
  test("splits namespace, path and segments", () => {
    expect(parseElementKey("element:erp.app.api")).toEqual({
      namespace: "element",
      path: "erp.app.api",
      segments: ["erp", "app", "api"],
    });
    expect(parseElementKey("role:vertrieb.innendienst")).toEqual({
      namespace: "role",
      path: "vertrieb.innendienst",
      segments: ["vertrieb", "innendienst"],
    });
    expect(parseElementKey("capability:beschaffung")?.segments).toEqual(["beschaffung"]);
  });

  test("round-trips with elementKey", () => {
    for (const namespace of NAMESPACES) {
      const key = elementKey(namespace, "a.b_c.D9");
      const [first = "", ...rest] = parseElementKey(key)?.segments ?? [];
      expect(elementKey(namespace, first, ...rest)).toBe(key);
    }
  });

  test.each([
    "",
    "erp",
    ":erp",
    "element:",
    "element:.erp",
    "element:erp.",
    "element:erp..pps",
    "element:erp:pps",
    "element:1erp",
    "element:stückliste",
    "element: erp",
    "element:erp ",
    "Element:erp",
    "system:erp",
    "data:material/dispo",
  ])("returns undefined for invalid input %j", (value) => {
    expect(parseElementKey(value)).toBeUndefined();
  });

  test("keeps the namespace type of a typed key", () => {
    const key: DataKey = "data:material.dispo";
    expectTypeOf(parseElementKey(key)).toEqualTypeOf<ParsedElementKey<"data"> | undefined>();
    expectTypeOf(parseElementKey("x" as string)).toEqualTypeOf<ParsedElementKey | undefined>();
  });
});

describe("isElementKey", () => {
  test("accepts valid keys, optionally of one namespace", () => {
    expect(isElementKey("element:erp.pps")).toBe(true);
    expect(isElementKey("element:erp.pps", "element")).toBe(true);
    expect(isElementKey("element:erp.pps", "data")).toBe(false);
  });

  test("rejects non-strings and malformed keys", () => {
    for (const value of [undefined, null, 42, {}, ["element:erp"], "erp", "element:", "x:y"]) {
      expect(isElementKey(value)).toBe(false);
    }
  });

  test("narrows unknown input", () => {
    const value: unknown = "data:material";
    if (isElementKey(value, "data")) expectTypeOf(value).toEqualTypeOf<DataKey>();
    if (isElementKey(value)) expectTypeOf(value).toEqualTypeOf<ElementKey>();
  });
});

test("isNamespace knows exactly the namespaces of spec §4", () => {
  expect([...NAMESPACES].sort()).toEqual([
    "capability",
    "data",
    "document",
    "element",
    "field",
    "interface",
    "measure",
    "org",
    "process",
    "report",
    "role",
    "schema",
    "stage",
    "valueStream",
  ]);
  expect(NAMESPACES.every(isNamespace)).toBe(true);
  expect(isNamespace("system")).toBe(false);
  expect(isNamespace("")).toBe(false);
});

describe("compareElementKeys", () => {
  const sorted: ElementKey[] = [
    "capability:beschaffung",
    "data:material",
    "data:material.dispo",
    "element:erp",
    "element:erp.app",
    "element:erp.app.api",
    "element:erp.pps",
    "element:erp0",
    "element:erpA",
    "element:erp_mes",
    "element:erpa",
    "interface:erp_mes_fa",
    "org:einkauf",
    "process:o2c",
    "role:vertrieb.innendienst",
  ];

  test("orders by namespace, then path segment by segment, parents first", () => {
    expect([...sorted].reverse().sort(compareElementKeys)).toEqual(sorted);
  });

  test("gives the same order for any input order", () => {
    const shuffled = [
      ...sorted.filter((_, i) => i % 2 === 1),
      ...sorted.filter((_, i) => i % 2 === 0),
    ];
    expect(shuffled.sort(compareElementKeys)).toEqual(sorted);
  });

  test("is case-sensitive and locale-independent", () => {
    // localeCompare would put "erpa" next to "erpA"; code-unit order puts uppercase first.
    expect(compareElementKeys("element:erpA", "element:erpa")).toBeLessThan(0);
    expect(compareElementKeys("element:erp", "element:erp")).toBe(0);
    expect(compareElementKeys("element:erp.pps", "element:erp")).toBeGreaterThan(0);
  });
});

test("compareStrings orders by code units, never by locale", () => {
  // localeCompare would give a, ä, B, z, Z.
  expect(["ä", "z", "a", "Z", "", "B", "a.b", "a"].sort(compareStrings)).toEqual([
    "",
    "B",
    "Z",
    "a",
    "a",
    "a.b",
    "z",
    "ä",
  ]);
  expect(compareStrings("a", "a")).toBe(0);
  expect(compareStrings("a", "b")).toBe(-1);
  expect(compareStrings("b", "a")).toBe(1);
});
