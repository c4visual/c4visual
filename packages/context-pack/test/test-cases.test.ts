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

  test("a process without steps has an empty list of them", async () => {
    const files = new Map([
      ...FILES,
      ["departments/it/it.c4v", 'department it "IT" {\n  process nichts "Nichts" {}\n}'] as const,
    ]);
    const found = testCaseContext(await compile(files), "process:nichts", {
      locale: "de",
      texts: {},
    });
    expect(found).toMatchObject({ process: { steps: [] }, open: {}, documents: [] });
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

  test("over the limits: what is cut is counted, and no id leads nowhere", async () => {
    const { steps: limit, branches: most } = TEST_CASE_CONTEXT_LIMITS;
    const count = Array.from({ length: limit + 3 }, (_, n) => n);
    const big = await compile(
      new Map([
        ...FILES,
        ["departments/it/test.md", "x"],
        [
          "departments/it/it.c4v",
          `department it "IT" {
  process gross "Groß" {
${count.map((n) => `    step s${n} "S${n}" { manual }`).join("\n")}
  }
  document pruefen "Prüfen" {
    kind test_case
    file "test.md"
    describes gross step "s1"
    describes gross step "s${limit + 1}"
    describes gross step "weg"
  }
}`,
        ],
      ]),
    );
    // Two branches for each step, the empty one first; every branch stands inside the first.
    const branches: ProcessBranches = {
      branches: count.flatMap((n) => [
        { id: `leer${n}`, kind: "choice" as const },
        { id: `ja${n}`, kind: "choice" as const, within: "leer0" },
      ]),
      nodes: Object.fromEntries(count.map((n) => [`s${n}`, `ja${n}`])),
    };
    const found = testCaseContext(big, "process:gross", { locale: "de", texts: {}, branches });
    const kept = found?.process;
    expect([kept?.steps.length, kept?.stepsCut]).toEqual([limit, 3]);
    expect([kept?.branches?.length, kept?.branchesCut]).toEqual([most, count.length * 2 - most]);
    expect(found?.documents).toMatchObject([{ steps: ["s1"], stepsNotListed: 2 }]);

    const stepIds = new Set(kept?.steps.map(({ id }) => id));
    const branchIds = new Set(kept?.branches?.map(({ id }) => id));
    const named = [
      ...(kept?.steps ?? []).map(({ branch }) => branch),
      ...(kept?.branches ?? []).map(({ within }) => within),
      ...(found?.open.uncheckedBranches ?? []),
    ].filter((id) => id !== undefined);
    expect(named.length).toBeGreaterThan(limit);
    expect(named.filter((id) => !branchIds.has(id))).toEqual([]);
    expect(found?.open.steps?.filter((id) => !stepIds.has(id))).toEqual([]);
  });

  test("a very long description is cut, and shows it", async () => {
    const long = "x".repeat(TEST_CASE_CONTEXT_LIMITS.description + 1);
    const department = FILES.get("departments/einkauf/einkauf.c4v") as string;
    const files = new Map([
      ...FILES,
      [
        "departments/einkauf/einkauf.c4v",
        department.replace("{ manual }", `{ manual description "${long}" }`),
      ] as const,
    ]);
    const found = testCaseContext(await compile(files), "process:p2p", { locale: "de", texts: {} });
    expect(found?.process.steps[2]?.description).toBe(`${long.slice(1)} …`);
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

describe("the processes a step calls (#695)", () => {
  // Purchasing calls the goods receipt of another department twice, and that calls the inspection in turn.
  const called = new Map<string, string>([
    ...[...FILES].filter(([path]) => !path.startsWith("departments/")),
    [
      "departments/einkauf/einkauf.c4v",
      `department einkauf "Einkauf" {
  process p2p "Beschaffung" {
    step anlegen "Anlegen" { manual }
    step empfangen "Empfangen" { manual calls wareneingang }
    step nachliefern "Nachlieferung" { manual calls wareneingang }
  }
  document anlegen "Anlegen" { kind work_instruction file "a.md" describes p2p step "anlegen" }
  document test "Testfall" { kind test_case file "t.md" describes p2p }
}`,
    ],
    [
      "departments/lager/lager.c4v",
      `department lager "Lager" {
  role lagerist "SENTINEL_ROLE"
  process wareneingang "Wareneingang" {
    description "SENTINEL_DESCRIPTION"
    step annehmen "SENTINEL_STEP" { system edi role lagerist }
    step pruefen "Prüfen" { manual calls pruefung }
  }
  process pruefung "Prüfung" { step messen "Messen" { manual } }
  document teil "Teillieferung" { kind work_instruction file "b.md" describes wareneingang step "annehmen" }
  document ganz "Lieferung annehmen" {
    kind work_instruction
    file "c.md"
    describes wareneingang
    describes wareneingang step "pruefen"
  }
  document dms "Im DMS" { kind work_instruction url "https://dms.example/1" describes wareneingang }
  document test "SENTINEL_TEST" { kind test_case file "d.md" describes wareneingang }
  document messen "SENTINEL_IN_TURN" { kind work_instruction file "e.md" describes pruefung }
}`,
    ],
    ["departments/it/it.c4v", 'department it "IT" {}'],
    [
      "catalog/edi-guide.c4v",
      'document edi_guide "SENTINEL_GUIDE" { kind system_guide file "g.md" describes edi }',
    ],
    ...["departments/einkauf/a", "departments/einkauf/t", "catalog/g"].map(
      (path) => [`${path}.md`, "x"] as const,
    ),
    ...["b", "c", "d", "e"].map((name) => [`departments/lager/${name}.md`, "x"] as const),
  ]);
  const texts: Record<DocumentKey, string> = {
    "document:einkauf.anlegen": "OWN_INSTRUCTION",
    "document:einkauf.test": "OWN_TEST",
    "document:lager.teil": "Teillieferung buchen.",
    "document:lager.ganz": "Lieferung annehmen.",
    // Even handed over, they stay out.
    "document:lager.test": "SENTINEL_TEXT",
    "document:lager.messen": "SENTINEL_TEXT",
    "document:edi_guide": "SENTINEL_TEXT",
  };
  const contextOf = async (textLimit?: number) => {
    const compiled = await compile(called);
    expect(compiled.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
    const found = testCaseContext(compiled, "process:p2p", {
      locale: "de",
      texts,
      ...(textLimit === undefined ? {} : { textLimit }),
    });
    if (found === undefined) throw new Error("no context");
    return found;
  };

  test("their work instructions go along, last and once, with the process and without its steps; nothing else of it", async () => {
    const found = await contextOf();
    const calledProcesses = ["process:wareneingang"];
    expect(found.documents.slice(0, 2).map(({ key }) => key)).toEqual([
      "document:einkauf.anlegen",
      "document:einkauf.test",
    ]);
    expect(found.documents.slice(2)).toEqual([
      {
        key: "document:lager.dms",
        name: "Im DMS",
        source: "instruction",
        calledProcesses,
        missing: "elsewhere",
      },
      {
        key: "document:lager.ganz",
        name: "Lieferung annehmen",
        source: "instruction",
        calledProcesses,
        text: "Lieferung annehmen.",
      },
      {
        key: "document:lager.teil",
        name: "Teillieferung",
        source: "instruction",
        calledProcesses,
        text: "Teillieferung buchen.",
      },
    ]);
    expect(found.names["process:wareneingang"]).toBe("Wareneingang");
    expect(testCaseContextJson(found)).not.toMatch(/SENTINEL|pruefung|lagerist/);
  });

  test("without them, on request: not even their names", async () => {
    const found = testCaseContext(await compile(called), "process:p2p", {
      locale: "de",
      texts,
      ownOnly: true,
    });
    expect(found?.documents.map(({ key }) => key)).toEqual([
      "document:einkauf.anlegen",
      "document:einkauf.test",
    ]);
  });

  test("an own text comes first: a called one never takes its place, and is named when it does not fit", async () => {
    const own = "OWN_INSTRUCTION".length + "OWN_TEST".length;
    const found = await contextOf(own + "Lieferung annehmen.".length);
    expect(found.documents.map(({ key, missing }) => [key, missing])).toEqual([
      ["document:einkauf.anlegen", undefined],
      ["document:einkauf.test", undefined],
      ["document:lager.dms", "elsewhere"],
      ["document:lager.ganz", undefined],
      ["document:lager.teil", "size"],
    ]);
  });

  test("one text of two called processes names both; an own one, the process itself and an archived one add nothing", async () => {
    const files = new Map<string, string>([
      ...[...FILES].filter(([path]) => !path.startsWith("departments/")),
      [
        "departments/einkauf/einkauf.c4v",
        `department einkauf "Einkauf" {
  process p2p "Beschaffung" {
    step a "A" { manual calls eins }
    step b "B" { manual calls zwei }
    step c "C" { manual calls alt }
    step d "D" { manual calls p2p }
  }
  process eins "Eins" { step a "A" { manual } }
  process zwei "Zwei" { step a "A" { manual } }
  process alt "Alt" { properties { lifecycle "end_of_life" } step a "A" { manual } }
  document beide "Beide" { kind work_instruction file "x.md" describes eins describes zwei }
  document eigen "Eigen" { kind work_instruction file "x.md" describes p2p describes eins }
  document archiv "Archiv" { kind work_instruction file "x.md" describes alt }
}`,
      ],
      ["departments/einkauf/x.md", "x"],
      ["departments/it/it.c4v", 'department it "IT" {}'],
    ]);
    const found = testCaseContext(await compile(files), "process:p2p", { locale: "de", texts: {} });
    expect(
      found?.documents.map(({ key, wholeProcess, calledProcesses }) => [
        key,
        wholeProcess ?? calledProcesses,
      ]),
    ).toEqual([
      ["document:einkauf.eigen", true],
      ["document:einkauf.beide", ["process:eins", "process:zwei"]],
    ]);
  });
});
