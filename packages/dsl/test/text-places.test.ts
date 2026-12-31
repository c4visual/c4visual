import { AstUtils, GrammarAST } from "langium";
import { expect, test } from "vitest";
import { createC4visualServices, exchangeTexts, OTHER_STRINGS } from "../src/index.js";

const upper = (source: string) =>
  exchangeTexts("catalog/a.c4v", source, (text, place) =>
    place === "comment" ? undefined : `<${text}>`,
  );

test("names, descriptions and values are texts; ids, codes, files, physical names and comments are none", () => {
  const source = `// "Einkauf" stays here
department einkauf "Einkauf" {
  description "Einkauf"
  role einkaeufer "Einkäufer/in" { uses erp "Bestellen" }
  process p "Bestellen" {
    bpmn "processes/p.bpmn"
    properties { review_status "approved" "Einkauf" "Einkauf" }
    step "Task-1" "Bestellen" { system erp } /* "Einkauf" */
    lane "Lane-1" { role einkaeufer }
  }
  document d "Einkauf" { kind work_instruction  file "d.md"  describes p step "Einkauf" }
  document e "Einkauf" { kind work_instruction  url "https://a.example/Einkauf"  describes p }
}
schema dbo "Einkauf" {
  system erp
  database "Einkauf"
  table kopf "Einkauf" { column nr "Einkauf" { datatype "INT" } }
}
transactionData auftrag "Auftrag" {
  grain "Eine Zeile je Auftrag"
  field art "Auftragsart" { type code  value "Einkauf" "Einkauf"  aliases "Art", "Typ" }
}
`;
  expect(upper(source)).toBe(`// "Einkauf" stays here
department einkauf "<Einkauf>" {
  description "<Einkauf>"
  role einkaeufer "<Einkäufer/in>" { uses erp "<Bestellen>" }
  process p "<Bestellen>" {
    bpmn "processes/p.bpmn"
    properties { review_status "<approved>" "Einkauf" "<Einkauf>" }
    step "Task-1" "<Bestellen>" { system erp } /* "Einkauf" */
    lane "Lane-1" { role einkaeufer }
  }
  document d "<Einkauf>" { kind work_instruction  file "d.md"  describes p step "Einkauf" }
  document e "<Einkauf>" { kind work_instruction  url "https://a.example/Einkauf"  describes p }
}
schema dbo "Einkauf" {
  system erp
  database "Einkauf"
  table kopf "Einkauf" { column nr "Einkauf" { datatype "INT" } }
}
transactionData auftrag "<Auftrag>" {
  grain "<Eine Zeile je Auftrag>"
  field art "<Auftragsart>" { type code  value "Einkauf" "<Einkauf>"  aliases "<Art>", "<Typ>" }
}
`);
});

test("a text of several lines is one text, and is written in lines again", () => {
  const source = `system erp "ERP" {
  description """
    Belege der
    Abteilungen

    Ein zweiter Absatz
    """
  category erp
}
`;
  const seen: string[] = [];
  const long = "word ".repeat(30).trim();
  const next = exchangeTexts("catalog/a.c4v", source, (text) => {
    seen.push(text);
    return text === "ERP" ? undefined : `${long}\n\n"Two" \\ one`;
  });
  expect(seen).toEqual(["ERP", "Belege der Abteilungen\n\nEin zweiter Absatz"]);
  expect(next).toBe(`system erp "ERP" {
  description """
    ${"word ".repeat(13).trim()}
    ${"word ".repeat(13).trim()}
    ${"word ".repeat(4).trim()}

    "Two" \\ one
    """
  category erp
}
`);
  // Read again it is the same text.
  exchangeTexts("catalog/a.c4v", next, (text) => {
    if (text !== "ERP") expect(text).toBe(`${long}\n\n"Two" \\ one`);
    return undefined;
  });
});

test("however the lines of the other text are parted, a text block has whole lines and paragraphs", () => {
  const source = 'system a "A" {\n  description """\n    B\n    """\n}\n';
  for (const text of ["one\ntwo\n\n\nthree", " one two \n \n three\n"])
    expect(exchangeTexts("catalog/a.c4v", source, (one) => (one === "A" ? undefined : text))).toBe(
      'system a "A" {\n  description """\n    one two\n\n    three\n    """\n}\n',
    );
});

test("signs of a literal are written as such, and nothing else of the file changes", () => {
  const source = 'system a "A" {\r\n  // x\r\n  category erp }\r\n';
  expect(exchangeTexts("catalog/a.c4v", source, () => 'A "b" \\')).toBe(
    'system a "A \\"b\\" \\\\" {\r\n  // A "b" \\\r\n  category erp }\r\n',
  );
  expect(exchangeTexts("catalog/a.c4v", source, () => undefined)).toBe(source);
});

test("a file with a syntax error is refused", () => {
  expect(() => upper('system a "A" { category')).toThrow("catalog/a.c4v has a syntax error");
});

/** Every place of the grammar that takes a string: a new one has to be named here, or in `OTHER_STRINGS`. */
test("each string of the grammar is a text or is not, and somebody has decided it", () => {
  const { Grammar } = createC4visualServices().C4visual;
  const takesString = (element: GrammarAST.AbstractElement): boolean =>
    [element, ...AstUtils.streamAllContents(element)].some(
      (one) =>
        GrammarAST.isRuleCall(one) && ["STRING", "TEXT_BLOCK"].includes(one.rule.ref?.name ?? ""),
    );
  const places = Grammar.rules.filter(GrammarAST.isParserRule).flatMap((rule) =>
    AstUtils.streamAllContents(rule)
      .filter(GrammarAST.isAssignment)
      .filter(({ terminal }) => takesString(terminal))
      .map(({ feature }) => `${rule.name}.${feature}` as const)
      .toArray(),
  );
  const all = [...new Set(places)].sort();
  for (const other of OTHER_STRINGS) expect(all).toContain(other);
  expect(all.filter((place) => !OTHER_STRINGS.has(place))).toMatchInlineSnapshot(`
    [
      "Actor.displayName",
      "AliasesStatement.values",
      "Asset.displayName",
      "AttributeGroup.displayName",
      "AttributesStatement.values",
      "Capability.displayName",
      "CaveatStatement.value",
      "CityStatement.value",
      "Company.displayName",
      "Component.displayName",
      "Container.displayName",
      "DataField.displayName",
      "Department.displayName",
      "DescriptionStatement.value",
      "Document.displayName",
      "FieldUnitStatement.value",
      "GrainStatement.value",
      "GuidelineStatement.value",
      "Interface.displayName",
      "KeyStatement.value",
      "LegalEntity.displayName",
      "MasterData.displayName",
      "Measure.displayName",
      "Module.displayName",
      "Process.displayName",
      "PropertyEntry.value",
      "PropertyScale.values",
      "QuestionStatement.value",
      "Relationship.label",
      "Report.displayName",
      "Role.displayName",
      "Site.displayName",
      "Stage.displayName",
      "Step.displayName",
      "System.displayName",
      "TagsStatement.values",
      "TargetStatement.value",
      "TechnologyStatement.value",
      "TransactionData.displayName",
      "TriggerStatement.schedule",
      "UnitStatement.value",
      "UsesStatement.purpose",
      "ValueStatement.label",
      "ValueStream.displayName",
      "VendorStatement.value",
      "Zone.displayName",
    ]
  `);
});
