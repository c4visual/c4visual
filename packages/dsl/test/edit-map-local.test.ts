import { readdirSync, readFileSync } from "node:fs";
import type { EditFailure, ElementKey, MapLocal } from "@c4visual/model";
import { AstUtils, isReference } from "langium";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModels,
  isEditFailure,
  type LinkedWorkspace,
  linkWorkspace,
  planOperation,
  referenceKey,
} from "../src/index.js";
import { type RoundTrip, roundTrip, type SyncPlan } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

const SYSTEMS = "catalog/systems.c4v";
const DATA = "catalog/masterdata.c4v";
const INTERFACES = "catalog/interfaces.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

function mapLocal(local: MapLocal["local"], target: MapLocal["target"]): MapLocal {
  return { op: "mapLocal", local, target };
}

/** A plan of the operation; throws on a refusal. */
function planned(operation: MapLocal): SyncPlan {
  return (linked) => {
    const result = planOperation(linked, operation);
    if (isEditFailure(result)) throw new Error(`mapLocal: ${result.reason}`);
    return result;
  };
}

/**
 * Plans, applies and checks the map (round-trip harness: no new SYN/REF finding, text outside
 * the edits unchanged). Not idempotent: once mapped, the local is gone (`not_found`). `linked` is
 * the link of `files` when the test has it.
 */
function map(
  files: Readonly<Record<string, string>>,
  local: MapLocal["local"],
  target: MapLocal["target"],
  linked?: LinkedWorkspace,
): Promise<RoundTrip> {
  return roundTrip(files, planned(mapLocal(local, target)), {
    idempotent: false,
    ...(linked === undefined ? {} : { linked }),
  });
}

async function refusal(
  files: Readonly<Record<string, string>>,
  local: MapLocal["local"],
  target: MapLocal["target"],
): Promise<EditFailure> {
  const result = planOperation(await link(files), mapLocal(local, target));
  if (!isEditFailure(result)) throw new Error("expected a refusal");
  return result;
}

/** The target keys of every reference in the workspace, in file and source order. */
function referenceKeys(linked: LinkedWorkspace): (ElementKey | undefined)[] {
  const keys: (ElementKey | undefined)[] = [];
  for (const { ast: root } of linked.files) {
    for (const node of AstUtils.streamAst(root)) {
      for (const { reference } of AstUtils.streamReferences(node)) {
        if (isReference(reference)) keys.push(referenceKey(reference));
      }
    }
  }
  return keys;
}

/** Every element key the builder produces. */
function elementKeys(linked: LinkedWorkspace): string[] {
  return buildPartialModels(linked).flatMap(({ elements }) => elements.map(({ key }) => key));
}

const CATALOG: Readonly<Record<string, string>> = {
  [SYSTEMS]: `system erp "ERP" {
  module pps "PPS"
}

system dms "DMS" {}

actor kunde "Kunde"
`,
  [DATA]: `masterData lieferant "Lieferantenstamm" {
  leading erp
}

transactionData bestellung "Bestellung"
`,
  [INTERFACES]: `interface erp_dms erp -> dms "Belege" {
  carries bestellung
}
`,
};

describe("mapLocal: systems", () => {
  const files = {
    ...CATALOG,
    [EINKAUF]: `department einkauf "Einkauf" {
  uses ablage "Verträge" // bleibt

  role einkaeufer "Einkäufer/in" {
    uses erp, ablage
  }
  role assistenz "Assistenz" {
    uses ablage, einkauf.ablage, erp
  }
  role leitung "Leitung" {
    uses dms, ablage
  }

  // Die Ablage auf dem Laufwerk.
  local system ablage "Ablage" {
    category share
  } // Ende

  local interface erp_ablage erp -> ablage "Export" {
    protocol manual
  }

  process p2p "Procure-to-Pay" {
    step pruefen "Prüfen" {
      system ablage
    }
  }
}
`,
    [VERTRIEB]: `department vertrieb "Vertrieb" {
  role innendienst "Innendienst" {
    uses einkauf.ablage
  }
}
`,
  };

  // The fixture is mapped once for these cases, in `beforeAll`: the cold start is paid there, and
  // each case checks one thing.
  let mapped: RoundTrip;
  beforeAll(async () => {
    mapped = await map(files, "element:einkauf.ablage", "element:dms");
  });

  test("rewrites every reference, drops duplicates and deletes the local", () => {
    expect(mapped.files[EINKAUF]).toBe(`department einkauf "Einkauf" {
  uses dms "Verträge" // bleibt

  role einkaeufer "Einkäufer/in" {
    uses erp, dms
  }
  role assistenz "Assistenz" {
    uses dms, erp
  }
  role leitung "Leitung" {
    uses dms
  }

  local interface erp_ablage erp -> dms "Export" {
    protocol manual
  }

  process p2p "Procure-to-Pay" {
    step pruefen "Prüfen" {
      system dms
    }
  }
}
`);
  });

  test("another department's reference by full path gets the target", () => {
    expect(mapped.files[VERTRIEB]).toContain("uses dms\n");
  });

  test("renamedKeys maps the local onto the target; the plan edits the referring files", () => {
    expect(mapped.edit.renamedKeys).toEqual({ "element:einkauf.ablage": "element:dms" });
    expect(mapped.edit.files.map(({ file }) => file)).toEqual([EINKAUF, VERTRIEB]);
  });

  test("the local is gone and every reference resolves", () => {
    expect(elementKeys(mapped.linked)).not.toContain("element:einkauf.ablage");
    expect(referenceKeys(mapped.linked)).not.toContain(undefined);
  });

  test("a local that hides the target's id: its references keep their text", async () => {
    const shadowing = {
      ...CATALOG,
      [EINKAUF]: `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in" {
    uses dms, erp.pps
  }
  local system dms "DMS-Ablage" {}
}
`,
      [VERTRIEB]: `department vertrieb "Vertrieb" {
  uses einkauf.dms, dms
}
`,
    };
    const before = await link(shadowing);
    expect(referenceKeys(before)).toContain("element:einkauf.dms");
    const {
      edit,
      files: after,
      linked,
    } = await map(shadowing, "element:einkauf.dms", "element:dms");
    expect(after[EINKAUF]).toBe(`department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in" {
    uses dms, erp.pps
  }
}
`);
    expect(after[VERTRIEB]).toBe(`department vertrieb "Vertrieb" {
  uses dms
}
`);
    expect(edit.renamedKeys).toEqual({ "element:einkauf.dms": "element:dms" });
    expect(referenceKeys(linked)).not.toContain("element:einkauf.dms");
    expect(referenceKeys(linked)).toContain("element:dms");
  });

  test("references from the catalog by full path, and multi-line lists", async () => {
    const result = await map(
      {
        ...CATALOG,
        [DATA]: `masterData lieferant "Lieferantenstamm" {
  group bewertung "Bewertung" {
    leading einkauf.tabelle
    consumers erp,
      einkauf.tabelle,
      dms
  }
}

transactionData bestellung "Bestellung"
`,
        [EINKAUF]: `department einkauf "Einkauf" {
  local system tabelle "Bewertung.xlsx" {
    category spreadsheet
  }
}
`,
      },
      "element:einkauf.tabelle",
      "element:dms",
    );
    expect(result.files[DATA]).toBe(`masterData lieferant "Lieferantenstamm" {
  group bewertung "Bewertung" {
    leading dms
    consumers erp,
      dms
  }
}

transactionData bestellung "Bestellung"
`);
    expect(result.files[EINKAUF]).toBe('department einkauf "Einkauf" {\n}\n');
  });

  test("a local without references is only deleted", async () => {
    const { edit, files: after } = await map(
      {
        ...CATALOG,
        [EINKAUF]: `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"

  // Zur Prüfung.
  local system tabelle "Tabelle" {}
}
`,
      },
      "element:einkauf.tabelle",
      "element:dms",
    );
    expect(after[EINKAUF]).toBe(`department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"
}
`);
    expect(edit.files.map(({ file }) => file)).toEqual([EINKAUF]);
  });

  test("a dropped duplicate keeps the comments of its list", async () => {
    const { files: after } = await map(
      {
        ...CATALOG,
        [EINKAUF]: `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in" {
    uses dms, // Verträge
      tabelle // Bewertung
  }

  local system tabelle "Tabelle" {}
}
`,
      },
      "element:einkauf.tabelle",
      "element:dms",
    );
    expect(after[EINKAUF]).toBe(`department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in" {
    uses dms // Verträge
      // Bewertung
  }
}
`);
  });
});

describe("mapLocal: interfaces and data", () => {
  test("a local interface: via lists", async () => {
    const files = {
      ...CATALOG,
      [EINKAUF]: `department einkauf "Einkauf" {
  local interface erp_ablage erp -> dms "Belege per Mail" {
    protocol manual
    carries bestellung
  }

  process p2p "Procure-to-Pay" {
    step ablegen "Ablegen" {
      system erp
      via erp_ablage
    }
    step pruefen "Prüfen" {
      system dms
      via erp_dms, erp_ablage
    }
  }
}
`,
    };
    const { edit, files: after } = await map(
      files,
      "interface:einkauf.erp_ablage",
      "interface:erp_dms",
    );
    expect(after[EINKAUF]).toBe(`department einkauf "Einkauf" {
  process p2p "Procure-to-Pay" {
    step ablegen "Ablegen" {
      system erp
      via erp_dms
    }
    step pruefen "Prüfen" {
      system dms
      via erp_dms
    }
  }
}
`);
    expect(edit.renamedKeys).toEqual({ "interface:einkauf.erp_ablage": "interface:erp_dms" });
  });

  test("a local masterData: carries, reads and writes", async () => {
    const files = {
      ...CATALOG,
      [EINKAUF]: `department einkauf "Einkauf" {
  local masterData lieferanten "Lieferantenliste" {
    leading dms
  }

  local interface erp_dms_liste erp -> dms "Liste" {
    carries lieferanten, bestellung
  }

  process p2p "Procure-to-Pay" {
    step pruefen "Prüfen" {
      system erp
      reads einkauf.lieferanten, lieferant
      writes lieferanten
    }
  }
}
`,
    };
    const { files: after, edit } = await map(files, "data:einkauf.lieferanten", "data:lieferant");
    expect(after[EINKAUF]).toBe(`department einkauf "Einkauf" {
  local interface erp_dms_liste erp -> dms "Liste" {
    carries lieferant, bestellung
  }

  process p2p "Procure-to-Pay" {
    step pruefen "Prüfen" {
      system erp
      reads lieferant
      writes lieferant
    }
  }
}
`);
    expect(edit.renamedKeys).toEqual({ "data:einkauf.lieferanten": "data:lieferant" });
  });

  test("a local transactionData", async () => {
    const files = {
      ...CATALOG,
      [EINKAUF]: `department einkauf "Einkauf" {
  local transactionData bestellliste "Bestellliste"

  process p2p "Procure-to-Pay" {
    step bestellen "Bestellen" {
      system erp
      writes bestellliste, bestellung
    }
  }
}
`,
    };
    const { files: after } = await map(files, "data:einkauf.bestellliste", "data:bestellung");
    expect(after[EINKAUF]).toBe(`department einkauf "Einkauf" {
  process p2p "Procure-to-Pay" {
    step bestellen "Bestellen" {
      system erp
      writes bestellung
    }
  }
}
`);
  });
});

describe("mapLocal: refusals", () => {
  const files = {
    ...CATALOG,
    [EINKAUF]: `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in" {
    uses tabelle.blatt
  }

  local system tabelle "Tabelle" {
    container blatt "Blatt"
  }
  local system ablage "Ablage" {}
  local system dms "DMS-Ablage" {}
  local masterData liste "Liste" {
    group kopf "Kopf"
  }
  local transactionData bestellliste "Bestellliste"

  process p2p "Procure-to-Pay" {
    step pruefen "Prüfen" {
      system ablage
      reads liste.kopf
    }
  }
}
`,
    [VERTRIEB]: `department vertrieb "Vertrieb" {
  local system notizen "Notizen" {}
}
`,
  };

  test("not_found: the local or the target is not declared", async () => {
    expect(await refusal(files, "element:einkauf.fehlt", "element:dms")).toEqual({
      reason: "not_found",
      params: { element: "element:einkauf.fehlt" },
    });
    expect(await refusal(files, "element:einkauf.ablage", "element:fehlt")).toEqual({
      reason: "not_found",
      params: { element: "element:fehlt" },
    });
  });

  test("not_department_owned: the element is not a local declaration", async () => {
    expect(await refusal(files, "element:erp.pps", "element:dms")).toEqual({
      reason: "not_department_owned",
      params: { element: "element:erp.pps" },
    });
    expect(await refusal(files, "element:einkauf.tabelle.blatt", "element:dms")).toEqual({
      reason: "not_department_owned",
      params: { element: "element:einkauf.tabelle.blatt" },
    });
  });

  test("wrong_kind: the target is no catalog element of the local's kind", async () => {
    const wrong = (local: MapLocal["local"], target: MapLocal["target"]) =>
      refusal(files, local, target).then(({ reason, params }) => `${reason} ${params.element}`);
    expect(await wrong("element:einkauf.ablage", "element:kunde")).toBe("wrong_kind element:kunde");
    expect(await wrong("element:einkauf.ablage", "element:erp.pps")).toBe(
      "wrong_kind element:erp.pps",
    );
    expect(await wrong("element:einkauf.ablage", "element:vertrieb.notizen")).toBe(
      "wrong_kind element:vertrieb.notizen",
    );
    expect(await wrong("data:einkauf.bestellliste", "data:lieferant")).toBe(
      "wrong_kind data:lieferant",
    );
    expect(await wrong("data:einkauf.liste", "data:bestellung")).toBe("wrong_kind data:bestellung");
  });

  test("part_references: a part of the local is referenced from outside", async () => {
    expect(await refusal(files, "element:einkauf.tabelle", "element:dms")).toEqual({
      reason: "part_references",
      params: {
        element: "element:einkauf.tabelle",
        part: "element:einkauf.tabelle.blatt",
        file: EINKAUF,
      },
    });
    expect(await refusal(files, "data:einkauf.liste", "data:lieferant")).toEqual({
      reason: "part_references",
      params: { element: "data:einkauf.liste", part: "data:einkauf.liste.kopf", file: EINKAUF },
    });
  });

  test("a part referenced only inside the local goes with it", async () => {
    const { files: after } = await map(
      {
        ...CATALOG,
        [EINKAUF]: `department einkauf "Einkauf" {
  local system tabelle "Tabelle" {
    container blatt "Blatt"
    container makro "Makro"
    blatt -> makro
  }
}
`,
      },
      "element:einkauf.tabelle",
      "element:dms",
    );
    expect(after[EINKAUF]).toBe('department einkauf "Einkauf" {\n}\n');
  });

  test("shadowed_reference: another local of the department hides the target", async () => {
    expect(await refusal(files, "element:einkauf.ablage", "element:dms")).toEqual({
      reason: "shadowed_reference",
      params: { element: "element:dms" },
    });
  });

  test("duplicate_declaration: a local declared twice, also in another file", async () => {
    const twice = {
      ...CATALOG,
      [EINKAUF]: `department einkauf "Einkauf" {
  uses ablage
  local system ablage "Ablage" {}
  local masterData liste "Liste" {}
}
`,
      "departments/einkauf/zweite.c4v": `department einkauf {
  local system ablage "Andere Ablage" {
    container ordner "Ordner"
  }
}
`,
    };
    expect(await refusal(twice, "element:einkauf.ablage", "element:dms")).toEqual({
      reason: "duplicate_declaration",
      params: { element: "element:einkauf.ablage", file: "departments/einkauf/zweite.c4v" },
    });
    const sameFile = {
      ...CATALOG,
      [EINKAUF]: `department einkauf "Einkauf" {
  local system ablage "Ablage" {}
  local system ablage "Ablage" {}
}
`,
    };
    expect(await refusal(sameFile, "element:einkauf.ablage", "element:dms")).toEqual({
      reason: "duplicate_declaration",
      params: { element: "element:einkauf.ablage", file: EINKAUF },
    });
    // Once only one copy is left, the map goes through.
    const { files: after } = await map(twice, "data:einkauf.liste", "data:lieferant");
    expect(after[EINKAUF]).not.toContain("liste");
  });

  test("file_has_errors: a file with a reference to rewrite has a syntax error", async () => {
    const broken = {
      ...CATALOG,
      [EINKAUF]: `department einkauf "Einkauf" {
  local system tabelle "Tabelle" {}
}
`,
      [VERTRIEB]: `department vertrieb "Vertrieb" {
  uses einkauf.tabelle
  role innendienst "Innendienst" {
    count
  }
}
`,
    };
    expect(await refusal(broken, "element:einkauf.tabelle", "element:dms")).toEqual({
      reason: "file_has_errors",
      params: { file: VERTRIEB },
    });
  });
});

describe("examples/muster-fertigung", () => {
  const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
  const sources: Record<string, string> = Object.fromEntries(
    readdirSync(workspace, { recursive: true, encoding: "utf8" })
      .map((path) => path.replaceAll("\\", "/"))
      .filter((path) => path.endsWith(".c4v"))
      .sort()
      .map((path) => [path, readFileSync(new URL(path, workspace), "utf8")]),
  );
  const einkauf = "departments/einkauf/einkauf.c4v";

  // The example is linked once and its spreadsheet mapped once for these cases, in `beforeAll`:
  // the cold start and the links are paid there, and each case checks one thing.
  let linked: LinkedWorkspace;
  let mapped: RoundTrip;
  let text: string;
  beforeAll(async () => {
    linked = await linkWorkspace(Object.entries(sources));
    mapped = await map(sources, "element:einkauf.lieferantenbewertung", "element:dms", linked);
    text = mapped.files[einkauf] ?? "";
  });

  test("maps the einkauf spreadsheet onto the DMS", () => {
    expect(mapped.edit.files.map(({ file }) => file)).toEqual([einkauf]);
    expect(mapped.edit.renamedKeys).toEqual({
      "element:einkauf.lieferantenbewertung": "element:dms",
    });
  });

  test("the spreadsheet's references name the DMS", () => {
    expect(text).toContain("    uses erp.einkauf, dms\n");
    expect(text).toContain('  local interface erp_bewertung erp -> dms "Umsätze je Lieferant" {\n');
  });

  test("the spreadsheet's declaration and comments are gone", () => {
    expect(text).not.toContain("lieferantenbewertung");
    expect(text).not.toContain("Shadow IT");
  });

  test("one blank line stays where the local stood between two blank lines", () => {
    expect(text).toContain(
      "    uses erp.einkauf, dms\n  }\n\n  // Expected findings C4V-LOC-001 (local)",
    );
    expect(text).not.toContain("\n\n\n");
  });

  test("maps the produktion shift plan onto the MES", () => {
    expect(
      planOperation(linked, mapLocal("element:produktion.schichtplan", "element:mes")),
    ).toMatchObject({
      files: [{ file: "departments/produktion/produktion.c4v" }],
      renamedKeys: { "element:produktion.schichtplan": "element:mes" },
    });
  });
});
