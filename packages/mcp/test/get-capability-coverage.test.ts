import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect } from "./helpers";

// The example is compiled once for the file before the first test: on a loaded CI
// runner the first case would otherwise pay for it, and no test gets a higher timeout.
beforeAll(async () => {
  await compiledExample();
});

const session = await connect();
afterAll(() => session.close());

describe("get_capability_coverage", () => {
  test("lists every capability with status and systems", async () => {
    const { json } = await session.call("get_capability_coverage");
    expect(json.capabilities).toHaveLength(20);
    expect(json.capabilities).toContainEqual({
      key: "capability:bestandsfuehrung",
      parent: "capability:supply_chain",
      status: "overlap",
      systems: ["element:erp", "element:wms"],
    });
    expect(json.names["capability:bestandsfuehrung"]).toBe("Bestandsführung");
  });

  test("the gap at Qualitätsprüfung", async () => {
    const { json } = await session.call("get_capability_coverage", { status: "gap" });
    expect(json.capabilities).toEqual([
      {
        key: "capability:qualitaetspruefung",
        parent: "capability:fertigung",
        status: "gap",
        systems: [],
        gaps: ["capability:qualitaetspruefung"],
      },
    ]);
  });

  test("one capability in detail, with its finding", async () => {
    const { json } = await session.call("get_capability_coverage", {
      capability: "qualitaetspruefung",
    });
    expect(json.capability).toMatchObject({
      key: "capability:qualitaetspruefung",
      status: "gap",
      supportedBy: [],
      gaps: ["capability:qualitaetspruefung"],
    });
    expect(json.diagnostics.map((d: { code: string }) => d.code)).toEqual(["C4V-CAP-001"]);

    const parent = await session.call("get_capability_coverage", {
      capability: "capability:fertigung",
    });
    expect(parent.json.capability).toMatchObject({
      children: [
        "capability:bde_mde",
        "capability:fertigungssteuerung",
        "capability:produktionsplanung",
        "capability:qualitaetspruefung",
      ],
      aggregatedSupportedBy: ["element:erp.pps", "element:mes"],
      aggregatedProcesses: ["process:plan_to_produce"],
      systems: ["element:erp", "element:mes"],
      status: "overlap",
    });
  });

  test("only capabilities are accepted", async () => {
    const outcome = await session.call("get_capability_coverage", { capability: "erp" });
    expect(outcome.json.error.code).toBe("not_found");
    const wrong = await session.call("get_capability_coverage", { capability: "process:o2c" });
    expect(wrong.json.error.code).toBe("wrong_kind");
  });
});
