// The pages a search runs over: the invented material, and real documentation beside it (the "haystack", a
// folder outside the repository). A page is a title and Markdown; passages are cut from it as #665 describes:
// along headings, a long part at its paragraphs, with the path of headings repeated.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readSlides } from "./read-slides.ts";

export interface Page {
  /** As in questions.json: the file below knowledge-material, `#` with page, slide or table. */
  readonly id: string;
  readonly title: string;
  readonly markdown: string;
  readonly layer: "documentation" | "dictionary";
}

export interface Passage {
  /** The number of its page. */
  readonly page: number;
  /** The title of the page and the headings above the passage. */
  readonly name: string;
  readonly text: string;
}

/** A number that looks random but is always the same, so that a smaller haystack is a fair part of the large one. */
export const spread = (text: string) => {
  let hash = 2166136261;
  for (const character of text) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return hash >>> 0;
};

/**
 * Whether a page belongs to a search inside one system: our pages of the system, among the real pages of one product.
 * For the ERP that is Business Central (about 9,000 pages), for the MES and the CRM Odoo, which also has German pages.
 */
export function insideSystem(system: "erp" | "mes" | "crm", id: string): boolean {
  if (id.startsWith("haystack/"))
    return system === "erp"
      ? id.startsWith("haystack/dynamics365smb")
      : id.startsWith("haystack/documentation/");
  return systemOf(id) === system;
}

export function systemOf(id: string): "erp" | "mes" | "crm" {
  if (id.startsWith("mes-")) return "mes";
  return id.startsWith("crm-") || id.startsWith("names/crm/") ? "crm" : "erp";
}

const MATERIAL = fileURLToPath(new URL("../", import.meta.url));

const given = process.argv.find((one) => one.startsWith("--questions="))?.slice(12);
/**
 * The questions; with `--fresh` the 40 that were written after the ways of joining had been chosen, with
 * `--questions=<file>` any other list in the same form.
 */
export const QUESTIONS =
  given ??
  path.join(
    MATERIAL,
    "questions",
    process.argv.includes("--fresh") ? "fresh-questions.json" : "questions.json",
  );
/** What the vectors of these questions are called. */
export const QUESTIONS_NAME =
  given === undefined
    ? process.argv.includes("--fresh")
      ? "fresh"
      : "questions"
    : path.basename(given, ".json");
const filesIn = (folder: string, ending: RegExp) =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => ending.test(name) && !name.includes("node_modules"))
    .map((name) => name.replaceAll("\\", "/"))
    .sort();

const titleOf = (markdown: string, otherwise: string) =>
  /^#+ +(.+)$/m.exec(markdown)?.[1]?.replace(/[`*]/g, "").trim() ?? otherwise;

/** Tables of an INFORMATION_SCHEMA export, one page each. */
export function dictionaryPages(file: string, prefix: string): Page[] {
  const tables = new Map<string, string[]>();
  for (const line of readFileSync(file, "utf8").split("\n").slice(1)) {
    if (line === "") continue;
    const cells = [...line.matchAll(/(?:^|,)(?:"([^"]*)"|([^,]*))/g)].map(
      (one) => one[1] ?? one[2] ?? "",
    );
    const [, , table = "", column = "", , type = "", , , text = ""] = cells;
    const rows = tables.get(table) ?? [];
    rows.push(`| ${column} | ${type} | ${text} |`);
    tables.set(table, rows);
  }
  return [...tables].map(([table, rows]) => ({
    id: `${prefix}#${table}`,
    title: table,
    markdown: `# ${table}\n\n${rows.join("\n")}`,
    layer: "dictionary",
  }));
}

/** `read`: the folder run-readers.mjs wrote, with the Markdown of the manuals. */
export function materialPages(read: string): Page[] {
  const pages: Page[] = [];
  for (const folder of ["erp-wiki", "names"])
    for (const name of filesIn(path.join(MATERIAL, folder), /\.md$/)) {
      const markdown = readFileSync(path.join(MATERIAL, folder, name), "utf8");
      pages.push({
        id: `${folder}/${name}`,
        title: titleOf(markdown, name),
        markdown,
        layer: "documentation",
      });
    }
  for (const locale of ["de", "en"]) {
    const file = `mes-manual-${locale}.pdf`;
    // A page without a heading of its own goes on under the one before.
    let chapter = "MES";
    for (const [index, markdown] of readFileSync(path.join(read, `${file}.unpdf.md`), "utf8")
      .split("\n\n---\n\n")
      .entries()) {
      chapter = titleOf(markdown, chapter);
      pages.push({
        id: `mes-manual/${file}#${index + 1}`,
        title: chapter,
        markdown,
        layer: "documentation",
      });
    }
  }
  for (const file of ["crm-grundlagen-de.pptx", "crm-administration-en.pptx"])
    for (const slide of readSlides(
      new Uint8Array(readFileSync(path.join(MATERIAL, "crm-slides", file))),
    ))
      pages.push({
        id: `crm-slides/${file}#${slide.number}`,
        title: slide.title,
        markdown: `${slide.markdown}\n\n${slide.notes}`,
        layer: "documentation",
      });
  return [
    ...pages,
    ...dictionaryPages(
      path.join(MATERIAL, "erp-dictionary/erp-dictionary.csv"),
      "erp-dictionary/erp-dictionary.csv",
    ),
  ];
}

/** reStructuredText as far as a search needs it: headings, text, no directives. */
function fromRst(text: string): string {
  const lines = text.split("\n");
  const marks: string[] = [];
  const out: string[] = [];
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at] ?? "";
    const next = lines[at + 1] ?? "";
    if (
      /^([=\-~^"'*+#])\1{2,}\s*$/.test(next) &&
      line.trim() !== "" &&
      next.trim().length >= line.trim().length
    ) {
      const mark = next[0] ?? "=";
      if (!marks.includes(mark)) marks.push(mark);
      out.push("", `${"#".repeat(Math.min(marks.indexOf(mark) + 1, 6))} ${line.trim()}`, "");
      at++;
    } else if (!/^([=\-~^"'*+#])\1{2,}\s*$/.test(line) && !/^\s*(?:\.\. |:[\w-]+:)/.test(line))
      out.push(line.replace(/:[\w-]+:`([^`<]*?)(?:\s*<[^`>]*>)?`/g, "$1").trim());
  }
  return out.join("\n");
}

/** The German texts of a gettext file by the page they belong to; one file holds all pages of an application. */
function fromPo(text: string): Map<string, string> {
  const pages = new Map<string, string[]>();
  for (const entry of text.split(/\n{2,}/).slice(1)) {
    const page = /^#: (?:\.\.\/)*(\S+?):\d+/m.exec(entry)?.[1];
    const value = /^msgstr ((?:"(?:\\.|[^"\\])*"\s*)+)/m.exec(entry)?.[1];
    if (page === undefined || value === undefined) continue;
    const line = value
      .split("\n")
      .map((part) => part.trim().replace(/^"|"$/g, ""))
      .join("")
      .replace(/\\n/g, " ")
      .replace(/\\(.)/g, "$1")
      .replace(/:[\w-]+:`([^`<]*?)(?:\s*<[^`>]*>)?`/g, "$1");
    if (line === "") continue;
    const lines = pages.get(page) ?? [];
    lines.push(lines.length === 0 ? `# ${line}` : line);
    pages.set(page, lines);
  }
  return new Map([...pages].map(([page, lines]) => [page, lines.join("\n\n")]));
}

/** Without `<!-- … -->`; one that is never closed is text. */
function withoutComments(text: string): string {
  let kept = "";
  let at = 0;
  for (;;) {
    const start = text.indexOf("<!--", at);
    const end = start < 0 ? -1 : text.indexOf("-->", start + 4);
    if (end < 0) return kept + text.slice(at);
    kept += text.slice(at, start);
    at = end + 3;
  }
}

/** The real pages, in an order that depends on nothing but their names. */
export function haystackPages(folder: string): Page[] {
  return filesIn(folder, /\.(?:md|rst|po)$/)
    .filter((name) => !/LICENSE|README|CONTRIBUTING|SECURITY/i.test(name))
    .flatMap((name): Page[] => {
      const text = readFileSync(path.join(folder, name), "utf8").replaceAll("\r\n", "\n");
      const texts = name.endsWith(".po")
        ? fromPo(text)
        : new Map([
            [
              "",
              name.endsWith(".rst")
                ? fromRst(text)
                : withoutComments(text.replace(/^---\n[\s\S]*?\n---\n/, "")),
            ],
          ]);
      return [...texts].flatMap(([part, markdown]) =>
        markdown.trim().length < 80
          ? []
          : [
              {
                id: `haystack/${name}${part === "" ? "" : `#${part}`}`,
                title: titleOf(markdown, name),
                markdown,
                layer: "documentation" as const,
              },
            ],
      );
    });
}

const LONGEST = 1400;
/** With `--long` a section goes on in the passage before it while that has less than this, about 200 tokens (#658: worse). */
const LEAST = process.argv.includes("--long") ? 800 : 0;

/** A new passage at every heading; long sections are cut at paragraphs, lines and sentences. */
export function passagesOf(page: Page, number: number, least = LEAST): Passage[] {
  const passages: Passage[] = [];
  let path: string[] = [];
  let held: string[] = [];
  let size = 0;
  let name = page.title;
  const flush = () => {
    const text = held.join("\n\n").trim();
    const last = passages.at(-1);
    // A short rest of the page belongs to the passage before it.
    if (last !== undefined && text.length < least / 2) last.text += `\n\n${text}`;
    else if (text !== "") passages.push({ page: number, name, text });
    held = [];
    size = 0;
  };
  let head = "";
  for (const block of page.markdown.split(/\n{2,}|\n(?=#{1,6} )|(?<=^#{1,6} .*)\n/m)) {
    const heading = /^(#{1,6}) +(.+)$/.exec(block.trim());
    if (heading) {
      const goesOn = size > 0 && size < least;
      if (!goesOn) flush();
      const level = (heading[1] ?? "#").length;
      const text = (heading[2] ?? "").replace(/[`*]/g, "").trim();
      path = level === 1 ? [] : [...path.slice(0, level - 2), text];
      if (text !== page.title && level === 1) path = [text];
      // The section goes into the passage before it, which is still short; its heading stands in the text.
      if (goesOn) held.push(block.trim());
      continue;
    }
    // A long table or paragraph is cut at its lines; the head of the table is repeated.
    const lines = block.length > LONGEST ? block.split(/\n|(?<=[.!?]) (?=\p{Lu})/u) : [block];
    head = block.trimStart().startsWith("|") && lines.length > 1 ? (lines[0] ?? "") : "";
    for (const line of lines) {
      if (size > 0 && size + line.length > LONGEST) {
        flush();
        if (head !== "") held.push(head);
      }
      if (size === 0) name = [page.title, ...path].filter(Boolean).join(" > ");
      held.push(line);
      size += line.length;
    }
  }
  flush();
  return passages.length > 0 ? passages : [{ page: number, name: page.title, text: page.title }];
}
