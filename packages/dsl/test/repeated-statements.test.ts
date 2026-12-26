import { describe, expect, test } from "vitest";
import * as ast from "../src/generated/ast.js";
import { SINGLE_VALUED_STATEMENTS } from "../src/statement-checks.js";
import { link, only } from "./link-helpers.js";

// C4V-SYN-002 (spec §5, §15): the builder takes the first of a single-valued statement in a block,
// so every further one has no effect. It is a warning at each extra statement, targeting the
// enclosing element; lists, `leading`, flags and other blocks are not reported.

const ORG = `company muster "Muster GmbH" {
  legalEntity mm "MM GmbH"
  legalEntity mx "MX GmbH"
  site werk_a "Werk A"
  site werk_b "Werk B"
}`;

const DEPARTMENTS = {
  "departments/it/it.c4v": 'department it "IT" {}',
  "departments/produktion/produktion.c4v": 'department produktion "Produktion" {}',
};

const SYSTEMS = `system a "A" {}
system b "B" {}
zone z1 "Z1"
zone z2 "Z2"`;

/** The C4V-SYN-002 findings of the workspace with `file` holding `text`. */
async function findings(file: string, text: string): Promise<unknown[]> {
  const workspace = await link({
    ...DEPARTMENTS,
    "catalog/organization.c4v": ORG,
    "catalog/base.c4v": SYSTEMS,
    [file]: text,
  });
  return only(workspace, "C4V-SYN-002");
}

/** `file:line:character` of the second line of `text` that starts with `keyword`. */
function secondAt(file: string, text: string, keyword: string): string {
  const lines = text.split("\n");
  const matches = lines.flatMap((line, index) =>
    line.trimStart().startsWith(`${keyword} `) ? [index] : [],
  );
  const line = matches[1];
  if (line === undefined) throw new Error(`no second ${keyword} in ${text}`);
  const character = (lines[line] ?? "").length - (lines[line] ?? "").trimStart().length;
  return `${file}:${line}:${character}`;
}

const CATALOG = "catalog/x.c4v";
const DEPARTMENT = "departments/p/p.c4v";

/** [keyword, file, text with the statement twice, target]: every single-valued statement. */
const CASES: ReadonlyArray<readonly [string, string, string, string]> = [
  ["category", CATALOG, `system s "S" {\n  category erp\n  category mes\n}`, "element:s"],
  ["vendor", CATALOG, `system s "S" {\n  vendor "A"\n  vendor "B"\n}`, "element:s"],
  ["owner", CATALOG, `system s "S" {\n  owner it\n  owner produktion\n}`, "element:s"],
  ["level", CATALOG, `system s "S" {\n  level 3\n  level 4\n}`, "element:s"],
  ["description", CATALOG, `system s "S" {\n  description "a"\n  description "b"\n}`, "element:s"],
  ["url", CATALOG, `system s "S" {\n  url "https://a"\n  url "https://b"\n}`, "element:s"],
  [
    "technology",
    CATALOG,
    `system s "S" {\n  container c "C" {\n    technology "Java"\n    technology "Go"\n  }\n}`,
    "element:s.c",
  ],
  [
    "technology",
    CATALOG,
    `system s "S" {\n  container c "C"\n  container d "D"\n  c -> d {\n    technology "REST"\n    technology "SOAP"\n  }\n}`,
    "element:s",
  ],
  ["key", CATALOG, `masterData m "M" {\n  key "a"\n  key "b"\n}`, "data:m"],
  ["owner", CATALOG, `masterData m "M" {\n  owner it\n  owner produktion\n}`, "data:m"],
  ["origin", CATALOG, `transactionData t "T" {\n  origin a\n  origin b\n}`, "data:t"],
  [
    "protocol",
    CATALOG,
    `interface i a -> b "I" {\n  protocol rest\n  protocol soap\n}`,
    "interface:i",
  ],
  ["format", CATALOG, `interface i a -> b "I" {\n  format json\n  format xml\n}`, "interface:i"],
  [
    "trigger",
    CATALOG,
    `interface i a -> b "I" {\n  trigger event\n  trigger schedule "täglich"\n}`,
    "interface:i",
  ],
  [
    "middleware",
    CATALOG,
    `interface i a -> b "I" {\n  middleware a\n  middleware b\n}`,
    "interface:i",
  ],
  ["owner", CATALOG, `interface i a -> b "I" {\n  owner it\n  owner produktion\n}`, "interface:i"],
  [
    "city",
    CATALOG,
    `company c "C" {\n  site s "S" {\n    city "Musterstadt"\n    city "Gütersloh"\n  }\n}`,
    "org:s",
  ],
  [
    "legalEntity",
    CATALOG,
    `company c "C" {\n  site s "S" {\n    legalEntity mm\n    legalEntity mx\n  }\n}`,
    "org:s",
  ],
  ["site", CATALOG, `zone z "Z" {\n  site werk_a\n  site werk_b\n}`, "element:z"],
  ["level", CATALOG, `zone z "Z" {\n  level 2\n  level 3\n}`, "element:z"],
  ["kind", CATALOG, `asset m "M" {\n  kind machine\n  kind plc\n}`, "element:m"],
  ["zone", CATALOG, `asset m "M" {\n  zone z1\n  zone z2\n}`, "element:m"],
  ["level", CATALOG, `asset m "M" {\n  level 1\n  level 2\n}`, "element:m"],
  ["vendor", CATALOG, `asset m "M" {\n  vendor "A"\n  vendor "B"\n}`, "element:m"],
  ["partOf", DEPARTMENT, `department p "P" {\n  partOf it\n  partOf produktion\n}`, "org:p"],
  [
    "count",
    DEPARTMENT,
    `department p "P" {\n  role r "R" {\n    count 2\n    count 3\n  }\n}`,
    "role:p.r",
  ],
  [
    "category",
    DEPARTMENT,
    `department p "P" {\n  process o "O" {\n    category core\n    category support\n  }\n}`,
    "process:o",
  ],
  [
    "bpmn",
    DEPARTMENT,
    `department p "P" {\n  process o "O" {\n    bpmn "a.bpmn"\n    bpmn "b.bpmn"\n  }\n}`,
    "process:o",
  ],
  [
    "system",
    DEPARTMENT,
    `department p "P" {\n  process o "O" {\n    step s1 "S1" {\n      system a\n      system b\n    }\n  }\n}`,
    "process:o",
  ],
  [
    "calls",
    DEPARTMENT,
    `department p "P" {\n  process q "Q" {}\n  process o "O" {\n    step s1 "S1" {\n      calls q\n      calls o\n    }\n  }\n}`,
    "process:o",
  ],
  [
    "role",
    DEPARTMENT,
    `department p "P" {\n  process o "O" {\n    step s1 "S1" {\n      role it\n      role produktion\n    }\n  }\n}`,
    "process:o",
  ],
  [
    "owner",
    DEPARTMENT,
    `department p "P" {\n  local system l "L" {\n    owner it\n    owner produktion\n  }\n}`,
    "element:p.l",
  ],
  // A measure (spec 1.1): `description`, `unit`, `direction` and `target` are single-valued.
  [
    "description",
    DEPARTMENT,
    `department p "P" {\n  measure k "K" {\n    description "a"\n    description "b"\n  }\n}`,
    "measure:k",
  ],
  [
    "unit",
    DEPARTMENT,
    `department p "P" {\n  measure k "K" {\n    unit "EUR"\n    unit "TEUR"\n  }\n}`,
    "measure:k",
  ],
  [
    "direction",
    DEPARTMENT,
    `department p "P" {\n  measure k "K" {\n    direction up\n    direction down\n  }\n}`,
    "measure:k",
  ],
  [
    "target",
    DEPARTMENT,
    `department p "P" {\n  measure k "K" {\n    target "95 %"\n    target "98 %"\n  }\n}`,
    "measure:k",
  ],
  // A measure's data (spec 1.1): `from`, `aggregation`, `time` and `overTime` are single-valued.
  [
    "from",
    DEPARTMENT,
    `department p "P" {
  measure k "K" {
    from a
    from b
  }
}`,
    "measure:k",
  ],
  [
    "aggregation",
    DEPARTMENT,
    `department p "P" {
  measure k "K" {
    aggregation sum
    aggregation count
  }
}`,
    "measure:k",
  ],
  [
    "time",
    DEPARTMENT,
    `department p "P" {
  measure k "K" {
    time a.b
    time a.c
  }
}`,
    "measure:k",
  ],
  [
    "overTime",
    DEPARTMENT,
    `department p "P" {
  measure k "K" {
    overTime last
    overTime first
  }
}`,
    "measure:k",
  ],
  // A measure's `formula` (spec 1.1) is single-valued.
  [
    "formula",
    DEPARTMENT,
    `department p "P" {
  measure k "K" {
    formula a / b
    formula a * 2
  }
}`,
    "measure:k",
  ],
  // A report (spec 1.1): `system`, `trigger` and `description` are single-valued.
  [
    "system",
    DEPARTMENT,
    `department p "P" {\n  report r "R" {\n    system a\n    system b\n  }\n}`,
    "report:r",
  ],
  [
    "trigger",
    DEPARTMENT,
    `department p "P" {\n  report r "R" {\n    trigger ondemand\n    trigger manual\n  }\n}`,
    "report:r",
  ],
  [
    "description",
    DEPARTMENT,
    `department p "P" {\n  report r "R" {\n    description "a"\n    description "b"\n  }\n}`,
    "report:r",
  ],
  // A field (spec 1.1): `description` is single-valued, its target the field.
  [
    "description",
    CATALOG,
    `transactionData t "T" {\n  field f "F" {\n    description "a"\n    description "b"\n  }\n}`,
    "field:t.f",
  ],
  // Field attributes (spec 1.1): `type`, `unit` and `references` are single-valued.
  [
    "type",
    CATALOG,
    `transactionData t "T" {\n  field f "F" {\n    type date\n    type text\n  }\n}`,
    "field:t.f",
  ],
  [
    "unit",
    CATALOG,
    `transactionData t "T" {\n  field e "E"\n  field f "F" {\n    unit "EUR"\n    unit e\n  }\n}`,
    "field:t.f",
  ],
  [
    "references",
    CATALOG,
    `masterData m "M" { leading a }\ntransactionData t "T" {\n  field f "F" {\n    references m\n    references t\n  }\n}`,
    "field:t.f",
  ],
  // Transaction structure (spec 1.1): `grain`, the header's `partOf` and `snapshot`.
  [
    "grain",
    CATALOG,
    `transactionData t "T" {\n  grain "Eine Zeile"\n  grain "Zwei Zeilen"\n}`,
    "data:t",
  ],
  [
    "partOf",
    CATALOG,
    `transactionData h "H"\ntransactionData k "K"\ntransactionData t "T" {\n  partOf h\n  partOf k\n}`,
    "data:t",
  ],
  [
    "snapshot",
    CATALOG,
    `transactionData t "T" {\n  snapshot periodic\n  snapshot periodic\n}`,
    "data:t",
  ],
  // A physical schema (spec 1.2): `system`, `database`, `landing` and `dialect`.
  ["system", CATALOG, `schema s "dbo" {\n  system a\n  system b\n}`, "schema:s"],
  ["database", CATALOG, `schema s "dbo" {\n  database "A"\n  database "B"\n}`, "schema:s"],
  [
    "landing",
    CATALOG,
    `schema s "dbo" {\n  landing "BIDW" "raw_a"\n  landing "BIDW" "raw_b"\n}`,
    "schema:s",
  ],
  ["dialect", CATALOG, `schema s "dbo" {\n  dialect tsql\n  dialect postgres\n}`, "schema:s"],
  [
    "description",
    CATALOG,
    `schema s "dbo" {\n  table t "T" {\n    column c "C" {\n      description "a"\n      description "b"\n    }\n  }\n}`,
    "schema:s.t.c",
  ],
  // A column (spec 1.2): `datatype` and `maps`.
  [
    "datatype",
    CATALOG,
    `schema s "dbo" {\n  table t "T" {\n    column c "C" {\n      datatype "INT"\n      datatype "BIGINT"\n    }\n  }\n}`,
    "schema:s.t.c",
  ],
  [
    "maps",
    CATALOG,
    `transactionData r "R" {\n  field a "A"\n  field b "B"\n}\nschema s "dbo" {\n  table t "T" {\n    column c "C" {\n      maps r.a\n      maps r.b\n    }\n  }\n}`,
    "schema:s.t.c",
  ],
  // A column's `references`, `history` and a table's `kind` (spec 1.2).
  [
    "references",
    CATALOG,
    `schema s "dbo" {
  table a "A" {
    column k "K" { key }
    column l "L" { key }
  }
  table t "T" {
    column c "C" {
      references a.k
      references a.l
    }
  }
}`,
    "schema:s.t.c",
  ],
  [
    "history",
    CATALOG,
    `schema s "dbo" {
  table t "T" {
    column c "C" {
      history from
      history to
    }
  }
}`,
    "schema:s.t.c",
  ],
  [
    "kind",
    CATALOG,
    `schema s "dbo" {
  table t "T" {
    kind date
    kind date
  }
}`,
    "schema:s.t",
  ],
  // A document's `file` (spec 1.6); its `kind`: documents.test.ts.
  [
    "file",
    DEPARTMENT,
    `department p "P" {
  document d "D" {
    kind test_case
    file "a.md"
    file "b.md"
  }
}`,
    "document:p.d",
  ],
  // A table's `dbt` (spec 1.2).
  [
    "dbt",
    CATALOG,
    `schema s "dbo" {
  table t "T" {
    dbt "fct_a"
    dbt "fct_b"
  }
}`,
    "schema:s.t",
  ],
];

describe("C4V-SYN-002: a repeated single-valued statement", () => {
  test.each(CASES)("a second `%s` (%s)", async (keyword, file, text, target) => {
    expect(await findings(file, text)).toEqual([
      { code: "C4V-SYN-002", params: { keyword }, at: secondAt(file, text, keyword), target },
    ]);
  });

  test("the cases cover every single-valued statement", () => {
    const keywords = new Set(CASES.map(([keyword]) => keyword));
    expect(Object.values(SINGLE_VALUED_STATEMENTS).filter((k) => !keywords.has(k))).toEqual([]);
  });

  test("is a warning over the whole extra statement, also a text block", async () => {
    const workspace = await link({
      "catalog/x.c4v": `system s "S" {\n  description "a"\n  description """\n    b\n    """\n}`,
    });
    expect(workspace.diagnostics).toEqual([
      {
        code: "C4V-SYN-002",
        severity: "warning",
        params: { keyword: "description" },
        target: "element:s",
        source: {
          file: "catalog/x.c4v",
          range: { start: { line: 2, character: 2 }, end: { line: 4, character: 7 } },
        },
      },
    ]);
  });

  test("every further statement is reported, the first one never", async () => {
    const text = `system s "S" {\n  owner it\n  owner produktion\n  owner it\n}`;
    expect(await findings(CATALOG, text)).toEqual([
      {
        code: "C4V-SYN-002",
        params: { keyword: "owner" },
        at: `${CATALOG}:2:2`,
        target: "element:s",
      },
      {
        code: "C4V-SYN-002",
        params: { keyword: "owner" },
        at: `${CATALOG}:3:2`,
        target: "element:s",
      },
    ]);
  });

  test("on one line, at the extra statement", async () => {
    expect(await findings(CATALOG, `system s "S" { level 3 level 4 }`)).toEqual([
      {
        code: "C4V-SYN-002",
        params: { keyword: "level" },
        at: `${CATALOG}:0:23`,
        target: "element:s",
      },
    ]);
  });

  test("a repeated value outside its closed set is both C4V-VAL-001 and C4V-SYN-002", async () => {
    const workspace = await link({ "catalog/x.c4v": `asset m "M" {\n  kind plc\n  kind plcc\n}` });
    expect(workspace.diagnostics.map((d) => [d.code, d.source.range.start.line])).toEqual([
      ["C4V-SYN-002", 2],
      ["C4V-VAL-001", 2],
    ]);
  });
});

describe("not C4V-SYN-002", () => {
  test("lists, `leading`, flags and repeated `properties` keys", async () => {
    const text = `capability c1 "C1"
capability c2 "C2"
system s "S" {
  external
  external
  tags "x"
  tags "y"
  sites werk_a
  sites werk_b
  supports c1
  supports c2
  properties { lifecycle "active" }
  properties { lifecycle "retired" }
  module m "M" { supports c1  supports c2 }
}
masterData d "D" {
  leading a
  leading b
  maintainedBy it
  maintainedBy produktion
  consumers a
  consumers b
  attributes "x"
  attributes "y"
}
interface i a -> b "I" {
  carries d
  carries d
}
actor k "K" {
  uses a
  uses b
}`;
    expect(await findings(CATALOG, text)).toEqual([]);
    const department = `department p "P" {
  sites werk_a
  sites werk_b
  uses a
  uses b
  role r "R" {
    uses a
    uses b
  }
  process o "O" {
    capabilities c1
    capabilities c2
    step s1 "S1" {
      reads d
      reads d
      writes d
      writes d
      via i
      via i
      manual
      manual
    }
  }
}`;
    expect(await findings(DEPARTMENT, department)).toEqual([]);
    const measure = `department p "P" {
  measure k "K" {
    aliases "a"
    aliases "b"
    caveat "x"
    caveat "y"
    question "q1"
    question "q2"
  }
}`;
    expect(await findings(DEPARTMENT, measure)).toEqual([]);
    const report = `department p "P" {
  measure k "K"
  role r "R"
  report b "B" {
    measures k
    measures k
    recipients r
    recipients p
    aliases "a"
    aliases "b"
  }
}`;
    expect(await findings(DEPARTMENT, report)).toEqual([]);
    const fields = `masterData m "M" {
  aliases "a"
  aliases "b"
  caveat "x"
  caveat "y"
  field f "F" {
    aliases "a"
    aliases "b"
    caveat "x"
    caveat "y"
  }
}
transactionData t "T" {
  aliases "a"
  aliases "b"
  caveat "x"
  caveat "y"
}`;
    expect(await findings(CATALOG, fields)).toEqual([]);
    // A field's `key` is a flag; its `value` statements make the code list.
    const attributes = `transactionData t "T" {
  field f "F" {
    key
    key
    value "A" "Eins"
    value "B"
  }
}`;
    expect(await findings(CATALOG, attributes)).toEqual([]);
  });

  test("the same statement in different blocks", async () => {
    const text = `system s "S" {
  description "System"
  category erp
  module m "M" { description "Modul" }
  container c "C" {
    description "Container"
    technology "Java"
    component k "K" { description "Komponente"  technology "Go" }
  }
}
system t "T" { description "Anderes System"  category erp }`;
    expect(await findings(CATALOG, text)).toEqual([]);
    const steps = `department p "P" {
  description "Abteilung"
  process o "O" {
    description "Prozess"
    category core
    step s1 "S1" { system a  description "eins" }
    step s2 "S2" { system b  description "zwei" }
  }
}`;
    expect(await findings(DEPARTMENT, steps)).toEqual([]);
  });

  test("a department's blocks in several files (contributions are the merge's)", async () => {
    const workspace = await link({
      ...DEPARTMENTS,
      "departments/p/p.c4v": `department p "P" {\n  description "a"\n  partOf it\n}`,
      "departments/p/more.c4v": `department p {\n  description "b"\n  partOf produktion\n}`,
    });
    expect(only(workspace, "C4V-SYN-002")).toEqual([]);
  });
});

describe("the statement table", () => {
  /** Statement types the builder reads as lists or flags, or that have a block of their own. */
  const NOT_SINGLE_VALUED = [
    "ActorStatement", // a lane's one performer
    "AliasesStatement",
    "AttributesStatement",
    "AvoidsStatement", // a value stream's or stage's avoided systems and categories (spec 1.4)
    "ByStatement", // a measure's breakdowns (spec 1.1)
    "CapabilitiesStatement",
    "CarriesStatement",
    "CaveatStatement",
    "ColumnKeyStatement", // a column's `key` flag (spec 1.2)
    "ConsumersStatement",
    "DepartmentStatement", // a lane's one performer
    "DescribesInterfaceStatement", // what a document describes (spec 1.6), one target per line
    "DescribesStatement",
    "ExpectsStatement", // a value stream's or stage's expected systems and categories (spec 1.4)
    "ExternalStatement",
    "FieldKeyStatement", // a field's `key` flag
    "GuidelineStatement", // a value stream's or stage's guidelines (spec 1.4)
    "HoldsStatement", // what a table stores (spec 1.2)
    "LeadingStatement", // C4V-MD-002
    "LoadsFromStatement", // the tables a table loads from (spec 1.2)
    "MaintainedByStatement",
    "ManualStatement",
    "MeasuresStatement",
    "NotTriggersStatement", // the hand-off hints a process declines (spec 1.3)
    "PropertiesStatement",
    "QuestionStatement",
    "ReadsStatement",
    "RecipientsStatement",
    "SitesStatement",
    "StageStatement", // one per value stream; C4V-VS-002 for a second (spec 1.3)
    "SupportsStatement",
    "SurrogateStatement", // a column's `surrogate` flag (spec 1.2)
    "TagsStatement",
    "TriggersStatement", // the follow-up processes (spec 1.3)
    "UsesStatement",
    "ValueStatement", // a field's code list
    "ViaStatement",
    "WhereStatement", // a measure's filters, ANDed (spec 1.1)
    "WritesStatement",
  ];

  test("every statement type of the grammar is either single-valued or a list or flag", () => {
    const statements = ast.reflection
      .getAllTypes()
      .filter((type) => type.endsWith("Statement"))
      .filter((type) => ast.reflection.getAllSubTypes(type).every((sub) => sub === type))
      .sort();
    expect(statements).toEqual(
      [...Object.keys(SINGLE_VALUED_STATEMENTS), ...NOT_SINGLE_VALUED].sort(),
    );
  });
});

describe("a statement the parser made of a syntax error", () => {
  test("a keyword as a properties key is the syntax error alone, no second owner", async () => {
    const workspace = await link({
      ...DEPARTMENTS,
      [CATALOG]: `system s "S" {\n  owner it\n  properties { owner "Max" }\n}`,
    });
    const codes = workspace.diagnostics.map(({ code }) => code);
    expect(codes).toContain("C4V-SYN-004");
    expect(only(workspace, "C4V-SYN-002")).toEqual([]);
  });

  test("an owner the author wrote twice beside a syntax error is still reported", async () => {
    const text = `system s "S" {\n  owner it\n  owner produktion\n  properties { owner "Max" }\n}`;
    const workspace = await link({ ...DEPARTMENTS, [CATALOG]: text });
    expect(only(workspace, "C4V-SYN-002")).toEqual([
      {
        code: "C4V-SYN-002",
        params: { keyword: "owner" },
        at: `${CATALOG}:2:2`,
        target: "element:s",
      },
    ]);
  });
});
