import { ListRefsOutputSchema, type McpRef } from "@c4visual/mcp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect, exampleContext, REFS } from "./helpers";

// The example is compiled once for the file before the first test: on a loaded CI
// runner the first case would otherwise pay for it, and no test gets a higher timeout.
beforeAll(async () => {
  await compiledExample();
});

const session = await connect();
afterAll(() => session.close());

describe("get_element", () => {
  test("returns a system with its parts, interfaces, users and steps, keyed", async () => {
    const outcome = await session.call("get_element", { key: "element:erp" });
    expect(outcome.isError).toBe(false);
    const json = outcome.json;
    expect(json.element).toMatchObject({
      kind: "system",
      key: "element:erp",
      id: "erp",
      name: "ERP",
      category: "erp",
      owner: "org:it",
      level: 4,
      sites: ["org:werk_a", "org:werk_b"],
    });
    expect(json.element).not.toHaveProperty("provenance");
    expect(json.element).not.toHaveProperty("external");
    expect(json.kindLabel).toBe("System");
    expect(json.source).toEqual({ file: "catalog/systems.c4v", line: expect.any(Number) });
    expect(json.parts.map((part: { key: string }) => part.key)).toEqual([
      "element:erp.app",
      "element:erp.db",
      "element:erp.einkauf",
      "element:erp.fibu",
      "element:erp.pps",
      "element:erp.vertrieb",
    ]);
    const interfaces = json.interfaces.map((i: { key: string }) => i.key);
    expect(interfaces).toContain("interface:erp_wms");
    expect(interfaces).toContain("interface:sps_erp_direkt");
    expect(interfaces).not.toContain("interface:cad_plm");
    expect(json.usedBy).toEqual(
      expect.arrayContaining(["process:o2c", "process:p2p", "role:vertrieb.innendienst"]),
    );
    expect(json.steps).toContainEqual({
      process: "process:o2c",
      step: "Task_Auftrag",
      uses: ["system"],
    });
    expect(json.names["element:erp.vertrieb"]).toBe("Vertrieb");
    expect(json.names["interface:erp_wms"]).toBe("Lageraufträge");
  });

  test("a bare id resolves when it is unique", async () => {
    const bare = await session.call("get_element", { key: "erp.vertrieb" });
    expect(bare.json.element).toMatchObject({ kind: "module", parent: "element:erp" });
    expect(bare.json.kindLabel).toBe("Module");
  });

  test("a bare id in several namespaces is ambiguous", async () => {
    const outcome = await session.call("get_element", { key: "kunde" });
    expect(outcome.isError).toBe(true);
    expect(outcome.json.error).toMatchObject({
      code: "ambiguous_key",
      candidates: ["element:kunde", "data:kunde"],
    });
  });

  test("an unknown key is not_found with candidates", async () => {
    const outcome = await session.call("get_element", { key: "element:erpp" });
    expect(outcome.json.error.code).toBe("not_found");
    expect(outcome.json.error.candidates).toContain("element:erp");
  });

  test("a data element lists the interfaces carrying it and the steps using it", async () => {
    const outcome = await session.call("get_element", { key: "data:angebot" });
    expect(outcome.json.element).toMatchObject({ kind: "transactionData", origin: "element:crm" });
    expect(outcome.json).not.toHaveProperty("interfaces");
    expect(outcome.json.steps).toEqual([
      { process: "process:o2c", step: "Task_Angebot", uses: ["writes"] },
      { process: "process:o2c", step: "Task_Auftrag", uses: ["reads"] },
    ]);
    const group = await session.call("get_element", { key: "data:material.dispo" });
    const carriers = group.json.interfaces.map((i: { key: string }) => i.key);
    expect(carriers).toEqual(["interface:erp_mes_fa", "interface:erp_wms"]);
  });

  test("a role lists the steps it performs through its BPMN lane, as the journey does", async () => {
    const outcome = await session.call("get_element", { key: "role:vertrieb.innendienst" });
    expect(outcome.isError, outcome.text).toBe(false);
    const performed = outcome.json.steps.filter((step: { uses: string[] }) =>
      step.uses.includes("performer"),
    );
    expect(performed).toEqual(
      expect.arrayContaining(
        ["Task_Angebot", "Task_Auftrag", "Task_Auftragsbestaetigung", "Task_Rechnung"].map(
          (step) => ({ process: "process:o2c", step, uses: ["performer"] }),
        ),
      ),
    );
    const journey = await session.call("get_process_journey", { process: "o2c" });
    const byJourney = journey.json.steps
      .filter((step: { performer?: string }) => step.performer === "role:vertrieb.innendienst")
      .map((step: { id: string }) => step.id)
      .sort();
    expect(
      performed
        .filter((step: { process: string }) => step.process === "process:o2c")
        .map((step: { step: string }) => step.step)
        .sort(),
    ).toEqual(byJourney);
  });

  test("covers KPIs, reports and fields: the reports and formula users of a KPI, the KPIs over a field", async () => {
    const measure = await session.call("get_element", { key: "measure:nettoumsatz" });
    expect(measure.isError, measure.text).toBe(false);
    expect(measure.json.element).toMatchObject({
      kind: "measure",
      department: "org:geschaeftsfuehrung",
      from: "field:rechnungsposition.nettowert",
      aliases: ["Umsatz", "Net sales"],
    });
    expect(measure.json.kindLabel).toBe("KPI");
    expect(measure.json.reports).toEqual(["report:monatsbericht"]);
    expect(measure.json.measures).toEqual(["measure:gutschriftenquote"]);
    expect(measure.json.source.department).toBe("org:geschaeftsfuehrung");

    const report = await session.call("get_element", { key: "monatsbericht" });
    expect(report.json.element).toMatchObject({
      kind: "report",
      system: "element:erp",
      measures: ["measure:nettoumsatz", "measure:umsatz"],
      trigger: { kind: "schedule", schedule: "monatlich, 3. Werktag" },
    });
    expect(report.json.names["measure:umsatz"]).toBe("Umsatz");

    const field = await session.call("get_element", { key: "field:kunde.branche" });
    expect(field.json.element).toMatchObject({
      kind: "field",
      parent: "data:kunde",
      group: "data:kunde.kontakt",
      type: "code",
    });
    expect(field.json.measures).toEqual(["measure:nettoumsatz"]);

    // A field is a part of its group; transaction data lists its fields as parts.
    const group = await session.call("get_element", { key: "data:kunde.kontakt" });
    expect(group.json.parts.map((part: { key: string }) => part.key)).toEqual([
      "field:kunde.branche",
      "field:kunde.nummer",
    ]);
    const kunde = await session.call("get_element", { key: "data:kunde" });
    expect(kunde.json.parts.map((part: { key: string }) => part.key)).toEqual([
      "data:kunde.kaufmaennisch",
      "data:kunde.kontakt",
    ]);
    const line = await session.call("get_element", { key: "data:rechnungsposition" });
    expect(line.json.parts).toContainEqual({
      key: "field:rechnungsposition.nettowert",
      kind: "field",
      name: "Nettowert",
    });
    expect(line.json.measures).toEqual(["measure:nettoumsatz"]);
  });

  test("findings about the element come with localized messages", async () => {
    const outcome = await session.call("get_element", { key: "einkauf.lieferantenbewertung" });
    expect(outcome.json.source).toMatchObject({ department: "org:einkauf", local: true });
    expect(outcome.json.diagnostics).toEqual([
      expect.objectContaining({
        code: "C4V-LOC-001",
        severity: "warning",
        target: "element:einkauf.lieferantenbewertung",
        message: expect.stringContaining("“Lieferantenbewertung.xlsx”"),
      }),
    ]);
  });

  test("kind labels follow the ctx locale", async () => {
    const german = await connect(exampleContext({ locale: "de" }));
    const outcome = await german.call("get_element", { key: "data:material" });
    await german.close();
    expect(outcome.json.kindLabel).toBe("Stammdaten");
    expect(outcome.json.parts.map((part: { key: string }) => part.key)).toEqual([
      "data:material.dispo",
      "data:material.einkauf",
      "data:material.konstruktion",
      "data:material.vertrieb",
    ]);
  });
});

describe("list_refs", () => {
  test("lists the host's refs and the default", async () => {
    const outcome = await session.call("list_refs");
    expect(outcome.json).toEqual({
      defaultRef: "main",
      refs: [
        {
          name: "main",
          kind: "main",
          commit: "4f2a9c1e4f2a9c1e4f2a9c1e4f2a9c1e4f2a9c1e",
          committedAt: "2026-11-01T10:00:00Z",
        },
        { name: "scenario/erp-2027", kind: "scenario", commit: "9c1e".repeat(10) },
      ],
    });
  });

  test("returns a snapshot's date, author and note for snapshot refs and no other kind", async () => {
    const taken = { createdAt: "2026-11-12T16:00:00Z", createdBy: "Jonas Weber" };
    const refs: McpRef[] = [
      ...REFS,
      // A host that hands a snapshot's details to another kind: list_refs drops them.
      {
        name: "proposal/42",
        kind: "proposal",
        commit: "7d3e".repeat(10),
        snapshot: { ...taken, note: "not a snapshot" },
      },
      {
        name: "snapshot/2026-q4",
        kind: "snapshot",
        commit: "b7d0".repeat(10),
        committedAt: "2026-11-12T15:58:00Z",
        snapshot: { ...taken, note: "Stand vor dem ERP-Wechsel" },
      },
      { name: "snapshot/ohne-notiz", kind: "snapshot", commit: "b7d0".repeat(10), snapshot: taken },
      // A lightweight tag has no tagger: no details.
      { name: "snapshot/leicht", kind: "snapshot", commit: "b7d0".repeat(10) },
    ];
    const host = await connect(exampleContext({ refs }));
    const outcome = await host.call("list_refs");
    await host.close();
    expect(outcome.isError, outcome.text).toBe(false);
    expect(ListRefsOutputSchema.parse(outcome.json).refs.slice(2)).toEqual([
      { name: "proposal/42", kind: "proposal", commit: "7d3e".repeat(10) },
      {
        name: "snapshot/2026-q4",
        kind: "snapshot",
        commit: "b7d0".repeat(10),
        committedAt: "2026-11-12T15:58:00Z",
        snapshot: { ...taken, note: "Stand vor dem ERP-Wechsel" },
      },
      { name: "snapshot/ohne-notiz", kind: "snapshot", commit: "b7d0".repeat(10), snapshot: taken },
      { name: "snapshot/leicht", kind: "snapshot", commit: "b7d0".repeat(10) },
    ]);
  });

  test("covers schemas, tables and columns: physical names, dialect, role, loads and lineage", async () => {
    const schema = (await session.call("get_element", { key: "schema:erp_dbo" })).json;
    expect(schema.element).toMatchObject({ kind: "schema", name: "dbo", database: "ERPDB" });
    expect(schema.physical).toEqual({
      physicalName: "ERPDB.dbo",
      sql: "ERPDB.dbo",
      dialect: "tsql",
      system: "element:erp",
    });
    expect(schema.parts.map((part: { key: string }) => part.key)).toEqual([
      "schema:erp_dbo.kunde",
      "schema:erp_dbo.rechnungskopf",
      "schema:erp_dbo.rechnungsposition",
      "schema:erp_dbo.werk",
    ]);
    const table = (await session.call("get_element", { key: "schema:erp_report.umsatz" })).json;
    expect(table.element).toMatchObject({ kind: "table", name: "UMSATZ", dbt: "fct_umsatz" });
    expect(table.physical).toEqual({
      physicalName: "ERPDB.report.UMSATZ",
      sql: "ERPDB.report.UMSATZ",
      dialect: "tsql",
      system: "element:erp",
      role: "fact",
      stores: ["data:rechnung", "data:rechnungsposition"],
      sources: ["schema:erp_dbo.rechnungskopf", "schema:erp_dbo.rechnungsposition"],
    });
    expect(table.parts).toContainEqual({
      key: "schema:erp_report.umsatz.nettowert",
      kind: "column",
      name: "NETTO",
    });
    const source = (await session.call("get_element", { key: "schema:erp_dbo.rechnungsposition" }))
      .json;
    expect(source.physical).toMatchObject({
      role: "source",
      loadedBy: ["schema:erp_report.umsatz"],
    });
    const column = (
      await session.call("get_element", { key: "schema:erp_report.umsatz.nettowert" })
    ).json;
    expect(column.physical).toEqual({
      physicalName: "ERPDB.report.UMSATZ.NETTO",
      sql: "ERPDB.report.UMSATZ.NETTO",
      dialect: "tsql",
      system: "element:erp",
      field: "field:rechnungsposition.nettowert",
      loadedFrom: ["schema:erp_dbo.rechnungsposition.nettowert"],
      origins: ["schema:erp_dbo.rechnungsposition.nettowert"],
    });
    // A surrogate key: the foreign keys that point to it; a references column stores no field.
    const surrogate = (
      await session.call("get_element", { key: "schema:erp_report.dim_kunde.kunde_key" })
    ).json;
    expect(surrogate.physical.referencedBy).toEqual([
      "schema:erp_report.umsatz.kunde_key",
      "schema:erp_report.umsatz_tag.kunde_key",
    ]);
    const foreign = (
      await session.call("get_element", { key: "schema:erp_report.umsatz.kunde_key" })
    ).json;
    expect(foreign.element).toMatchObject({ references: "schema:erp_report.dim_kunde.kunde_key" });
    expect(foreign.physical).not.toHaveProperty("field");
    expect(column.kindLabel).toBe("Column");
  });
});
