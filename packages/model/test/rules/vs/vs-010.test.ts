import { describe, expect, test } from "vitest";
import { diagnosticsDelta } from "../../../src/diagnostics-delta";
import type { CompanyModel, ModelElement } from "../../../src/model";
import { vs010 } from "../../../src/rules/vs/vs-010";
import {
  model,
  module,
  process,
  stage,
  system,
  type TargetOptions,
  valueStream,
} from "../../builders";
import { compact } from "./fixture";

// C4V-VS-010 (spec 1.4): a step that runs outside its stage's target, or in an avoided system.

const SYSTEMS: readonly ModelElement[] = [
  system("erp", { category: "erp" }),
  module("erp.vertrieb"),
  system("crm", { category: "crm" }),
  system("excel", { category: "spreadsheet" }),
  system("mail", { category: "office" }),
  system("vertrieb.liste", { category: "crm", local: true }),
];

/** `o2c` with the stages angebot (0) and auftrag (1), the targets as given. */
function stream(
  targets: {
    readonly stream?: TargetOptions;
    readonly angebot?: TargetOptions;
    readonly auftrag?: TargetOptions;
  } = {},
): ModelElement[] {
  return [
    valueStream("o2c", { name: "Order-to-Cash", ...targets.stream }),
    stage("o2c.angebot", 0, { name: "Angebot", ...targets.angebot }),
    stage("o2c.auftrag", 1, { name: "Auftrag", ...targets.auftrag }),
  ];
}

/** A process on `stage` whose steps run in `systems`, one step each (`s1`, `s2`, …). */
function placed(
  id: string,
  stagePath: string | undefined,
  systems: readonly (string | undefined)[],
  options: { readonly archived?: boolean } = {},
): ModelElement {
  return process(id, {
    department: "vertrieb",
    stages: stagePath === undefined ? [] : [stagePath],
    ...(options.archived === true ? { properties: { lifecycle: "end_of_life" } } : {}),
    steps: systems.map((key, index) => ({ id: `s${index + 1}`, name: "Schritt", system: key })),
  });
}

function check(...elements: readonly ModelElement[]): unknown[] {
  const built: CompanyModel = model(...SYSTEMS, ...elements);
  return compact(vs010.check(built));
}

describe("C4V-VS-010: a step outside its stage's target", () => {
  test("is an info", () => {
    expect(vs010.code).toBe("C4V-VS-010");
    expect(vs010.severity).toBe("info");
  });

  test("never fires on a value stream without expects or avoids", () => {
    expect(
      check(
        ...stream({ stream: { guidelines: ["Nur im ERP"] } }),
        placed("p", "o2c.angebot", ["excel", "mail"]),
      ),
    ).toEqual([]);
  });

  test("a step outside the expected categories and systems, at the process", () => {
    const found = check(
      ...stream({ stream: { expectsCategories: ["erp"], expectsSystems: ["crm"] } }),
      placed("p", "o2c.angebot", ["erp.vertrieb", "crm", "excel", undefined]),
    );
    expect(found).toEqual([
      [
        "process:p",
        {
          process: "process:p",
          step: "s3",
          stage: "stage:o2c.angebot",
          system: "element:excel",
          targetMiss: "outside",
          targets: ["element:crm", "erp"],
        },
      ],
    ]);
  });

  test("a rename of an expected system changes no finding (#432)", () => {
    const findings = (erp: string) =>
      vs010.check(
        model(
          ...SYSTEMS.filter((element) => element.key !== "element:erp"),
          system(erp, { category: "erp" }),
          system("mes", { category: "mes" }),
          ...stream({ auftrag: { expectsSystems: [erp, "mes"] } }),
          placed("p", "o2c.auftrag", ["crm"]),
        ),
      );
    const delta = diagnosticsDelta(findings("erp"), findings("sap"), {
      renamedKeys: { "element:erp": "element:sap" },
    });
    expect(findings("erp")).toHaveLength(1);
    expect(delta.introduced).toEqual([]);
    expect(delta.resolved).toEqual([]);
  });

  test("a stage's expects replaces its stream's; avoids add up", () => {
    const found = check(
      ...stream({
        stream: { expectsCategories: ["erp"], avoidsCategories: ["spreadsheet"] },
        angebot: { expectsCategories: ["crm"], avoidsSystems: ["mail"] },
      }),
      placed("a", "o2c.angebot", ["crm", "erp", "excel", "mail"]),
      placed("b", "o2c.auftrag", ["crm", "erp", "excel", "mail"]),
    );
    expect(found).toEqual([
      [
        "process:a",
        {
          process: "process:a",
          step: "s2",
          stage: "stage:o2c.angebot",
          system: "element:erp",
          targetMiss: "outside",
          targets: ["crm"],
        },
      ],
      [
        "process:a",
        {
          process: "process:a",
          step: "s3",
          stage: "stage:o2c.angebot",
          system: "element:excel",
          targetMiss: "avoided",
          targets: ["spreadsheet"],
        },
      ],
      [
        "process:a",
        {
          process: "process:a",
          step: "s4",
          stage: "stage:o2c.angebot",
          system: "element:mail",
          targetMiss: "avoided",
          targets: ["element:mail"],
        },
      ],
      [
        "process:b",
        {
          process: "process:b",
          step: "s1",
          stage: "stage:o2c.auftrag",
          system: "element:crm",
          targetMiss: "outside",
          targets: ["erp"],
        },
      ],
      [
        "process:b",
        {
          process: "process:b",
          step: "s3",
          stage: "stage:o2c.auftrag",
          system: "element:excel",
          targetMiss: "avoided",
          targets: ["spreadsheet"],
        },
      ],
      [
        "process:b",
        {
          process: "process:b",
          step: "s4",
          stage: "stage:o2c.auftrag",
          system: "element:mail",
          targetMiss: "outside",
          targets: ["erp"],
        },
      ],
    ]);
  });

  test("only avoids: every other system is fine, a local one too", () => {
    const found = check(
      ...stream({ stream: { avoidsSystems: ["excel"] } }),
      placed("p", "o2c.angebot", ["mail", "vertrieb.liste", "excel"]),
    );
    expect(found).toEqual([
      [
        "process:p",
        {
          process: "process:p",
          step: "s3",
          stage: "stage:o2c.angebot",
          system: "element:excel",
          targetMiss: "avoided",
          targets: ["element:excel"],
        },
      ],
    ]);
  });

  test("avoided wins over expected; a local system of an expected category is no finding", () => {
    const found = check(
      ...stream({ stream: { expectsSystems: ["excel"], expectsCategories: ["crm"] } }),
      ...[valueStream("p2p", { avoidsCategories: ["spreadsheet"] }), stage("p2p.bestellung", 0)],
      process("p", {
        department: "vertrieb",
        stages: ["o2c.angebot", "p2p.bestellung"],
        steps: [
          { id: "s1", name: "Schritt", system: "excel" },
          { id: "s2", name: "Schritt", system: "vertrieb.liste" },
        ],
      }),
    );
    // On o2c `excel` is expected; on p2p its category is avoided: one finding, for p2p.
    expect(found).toEqual([
      [
        "process:p",
        {
          process: "process:p",
          step: "s1",
          stage: "stage:p2p.bestellung",
          system: "element:excel",
          targetMiss: "avoided",
          targets: ["spreadsheet"],
        },
      ],
    ]);
  });

  test("one finding per step: the first stream it misses on", () => {
    const found = check(
      ...stream({ stream: { expectsCategories: ["erp"] } }),
      ...[valueStream("p2p", { expectsCategories: ["erp"] }), stage("p2p.bestellung", 0)],
      process("p", {
        department: "vertrieb",
        stages: ["o2c.angebot", "p2p.bestellung"],
        steps: [{ id: "s1", name: "Schritt", system: "excel" }],
      }),
    );
    expect(found).toHaveLength(1);
    expect((found[0] as [string, { stage: string }])[1].stage).toBe("stage:o2c.angebot");
  });

  test("no finding for unplaced or archived processes, manual steps or dangling systems", () => {
    const found = check(
      ...stream({ stream: { expectsCategories: ["erp"] } }),
      placed("frei", undefined, ["excel"]),
      placed("alt", "o2c.angebot", ["excel"], { archived: true }),
      placed("lose", "o2c.angebot", ["fehlt", undefined]),
    );
    expect(found).toEqual([]);
  });

  test("is deterministic", () => {
    const elements = [
      ...stream({ stream: { expectsCategories: ["erp"] } }),
      placed("b", "o2c.auftrag", ["excel"]),
      placed("a", "o2c.angebot", ["mail", "excel"]),
    ];
    expect(check(...elements)).toEqual(check(...[...elements].reverse()));
  });
});
