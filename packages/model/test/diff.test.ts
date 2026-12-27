import {
  type CompanyModel,
  compareElementKeys,
  diff,
  type ElementKey,
  type ModelElement,
  type PropertyScale,
  REFERENCE_FIELD_NAMES,
  type RenamedKeys,
  type System,
  summarizeDiff,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import type { InstructionWarningSettings } from "../src/analysis/work-instructions";
import {
  actor,
  asset,
  capability,
  column,
  department,
  field,
  group,
  iface,
  legalEntity,
  masterData,
  measure,
  model,
  module,
  type ProcessOptions,
  process,
  range,
  report,
  role,
  type StepSpec,
  site,
  stage,
  system,
  table,
  transactionData,
  valueStream,
  zone,
} from "./builders";

const EMPTY: CompanyModel = { elements: {} };

/** The field changes of the one changed element. */
function fieldsOf(before: ModelElement, after: ModelElement) {
  const result = diff(model(before), model(after));
  expect(result.added).toEqual([]);
  expect(result.removed).toEqual([]);
  return result.changed.flatMap((element) => element.fields);
}

/** A model with the elements inserted in the given order (the builder sorts them). */
function unsorted(...elements: readonly ModelElement[]): CompanyModel {
  return { elements: Object.fromEntries(elements.map((e) => [e.key, e])) } as CompanyModel;
}

describe("workspace settings", () => {
  test("compares the effective settings and includes their old and new values in summaries", () => {
    const proposed = { ...EMPTY, currency: "USD", fiscalYearStart: 4 };
    const changes = diff(EMPTY, proposed);
    const settings = [
      { setting: "currency", before: "EUR", after: "USD" },
      { setting: "fiscalYearStart", before: 1, after: 4 },
    ];
    expect(changes).toEqual({ added: [], removed: [], changed: [], workspaceSettings: settings });
    expect(summarizeDiff(changes, EMPTY, proposed)).toEqual(
      settings.map((change) => ({ change: "workspaceSettingChanged", ...change })),
    );
    expect(diff(EMPTY, { ...EMPTY, currency: "EUR", fiscalYearStart: 1 })).not.toHaveProperty(
      "workspaceSettings",
    );
    expect(diff(proposed, EMPTY).workspaceSettings).toEqual(
      settings.map(({ setting, before, after }) => ({ setting, before: after, after: before })),
    );
  });
});

describe("who is told about missing work instructions", () => {
  const elements = [
    department("lager", { name: "Lager" }),
    department("vertrieb", { name: "Vertrieb" }),
  ];
  const plain = model(...elements);
  const changes = (from: InstructionWarningSettings, to: InstructionWarningSettings) =>
    diff({ ...plain, workInstructionWarnings: from }, { ...plain, workInstructionWarnings: to })
      .workspaceSettings;
  const setting = "workInstructionWarnings";

  test("the company's choice and each department's own are compared, null is the company's", () => {
    expect(
      changes(
        { departments: { "org:lager": "never" } },
        { company: "always", departments: { "org:vertrieb": "automatic" } },
      ),
    ).toEqual([
      { setting, before: "automatic", after: "always" },
      { setting, department: "org:lager", name: "Lager", before: "never", after: null },
      { setting, department: "org:vertrieb", name: "Vertrieb", before: null, after: "automatic" },
    ]);
  });

  test("a default written out and a department that does not exist are no change", () => {
    expect(
      changes({}, { company: "automatic", departments: { "org:weg": "never" } }),
    ).toBeUndefined();
  });
});

describe("keys", () => {
  test("lists added, removed and changed keys, each sorted by key, with kind and department", () => {
    const before = model(
      system("erp"),
      system("crm"),
      system("vertrieb.excel", { local: true }),
      department("vertrieb", { name: "Vertrieb" }),
    );
    const after = unsorted(
      department("vertrieb", { name: "Vertrieb & Service" }),
      module("erp.pps"),
      system("erp"),
      system("dms"),
      role("vertrieb.innendienst"),
    );
    const result = diff(before, after);
    expect(result.added).toEqual([
      { key: "element:dms", kind: "system" },
      { key: "element:erp.pps", kind: "module" },
      { key: "role:vertrieb.innendienst", kind: "role", department: "org:vertrieb" },
    ]);
    expect(result.removed).toEqual([
      { key: "element:crm", kind: "system" },
      { key: "element:vertrieb.excel", kind: "system", department: "org:vertrieb" },
    ]);
    expect(result.changed).toEqual([
      {
        key: "org:vertrieb",
        kind: "department",
        department: "org:vertrieb",
        fields: [
          { type: "value", path: ["name"], before: "Vertrieb", after: "Vertrieb & Service" },
        ],
      },
    ]);
  });

  test("equal models give an empty diff; an empty model adds or removes everything", () => {
    const workspace = model(system("erp"), module("erp.pps"), iface("erp_mes", "erp", "mes"));
    expect(diff(workspace, workspace)).toEqual({ added: [], removed: [], changed: [] });
    expect(diff(EMPTY, workspace).added.map((entry) => entry.key)).toEqual([
      "element:erp",
      "element:erp.pps",
      "interface:erp_mes",
    ]);
    expect(diff(workspace, EMPTY).removed).toHaveLength(3);
  });

  test("does not depend on the order of elements, object keys or set-like lists", () => {
    const erp = system("erp", { tags: ["a", "b"], supports: ["auftrag", "einkauf"] });
    const shuffled = Object.fromEntries(Object.entries(erp).reverse()) as unknown as System;
    const before = unsorted(system("mes"), erp);
    const after = unsorted(
      { ...shuffled, tags: ["b", "a"], supports: ["capability:einkauf", "capability:auftrag"] },
      system("mes"),
    );
    expect(diff(before, after)).toEqual({ added: [], removed: [], changed: [] });
    const forward = diff(model(system("a"), system("b")), model(system("b", { name: "B" })));
    const backward = diff(unsorted(system("b"), system("a")), unsorted(system("b", { name: "B" })));
    expect(backward).toEqual(forward);
  });

  test("is plain JSON: a JSON round trip of the models gives the same diff", () => {
    const before = model(system("erp", { vendor: "SAP" }), process("o2c", o2c()));
    const after = model(system("erp"), process("o2c", { ...o2c(), name: "Order to Cash" }));
    const result = diff(before, after);
    const roundTrip = (m: CompanyModel) => JSON.parse(JSON.stringify(m)) as CompanyModel;
    expect(diff(roundTrip(before), roundTrip(after))).toEqual(result);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });
});

describe("provenance", () => {
  test("is ignored at any depth: moved elements, steps, lanes and relationships are no change", () => {
    const relationships = [{ source: "app", target: "db", label: "SQL" }];
    const before = model(
      system("erp", { relationships }),
      process("o2c", { ...o2c(), lanes: [{ id: "Lane_vt", role: "innendienst" }] }),
    );
    const after = model(
      system("erp", { file: "catalog/erp.c4v", line: 40, relationships }),
      process("o2c", {
        ...o2c(),
        file: "departments/vertrieb/o2c.c4v",
        line: 12,
        lanes: [{ id: "Lane_vt", role: "innendienst", line: 30 }],
        steps: o2c().steps.map((step, index) => ({ ...step, line: 20 + index })),
      }),
    );
    expect(diff(before, after)).toEqual({ added: [], removed: [], changed: [] });
  });

  test("a property named provenance is content", () => {
    const fields = fieldsOf(
      system("erp", { properties: { provenance: "x" } }),
      system("erp", { properties: { provenance: "y" } }),
    );
    expect(fields).toEqual([
      { type: "value", path: ["properties", "provenance"], before: "x", after: "y" },
    ]);
  });

  test("an undefined field counts as absent", () => {
    const erp = system("erp");
    expect(diff(model(erp), model({ ...erp, vendor: undefined }))).toEqual({
      added: [],
      removed: [],
      changed: [],
    });
  });
});

describe("fields", () => {
  test("scalars set, changed and removed, with their values", () => {
    const fields = fieldsOf(
      system("erp", { vendor: "SAP", category: "erp" }),
      system("erp", { vendor: "proALPHA", owner: "it", external: true, category: "erp" }),
    );
    expect(fields).toEqual([
      { type: "value", path: ["external"], before: false, after: true },
      { type: "value", path: ["owner"], after: "org:it" },
      { type: "value", path: ["vendor"], before: "SAP", after: "proALPHA" },
    ]);
    expect(fieldsOf(system("erp", { url: "https://erp" }), system("erp"))).toEqual([
      { type: "value", path: ["url"], before: "https://erp" },
    ]);
  });

  test("a measure (spec 1.1): its scalars, lists and owning department", () => {
    const fields = fieldsOf(
      measure("nettoumsatz", {
        department: "controlling",
        unit: "EUR",
        targetValue: "+5 %",
        aliases: ["Umsatz"],
      }),
      measure("nettoumsatz", {
        department: "geschaeftsfuehrung",
        unit: "TEUR",
        direction: "up",
        targetValue: "+5 %",
        aliases: ["Umsatz", "Net sales"],
        caveats: ["Ohne Intercompany"],
      }),
    );
    expect(fields).toEqual([
      { type: "items", path: ["aliases"], added: ["Net sales"], removed: [] },
      { type: "items", path: ["caveats"], added: ["Ohne Intercompany"], removed: [] },
      {
        type: "value",
        path: ["department"],
        before: "org:controlling",
        after: "org:geschaeftsfuehrung",
      },
      { type: "value", path: ["direction"], after: "up" },
      { type: "value", path: ["unit"], before: "EUR", after: "TEUR" },
    ]);
  });

  test("a measure's department follows a rename; its target text is no reference", () => {
    const before = model(
      department("controlling", { name: "Controlling" }),
      measure("dso", { department: "controlling", targetValue: "org:controlling" }),
    );
    const after = model(
      department("finanzen", { name: "Controlling" }),
      measure("dso", { department: "finanzen", targetValue: "org:controlling" }),
    );
    const result = diff(before, after, { renamedKeys: { "org:controlling": "org:finanzen" } });
    expect(result.changed.map(({ key, fields }) => ({ key, fields }))).toEqual([
      {
        key: "org:finanzen",
        fields: [
          { type: "value", path: ["key"], before: "org:controlling", after: "org:finanzen" },
        ],
      },
    ]);
  });

  test("reports (spec 1.1): added, removed and changed, with their references", () => {
    const before = model(
      report("monatsbericht", {
        department: "controlling",
        system: "erp",
        measures: ["nettoumsatz", "dso"],
        recipients: ["org:geschaeftsfuehrung"],
        trigger: { schedule: "monatlich" },
      }),
      report("altbericht", { department: "controlling", system: "controlling.liste" }),
    );
    const after = model(
      report("monatsbericht", {
        department: "controlling",
        system: "bi",
        measures: ["nettoumsatz", "liefertreue"],
        recipients: ["org:geschaeftsfuehrung", "role:vertrieb.innendienst"],
        trigger: { schedule: "monatlich, 3. Werktag" },
        aliases: ["Monatsreport"],
      }),
      report("wochenbericht", {
        department: "vertrieb",
        measures: ["umsatz"],
        recipients: ["element:handelsvertreter"],
        trigger: "ondemand",
      }),
    );
    expect(diff(before, after)).toEqual({
      added: [{ key: "report:wochenbericht", kind: "report", department: "org:vertrieb" }],
      removed: [{ key: "report:altbericht", kind: "report", department: "org:controlling" }],
      changed: [
        {
          key: "report:monatsbericht",
          kind: "report",
          department: "org:controlling",
          fields: [
            { type: "items", path: ["aliases"], added: ["Monatsreport"], removed: [] },
            {
              type: "items",
              path: ["measures"],
              added: ["measure:liefertreue"],
              removed: ["measure:dso"],
            },
            {
              type: "items",
              path: ["recipients"],
              added: ["role:vertrieb.innendienst"],
              removed: [],
            },
            { type: "value", path: ["system"], before: "element:erp", after: "element:bi" },
            {
              type: "value",
              path: ["trigger"],
              before: { kind: "schedule", schedule: "monatlich" },
              after: { kind: "schedule", schedule: "monatlich, 3. Werktag" },
            },
          ],
        },
      ],
    });
  });

  test("fields (spec 1.1): added, removed and changed; a move to another group is a change", () => {
    const before = model(
      masterData("kunde", { aliases: ["Debitor"] }),
      group("kunde.kontakt"),
      group("kunde.finanzen"),
      field("kunde.nummer", { name: "Kundennummer", group: "kontakt" }),
      field("kunde.fax", { group: "kontakt" }),
      transactionData("rechnung"),
      field("rechnung.datum", { caveats: ["Datum der letzten Lieferung."] }),
    );
    const after = model(
      masterData("kunde", { aliases: ["Debitor", "Customer"] }),
      group("kunde.kontakt"),
      group("kunde.finanzen"),
      field("kunde.nummer", { name: "Kundennummer", group: "finanzen", aliases: ["Debitornr"] }),
      field("kunde.kreditlimit", { group: "finanzen" }),
      transactionData("rechnung"),
      field("rechnung.datum", { description: "Rechnungsdatum" }),
    );
    expect(diff(before, after)).toEqual({
      added: [{ key: "field:kunde.kreditlimit", kind: "field" }],
      removed: [{ key: "field:kunde.fax", kind: "field" }],
      changed: [
        {
          key: "data:kunde",
          kind: "masterData",
          fields: [{ type: "items", path: ["aliases"], added: ["Customer"], removed: [] }],
        },
        {
          key: "field:kunde.nummer",
          kind: "field",
          fields: [
            { type: "items", path: ["aliases"], added: ["Debitornr"], removed: [] },
            {
              type: "value",
              path: ["group"],
              before: "data:kunde.kontakt",
              after: "data:kunde.finanzen",
            },
          ],
        },
        {
          key: "field:rechnung.datum",
          kind: "field",
          fields: [
            {
              type: "items",
              path: ["caveats"],
              added: [],
              removed: ["Datum der letzten Lieferung."],
            },
            { type: "value", path: ["description"], after: "Rechnungsdatum" },
          ],
        },
      ],
    });
  });

  test("a field follows its object's and its group's rename", () => {
    const before = model(
      masterData("kunde"),
      group("kunde.kontakt"),
      field("kunde.nummer", { group: "kontakt" }),
    );
    const after = model(
      masterData("debitor"),
      group("debitor.stamm"),
      field("debitor.nummer", { group: "stamm" }),
    );
    const renamedKeys = {
      "data:kunde": "data:debitor",
      "data:kunde.kontakt": "data:debitor.stamm",
      "field:kunde.nummer": "field:debitor.nummer",
    } as const;
    const result = diff(before, after, { renamedKeys });
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([]);
    // The field's `parent` and `group` follow the renames: only its own key changed.
    expect(result.changed.find((element) => element.key === "field:debitor.nummer")).toEqual({
      key: "field:debitor.nummer",
      kind: "field",
      fields: [
        {
          type: "value",
          path: ["key"],
          before: "field:kunde.nummer",
          after: "field:debitor.nummer",
        },
      ],
    });
  });

  test("a process's stages and hand-offs and a stage's order are changes; they follow a rename", () => {
    const stream = (order: readonly [string, string]) => [
      valueStream("o2c"),
      stage(`o2c.${order[0]}`, 0),
      stage(`o2c.${order[1]}`, 1),
    ];
    const before = model(
      ...stream(["auftrag", "versand"]),
      process("a", { department: "v", stages: ["o2c.auftrag"], triggers: ["b"] }),
      process("b", { department: "v" }),
      process("c", { department: "v" }),
    );
    const after = model(
      ...stream(["versand", "auftrag"]),
      process("a", {
        department: "v",
        stages: ["o2c.versand"],
        triggers: ["c"],
        notTriggers: ["b"],
      }),
      process("b", { department: "v" }),
      process("c", { department: "v" }),
    );
    const changed = Object.fromEntries(
      diff(before, after).changed.map((element) => [element.key, element.fields]),
    );
    expect(changed["process:a"]).toEqual([
      { type: "items", path: ["notTriggers"], added: ["process:b"], removed: [] },
      {
        type: "items",
        path: ["stages"],
        added: ["stage:o2c.versand"],
        removed: ["stage:o2c.auftrag"],
      },
      { type: "items", path: ["triggers"], added: ["process:c"], removed: ["process:b"] },
    ]);
    // Reordered stages: each stage's order changed.
    expect(changed["stage:o2c.auftrag"]).toEqual([
      { type: "value", path: ["order"], before: 0, after: 1 },
    ]);
    // A renamed stage: the process's `stage` follows it, no change of the process.
    const renamed = model(
      valueStream("o2c"),
      stage("o2c.bestellung", 0),
      stage("o2c.versand", 1),
      process("a", { department: "v", stages: ["o2c.bestellung"], triggers: ["b"] }),
      process("b", { department: "v" }),
      process("c", { department: "v" }),
    );
    const result = diff(before, renamed, {
      renamedKeys: { "stage:o2c.auftrag": "stage:o2c.bestellung" },
    });
    expect(result.changed.map((element) => element.key)).toEqual(["stage:o2c.bestellung"]);
  });

  describe("the order of a process's stages (the first per value stream is its place)", () => {
    const streams = [
      valueStream("o2c"),
      stage("o2c.auftrag", 0),
      stage("o2c.versand", 1),
      stage("o2c.rechnung", 2),
      valueStream("p2p"),
      stage("p2p.bedarf", 0),
    ];
    const placed = (stages: readonly string[], extra: readonly ModelElement[] = streams) =>
      model(...extra, process("a", { department: "v", stages }));
    const processFields = (result: ReturnType<typeof diff>) =>
      result.changed.find((element) => element.key === "process:a")?.fields;

    test("two stages of one stream swapped: an order change at `stages`, no items change", () => {
      const result = diff(
        placed(["o2c.auftrag", "o2c.versand"]),
        placed(["o2c.versand", "o2c.auftrag"]),
      );
      expect(processFields(result)).toEqual([
        {
          type: "order",
          path: ["stages"],
          before: ["stage:o2c.auftrag", "stage:o2c.versand"],
          after: ["stage:o2c.versand", "stage:o2c.auftrag"],
        },
      ]);
    });

    test("added and removed stages alone are an items change only", () => {
      const result = diff(
        placed(["o2c.auftrag", "o2c.versand"]),
        placed(["p2p.bedarf", "o2c.auftrag", "o2c.rechnung"]),
      );
      expect(processFields(result)).toEqual([
        {
          type: "items",
          path: ["stages"],
          added: ["stage:o2c.rechnung", "stage:p2p.bedarf"],
          removed: ["stage:o2c.versand"],
        },
      ]);
    });

    test("a stage added and the common ones swapped: the items change, then the order change", () => {
      const result = diff(
        placed(["o2c.auftrag", "o2c.versand"]),
        placed(["o2c.versand", "o2c.rechnung", "o2c.auftrag"]),
      );
      expect(processFields(result)).toEqual([
        { type: "items", path: ["stages"], added: ["stage:o2c.rechnung"], removed: [] },
        {
          type: "order",
          path: ["stages"],
          before: ["stage:o2c.auftrag", "stage:o2c.versand"],
          after: ["stage:o2c.versand", "stage:o2c.rechnung", "stage:o2c.auftrag"],
        },
      ]);
    });

    test("a renamed stage or value stream alone is no order change; a swap under a rename is", () => {
      const before = placed(["o2c.auftrag", "o2c.versand"]);
      const renamedStage = [
        valueStream("o2c"),
        stage("o2c.bestellung", 0),
        stage("o2c.versand", 1),
      ];
      const stageRename = {
        renamedKeys: { "stage:o2c.auftrag": "stage:o2c.bestellung" },
      } satisfies { renamedKeys: RenamedKeys };
      expect(
        processFields(
          diff(before, placed(["o2c.bestellung", "o2c.versand"], renamedStage), stageRename),
        ),
      ).toBeUndefined();
      expect(
        processFields(
          diff(before, placed(["o2c.versand", "o2c.bestellung"], renamedStage), stageRename),
        ),
      ).toEqual([
        {
          type: "order",
          path: ["stages"],
          before: ["stage:o2c.auftrag", "stage:o2c.versand"],
          after: ["stage:o2c.versand", "stage:o2c.bestellung"],
        },
      ]);
      const renamedStream = [valueStream("otc"), stage("otc.auftrag", 0), stage("otc.versand", 1)];
      expect(
        processFields(
          diff(before, placed(["otc.auftrag", "otc.versand"], renamedStream), {
            renamedKeys: {
              "valueStream:o2c": "valueStream:otc",
              "stage:o2c.auftrag": "stage:otc.auftrag",
              "stage:o2c.versand": "stage:otc.versand",
            },
          }),
        ),
      ).toBeUndefined();
    });

    test("a stage written twice: its later occurrence is no order change", () => {
      const result = diff(
        placed(["o2c.auftrag", "o2c.versand", "o2c.auftrag"]),
        placed(["o2c.auftrag", "o2c.versand"]),
      );
      expect(processFields(result)).toEqual([
        { type: "items", path: ["stages"], added: [], removed: ["stage:o2c.auftrag"] },
      ]);
    });
  });

  test("a field's attributes (spec 1.1) are changes; `references` and `unitField` follow a rename", () => {
    const before = model(
      masterData("kunde"),
      transactionData("rechnung"),
      field("rechnung.kunde", { references: "kunde" }),
      field("rechnung.wert", { type: "amount", unitField: "waehrung" }),
      field("rechnung.waehrung", { name: "Währung", type: "code", values: [{ code: "EUR" }] }),
    );
    const after = model(
      masterData("debitor"),
      transactionData("rechnung"),
      field("rechnung.kunde", { references: "debitor", key: true }),
      field("rechnung.wert", { type: "amount", unitField: "devise" }),
      field("rechnung.devise", {
        name: "Währung",
        type: "code",
        values: [{ code: "EUR", label: "Euro" }, { code: "CHF" }],
      }),
    );
    const renamedKeys = {
      "data:kunde": "data:debitor",
      "field:rechnung.waehrung": "field:rechnung.devise",
    } as const;
    const result = diff(before, after, { renamedKeys });
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([]);
    const fields = new Map(result.changed.map((element) => [element.key, element.fields]));
    // `references` follows the object's rename: only the new `key` flag is a change.
    expect(fields.get("field:rechnung.kunde")).toEqual([
      { type: "value", path: ["keyField"], before: false, after: true },
    ]);
    // `unitField` follows the field's rename: no change at all.
    expect(fields.has("field:rechnung.wert")).toBe(false);
    expect(fields.get("field:rechnung.devise")?.map((change) => change.path)).toEqual([
      ["key"],
      ["values"],
    ]);
  });

  test("transaction structure (spec 1.1) is a change; `partOf` follows the header's rename", () => {
    const before = model(
      transactionData("rechnung"),
      transactionData("position", { partOf: "rechnung", grain: "Eine Zeile" }),
      transactionData("bestand"),
    );
    const after = model(
      transactionData("faktura"),
      transactionData("position", { partOf: "faktura", grain: "Eine Zeile je Position" }),
      transactionData("bestand", { snapshot: "periodic" }),
    );
    const result = diff(before, after, { renamedKeys: { "data:rechnung": "data:faktura" } });
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([]);
    const fields = new Map(result.changed.map((element) => [element.key, element.fields]));
    // `partOf` follows the header's rename: only the new grain label is a change.
    expect(fields.get("data:position")).toEqual([
      { type: "value", path: ["grain"], before: "Eine Zeile", after: "Eine Zeile je Position" },
    ]);
    expect(fields.get("data:bestand")?.map((change) => change.path)).toEqual([["snapshot"]]);
    // Without the rename, the header is another element.
    const unrenamed = diff(before, after).changed.find(({ key }) => key === "data:position");
    expect(unrenamed?.fields.map((change) => change.path)).toEqual([["grain"], ["partOf"]]);
  });

  test("a report's tool, measures and recipients follow a rename", () => {
    const before = model(
      system("bi"),
      measure("umsatz", { department: "vertrieb" }),
      role("vertrieb.innendienst"),
      report("wochenbericht", {
        department: "vertrieb",
        system: "bi",
        measures: ["umsatz"],
        recipients: ["role:vertrieb.innendienst"],
      }),
    );
    const after = model(
      system("reporting"),
      measure("auftragsumsatz", { department: "vertrieb" }),
      role("vertrieb.vertriebsinnendienst"),
      report("wochenbericht", {
        department: "vertrieb",
        system: "reporting",
        measures: ["auftragsumsatz"],
        recipients: ["role:vertrieb.vertriebsinnendienst"],
      }),
    );
    const renamedKeys = {
      "element:bi": "element:reporting",
      "measure:umsatz": "measure:auftragsumsatz",
      "role:vertrieb.innendienst": "role:vertrieb.vertriebsinnendienst",
    } as const;
    const result = diff(before, after, { renamedKeys });
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([]);
    expect(result.changed.map((element) => element.key)).toEqual([
      "element:reporting",
      "measure:auftragsumsatz",
      "role:vertrieb.vertriebsinnendienst",
    ]);
  });

  test("properties entry by entry", () => {
    const fields = fieldsOf(
      system("erp", { properties: { lifecycle: "active", cost: "100" } }),
      system("erp", { properties: { lifecycle: "phaseOut", criticality: "high", cost: "100" } }),
    );
    expect(fields).toEqual([
      { type: "value", path: ["properties", "criticality"], after: "high" },
      { type: "value", path: ["properties", "lifecycle"], before: "active", after: "phaseOut" },
    ]);
  });

  test("relations as items added and removed: carries, supports, uses with purposes", () => {
    expect(
      fieldsOf(
        iface("erp_mes", "erp", "mes", { carries: ["material", "auftrag"] }),
        iface("erp_mes", "erp", "plm", { carries: ["auftrag", "stueckliste", "bom"] }),
      ),
    ).toEqual([
      {
        type: "items",
        path: ["carries"],
        added: ["data:bom", "data:stueckliste"],
        removed: ["data:material"],
      },
      { type: "value", path: ["target"], before: "element:mes", after: "element:plm" },
    ]);
    expect(
      fieldsOf(
        department("vertrieb", { uses: ["crm", { target: "dms", purpose: "Angebote" }] }),
        department("vertrieb", {
          uses: ["crm", { target: "dms", purpose: "Verträge" }],
          sites: [],
        }),
      ),
    ).toEqual([
      {
        type: "items",
        path: ["uses"],
        added: [{ purpose: "Verträge", target: "element:dms" }],
        removed: [{ purpose: "Angebote", target: "element:dms" }],
      },
    ]);
  });

  test("lists are multisets: a duplicate more or less is a change", () => {
    expect(
      fieldsOf(
        group("material.dispo", { leading: ["erp"] }),
        group("material.dispo", { leading: ["erp", "erp"] }),
      ),
    ).toEqual([{ type: "items", path: ["leadingSystems"], added: ["element:erp"], removed: [] }]);
  });

  test("relationships are items without their provenance", () => {
    const fields = fieldsOf(
      system("erp", { relationships: [{ source: "app", target: "db", label: "SQL" }] }),
      system("erp", {
        relationships: [
          { source: "app", target: "db", label: "JDBC", line: 7 },
          { source: "app", target: "api" },
        ],
      }),
    );
    expect(fields).toEqual([
      {
        type: "items",
        path: ["relationships"],
        // Sorted by JSON text.
        added: [
          {
            label: "JDBC",
            properties: {},
            source: "element:erp.app",
            tags: [],
            target: "element:erp.db",
          },
          { properties: {}, source: "element:erp.app", tags: [], target: "element:erp.api" },
        ],
        removed: [
          {
            label: "SQL",
            properties: {},
            source: "element:erp.app",
            tags: [],
            target: "element:erp.db",
          },
        ],
      },
    ]);
  });

  test("objects other than properties are whole values (an interface trigger)", () => {
    expect(
      fieldsOf(
        iface("erp_mes", "erp", "mes", { trigger: "event" }),
        iface("erp_mes", "erp", "mes", { trigger: { schedule: "daily" } }),
      ),
    ).toEqual([
      {
        type: "value",
        path: ["trigger"],
        before: { kind: "event" },
        after: { kind: "schedule", schedule: "daily" },
      },
    ]);
  });

  test("a kind change is a field change, and the other fields follow", () => {
    const before = masterData("material", { leading: "erp" });
    const after = { ...before, kind: "transactionData", origin: "element:erp" } as ModelElement;
    const result = diff(model(before), model(after));
    expect(result.changed[0]?.kind).toBe("transactionData");
    expect(result.changed[0]?.fields.map((field) => field.path.join("."))).toEqual([
      "kind",
      "origin",
    ]);
  });
});

describe("steps and lanes", () => {
  test("steps by id, field by field; added and removed steps as whole values", () => {
    const fields = fieldsOf(
      process("o2c", o2c()),
      process("o2c", {
        ...o2c(),
        steps: [
          { id: "s1", name: "Auftrag erfassen", system: "erp", writes: ["auftrag", "kunde"] },
          { id: "s2", name: "Auftrag prüfen", system: "crm", manual: true },
          { id: "s4", name: "Rechnung", system: "erp" },
        ],
      }),
    );
    expect(fields).toEqual([
      { type: "items", path: ["steps", "s1", "writes"], added: ["data:kunde"], removed: [] },
      { type: "value", path: ["steps", "s2", "manual"], before: false, after: true },
      { type: "items", path: ["steps", "s2", "reads"], added: [], removed: ["data:auftrag"] },
      {
        type: "value",
        path: ["steps", "s2", "system"],
        before: "element:erp",
        after: "element:crm",
      },
      {
        type: "value",
        path: ["steps", "s3"],
        before: {
          id: "s3",
          manual: false,
          name: "Versand",
          properties: {},
          reads: [],
          tags: [],
          via: ["interface:erp_lvs"],
          writes: [],
        },
      },
      {
        type: "value",
        path: ["steps", "s4"],
        after: {
          id: "s4",
          manual: false,
          name: "Rechnung",
          properties: {},
          reads: [],
          system: "element:erp",
          tags: [],
          via: [],
          writes: [],
        },
      },
    ]);
  });

  test("a step id that occurs twice is addressed as id#2", () => {
    const steps = o2c().steps;
    const fields = fieldsOf(
      process("o2c", { ...o2c(), steps: [...steps, { id: "s1", name: "Nochmal" }] }),
      process("o2c", { ...o2c(), steps: [...steps, { id: "s1", name: "Noch einmal" }] }),
    );
    expect(fields).toEqual([
      { type: "value", path: ["steps", "s1#2", "name"], before: "Nochmal", after: "Noch einmal" },
    ]);
  });

  test("a call added, changed and removed is a value change of the step (spec 1.5)", () => {
    const [s1, s2, s3] = o2c().steps as [StepSpec, StepSpec, StepSpec];
    const calling = (calls?: string) =>
      process("o2c", { ...o2c(), steps: [s1, calls === undefined ? s2 : { ...s2, calls }, s3] });
    const path = ["steps", "s2", "calls"];
    expect(fieldsOf(calling(), calling("pruefen"))).toEqual([
      { type: "value", path, after: "process:pruefen" },
    ]);
    expect(fieldsOf(calling("pruefen"), calling("freigeben"))).toEqual([
      { type: "value", path, before: "process:pruefen", after: "process:freigeben" },
    ]);
    expect(fieldsOf(calling("pruefen"), calling())).toEqual([
      { type: "value", path, before: "process:pruefen" },
    ]);
  });

  test("the step order of a process without BPMN is a change; added steps alone are not", () => {
    const [s1, s2, s3] = o2c().steps as [StepSpec, StepSpec, StepSpec];
    expect(
      fieldsOf(process("o2c", o2c()), process("o2c", { ...o2c(), steps: [s2, s1, s3] })),
    ).toEqual([
      { type: "order", path: ["steps"], before: ["s1", "s2", "s3"], after: ["s2", "s1", "s3"] },
    ]);
    const appended = fieldsOf(
      process("o2c", o2c()),
      process("o2c", { ...o2c(), steps: [{ id: "s0", name: "Anfrage" }, s1, s2, s3] }),
    );
    expect(appended.map((field) => field.type)).toEqual(["value"]);
  });

  test("with BPMN the written order means nothing", () => {
    const bpmn = { ...o2c(), bpmnFile: "departments/vertrieb/o2c.bpmn" };
    const [s1, s2, s3] = o2c().steps as [StepSpec, StepSpec, StepSpec];
    expect(
      fieldsOf(process("o2c", bpmn), process("o2c", { ...bpmn, steps: [s3, s2, s1] })),
    ).toEqual([]);
  });

  test("lanes by id", () => {
    const fields = fieldsOf(
      process("o2c", { ...o2c(), lanes: [{ id: "Lane_vt", role: "innendienst" }] }),
      process("o2c", {
        ...o2c(),
        lanes: [
          { id: "Lane_vt", department: "vertrieb" },
          { id: "Lane_kunde", actor: "kunde" },
        ],
      }),
    );
    expect(fields).toEqual([
      {
        type: "value",
        path: ["lanes", "Lane_kunde"],
        after: { id: "Lane_kunde", performer: "element:kunde" },
      },
      {
        type: "value",
        path: ["lanes", "Lane_vt", "performer"],
        before: "role:vertrieb.innendienst",
        after: "org:vertrieb",
      },
    ]);
  });
});

test("an asset's fields with defaults are compared as compiled", () => {
  expect(fieldsOf(asset("cnc_1", { kind: "machine" }), asset("cnc_1", { kind: "hmi" }))).toEqual([
    { type: "value", path: ["assetKind"], before: "machine", after: "hmi" },
    { type: "value", path: ["level"], before: 1, after: 2 },
  ]);
});

/** A relationship of `element:mes` from its part `app`, as the diff reports it. */
const RELATIONSHIP = { properties: {}, source: "element:mes.app", tags: [] } as const;

/** The ids `referencing` declares and references; `NEW_IDS` renames each. */
interface ReferencedIds {
  readonly erp: string;
  readonly it: string;
  readonly werk: string;
  readonly gmbh: string;
  readonly halle: string;
  readonly material: string;
  readonly auftrag: string;
  readonly erpMes: string;
  readonly plan: string;
  readonly innendienst: string;
}

const OLD_IDS: ReferencedIds = {
  erp: "erp",
  it: "it",
  werk: "werk",
  gmbh: "gmbh",
  halle: "halle",
  material: "material",
  auftrag: "auftrag",
  erpMes: "erp_mes",
  plan: "plan",
  innendienst: "innendienst",
};

const NEW_IDS: ReferencedIds = {
  erp: "sap",
  it: "informatik",
  werk: "werk_1",
  gmbh: "ag",
  halle: "halle_1",
  material: "artikel",
  auftrag: "bestellung",
  erpMes: "sap_mes",
  plan: "planung",
  innendienst: "innen",
};

/** Every element `referencing` renames from `OLD_IDS` to `NEW_IDS`, parts included. */
const RENAMED_EVERYWHERE: RenamedKeys = {
  "element:erp": "element:sap",
  "element:erp.pps": "element:sap.pps",
  "org:it": "org:informatik",
  "org:werk": "org:werk_1",
  "org:gmbh": "org:ag",
  "element:halle": "element:halle_1",
  "data:material": "data:artikel",
  "data:material.dispo": "data:artikel.dispo",
  "data:auftrag": "data:bestellung",
  "interface:erp_mes": "interface:sap_mes",
  "capability:plan": "capability:planung",
  "role:vertrieb.innendienst": "role:vertrieb.innen",
};

/** A workspace with a reference in every typed reference field, to the ids given. */
function referencing(ids: ReferencedIds): CompanyModel {
  const { erp, it, werk, material } = ids;
  return model(
    legalEntity(ids.gmbh, { name: "GmbH" }),
    site(werk, { name: "Werk", legalEntity: ids.gmbh }),
    department(it, { name: "IT" }),
    department("vertrieb", {
      partOf: it,
      sites: [werk],
      uses: [{ target: erp, purpose: "Aufträge" }],
    }),
    system(erp, {
      name: "ERP",
      owner: it,
      sites: [werk],
      supports: [ids.plan],
      relationships: [{ source: "pps", target: "element:mes", label: "Aufträge" }],
    }),
    module(`${erp}.pps`, { name: "PPS", supports: [ids.plan] }),
    system("mes", { relationships: [{ source: "app", target: `element:${erp}.pps` }] }),
    actor("kunde", { uses: [erp] }),
    role(`vertrieb.${ids.innendienst}`, { name: "Innendienst", uses: [{ target: erp }] }),
    zone(ids.halle, { name: "Halle", site: werk }),
    asset("presse", { zone: ids.halle }),
    masterData(material, { name: "Material", owner: it, leading: erp, consumers: ["mes"] }),
    group(`${material}.dispo`, {
      name: "Dispo",
      leading: `${erp}.pps`,
      maintainedBy: [it],
      consumers: [erp],
    }),
    transactionData(ids.auftrag, { name: "Auftrag", origin: erp }),
    iface(ids.erpMes, erp, "mes", {
      name: "ERP → MES",
      middleware: erp,
      carries: [`${material}.dispo`],
      owner: it,
    }),
    iface("mes_erp", "mes", erp),
    capability(ids.plan, { name: "Planung" }),
    capability("fein", { parent: ids.plan }),
    process("o2c", {
      department: "vertrieb",
      capabilities: [ids.plan],
      lanes: [{ id: "l1", role: ids.innendienst }],
      steps: [
        {
          id: "s1",
          system: erp,
          reads: [material],
          writes: [ids.auftrag],
          via: [ids.erpMes],
          role: ids.innendienst,
        },
      ],
    }),
  );
}

function o2c(): ProcessOptions & { readonly steps: readonly StepSpec[] } {
  return {
    department: "vertrieb",
    steps: [
      { id: "s1", name: "Auftrag erfassen", system: "erp", writes: ["auftrag"] },
      { id: "s2", name: "Auftrag prüfen", system: "erp", reads: ["auftrag"] },
      { id: "s3", name: "Versand", via: ["erp_lvs"] },
    ],
  };
}

describe("renamed keys", () => {
  const RENAME = { renamedKeys: { "element:erp": "element:sap" } } as const;

  test("histories converging on one key: both renames apply, nothing is added or removed", () => {
    // before's x is the element after has under a; before's b is after's x.
    const before = model(system("x", { name: "A" }), system("b", { name: "B" }));
    const after = model(system("a", { name: "A" }), system("x", { name: "B" }));
    const keyChange = (from: string, to: string) => ({
      type: "value",
      path: ["key"],
      before: from,
      after: to,
    });
    for (const [one, other] of [
      [before, after],
      [after, before],
    ] as const) {
      const renamedKeys: RenamedKeys =
        one === before
          ? { "element:b": "element:x", "element:x": "element:a" }
          : { "element:a": "element:x", "element:x": "element:b" };
      const result = diff(one, other, { renamedKeys });
      expect(result.added).toEqual([]);
      expect(result.removed).toEqual([]);
      expect(result.changed.map((entry) => entry.fields)).toEqual(
        one === before
          ? [[keyChange("element:x", "element:a")], [keyChange("element:b", "element:x")]]
          : [[keyChange("element:x", "element:b")], [keyChange("element:a", "element:x")]],
      );
    }
    // A swap without an anchor applies nothing.
    const swapped = diff(before, before, {
      renamedKeys: { "element:b": "element:x", "element:x": "element:b" },
    });
    expect(swapped).toEqual({ added: [], removed: [], changed: [] });
  });

  test("of a map and a rename onto one key, the rename of the target applies", () => {
    // A local mapped onto erp, and erp renamed to sap: both old keys end on sap.
    const before = model(
      department("einkauf"),
      system("einkauf.tool", { name: "Access-Tool", local: true }),
      system("erp", { name: "ERP" }),
    );
    const after = model(department("einkauf"), system("sap", { name: "ERP" }));
    const result = diff(before, after, {
      renamedKeys: { "element:einkauf.tool": "element:sap", "element:erp": "element:sap" },
    });
    expect(result.added).toEqual([]);
    expect(result.removed.map((entry) => entry.key)).toEqual(["element:einkauf.tool"]);
    expect(result.changed).toEqual([
      {
        key: "element:sap",
        kind: "system",
        fields: [{ type: "value", path: ["key"], before: "element:erp", after: "element:sap" }],
      },
    ]);
  });

  test("a rename alone is one changed element with a key change", () => {
    const before = model(system("erp", { name: "ERP" }), system("mes"));
    const after = model(system("sap", { name: "ERP" }), system("mes"));
    expect(diff(before, after, RENAME)).toEqual({
      added: [],
      removed: [],
      changed: [
        {
          key: "element:sap",
          kind: "system",
          fields: [{ type: "value", path: ["key"], before: "element:erp", after: "element:sap" }],
        },
      ],
    });
  });

  test("a call follows the rename of the called process; one that also changed keeps its before", () => {
    const calling = (...calls: string[]) =>
      process("o2c", {
        department: "vertrieb",
        steps: calls.map((target, index) => ({ id: `s${index}`, name: "Schritt", calls: target })),
      });
    const target = (id: string) => process(id, { department: "qualitaet", name: "Ware prüfen" });
    const options = {
      renamedKeys: { "process:pruefen": "process:ware_pruefen" } satisfies RenamedKeys,
    };
    const before = model(calling("pruefen"), target("pruefen"));
    const renamed = diff(before, model(calling("ware_pruefen"), target("ware_pruefen")), options);
    expect(renamed.changed.map((element) => element.key)).toEqual(["process:ware_pruefen"]);

    const retargeted = diff(before, model(calling("o2c"), target("ware_pruefen")), options);
    expect(retargeted.changed.find((element) => element.key === "process:o2c")?.fields).toEqual([
      {
        type: "value",
        path: ["steps", "s0", "calls"],
        before: "process:pruefen",
        after: "process:o2c",
      },
    ]);
  });

  test("a rename with field changes, parts included, keeps them but not a followed parent", () => {
    const before = model(system("erp", { name: "ERP", vendor: "SAP" }), module("erp.pps"));
    const after = model(system("sap", { name: "SAP S/4", vendor: "SAP" }), module("sap.pps"));
    const result = diff(before, after, {
      renamedKeys: { "element:erp": "element:sap", "element:erp.pps": "element:sap.pps" },
    });
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([]);
    expect(result.changed).toEqual([
      {
        key: "element:sap",
        kind: "system",
        fields: [
          { type: "value", path: ["key"], before: "element:erp", after: "element:sap" },
          { type: "value", path: ["name"], before: "ERP", after: "SAP S/4" },
        ],
      },
      {
        key: "element:sap.pps",
        kind: "module",
        fields: [
          { type: "value", path: ["key"], before: "element:erp.pps", after: "element:sap.pps" },
        ],
      },
    ]);
  });

  test("references that only follow a rename are no change, in every reference field", () => {
    const result = diff(referencing(OLD_IDS), referencing(NEW_IDS), {
      renamedKeys: RENAMED_EVERYWHERE,
    });
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([]);
    const renamed = Object.entries(RENAMED_EVERYWHERE)
      .map(([from, to]) => ({
        key: to as ElementKey,
        fields: [{ type: "value", path: ["key"], before: from, after: to }],
      }))
      .sort((a, b) => compareElementKeys(a.key, b.key));
    expect(result.changed.map(({ key, fields }) => ({ key, fields }))).toEqual(renamed);
  });

  test("without the renames the same references are field changes", () => {
    const result = diff(referencing(OLD_IDS), referencing(NEW_IDS));
    const fields = (key: string) =>
      result.changed.find((element) => element.key === key)?.fields.map((f) => f.path.join("."));
    expect(fields("process:o2c")).toEqual([
      "capabilities",
      "lanes.l1.performer",
      "steps.s1.performer",
      "steps.s1.reads",
      "steps.s1.system",
      "steps.s1.via",
      "steps.s1.writes",
    ]);
    expect(fields("org:vertrieb")).toEqual(["partOf", "sites", "uses"]);
    expect(fields("element:presse")).toEqual(["zone"]);
    expect(fields("element:mes")).toEqual(["relationships"]);
    expect(fields("capability:fein")).toEqual(["parent"]);
  });

  test("a reference that really changed is reported with its original before value", () => {
    const before = model(
      system("erp", { name: "ERP" }),
      system("mes"),
      system("crm"),
      iface("erp_mes", "erp", "mes", { carries: ["material"] }),
      department("vertrieb", { uses: [{ target: "erp", purpose: "Aufträge" }, "mes"] }),
    );
    const after = model(
      system("sap", { name: "ERP" }),
      system("mes"),
      system("crm"),
      iface("erp_mes", "mes", "crm", { carries: ["material", "auftrag"] }),
      department("vertrieb", { uses: [{ target: "crm", purpose: "Aufträge" }, "sap"] }),
    );
    expect(diff(before, after, RENAME).changed).toEqual([
      {
        key: "element:sap",
        kind: "system",
        fields: [{ type: "value", path: ["key"], before: "element:erp", after: "element:sap" }],
      },
      {
        key: "interface:erp_mes",
        kind: "interface",
        fields: [
          { type: "items", path: ["carries"], added: ["data:auftrag"], removed: [] },
          { type: "value", path: ["source"], before: "element:erp", after: "element:mes" },
          { type: "value", path: ["target"], before: "element:mes", after: "element:crm" },
        ],
      },
      {
        key: "org:vertrieb",
        kind: "department",
        department: "org:vertrieb",
        fields: [
          {
            type: "items",
            path: ["uses"],
            added: [{ purpose: "Aufträge", target: "element:crm" }, { target: "element:sap" }],
            removed: [{ purpose: "Aufträge", target: "element:erp" }, { target: "element:mes" }],
          },
        ],
      },
    ]);
  });

  test("free text and properties that name an old key are compared as written", () => {
    const before = model(
      system("erp", { name: "ERP" }),
      system("mes", {
        description: "element:erp",
        properties: { owner: "element:erp", source: "element:erp" },
        relationships: [{ source: "app", target: "element:erp", label: "element:erp" }],
      }),
    );
    const after = model(
      system("sap", { name: "ERP" }),
      system("mes", {
        description: "element:sap",
        properties: { owner: "element:sap", source: "element:sap" },
        relationships: [{ source: "app", target: "element:sap", label: "element:erp" }],
      }),
    );
    const mes = diff(before, after, RENAME).changed.find((e) => e.key === "element:mes");
    expect(mes?.fields).toEqual([
      { type: "value", path: ["description"], before: "element:erp", after: "element:sap" },
      { type: "value", path: ["properties", "owner"], before: "element:erp", after: "element:sap" },
      {
        type: "value",
        path: ["properties", "source"],
        before: "element:erp",
        after: "element:sap",
      },
    ]);
    const relabelled = model(
      system("sap", { name: "ERP" }),
      system("mes", {
        relationships: [{ source: "app", target: "element:sap", label: "element:sap" }],
      }),
    );
    const relationship = model(
      system("erp", { name: "ERP" }),
      system("mes", {
        relationships: [{ source: "app", target: "element:erp", label: "element:erp" }],
      }),
    );
    const changed = diff(relationship, relabelled, RENAME).changed;
    expect(changed.find((e) => e.key === "element:mes")?.fields).toEqual([
      {
        type: "items",
        path: ["relationships"],
        added: [{ ...RELATIONSHIP, label: "element:sap", target: "element:sap" }],
        removed: [{ ...RELATIONSHIP, label: "element:erp", target: "element:erp" }],
      },
    ]);
  });

  test("references follow only the renames the diff applies, not a mapLocal", () => {
    const before = model(
      system("vertrieb.excel", { local: true, name: "Excel" }),
      system("excel", { name: "Excel" }),
      process("o2c", { department: "vertrieb", steps: [{ id: "s1", system: "vertrieb.excel" }] }),
    );
    const after = model(
      system("excel", { name: "Excel" }),
      process("o2c", { department: "vertrieb", steps: [{ id: "s1", system: "excel" }] }),
    );
    const result = diff(before, after, {
      renamedKeys: { "element:vertrieb.excel": "element:excel" },
    });
    expect(result.removed.map((entry) => entry.key)).toEqual(["element:vertrieb.excel"]);
    expect(result.changed).toEqual([
      {
        key: "process:o2c",
        kind: "process",
        department: "org:vertrieb",
        fields: [
          {
            type: "value",
            path: ["steps", "s1", "system"],
            before: "element:vertrieb.excel",
            after: "element:excel",
          },
        ],
      },
    ]);
  });

  test("a reference that reads the same on both sides stays no change", () => {
    // It stays on the old key, which `after` declares again: the new element is an addition.
    const before = model(system("erp", { name: "ERP" }), iface("erp_mes", "erp", "mes"));
    const after = model(
      system("sap", { name: "ERP" }),
      system("erp", { name: "Neues ERP" }),
      iface("erp_mes", "erp", "mes"),
    );
    const result = diff(before, after, RENAME);
    expect(result.added).toEqual([{ key: "element:erp", kind: "system" }]);
    expect(result.changed.map((element) => element.key)).toEqual(["element:sap"]);
  });

  test("a list reference that reads the same on both sides stays no change", () => {
    // As the scalar case above, for a list of keys and a list of records (#299).
    const before = model(
      capability("a", { name: "A" }),
      system("erp", { name: "ERP", supports: ["a"] }),
      system("mes", { relationships: [{ source: "mes", target: "erp" }] }),
    );
    const after = model(
      capability("b", { name: "A" }),
      capability("a", { name: "Neu" }),
      system("sap", { name: "ERP", supports: ["a"] }),
      system("erp", { name: "Neues ERP" }),
      system("mes", { relationships: [{ source: "mes", target: "erp" }] }),
    );
    const result = diff(before, after, {
      renamedKeys: { "capability:a": "capability:b", "element:erp": "element:sap" },
    });
    expect(result.added.map((element) => element.key)).toEqual(["capability:a", "element:erp"]);
    expect(result.changed).toEqual([
      {
        key: "capability:b",
        kind: "capability",
        fields: [{ type: "value", path: ["key"], before: "capability:a", after: "capability:b" }],
      },
      {
        key: "element:sap",
        kind: "system",
        fields: [{ type: "value", path: ["key"], before: "element:erp", after: "element:sap" }],
      },
    ]);
  });

  test("a list matches its items as written first, then as they follow a rename", () => {
    const supports = (...ids: string[]) => system("erp", { supports: ids });
    const fields = (old: string[], next: string[]) =>
      diff(
        model(capability("a"), capability("c"), supports(...old)),
        model(capability("b"), capability("a"), capability("c"), supports(...next)),
        { renamedKeys: { "capability:a": "capability:b" } },
      ).changed.find((element) => element.key === "element:erp")?.fields;
    // The old key stays and the new one is listed beside it: one item added.
    expect(fields(["a"], ["a", "b"])).toEqual([
      { type: "items", path: ["supports"], added: ["capability:b"], removed: [] },
    ]);
    // Written twice: one item reads the same, the other follows the rename.
    expect(fields(["a", "a"], ["a", "b"])).toBeUndefined();
    expect(fields(["a"], ["b"])).toBeUndefined();
    // A removed item keeps its original value.
    expect(fields(["a", "c"], ["a"])).toEqual([
      { type: "items", path: ["supports"], added: [], removed: ["capability:c"] },
    ]);
    expect(fields(["a", "c"], ["c"])).toEqual([
      { type: "items", path: ["supports"], added: [], removed: ["capability:a"] },
    ]);
  });

  test("an old key a new element declares again is an addition beside the rename", () => {
    const before = model(system("erp", { name: "ERP" }));
    const after = model(system("sap", { name: "ERP" }), system("erp", { name: "Neues ERP" }));
    expect(diff(before, after, RENAME)).toEqual({
      added: [{ key: "element:erp", kind: "system" }],
      removed: [],
      changed: [
        {
          key: "element:sap",
          kind: "system",
          fields: [{ type: "value", path: ["key"], before: "element:erp", after: "element:sap" }],
        },
      ],
    });
  });

  test("a pair onto a key declared before (a mapLocal, a swap) is no rename", () => {
    const before = model(
      system("vertrieb.excel", { local: true, name: "Excel" }),
      system("excel", { name: "Excel" }),
    );
    const after = model(system("excel", { name: "Excel" }));
    expect(
      diff(before, after, { renamedKeys: { "element:vertrieb.excel": "element:excel" } }),
    ).toEqual(diff(before, after));
    const swapBefore = model(system("a", { name: "A" }), system("b", { name: "B" }));
    const swapAfter = model(system("a", { name: "B" }), system("b", { name: "A" }));
    expect(
      diff(swapBefore, swapAfter, {
        renamedKeys: { "element:a": "element:b", "element:b": "element:a" },
      }),
    ).toEqual(diff(swapBefore, swapAfter));
  });

  test("a promote is a rename: its entry is the catalog element's, without a department", () => {
    const before = model(system("vertrieb.excel", { local: true, name: "Excel" }));
    const after = model(system("excel", { name: "Excel", owner: "vertrieb" }));
    const result = diff(before, after, {
      renamedKeys: { "element:vertrieb.excel": "element:excel" },
    });
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([]);
    expect(result.changed).toEqual([
      {
        key: "element:excel",
        kind: "system",
        fields: [
          {
            type: "value",
            path: ["key"],
            before: "element:vertrieb.excel",
            after: "element:excel",
          },
        ],
      },
    ]);
  });

  test("without renamedKeys, or with pairs that do not apply, the output is unchanged", () => {
    const before = model(system("erp", { name: "ERP" }), system("mes"));
    const after = model(system("sap", { name: "ERP" }), system("mes", { name: "MES" }));
    const plain = diff(before, after);
    expect(plain.added).toEqual([{ key: "element:sap", kind: "system" }]);
    expect(plain.removed).toEqual([{ key: "element:erp", kind: "system" }]);
    expect(diff(before, after, {})).toEqual(plain);
    expect(diff(before, after, { renamedKeys: {} })).toEqual(plain);
    expect(
      diff(before, after, {
        renamedKeys: {
          "element:crm": "element:sap", // not declared before
          "element:erp": "element:dms", // not declared after
          "element:mes": "element:mes", // keeps its key
        },
      }),
    ).toEqual(plain);
  });

  test("of two old keys renamed to one new key, the first by old key counts", () => {
    const before = model(system("crm", { name: "X" }), system("erp", { name: "X" }));
    const after = model(system("sap", { name: "X" }));
    const result = diff(before, after, {
      renamedKeys: { "element:erp": "element:sap", "element:crm": "element:sap" },
    });
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([{ key: "element:erp", kind: "system" }]);
    expect(result.changed.map((element) => element.fields[0])).toEqual([
      { type: "value", path: ["key"], before: "element:crm", after: "element:sap" },
    ]);
  });
});

describe("value scales", () => {
  function scale(property: string, values: readonly string[], line = 0): PropertyScale {
    return {
      property,
      values,
      provenance: {
        file: "catalog/capabilities.c4v",
        range: range(line, 0, 40),
        selectionRange: range(line, 14, 25),
      },
    };
  }

  /** A model of one capability and the given scales, by property. */
  function scaled(...scales: readonly PropertyScale[]): CompanyModel {
    const elements = model(capability("auftrag")).elements;
    if (scales.length === 0) return { elements };
    return {
      elements,
      propertyScales: Object.fromEntries(scales.map((item) => [item.property, item])),
    };
  }

  test("a diff with only a scale change is not empty: added, removed, changed by property", () => {
    const before = scaled(
      scale("lifecycle", ["plan", "active", "retire"]),
      scale("criticality", ["niedrig", "hoch"]),
      scale("reife", ["1", "2"]),
    );
    const after = scaled(
      scale("reife", ["1", "2"]),
      scale("criticality", ["niedrig", "mittel", "hoch"]),
      scale("aufwand", ["S", "M", "L"]),
    );
    expect(diff(before, after)).toEqual({
      added: [],
      removed: [],
      changed: [],
      propertyScales: [
        { property: "aufwand", change: "added", after: ["S", "M", "L"] },
        {
          property: "criticality",
          change: "changed",
          before: ["niedrig", "hoch"],
          after: ["niedrig", "mittel", "hoch"],
        },
        { property: "lifecycle", change: "removed", before: ["plan", "active", "retire"] },
      ],
    });
  });

  test("the order is the ranking: reordered values are a change, a removed value too", () => {
    const low = scaled(scale("criticality", ["niedrig", "mittel", "hoch"]));
    const reordered = scaled(scale("criticality", ["hoch", "mittel", "niedrig"]));
    expect(diff(low, reordered).propertyScales).toEqual([
      {
        property: "criticality",
        change: "changed",
        before: ["niedrig", "mittel", "hoch"],
        after: ["hoch", "mittel", "niedrig"],
      },
    ]);
    const shorter = scaled(scale("criticality", ["niedrig", "hoch"]));
    expect(diff(low, shorter).propertyScales).toEqual([
      {
        property: "criticality",
        change: "changed",
        before: ["niedrig", "mittel", "hoch"],
        after: ["niedrig", "hoch"],
      },
    ]);
  });

  test("a property named `__proto__` is compared like any other", () => {
    const properties = (value: string) => Object.fromEntries([["__proto__", value]]);
    const withProto = (value: string) => model(system("erp", { properties: properties(value) }));
    expect(diff(withProto("a"), withProto("b")).changed).toEqual([
      {
        key: "element:erp",
        kind: "system",
        fields: [{ type: "value", path: ["properties", "__proto__"], before: "a", after: "b" }],
      },
    ]);
    // A whole record as one value keeps the key as its own entry.
    const { properties: _, ...bare } = system("erp");
    const change = diff({ elements: { "element:erp": bare as System } }, withProto("b")).changed;
    expect(change[0]?.fields).toEqual([
      { type: "value", path: ["properties"], before: undefined, after: properties("b") },
    ]);
    const after = (change[0]?.fields[0] as { after?: object } | undefined)?.after ?? {};
    expect(Object.keys(after)).toEqual(["__proto__"]);
  });

  test("equal scales are no change, also when the declaration moved; no entry then", () => {
    const before = scaled(scale("criticality", ["niedrig", "hoch"]));
    const moved = scaled(scale("criticality", ["niedrig", "hoch"], 12));
    expect(diff(before, moved)).toEqual({ added: [], removed: [], changed: [] });
    expect(diff(before, moved)).not.toHaveProperty("propertyScales");
    expect(diff(scaled(), scaled())).not.toHaveProperty("propertyScales");
  });

  test("the first and the last scale of a workspace: added to and removed from none", () => {
    const one = scaled(scale("criticality", ["niedrig", "hoch"]));
    expect(diff(scaled(), one).propertyScales).toEqual([
      { property: "criticality", change: "added", after: ["niedrig", "hoch"] },
    ]);
    expect(diff(one, scaled()).propertyScales).toEqual([
      { property: "criticality", change: "removed", before: ["niedrig", "hoch"] },
    ]);
  });

  test("is plain JSON and independent of the scales' insertion order; element changes stay", () => {
    const a = scale("a", ["1"]);
    const b = scale("b", ["1", "2"]);
    const before: CompanyModel = { ...model(system("erp")), propertyScales: { b, a } };
    const after: CompanyModel = {
      ...model(system("erp", { name: "ERP" })),
      propertyScales: { a: scale("a", ["2"]) },
    };
    const result = diff(before, after);
    expect(result.changed.map((element) => element.key)).toEqual(["element:erp"]);
    expect(result.propertyScales?.map((item) => item.property)).toEqual(["a", "b"]);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    // A property key may be the name of an Object.prototype member.
    const inherited = diff(scaled(), scaled(scale("constructor", ["x"])));
    expect(inherited.propertyScales).toEqual([
      { property: "constructor", change: "added", after: ["x"] },
    ]);
  });
});

describe("reference field names", () => {
  test("the one list of typed reference fields: of elements, steps and lanes, sorted", () => {
    expect(REFERENCE_FIELD_NAMES).toEqual([
      "avoidsSystems",
      "by",
      "calls",
      "capabilities",
      "carries",
      "consumers",
      "department",
      "describes",
      "expectsSystems",
      "formula",
      "from",
      "group",
      "holds",
      "leadingSystems",
      "legalEntity",
      "loadsFrom",
      "maintainedBy",
      "maps",
      "mapsLine",
      "measures",
      "middleware",
      "notTriggers",
      "origin",
      "owner",
      "parent",
      "partOf",
      "performer",
      "reads",
      "recipients",
      "references",
      "relationships",
      "site",
      "sites",
      "source",
      "stages",
      "supports",
      "system",
      "target",
      "time",
      "triggers",
      "unitField",
      "unitPath",
      "uses",
      "via",
      "where",
      "writes",
      "zone",
    ]);
  });

  test("a rename is followed through each of them: no field change on the referencing record", () => {
    // Every name holds the renamed key wherever a record of the diff can hold a reference: as an
    // element's, a step's or a lane's key field, or as the `target` of a record list's item.
    const renamedKeys: RenamedKeys = { "element:old": "element:new" };
    const referencing = (name: string, key: string): ModelElement =>
      ({
        ...system("user"),
        [name]:
          name === "relationships" || name === "uses" || name === "describes"
            ? [{ target: key }]
            : name === "where"
              ? [{ path: [key], operator: "in", values: [] }]
              : name === "formula"
                ? { operands: [{ number: "1" }, { measure: key }], operators: ["+"] }
                : key,
        steps: [{ id: "s1", [name]: [key] }],
        lanes: [{ id: "l1", [name]: key }],
      }) as unknown as ModelElement;
    for (const name of REFERENCE_FIELD_NAMES) {
      const before = unsorted(system("old"), referencing(name, "element:old"));
      const after = unsorted(system("new"), referencing(name, "element:new"));
      const followed = diff(before, after, { renamedKeys }).changed;
      const plain = diff(before, after).changed;
      const paths = (changed: typeof followed) =>
        changed
          .filter((element) => element.key === "element:user")
          .flatMap((element) => element.fields.map((field) => field.path.join(".")));
      // Without the rename the references differ somewhere; with it at least one of them follows.
      expect(paths(plain).length, name).toBeGreaterThan(0);
      expect(paths(followed).length, name).toBeLessThan(paths(plain).length);
    }
  });
});

describe("field paths (spec 1.1)", () => {
  test("a renamed field in the middle of a path is followed hop by hop: no change", () => {
    const paths = (gruppe: string) =>
      measure("umsatz", {
        department: "controlling",
        time: ["rechnung.auftraggeber", gruppe],
        by: [["rechnung.auftraggeber", gruppe], "rechnung.datum"],
        where: [{ path: ["rechnung.auftraggeber", gruppe], values: ["A"] }],
        unitPath: ["rechnung.auftraggeber", gruppe],
      });
    const before = model(field("kunde.kundengruppe"), paths("kunde.kundengruppe"));
    const after = model(field("kunde.gruppe"), paths("kunde.gruppe"));
    const renamedKeys: RenamedKeys = { "field:kunde.kundengruppe": "field:kunde.gruppe" };
    expect(diff(before, after, { renamedKeys }).changed.map((element) => element.key)).toEqual([
      "field:kunde.gruppe",
    ]);
    // Without the rename each path changed: `time` and `unitPath` as one value, `by` and
    // `where` as items of their lists.
    const plain = diff(before, after).changed.find((element) => element.key === "measure:umsatz");
    expect(plain?.fields.map((change) => `${change.path.join(".")} ${change.type}`)).toEqual([
      "by items",
      "time value",
      "unitPath value",
      "where items",
    ]);
  });

  describe("a measure's time and unitPath and a column's maps are one value", () => {
    const kpi = (time: readonly string[], unitPath: readonly string[]) =>
      measure("umsatz", { department: "controlling", time, unitPath });
    const spalte = (maps: readonly string[]) => column("erp_dbo.rechnungskopf.kunde", { maps });
    const elements = () => [
      field("rechnung.auftraggeber"),
      field("kunde.gruppe"),
      field("kunde.branche"),
      table("erp_dbo.rechnungskopf"),
    ];

    test("one path for another: before and after whole, no items change", () => {
      const before = model(
        ...elements(),
        kpi(["rechnung.auftraggeber", "kunde.gruppe"], ["rechnung.auftraggeber", "kunde.gruppe"]),
        spalte(["rechnung.auftraggeber", "kunde.gruppe"]),
      );
      const after = model(
        ...elements(),
        kpi(["rechnung.auftraggeber", "kunde.branche"], ["rechnung.auftraggeber", "kunde.branche"]),
        spalte(["rechnung.auftraggeber", "kunde.branche"]),
      );
      const old = ["field:rechnung.auftraggeber", "field:kunde.gruppe"];
      const next = ["field:rechnung.auftraggeber", "field:kunde.branche"];
      expect(diff(before, after).changed).toEqual([
        {
          key: "measure:umsatz",
          kind: "measure",
          department: "org:controlling",
          fields: [
            { type: "value", path: ["time"], before: old, after: next },
            { type: "value", path: ["unitPath"], before: old, after: next },
          ],
        },
        {
          key: "schema:erp_dbo.rechnungskopf.kunde",
          kind: "column",
          fields: [{ type: "value", path: ["maps"], before: old, after: next }],
        },
      ]);
    });

    test("the same keys in another order are another path: a change", () => {
      const path = ["rechnung.auftraggeber", "kunde.gruppe"];
      const reversed = [...path].reverse();
      const fields = fieldsOf(kpi(path, path), kpi(reversed, path));
      expect(fields).toEqual([
        expect.objectContaining({
          type: "value",
          path: ["time"],
          after: ["field:kunde.gruppe", "field:rechnung.auftraggeber"],
        }),
      ]);
    });

    test("a path set or removed is a value with one side", () => {
      const path = ["rechnung.auftraggeber"];
      const without = measure("umsatz", { department: "controlling" });
      expect(fieldsOf(without, kpi(path, path))).toEqual([
        { type: "value", path: ["time"], after: ["field:rechnung.auftraggeber"] },
        { type: "value", path: ["unitPath"], after: ["field:rechnung.auftraggeber"] },
      ]);
      expect(fieldsOf(spalte(path), column("erp_dbo.rechnungskopf.kunde"))).toEqual([
        { type: "value", path: ["maps"], before: ["field:rechnung.auftraggeber"] },
      ]);
    });

    test("a renamed field followed, another changed: the path's original before", () => {
      const before = model(
        ...elements(),
        kpi(["rechnung.auftraggeber", "kunde.gruppe"], ["rechnung.auftraggeber", "kunde.gruppe"]),
      );
      const after = model(
        field("rechnung.kaeufer"),
        field("kunde.gruppe"),
        field("kunde.branche"),
        table("erp_dbo.rechnungskopf"),
        kpi(["rechnung.kaeufer", "kunde.gruppe"], ["rechnung.kaeufer", "kunde.branche"]),
      );
      const renamedKeys: RenamedKeys = { "field:rechnung.auftraggeber": "field:rechnung.kaeufer" };
      const changed = diff(before, after, { renamedKeys }).changed;
      // `time` only follows the rename: no change; `unitPath` names another field.
      expect(changed.find((element) => element.key === "measure:umsatz")?.fields).toEqual([
        {
          type: "value",
          path: ["unitPath"],
          before: ["field:rechnung.auftraggeber", "field:kunde.gruppe"],
          after: ["field:rechnung.kaeufer", "field:kunde.branche"],
        },
      ]);
    });
  });
});

describe("formulas (spec 1.1)", () => {
  const quote = (umsatz: string, faktor = "100") =>
    measure("quote", {
      department: "controlling",
      formula: {
        operands: [
          {
            operands: [{ measure: `measure:${umsatz}` }, { measure: "measure:netto" }],
            operators: ["-"],
          },
          { measure: `measure:${umsatz}` },
          { number: faktor },
        ],
        operators: ["/", "*"],
      },
    });
  const kpi = (id: string) => measure(id, { department: "controlling" });

  test("a renamed operand is followed at every depth: no change of the formula", () => {
    const before = model(kpi("umsatz"), kpi("netto"), quote("umsatz"));
    const after = model(kpi("erloes"), kpi("netto"), quote("erloes"));
    const renamedKeys: RenamedKeys = { "measure:umsatz": "measure:erloes" };
    expect(diff(before, after, { renamedKeys }).changed.map((element) => element.key)).toEqual([
      "measure:erloes",
    ]);
    // Without the rename the formula changed, as one value.
    const plain = diff(before, after).changed.find((element) => element.key === "measure:quote");
    expect(plain?.fields).toEqual([expect.objectContaining({ type: "value", path: ["formula"] })]);
  });

  test("a changed number, order or operator is a change of the formula", () => {
    const before = model(kpi("umsatz"), kpi("netto"), quote("umsatz"));
    const after = model(kpi("umsatz"), kpi("netto"), quote("umsatz", "1000"));
    expect(diff(before, after).changed.map((element) => element.fields)).toEqual([
      [expect.objectContaining({ path: ["formula"] })],
    ]);
    const minus = (left: string, right: string) =>
      measure("quote", {
        department: "controlling",
        formula: {
          operands: [{ measure: `measure:${left}` }, { measure: `measure:${right}` }],
          operators: ["-"],
        },
      });
    expect(
      diff(model(minus("umsatz", "netto")), model(minus("netto", "umsatz"))).changed.map(
        (element) => element.key,
      ),
    ).toEqual(["measure:quote"]);
    expect(diff(model(minus("umsatz", "netto")), model(minus("umsatz", "netto"))).changed).toEqual(
      [],
    );
  });
});
