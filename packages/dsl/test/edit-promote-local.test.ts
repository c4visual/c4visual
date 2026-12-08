import { readdirSync, readFileSync } from "node:fs";
import {
  type Diagnostic,
  diagnosticsDelta,
  type EditFailure,
  type ElementKey,
  introducesErrors,
  merge,
  type PromoteLocal,
  type RenamedKeys,
  runRules,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModels,
  convertTextBlock,
  isEditFailure,
  type LinkedWorkspace,
  linkWorkspace,
  planOperation,
} from "../src/index.js";
import { type RoundTrip, roundTrip } from "./edit-helpers.js";
import { link, targets } from "./link-helpers.js";

const SYSTEMS = "catalog/systems.c4v";
const OT = "catalog/ot.c4v";
const DATA = "catalog/masterdata.c4v";
const INTERFACES = "catalog/interfaces.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

type Options = Omit<PromoteLocal, "op" | "local">;

function promoteLocal(local: PromoteLocal["local"], options: Options = {}): PromoteLocal {
  return { op: "promoteLocal", local, ...options };
}

/**
 * Plans, applies and checks the promote (round-trip harness: no new SYN/REF finding, text
 * outside the edits unchanged). Not idempotent: once promoted, the local is gone (`not_found`).
 * `linked` is the link of `files` when the test has it.
 */
function promote(
  files: Readonly<Record<string, string>>,
  local: PromoteLocal["local"],
  options: Options = {},
  linked?: LinkedWorkspace,
): Promise<RoundTrip> {
  return roundTrip(
    files,
    (workspace) => {
      const result = planOperation(workspace, promoteLocal(local, options));
      if (isEditFailure(result)) throw new Error(`promoteLocal: ${JSON.stringify(result)}`);
      return result;
    },
    { idempotent: false, ...(linked === undefined ? {} : { linked }) },
  );
}

async function refusal(
  files: Readonly<Record<string, string>>,
  local: PromoteLocal["local"],
  options: Options = {},
): Promise<EditFailure> {
  const result = planOperation(await link(files), promoteLocal(local, options));
  if (!isEditFailure(result)) throw new Error("expected a refusal");
  return result;
}

/** Linking findings, the merge's and every model rule's: the compile without BPMN. */
function findings(linked: LinkedWorkspace): Diagnostic[] {
  const { model, diagnostics } = merge(buildPartialModels(linked));
  return [...linked.diagnostics, ...diagnostics, ...runRules(model)];
}

/**
 * Every element of the model without its provenance, keys mapped through `renamedKeys`, sorted
 * by key: what a promote may not change beyond the key and the review flag.
 */
function elements(linked: LinkedWorkspace, renamedKeys: RenamedKeys = {}): unknown[] {
  const renamed: Readonly<Record<string, string>> = renamedKeys;
  const all = buildPartialModels(linked).flatMap((partial) => partial.elements);
  return JSON.parse(JSON.stringify(all), (key, value: unknown) =>
    key === "provenance"
      ? undefined
      : typeof value === "string" && Object.hasOwn(renamed, value)
        ? renamed[value]
        : value,
  ).sort((a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

const CATALOG: Readonly<Record<string, string>> = {
  [SYSTEMS]: `system erp "ERP" {
  module pps "PPS"
}

system dms "DMS" {}
`,
  [OT]: `system mes "MES" {}
`,
  [DATA]: `masterData lieferant "Lieferantenstamm" {
  group bewertung "Bewertung" {
    leading einkauf.tabelle
    consumers erp, einkauf.tabelle.blatt
  }
}
`,
};

describe("promoteLocal: a local system", () => {
  const files = {
    ...CATALOG,
    [EINKAUF]: `department einkauf "Einkauf" {
  uses tabelle "Bewertung" // bleibt

  role einkaeufer "Einkäufer/in" {
    uses erp, tabelle, tabelle.blatt
  }

  // Die Lieferantenbewertung.
  // Zweite Zeile.
  local system tabelle "Bewertung.xlsx" {
    description """
      Jährliche Bewertung
        nach Qualität
      """
    category spreadsheet
    /* Ein Blatt
       pro Jahr */
    container blatt "Blatt" {
      technology "Excel"
    }
    container makro "Makro"
    blatt -> makro
  } // Ende

  local interface erp_tabelle erp -> tabelle "Export" {
    protocol manual
  }
}
`,
    [VERTRIEB]: `department vertrieb "Vertrieb" {
  role innendienst "Innendienst" {
    uses einkauf.tabelle, einkauf.tabelle.blatt
  }
}
`,
  };

  // The fixture is linked and promoted once for these cases, in `beforeAll`: the cold start is paid
  // there, and each case checks one thing.
  let before: LinkedWorkspace;
  let promoted: RoundTrip;
  beforeAll(async () => {
    before = await link(files);
    promoted = await promote(files, "element:einkauf.tabelle", {}, before);
  });

  test("moves the declaration with its parts and comments, without local, re-indented, after its id neighbour", () => {
    // After `erp`, the greatest smaller system id, in front of `dms`.
    expect(promoted.files[SYSTEMS]).toBe(`system erp "ERP" {
  module pps "PPS"
}

// Die Lieferantenbewertung.
// Zweite Zeile.
system tabelle "Bewertung.xlsx" {
  description """
    Jährliche Bewertung
      nach Qualität
    """
  category spreadsheet
  owner einkauf
  /* Ein Blatt
     pro Jahr */
  container blatt "Blatt" {
    technology "Excel"
  }
  container makro "Makro"
  blatt -> makro
} // Ende

system dms "DMS" {}
`);
    const target = promoted.edit.files.find(({ file }) => file === SYSTEMS);
    expect(target?.edits).toHaveLength(1);
    expect(target?.edits[0]?.range.start).toEqual(target?.edits[0]?.range.end);
  });

  test("the department keeps everything but the local", () => {
    expect(promoted.files[EINKAUF]).toBe(`department einkauf "Einkauf" {
  uses tabelle "Bewertung" // bleibt

  role einkaeufer "Einkäufer/in" {
    uses erp, tabelle, tabelle.blatt
  }

  local interface erp_tabelle erp -> tabelle "Export" {
    protocol manual
  }
}
`);
  });

  test("renamedKeys maps the local and its parts to their catalog keys", () => {
    expect(promoted.edit.renamedKeys).toEqual({
      "element:einkauf.tabelle": "element:tabelle",
      "element:einkauf.tabelle.blatt": "element:tabelle.blatt",
      "element:einkauf.tabelle.makro": "element:tabelle.makro",
    });
  });

  test("the plan edits the referring files and creates none", () => {
    expect(promoted.edit.files.map(({ file }) => file)).toEqual([DATA, SYSTEMS, EINKAUF, VERTRIEB]);
    expect(promoted.edit.creates).toEqual([]);
  });

  test("other departments and the catalog get the new path", () => {
    expect(promoted.files[VERTRIEB]).toContain("    uses tabelle, tabelle.blatt\n");
    expect(promoted.files[DATA]).toContain(
      "    leading tabelle\n    consumers erp, tabelle.blatt\n",
    );
  });

  test("every reference resolves to the new keys, the department's own included", () => {
    const { linked } = promoted;
    expect(targets(linked, EINKAUF, "tabelle")).toEqual([
      "element:tabelle",
      "element:tabelle",
      "element:tabelle",
    ]);
    expect(targets(linked, EINKAUF, "tabelle.blatt")).toEqual(["element:tabelle.blatt"]);
    expect(targets(linked, VERTRIEB, "tabelle.blatt")).toEqual(["element:tabelle.blatt"]);
    expect(targets(linked, SYSTEMS, "makro")).toEqual(["element:tabelle.makro"]);
  });

  test("only the key and the review flag change", () => {
    expect(elements(promoted.linked)).toEqual(elements(before, promoted.edit.renamedKeys));
  });

  test("the text block keeps its value; the department becomes the owner", () => {
    const system = buildPartialModels(promoted.linked)
      .flatMap(({ elements }) => elements)
      .find(({ key }) => key === "element:tabelle");
    expect(system).toMatchObject({
      description: convertTextBlock(
        '"""\n      Jährliche Bewertung\n        nach Qualität\n      """',
      ),
      owner: "org:einkauf",
      provenance: { file: SYSTEMS, local: false },
    });
    expect(system?.provenance).not.toHaveProperty("department");
  });

  test("an owner that is written stays, and the department's references keep resolving", async () => {
    const { files: after } = await promote(
      {
        [SYSTEMS]: CATALOG[SYSTEMS] ?? "",
        [EINKAUF]: `department einkauf "Einkauf" {
  local system tabelle "Tabelle" {
    owner it
    category spreadsheet
  }
}
`,
        "departments/it/it.c4v": 'department it "IT" {}\n',
      },
      "element:einkauf.tabelle",
    );
    expect(after[SYSTEMS]).toContain(
      'system tabelle "Tabelle" {\n  owner it\n  category spreadsheet\n}\n',
    );
  });

  test("another id: every reference gets it", async () => {
    const taken = {
      ...CATALOG,
      [SYSTEMS]: `${CATALOG[SYSTEMS]}
system tabelle "Andere Tabelle" {}
`,
    };
    expect(
      await refusal({ ...taken, [EINKAUF]: files[EINKAUF] }, "element:einkauf.tabelle"),
    ).toEqual({
      reason: "id_taken",
      params: { id: "tabelle", element: "element:tabelle", suggestion: "tabelle_2" },
    });
    const { edit, files: after } = await promote(
      { ...taken, [EINKAUF]: files[EINKAUF] ?? "", [VERTRIEB]: files[VERTRIEB] ?? "" },
      "element:einkauf.tabelle",
      { id: "bewertung" },
    );
    expect(after[EINKAUF]).toContain('  uses bewertung "Bewertung" // bleibt\n');
    expect(after[EINKAUF]).toContain("    uses erp, bewertung, bewertung.blatt\n");
    expect(after[EINKAUF]).toContain('  local interface erp_tabelle erp -> bewertung "Export" {\n');
    expect(after[VERTRIEB]).toContain("    uses bewertung, bewertung.blatt\n");
    expect(after[DATA]).toContain("    leading bewertung\n");
    expect(after[SYSTEMS]).toContain('\nsystem bewertung "Bewertung.xlsx" {\n');
    expect(edit.renamedKeys).toMatchObject({
      "element:einkauf.tabelle": "element:bewertung",
      "element:einkauf.tabelle.blatt": "element:bewertung.blatt",
    });
  });
});

describe("promoteLocal: target files and formatting", () => {
  test("the kind's file has the most declarations of it; tabs, CRLF and four spaces", async () => {
    const catalog = "catalog/it/systeme.c4v";
    const { files: after } = await promote(
      {
        [catalog]:
          'system erp "ERP" {\n    category erp\n}\n\nsystem dms "DMS" {\n    category dms\n}\n',
        [OT]: 'system mes "MES" {}\n',
        [EINKAUF]:
          'department einkauf "Einkauf" {\r\n\tlocal system liste "Liste" {\r\n\t\tcategory spreadsheet\r\n\t\tcontainer blatt "Blatt" {\r\n\t\t\ttechnology "Excel"\r\n\t\t}\r\n\t}\r\n}\r\n',
      },
      "element:einkauf.liste",
    );
    expect(after[catalog]).toBe(`system erp "ERP" {
    category erp
}

system liste "Liste" {
    category spreadsheet
    owner einkauf
    container blatt "Blatt" {
        technology "Excel"
    }
}

system dms "DMS" {
    category dms
}
`);
    expect(after[EINKAUF]).toBe('department einkauf "Einkauf" {\r\n}\r\n');
  });

  test("a new catalog file; a brace-less interface gets a block for its owner", async () => {
    const file = "catalog/neu/schnittstellen.c4v";
    const { edit, files: after } = await promote(
      {
        [SYSTEMS]: CATALOG[SYSTEMS] ?? "",
        [EINKAUF]: `department einkauf "Einkauf" {
  /** Täglich per Mail. */
  local interface erp_dms erp -> dms "Belege per Mail"
}
`,
      },
      "interface:einkauf.erp_dms",
      { file },
    );
    expect(edit.creates).toEqual([
      {
        file,
        text: '/** Täglich per Mail. */\ninterface erp_dms erp -> dms "Belege per Mail" {\n  owner einkauf\n}\n',
      },
    ]);
    expect(after[EINKAUF]).toBe('department einkauf "Einkauf" {\n}\n');
    expect(edit.renamedKeys).toEqual({ "interface:einkauf.erp_dms": "interface:erp_dms" });
  });

  test("without a file of the kind: the default file, created", async () => {
    const { edit } = await promote(
      {
        [SYSTEMS]: 'system erp "ERP" {}\n',
        [EINKAUF]:
          'department einkauf "Einkauf" {\n  local interface x erp -> erp "X" { protocol manual }\n}\n',
      },
      "interface:einkauf.x",
    );
    expect(edit.creates).toEqual([
      {
        file: INTERFACES,
        text: 'interface x erp -> erp "X" { protocol manual owner einkauf }\n',
      },
    ]);
  });

  test("a local masterData with groups, and a transactionData (no owner)", async () => {
    const files = {
      ...CATALOG,
      [DATA]:
        'masterData material "Material" {\n  leading erp\n}\n\ntransactionData auftrag "Auftrag"\n',
      [EINKAUF]: `department einkauf "Einkauf" {
  local masterData liste "Liste" {
    group kopf "Kopf" { leading erp }
  }
  local transactionData bestellliste "Bestellliste"

  process p2p "Procure-to-Pay" {
    step pruefen "Prüfen" {
      system erp
      reads liste.kopf
      writes bestellliste
    }
  }
}
`,
      [VERTRIEB]: `department vertrieb "Vertrieb" {
  local interface erp_liste erp -> dms "Liste" {
    carries einkauf.liste.kopf, einkauf.bestellliste
  }
}
`,
    };
    // C4V-ID-003: a data object does not take a department's id either.
    expect(await refusal(files, "data:einkauf.liste", { id: "vertrieb" })).toMatchObject({
      reason: "id_taken",
      params: { id: "vertrieb", element: "org:vertrieb", suggestion: "vertrieb_2" },
    });
    // Among the masterData declarations: before `material`, the smallest id (none is smaller).
    const data = await promote(files, "data:einkauf.liste");
    expect(data.files[DATA]).toBe(`masterData liste "Liste" {
  owner einkauf
  group kopf "Kopf" { leading erp }
}

masterData material "Material" {
  leading erp
}

transactionData auftrag "Auftrag"
`);
    expect(data.files[VERTRIEB]).toContain("    carries liste.kopf, einkauf.bestellliste\n");
    expect(data.edit.renamedKeys).toEqual({
      "data:einkauf.liste": "data:liste",
      "data:einkauf.liste.kopf": "data:liste.kopf",
    });

    // Among the transactionData declarations: after `auftrag`.
    const transaction = await promote(data.files, "data:einkauf.bestellliste");
    expect(transaction.files[DATA]).toMatch(
      /\ntransactionData auftrag "Auftrag"\n\ntransactionData bestellliste "Bestellliste"\n$/,
    );
    expect(transaction.files[VERTRIEB]).toContain("    carries liste.kopf, bestellliste\n");
    expect(transaction.files[EINKAUF]).toContain(
      "      reads liste.kopf\n      writes bestellliste\n",
    );
  });

  test("a local in a one-line department block", async () => {
    const { files: after } = await promote(
      {
        [SYSTEMS]: CATALOG[SYSTEMS] ?? "",
        [EINKAUF]: 'department einkauf "Einkauf" { local system t "T" { category x } }\n',
      },
      "element:einkauf.t",
    );
    expect(after[EINKAUF]).toBe('department einkauf "Einkauf" { }\n');
    expect(after[SYSTEMS]).toBe(
      'system erp "ERP" {\n  module pps "PPS"\n}\n\nsystem t "T" { category x owner einkauf }\n\nsystem dms "DMS" {}\n',
    );
  });

  test("a file without a declaration of the keyword gets it at its end; an interface among the interfaces", async () => {
    const files = {
      [SYSTEMS]: CATALOG[SYSTEMS] ?? "",
      [INTERFACES]:
        '// Schnittstellen\ninterface erp_dms erp -> dms "Belege"\ninterface dms_erp dms -> erp "Status"\n',
      [EINKAUF]: `department einkauf "Einkauf" {
  local system liste "Liste" {}
  // Export am Monatsende.
  local interface erp_liste erp -> liste "Export" { protocol manual }
  local interface a_liste dms -> liste "Ablage" { protocol manual }
}
`,
    };
    // `file` names the interfaces file, which declares no system: appended.
    const system = await promote(files, "element:einkauf.liste", { file: INTERFACES });
    expect(system.files[INTERFACES]).toBe(
      `${files[INTERFACES]}\nsystem liste "Liste" { owner einkauf }\n`,
    );
    // After `erp_dms`, the greatest smaller interface id, with its comment; lines written without
    // a blank line between them get one to each side of the new declaration.
    const middle = await promote(system.files, "interface:einkauf.erp_liste");
    expect(middle.files[INTERFACES]).toBe(
      [
        "// Schnittstellen",
        'interface erp_dms erp -> dms "Belege"',
        "",
        "// Export am Monatsende.",
        'interface erp_liste erp -> liste "Export" { protocol manual owner einkauf }',
        "",
        'interface dms_erp dms -> erp "Status"',
        "",
        'system liste "Liste" { owner einkauf }',
        "",
      ].join("\n"),
    );
    // No smaller id: before `dms_erp`, the smallest one.
    const first = await promote(middle.files, "interface:einkauf.a_liste");
    expect(first.files[INTERFACES]).toContain(
      'owner einkauf }\n\ninterface a_liste dms -> liste "Ablage" { protocol manual owner einkauf }\n\ninterface dms_erp dms -> erp "Status"\n',
    );
    expect(first.files[EINKAUF]).toBe('department einkauf "Einkauf" {\n}\n');
  });
});

// Following the statement order of the example catalog: `owner` goes
// after the last of a system's description, category and vendor (an interface's description,
// protocol, format, trigger, middleware and carries; a masterData's description and key), else
// first, before level, tags, groups and parts.
describe("promoteLocal: where the owner goes", () => {
  test("a system: after a description written last, before level, tags and parts", async () => {
    const { files: after } = await promote(
      {
        [SYSTEMS]: CATALOG[SYSTEMS] ?? "",
        [EINKAUF]: `department einkauf "Einkauf" {
  local system tabelle "Tabelle" {
    category spreadsheet
    vendor "Microsoft"
    description "Bewertung"
    level 4
    tags "excel"
    container blatt "Blatt"
  }
}
`,
      },
      "element:einkauf.tabelle",
    );
    expect(after[SYSTEMS]).toContain(`
system tabelle "Tabelle" {
  category spreadsheet
  vendor "Microsoft"
  description "Bewertung"
  owner einkauf
  level 4
  tags "excel"
  container blatt "Blatt"
}
`);
  });

  test("no category, vendor or description: the first statement", async () => {
    const { files: after } = await promote(
      {
        [SYSTEMS]: CATALOG[SYSTEMS] ?? "",
        [EINKAUF]: `department einkauf "Einkauf" {
  local system tabelle "Tabelle" {
    level 4
    tags "excel"
    // Ein Blatt.
    container blatt "Blatt"
  }
}
`,
      },
      "element:einkauf.tabelle",
    );
    expect(after[SYSTEMS]).toContain(`
system tabelle "Tabelle" {
  owner einkauf
  level 4
  tags "excel"
  // Ein Blatt.
  container blatt "Blatt"
}
`);
  });

  test("an interface after its carries, a masterData after its key, before tags", async () => {
    const files = {
      ...CATALOG,
      [EINKAUF]: `department einkauf "Einkauf" {
  local interface erp_dms erp -> dms "Belege" {
    protocol file
    carries lieferant
    tags "nachts"
  }
  local masterData liste "Liste" {
    key "Nummer"
    leading erp
    tags "klein"
  }
}
`,
    };
    const { files: interfaces } = await promote(files, "interface:einkauf.erp_dms");
    expect(interfaces[INTERFACES]).toBe(`interface erp_dms erp -> dms "Belege" {
  protocol file
  carries lieferant
  owner einkauf
  tags "nachts"
}
`);
    const { files: data } = await promote(interfaces, "data:einkauf.liste");
    expect(data[DATA]).toContain(`
masterData liste "Liste" {
  key "Nummer"
  owner einkauf
  leading erp
  tags "klein"
}
`);
  });
});

describe("promoteLocal: the change's findings", () => {
  test("a local's own error stays inherited: only C4V-LOC-001 is resolved", async () => {
    // The group has no leading system (C4V-MD-001, an error); the promote moves it to the catalog.
    const files = {
      [SYSTEMS]: 'system erp "ERP" {}\n',
      [EINKAUF]: `department einkauf "Einkauf" {
  local masterData liste "Liste" {
    group kopf "Kopf" {
      consumers erp
    }
  }
}
`,
    };
    const before = await link(files);
    expect(findings(before).map(({ code }) => code)).toContain("C4V-MD-001");
    const { edit, linked } = await promote(files, "data:einkauf.liste");
    expect(findings(linked).find(({ code }) => code === "C4V-MD-001")?.source?.file).toBe(DATA);
    const delta = diagnosticsDelta(findings(before), findings(linked), {
      renamedKeys: edit.renamedKeys,
    });
    expect(delta.introduced).toEqual([]);
    expect(delta.resolved.map(({ code, target }) => `${code} ${target}`)).toEqual([
      "C4V-LOC-001 data:einkauf.liste",
    ]);
    expect(introducesErrors(delta)).toBe(false);
  });
});

describe("promoteLocal: refusals", () => {
  const files = {
    ...CATALOG,
    [EINKAUF]: `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in" {
    uses tabelle
  }

  local system tabelle "Tabelle" {
    container blatt "Blatt"
  }
  local interface erp_tabelle erp -> tabelle "Export"
  local masterData liste "Liste" {
    leading tabelle
  }
  local system notizen "Notizen" {}
}
`,
    [VERTRIEB]: `department vertrieb "Vertrieb" {
  uses einkauf.notizen
  local system notizen "Vertriebsnotizen" {}
}
`,
  };

  test("not_found: the local is not declared, or the file is no catalog file", async () => {
    expect(await refusal(files, "element:einkauf.fehlt")).toEqual({
      reason: "not_found",
      params: { element: "element:einkauf.fehlt" },
    });
    for (const file of ["departments/einkauf/neu.c4v", "catalog/neu.txt", "catalog/../x.c4v"]) {
      expect(await refusal(files, "element:einkauf.tabelle", { file })).toEqual({
        reason: "not_found",
        params: { file },
      });
    }
  });

  test("not_department_owned: a catalog element, a part, a role", async () => {
    for (const element of [
      "element:erp",
      "element:einkauf.tabelle.blatt",
      "role:einkauf.einkaeufer",
    ] as const) {
      expect(await refusal(files, element as PromoteLocal["local"])).toEqual({
        reason: "not_department_owned",
        params: { element },
      });
    }
  });

  test("id_taken: a catalog id, a department id, a reserved word, no identifier", async () => {
    const taken = (id: string) =>
      refusal(files, "element:einkauf.tabelle", { id }).then(({ reason, params }) => ({
        reason,
        params,
      }));
    expect(await taken("dms")).toEqual({
      reason: "id_taken",
      params: { id: "dms", element: "element:dms", suggestion: "dms_2" },
    });
    // C4V-ID-003: `vertrieb.x` would name a part and the department's local alike.
    expect(await taken("vertrieb")).toEqual({
      reason: "id_taken",
      params: { id: "vertrieb", element: "org:vertrieb", suggestion: "vertrieb_2" },
    });
    expect(await taken("system")).toEqual({
      reason: "invalid_id",
      params: { id: "system", suggestion: "system_2" },
    });
    expect(await taken("Neue Tabelle")).toEqual({
      reason: "invalid_id",
      params: { id: "Neue Tabelle", suggestion: "neue_tabelle" },
    });
  });

  test("depends_on_local: the catalog must not refer to a department's local", async () => {
    expect(await refusal(files, "interface:einkauf.erp_tabelle")).toEqual({
      reason: "depends_on_local",
      params: { element: "interface:einkauf.erp_tabelle", local: "element:einkauf.tabelle" },
    });
    expect(await refusal(files, "data:einkauf.liste")).toEqual({
      reason: "depends_on_local",
      params: { element: "data:einkauf.liste", local: "element:einkauf.tabelle" },
    });
  });

  test("shadowed_reference: another department's local of the same id hides the new key", async () => {
    expect(await refusal(files, "element:einkauf.notizen")).toEqual({
      reason: "shadowed_reference",
      params: { element: "element:notizen" },
    });
  });

  test("duplicate_declaration: a local declared twice, also in another file", async () => {
    const second = "departments/einkauf/zweite.c4v";
    const twice = {
      ...files,
      [second]: `department einkauf {
  local system notizen "Andere Notizen" {}
  local system tabelle "Zweite Tabelle" {}
}
`,
    };
    expect(await refusal(twice, "element:einkauf.tabelle")).toEqual({
      reason: "duplicate_declaration",
      params: { element: "element:einkauf.tabelle", file: second },
    });
    // The id the promote would give does not matter: the second copy keeps the old key.
    expect(await refusal(twice, "element:einkauf.notizen", { id: "notizblock" })).toEqual({
      reason: "duplicate_declaration",
      params: { element: "element:einkauf.notizen", file: second },
    });
  });

  test("file_has_errors: the catalog file has a syntax error", async () => {
    const broken = { ...files, [SYSTEMS]: `${CATALOG[SYSTEMS]}system x "X" {\n  vendor\n}\n` };
    expect(await refusal(broken, "element:einkauf.tabelle")).toEqual({
      reason: "file_has_errors",
      params: { file: SYSTEMS },
    });
  });

  test("a promoted local's dependents can follow it", async () => {
    const system = await promote(files, "element:einkauf.tabelle");
    const linked = await link(system.files);
    const result = planOperation(linked, promoteLocal("interface:einkauf.erp_tabelle"));
    expect(result).toMatchObject({
      renamedKeys: { "interface:einkauf.erp_tabelle": "interface:erp_tabelle" },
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

  // The example is linked once, and its spreadsheet and then the spreadsheet's interface are
  // promoted once for these cases, in `beforeAll`: the cold start and the links are paid there,
  // and each case checks one thing.
  const key: ElementKey = "element:einkauf.lieferantenbewertung";
  const local: ElementKey = "interface:einkauf.erp_bewertung";
  let before: LinkedWorkspace;
  let system: RoundTrip;
  let promoted: RoundTrip;
  beforeAll(async () => {
    before = await linkWorkspace(Object.entries(sources));
    system = await promote(sources, key, {}, before);
    promoted = await promote(system.files, local, {}, system.linked);
  });

  test("promotes the einkauf spreadsheet into the catalog's systems file", () => {
    expect(system.edit.files.map(({ file }) => file)).toEqual([SYSTEMS, einkauf]);
    expect(system.edit.renamedKeys).toEqual({ [key]: "element:lieferantenbewertung" });
    // After `erp`, the greatest smaller system id: in front of `crm`, the example's
    // second system. One insertion; the file's other lines stay.
    expect(system.files[SYSTEMS]).toMatch(
      /\n\}\n\n\/\/ Shadow IT: [^\n]*\n\/\/ [^\n]*\nsystem lieferantenbewertung "Lieferantenbewertung.xlsx" \{\n {2}description "[^"]*"\n {2}category spreadsheet\n {2}owner einkauf\n\}\n\nsystem crm "CRM" \{\n/,
    );
    const [insertion, ...more] =
      system.edit.files.find(({ file }) => file === SYSTEMS)?.edits ?? [];
    expect(more).toEqual([]);
    expect(insertion?.range.start).toEqual(insertion?.range.end);
    expect(system.files[SYSTEMS]?.replace(insertion?.newText ?? "", "")).toBe(sources[SYSTEMS]);
  });

  test("the einkauf file keeps its references to the promoted spreadsheet", () => {
    expect(system.files[einkauf]).toContain("    uses erp.einkauf, dms, lieferantenbewertung\n");
    expect(system.files[einkauf]).toContain(
      '  local interface erp_bewertung erp -> lieferantenbewertung "Umsätze je Lieferant" {\n',
    );
  });

  test("promoting the spreadsheet changes only its key and review flag", () => {
    expect(elements(system.linked)).toEqual(elements(before, system.edit.renamedKeys));
  });

  test("promoting the spreadsheet: the delta only resolves C4V-LOC-001", () => {
    const delta = diagnosticsDelta(findings(before), findings(system.linked), {
      renamedKeys: system.edit.renamedKeys,
    });
    expect(delta.introduced).toEqual([]);
    expect(delta.resolved.map(({ code, target }) => `${code} ${target}`)).toEqual([
      `C4V-LOC-001 ${key}`,
    ]);
  });

  test("its interface can follow; the gate sees no new error", () => {
    const delta = diagnosticsDelta(findings(system.linked), findings(promoted.linked), {
      renamedKeys: promoted.edit.renamedKeys,
    });
    expect(delta.introduced).toEqual([]);
    expect(delta.resolved.map(({ code }) => code)).toEqual(["C4V-LOC-001"]);
    expect(promoted.files[INTERFACES]).toContain(
      '\ninterface erp_bewertung erp -> lieferantenbewertung "Umsätze je Lieferant" {\n',
    );
  });

  test("promoting the manual interface keeps its C4V-IF-002 unchanged", () => {
    // The finding moves with the declaration from the Einkauf file to the catalog: it is the
    // element's own finding, so it stays inherited, neither introduced nor resolved.
    expect(promoted.edit.renamedKeys).toEqual({ [local]: "interface:erp_bewertung" });
    const if002 = (diagnostics: readonly Diagnostic[]) =>
      diagnostics
        .filter(({ code, target }) => code === "C4V-IF-002" && target?.endsWith("erp_bewertung"))
        .map(({ target, params, source }) => ({ target, params, file: source?.file }));
    const previous = findings(system.linked);
    const after = findings(promoted.linked);
    expect(if002(previous)).toEqual([
      { target: local, params: { interface: local }, file: einkauf },
    ]);
    expect(if002(after)).toEqual([
      {
        target: "interface:erp_bewertung",
        params: { interface: "interface:erp_bewertung" },
        file: INTERFACES,
      },
    ]);

    const delta = diagnosticsDelta(previous, after, { renamedKeys: promoted.edit.renamedKeys });
    expect(delta.introduced).toEqual([]);
    expect(delta.resolved.map(({ code, target }) => `${code} ${target}`)).toEqual([
      `C4V-LOC-001 ${local}`,
    ]);
    // Without the renamed keys the move reads as a new finding and a resolved one.
    const unmapped = diagnosticsDelta(previous, after);
    expect(if002(unmapped.introduced)).toHaveLength(1);
    expect(if002(unmapped.resolved)).toHaveLength(1);
  });

  test("promotes the produktion shift plan", () => {
    expect(planOperation(before, promoteLocal("element:produktion.schichtplan"))).toMatchObject({
      files: [{ file: SYSTEMS }, { file: "departments/produktion/produktion.c4v" }],
      renamedKeys: { "element:produktion.schichtplan": "element:schichtplan" },
    });
  });
});
