import { describe, expect, test } from "vitest";
import { field, measure } from "../../builders";
import { counts, dimensionOf, proc, withStream } from "./fixture";

// Steering (#396): KPIs over the transaction data written on the stream, processes with an owner
// (`business_owner`), processes with a `lifecycle`.

describe("maturity: steering", () => {
  test("counts measured data, owners and lifecycles", () => {
    const steering = dimensionOf(
      withStream(
        field("kundenauftrag.wert"),
        // Through a formula: its operand aggregates the order's line, the order counts.
        measure("auftragseingang", { department: "vertrieb", from: "auftragsposition" }),
        measure("quote", {
          department: "vertrieb",
          formula: { measure: "measure:auftragseingang" },
        }),
        proc("anbieten", {
          stages: ["o2c.angebot"],
          writes: ["angebot"],
          properties: { business_owner: "Leitung Vertrieb", lifecycle: "active" },
        }),
        proc("erfassen", {
          stages: ["o2c.auftrag"],
          writes: ["kundenauftrag"],
          properties: { business_owner: " " },
        }),
      ),
      "steering",
    );
    expect(counts(steering)).toEqual([
      ["dataWithMeasure", 1, 2],
      ["processesWithOwner", 1, 2],
      ["processesWithLifecycle", 1, 2],
    ]);
    expect(steering.losses).toEqual([
      { reason: "dataWithoutMeasure", key: "data:angebot" },
      { reason: "processWithoutOwner", key: "process:erfassen" },
      { reason: "processWithoutLifecycle", key: "process:erfassen" },
    ]);
    expect(steering.weight).toBe(10);
  });
});
