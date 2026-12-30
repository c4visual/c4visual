// elementFacts and elementDetails: what the web app's element panel and both live previews list
// about an element (moved from apps/web for the VS Code preview; apps/web's element tests
// cover them on the golden example).
import type { ModelDocument } from "@c4visual/model";
import { documentsAbout, elementDetails, elementFacts, previewTarget } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { department, iface, model as modelOf, module, process, system } from "./builders";
import { exampleDiagnostics, exampleModel, exampleStepSequences } from "./example";

const model = exampleModel();

describe("element facts", () => {
  test("a system's details: category, owner, level (technical), parts", () => {
    const facts = elementFacts(model, exampleDiagnostics(), "element:erp", {});
    const names = facts?.details.map((fact) => fact.name);
    expect(names).toEqual(expect.arrayContaining(["owner", "level", "parts"]));
    expect(facts?.details.find((fact) => fact.name === "level")?.technical).toBe(true);
  });

  test("the details alone are the facts' details, without the usage analyses", () => {
    for (const key of ["element:erp", "element:erp.pps", "interface:crm_erp_kunde"]) {
      expect(elementDetails(model, key)).toEqual(
        elementFacts(model, exampleDiagnostics(), key, {})?.details,
      );
    }
  });

  test("the archived processes on a system or module come last and say so (#784)", () => {
    const steps = [{ id: "a", system: "erp.pps" }];
    const archived = { properties: { lifecycle: "end_of_life" } };
    const small = modelOf(
      system("erp"),
      module("erp.pps"),
      process("alt", { department: "x", steps, ...archived }),
      process("neu", { department: "x", steps }),
    );
    for (const key of ["element:erp", "element:erp.pps"]) {
      const usage = elementFacts(small, [], key, {})?.usage;
      expect(usage?.find((fact) => fact.name === "processes")?.values, key).toEqual([
        { kind: "element", key: "process:neu" },
        { kind: "element", key: "process:alt", archived: true },
      ]);
    }
  });

  test("a zone names its assets and its conduits: the interfaces across its boundary", () => {
    const values = (zone: string, name: string, list: "details" | "usage") =>
      elementFacts(model, exampleDiagnostics(), zone, {})
        ?.[list].find((fact) => fact.name === name)
        ?.values.map((value) => (value.kind === "element" ? value.key : value));
    expect(values("element:ot_werk_b", "assets", "details")).toEqual([
      "element:cnc_01",
      "element:cnc_02",
      "element:edge_werk_b",
    ]);
    // cnc_01 and cnc_02 send to the edge gateway inside the zone: only the gateway's interface
    // to the MES crosses the boundary.
    expect(values("element:ot_werk_b", "conduits", "usage")).toEqual(["interface:edge_mes"]);
    expect(values("element:ot_werk_a", "assets", "details")).toEqual([
      "element:bde_werk_a",
      "element:sps_montage",
    ]);
    expect(values("element:ot_werk_a", "conduits", "usage")).toEqual([
      "interface:bde_mes",
      "interface:sps_erp_direkt",
    ]);
    // The details alone (a live preview's list) name the assets too.
    expect(elementDetails(model, "element:ot_werk_b")?.map((fact) => fact.name)).toContain(
      "assets",
    );
  });

  test("a zone without assets lists neither", () => {
    const elements = Object.fromEntries(
      Object.entries(model.elements).filter(([, element]) => element?.kind !== "asset"),
    );
    const facts = elementFacts({ ...model, elements }, [], "element:ot_werk_b", {});
    expect(facts?.details.map((fact) => fact.name)).not.toContain("assets");
    expect(facts?.usage).toEqual([]);
  });

  test("an unknown key has no facts", () => {
    expect(elementFacts(model, [], "element:nope", {})).toBeUndefined();
    expect(elementDetails(model, "element:nope")).toBeUndefined();
    expect(elementDetails(model, "toString")).toBeUndefined();
  });
});

test("connected interfaces are sorted, include both directions and a self-loop once", () => {
  const data = modelOf(
    system("a"),
    system("b"),
    system("isolated"),
    iface("outgoing", "a", "b"),
    iface("self", "a", "a"),
    iface("incoming", "b", "a"),
  );
  if (data.elements["element:a"]?.kind !== "system") throw new Error("Invalid interface fixture");
  const expected = [
    { kind: "element", key: "interface:incoming" },
    { kind: "element", key: "interface:outgoing" },
    { kind: "element", key: "interface:self" },
  ];
  const connected = (elements: typeof data.elements) =>
    elementFacts({ ...data, elements }, [], "element:a", {})?.usage.find(
      (fact) => fact.name === "interfaces",
    )?.values;
  expect(connected(data.elements)).toEqual(expected);
  expect(connected(Object.fromEntries(Object.entries(data.elements).reverse()))).toEqual(expected);
  expect(
    elementFacts(data, [], "element:isolated", {})?.usage.find(
      (fact) => fact.name === "interfaces",
    ),
  ).toBeUndefined();
});

// Spec 1.1: what the element panel and the live previews list about a KPI, a report and
// a field, against the hand-built example.
describe("KPIs, reports and fields", () => {
  /** `name: value, value` per fact; elements by key, enums as `set.value`. */
  function listed(key: string, part: "details" | "usage" = "details"): string[] {
    return (elementFacts(model, exampleDiagnostics(), key, {})?.[part] ?? []).map(
      (fact) =>
        `${fact.name}: ${fact.values
          .map((value) =>
            value.kind === "element"
              ? value.key
              : value.kind === "enum"
                ? `${value.set}.${value.value}`
                : value.text,
          )
          .join(", ")}`,
    );
  }

  test("a KPI: owner, unit, direction, target, its data and its other names", () => {
    expect(listed("measure:nettoumsatz")).toEqual([
      "department: org:geschaeftsfuehrung",
      "unit: EUR",
      "direction: measureDirection.up",
      "targetValue: +5 % gegenüber dem Vorjahr",
      "from: field:rechnungsposition.nettowert",
      "aggregation: measureAggregation.sum",
      "timeField: field:rechnung.datum",
      // Each breakdown by the field its path ends at.
      "breakdowns: field:kunde.branche, field:rechnung.waehrung, field:rechnungsposition.material",
      "aliases: Umsatz, Net sales",
    ]);
    // Who shows it and which KPIs are computed from it.
    expect(listed("measure:nettoumsatz", "usage")).toEqual([
      "reports: report:monatsbericht",
      "measures: measure:gutschriftenquote",
    ]);
  });

  test("a formula KPI lists the KPIs it computes with; a snapshot KPI its overTime", () => {
    expect(listed("measure:gutschriftenquote")).toContain(
      "formula: measure:nettoumsatz, measure:umsatz",
    );
    expect(listed("measure:bestandsmenge")).toContain("overTime: overTimeAggregation.last");
    expect(listed("measure:umsatz")).toEqual(["department: org:vertrieb"]);
  });

  test("a report: owner, tool, KPIs, recipients and rhythm", () => {
    expect(listed("report:monatsbericht")).toEqual([
      "department: org:geschaeftsfuehrung",
      "tool: element:erp",
      "measures: measure:nettoumsatz, measure:umsatz",
      "recipients: org:vertrieb, role:geschaeftsfuehrung.gf",
      "rhythm: trigger.schedule, monatlich, 3. Werktag",
    ]);
  });

  test("a field: its record and group, what it holds, its group's leading system", () => {
    expect(listed("field:kunde.nummer")).toEqual([
      "dataObject: data:kunde",
      "group: data:kunde.kontakt",
      "fieldType: fieldType.text",
      "keyField: flag.yes",
      "leading: element:crm",
      "aliases: Debitorennummer",
    ]);
    expect(listed("field:kunde.branche")).toContain(
      "codeList: MB · Maschinenbau, AU · Automotive, SO",
    );
    // A field of transaction data: the record's origin; a unit from a field of the header.
    expect(listed("field:rechnung.kunde")).toEqual([
      "dataObject: data:rechnung",
      "references: data:kunde",
      "origin: element:erp",
    ]);
    expect(listed("field:rechnungsposition.nettowert")).toContain("unit: field:rechnung.waehrung");
    expect(listed("field:rechnung.gewicht")).toContain("unit: kg");
    // The KPIs that read it: `from`, or a hop of a path.
    expect(listed("field:rechnungsposition.nettowert", "usage")).toEqual([
      "measures: measure:nettoumsatz",
    ]);
    expect(listed("field:kunde.branche", "usage")).toEqual(["measures: measure:nettoumsatz"]);
  });
});

/** `name: value, value` per fact; elements by key, enums as `set.value`, technical marked. */
function factLines(key: string, part: "details" | "usage" = "details"): string[] {
  return (elementFacts(model, exampleDiagnostics(), key, {})?.[part] ?? []).map(
    (fact) =>
      `${fact.name}${fact.technical === true ? " (technical)" : ""}: ${fact.values
        .map((value) =>
          value.kind === "element"
            ? value.key
            : value.kind === "enum"
              ? `${value.set}.${value.value}`
              : value.text,
        )
        .join(", ")}`,
  );
}

describe("parts of a system", () => {
  test("a container names its system; a component names its system and its container", () => {
    expect(factLines("element:erp.app")).toContain("system: element:erp");
    // A component's parent is its container: the System fact still names the system.
    expect(factLines("element:erp.app.api")).toEqual([
      "system: element:erp",
      "parent: element:erp.app",
      "technology (technical): JSON über HTTPS",
    ]);
  });
});

// Spec 1.2: what the element panel and the live previews list about a physical schema, a
// table and a column, against the hand-built example (catalog/schemas/erp.c4v).
describe("schemas, tables and columns", () => {
  test("a schema: its system, physical name, database, dialect, landing, tables and caveats", () => {
    expect(factLines("schema:erp_dbo")).toEqual([
      "system: element:erp.db",
      "physicalName (technical): ERPDB.dbo",
      "database (technical): ERPDB",
      // From the container's technology "Microsoft SQL Server".
      "dialect (technical): dialect.tsql",
      "landing (technical): BIDW.raw_erp",
      "tables: schema:erp_dbo.kunde, schema:erp_dbo.rechnungskopf, schema:erp_dbo.rechnungsposition, schema:erp_dbo.werk",
    ]);
    expect(factLines("schema:erp_report")).toContain(
      "caveats: Nächtlich geladen: Buchungen des laufenden Tages stehen nur in dbo.",
    );
  });

  test("a table: schema, physical name, derived role, what it holds, its loads and dbt model", () => {
    expect(factLines("schema:erp_report.umsatz")).toEqual([
      "schema: schema:erp_report",
      "physicalName (technical): ERPDB.report.UMSATZ",
      "tableRole: tableRole.fact",
      "holds: data:rechnungsposition",
      "loadsFrom: schema:erp_dbo.rechnungskopf, schema:erp_dbo.rechnungsposition",
      "dbt (technical): fct_umsatz",
      "columns: schema:erp_report.umsatz.datum, schema:erp_report.umsatz.datum_key, schema:erp_report.umsatz.kunde_key, schema:erp_report.umsatz.nettowert, schema:erp_report.umsatz.position, schema:erp_report.umsatz.rechnung",
      "caveats: Gutschriften sind negative Zeilen.",
    ]);
    // An org dimension holds the site; the date dimension is of kind date.
    expect(factLines("schema:erp_dbo.werk")).toContain("holds: elementKind.site");
    expect(factLines("schema:erp_report.dim_datum")).toContain("tableKind: tableKind.date");
    expect(factLines("schema:erp_report.dim_datum")).toContain("tableRole: tableRole.dimension");
    // A source table: who loads from it.
    expect(factLines("schema:erp_dbo.rechnungskopf")).toContain("tableRole: tableRole.source");
    expect(factLines("schema:erp_dbo.rechnungskopf", "usage")).toEqual([
      "loadsInto: schema:erp_report.umsatz, schema:erp_report.umsatz_tag",
    ]);
  });

  test("a column: table, physical name, key and surrogate flags, datatype, mapped field, foreign key, validity", () => {
    expect(factLines("schema:erp_dbo.rechnungskopf.nummer")).toEqual([
      "table: schema:erp_dbo.rechnungskopf",
      "physicalName (technical): ERPDB.dbo.RECHNUNGSKOPF.RECHNUNG_NR",
      "keyColumn: flag.yes",
      "datatype (technical): NVARCHAR(10)",
      "maps: field:rechnung.nummer",
    ]);
    expect(factLines("schema:erp_report.umsatz.kunde_key")).toEqual([
      "table: schema:erp_report.umsatz",
      "physicalName (technical): ERPDB.report.UMSATZ.KUNDE_KEY",
      "maps: field:rechnung.kunde",
      "references: schema:erp_report.dim_kunde.kunde_key",
    ]);
    expect(factLines("schema:erp_report.dim_kunde.kunde_key")).toContain("surrogate: flag.yes");
    expect(factLines("schema:erp_report.dim_kunde.gueltig_ab")).toContain("history: history.from");
    expect(factLines("schema:erp_report.umsatz.nettowert")).toContain(
      "caveats: In der Belegwährung der Rechnung, nicht umgerechnet.",
    );
    // The foreign keys that point to a key column.
    expect(factLines("schema:erp_report.dim_kunde.kunde_key", "usage")).toEqual([
      "referencedBy: schema:erp_report.umsatz.kunde_key, schema:erp_report.umsatz_tag.kunde_key",
    ]);
  });
});

describe("documents (spec 1.6)", () => {
  const document = (
    path: string,
    fields: Partial<ModelDocument> & Pick<ModelDocument, "describes">,
  ): ModelDocument => ({
    kind: "document",
    key: `document:${path}`,
    id: path.slice(path.lastIndexOf(".") + 1),
    name: path,
    tags: [],
    properties: {},
    provenance: system("x").provenance,
    ...fields,
  });
  const company = modelOf(
    department("einkauf"),
    system("erp"),
    system("wms"),
    iface("erp_wms", "erp", "wms"),
    process("p2p", { department: "einkauf", steps: [] }),
    process("versand", { department: "logistik", steps: [] }),
    document("einkauf.bestellen", {
      department: "org:einkauf",
      documentKind: "work_instruction",
      file: "departments/einkauf/bestellen.md",
      describes: [
        // Another department's process relates nothing (C4V-REF-001).
        { target: "process:versand" },
        { target: "process:p2p", step: "a" },
        { target: "process:p2p", step: "b" },
      ],
    }),
    document("einkauf.reklamation", { department: "org:einkauf", describes: [] }),
    document("hilfe", {
      documentKind: "system_guide",
      describes: [{ target: "element:erp" }, { target: "interface:erp_wms" }],
    }),
  );

  test("a document: owner, kind, what it describes, its file (technical)", () => {
    expect(elementDetails(company, "document:einkauf.bestellen")).toEqual([
      { name: "department", values: [{ kind: "element", key: "org:einkauf" }] },
      {
        name: "documentKind",
        values: [{ kind: "enum", set: "documentKind", value: "work_instruction" }],
      },
      { name: "describes", values: [{ kind: "element", key: "process:p2p" }] },
      {
        name: "file",
        technical: true,
        values: [{ kind: "text", text: "departments/einkauf/bestellen.md", mono: true }],
      },
    ]);
  });

  test("a process, a system and an interface name their documents", () => {
    const documents = (key: string) =>
      elementFacts(company, [], key, {})?.usage.find((fact) => fact.name === "documents")?.values;
    expect(documents("process:p2p")).toEqual([
      { kind: "element", key: "document:einkauf.bestellen" },
    ]);
    for (const key of ["element:erp", "interface:erp_wms"]) {
      expect(documents(key)).toEqual([{ kind: "element", key: "document:hilfe" }]);
    }
    expect(documents("process:versand")).toBeUndefined();
  });

  test("a system also names those of its modules, and a module those of its system", () => {
    const erp = document("erp", { describes: [{ target: "element:erp" }] });
    const lager = document("lager", { describes: [{ target: "element:erp.lager" }] });
    const parts = modelOf(system("erp"), module("erp.lager"), module("erp.einkauf"), erp, lager);
    const about = (key: string) => {
      const element = parts.elements[key as `element:${string}`];
      return element === undefined ? [] : documentsAbout(parts, element, {});
    };
    expect(about("element:erp")).toEqual([erp.key, lager.key]);
    expect(about("element:erp.lager")).toEqual([lager.key, erp.key]);
    expect(about("element:erp.einkauf")).toEqual([erp.key]);
  });

  test("a role names those of the steps it performs, also by its lane", () => {
    const o2c = document("vertrieb.o2c", {
      department: "org:vertrieb",
      describes: [{ target: "process:o2c" }],
    });
    const drawn = { ...model, elements: { ...model.elements, [o2c.key]: o2c } };
    const facts = elementFacts(drawn, [], "role:logistik.versand", exampleStepSequences());
    expect(facts?.usage.find((fact) => fact.name === "documents")?.values).toEqual([
      { kind: "element", key: "document:vertrieb.o2c" },
    ]);
  });

  test("the preview: what it describes first, else its department, else the company", () => {
    const preview = (key: `document:${string}`) =>
      previewTarget(company, key, { audience: "expert", ref: "main" });
    expect(preview("document:einkauf.bestellen")).toMatchObject({
      key: "document:einkauf.bestellen",
      view: "journey",
      focus: "process:p2p",
    });
    expect(preview("document:hilfe")).toMatchObject({
      view: "systemContext",
      focus: "element:erp",
    });
    expect(preview("document:einkauf.reklamation")).toMatchObject({
      view: "landscape",
      focus: "org:einkauf",
    });
  });
});
