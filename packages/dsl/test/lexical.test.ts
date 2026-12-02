import { describe, expect, test } from "vitest";
import { ast, RESERVED_WORD_AS_ID, SYNTAX_ERROR, UNKNOWN_CHARACTER } from "../src/index.js";
import { parse, parseOne, parseValid, statement } from "./helpers.js";

describe("lexical structure (spec §2)", () => {
  test("an empty file or one with only comments is valid", () => {
    expect(parseValid("").declarations).toEqual([]);
    expect(parseValid("// nur ein Kommentar\n/* und\n   noch einer */\n").declarations).toEqual([]);
  });

  test("line and block comments are ignored anywhere", () => {
    const system = parseOne(
      `// Kopf
      system /* id */ erp "ERP" { // Zeilenende
        /* vor dem Statement */ owner it
        url "https://erp.example//pfad" // "//" in strings is no comment
      }`,
      ast.isSystem,
    );
    expect(statement(system, ast.isOwnerStatement).target.$refText).toBe("it");
    expect(statement(system, ast.isUrlStatement).value).toBe("https://erp.example//pfad");
  });

  test("identifiers are ASCII letters, digits and underscores, not starting with a digit", () => {
    expect(parseOne(`actor _a1_B2 "A"`, ast.isActor).name).toBe("_a1_B2");
    expect(parse(`actor 1a "A"`).diagnostics[0]?.code).toBe(SYNTAX_ERROR);
    expect(parse(`actor stückliste "A"`).diagnostics[0]?.code).toBe(UNKNOWN_CHARACTER);
  });

  test("identifiers are case-sensitive and keywords are lowercase", () => {
    expect(parseOne(`actor Kunde "K"`, ast.isActor).name).toBe("Kunde");
    expect(parse(`Actor kunde "K"`).diagnostics).not.toEqual([]);
  });

  test("keywords are reserved, but identifiers may start with a keyword", () => {
    expect(parse(`actor system "S"`).diagnostics[0]?.code).toBe(RESERVED_WORD_AS_ID);
    expect(parseOne(`actor systems "S"`, ast.isActor).name).toBe("systems");
    expect(parseOne(`actor site_nord "S"`, ast.isActor).name).toBe("site_nord");
    expect(parse(`actor process "P"`).diagnostics[0]?.code).toBe(RESERVED_WORD_AS_ID);
    expect(parse(`actor manual "M"`).diagnostics[0]?.code).toBe(RESERVED_WORD_AS_ID);
    expect(parseOne(`actor processes "P"`, ast.isActor).name).toBe("processes");
    expect(parseOne(`actor manual_export "M"`, ast.isActor).name).toBe("manual_export");
  });

  test("references are identifiers or dot paths", () => {
    const actor = parseOne(`actor a "A" { uses erp, erp.pps, erp.app.api }`, ast.isActor);
    expect(statement(actor, ast.isUsesStatement).targets.map((ref) => ref.$refText)).toEqual([
      "erp",
      "erp.pps",
      "erp.app.api",
    ]);
  });

  test("value sets are identifiers, not keywords", () => {
    const system = parseOne(`system s "S" { category something_new }`, ast.isSystem);
    expect(statement(system, ast.isCategoryStatement).value).toBe("something_new");
    const asset = parseOne(`asset a "A" { kind robot }`, ast.isAsset);
    expect(statement(asset, ast.isKindStatement).value).toBe("robot");
  });

  test("statements need no separators and can share a line", () => {
    const system = parseOne(`system s "S" { owner it level 3 category mes }`, ast.isSystem);
    expect(system.statements.map((s) => s.$type)).toEqual([
      "OwnerStatement",
      "LevelStatement",
      "CategoryStatement",
    ]);
  });

  test('strings support Unicode and the escapes \\", \\\\ and \\n', () => {
    const actor = parseOne(
      String.raw`actor a "Ümläute \"zitiert\"" { description "Zeile 1\nZeile 2, Pfad C:\\temp" }`,
      ast.isActor,
    );
    expect(actor.displayName).toBe('Ümläute "zitiert"');
    expect(statement(actor, ast.isDescriptionStatement).value).toBe(
      "Zeile 1\nZeile 2, Pfad C:\\temp",
    );
  });

  test("strings end at the line break; multi-line text needs a text block", () => {
    expect(parse(`actor a "Zeile 1\nZeile 2"`).diagnostics[0]?.code).toBe(SYNTAX_ERROR);
  });

  test("descriptions accept text blocks with the common indentation stripped", () => {
    const company = parseOne(
      `company muster "Muster" {
        description """
          Komponenten für die Industrie.
            Eingerückt.
          Rund 300 Mitarbeitende.
          """
      }`,
      ast.isCompany,
    );
    expect(statement(company, ast.isDescriptionStatement).value).toBe(
      "Komponenten für die Industrie.\n  Eingerückt.\nRund 300 Mitarbeitende.",
    );
  });

  test("integers", () => {
    expect(
      statement(parseOne(`zone z "Z" { level 0 }`, ast.isZone), ast.isLevelStatement).value,
    ).toBe(0);
    expect(parse(`zone z "Z" { level "4" }`).diagnostics[0]?.code).toBe(SYNTAX_ERROR);
  });

  test("property keys are identifiers or strings; values are strings", () => {
    const system = parseOne(
      `system s "S" { properties { lifecycle "active" "cost center" "4711" } }`,
      ast.isSystem,
    );
    const entries = statement(system, ast.isPropertiesStatement).entries;
    expect(entries.map((entry) => [entry.key, entry.value])).toEqual([
      ["lifecycle", "active"],
      ["cost center", "4711"],
    ]);
    expect(parse(`system s "S" { properties { cost 4711 } }`).diagnostics).not.toEqual([]);
  });

  test("declarations of all kinds can share one file", () => {
    const file = parseValid(`
      company c "C" {}
      actor a "A"
      system s "S" {}
      masterData m "M" {}
      transactionData t "T"
      interface i s -> a "I"
      capability k "K"
      zone z "Z"
      asset x "X"
    `);
    expect(file.declarations.map((declaration) => declaration.$type)).toEqual([
      "Company",
      "Actor",
      "System",
      "MasterData",
      "TransactionData",
      "Interface",
      "Capability",
      "Zone",
      "Asset",
    ]);
    expect(file.declarations.every(ast.isCatalogDeclaration)).toBe(true);
  });
});
