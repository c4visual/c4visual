/** The three beginnings of a text (#568): headings only, as the Word templates and the guide „Eine Anweisung schreiben“. */
import type { TFunction } from "i18next";
import type { Block, Inline } from "../documents/markdown-tree";

export const TEMPLATES = ["instruction", "test", "error"] as const;
export type TemplateName = (typeof TEMPLATES)[number];

const text = (value: string): Inline[] => (value === "" ? [] : [{ kind: "text", text: value }]);

/** The table of a test case, with empty rows to fill in. */
export function stepsTable(t: TFunction, rows = 3): Block {
  return {
    kind: "table",
    align: [null, null],
    head: [text(t("documents.write.template.step")), text(t("documents.write.template.expected"))],
    rows: Array.from({ length: rows }, () => [[], []]),
  };
}

const HEADINGS = {
  instruction: ["purpose", "before", "steps", "trouble"],
  test: ["initial", "data", "steps"],
  error: ["message", "cause", "help"],
} as const;

export function templateTree(name: TemplateName, t: TFunction): Block[] {
  return HEADINGS[name].flatMap((heading): Block[] => [
    { kind: "heading", level: 2, children: text(t(`documents.write.template.${heading}`)) },
    name === "test" && heading === "steps" ? stepsTable(t) : { kind: "paragraph", children: [] },
  ]);
}
