import { describe, expect, test } from "vitest";
import { build, elementOf } from "./build-helpers.js";
import { link, linkClean, only } from "./link-helpers.js";

// C4V-VAL-001 (spec §2, §15): a value outside a closed value set (asset `kind`, process
// `category`, interface `trigger`) or a `level` outside 0-4 is an error at the value, targeting
// its element, with the closest allowed value as `suggestion` when one is close.

const ORG = `company muster "Muster GmbH" { }`;

const KINDS = ["machine", "plc", "hmi", "scada", "terminal", "gateway", "sensor", "robot", "agv"];
const ASSET_KINDS = [...KINDS, "other"];
const LEVELS = ["0", "1", "2", "3", "4"];

/** The C4V-VAL-001 findings of `catalog/x.c4v` holding `text`. */
async function findings(text: string): Promise<unknown[]> {
  return only(await link({ "catalog/org.c4v": ORG, "catalog/x.c4v": text }), "C4V-VAL-001");
}

describe("C4V-VAL-001: asset kind", () => {
  test("every asset kind links cleanly", async () => {
    await linkClean({
      "catalog/x.c4v": ASSET_KINDS.map((kind) => `asset a_${kind} "A" { kind ${kind} }`).join("\n"),
    });
  });

  test("an unknown kind is reported at the value, with a suggestion when one is close", async () => {
    expect(await findings(`asset sps "SPS" {\n  kind plcc\n}`)).toEqual([
      {
        code: "C4V-VAL-001",
        params: { value: "plcc", keyword: "kind", expected: ASSET_KINDS, suggestion: "plc" },
        at: "catalog/x.c4v:1:7",
        target: "element:sps",
      },
    ]);
    expect(await findings(`asset sps "SPS" { kind teleporter }`)).toEqual([
      {
        code: "C4V-VAL-001",
        params: { value: "teleporter", keyword: "kind", expected: ASSET_KINDS },
        at: "catalog/x.c4v:0:23",
        target: "element:sps",
      },
    ]);
  });

  test("the error has the value's range and severity error", async () => {
    const workspace = await link({ "catalog/x.c4v": `asset sps "SPS" { kind Robot }` });
    const [finding] = workspace.diagnostics.filter((d) => d.code === "C4V-VAL-001");
    expect(finding?.severity).toBe("error");
    expect(finding?.source.range).toEqual({
      start: { line: 0, character: 23 },
      end: { line: 0, character: 28 },
    });
    expect(finding?.params.suggestion).toBe("robot");
  });

  test.each([
    ["PLC", "plc"],
    ["SCADA", "scada"],
    ["HMI", "hmi"],
  ])("a kind written in capitals (%s) suggests %s", async (value, suggestion) => {
    expect(await findings(`asset a "A" { kind ${value} }`)).toEqual([
      {
        code: "C4V-VAL-001",
        params: { value, keyword: "kind", expected: ASSET_KINDS, suggestion },
        at: "catalog/x.c4v:0:19",
        target: "element:a",
      },
    ]);
  });
});

describe("C4V-VAL-001: process category", () => {
  const process = (category: string) => `
    department it "IT" {
      process p "P" { category ${category} }
    }`;

  test("core, support and management link cleanly", async () => {
    for (const category of ["core", "support", "management"]) {
      await linkClean({ "catalog/org.c4v": ORG, "departments/it/it.c4v": process(category) });
    }
  });

  test("an unknown category is reported, with a suggestion when one is close", async () => {
    const report = async (category: string) =>
      only(
        await link({ "catalog/org.c4v": ORG, "departments/it/it.c4v": process(category) }),
        "C4V-VAL-001",
      );
    const expected = ["core", "support", "management"];
    expect(await report("suport")).toEqual([
      {
        code: "C4V-VAL-001",
        params: { value: "suport", keyword: "category", expected, suggestion: "support" },
        at: "departments/it/it.c4v:2:31",
        target: "process:p",
      },
    ]);
    expect(await report("kern")).toEqual([
      {
        code: "C4V-VAL-001",
        params: { value: "kern", keyword: "category", expected },
        at: "departments/it/it.c4v:2:31",
        target: "process:p",
      },
    ]);
  });

  test("a system category is an open set and stays unchecked", async () => {
    expect(await findings(`system x "X" { category scda owner it }`)).toEqual([]);
  });
});

describe("C4V-VAL-001: interface trigger", () => {
  const systems = `system a "A" { external }\nsystem b "B" { external }\n`;
  const iface = (trigger: string) => `${systems}interface a_b a -> b "AB" { trigger ${trigger} }`;
  const expected = ["event", "manual", "ondemand", "schedule"];

  test("event, manual, ondemand and schedule with its text are valid", async () => {
    for (const trigger of ["event", "manual", "ondemand", 'schedule "alle 15 Minuten"']) {
      expect(await findings(iface(trigger)), trigger).toEqual([]);
    }
  });

  test("an unknown trigger is reported, with a suggestion when one is close", async () => {
    expect(await findings(iface("evnt"))).toEqual([
      {
        code: "C4V-VAL-001",
        params: { value: "evnt", keyword: "trigger", expected, suggestion: "event" },
        at: "catalog/x.c4v:2:36",
        target: "interface:a_b",
      },
    ]);
    expect(await findings(iface("taeglich"))).toEqual([
      {
        code: "C4V-VAL-001",
        params: { value: "taeglich", keyword: "trigger", expected },
        at: "catalog/x.c4v:2:36",
        target: "interface:a_b",
      },
    ]);
  });

  test('a trigger close to schedule suggests the written form schedule "…"', async () => {
    expect(await findings(iface("schedul"))).toEqual([
      {
        code: "C4V-VAL-001",
        params: { value: "schedul", keyword: "trigger", expected, suggestion: 'schedule "…"' },
        at: "catalog/x.c4v:2:36",
        target: "interface:a_b",
      },
    ]);
  });

  test("a trigger written in capitals suggests its lower-case value", async () => {
    expect(await findings(iface("EVENT"))).toEqual([
      {
        code: "C4V-VAL-001",
        params: { value: "EVENT", keyword: "trigger", expected, suggestion: "event" },
        at: "catalog/x.c4v:2:36",
        target: "interface:a_b",
      },
    ]);
  });
});

describe("C4V-VAL-001: level on systems, zones and assets", () => {
  test("levels 0 to 4 link cleanly", async () => {
    await linkClean({
      "catalog/org.c4v": ORG,
      "catalog/x.c4v": LEVELS.map(
        (level) =>
          `system s${level} "S" { external level ${level} }\n` +
          `zone z${level} "Z" { level ${level} }\n` +
          `asset a${level} "A" { kind other level ${level} }`,
      ).join("\n"),
    });
  });

  test.each([
    ["system", `system leitstand "L" { external level 11 }`, 38, "element:leitstand"],
    ["zone", `zone netz "Z" { level 11 }`, 22, "element:netz"],
    ["asset", `asset anlage "A" { kind other level 11 }`, 36, "element:anlage"],
  ])(
    "a %s level outside 0-4 is reported, suggesting the close level",
    async (_, text, at, target) => {
      expect(await findings(text)).toEqual([
        {
          code: "C4V-VAL-001",
          params: { value: "11", keyword: "level", expected: LEVELS, suggestion: "1" },
          at: `catalog/x.c4v:0:${at}`,
          target,
        },
      ]);
    },
  );

  test("a level that shares no digit with 0-4 gets no suggestion", async () => {
    expect(await findings(`asset anlage "A" { kind robot level 7 }`)).toEqual([
      {
        code: "C4V-VAL-001",
        params: { value: "7", keyword: "level", expected: LEVELS },
        at: "catalog/x.c4v:0:36",
        target: "element:anlage",
      },
    ]);
  });
});

describe("C4V-VAL-001 and the model", () => {
  test("each statement is checked; the builder still drops the value and applies the default", async () => {
    const built = await build({
      "catalog/x.c4v": [
        `asset sps "SPS" {\n  kind plcc\n  level 9\n}`,
        `system leitstand "L" { external category scada level 11 }`,
        `asset sensor "S" { kind sensor kind sensr }`,
      ].join("\n"),
    });
    expect(
      only(built.workspace, "C4V-VAL-001").map((finding) => (finding as { at: string }).at),
    ).toEqual([
      "catalog/x.c4v:1:7",
      "catalog/x.c4v:2:8",
      "catalog/x.c4v:4:53",
      "catalog/x.c4v:5:36",
    ]);
    const sps = elementOf(built, "element:sps", "asset");
    expect(sps.assetKind).toBeUndefined();
    expect(sps.level).toBeUndefined();
    // The category default (scada → 2) applies in place of the dropped level.
    expect(elementOf(built, "element:leitstand", "system").level).toBe(2);
    expect(elementOf(built, "element:sensor", "asset").assetKind).toBe("sensor");
  });
});

describe("C4V-VAL-001 and omitted values", () => {
  const systems = `system a "A" { external }
system b "B" { external }
`;

  test("an element without the statement has no C4V-VAL-001", async () => {
    await linkClean({
      "catalog/org.c4v": ORG,
      "catalog/x.c4v": `asset a "A" { }
system s "S" { external }
zone z "Z" { }`,
      "departments/it/it.c4v": `department it "IT" {
  process p "P" { }
}`,
    });
  });

  test.each([
    ["kind", `asset a "A" { kind }`],
    ["level", `zone z "Z" { level }`],
    ["trigger", `${systems}interface a_b a -> b "AB" { trigger }`],
    ["trigger schedule", `${systems}interface a_b a -> b "AB" { trigger schedule }`],
  ])("a %s statement without its value is only C4V-SYN-001", async (_, text) => {
    const codes = (await link({ "catalog/x.c4v": text })).diagnostics.map((d) => d.code);
    expect(codes.length).toBeGreaterThan(0);
    expect(new Set(codes)).toEqual(new Set(["C4V-SYN-001"]));
  });
});

// The mechanism for the closed sets of spec 1.1 (`type`, `aggregation`, `overTime`, `snapshot`,
// `direction`): `Value` also takes the soft keywords and the 1.0 keywords `count`, `site`
// and `legalEntity`, and C4V-VAL-001 checks them against the set like any other value.
describe("C4V-VAL-001: keywords as values (spec §2)", () => {
  test("a keyword value is checked against the closed set at the value", async () => {
    const text = `asset a "A" { kind site }\nasset b "B" { kind count }\nasset c "C" { kind field }`;
    const found = (await findings(text)) as { params: { value: string }; at: string }[];
    expect(found.map(({ params, at }) => [params.value, at])).toEqual([
      ["site", "catalog/x.c4v:0:19"],
      ["count", "catalog/x.c4v:1:19"],
      ["field", "catalog/x.c4v:2:19"],
    ]);
  });

  test("an open set keeps a keyword value as written", async () => {
    const workspace = await linkClean({
      "catalog/x.c4v": `system s "S" { category legalEntity }\ninterface i s -> s "I" { protocol value }`,
    });
    expect(workspace.diagnostics).toEqual([]);
    const built = await build({ "catalog/x.c4v": `system s "S" { category legalEntity }` });
    expect(elementOf(built, "element:s", "system")).toMatchObject({ category: "legalEntity" });
  });
});
