import { describe, expect, test } from "vitest";
import {
  field,
  group,
  masterData,
  model,
  process,
  stage,
  system,
  transactionData,
  valueStream,
} from "../../builders";
import { counts, dimensionOf } from "./fixture";

// Data (#396): transaction data written on the stream and read by a later process, the Stammdaten
// groups read on the stream with exactly one leading system, the fields described for that data.

const STREAM = [
  valueStream("o2c"),
  stage("o2c.angebot", 0),
  stage("o2c.auftrag", 1),
  stage("o2c.versand", 2),
  system("erp"),
  system("crm"),
];

describe("maturity: data", () => {
  test("counts data read later, leading systems and described fields", () => {
    const data = dimensionOf(
      model(
        ...STREAM,
        transactionData("angebot"),
        field("angebot.nummer", { description: "Die Angebotsnummer" }),
        field("angebot.datum"),
        transactionData("kundenauftrag"),
        transactionData("auftragsposition", { partOf: "kundenauftrag" }),
        transactionData("notiz"),
        transactionData("lieferschein"),
        masterData("kunde"),
        group("kunde.allgemein", { leading: "crm" }),
        group("kunde.kaufmaennisch", { leading: ["crm", "erp"] }),
        masterData("artikel"),
        process("anbieten", {
          department: "vertrieb",
          stages: ["o2c.angebot"],
          steps: [{ id: "s", writes: ["angebot", "notiz"], reads: ["kunde"] }],
        }),
        // Reads a line of the order: the order counts as read.
        process("erfassen", {
          department: "vertrieb",
          stages: ["o2c.auftrag"],
          steps: [{ id: "s", reads: ["angebot", "artikel"], writes: ["kundenauftrag"] }],
        }),
        process("liefern", {
          department: "logistik",
          stages: ["o2c.versand"],
          // Written at the last stage: not counted for being read later.
          steps: [{ id: "s", reads: ["auftragsposition"], writes: ["lieferschein"] }],
        }),
      ),
      "data",
    );
    expect(counts(data)).toEqual([
      // angebot, kundenauftrag read later; notiz not.
      ["dataReadLater", 2, 3],
      // kunde.allgemein (one), kunde.kaufmaennisch (two), artikel (none, its implicit group).
      ["groupsWithOneLeadingSystem", 1, 3],
      // angebot: 1 of 2 fields; artikel, kunde, kundenauftrag, lieferschein, notiz: no fields.
      ["fieldsDescribed", 1, 7],
    ]);
    expect(data.losses).toEqual([
      { reason: "dataNotReadLater", key: "data:notiz" },
      { reason: "groupWithoutLeadingSystem", key: "data:artikel" },
      {
        reason: "groupWithSeveralLeadingSystems",
        key: "data:kunde.kaufmaennisch",
        related: ["element:crm", "element:erp"],
      },
      { reason: "dataWithoutFields", key: "data:artikel" },
      { reason: "dataWithoutFields", key: "data:kunde" },
      { reason: "dataWithoutFields", key: "data:kundenauftrag" },
      { reason: "dataWithoutFields", key: "data:lieferschein" },
      { reason: "dataWithoutFields", key: "data:notiz" },
      { reason: "fieldWithoutDescription", key: "field:angebot.datum" },
    ]);
  });

  test("the writer reading its own data does not count", () => {
    const data = dimensionOf(
      model(
        ...STREAM,
        transactionData("angebot"),
        process("anbieten", {
          department: "vertrieb",
          stages: ["o2c.angebot"],
          steps: [
            { id: "s", writes: ["angebot"] },
            { id: "t", reads: ["angebot"] },
          ],
        }),
        process("liefern", { department: "logistik", stages: ["o2c.versand"] }),
      ),
      "data",
    );
    expect(counts(data)[0]).toEqual(["dataReadLater", 0, 1]);
  });
});
