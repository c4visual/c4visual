import { expectFindReferences, expectGoToDefinition, expectHighlight } from "langium/test";
import { beforeAll, describe, expect, test } from "vitest";
import { createC4visualLspServices } from "../src/lsp/index.js";
import { type LspWorkspace, lspWorkspace } from "./lsp-helpers.js";

// Go to definition and find references on the scoping of spec §4: bare names across files,
// department-local names, dot paths per segment. `<|>` marks the cursor (langium/test markers).

const files = {
  "catalog/systems.c4v": `
system e<|>rp "ERP" {
  owner it
  module pps "PPS"
  container a<|>pp "App" {
    component api "API"
  }
  container db "DB"
  app -> db
  app.a<|>pi -> erp.db
}
system crm "CRM" { owner vertrieb }`,
  "catalog/data.c4v": `
masterData material "Material" {
  group dispo "Disposition" { leading erp.pps }
}`,
  "catalog/interfaces.c4v": `
interface erp_crm erp.app.api -> c<|>rm "Kundendaten" { carries material.dispo }`,
  "departments/einkauf/einkauf.c4v": `
department e<|>inkauf "Einkauf" {
  uses e<|>rp.a<|>pp.a<|>pi, crm
  role d<|>isponent "Disponent" { uses lieferantenbewertung }
  local system l<|>ieferantenbewertung "Lieferantenbewertung" { owner einkauf }
}`,
  "departments/einkauf/prozesse.c4v": `
department einkauf {
  process p2p "P2P" {
    step bestellen "Bestellen" {
      role d<|>isponent
      system l<|>ieferantenbewertung
      reads m<|>aterial.d<|>ispo
    }
  }
}`,
  "departments/it/it.c4v": `department it "IT" {}`,
  "departments/vertrieb/vertrieb.c4v": `
department vertrieb "Vertrieb" {
  uses e<|>inkauf.l<|>ieferantenbewertung
  role innendienst "Innendienst" { uses crm }
}`,
};

let workspace: LspWorkspace;

// One workspace for every case: loading boots the services once.
beforeAll(async () => {
  workspace = await lspWorkspace(files);
});

const EINKAUF = "departments/einkauf/einkauf.c4v";
const PROZESSE = "departments/einkauf/prozesse.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

describe("go to definition", () => {
  test("a bare name leads to its declaration in another file", async () => {
    expect(await workspace.definition("catalog/interfaces.c4v")).toEqual([
      "catalog/systems.c4v:12 crm",
    ]);
  });

  test("a department-local name leads to the role or local declared in another file", async () => {
    expect(await workspace.definition(PROZESSE, 0)).toEqual([`${EINKAUF}:4 disponent`]);
    expect(await workspace.definition(PROZESSE, 1)).toEqual([`${EINKAUF}:5 lieferantenbewertung`]);
  });

  test("each segment of a dot path leads to the declaration it names", async () => {
    // `uses erp.app.api`: the system, its container, the component.
    expect(await workspace.definition(EINKAUF, 1)).toEqual(["catalog/systems.c4v:2 erp"]);
    expect(await workspace.definition(EINKAUF, 2)).toEqual(["catalog/systems.c4v:5 app"]);
    expect(await workspace.definition(EINKAUF, 3)).toEqual(["catalog/systems.c4v:6 api"]);
    // `reads material.dispo`: the masterData object and its group.
    expect(await workspace.definition(PROZESSE, 2)).toEqual(["catalog/data.c4v:2 material"]);
    expect(await workspace.definition(PROZESSE, 3)).toEqual(["catalog/data.c4v:3 dispo"]);
  });

  test("the department segment of a <department>.<id> path leads to the department", async () => {
    expect(await workspace.definition(VERTRIEB, 0)).toEqual([`${EINKAUF}:2 einkauf`]);
    expect(await workspace.definition(VERTRIEB, 1)).toEqual([`${EINKAUF}:5 lieferantenbewertung`]);
  });

  test("the origin of a link is the segment under the cursor", async () => {
    expect(await workspace.origins(EINKAUF, 1)).toEqual(["erp"]);
    expect(await workspace.origins(EINKAUF, 3)).toEqual(["api"]);
    expect(await workspace.origins("catalog/interfaces.c4v")).toEqual(["crm"]);
  });

  test("a path relative to its system leads to the part (langium/test)", async () => {
    const { C4visual } = createC4visualLspServices();
    await expectGoToDefinition(C4visual)({
      text: `
system erp "ERP" {
  container app "App" { component <|api|> "API" }
  container <|db|> "DB"
  app.a<|>pi -> erp.d<|>b
}`,
      index: 0,
      rangeIndex: 0,
      parseOptions: { documentUri: "c4visual:/catalog/systems.c4v" },
      disposeAfterCheck: true,
    });
    await expectGoToDefinition(C4visual)({
      text: `
system erp "ERP" {
  container app "App" { component <|api|> "API" }
  container <|db|> "DB"
  app.a<|>pi -> erp.d<|>b
}`,
      index: 1,
      rangeIndex: 1,
      parseOptions: { documentUri: "c4visual:/catalog/systems.c4v" },
      disposeAfterCheck: true,
    });
  });
});

describe("find references", () => {
  test("a system: every path that starts with it, across files, sorted by file", async () => {
    expect(await workspace.references("catalog/systems.c4v", 0)).toEqual([
      "catalog/data.c4v:3 erp",
      "catalog/interfaces.c4v:2 erp",
      "catalog/systems.c4v:10 erp",
      `${EINKAUF}:3 erp`,
    ]);
  });

  test("a container: bare, system-relative and full paths, with the declaration", async () => {
    expect(await workspace.references("catalog/systems.c4v", 1, true)).toEqual([
      "catalog/interfaces.c4v:2 app",
      "catalog/systems.c4v:5 app",
      "catalog/systems.c4v:9 app",
      "catalog/systems.c4v:10 app",
      `${EINKAUF}:3 app`,
    ]);
  });

  test("a component: the whole path is the reference", async () => {
    expect(await workspace.references("catalog/systems.c4v", 2)).toEqual([
      "catalog/interfaces.c4v:2 erp.app.api",
      "catalog/systems.c4v:10 app.api",
      `${EINKAUF}:3 erp.app.api`,
    ]);
  });

  test("a department: bare references and the department segment of paths", async () => {
    expect(await workspace.references(EINKAUF, 0)).toEqual([
      `${EINKAUF}:5 einkauf`,
      `${VERTRIEB}:3 einkauf`,
    ]);
  });

  test("department-local declarations: local names in every file and full paths", async () => {
    expect(await workspace.references(EINKAUF, 4)).toEqual([`${PROZESSE}:5 disponent`]);
    expect(await workspace.references(EINKAUF, 5)).toEqual([
      `${EINKAUF}:4 lieferantenbewertung`,
      `${PROZESSE}:6 lieferantenbewertung`,
      `${VERTRIEB}:3 einkauf.lieferantenbewertung`,
    ]);
  });

  test("references at a reference are those of its target", async () => {
    expect(await workspace.references(PROZESSE, 0)).toEqual([`${PROZESSE}:5 disponent`]);
    // The `erp` segment of `erp.app.api` stands for the system.
    expect(await workspace.references(EINKAUF, 1)).toEqual(
      await workspace.references("catalog/systems.c4v", 0),
    );
  });

  test("within one file, and highlights per segment (langium/test)", async () => {
    const { C4visual } = createC4visualLspServices();
    const text = `
system e<|>rp "ERP" {
  container app "App" { component api "API" }
  app.api -> <|erp|>.app
}`;
    await expectFindReferences(C4visual)({
      text,
      includeDeclaration: false,
      parseOptions: { documentUri: "c4visual:/catalog/systems.c4v" },
      disposeAfterCheck: true,
    });
    await expectHighlight(C4visual)({
      text: `
system <|e<|>rp|> "ERP" {
  container app "App" { component api "API" }
  app.api -> <|erp|>.app
}`,
      index: 0,
      rangeIndex: [0, 1],
      parseOptions: { documentUri: "c4visual:/catalog/systems.c4v" },
      disposeAfterCheck: true,
    });
  });
});

// Spec 1.1: go to definition per hop of a field path, a `from`, a formula's and a
// report's KPIs; the references of a field include its hops.
describe("field paths, measures and reports", () => {
  let kpis: LspWorkspace;
  const DATA = "catalog/data.c4v";
  const KPIS = "departments/controlling/kpis.c4v";

  beforeAll(async () => {
    kpis = await lspWorkspace({
      [DATA]: `
masterData kunde "Kunde" {
  group allgemein "Allgemein" { field <|>gruppe "Kundengruppe" { references kundengruppe } }
}
masterData kundengruppe "Kundengruppe" { field code "Code" { key } }
transactionData r<|>echnung "Rechnung" {
  field auftraggeber "Auftraggeber" { references kunde }
  field datum "Datum" { type date }
}
transactionData p<|>osition "Position" {
  partOf rechnung
  field netto "Nettowert" { type amount }
}`,
      [KPIS]: `
department controlling "Controlling" {
  measure umsatz "Umsatz" {
    from p<|>osition.n<|>etto
    time position.r<|>echnung -> d<|>atum
    by rechnung.a<|>uftraggeber -> g<|>ruppe -> c<|>ode
  }
  measure quote "Quote" { formula u<|>msatz / 100 }
  report monat "Monat" { measures q<|>uote }
}`,
    });
  });

  test("each hop leads to its field, the header segment to the line's header", async () => {
    expect(await kpis.definition(KPIS, 0)).toEqual([`${DATA}:10 position`]);
    expect(await kpis.definition(KPIS, 1)).toEqual([`${DATA}:12 netto`]);
    // `position.rechnung` names the header through the line's `partOf`.
    expect(await kpis.definition(KPIS, 2)).toEqual([`${DATA}:6 rechnung`]);
    expect(await kpis.definition(KPIS, 3)).toEqual([`${DATA}:8 datum`]);
    expect(await kpis.definition(KPIS, 4)).toEqual([`${DATA}:7 auftraggeber`]);
    expect(await kpis.definition(KPIS, 5)).toEqual([`${DATA}:3 gruppe`]);
    expect(await kpis.definition(KPIS, 6)).toEqual([`${DATA}:5 code`]);
    expect(await kpis.origins(KPIS, 6)).toEqual(["code"]);
  });

  test("a formula's operand and a report's KPI lead to the measure", async () => {
    expect(await kpis.definition(KPIS, 7)).toEqual([`${KPIS}:3 umsatz`]);
    expect(await kpis.definition(KPIS, 8)).toEqual([`${KPIS}:8 quote`]);
  });

  test("a field's references include the hop that names it", async () => {
    expect(await kpis.references(DATA, 0)).toEqual([`${KPIS}:6 gruppe`]);
  });

  test("a header's references include the header segment of a line's field path", async () => {
    // `partOf rechnung`, the header segment of `position.rechnung` and the start of
    // `rechnung.auftraggeber`.
    expect(await kpis.references(DATA, 1)).toEqual([
      `${DATA}:11 rechnung`,
      `${KPIS}:5 rechnung`,
      `${KPIS}:6 rechnung`,
    ]);
  });

  test("a transaction data's references include the start of each field path", async () => {
    expect(await kpis.references(DATA, 2)).toEqual([`${KPIS}:4 position`, `${KPIS}:5 position`]);
  });
});
