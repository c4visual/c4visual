// German and English for the bpmn-js Modeler (plan key diagram-ui-bpmn-modeler-i18n).
// The scan reads bpmn-js, diagram-js and diagram-js-direct-editing from disk and finds every
// text they pass to their `translate` service; each needs a key in MODELER_TEMPLATES and both
// texts in ui.json. A language switch creates a new Modeler that keeps the drawing.
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import type { BpmnModelerChange, BpmnModelerHandle } from "@c4visual/diagram-ui";
import { type Locale, locales, resources } from "@c4visual/i18n";
import { act, fireEvent } from "@testing-library/react";
import type Modeler from "bpmn-js/lib/Modeler";
import { createRef } from "react";
import { describe, expect, test, vi } from "vitest";
import { MODELER_TEMPLATES, modelerTranslate } from "../src/bpmn/modeler-translate";
import { orderToCashXml, renderBpmnModeler } from "./bpmn-test-utils";
import { createI18n, translator } from "./i18n";

const require = createRequire(import.meta.url);
const bpmnJs = dirname(require.resolve("bpmn-js/package.json"));
const fromBpmnJs = createRequire(join(bpmnJs, "package.json"));
/** The libraries whose texts the Modeler shows, by package name. */
const LIBRARIES: Readonly<Record<string, string>> = {
  "bpmn-js": bpmnJs,
  "diagram-js": dirname(fromBpmnJs.resolve("diagram-js/package.json")),
  "diagram-js-direct-editing": dirname(
    fromBpmnJs.resolve("diagram-js-direct-editing/package.json"),
  ),
};

interface SourceFile {
  /** `<package>/lib/…`, with `/`. */
  readonly file: string;
  /** The code without comments (bpmn-js documents `translate('HELLO {you}')` in one). */
  readonly code: string;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return entry.name.endsWith(".js") ? [path] : [];
  });
}

const SOURCES: readonly SourceFile[] = Object.entries(LIBRARIES).flatMap(([name, root]) =>
  walk(join(root, "lib")).map((path) => ({
    file: `${name}/${relative(root, path).replaceAll("\\", "/")}`,
    code: readFileSync(path, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, ""),
  })),
);

function source(file: string): string {
  const found = SOURCES.find((entry) => entry.file === file);
  if (found === undefined) throw new Error(`${file} not found`);
  return found.code;
}

/** The string literal `text` is, or `undefined` for any other expression. */
function literal(text: string): string | undefined {
  const match = /^(['"])((?:\\.|(?!\1).)*)\1$/s.exec(text.trim());
  return match?.[2]?.replace(/\\(.)/g, "$1");
}

/** All string literals in `code` matched by `pattern`'s group 2 (group 1 is the quote). */
function literals(code: string, pattern: RegExp): string[] {
  return [...code.matchAll(pattern)].map((match) => match[2] ?? "");
}

/** The first argument of the call whose `(` is at `open`, as written. */
function firstArgument(code: string, open: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let index = open + 1; index < code.length; index++) {
    const char = code[index];
    if (quote !== null) {
      if (char === "\\") index++;
      else if (char === quote) quote = null;
    } else if (char === "'" || char === '"' || char === "`") quote = char;
    else if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === ")" || char === "]" || char === "}") {
      if (depth === 0) return code.slice(open + 1, index).trim();
      depth--;
    } else if (char === "," && depth === 0) return code.slice(open + 1, index).trim();
  }
  throw new Error("unterminated call");
}

/**
 * The calls that pass something other than a literal to `translate`, by `<file>: <argument>`,
 * and the templates each can pass. A new one fails the scan until it is listed here.
 */
const DYNAMIC_CALLS: Readonly<Record<string, () => readonly string[]>> = {
  // Replace menu entries: the labels of the popup entries and replace options.
  "bpmn-js/lib/features/popup-menu/ReplaceMenuProvider.js: label": () => {
    const options = source("bpmn-js/lib/features/replace/ReplaceOptions.js");
    const LABEL = /\blabel:\s*(['"])((?:\\.|(?!\1).)*)\1/g;
    // The collapsed pool's label getter: a text, plus a suffix when the pool has content.
    const [base = ""] = literals(options, /\bvar label = (['"])((?:\\.|(?!\1).)*)\1/g);
    const suffixes = literals(options, /\blabel \+= (['"])((?:\\.|(?!\1).)*)\1/g);
    return [
      ...literals(source("bpmn-js/lib/features/popup-menu/PopupEntries.js"), LABEL),
      ...literals(options, LABEL),
      base,
      ...suffixes.map((suffix) => base + suffix),
    ];
  },
  // Modeling feedback (a tooltip when a drop is not allowed).
  "bpmn-js/lib/features/modeling-feedback/ModelingFeedback.js: COLLAB_ERR_MSG": () =>
    literals(
      source("bpmn-js/lib/features/modeling-feedback/ModelingFeedback.js"),
      /\bvar COLLAB_ERR_MSG = (['"])((?:\\.|(?!\1).)*)\1/g,
    ),
  "bpmn-js/lib/features/modeling-feedback/ModelingFeedback.js: DATA_OBJECT_ERR_MSG": () =>
    literals(
      source("bpmn-js/lib/features/modeling-feedback/ModelingFeedback.js"),
      /\bvar DATA_OBJECT_ERR_MSG = (['"])((?:\\.|(?!\1).)*)\1/g,
    ),
  // The align menu: one entry per alignment.
  "bpmn-js/lib/features/align-elements/AlignElementsMenuProvider.js: 'Align elements ' + alignment":
    () => {
      const code = source("bpmn-js/lib/features/align-elements/AlignElementsMenuProvider.js");
      const options = /ALIGNMENT_OPTIONS = \[([^\]]*)\]/.exec(code)?.[1] ?? "";
      return literals(options, /(['"])((?:\\.|(?!\1).)*)\1/g).map(
        (alignment) => `Align elements ${alignment}`,
      );
    },
};

/**
 * Calls of the translate service: `translate(…)`, `_translate(…)` and `this._translate(…)`; not
 * definitions, strings (`'translate(6, 6)'`) or matrix methods (`matrix.translate(…)`).
 */
const CALL = /(?<![\w$.'"`])(?<!function\s+)(_?translate)\s*\(|\.(_translate)\s*\(/g;
/** Files where a bare `translate(` is tiny-svg's or diagram-js's SVG transform helper. */
const SVG_TRANSLATE =
  /import\s*\{[^}]*\btranslate\b[^}]*\}\s*from\s*['"][^'"]*(SvgTransformUtil|tiny-svg)/;

function scan() {
  const templates = new Set<string>();
  const dynamic = new Set<string>();
  for (const { file, code } of SOURCES) {
    if (file === "diagram-js/lib/i18n/translate/translate.js") continue;
    const svg = SVG_TRANSLATE.test(code);
    for (const match of code.matchAll(CALL)) {
      if (svg && match[1] === "translate") continue;
      const argument = firstArgument(code, (match.index ?? 0) + match[0].length - 1);
      const template = literal(argument);
      if (template === undefined) dynamic.add(`${file}: ${argument}`);
      else templates.add(template);
    }
  }
  for (const call of dynamic) {
    for (const template of DYNAMIC_CALLS[call]?.() ?? []) templates.add(template);
  }
  return { templates, dynamic };
}

const scanned = scan();
const KEYS: Readonly<Record<string, string>> = MODELER_TEMPLATES;

/** The text of `bpmn.modeler.<key>` in `locale`, if there is one. */
function text(locale: Locale, key: string): unknown {
  return `bpmn.modeler.${key}`
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        typeof node === "object" && node !== null
          ? (node as Record<string, unknown>)[part]
          : undefined,
      resources[locale].ui,
    );
}

function leafKeys(node: unknown, prefix = ""): string[] {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.entries(node).flatMap(([key, value]) =>
    leafKeys(value, prefix === "" ? key : `${prefix}.${key}`),
  );
}

const names = (texts: string, pattern: RegExp) =>
  [...texts.matchAll(pattern)].map((match) => match[1]).sort();

describe("the templates of bpmn-js and diagram-js", () => {
  test("the scan finds the palette, context pad and replace menu texts", () => {
    expect(scanned.templates.size).toBeGreaterThan(100);
    for (const template of ["Create task", "Append gateway", "Change element", "User task"]) {
      expect(scanned.templates).toContain(template);
    }
    // The calls without a literal are the ones DYNAMIC_CALLS reads, and each still exists.
    expect([...scanned.dynamic].sort()).toEqual(Object.keys(DYNAMIC_CALLS).sort());
    for (const read of Object.values(DYNAMIC_CALLS)) expect(read().length).toBeGreaterThan(0);
  });

  test("the scan reads a literal, skips SVG transforms and reports any other argument", () => {
    expect(literal(`'Open {element}'`)).toBe("Open {element}");
    expect(literal(`"it\\'s"`)).toBe("it's");
    expect(literal(`'Align elements ' + alignment`)).toBeUndefined();
    const code = `title: this._translate('Delete', { a: 1 }), x = translate(label);
      transform: 'translate(6, 6)'; matrix.translate(1, 2); function translate(template) {}`;
    const calls = [...code.matchAll(CALL)].map((match) =>
      firstArgument(code, (match.index ?? 0) + match[0].length - 1),
    );
    expect(calls).toEqual(["'Delete'", "label"]);
    expect(SVG_TRANSLATE.test(`import { translate } from '../../util/SvgTransformUtil';`)).toBe(
      true,
    );
  });

  test("every template has a key in MODELER_TEMPLATES, and every key a template", () => {
    const missing = [...scanned.templates].filter((template) => KEYS[template] === undefined);
    const stale = Object.keys(KEYS).filter((template) => !scanned.templates.has(template));
    expect(missing).toEqual([]);
    expect(stale).toEqual([]);
  });

  test.each(locales)("every key has a %s text with the template's placeholders", (locale) => {
    for (const [template, key] of Object.entries(KEYS)) {
      const value = text(locale, key);
      expect(typeof value === "string" && value.trim() !== "", `${locale}: ${key}`).toBe(true);
      expect(names(String(value), /\{\{(\w+)\}\}/g), key).toEqual(names(template, /\{(\w+)\}/g));
    }
  });

  test.each(locales)("bpmn.modeler (%s) holds exactly the keys of MODELER_TEMPLATES", (locale) => {
    const modeler = (resources[locale].ui.bpmn as Record<string, unknown>).modeler;
    expect(leafKeys(modeler).sort()).toEqual([...new Set(Object.values(KEYS))].sort());
  });
});

describe("modelerTranslate", () => {
  const de = createI18n("de");
  const t = translator(de);
  const translate = modelerTranslate(t);

  test("returns the text of the template's key, with the replacements unescaped", () => {
    expect(translate("Create task")).toBe(t("bpmn.modeler.create.task"));
    expect(translate("Open {element}", { element: "<Versand>" })).toBe(
      t("bpmn.modeler.action.open", { element: "<Versand>" }),
    );
    expect(translate("Open {element}", { element: "<Versand>" })).toContain("<Versand>");
  });

  test("keeps the English of a template it does not know, as diagram-js does", () => {
    expect(translate("Hello {you}", { you: "Ada" })).toBe("Hello Ada");
    expect(translate("Hello {you}")).toBe("Hello {you}");
  });
});

/** The Modeler services these tests use. */
interface Shape {
  readonly id: string;
  readonly businessObject: { readonly name?: string };
}
interface Services {
  elementRegistry: { get(id: string): Shape | undefined };
  modeling: {
    createShape(shape: { type: string }, position: { x: number; y: number }, parent: Shape): Shape;
    updateLabel(element: Shape, text: string): void;
  };
  commandStack: { canUndo(): boolean };
  selection: { get(): Shape[] };
}

function service<K extends keyof Services>(modeler: Modeler, name: K): Services[K] {
  return modeler.get<Services[K]>(name);
}

function shape(modeler: Modeler, id: string): Shape {
  const element = service(modeler, "elementRegistry").get(id);
  if (element === undefined) throw new Error(`no element ${id}`);
  return element;
}

/** Every Modeler text of `locale`. */
function texts(locale: Locale): Set<string> {
  return new Set(Object.values(KEYS).map((key) => String(text(locale, key))));
}

/** The texts of the palette's entries (`aria-label`) or the context pad's (`title`). */
function titles(container: HTMLElement, selector: ".djs-palette" | ".djs-context-pad") {
  const attribute = selector === ".djs-palette" ? "aria-label" : "title";
  return [...container.querySelectorAll(`${selector} .entry[${attribute}]`)].map(
    (entry) => entry.getAttribute(attribute) ?? "",
  );
}

describe("BpmnModelerView in German and English", () => {
  test("the palette, the context pad and the replace menu speak the app's language", async () => {
    const { container } = await renderBpmnModeler({
      xml: orderToCashXml,
      selection: "Task_Auftrag",
    });
    const german = texts("de");
    const t = translator(createI18n("de"));
    expect(titles(container, ".djs-palette")).toContain(t("bpmn.modeler.create.task"));
    expect(titles(container, ".djs-context-pad")).toContain(t("bpmn.modeler.append.gateway"));
    for (const title of [
      ...titles(container, ".djs-palette"),
      ...titles(container, ".djs-context-pad"),
    ]) {
      expect(german, title).toContain(title);
    }

    // bpmn-js 18's context pad positions the menu with diagram-js's deprecated getPad (a warning).
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const wrench = container.querySelector<HTMLElement>('.djs-context-pad [data-action="replace"]');
    await act(async () => fireEvent.click(wrench as HTMLElement));
    const popup = document.querySelector<HTMLElement>(".djs-popup");
    expect(popup?.querySelector(".djs-popup-title")?.textContent).toBe(
      t("bpmn.modeler.action.changeElement"),
    );
    const labels = [...(popup?.querySelectorAll(".djs-popup-body .entry") ?? [])].map(
      (entry) => entry.textContent?.trim() ?? "",
    );
    expect(labels).toContain(t("bpmn.modeler.element.serviceTask"));
    for (const label of labels) expect(german, label).toContain(label);
    const toggles = [...(popup?.querySelectorAll(".djs-popup-header .entry[title]") ?? [])].map(
      (entry) => entry.getAttribute("title") ?? "",
    );
    expect(toggles).toContain(t("bpmn.modeler.marker.loop"));
    for (const toggle of toggles) expect(german, toggle).toContain(toggle);
  });

  test("a language switch creates a new Modeler that keeps the drawing, not the undo history", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const onChange = vi.fn<(change: BpmnModelerChange) => void>();
    const rendered = await renderBpmnModeler({ xml: orderToCashXml, ref, onChange });
    const { container, modeler } = rendered;
    let added: Shape | undefined;
    await act(async () => {
      const modeling = service(modeler, "modeling");
      added = modeling.createShape(
        { type: "bpmn:Task" },
        { x: 900, y: 330 },
        shape(modeler, "Lane_Versand"),
      );
      modeling.updateLabel(shape(modeler, "Task_Versand"), "Versand buchen");
    });
    const addedId = added?.id ?? "";
    expect(onChange.mock.lastCall?.[0].dirty).toBe(true);
    const save = vi.spyOn(modeler, "saveXML");

    const english = await rendered.switchLanguage("en");
    expect(english).not.toBe(modeler);
    expect(save).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll(".djs-container")).toHaveLength(1);
    const en = translator(createI18n("en"));
    expect(titles(container, ".djs-palette")).toContain(en("bpmn.modeler.create.task"));
    for (const title of titles(container, ".djs-palette")) expect(texts("en")).toContain(title);

    // The drawing with its unsaved changes; the undo history stayed with the old Modeler, so
    // the change stays dirty.
    expect(shape(english, addedId)).toBeTruthy();
    expect(shape(english, "Task_Versand").businessObject.name).toBe("Versand buchen");
    expect(service(english, "commandStack").canUndo()).toBe(false);
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ dirty: true });
    expect(onChange.mock.lastCall?.[0].flowNodeIds).toContain(addedId);
    let saved = "";
    await act(async () => {
      saved = (await ref.current?.saveXML()) ?? "";
    });
    expect(saved).toContain(`id="${addedId}"`);
    expect(saved).toContain('name="Versand buchen"');

    // The saved XML coming back is a new import: the drawing is clean again.
    await rendered.rerender({ xml: saved, ref, onChange });
    expect(onChange.mock.lastCall?.[0].dirty).toBe(false);
  });

  test("without unsaved changes the new Modeler imports the xml prop; the selection stays", async () => {
    const onChange = vi.fn<(change: BpmnModelerChange) => void>();
    const onSelect = vi.fn();
    const rendered = await renderBpmnModeler({ xml: orderToCashXml, onChange, onSelect });
    await act(async () => {
      rendered.modeler
        .get<{ select(element: Shape): void }>("selection")
        .select(shape(rendered.modeler, "Task_Auftrag"));
    });
    expect(onSelect).toHaveBeenLastCalledWith("Task_Auftrag");
    const save = vi.spyOn(rendered.modeler, "saveXML");

    const english = await rendered.switchLanguage("en");
    expect(save).not.toHaveBeenCalled();
    expect(rendered.lastImported()).toBe(orderToCashXml);
    expect(onChange.mock.lastCall?.[0].dirty).toBe(false);
    expect(
      service(english, "selection")
        .get()
        .map(({ id }) => id),
    ).toEqual(["Task_Auftrag"]);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  test("unmounting destroys the Modeler without serialising the drawing", async () => {
    const rendered = await renderBpmnModeler({ xml: orderToCashXml });
    const save = vi.spyOn(rendered.modeler, "saveXML");
    const destroy = vi.spyOn(rendered.modeler, "destroy");
    rendered.unmount();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
  });
});
