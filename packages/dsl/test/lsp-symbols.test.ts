import { expectSymbols } from "langium/test";
import { expect, test } from "vitest";
import { createC4visualLspServices, SYMBOL_KIND } from "../src/lsp/index.js";

// The outline (document symbols): every declaration with an identifier, nested as written,
// named by its id, with the display name as detail and a kind per declaration type.

interface OutlineSymbol {
  readonly name: string;
  readonly kind: number;
  readonly detail?: string;
  readonly children?: readonly OutlineSymbol[];
}

/** `name (kind) detail`, with children indented below. */
function outline(symbols: readonly OutlineSymbol[], depth = 0): string[] {
  return symbols.flatMap((symbol) => [
    `${"  ".repeat(depth)}${symbol.name} (${kindName(symbol.kind)})${symbol.detail === undefined ? "" : ` ${symbol.detail}`}`,
    ...outline(symbol.children ?? [], depth + 1),
  ]);
}

function kindName(kind: number): string {
  return Object.entries(SYMBOL_KIND).find(([, value]) => value === kind)?.[0] ?? String(kind);
}

const { C4visual } = createC4visualLspServices();

test("a catalog file: systems with their parts, data with groups, interfaces", async () => {
  await expectSymbols(C4visual)({
    text: `
system erp "ERP" {
  module pps "PPS"
  container app "App" { component api "API" }
  app -> pps
}
masterData material "Material" { group dispo "Disposition" { leading erp } }
interface erp_mes erp -> erp.pps "Aufträge"
capability supply "Supply Chain" { capability einkauf "Einkauf" }`,
    parseOptions: { documentUri: "c4visual:/catalog/catalog.c4v" },
    disposeAfterCheck: true,
    assert: (symbols) => {
      expect(outline(symbols)).toEqual([
        "erp (Class) ERP",
        "  pps (Module) PPS",
        "  app (Package) App",
        "    api (Class) API",
        "material (Struct) Material",
        "  dispo (Field) Disposition",
        "erp_mes (Interface) Aufträge",
        "supply (Enum) Supply Chain",
        "  einkauf (Enum) Einkauf",
      ]);
    },
  });
});

test("a department file: roles, locals, processes with lanes and steps; a contribution", async () => {
  await expectSymbols(C4visual)({
    text: `
department einkauf "Einkauf" {
  role disponent "Disponent"
  local system tabelle "Excel-Tabelle" { owner einkauf }
  process p2p "Purchase to Pay" {
    lane "Lane_1" { role disponent }
    step "Task_1"
    step pruefen "Prüfen"
  }
}
department einkauf {
  role leitung "Leitung"
}`,
    parseOptions: { documentUri: "c4visual:/departments/einkauf/einkauf.c4v" },
    disposeAfterCheck: true,
    assert: (symbols) => {
      expect(outline(symbols)).toEqual([
        "einkauf (Namespace) Einkauf",
        "  disponent (Object) Disponent",
        "  tabelle (Class) Excel-Tabelle",
        "  p2p (Function) Purchase to Pay",
        "    Lane_1 (Field)",
        "    Task_1 (Method)",
        "    pruefen (Method) Prüfen",
        "einkauf (Namespace)",
        "  leitung (Object) Leitung",
      ]);
    },
  });
});

test("measures, reports and fields (spec 1.1): a KPI, a report, fields in their record", async () => {
  await expectSymbols(C4visual)({
    text: `
department controlling "Controlling" {
  measure umsatz "Nettoumsatz" { unit "EUR" }
  report monat "Monatsbericht" { measures umsatz }
}`,
    parseOptions: { documentUri: "c4visual:/departments/controlling/controlling.c4v" },
    disposeAfterCheck: true,
    assert: (symbols) => {
      expect(outline(symbols)).toEqual([
        "controlling (Namespace) Controlling",
        "  umsatz (Number) Nettoumsatz",
        "  monat (File) Monatsbericht",
      ]);
    },
  });
  await expectSymbols(C4visual)({
    text: `
masterData kunde "Kunde" {
  group allgemein "Allgemein" { field nummer "Kundennummer" { key } }
}
masterData material "Material" { field nr "Materialnummer" }
transactionData rechnung "Rechnung" { field datum "Datum" { type date } }`,
    parseOptions: { documentUri: "c4visual:/catalog/data.c4v" },
    disposeAfterCheck: true,
    assert: (symbols) => {
      expect(outline(symbols)).toEqual([
        "kunde (Struct) Kunde",
        "  allgemein (Field) Allgemein",
        "    nummer (Field) Kundennummer",
        "material (Struct) Material",
        "  nr (Field) Materialnummer",
        "rechnung (Struct) Rechnung",
        "  datum (Field) Datum",
      ]);
    },
  });
});
