// Writes the passages of all pages, and the questions, for embed.mjs, which runs in a container without this repository.
// node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/write-passages.ts <read> <haystack> <out>
//   [--long] [--inside] [--fresh | --questions=<file>]
// --long joins short sections (pages.ts). --inside leaves out the pages that no search inside one system reaches.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  haystackPages,
  insideSystem,
  materialPages,
  passagesOf,
  QUESTIONS,
  QUESTIONS_NAME,
} from "./pages.ts";

const [read = "", haystack = "", out = ""] = process.argv
  .slice(2)
  .filter((one) => !one.startsWith("--"));
const inside = process.argv.includes("--inside");
mkdirSync(out, { recursive: true });
// The dictionaries take part by words only (#665).
const pages = [...materialPages(read), ...haystackPages(haystack)].filter(
  (page) =>
    page.layer === "documentation" &&
    (!inside || (["erp", "mes", "crm"] as const).some((system) => insideSystem(system, page.id))),
);
const passages = pages.flatMap((page, number) => passagesOf(page, number));
const lines = (rows: readonly unknown[]) =>
  `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
writeFileSync(path.join(out, "pages.json"), JSON.stringify(pages.map(({ id }) => id)));
writeFileSync(
  path.join(out, "passages.jsonl"),
  lines(passages.map(({ page, name, text }) => ({ page, text: `${name}\n${text}` }))),
);
const questions = JSON.parse(readFileSync(QUESTIONS, "utf8")) as { id: string; question: string }[];
writeFileSync(
  path.join(out, `${QUESTIONS_NAME}.jsonl`),
  lines(questions.map(({ id, question }) => ({ id, text: question }))),
);
console.log(`${pages.length} pages, ${passages.length} passages`);
