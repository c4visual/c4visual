// „No hard-coded strings“: every text of the resources in marks, and what a page shows outside of them.
import { type LocaleResources, resources } from "@c4visual/i18n";
import { diagnosticHelp } from "@c4visual/i18n/diagnostic-help";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

/** German with every string of the pages and of the enums in marks. */
export function markedI18n() {
  const marked = {
    ...resources.de,
    ui: mark(resources.de.ui) as LocaleResources["ui"],
    enums: mark(resources.de.enums) as LocaleResources["enums"],
  };
  const i18n = createInstance();
  i18n.use(initReactI18next);
  void i18n.init({
    resources: { de: marked },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

/** `text` without its marked parts, also where one stands in another. */
function outside(text: string): string {
  const rest = text.replace(/⟦[^⟦⟧]*⟧/g, "");
  return rest === text ? text : outside(rest);
}

/** The words below `root` that are neither marked nor `known` data, attributes a reader gets included. */
export function unmarkedTexts(root: HTMLElement, known: readonly string[]): string[] {
  const texts: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    texts.push(node.textContent ?? "");
  }
  for (const attribute of ["aria-label", "title", "placeholder", "alt", "label"]) {
    for (const element of root.querySelectorAll(`[${attribute}]`)) {
      texts.push(element.getAttribute(attribute) ?? "");
    }
  }
  return texts
    .flatMap((text) => outside(text).split(/ [·–](?= |$)/))
    .map((text) => text.trim())
    .filter((text) => /\p{L}/u.test(text) && !known.includes(text));
}

/** The German names of the diagnostic codes: texts of `@c4visual/i18n` that are no resource, so nothing marks them. */
export const CODE_NAMES: ReadonlySet<string> = new Set(
  // Also the two pieces of the button: its last word stands with the question mark.
  Object.values(diagnosticHelp.de).flatMap(({ name }) => {
    const lastWord = name.lastIndexOf(" ") + 1;
    return [name, name.slice(0, lastWord).trim(), name.slice(lastWord)];
  }),
);
