import {
  getResources,
  isLocale,
  type LocaleResources,
  locales,
  namespaces,
  type ResourceKey,
  resources,
} from "@c4visual/i18n";
import { editorPreviewTitles } from "@c4visual/i18n/editor-preview-titles";
import { describe, expect, expectTypeOf, test } from "vitest";
import { interpolationParams, leaves, objects, withoutPlaceholders } from "./helpers";

/** The JSON files on disk, independent of what `src/index.ts` wires up. */
const files = import.meta.glob<unknown>("../src/locales/*/*.json", {
  eager: true,
  import: "default",
});

function file(locale: string, namespace: string): unknown {
  return files[`../src/locales/${locale}/${namespace}.json`];
}

function keys(tree: unknown): string[] {
  return leaves(tree)
    .map(([path]) => path)
    .sort();
}

// Unicode word boundaries: ASCII \b would treat letters such as ä as separators.
const INFORMAL_GERMAN_ADDRESS =
  /(?<![\p{L}\p{N}_])(?:du|dein[\p{L}\p{N}_]*|dir|dich)(?![\p{L}\p{N}_])/iu;

describe("resource files", () => {
  test("exactly one file per locale and namespace, and the explanations of the codes", () => {
    const expected = locales.flatMap((locale) =>
      [...namespaces, "diagnostic-help"].map((name) => `../src/locales/${locale}/${name}.json`),
    );
    expect(Object.keys(files).sort()).toEqual(expected.sort());
  });

  test("German UI copy consistently uses formal address", () => {
    for (const namespace of [...namespaces, "diagnostic-help"]) {
      for (const [path, value] of leaves(file("de", namespace))) {
        expect(String(value), `de:${namespace}:${path}`).not.toMatch(INFORMAL_GERMAN_ADDRESS);
      }
    }
  });

  test("the address guard recognizes whole pronouns across Unicode punctuation", () => {
    for (const text of ["Du", "deine Antwort", "DEINEN Text", "für dich", "bei dir", "„du“"]) {
      expect(text).toMatch(INFORMAL_GERMAN_ADDRESS);
    }
    for (const text of ["Ihre Antwort", "Produkt", "Dichtung", "direkt", "äduß"]) {
      expect(text).not.toMatch(INFORMAL_GERMAN_ADDRESS);
    }
  });

  test.each(namespaces)("%s: every key exists in both languages", (namespace) => {
    const [reference, ...others] = locales.map((locale) => keys(file(locale, namespace)));
    expect(reference?.length).toBeGreaterThan(0);
    for (const other of others) expect(other).toEqual(reference);
  });

  test.each(namespaces)("%s: every value is a non-empty string", (namespace) => {
    for (const locale of locales) {
      for (const [path, value] of leaves(file(locale, namespace))) {
        expect(typeof value === "string" && value.trim() !== "", `${locale}:${path}`).toBe(true);
      }
    }
  });

  test.each(namespaces)("%s: both languages interpolate the same params", (namespace) => {
    const [reference, ...others] = locales.map(
      (locale) => new Map(leaves(file(locale, namespace)).map(([path, value]) => [path, value])),
    );
    for (const [path, text] of reference ?? []) {
      for (const other of others) {
        expect(interpolationParams(String(other.get(path))), path).toEqual(
          interpolationParams(String(text)),
        );
      }
    }
  });

  test.each(namespaces)("%s: placeholders are well-formed `{{name}}`", (namespace) => {
    for (const locale of locales) {
      for (const [path, value] of leaves(file(locale, namespace))) {
        const text = String(value);
        expect(withoutPlaceholders(text), `${locale}:${path}`).not.toMatch(/[{}]/);
        for (const param of interpolationParams(text)) {
          expect(param, `${locale}:${path}`).toMatch(/^[a-z][A-Za-z0-9]*$/);
        }
      }
    }
  });

  test("ui: a nested `$t(<key>)` names another text of the same language", () => {
    let nestings = 0;
    for (const locale of locales) {
      const texts = new Map(leaves(file(locale, "ui")));
      for (const [path, value] of texts) {
        for (const match of String(value).matchAll(/\$t\(([^)]*)\)/g)) {
          const nested = match[1] ?? "";
          expect(typeof texts.get(nested), `${locale}:${path} → ${nested}`).toBe("string");
          expect(nested, `${locale}:${path}`).not.toBe(path);
          nestings++;
        }
      }
    }
    expect(nestings).toBeGreaterThan(0);
  });

  test.each(namespaces)("%s: keys are sorted at every level", (namespace) => {
    for (const locale of locales) {
      for (const [path, node] of objects(file(locale, namespace))) {
        const names = Object.keys(node);
        expect(names, `${locale}:${path || "(root)"}`).toEqual([...names].sort());
      }
    }
  });
});

describe("loader API", () => {
  test("resources expose every file under its locale and namespace", () => {
    for (const locale of locales) {
      for (const namespace of namespaces) {
        expect(resources[locale][namespace]).toEqual(file(locale, namespace));
        expect(getResources(locale, namespace)).toEqual(file(locale, namespace));
      }
    }
  });

  test("the small preview-title export preserves both locale resource values", () => {
    expect(Object.keys(editorPreviewTitles).sort()).toEqual([...locales].sort());
    for (const locale of locales) {
      expect(editorPreviewTitles[locale]).toBe(getResources(locale, "ui").editor.preview.title);
    }
  });

  test("getResources is typed by namespace", () => {
    expect(getResources("de", "ui").nav.masterData).toBe("Stammdaten");
    expect(getResources("en", "glossary").model.masterData.term).toBe("Master data");
    expectTypeOf(getResources("en", "enums")).toEqualTypeOf<LocaleResources["enums"]>();
  });

  test("isLocale narrows supported locales only", () => {
    expect(locales.filter(isLocale)).toEqual(["de", "en"]);
    expect(["fr", "DE", "de-AT", ""].some(isLocale)).toBe(false);
  });

  test("ResourceKey lists the dotted paths of a namespace", () => {
    expectTypeOf<"nav.landscape">().toExtend<ResourceKey<"ui">>();
    expectTypeOf<"audience.keyUser.subtitle">().toExtend<ResourceKey<"ui">>();
    expectTypeOf<"model.leadingSystem.term">().toExtend<ResourceKey<"glossary">>();
    expectTypeOf<"nav">().not.toExtend<ResourceKey<"ui">>();
  });
});
