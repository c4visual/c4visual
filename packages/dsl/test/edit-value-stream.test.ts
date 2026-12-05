import type { CompanyModel, EditOperation } from "@c4visual/model";
import { merge } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModels,
  isEditFailure,
  type LinkedWorkspace,
  planOperation,
  type WorkspaceEdit,
} from "../src/index.js";
import { type RoundTrip, roundTrip } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

// The value stream operations (ADR-0043, ADR-0022 update 2026-12-05): `addValueStream`,
// `addStage`, `setProcessStage`, `addFollowUp`, `removeFollowUp` and `declineHandOff`, through
// the round-trip harness. The two declarations are not idempotent, the four process edits are.

const STREAMS = "catalog/value-streams.c4v";
const SYSTEMS = "catalog/systems.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const LOGISTIK = "departments/logistik/logistik.c4v";

const FILES: Readonly<Record<string, string>> = {
  [STREAMS]: [
    "// Wertströme.",
    'valueStream o2c "Order-to-Cash" {',
    '  description "Vom Auftrag bis zum Zahlungseingang"',
    '  stage auftrag "Auftrag"',
    '  stage versand "Versand" // zuletzt',
    "}",
    "",
  ].join("\n"),
  [SYSTEMS]: 'system erp "ERP" {}\n',
  [VERTRIEB]: [
    'department vertrieb "Vertrieb" {',
    '  process auftrag_erfassen "Auftrag erfassen" {',
    '    description "Erfasst Aufträge"',
    "    category core",
    "    stage o2c.auftrag",
    '    step erfassen "Erfassen"',
    "  }",
    '  process angebot "Angebot" {',
    "    triggers auftrag_erfassen, lieferung",
    '    step bauen "Bauen"',
    "  }",
    "}",
    "",
  ].join("\n"),
  [LOGISTIK]: [
    'department logistik "Logistik" {',
    '  process lieferung "Lieferung" {',
    "    notTriggers auftrag_erfassen",
    "  }",
    "}",
    "",
  ].join("\n"),
};

function planned(linked: LinkedWorkspace, operation: EditOperation): WorkspaceEdit {
  const result = planOperation(linked, operation);
  if (isEditFailure(result)) {
    throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
  }
  return result;
}

function edit(
  operation: EditOperation,
  idempotent = true,
  files: Readonly<Record<string, string>> = FILES,
): Promise<RoundTrip> {
  return roundTrip(files, (workspace) => planned(workspace, operation), {
    idempotent,
    ...(files === FILES ? { linked: before } : {}),
  });
}

function modelOf(linked: LinkedWorkspace): CompanyModel {
  return merge(buildPartialModels(linked)).model;
}

let before: LinkedWorkspace;
beforeAll(async () => {
  before = await link(FILES);
  expect(before.diagnostics).toEqual([]);
});

describe("addValueStream", () => {
  test("declares the stream with its description and stages beside its id neighbour", async () => {
    const result = await edit(
      {
        op: "addValueStream",
        name: "Procure-to-Pay",
        id: "p2p",
        description: "Vom Bedarf bis zur Zahlung",
        stages: [{ name: "Bestellung" }, { name: "Wareneingang", id: "we" }],
      },
      false,
    );
    expect(result.files[STREAMS]).toBe(
      `${FILES[STREAMS]}\nvalueStream p2p "Procure-to-Pay" {\n  description "Vom Bedarf bis zur Zahlung"\n  stage bestellung "Bestellung"\n  stage we "Wareneingang"\n}\n`,
    );
    const model = modelOf(result.linked);
    expect(model.elements["valueStream:p2p"]).toMatchObject({ name: "Procure-to-Pay" });
    expect(model.elements["stage:p2p.we"]).toMatchObject({ order: 1, parent: "valueStream:p2p" });
  });

  test("creates catalog/value-streams.c4v when no catalog file declares one", async () => {
    const files = { [SYSTEMS]: FILES[SYSTEMS] as string };
    const result = await edit({ op: "addValueStream", name: "Order-to-Cash" }, false, files);
    expect(result.edit.creates).toEqual([
      { file: STREAMS, text: 'valueStream order_to_cash "Order-to-Cash" {}\n' },
    ]);
  });

  test("refuses a taken id and a stage id twice", () => {
    expect(planOperation(before, { op: "addValueStream", name: "X", id: "o2c" })).toMatchObject({
      reason: "id_taken",
      params: { id: "o2c", element: "valueStream:o2c" },
    });
    expect(
      planOperation(before, {
        op: "addValueStream",
        name: "X",
        stages: [{ name: "A" }, { name: "B", id: "a" }],
      }),
    ).toMatchObject({ reason: "id_taken", params: { id: "a" } });
  });
});

describe("addStage", () => {
  test("appends after the last stage", async () => {
    const result = await edit(
      { op: "addStage", valueStream: "valueStream:o2c", name: "Rechnung" },
      false,
    );
    expect(result.files[STREAMS]).toBe(
      FILES[STREAMS]?.replace(
        '"Versand" // zuletzt\n',
        '"Versand" // zuletzt\n  stage rechnung "Rechnung"\n',
      ),
    );
    expect(modelOf(result.linked).elements["stage:o2c.rechnung"]).toMatchObject({ order: 2 });
  });

  test("inserts before a given stage of the stream", async () => {
    const result = await edit(
      {
        op: "addStage",
        valueStream: "valueStream:o2c",
        name: "Fertigung",
        before: "stage:o2c.versand",
      },
      false,
    );
    expect(result.files[STREAMS]).toBe(
      FILES[STREAMS]?.replace(
        '  stage versand "Versand"',
        '  stage fertigung "Fertigung"\n  stage versand "Versand"',
      ),
    );
  });

  test("refuses an unknown stream, a taken stage id and a stage of another stream", () => {
    expect(
      planOperation(before, { op: "addStage", valueStream: "valueStream:p2p", name: "A" }),
    ).toMatchObject({ reason: "not_found" });
    expect(
      planOperation(before, {
        op: "addStage",
        valueStream: "valueStream:o2c",
        name: "Auftrag",
        id: "auftrag",
      }),
    ).toMatchObject({ reason: "id_taken", params: { id: "auftrag" } });
    expect(
      planOperation(before, {
        op: "addStage",
        valueStream: "valueStream:o2c",
        name: "A",
        before: "stage:p2p.x",
      }),
    ).toMatchObject({ reason: "not_found" });
  });
});

describe("setProcessStage", () => {
  test("moves the process to another stage of the stream in place", async () => {
    const result = await edit({
      op: "setProcessStage",
      process: "process:auftrag_erfassen",
      valueStream: "valueStream:o2c",
      stage: "stage:o2c.versand",
    });
    expect(result.files[VERTRIEB]).toBe(
      FILES[VERTRIEB]?.replace("stage o2c.auftrag", "stage o2c.versand"),
    );
  });

  test("places a process after its metadata", async () => {
    const result = await edit({
      op: "setProcessStage",
      process: "process:angebot",
      valueStream: "valueStream:o2c",
      stage: "stage:o2c.auftrag",
    });
    expect(result.files[VERTRIEB]).toBe(
      FILES[VERTRIEB]?.replace(
        '  process angebot "Angebot" {\n',
        '  process angebot "Angebot" {\n    stage o2c.auftrag\n',
      ),
    );
    expect(modelOf(result.linked).elements["process:angebot"]).toMatchObject({
      stages: ["stage:o2c.auftrag"],
    });
  });

  test("clears the place with stage null", async () => {
    const result = await edit({
      op: "setProcessStage",
      process: "process:auftrag_erfassen",
      valueStream: "valueStream:o2c",
      stage: null,
    });
    expect(result.files[VERTRIEB]).toBe(FILES[VERTRIEB]?.replace("    stage o2c.auftrag\n", ""));
  });

  test("refuses a stage of no such stream and a catalog-less process", () => {
    expect(
      planOperation(before, {
        op: "setProcessStage",
        process: "process:auftrag_erfassen",
        valueStream: "valueStream:o2c",
        stage: "stage:o2c.rechnung",
      }),
    ).toMatchObject({ reason: "not_found" });
    expect(
      planOperation(before, {
        op: "setProcessStage",
        process: "process:nirgends",
        valueStream: "valueStream:o2c",
        stage: null,
      }),
    ).toMatchObject({ reason: "not_found" });
  });
});

describe("hand-offs", () => {
  test("addFollowUp adds to the triggers list", async () => {
    const result = await edit({
      op: "addFollowUp",
      process: "process:auftrag_erfassen",
      followUp: "process:lieferung",
    });
    expect(result.files[VERTRIEB]).toBe(
      FILES[VERTRIEB]?.replace(
        "    stage o2c.auftrag\n",
        "    stage o2c.auftrag\n    triggers lieferung\n",
      ),
    );
    expect(modelOf(result.linked).elements["process:auftrag_erfassen"]).toMatchObject({
      triggers: ["process:lieferung"],
    });
  });

  test("addFollowUp takes the follow-up out of notTriggers", async () => {
    const result = await edit({
      op: "addFollowUp",
      process: "process:lieferung",
      followUp: "process:auftrag_erfassen",
    });
    expect(result.files[LOGISTIK]).toBe(
      FILES[LOGISTIK]?.replace("notTriggers auftrag_erfassen", "triggers auftrag_erfassen"),
    );
  });

  test("addFollowUp appends to an existing triggers statement", async () => {
    const result = await edit({
      op: "addFollowUp",
      process: "process:angebot",
      followUp: "process:angebot",
    });
    expect(result.files[VERTRIEB]).toBe(
      FILES[VERTRIEB]?.replace(
        "triggers auftrag_erfassen, lieferung",
        "triggers auftrag_erfassen, lieferung, angebot",
      ),
    );
  });

  test("removeFollowUp takes one item out, the last one the statement", async () => {
    const one = await edit({
      op: "removeFollowUp",
      process: "process:angebot",
      followUp: "process:lieferung",
    });
    expect(one.files[VERTRIEB]).toBe(
      FILES[VERTRIEB]?.replace("triggers auftrag_erfassen, lieferung", "triggers auftrag_erfassen"),
    );
    const both = await edit(
      { op: "removeFollowUp", process: "process:angebot", followUp: "process:auftrag_erfassen" },
      true,
      one.files,
    );
    expect(both.files[VERTRIEB]).toBe(
      FILES[VERTRIEB]?.replace("    triggers auftrag_erfassen, lieferung\n", ""),
    );
  });

  test("declineHandOff writes notTriggers and drops the triggers item", async () => {
    const result = await edit({
      op: "declineHandOff",
      process: "process:angebot",
      followUp: "process:lieferung",
    });
    expect(result.files[VERTRIEB]).toBe(
      FILES[VERTRIEB]?.replace(
        "    triggers auftrag_erfassen, lieferung\n",
        "    triggers auftrag_erfassen\n    notTriggers lieferung\n",
      ),
    );
  });

  test("a follow-up must be a process", () => {
    expect(
      planOperation(before, {
        op: "addFollowUp",
        process: "process:angebot",
        followUp: "element:erp" as never,
      }),
    ).toMatchObject({ reason: "wrong_kind" });
  });
});
