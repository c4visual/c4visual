import { compile } from "@c4visual/engine";
import type { DocumentKey, ProcessBranches, ProcessKey } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  TEST_CASE_CONTEXT_LIMITS,
  type TestCaseContextOptions,
  testCaseContext,
  testCaseContextJson,
} from "../src";
import { readDemoCompany } from "./helpers";

// The context for drafting test cases (#578): what is in it, what is left out and said to be, and that it is the same
// for the same compile, texts and language.

const FILES = new Map<string, string>([
  ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }'],
  ["catalog/organization.c4v", 'company muster "Muster" {}'],
  [
    "catalog/systems.c4v",
    `system erp "ERP" {
  category erp
  owner it
  module mm "Einkauf"
  module fi "Finanzen"
}
system edi "EDI" { owner it }
interface bestellung_edi erp -> edi "Bestellung an EDI" {
  carries bestellung
}
document erp_fehler "Bekannte Fehler im ERP" {
  kind system_guide
  file "erp-fehler.md"
  describes erp
}
document mm_fehler "Bekannte Fehler im Einkauf" {
  kind system_guide
  file "mm-fehler.md"
  describes erp.mm
  describes interface bestellung_edi
}
document fi_fehler "Bekannte Fehler in Finanzen" {
  kind system_guide
  file "fi-fehler.md"
  describes erp.fi
}`,
  ],
  ["catalog/data.c4v", 'transactionData bestellung "Bestellung" { origin erp }'],
  ["departments/it/it.c4v", 'department it "IT" {}'],
  [
    "departments/einkauf/einkauf.c4v",
    `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer"
  process p2p "Beschaffung" {
    step anlegen "Bestellung anlegen" {
      system erp.mm
      writes bestellung
      role einkaeufer
    }
    step senden "Bestellung senden" { system erp via bestellung_edi }
    step ablegen "Ablegen" { manual }
  }
  process leer "Ohne Texte" { step a "A" { manual } }
  document anlegen "Bestellung anlegen" {
    kind work_instruction
    file "anlegen.md"
    describes p2p step "anlegen"
  }
  document senden "Bestellung senden" {
    kind work_instruction
    url "https://dms.example/7"
    describes p2p step "senden"
  }
  document test_anlegen "Testfall: anlegen" {
    kind test_case
    file "test-anlegen.md"
    describes p2p step "anlegen"
    describes p2p
  }
  document allgemein "Anmelden" {
    kind work_instruction
    file "allgemein.md"
  }
}`,
  ],
  ...[
    "catalog/erp-fehler",
    "catalog/fi-fehler",
    "catalog/mm-fehler",
    "departments/einkauf/anlegen",
    "departments/einkauf/test-anlegen",
    "departments/einkauf/allgemein",
  ].map((path) => [`${path}.md`, "x"] as const),
]);

const PICTURE = "a".repeat(64);
const TEXTS = {
  "document:erp_fehler": "Meldung E1: Lieferant gesperrt.",
  "document:mm_fehler": "Meldung M2: Preis fehlt.",
  "document:einkauf.anlegen": `ME21N öffnen.\n\n![Maske „Bestellung“](picture:${PICTURE})`,
  "document:einkauf.test_anlegen": "Lieferant anlegen und bestellen.",
} satisfies Partial<Record<DocumentKey, string>>;

const compiled = await compile(FILES);
const context = (
  options: Partial<TestCaseContextOptions> = {},
  process: ProcessKey = "process:p2p",
) => testCaseContext(compiled, process, { locale: "de", texts: TEXTS, ...options });

describe("testCaseContext", () => {
  test("the fixture compiles without an error", () => {
    expect(compiled.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
  });

  test("the process, its steps and what surrounds them", () => {
    const found = context();
    expect(found?.process).toEqual({
      key: "process:p2p",
      name: "Beschaffung",
      department: "org:einkauf",
      steps: [
        {
          id: "anlegen",
          name: "Bestellung anlegen",
          performer: "role:einkauf.einkaeufer",
          system: "element:erp.mm",
          writes: ["data:bestellung"],
        },
        {
          id: "senden",
          name: "Bestellung senden",
          system: "element:erp",
          via: ["interface:bestellung_edi"],
        },
        { id: "ablegen", name: "Ablegen", manual: true },
      ],
    });
    expect(found?.open).toEqual({ steps: ["senden", "ablegen"] });
    expect(found?.systems.map(({ key }) => key)).toEqual([
      "element:edi",
      "element:erp",
      "element:erp.mm",
    ]);
    expect(found?.names["role:einkauf.einkaeufer"]).toBe("Einkäufer");
  });

  test("instructions, guides of the systems it uses, then test cases; no other text of the department", () => {
    expect(context()?.documents).toEqual([
      {
        key: "document:einkauf.anlegen",
        name: "Bestellung anlegen",
        source: "instruction",
        steps: ["anlegen"],
        text: "ME21N öffnen.\n\n![Maske „Bestellung“](picture)",
      },
      {
        key: "document:einkauf.senden",
        name: "Bestellung senden",
        source: "instruction",
        steps: ["senden"],
        missing: "elsewhere",
      },
      {
        key: "document:erp_fehler",
        name: "Bekannte Fehler im ERP",
        source: "guide",
        about: ["element:erp"],
        text: "Meldung E1: Lieferant gesperrt.",
      },
      {
        key: "document:mm_fehler",
        name: "Bekannte Fehler im Einkauf",
        source: "guide",
        about: ["element:erp.mm", "interface:bestellung_edi"],
        text: "Meldung M2: Preis fehlt.",
      },
      {
        key: "document:einkauf.test_anlegen",
        name: "Testfall: anlegen",
        source: "testCase",
        wholeProcess: true,
        steps: ["anlegen"],
        text: "Lieferant anlegen und bestellen.",
      },
    ]);
  });

  test("a text that does not fit is left out whole and named; a shorter one after it still goes", () => {
    const long = "x".repeat(100);
    const found = context({ texts: { ...TEXTS, "document:erp_fehler": long }, textLimit: 90 });
    expect(found?.documents.map(({ key, missing }) => [key, missing])).toEqual([
      ["document:einkauf.anlegen", undefined],
      ["document:einkauf.senden", "elsewhere"],
      ["document:erp_fehler", "size"],
      ["document:mm_fehler", undefined],
      ["document:einkauf.test_anlegen", "size"],
    ]);
    expect(testCaseContextJson(found as NonNullable<typeof found>)).not.toContain(long);
  });

  test("a stored text the caller could not read is named as unreadable", () => {
    const { "document:einkauf.anlegen": _, ...texts } = TEXTS;
    expect(context({ texts })?.documents[0]).toMatchObject({ missing: "unreadable" });
  });

  test("a process without any document still has a context", () => {
    expect(context({}, "process:leer")).toMatchObject({ documents: [], open: { steps: ["a"] } });
  });

  test("no such process", () => {
    expect(context({}, "process:nein")).toBeUndefined();
  });

  test("the same compile, texts and language give the same bytes, whatever the order of the files", async () => {
    const other = await compile(new Map([...FILES].reverse()));
    const texts = Object.fromEntries(Object.entries(TEXTS).reverse());
    const json = (found: ReturnType<typeof context>) =>
      testCaseContextJson(found as NonNullable<typeof found>);
    expect(json(testCaseContext(other, "process:p2p", { locale: "de", texts }))).toBe(
      json(context()),
    );
    expect({ ...context({ locale: "en" }), locale: "de" }).toEqual(context());
  });

  test("more steps than the limit: the rest is counted, and nothing names a step that is not there", async () => {
    const steps = Array.from(
      { length: TEST_CASE_CONTEXT_LIMITS.steps + 3 },
      (_, n) => `    step s${n} "S${n}" { manual }`,
    );
    const big = await compile(
      new Map([
        ...FILES,
        [
          "departments/it/it.c4v",
          `department it "IT" {\n  process gross "Groß" {\n${steps.join("\n")}\n  }\n}`,
        ],
      ]),
    );
    const found = testCaseContext(big, "process:gross", { locale: "de", texts: {} });
    expect(found?.process.steps).toHaveLength(TEST_CASE_CONTEXT_LIMITS.steps);
    expect(found?.process.stepsCut).toBe(3);
    expect(found?.open.steps).toHaveLength(TEST_CASE_CONTEXT_LIMITS.steps);
  });
});

describe("the branches of a drawn process", () => {
  const PROCESS = "process:beschaffung_komponenten";
  // Its drawing's two choices, as `processBranches` reads them (packages/bpmn).
  const choice = (id: string, gateway: string, name: string) =>
    ({ id, kind: "choice", at: { id: gateway }, name }) as const;
  const BRANCHES: ProcessBranches = {
    branches: [choice("Flow_5", "Gateway_Neu", "Ja"), choice("Flow_7", "Gateway_Neu", "Nein")],
    nodes: { Task_Bemusterung: "Flow_5" },
  };

  test("each step names its branch, a branch without a step is not checked", async () => {
    const demo = await compile(readDemoCompany());
    const found = testCaseContext(demo, PROCESS, { locale: "de", texts: {}, branches: BRANCHES });
    expect(
      found?.process.steps.flatMap(({ name, branch }) => (branch ? [[name, branch]] : [])),
    ).toEqual([["Erstbemusterung bewerten", "Flow_5"]]);
    expect(found?.process.branches).toEqual(BRANCHES.branches);
    expect(found?.open.uncheckedBranches).toEqual(["Flow_7"]);
    expect(found?.process.branchesUnknown).toBeUndefined();
    // Without the branches of a drawing there is, the context says that nobody knows them.
    const blind = testCaseContext(demo, PROCESS, { locale: "de", texts: {} });
    expect(blind?.process).toMatchObject({ branchesUnknown: true });
    expect(blind?.process.branches).toBeUndefined();
  });
});
