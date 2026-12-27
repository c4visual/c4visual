import { compile } from "@c4visual/engine";
import { isDocumentFinding, valueStreamMaturity, valueStreamsInOrder } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  VALUE_STREAM_REVIEW_LIMITS,
  type ValueStreamReviewContext,
  valueStreamReviewContext,
  valueStreamReviewJson,
  valueStreamReviewKeys,
} from "../src";
import { readDemoCompany } from "./helpers";

// The value stream review's context (#397, ADR-0045): what the AI reads, deterministic per commit
// and locale, with the keys a point may name; a process on two value streams says so.

const FILES = new Map<string, string>([
  [
    "c4visual.json",
    '{ "dslVersion": "0", "defaultLocale": "de", "workInstructionWarnings": { "company": "always" } }',
  ],
  ["catalog/organization.c4v", 'company muster "Muster Fertigung GmbH" {}'],
  [
    "catalog/systems.c4v",
    `system crm "CRM" {
  category crm
  owner it
}

system erp "ERP" {
  category erp
  owner it
}`,
  ],
  [
    "catalog/data.c4v",
    `masterData kunde "Kundenstamm" {
  key "Kundennummer"
  leading crm
  maintainedBy vertrieb
  consumers erp
}

transactionData angebot "Angebot" { origin crm }
transactionData kundenauftrag "Kundenauftrag" { origin erp }`,
  ],
  [
    "catalog/value-streams.c4v",
    `valueStream o2c "Order-to-Cash" {
  stage angebot "Angebot"
  stage auftrag "Auftrag"
}

valueStream service "Service" {
  stage annahme "Annahme"
}`,
  ],
  ["departments/it/it.c4v", 'department it "IT" {}'],
  [
    "departments/vertrieb/vertrieb.c4v",
    `department vertrieb "Vertrieb" {
  process angebot_erstellen "Angebot erstellen" {
    category core
    stage o2c.angebot
    triggers auftrag_erfassen
    properties {
      business_owner "Leitung Vertrieb"
    }
    step angebot_anlegen "Angebot anlegen" {
      system crm
      reads kunde
      writes angebot
    }
  }

  process auftrag_erfassen "Auftrag erfassen" {
    category core
    stage o2c.auftrag
    stage service.annahme
    step auftrag_anlegen "Auftrag anlegen" {
      system erp
      reads angebot, kunde
      writes kundenauftrag
    }
  }

  measure auftragseingang "Auftragseingang" {
    description "Neue Kundenaufträge"
    from kundenauftrag
  }
}`,
  ],
]);

let compiled: Awaited<ReturnType<typeof compile>>;
let de: ValueStreamReviewContext;
beforeAll(async () => {
  compiled = await compile(FILES);
  const context = valueStreamReviewContext(compiled, "valueStream:o2c", { locale: "de" });
  if (context === undefined) throw new Error("no context");
  de = context;
});

describe("value stream review context", () => {
  test("holds the stages, the placed processes with steps, and the systems and data they use", () => {
    expect(de.valueStream).toEqual({ key: "valueStream:o2c", name: "Order-to-Cash" });
    expect(de.stages).toEqual([
      { key: "stage:o2c.angebot", name: "Angebot", processes: ["process:angebot_erstellen"] },
      { key: "stage:o2c.auftrag", name: "Auftrag", processes: ["process:auftrag_erfassen"] },
    ]);
    const [first, second] = de.processes;
    expect(first).toMatchObject({
      key: "process:angebot_erstellen",
      department: "org:vertrieb",
      stage: "stage:o2c.angebot",
      owner: "Leitung Vertrieb",
      followUps: ["process:auftrag_erfassen"],
      steps: [
        {
          id: "angebot_anlegen",
          name: "Angebot anlegen",
          system: "element:crm",
          reads: ["data:kunde"],
          writes: ["data:angebot"],
        },
      ],
    });
    expect(second?.predecessors).toEqual(["process:angebot_erstellen"]);
    expect(de.systems.map((system) => system.key)).toEqual(["element:crm", "element:erp"]);
    expect(de.data.map((data) => data.key)).toEqual([
      "data:angebot",
      "data:kunde",
      "data:kundenauftrag",
    ]);
    expect(de.data.find((data) => data.key === "data:kunde")?.leading).toEqual(["element:crm"]);
    expect(de.measures).toEqual([
      {
        key: "measure:auftragseingang",
        name: "Auftragseingang",
        department: "org:vertrieb",
        data: "data:kundenauftrag",
      },
    ]);
    expect(de.departments).toEqual([{ key: "org:vertrieb", name: "Vertrieb" }]);
  });

  test("a process on two value streams names the other one and its stage", () => {
    const shared = de.processes.find((process) => process.key === "process:auftrag_erfassen");
    expect(shared?.otherStreams).toEqual([
      { valueStream: "valueStream:service", stage: "stage:service.annahme" },
    ]);
    expect(de.names["valueStream:service"]).toBe("Service");
    const only = de.processes.find((process) => process.key === "process:angebot_erstellen");
    expect(only?.otherStreams).toBeUndefined();
    // From the other stream, the same process names Order-to-Cash.
    const service = valueStreamReviewContext(compiled, "valueStream:service", { locale: "de" });
    expect(service?.processes.map((process) => process.otherStreams)).toEqual([
      [{ valueStream: "valueStream:o2c", stage: "stage:o2c.auftrag" }],
    ]);
  });

  test("carries the rule-based maturity breakdown unchanged", () => {
    expect(de.maturity).toEqual(valueStreamMaturity(compiled.model, "valueStream:o2c", compiled));
  });

  test("the keys a point may name are the elements of the context, each with its name", () => {
    const keys = valueStreamReviewKeys(de);
    for (const key of [
      "valueStream:o2c",
      "stage:o2c.angebot",
      "process:angebot_erstellen",
      "element:crm",
      "data:kunde",
      "measure:auftragseingang",
      "org:vertrieb",
    ])
      expect(keys.has(key), key).toBe(true);
    // The company is in no part of the context.
    expect(keys.has("org:muster")).toBe(false);
    for (const key of keys) expect(compiled.model.elements[key as never], key).toBeDefined();
  });

  test("is byte-identical for the same compile and locale; the locale changes only the language", async () => {
    const again = valueStreamReviewContext(await compile(FILES), "valueStream:o2c", {
      locale: "de",
    });
    expect(valueStreamReviewJson(again as ValueStreamReviewContext)).toBe(
      valueStreamReviewJson(de),
    );
    const en = valueStreamReviewContext(compiled, "valueStream:o2c", { locale: "en" });
    const strip = (context: ValueStreamReviewContext | undefined) => ({
      ...context,
      locale: undefined,
      findings: context?.findings.map(({ message: _, ...rest }) => rest),
    });
    expect(strip(en)).toEqual(strip(de));
    expect(en?.locale).toBe("en");
  });

  test("holds no finding about documents, though the compile reports them (ADR-0049 §8)", () => {
    expect(compiled.diagnostics.some(isDocumentFinding)).toBe(true);
    expect(de.findings.length).toBeGreaterThan(0);
    expect(valueStreamReviewJson(de)).not.toContain("C4V-DOC");
  });

  test("an unknown value stream has no context", () => {
    expect(valueStreamReviewContext(compiled, "valueStream:gibt_es_nicht", { locale: "de" })).toBe(
      undefined,
    );
  });

  test("holds no time, user or ref and no record: every text is declared or a finding's message", () => {
    const json = valueStreamReviewJson(de);
    expect(json).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(json).not.toMatch(/"(ref|commit|user|createdAt)"/);
  });
});

describe("over the caps (#423)", () => {
  test("a stage whose processes the cap left out says so, unlike an empty one", async () => {
    const count = VALUE_STREAM_REVIEW_LIMITS.processes + 1;
    const processes = Array.from(
      { length: count },
      (_, index) => `  process p${String(index).padStart(3, "0")} "P ${index}" {
    category core
    stage lang.${index === count - 1 ? "versand" : "auftrag"}
  }`,
    ).join("\n\n");
    const files = new Map([
      ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }'],
      ["catalog/organization.c4v", 'company muster "Muster Fertigung GmbH" {}'],
      [
        "catalog/value-streams.c4v",
        `valueStream lang "Lang" {
  stage auftrag "Auftrag"
  stage leer "Leer"
  stage versand "Versand"
}`,
      ],
      ["departments/vertrieb/vertrieb.c4v", `department vertrieb "Vertrieb" {\n${processes}\n}`],
    ]);
    const context = valueStreamReviewContext(await compile(files), "valueStream:lang", {
      locale: "de",
    });
    if (context === undefined) throw new Error("no context");
    expect(context.truncated).toEqual({ processes: 1 });
    const stage = (key: string) => context.stages.find((entry) => entry.key === key);
    expect(stage("stage:lang.versand")).toEqual({
      key: "stage:lang.versand",
      name: "Versand",
      processesCut: 1,
    });
    expect(stage("stage:lang.leer")).toEqual({ key: "stage:lang.leer", name: "Leer" });
  });
});

describe("the value stream's target (spec 1.4, #407)", () => {
  /** The same workspace with a target on Order-to-Cash. */
  const TARGETED = new Map([
    ...FILES,
    [
      "catalog/value-streams.c4v",
      `valueStream o2c "Order-to-Cash" {
  expects category erp
  avoids category spreadsheet
  guideline "Aufträge nur im ERP."
  stage angebot "Angebot" {
    expects system crm
    guideline "Angebote im CRM."
  }
  stage auftrag "Auftrag"
}

valueStream service "Service" {
  stage annahme "Annahme"
}`,
    ],
  ]);

  test("is absent without a target", () => {
    expect(de).not.toHaveProperty("targets");
    expect(valueStreamReviewJson(de)).not.toContain('"targets"');
  });

  test("the last section: the stream's own target and each stage's, with the systems' names", async () => {
    const targeted = await compile(TARGETED);
    const context = valueStreamReviewContext(targeted, "valueStream:o2c", { locale: "de" });
    if (context === undefined) throw new Error("no context");
    expect(context.targets).toEqual({
      valueStream: {
        expectsCategories: ["erp"],
        avoidsCategories: ["spreadsheet"],
        guidelines: ["Aufträge nur im ERP."],
      },
      stages: [
        {
          stage: "stage:o2c.angebot",
          expectsSystems: ["element:crm"],
          avoidsCategories: ["spreadsheet"],
          guidelines: ["Aufträge nur im ERP.", "Angebote im CRM."],
        },
        {
          stage: "stage:o2c.auftrag",
          expectsCategories: ["erp"],
          avoidsCategories: ["spreadsheet"],
          guidelines: ["Aufträge nur im ERP."],
        },
      ],
    });
    expect(Object.keys(context).at(-2)).toBe("targets");
    expect(context.names["element:crm"]).toBe("CRM");
    // Every other section reads as without a target; the maturity gains the „Zielbild“.
    const { targets: _, maturity, ...rest } = context;
    const { maturity: before, ...without } = de;
    expect(rest).toEqual(without);
    expect(
      maturity.assessable && maturity.dimensions.map((dimension) => dimension.dimension).at(-1),
    ).toBe("targetFit");
    expect(before.assessable && before.dimensions.some((d) => d.dimension === "targetFit")).toBe(
      false,
    );
  });
});

describe("linked processes (spec 1.5, ADR-0048, #497)", () => {
  const SALES = FILES.get("departments/vertrieb/vertrieb.c4v") as string;
  /**
   * The offer no longer triggers the order: its step calls `target`. Quality's `ware_pruefen` is on
   * no value stream and calls `messen` itself.
   */
  const linked = (target: string) =>
    new Map([
      ...FILES,
      [
        "departments/vertrieb/vertrieb.c4v",
        SALES.replace("    triggers auftrag_erfassen\n", "").replace(
          "      writes angebot\n",
          `      writes angebot\n      calls ${target}\n`,
        ),
      ],
      [
        "departments/qualitaet/qualitaet.c4v",
        `department qualitaet "Qualität" {
  process ware_pruefen "Ware prüfen" {
    category core
    description "Beschreibung der Prüfung"
    step messen_lassen "Messen lassen" {
      system erp
      calls messen
    }
  }

  process messen "Messen" {
    category core
  }
}`,
      ],
    ]);
  const contextOf = async (files: ReadonlyMap<string, string>) => {
    const result = await compile(files);
    const context = valueStreamReviewContext(result, "valueStream:o2c", { locale: "de" });
    if (context === undefined) throw new Error("no context");
    return { result, context };
  };

  test("a step names the called process by key, its name in `names`, and nothing else of it", async () => {
    const { result, context } = await contextOf(linked("ware_pruefen"));
    expect(result.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
    expect(context.processes[0]?.steps).toEqual([
      {
        id: "angebot_anlegen",
        name: "Angebot anlegen",
        system: "element:crm",
        reads: ["data:kunde"],
        writes: ["data:angebot"],
        calls: "process:ware_pruefen",
      },
    ]);
    expect(context.names["process:ware_pruefen"]).toBe("Ware prüfen");
    expect(valueStreamReviewKeys(context).has("process:ware_pruefen")).toBe(true);
    // Not on the value stream: no entry of its own, no steps, text or department of it.
    expect(context.processes.map((process) => process.key)).toEqual([
      "process:angebot_erstellen",
      "process:auftrag_erfassen",
    ]);
    expect(context.departments.map((department) => department.key)).toEqual(["org:vertrieb"]);
    const json = valueStreamReviewJson(context);
    expect(json).not.toContain("Beschreibung der Prüfung");
    expect(json).not.toContain("messen_lassen");
    // What the called process calls itself is not followed: the link makes it no key.
    expect(valueStreamReviewKeys(context).has("process:messen")).toBe(false);
  });

  test("a process only the called one calls is a key when the maturity breakdown names it", async () => {
    const files = linked("ware_pruefen");
    const quality = files.get("departments/qualitaet/qualitaet.c4v") as string;
    // A placed process of Quality involves the department, so its unplaced core processes count.
    files.set(
      "departments/qualitaet/qualitaet.c4v",
      `${quality.slice(0, quality.lastIndexOf("}"))}
  process freigeben "Freigeben" {
    category core
    stage o2c.auftrag
  }
}`,
    );
    const { context } = await contextOf(files);
    expect(JSON.stringify(context.maturity)).toContain("process:messen");
    expect(context.names["process:messen"]).toBe("Messen");
    expect(valueStreamReviewKeys(context).has("process:messen")).toBe(true);
    expect(context.processes.map((process) => process.key)).not.toContain("process:messen");
  });

  test("a loop of calls: the finding's text names all of it, which makes no process a key", async () => {
    const files = linked("ware_pruefen");
    files.set(
      "departments/qualitaet/qualitaet.c4v",
      (files.get("departments/qualitaet/qualitaet.c4v") as string).replace(
        `  process messen "Messen" {
    category core
`,
        `  process messen "Messen" {
    category core
    step anbieten {
      calls angebot_erstellen
    }
`,
      ),
    );
    const { context } = await contextOf(files);
    const loops = context.findings.filter((entry) => entry.code === "C4V-PR-010");
    expect(loops.map((entry) => entry.element)).toEqual(["process:angebot_erstellen"]);
    expect(loops[0]?.message).toContain("process:ware_pruefen → process:messen");
    expect(valueStreamReviewKeys(context).has("process:ware_pruefen")).toBe(true);
    expect(valueStreamReviewKeys(context).has("process:messen")).toBe(false);
  });

  test("a call that ends the hint shows in its place", async () => {
    const hintsOf = (context: ValueStreamReviewContext) =>
      context.processes.flatMap((process) => process.hints ?? []).map((hint) => hint.process);
    // Linked elsewhere, the offer's data still gives the hint to the order.
    expect(hintsOf((await contextOf(linked("ware_pruefen"))).context)).toEqual([
      "process:auftrag_erfassen",
    ]);
    const { context } = await contextOf(linked("auftrag_erfassen"));
    expect(hintsOf(context)).toEqual([]);
    expect(context.processes[0]?.followUps).toBeUndefined();
    expect(context.processes[0]?.steps[0]?.calls).toBe("process:auftrag_erfassen");
  });

  test("a call that names no process is left out, and no step has one without a call", async () => {
    for (const target of ["gibt_es_nicht", "erp"]) {
      const { context } = await contextOf(linked(target));
      expect(valueStreamReviewJson(context), target).not.toContain('"calls"');
    }
    expect(valueStreamReviewJson(de)).not.toContain('"calls"');
  });

  test("is byte-identical for the same commit and locale, in any file order", async () => {
    const files = linked("ware_pruefen");
    const first = valueStreamReviewJson((await contextOf(files)).context);
    const reversed = new Map([...files].reverse());
    expect(valueStreamReviewJson((await contextOf(reversed)).context)).toBe(first);
  });
});

describe("the demo company", () => {
  test("its value streams' contexts fit the default token limit per report", async () => {
    const demo = await compile(readDemoCompany());
    const streams = valueStreamsInOrder(demo.model);
    expect(streams.length).toBeGreaterThanOrEqual(2);
    for (const stream of streams) {
      const context = valueStreamReviewContext(demo, stream.valueStream.key, { locale: "de" });
      const bytes = new TextEncoder().encode(valueStreamReviewJson(context as never)).length;
      // ADR-0045's sizing, measured on a live run (2026-12-12): about one token per 2.1 bytes of
      // the context, so 2.0 here; the instructions (about 2,000 tokens), the 10 % and 256-token
      // count margin and the 16,000-token output allowance fit the default per report with room.
      const reservation = Math.ceil((bytes / 2.0 + 2_000) * 1.1) + 256 + 16_000;
      // `AI_REPORT_TOKEN_DEFAULTS.reportTokenLimit` of `@c4visual/api-contract`: 200,000.
      expect(reservation, stream.valueStream.key).toBeLessThan(200_000 / 2);
    }
  });
});
