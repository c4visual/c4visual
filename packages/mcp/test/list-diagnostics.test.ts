import { compile } from "@c4visual/engine";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect, EXAMPLE_FILES, exampleContext, MAIN_COMMIT } from "./helpers";

// The example is compiled once for the file before the first test: on a loaded CI
// runner the first case would otherwise pay for it, and no test gets a higher timeout.
beforeAll(async () => {
  await compiledExample();
});

const session = await connect();
afterAll(() => session.close());

const codes = (outcome: { json: { items: { code: string; target?: string }[] } }) =>
  outcome.json.items.map((item) => `${item.code} ${item.target}`);

describe("list_diagnostics", () => {
  test("lists exactly the README's expected findings, in compile order", async () => {
    const outcome = await session.call("list_diagnostics");
    const { diagnostics } = await compiledExample();
    expect(outcome.json.counts).toEqual({ error: 0, warning: 17, info: 13 });
    expect(outcome.json.total).toBe(30);
    expect(codes(outcome)).toEqual(diagnostics.map((d) => `${d.code} ${d.target}`));
    expect(codes(outcome).sort()).toEqual([
      "C4V-CAP-001 capability:qualitaetspruefung",
      "C4V-DOC-006 process:o2c",
      "C4V-DOC-006 process:plan_to_produce",
      "C4V-IF-002 interface:einkauf.erp_bewertung",
      "C4V-IF-002 interface:erp_webshop_preise",
      "C4V-KPI-001 measure:umsatz",
      "C4V-KPI-002 measure:umsatz",
      "C4V-KPI-008 measure:nettoumsatz",
      "C4V-KPI-008 measure:umsatz",
      "C4V-KPI-010 report:schichtbericht",
      "C4V-LOC-001 element:einkauf.lieferantenbewertung",
      "C4V-LOC-001 element:produktion.schichtplan",
      "C4V-LOC-001 interface:einkauf.erp_bewertung",
      "C4V-MD-003 data:kunde",
      "C4V-OT-001 interface:sps_erp_direkt",
      "C4V-PR-003 process:o2c",
      "C4V-SRC-001 schema:wms_dbo.kunde",
      "C4V-SRC-003 schema:erp_report.dim_kunde",
      "C4V-SRC-003 schema:erp_report.dim_kunde",
      "C4V-SRC-004 schema:erp_report.dim_kunde",
      "C4V-SRC-005 schema:erp_report.dim_kunde",
      "C4V-SRC-007 schema:erp_report.umsatz_tag",
      "C4V-SRC-009 data:rechnung",
      "C4V-SRC-009 data:rechnungsposition",
      "C4V-SRC-010 schema:erp_report.umsatz",
      "C4V-SRC-010 schema:erp_report.umsatz",
      "C4V-SRC-011 schema:erp_report.bestand",
      "C4V-SRC-016 schema:erp_report.dim_kunde.branche",
      "C4V-VS-005 stage:auftragsabwicklung.versand",
      "C4V-VS-010 process:o2c",
    ]);
  });

  test("items carry keys, 1-based lines and the message with display names", async () => {
    const outcome = await session.call("list_diagnostics", { code: ["C4V-MD-003"] });
    const { diagnostics } = await compiledExample();
    const source = diagnostics.find((d) => d.code === "C4V-MD-003")?.source;
    expect(outcome.json.items).toEqual([
      {
        code: "C4V-MD-003",
        severity: "warning",
        message:
          "“Ersatzteil-Webshop” consumes the master data “Kundenstamm”, but no interface delivers it.",
        target: "data:kunde",
        file: "catalog/masterdata.c4v",
        line: (source?.range.start.line ?? -1) + 1,
        params: { data: "data:kunde", consumer: "element:webshop" },
      },
    ]);
  });

  test("messages follow the ctx locale", async () => {
    const german = await connect(exampleContext({ locale: "de" }));
    const outcome = await german.call("list_diagnostics", { code: ["C4V-PR-003"] });
    await german.close();
    expect(outcome.json.items[0].message).toMatch(/^Medienbruch im Prozess „Order-to-Cash“/);
    expect(outcome.json.items[0].message).toContain("„CRM“");
  });

  test("filters by severity, target, department and file", async () => {
    const infos = await session.call("list_diagnostics", { severity: ["info"] });
    expect(infos.json.total).toBe(13);
    const o2c = await session.call("list_diagnostics", { target: "o2c" });
    expect(codes(o2c)).toEqual([
      "C4V-DOC-006 process:o2c",
      "C4V-VS-010 process:o2c",
      "C4V-PR-003 process:o2c",
    ]);
    // A full key filters as it is, even when it does not resolve (dangling REF targets).
    const dangling = await session.call("list_diagnostics", { target: "element:gibt_es_nicht" });
    expect(dangling.json).toMatchObject({ total: 0, items: [] });
    const einkauf = await session.call("list_diagnostics", { department: "einkauf" });
    expect(codes(einkauf).sort()).toEqual([
      "C4V-IF-002 interface:einkauf.erp_bewertung",
      "C4V-LOC-001 element:einkauf.lieferantenbewertung",
      "C4V-LOC-001 interface:einkauf.erp_bewertung",
    ]);
    const vertrieb = await session.call("list_diagnostics", { department: "org:vertrieb" });
    expect(codes(vertrieb).sort()).toEqual([
      "C4V-DOC-006 process:o2c",
      "C4V-IF-002 interface:erp_webshop_preise",
      "C4V-KPI-001 measure:umsatz",
      "C4V-KPI-002 measure:umsatz",
      "C4V-KPI-008 measure:umsatz",
      "C4V-MD-003 data:kunde",
      "C4V-PR-003 process:o2c",
      "C4V-VS-010 process:o2c",
    ]);
    const catalog = await session.call("list_diagnostics", { file: "catalog/" });
    expect(catalog.json.total).toBe(17);
    const ot = await session.call("list_diagnostics", { file: "catalog/ot.c4v" });
    expect(codes(ot)).toEqual(["C4V-OT-001 interface:sps_erp_direkt"]);
  });

  test("a department also sees findings about the Stammdaten it maintains", async () => {
    // Stammdaten in the catalog, maintained by Einkauf but neither owned nor declared by it.
    const files = new Map([
      ...EXAMPLE_FILES,
      [
        "catalog/konditionen.c4v",
        'masterData konditionen "Einkaufskonditionen" {\n  maintainedBy einkauf\n}\n',
      ],
    ]);
    const result = await compile(files);
    const extended = await connect({
      ...exampleContext(),
      async compiled(ref) {
        return { ref, commit: MAIN_COMMIT, result };
      },
    });
    const einkauf = await extended.call("list_diagnostics", { department: "einkauf" });
    const vertrieb = await extended.call("list_diagnostics", { department: "vertrieb" });
    await extended.close();
    expect(codes(einkauf).sort()).toEqual([
      "C4V-IF-002 interface:einkauf.erp_bewertung",
      "C4V-LOC-001 element:einkauf.lieferantenbewertung",
      "C4V-LOC-001 interface:einkauf.erp_bewertung",
      "C4V-MD-001 data:konditionen",
    ]);
    expect(codes(vertrieb)).not.toContain("C4V-MD-001 data:konditionen");
  });

  test("paginates", async () => {
    const first = await session.call("list_diagnostics", { limit: 4 });
    expect(first.json.items).toHaveLength(4);
    expect(first.json.nextCursor).toBe("4");
    const rest = await session.call("list_diagnostics", { limit: 26, cursor: "4" });
    expect(rest.json.items).toHaveLength(26);
    expect(rest.json).not.toHaveProperty("nextCursor");
  });

  test("rejects malformed codes", async () => {
    const outcome = await session.call("list_diagnostics", { code: ["PR-003"] });
    expect(outcome.isError).toBe(true);
  });
});
