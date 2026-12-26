import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { compile } from "@c4visual/engine";
import { type DiagnosticCode, diagnosticParams } from "@c4visual/i18n";
import {
  type Diagnostic,
  documentFileOf,
  type FileSet,
  isDocumentPath,
  portfolioDateFindings,
  storedText,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { EXAMPLE } from "./helpers";

// The params contract: packages/dsl and packages/model cannot import packages/i18n, so the
// params a rule emits are checked here, in a package that depends on both the engine and i18n.
// Every diagnostic of the golden example and of the broken fixtures below carries exactly the
// params `diagnosticParams[code]` lists, plus at most the optional hints the type
// `DiagnosticParams` allows: `suggestion` on any code, `manualInterfaces` on C4V-PR-003, `prefix`
// on C4V-REF-001, `named` on C4V-REF-002, `file` on C4V-DOC-001.

/** The hint params a diagnostic may carry besides its contract (`DiagnosticParams` of i18n). */
function optionalParams(code: string): readonly string[] {
  if (code === "C4V-DOC-001") return ["file", "suggestion"];
  if (code === "C4V-PR-003") return ["manualInterfaces", "suggestion"];
  if (code === "C4V-REF-002") return ["named", "suggestion"];
  return code === "C4V-REF-001" ? ["prefix", "suggestion"] : ["suggestion"];
}

/** The example workspace as the workspace package reads it: POSIX paths, in path order. */
function readExample(): FileSet {
  const paths = readdirSync(EXAMPLE, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => statSync(join(EXAMPLE, name)).isFile())
    .sort();
  return new Map(paths.map((path) => [path, readFileSync(join(EXAMPLE, path), "utf8")]));
}

const CONFIG = `{ "dslVersion": "0" }`;

/** Two tasks in a row; `ok` maps only `Task_A` (C4V-PR-004), nothing names a copy (C4V-PR-008). */
const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs" targetNamespace="urn:test">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="Start"><bpmn:outgoing>F1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="Task_A" name="A"><bpmn:incoming>F1</bpmn:incoming><bpmn:outgoing>F2</bpmn:outgoing></bpmn:task>
    <bpmn:task id="Task_B" name="B"><bpmn:incoming>F2</bpmn:incoming></bpmn:task>
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Task_A" />
    <bpmn:sequenceFlow id="F2" sourceRef="Task_A" targetRef="Task_B" />
  </bpmn:process>
</bpmn:definitions>
`;

/**
 * Broken workspaces that, with the example, raise every code of spec §15 (the comments name the
 * codes). One workspace holds most of them, since errors do not stop the compile; C4V-ORG-002
 * (no company) and C4V-FILE-005 (no `c4visual.json`, nothing else compiled) need their own.
 */
const FIXTURES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  broken: {
    "c4visual.json": CONFIG,
    "catalog/org.c4v": `company acme "Acme" {
  site werk_a "Werk A"
}
`,
    "catalog/systems.c4v": `system erp "ERP" {
  owner it
  level 4
  module pps "PPS" {}
}
// C4V-REF-003: a relationship to a part of another system; C4V-VAL-002 (a category close to crm).
system crm "CRM" {
  owner it
  level 4
  category crmm
  container web "Web" {}
  web -> erp.pps "ruft auf"
  // C4V-REF-001 with the hint prefix (element:erp).
  web -> erp.fehlt
}
// C4V-ID-002 (with a suggestion), C4V-SYS-001, C4V-SYS-002.
system Bad_Id "Bad" {}
// C4V-ID-001.
system erp "Doppelt" {}
// C4V-REF-001 (with a suggestion), C4V-VAL-001 (level), C4V-SYN-002 (a second level).
system mes "MES" {
  owner itt
  level 9
  level 4
}
`,
    "catalog/ot.c4v": `// C4V-VAL-001 (kind, with a suggestion).
asset sps "SPS" {
  kind plcc
  level 1
}
// C4V-OT-001, C4V-IF-001.
interface sps_erp sps -> erp "Direkt" {
  protocol opcua
}
// C4V-IF-002, C4V-IF-003.
interface erp_erp erp -> erp "Selbst" {
  protocol manual
  carries material
}
// Documents the Medienbruch of process p: C4V-PR-003 with manualInterfaces.
interface erp_crm_auftrag erp -> crm "Abtippen" {
  protocol manual
  carries auftrag
}
`,
    "catalog/data.c4v": `// C4V-MD-001 (group a), C4V-MD-002 (group b), C4V-MD-003 (mes).
masterData material "Material" {
  group a "A" {
    maintainedBy it
  }
  group b "B" {
    leading erp
    leading crm
  }
  consumers mes
}
// C4V-REF-002.
masterData kunde "Kunde" {
  leading it
}
// C4V-MD-004.
masterData lieferant "Lieferant" {
  leading einkauf.tabelle
}
// C4V-MD-005; C4V-MD-006 (an object-level field beside the group).
masterData artikel "Artikel" {
  leading erp
  group c "C" { leading erp }
  field nummer "Artikelnummer"
}
transactionData auftrag "Auftrag" {}
// C4V-MD-009 (the key label names no key field); C4V-MD-010 (an attributes entry is a field).
masterData kostenstelle "Kostenstelle" {
  key "Kostenstellennummer"
  leading erp
  attributes "Bezeichnung"
  field bezeichnung "Bezeichnung"
}
// C4V-MD-007 (a partOf cycle); C4V-MD-008 (fields, no key field of its own).
transactionData kopf "Kopf" {
  partOf zeile
  field nummer "Nummer" { key }
}
transactionData zeile "Zeile" {
  partOf kopf
  field menge "Menge"
}
// A periodic snapshot for C4V-KPI-006.
transactionData bestand "Bestand" {
  snapshot periodic
  field stichtag "Stichtag" { key  type date }
}
// Field paths (spec 1.1) for C4V-KPI-004, C4V-KPI-009, C4V-KPI-013 and C4V-KPI-015.
transactionData beleg "Beleg" {
  field nummer "Belegnummer" { key }
  field datum "Belegdatum" { type date }
  field betrag "Betrag" { type amount  unit waehrung }
  field waehrung "Währung" { type code }
  field art "Belegart" { type code  value "A" }
}
// C4V-KPI-011: the CRM creates the Vorgang, but has no data of the Projekt's key group.
masterData projekt "Projekt" {
  leading erp
  field nummer "Projektnummer" { key }
}
transactionData vorgang "Vorgang" {
  origin crm
  field nummer "Vorgangsnummer" { key }
  field projekt "Projekt" { references projekt }
}
`,
    // C4V-CAP-001; C4V-VAL-003 (with a suggestion).
    "catalog/schemas.c4v": `// C4V-SRC-008 (two tables of one physical name); C4V-SRC-020 (a system has no dialect).
schema erp_dbo "dbo" {
  system erp
  table a "KUNDE"
  table b "Kunde"
}
// C4V-SRC-014 (a second block for the same schema); C4V-SRC-020.
schema erp_dbo2 "DBO" {
  system erp
}
// C4V-SRC-002 (a path from data the table does not hold), C4V-SRC-013 (one field mapped twice)
// and C4V-SRC-015 (a trailing hop to the single key field); C4V-SRC-020.
schema vorgang_dbo "vorgang" {
  system erp
  table vorgang "VORGANG" {
    holds vorgang
    column beleg "BELEG_NR" { maps beleg.nummer }
    column projekt "PROJEKT" { maps vorgang.projekt }
    column projektnummer "PROJEKT_NR" { maps vorgang.projekt -> nummer }
  }
}
// C4V-SRC-012 (a dimension with a surrogate key and no business-key column; a DWH table, since
// the fact beside it loads) and C4V-SRC-019 (a references to a column that is no key column);
// C4V-SRC-017 (history on a fact's column), C4V-SRC-018 (a dbt name with a dash) and
// C4V-SRC-006 (two tables that load from each other); C4V-SRC-020.
schema mart "mart" {
  system erp
  table dim_projekt "DIM_PROJEKT" {
    holds projekt
    column sk "PROJEKT_KEY" { key  surrogate }
    column name "PROJEKT_NAME"
  }
  table fakt "FAKT_VORGANG" {
    holds vorgang
    loadsFrom vorgang_dbo.vorgang
    dbt "fct-vorgang"
    column projekt "PROJEKT_KEY" { references dim_projekt.name  maps vorgang.projekt }
    column von "GUELTIG_AB" { history from }
  }
  table kreis_a "KREIS_A" { loadsFrom kreis_b }
  table kreis_b "KREIS_B" { loadsFrom kreis_a }
  // C4V-SRC-011: a fact table of the Belege without the Belegdatum, the time of belegsumme;
  // C4V-SRC-007 (it keeps no Belegnummer).
  table belege "FAKT_BELEG" {
    holds beleg
    loadsFrom vorgang_dbo.vorgang
    column betrag "BETRAG" { maps beleg.betrag }
  }
  // C4V-SRC-003 (the CRM and the MES do not lead the Projekt), C4V-SRC-004 (PROJEKT_ALT has no
  // column for its number), C4V-SRC-005 (no interface from them to the ERP carries it) and
  // C4V-SRC-016 (the number from the CRM's and the MES's table, neither the leading ERP's).
  table dim_projekt_neu "DIM_PROJEKT_NEU" {
    holds projekt
    loadsFrom projekt_crm.projekt, projekt_crm.projekt_alt, projekt_mes.projekt
    column nummer "PROJEKT_NR" { maps projekt.nummer }
  }
}
schema projekt_crm "projekt" {
  system crm
  table projekt "PROJEKT" {
    holds projekt
    column nummer "PROJEKT_NR" { key  maps projekt.nummer }
  }
  table projekt_alt "PROJEKT_ALT" { holds projekt }
}
schema projekt_mes "projekt" {
  system mes
  table projekt "PROJEKT" {
    holds projekt
    column nummer "PROJEKT_NR" { key  maps projekt.nummer }
  }
}
// C4V-SRC-001 is vorgang_dbo above: the ERP stores the Vorgang, which the CRM creates and no
// interface delivers. C4V-SRC-009: the CRM's table of the Vorgang has no column for the Projekt
// that vorgangszahl breaks down by; C4V-SRC-020.
schema crm_dbo "crm" {
  system crm
  table vorgang "VORGANG" {
    holds vorgang
    column nummer "VORGANG_NR" { key  maps vorgang.nummer }
  }
}
`,
    "catalog/capabilities.c4v": `capability lager "Lager" { properties { criticality "Hoch" } }
`,
    // C4V-VAL-004: the second scale of criticality.
    "catalog/scales.c4v": `propertyScale criticality "niedrig", "hoch"
propertyScale criticality "low", "high"
`,
    // C4V-FILE-002: a department in the catalog.
    "catalog/departments.c4v": `department versand "Versand" {}
`,
    // C4V-SYN-001.
    "catalog/broken.c4v": `system {
`,
    // C4V-SYN-003 (with a suggestion).
    "catalog/umlaut.c4v": `actor stückliste "Stückliste"
`,
    // C4V-SYN-004: a keyword as an id.
    "catalog/keyword.c4v": `actor vendor "Lieferant"
`,
    // C4V-SYN-005: 33 capabilities, each in the one before (blocks nest 32 deep at most).
    "catalog/nested.c4v": `${'capability nested "Nested" { '.repeat(33)}${"} ".repeat(33)}`,
    // C4V-SYN-007: a formula's parentheses 33 deep (they nest 32 deep at most).
    "departments/einkauf/klammern.c4v": `department einkauf {
  measure klammern "Klammern" { formula ${"(".repeat(33)}1${")".repeat(33)} }
}
`,
    // C4V-ORG-001 (with einkauf).
    "departments/it/it.c4v": `department it "IT" {
  partOf einkauf
}
`,
    // C4V-FILE-004.
    "departments/it/more.c4v": `department it {
  description "Beitrag"
}
`,
    "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {
  partOf it
  // C4V-LOC-001.
  local system tabelle "Tabelle.xlsx" {}
  // C4V-LOC-002.
  local system erp2 "ERP" {}
  process p "P" {
    // C4V-PR-006.
    step s1 { system erp }
    // C4V-PR-005.
    step s2 "Lesen" {
      system crm
      reads artikel
    }
    // C4V-PR-003.
    step s3 "Schreiben" {
      system erp
      writes auftrag
    }
    step s4 "Weiter" {
      system crm
      reads auftrag
    }
    // C4V-PR-009: the id s4 again.
    step s4 "Noch einmal" { manual }
  }
  // C4V-KPI-001; C4V-KPI-002 (no data); C4V-KPI-008 (the alias "Umsatz" of produktion's measure).
  measure umsatz "Umsatz"
  // C4V-KPI-003 (a sum over a whole object); C4V-KPI-007 (its fact has no date field).
  measure auftragssumme "Auftragssumme" {
    description "Summe der Aufträge."
    from auftrag
    aggregation sum
  }
  // C4V-KPI-006: a snapshot without overTime.
  measure bestaende "Bestände" {
    description "Anzahl der Bestandssätze."
    from bestand
    aggregation count
  }
  // C4V-KPI-004 (a breakdown from the Bestand); C4V-KPI-009 (a sum over a row-level unit, not
  // broken down by it); C4V-KPI-013 (a code the field's code list does not have); C4V-KPI-015 (a
  // filter over an amount).
  measure belegsumme "Belegsumme" {
    description "Summe der Belege."
    from beleg.betrag
    aggregation sum
    by bestand.stichtag
    where beleg.art in "X"
    where beleg.betrag not in "0"
  }
  // C4V-SRC-009 (see crm_dbo); C4V-KPI-007 (the Vorgang has no date field).
  measure vorgangszahl "Vorgangszahl" {
    description "Anzahl der Vorgänge."
    from vorgang
    aggregation count
    by vorgang.projekt
  }
  // C4V-KPI-005: two measures whose formulas name each other.
  measure kreis_a "Kreis A" {
    description "Ein Teil des Zirkels."
    formula kreis_b * 2
  }
  measure kreis_b "Kreis B" {
    description "Der andere Teil."
    formula (kreis_a + 1) / 2
  }
  // C4V-KPI-014: a formula beside \`from\`.
  measure doppelt "Doppelt" {
    description "Formel und Daten zugleich."
    from bestand
    aggregation count
    overTime last
    formula bestaende * 2
  }
  // C4V-KPI-010: a report on the local system above.
  report tabellenbericht "Tabellenbericht" { system tabelle }
  // C4V-KPI-012: no interface delivers the Belege to the CRM.
  report belegbericht "Belegbericht" {
    system crm
    measures belegsumme
  }
}
`,
    // C4V-FILE-003: contributed, never declared.
    "departments/qs/qs.c4v": `department qs {
}
`,
    // C4V-FILE-001.
    "departments/vertrieb/vertrieb.c4v": `department verkauf "Verkauf" {}
`,
    // C4V-ID-003.
    "departments/erp/erp.c4v": `department erp "ERP-Abteilung" {}
`,
    // C4V-FILE-006.
    "departments/x.c4v": `system lose "Lose" {}
`,
    "departments/produktion/produktion.c4v": `department produktion "Produktion" {
  // C4V-PR-001.
  process fehlt "Fehlt" { bpmn "fehlt.bpmn" }
  // C4V-PR-007.
  process kaputt "Kaputt" { bpmn "kaputt.bpmn" }
  // C4V-PR-002 (Task_X), C4V-PR-004 (Task_B).
  process ok "Ok" {
    bpmn "ok.bpmn"
    step Task_A { system erp }
    step Task_X { system erp }
  }
  measure ausstoss "Ausstoß" {
    description "Gefertigte Stück je Schicht."
    aliases "Umsatz"
  }
}
`,
    "departments/produktion/kaputt.bpmn": "<nicht xml",
    "departments/produktion/ok.bpmn": BPMN,
    // C4V-PR-008.
    "departments/produktion/unbenutzt.bpmn": BPMN,
  },
  // The well-known properties (spec §5): C4V-VAL-005 (a date), C4V-VAL-006 (with a suggestion),
  // C4V-VAL-007 (end of life, still used by process p) and, for the reference date `TODAY`,
  // C4V-VAL-008 (vendor support ended) and C4V-VAL-009 (the notice period runs).
  portfolio: {
    "c4visual.json": CONFIG,
    "catalog/org.c4v": `company acme "Acme" {
}
`,
    "catalog/systems.c4v": `system alt "Alt" {
  owner it
  properties {
    lifecycle "end_of_life"
    lifecycle_until "bald"
    hosting "sas"
    vendor_support_until "2026-06-30"
    contract_end "2027-03-31"
    notice_period_months "6"
  }
}
`,
    "departments/it/it.c4v": `department it "IT" {
  process p "P" {
    step a "A" { system alt }
  }
}
`,
  },
  // Value streams (spec 1.3): C4V-VS-001 (two stages named alike), C4V-VS-002 (p1 on two stages),
  // C4V-VS-003 (p1 triggers itself), C4V-VS-004 (p3 reads the order p1 writes), C4V-VS-006 (p2
  // on no stage), C4V-VS-007 (p1 triggers and declines p2), C4V-VS-008 (a stream without
  // stages) and C4V-VS-009 (p3 triggers the archived p4); the example raises C4V-VS-005 and
  // C4V-VS-010 (spec 1.4: the quote in the CRM, outside the Auftrag stage's target).
  valueStreams: {
    "c4visual.json": CONFIG,
    "catalog/org.c4v": `company acme "Acme" {
}
`,
    "catalog/streams.c4v": `valueStream o2c "Order-to-Cash" {
  stage a "Auftrag"
  stage b "auftrag"
}
valueStream leer "Leer" {}
transactionData auftrag "Auftrag" {}
`,
    "departments/v/v.c4v": `department v "V" {
  process p1 "P1" {
    stage o2c.a
    stage o2c.b
    triggers p1, p2
    notTriggers p2
    step s "S" { writes auftrag }
  }
  process p2 "P2" {}
  process p3 "P3" {
    stage o2c.b
    triggers p4
    step s "S" { reads auftrag }
  }
  process p4 "P4" {
    properties { lifecycle "end_of_life" }
  }
}
`,
  },
  // Linked processes (spec 1.5): C4V-PR-010 (p1 and p2 call each other) and C4V-PR-011 (p1 calls
  // the archived p3).
  linkedProcesses: {
    "c4visual.json": CONFIG,
    "catalog/org.c4v": `company acme "Acme" {
}
`,
    "departments/v/v.c4v": `department v "V" {
  process p1 "P1" {
    step a "A" { calls p2 }
    step b "B" { calls p3 }
  }
  process p2 "P2" {
    step a "A" { calls p1 }
  }
  process p3 "P3" {
    properties { lifecycle "end_of_life" }
  }
}
`,
  },
  // Documents (spec 1.6): C4V-DOC-001 (no text; a file in other letter case), C4V-DOC-002 (a README nobody
  // names), C4V-DOC-003 (the archived p2), C4V-DOC-004 (a step p1 does not have) and C4V-DOC-005 (a text
  // above 1 MiB); the example raises C4V-DOC-006.
  documents: {
    "c4visual.json": CONFIG,
    "catalog/org.c4v": `company acme "Acme" {
}
`,
    "departments/v/v.c4v": `department v "V" {
  process p1 "P1" {
    step a "A" {}
  }
  process p2 "P2" {
    properties { lifecycle "end_of_life" }
  }
  document ohne "Ohne Text" { kind work_instruction }
  document gross "Falsch geschrieben" { kind work_instruction  file "ANLEGEN.md" }
  document anlegen "Anlegen" {
    kind work_instruction
    file "anlegen.md"
    describes p1 step "b"
    describes p2
  }
}
`,
    "departments/v/anlegen.md": "1. Anlegen\n",
    "departments/v/README.md": "Notizen\n",
    "departments/v/riesig.md": "x".repeat(1024 * 1024 + 1),
  },
  // C4V-ORG-002.
  noCompany: {
    "c4visual.json": CONFIG,
    "catalog/systems.c4v": `system erp "ERP" {}
`,
  },
  // C4V-FILE-005.
  noConfig: {
    "catalog/systems.c4v": `system erp "ERP" {}
`,
  },
};

/** Every diagnostic of the example and the fixtures, by workspace. */
const emitted = new Map<string, readonly Diagnostic[]>();

/** The reference date of the date-relative findings (C4V-VAL-008, C4V-VAL-009). */
const TODAY = "2026-11-14";

/** The compile's diagnostics and the date-relative ones for `TODAY`, as `validate` prints them. */
async function diagnosticsOf(files: FileSet): Promise<readonly Diagnostic[]> {
  const documents = [...files]
    .filter(([path]) => isDocumentPath(path))
    .map(([path, text]) => documentFileOf(path, storedText(text)));
  const { model, diagnostics } = await compile(files, documents);
  return [...diagnostics, ...portfolioDateFindings(model, TODAY)];
}

beforeAll(async () => {
  emitted.set("example", await diagnosticsOf(readExample()));
  for (const [name, files] of Object.entries(FIXTURES)) {
    emitted.set(name, await diagnosticsOf(new Map(Object.entries(files))));
  }
});

function all(): readonly Diagnostic[] {
  return [...emitted.values()].flat();
}

describe("emitted diagnostic params", () => {
  test("the example and the fixtures raise every code of the contract", () => {
    const codes = new Set(all().map((diagnostic) => diagnostic.code));
    // C4V-SYN-006 needs a parse that runs out of stack, which no fixture reaches in every
    // runtime: packages/dsl/test/hostile-files.test.ts raises it and checks its (empty) params.
    const raised = Object.keys(diagnosticParams).filter((code) => code !== "C4V-SYN-006");
    expect([...codes].sort()).toEqual(raised.sort());
  });

  test("every diagnostic's params, minus the optional hints, equal diagnosticParams[code]", () => {
    for (const [workspace, diagnostics] of emitted) {
      for (const { code, target, params } of diagnostics) {
        const contract = diagnosticParams[code as DiagnosticCode] as readonly string[] | undefined;
        const where = `${workspace}: ${code} ${target ?? "(no target)"}`;
        expect(contract, `${where}: code missing from diagnosticParams`).toBeDefined();
        const optional = optionalParams(code);
        const required = Object.keys(params).filter((key) => !optional.includes(key));
        expect(required.sort(), where).toEqual([...(contract ?? [])].sort());
      }
    }
  });

  test("every param value is text, a number or a list of text", () => {
    for (const { code, params } of all()) {
      for (const [key, value] of Object.entries(params)) {
        const valid =
          typeof value === "string" ||
          typeof value === "number" ||
          (Array.isArray(value) && value.every((item) => typeof item === "string"));
        expect(valid, `${code} ${key}: ${JSON.stringify(value)}`).toBe(true);
      }
    }
  });

  test("the optional hints occur, so dropping them is exercised", () => {
    const keys = all().flatMap(({ code, params }) =>
      Object.keys(params).map((k) => `${code} ${k}`),
    );
    expect(keys).toContain("C4V-DOC-001 file");
    expect(keys).toContain("C4V-DOC-001 suggestion");
    expect(keys).toContain("C4V-PR-003 manualInterfaces");
    expect(keys).toContain("C4V-REF-001 suggestion");
    expect(keys).toContain("C4V-REF-001 prefix");
    expect(keys).toContain("C4V-REF-002 named");
    expect(keys).toContain("C4V-VAL-001 suggestion");
    expect(keys).toContain("C4V-VAL-003 suggestion");
  });
});
