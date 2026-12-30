import {
  type DiagnosticCode,
  type DiagnosticParams,
  diagnosticEnumParams,
  diagnosticKeyParams,
  diagnosticParams,
  type LocaleResources,
  locales,
  resources,
} from "@c4visual/i18n";
import { describe, expect, expectTypeOf, test } from "vitest";
import { interpolationParams } from "./helpers";

/** The diagnostics table of spec §15 (`| C4V-XX-NNN | severity | rule |`), read from the spec. */
function specDiagnostics(): Array<{ code: string; severity: string }> {
  const [spec] = Object.values(
    import.meta.glob<string>("../../../docs/reference/language-specification.md", {
      eager: true,
      import: "default",
      query: "?raw",
    }),
  );
  const section = spec?.split(/^## 15\. Diagnostics$/m)[1]?.split(/^## /m)[0] ?? "";
  return [...section.matchAll(/^\|\s*(C4V-[A-Z]+-\d{3})\s*\|\s*(\w+)\s*\|/gm)].map((row) => ({
    code: row[1] ?? "",
    severity: row[2] ?? "",
  }));
}

const spec = specDiagnostics();
const codes = Object.keys(diagnosticParams) as DiagnosticCode[];

/** i18next reads these from the options object, so they must not be used as params. */
const i18nextOptions = [
  "context",
  "count",
  "defaultValue",
  "interpolation",
  "joinArrays",
  "keyPrefix",
  "lng",
  "lngs",
  "ns",
  "ordinal",
  "postProcess",
  "replace",
  "returnDetails",
  "returnObjects",
];

describe("diagnostic codes", () => {
  test("the spec §15 table is found", () => {
    expect(spec.length).toBeGreaterThanOrEqual(31);
  });

  test("every code in spec §15 has a message in every language", () => {
    const specCodes = spec.map((row) => row.code).sort();
    for (const locale of locales) {
      expect(Object.keys(resources[locale].diagnostics).sort(), locale).toEqual(specCodes);
    }
  });

  test("every code in spec §15 has a params entry", () => {
    expect([...codes].sort()).toEqual(spec.map((row) => row.code).sort());
  });

  test("every severity in spec §15 has a label", () => {
    for (const locale of locales) {
      const labels = resources[locale].ui.diagnostics.severity;
      for (const { code, severity } of spec) {
        expect(labels, `${locale}:${code}`).toHaveProperty(severity);
      }
    }
  });
});

describe("diagnostic params", () => {
  // For whoever reads the params (the command line's JSON, MCP): the text says it in other words.
  const NOT_IN_THE_TEXT: Partial<Record<DiagnosticCode, readonly string[]>> = {
    "C4V-VAL-009": ["months"],
  };

  test.each(codes)("%s interpolates exactly its declared params", (code) => {
    const declared = [...diagnosticParams[code]].sort();
    for (const locale of locales) {
      const enums: Record<string, Record<string, string>> = resources[locale].enums;
      // The label of an enum param may name others.
      const labels = declared.flatMap((name) =>
        Object.hasOwn(diagnosticEnumParams, name)
          ? Object.values(
              enums[diagnosticEnumParams[name as keyof typeof diagnosticEnumParams]] ?? {},
            )
          : [],
      );
      const message = interpolationParams(resources[locale].diagnostics[code]);
      const said = new Set([
        ...message,
        ...labels.flatMap(interpolationParams),
        ...(NOT_IN_THE_TEXT[code] ?? []),
      ]);
      expect(
        message.filter((name) => !(declared as string[]).includes(name)),
        locale,
      ).toEqual([]);
      expect(
        declared.filter((name) => !said.has(name)),
        locale,
      ).toEqual([]);
    }
  });

  test("params are unique per code and avoid i18next option names", () => {
    for (const code of codes) {
      const params = diagnosticParams[code];
      expect(new Set(params).size, code).toBe(params.length);
      for (const param of params) expect(i18nextOptions, `${code}: ${param}`).not.toContain(param);
    }
  });

  test("key params are used, sorted, and never text params", () => {
    // `manualInterfaces` is an optional hint param, rendered by ui:diagnostics.manualHandover.
    const used = new Set<string>([
      ...codes.flatMap((code) => diagnosticParams[code]),
      "manualInterfaces",
    ]);
    for (const param of diagnosticKeyParams) expect(used.has(param), param).toBe(true);
    expect([...diagnosticKeyParams]).toEqual([...new Set(diagnosticKeyParams)].sort());
    const text = [
      "bpmnId",
      "expected",
      "file",
      "folder",
      "found",
      "id",
      "reference",
      "step",
      "suggestion",
    ];
    for (const param of text) expect(diagnosticKeyParams, param).not.toContain(param);
  });

  test("enum params are used, labelled by an enums set, and never key params", () => {
    const used = new Set<string>(codes.flatMap((code) => diagnosticParams[code]));
    for (const [param, set] of Object.entries(diagnosticEnumParams)) {
      expect(used.has(param), param).toBe(true);
      expect(diagnosticKeyParams as readonly string[], param).not.toContain(param);
      for (const locale of locales) {
        expect(Object.keys(resources[locale].enums), `${locale}: ${param}`).toContain(set);
      }
    }
  });

  test("C4V-PR-007 names why the BPMN file cannot be read", () => {
    // `reason` as `packages/bpmn` passes it; the renderer puts in `enums:bpmnParseError.<reason>`.
    const params: DiagnosticParams<"C4V-PR-007"> = {
      process: "process:o2c",
      file: "departments/vertrieb/o2c.bpmn",
      reason: "notBpmn",
    };
    expect(params.reason).toBe("notBpmn");
    expect(diagnosticEnumParams.reason).toBe("bpmnParseError");
    const render = (locale: "de" | "en", reason: "doctype" | "invalid" | "notBpmn"): string =>
      resources[locale].diagnostics["C4V-PR-007"].replace(
        "{{reason}}",
        resources[locale].enums.bpmnParseError[reason],
      );
    expect(render("de", "notBpmn")).toContain(
      "lässt sich nicht lesen: Sie ist XML, aber kein BPMN 2.0. Bis sie korrigiert ist,",
    );
    expect(render("de", "doctype")).toContain(": Sie enthält eine DOCTYPE-Angabe");
    expect(render("de", "invalid")).toContain(": Sie ist kein gültiges XML (");
    expect(render("en", "notBpmn")).toContain(
      "cannot be read: it is XML, but not BPMN 2.0. Until it is fixed,",
    );
    expect(render("en", "doctype")).toContain(": it declares a DOCTYPE");
    expect(render("en", "invalid")).toContain(": it is not valid XML (");
  });

  test("C4V-SYN-001 names what was found and the tokens the parser expected there", () => {
    // As `packages/dsl` (`syntax-errors.ts`) passes them: `expected` is never empty.
    const params: DiagnosticParams<"C4V-SYN-001"> = {
      found: "owner",
      expected: "'site', 'level', '}'",
    };
    const render = (message: string): string =>
      message.replace(/\{\{(found|expected)\}\}/g, (_, name: keyof typeof params) =>
        String(params[name]),
      );
    const de = render(resources.de.diagnostics["C4V-SYN-001"]);
    const en = render(resources.en.diagnostics["C4V-SYN-001"]);
    expect(de).toMatch(/^Syntaxfehler bei „owner“: /);
    expect(de.endsWith(" Erwartet: 'site', 'level', '}'.")).toBe(true);
    expect(en).toMatch(/^Syntax error at “owner”: /);
    expect(en.endsWith(" Expected: 'site', 'level', '}'.")).toBe(true);

    // @ts-expect-error `expected` is required, for an unclosed string or comment too
    const withoutExpected: DiagnosticParams<"C4V-SYN-001"> = { found: '"' };
    expect(withoutExpected.found).toBe('"');
  });

  test("C4V-SYN-003 names the unknown characters and covers umlauts, quotes and “;”", () => {
    // As `packages/dsl` (`syntax-errors.ts`) passes them; `suggestion` is a hint param.
    const params: DiagnosticParams<"C4V-SYN-003"> = { found: "ü", suggestion: "stueckliste" };
    const de = resources.de.diagnostics["C4V-SYN-003"].replace("{{found}}", params.found as string);
    const en = resources.en.diagnostics["C4V-SYN-003"].replace("{{found}}", params.found as string);
    expect(de).toMatch(/^Unbekanntes Zeichen „ü“\. /);
    expect(de).toContain("ae, oe, ue");
    expect(en).toMatch(/^Unknown character “ü”\. /);
    expect(en).toContain("ae, oe, ue");
    // The same text is shown for typographic quotes pasted from Word and for a trailing `;`.
    expect(de).toContain('in geraden Anführungszeichen ("…")');
    expect(de).toContain("kein „;“ am Ende");
    expect(en).toContain('in straight quotes ("…")');
    expect(en).toContain("need no “;” at the end");
    for (const locale of locales) {
      expect(interpolationParams(resources[locale].diagnostics["C4V-SYN-003"])).toEqual(["found"]);
    }
  });

  test.each([
    ["vendor", "vendor_id"],
    ["masterData", "master_data_id"],
  ])("C4V-SYN-004 explains the keyword %s with an ID example derived from it", (found, example) => {
    // As `packages/dsl` (`syntax-errors.ts`) passes them: the keyword found where an ID belongs
    // and the id it proposes instead.
    const params: DiagnosticParams<"C4V-SYN-004"> = { found, example };
    const render = (message: string): string =>
      message
        .replaceAll("{{found}}", params.found as string)
        .replaceAll("{{example}}", params.example as string);
    expect(render(resources.de.diagnostics["C4V-SYN-004"])).toBe(
      `„${found}“ ist ein Schlüsselwort der Sprache und kann hier nicht als ID stehen. Eine andere ID wählen, zum Beispiel „${example}“; als Schlüssel in „properties“ in Anführungszeichen schreiben ("${found}").`,
    );
    expect(render(resources.en.diagnostics["C4V-SYN-004"])).toBe(
      `“${found}” is a keyword of the language and cannot be used as an ID here. Choose another ID, for example “${example}”; as a key in “properties”, write it in quotes ("${found}").`,
    );
  });

  test("C4V-PR-009 names the repeated step or lane by its DSL keyword and id", () => {
    // As `packages/model` (`rules/pr/pr-009.ts`) passes them; the renderer resolves `process`.
    const params: DiagnosticParams<"C4V-PR-009"> = {
      process: "process:p2p",
      kind: "step",
      id: "bestellen",
    };
    expect(diagnosticKeyParams).toContain("process");
    const render = (message: string): string =>
      message
        .replace("{{process}}", "Einkauf")
        .replace("{{kind}}", String(params.kind))
        .replace("{{id}}", String(params.id));
    expect(render(resources.de.diagnostics["C4V-PR-009"])).toContain(
      "Der Prozess „Einkauf“ enthält „step bestellen“ mehrfach. ",
    );
    expect(render(resources.en.diagnostics["C4V-PR-009"])).toContain(
      "The process “Einkauf” has “step bestellen” more than once. ",
    );
  });

  test("the optional `suggestion` is rendered by ui:diagnostics.didYouMean only", () => {
    for (const code of codes) expect(diagnosticParams[code]).not.toContain("suggestion");
    for (const locale of locales) {
      expect(interpolationParams(resources[locale].ui.diagnostics.didYouMean)).toEqual([
        "suggestion",
      ]);
    }
  });

  test("the optional `prefix` of C4V-REF-001 is a hint no message interpolates", () => {
    for (const code of codes) expect(diagnosticParams[code]).not.toContain("prefix");
    for (const locale of locales) {
      for (const code of codes) {
        expect(interpolationParams(resources[locale].diagnostics[code]), code).not.toContain(
          "prefix",
        );
      }
    }
    const dotPath: DiagnosticParams<"C4V-REF-001"> = {
      reference: "erp.fehlt",
      prefix: "element:erp",
    };
    const other: DiagnosticParams<"C4V-REF-002"> = {
      reference: "erp.fehlt",
      kind: "group",
      keyword: "uses",
      expected: ["system"],
      // @ts-expect-error only C4V-REF-001 carries `prefix`
      prefix: "element:erp",
    };
    expect([dotPath, other]).toHaveLength(2);
  });

  test("the optional `named` of C4V-REF-002 is a hint no message interpolates", () => {
    for (const code of codes) expect(diagnosticParams[code]).not.toContain("named");
    expect(diagnosticKeyParams).not.toContain("named");
    for (const locale of locales) {
      for (const code of codes) {
        expect(interpolationParams(resources[locale].diagnostics[code]), code).not.toContain(
          "named",
        );
      }
    }
    const wrongKind: DiagnosticParams<"C4V-REF-002"> = {
      reference: "erp.kopf",
      kind: "group",
      keyword: "uses",
      expected: ["system"],
      named: "data:erp.kopf",
    };
    // A document that describes another department's process (spec 1.6).
    const outOfReach: DiagnosticParams<"C4V-REF-001"> = {
      reference: "versand",
      named: "process:versand",
    };
    const other: DiagnosticParams<"C4V-ID-002"> = {
      id: "Erp",
      // @ts-expect-error only C4V-REF-001 and C4V-REF-002 carry `named`
      named: "element:erp",
    };
    expect([wrongKind, outOfReach, other]).toHaveLength(3);
  });

  test("the optional `manualInterfaces` of C4V-PR-003 is a key param rendered by ui:diagnostics.manualHandover only", () => {
    for (const code of codes) expect(diagnosticParams[code]).not.toContain("manualInterfaces");
    expect(diagnosticKeyParams).toContain("manualInterfaces");
    for (const locale of locales) {
      expect(interpolationParams(resources[locale].ui.diagnostics.manualHandover)).toEqual([
        "manualInterfaces",
      ]);
      // Several interfaces: the plural text over the names, each quoted by manualHandoverName.
      expect(interpolationParams(resources[locale].ui.diagnostics.manualHandoverMany)).toEqual([
        "manualInterfaces",
      ]);
      expect(interpolationParams(resources[locale].ui.diagnostics.manualHandoverName)).toEqual([
        "manualInterface",
      ]);
    }
    expect(resources.de.ui.diagnostics.manualHandover).toBe(
      "Die Übergabe ist als manuelle Schnittstelle „{{manualInterfaces}}“ dokumentiert.",
    );
    expect(resources.en.ui.diagnostics.manualHandover).toBe(
      "The handover is documented as the manual interface “{{manualInterfaces}}”.",
    );

    const documented: DiagnosticParams<"C4V-PR-003"> = {
      process: "process:o2c",
      data: "data:angebot",
      fromStep: "Task_Angebot",
      fromSystem: "element:crm",
      toStep: "Task_Auftrag",
      toSystem: "element:erp",
      manualInterfaces: ["interface:crm_erp_angebot"],
    };
    const elsewhere: DiagnosticParams<"C4V-IF-002"> = {
      interface: "interface:erp_webshop_preise",
      // @ts-expect-error only C4V-PR-003 carries `manualInterfaces`
      manualInterfaces: ["interface:erp_webshop_preise"],
    };
    expect([documented, elsewhere]).toHaveLength(2);
  });

  test("types: codes match the messages, params match the map", () => {
    expectTypeOf<keyof LocaleResources["diagnostics"]>().toEqualTypeOf<DiagnosticCode>();

    const medienbruch: DiagnosticParams<"C4V-PR-003"> = {
      process: "process:o2c",
      data: "data:angebot",
      fromStep: "Task_Angebot",
      fromSystem: "element:crm",
      toStep: "Task_Auftrag",
      toSystem: "element:erp",
    };
    const conflict: DiagnosticParams<"C4V-MD-002"> = {
      data: "data:material.dispo",
      systems: ["element:erp", "element:plm"],
    };
    const unknown: DiagnosticParams<"C4V-REF-001"> = {
      reference: "lieferantt",
      suggestion: "lieferant",
    };
    // @ts-expect-error `consumer` is required
    const incomplete: DiagnosticParams<"C4V-MD-003"> = { data: "data:kunde" };
    expect([medienbruch, conflict, unknown, incomplete]).toHaveLength(4);
  });
});
