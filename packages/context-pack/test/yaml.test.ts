import {
  sqlLiteral,
  templateName,
  type YamlValue,
  yamlDocument,
  yamlMap,
  yamlPlain,
  yamlTemplate,
} from "@c4visual/context-pack";
import { describe, expect, test } from "vitest";
import { parseDocument } from "yaml";
import { yamlTemplateConcat } from "../src/yaml";

// The YAML writer of the dbt export ("The YAML writer"; ADR-0042 §11).
// dbt reads its YAML with PyYAML, a YAML 1.1 reader, and then renders the values with Jinja. The
// tests read every output back with `yaml` in its YAML 1.1 mode and render the Jinja the writer
// may leave (`jinjaRender`): the text must come back value for value.

/** YAML 1.1 reading, failing on any error or warning (a duplicate key, a bad escape). */
function read(text: string): unknown {
  const document = parseDocument(text, { version: "1.1" });
  expect(document.errors, text).toEqual([]);
  expect(document.warnings, text).toEqual([]);
  return document.toJS();
}

/** The only Jinja the writer puts into workspace text: an opener as an expression of itself. */
const ESCAPES = ["{{ '{{' }}", "{{ '{%' }}", "{{ '{#' }}"] as const;

/**
 * What dbt's renderer makes of a value: every Jinja opener must start one of the escapes, which
 * render to the opener; any other `{{`, `{%` or `{#` would be rendered, so it fails the test.
 */
function jinjaRender(text: string): string {
  let out = "";
  let index = 0;
  while (index < text.length) {
    const opener = text.slice(index).search(/\{[{%#]/);
    if (opener < 0) return out + text.slice(index);
    out += text.slice(index, index + opener);
    index += opener;
    const form = ESCAPES.find((candidate) => text.startsWith(candidate, index));
    if (form === undefined) throw new Error(`unescaped Jinja at ${index} in ${text}`);
    out += form.slice(4, 6);
    index += form.length;
  }
  return out;
}

const LONG_TEXT = Array.from(
  { length: 300 },
  (_, n) => `Satz ${n}: Die Rechnung „Ü-${n}“ geht an den Kunden — mit Rabatt, Skonto und Größe.`,
).join(" ");

/** Workspace text a YAML 1.1 reader or dbt's Jinja would misread when written as it stands. */
const HAZARDS: readonly (readonly [label: string, value: string])[] = [
  ["YAML 1.1 true", "yes"],
  ["YAML 1.1 false", "no"],
  ["YAML 1.1 on", "on"],
  ["YAML 1.1 off", "off"],
  ["YAML 1.1 Y", "Y"],
  ["YAML 1.1 n", "n"],
  ["capital True", "True"],
  ["capital OFF", "OFF"],
  ["null", "null"],
  ["tilde", "~"],
  ["NULL", "NULL"],
  ["empty", ""],
  ["a space", " "],
  ["leading zeros", "007"],
  ["octal-looking", "0123"],
  ["leading zero decimal", "00.50"],
  ["exponent", "1e3"],
  ["hex", "0x1F"],
  ["underscored int", "1_000"],
  ["base 60", "12:30"],
  ["infinity", ".inf"],
  ["not a number", ".NaN"],
  ["signed", "+1"],
  ["date", "2026-11-29"],
  ["umlauts", "Müller & Söhne – Größe, Maß, Ölförderung"],
  ["other scripts", "日本語 · Ελληνικά · עברית"],
  ["astral", "Lager 📦 𝔘"],
  ["long text", LONG_TEXT],
  ["code with quote and closer", "O'Brien}}"],
  ["description with comment opener", "Kunden {# ohne Testkunden #} zählen"],
  ["expression", "{{ ref('kunde') }}"],
  ["statement", "{% if true %}x{% endif %}"],
  ["three braces", "{{{"],
  ["trimming opener", "{{- x -}}"],
  ["opener pairs", "{{#{%{#{{%"],
  ["lone brace and closer", "{ } %} #}"],
  ["quotes", "Er sagte \"Hallo\" und 'Tschüss'"],
  ["backslashes", "C:\\temp\\neu\\x41 \\u0041 \\"],
  ["tab", "a\tb"],
  ["line feed", "Zeile 1\nZeile 2\n"],
  ["carriage return", "a\r\nb\rc"],
  ["blank lines", "\n\n"],
  ["NUL", "a\u0000b"],
  ["bell and escape", "\u0007\u001b"],
  ["other C0", "\u0001\u001f\u000b\u000c\u0008"],
  ["DEL", "a\u007fb"],
  ["NEL", "a\u0085b"],
  ["C1", "\u0080\u009f"],
  ["line separator", "a\u2028b"],
  ["paragraph separator", "a\u2029b"],
  ["byte order mark", "\ufeffa"],
  ["no-break space", "a\u00a0b"],
  ["noncharacters", "\ufffe\uffff"],
  ["surrounding spaces", "  x  "],
  ["dash", "- item"],
  ["hash", "# kein Kommentar"],
  ["mapping", "key: value"],
  ["flow sequence", "[a, b]"],
  ["flow mapping", "{a: b}"],
  ["anchor", "&anker"],
  ["alias", "*alias"],
  ["tag", "!!str x"],
  ["literal block", "|"],
  ["folded block", ">"],
  ["directive", "%YAML 1.1"],
  ["document marker", "---"],
  ["document end", "..."],
  ["merge key", "<<"],
  ["question mark", "? x"],
  ["reserved", "@x `y`"],
];

describe("the hazard table", () => {
  test("the reader is YAML 1.1: written plain, the hazards would not come back", () => {
    const plain = read("[yes, no, on, off, Y, ~, 007, 12:30, 1_000, .inf]") as unknown[];
    expect(plain.slice(0, 6)).toEqual([true, false, true, false, true, null]);
    expect(plain.slice(6, 9)).toEqual([7, 750, 1000]);
    expect(plain[9]).toBe(Number.POSITIVE_INFINITY);
  });

  test("every value reads back value for value with a YAML 1.1 reader", () => {
    const text = yamlDocument(
      HAZARDS.map(([label, value]) =>
        yamlMap([
          ["label", label],
          ["value", value],
        ]),
      ),
    );
    const back = read(text) as { label: string; value: unknown }[];
    expect(back.map((row) => row.label)).toEqual(HAZARDS.map(([label]) => label));
    for (const [index, [label, value]] of HAZARDS.entries()) {
      const got = back[index]?.value;
      expect(typeof got, label).toBe("string");
      expect(jinjaRender(got as string), label).toBe(value);
    }
  });

  test("every hazard as a key reads back as written (dbt renders values, not keys), and a long key throws", () => {
    const keys = HAZARDS.filter(([label]) => label !== "long text");
    const text = yamlDocument(yamlMap(keys.map(([label, value]) => [value, label])));
    const back = read(text) as Record<string, string>;
    const byLabel = new Map(Object.entries(back).map(([key, label]) => [label, key]));
    for (const [label, value] of keys) expect(byLabel.get(label), label).toBe(value);
    expect(() => yamlDocument(yamlMap([[LONG_TEXT, "x"]]))).toThrow(RangeError);
  });

  test("a lone surrogate is written as U+FFFD, which libyaml reads too", () => {
    const text = yamlDocument(yamlMap([["d", "a\ud800b\udc00"]]));
    expect(text).toBe('d: "a\uFFFDb\uFFFD"\n');
    expect(read(text)).toEqual({ d: "a\uFFFDb\uFFFD" });
  });

  test("a value is written on one line, double-quoted, with the openers escaped", () => {
    expect(yamlDocument(yamlMap([["d", "Kunden {# ohne #} {{x}} {%y%}"]]))).toBe(
      `d: "Kunden {{ '{#' }} ohne #} {{ '{{' }}x}} {{ '{%' }}y%}"\n`,
    );
    expect(yamlDocument(yamlMap([["d", 'a\nb\u0085\u2028\t\u0000\u007f\ufeff"\\']]))).toBe(
      'd: "a\\nb\\N\\L\\t\\0\\x7F\\uFEFF\\"\\\\"\n',
    );
    expect(yamlDocument(yamlMap([["d", LONG_TEXT]])).split("\n")).toHaveLength(2);
  });
});

describe("filter templates", () => {
  test("only the code literals come from the workspace: SQL-quoted and Jinja-escaped", () => {
    const filter = yamlTemplate`{{ Dimension('${templateName("rechnung__kunde__branche")}') }} = ${sqlLiteral("O'Brien}} {{x")}`;
    const text = yamlDocument(yamlMap([["filter", filter]]));
    expect(text).toBe(
      `filter: "{{ Dimension('rechnung__kunde__branche') }} = 'O''Brien}} {{ '{{' }}x'"\n`,
    );
    const back = read(text) as { filter: string };
    expect(back.filter).toBe(
      "{{ Dimension('rechnung__kunde__branche') }} = 'O''Brien}} {{ '{{' }}x'",
    );
  });

  test("every hazard as a code literal reads back SQL-quoted", () => {
    const text = yamlDocument(
      HAZARDS.map(
        ([, value]) => yamlTemplate`{{ Dimension('kunde__art') }} = ${sqlLiteral(value)}`,
      ),
    );
    const back = read(text) as string[];
    for (const [index, [label, value]] of HAZARDS.entries()) {
      const prefix = "{{ Dimension('kunde__art') }} = ";
      const filter = back[index] ?? "";
      expect(filter.startsWith(prefix), label).toBe(true);
      // The literal's Jinja renders first, then SQL reads the quoted text.
      expect(jinjaRender(filter.slice(prefix.length)), label).toBe(
        `'${value.replaceAll("'", "''")}'`,
      );
    }
  });

  test("a name must be an identifier and an interpolation a literal or a name", () => {
    expect(() => templateName("kunde')}} {{x")).toThrow(RangeError);
    expect(() => templateName("1kunde")).toThrow(RangeError);
    expect(() => templateName("")).toThrow(RangeError);
    const raw = "x' }} {{ y" as unknown as ReturnType<typeof sqlLiteral>;
    expect(() => yamlTemplate`{{ Dimension('${raw}') }}`).toThrow(TypeError);
  });

  test("templates joined stay templates: an IN list of any length", () => {
    const codes = ["A", "B'}}", "{{c"].map((code) => yamlTemplate`${sqlLiteral(code)}`);
    const list = yamlTemplateConcat(
      codes.flatMap((code, index) => (index === 0 ? [code] : [yamlTemplate`, `, code])),
    );
    expect(list.text).toBe("'A', 'B''}}', '{{ '{{' }}c'");
    const text = "x" as unknown as ReturnType<typeof yamlTemplate>;
    expect(() => yamlTemplateConcat([list, text])).toThrow(TypeError);
  });
});

describe("the document", () => {
  // A dbt-shaped document: the writer's whole layout in one place.
  const document = (): string =>
    yamlDocument(
      yamlMap([
        ["version", 2],
        [
          "sources",
          [
            yamlMap([
              ["name", "c4v_erp_dbo"],
              ["description", "ERP-Datenbank, Schema dbo"],
              [
                "tables",
                [
                  yamlMap([
                    ["name", "RECHNUNG"],
                    ["identifier", "INVOICE"],
                  ]),
                ],
              ],
              ["config", yamlMap([["meta", yamlMap([["c4v_key", "schema:erp.dbo"]])]])],
            ]),
          ],
        ],
        [
          "semantic_models",
          [
            yamlMap([
              ["name", "c4v_fakt_rechnung"],
              ["model", yamlTemplate`{{ ref('${templateName("fakt_rechnung")}') }}`],
              [
                "entities",
                [
                  yamlMap([
                    ["name", "rechnung"],
                    ["type", yamlPlain("primary")],
                  ]),
                ],
              ],
              ["measures", []],
              ["defaults", yamlMap([])],
              ["label", undefined],
              ["create_metric", false],
              ["share", 0.5],
              ["nested", [["a", "b"], []]],
            ]),
          ],
        ],
      ]),
      { comments: ["Generated by C4visual.", "Skipped:\n- umsatz_avg", ""] },
    );

  test("two runs give byte-identical text in the caller's key order", () => {
    const text = document();
    expect(document()).toBe(text);
    expect(text).toBe(
      [
        "# Generated by C4visual.",
        "# Skipped:",
        "# - umsatz_avg",
        "#",
        "version: 2",
        "sources:",
        '  - name: "c4v_erp_dbo"',
        '    description: "ERP-Datenbank, Schema dbo"',
        "    tables:",
        '      - name: "RECHNUNG"',
        '        identifier: "INVOICE"',
        "    config:",
        "      meta:",
        '        c4v_key: "schema:erp.dbo"',
        "semantic_models:",
        '  - name: "c4v_fakt_rechnung"',
        "    model: \"{{ ref('fakt_rechnung') }}\"",
        "    entities:",
        '      - name: "rechnung"',
        "        type: primary",
        "    measures: []",
        "    defaults: {}",
        "    create_metric: false",
        "    share: 0.5",
        "    nested:",
        '      - - "a"',
        '        - "b"',
        "      - []",
        "",
      ].join("\n"),
    );
    expect(read(text)).toEqual({
      version: 2,
      sources: [
        {
          name: "c4v_erp_dbo",
          description: "ERP-Datenbank, Schema dbo",
          tables: [{ name: "RECHNUNG", identifier: "INVOICE" }],
          config: { meta: { c4v_key: "schema:erp.dbo" } },
        },
      ],
      semantic_models: [
        {
          name: "c4v_fakt_rechnung",
          model: "{{ ref('fakt_rechnung') }}",
          entities: [{ name: "rechnung", type: "primary" }],
          measures: [],
          defaults: {},
          create_metric: false,
          share: 0.5,
          nested: [["a", "b"], []],
        },
      ],
    });
  });

  test("keys keep the given order, integer-like ones too", () => {
    const text = yamlDocument(
      yamlMap([
        ["b", 1],
        ["2", 2],
        ["a", 3],
        ["1", 4],
      ]),
    );
    expect(text).toBe('b: 1\n"2": 2\na: 3\n"1": 4\n');
  });

  test("a plain token stays plain unless a YAML 1.1 reader would misread it", () => {
    const tokens = ["primary", "count_distinct", "day", "yes", "Off", "null", "007", "a b", "{{"];
    const text = yamlDocument(tokens.map((token) => yamlPlain(token)));
    expect(text).toBe(
      [
        "- primary",
        "- count_distinct",
        "- day",
        '- "yes"',
        '- "Off"',
        '- "null"',
        '- "007"',
        '- "a b"',
        `- "{{ '{{' }}"`,
        "",
      ].join("\n"),
    );
    expect((read(text) as string[]).map(jinjaRender)).toEqual(tokens);
  });

  test("a comment never leaves its line and prints no control character", () => {
    const text = yamlDocument(1, { comments: ["a\rb\u2028c\u0085d", "e\u0000\u007f\tf"] });
    expect(text).toBe("# a\n# b\n# c\n# d\n# e\\0\\x7F\\tf\n1\n");
    expect(read(text)).toBe(1);
  });

  test("numbers in plain decimals; exponents get a float form; a duplicate key, NaN and infinity throw", () => {
    const numbers: YamlValue[] = [0, -0, 42, -7, 1.25, 2 ** 53];
    expect(read(yamlDocument(numbers))).toEqual([0, 0, 42, -7, 1.25, 2 ** 53]);
    expect(() =>
      yamlMap([
        ["name", "a"],
        ["name", "b"],
      ]),
    ).toThrow(/duplicate key/);
    expect(() => yamlDocument(Number.NaN)).toThrow(RangeError);
    expect(() => yamlDocument(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(yamlDocument(1e21)).toBe("1.0e+21\n");
    expect(yamlDocument(1.5e-7)).toBe("1.5e-7\n");
    expect(read(yamlDocument([1e21, 1e-7, -2.5e30]))).toEqual([1e21, 1e-7, -2.5e30]);
  });
});
