// The highlighting of the soft keywords (spec §2) in the Monarch and TextMate grammars that
// `langium generate` writes: `node scripts/soft-keyword-highlighting.mjs`, run by the `generate`
// script right after langium-cli, before the line endings are normalized.
//
// Langium colours every keyword wherever it stands. A soft keyword (the alternatives of the
// grammar's `Id` rule, `SOFT_KEYWORDS` of `@c4visual/model`) is a keyword only where its statement
// starts and an identifier everywhere else: `field` in `leading field` is a reference. This step
// takes the soft keywords out of the generated keyword lists and colours them only at a statement
// start: first on their line, or right after `{` or `}`, and not followed by `.`, `->` or `<->`
// (then they start a path or a relationship). Inside `properties { … }` they are keys, never
// coloured. A decimal (`0.5`) is coloured as a number. Tests: test/highlighting.test.ts
// (Monarch), apps/vscode/test/grammar.test.ts (TextMate, tokenized as VS Code does).
// Deterministic: the same grammar gives the same files.

import { readFileSync, writeFileSync } from "node:fs";

const GRAMMAR = "src/c4visual.langium";
const MONARCH = "src/generated/c4visual.monarch.ts";
const TEXTMATE = "src/generated/c4visual.tmLanguage.json";

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The soft keywords: the quoted alternatives of the `Id` rule, in grammar order. */
function softKeywords(grammar) {
  const rule = /^Id returns string:\s*ID((?:\s*\|\s*'[A-Za-z_][A-Za-z0-9_]*')+)\s*;/m.exec(grammar);
  if (rule === null) throw new Error(`${GRAMMAR}: no rule "Id returns string: ID | '…' …;"`);
  return [...(rule[1] ?? "").matchAll(/'([^']+)'/g)].map(([, word]) => word);
}

/** The words as one regex alternation, longest first, so that no word cuts a longer one. */
function alternation(words) {
  return [...words].sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).join("|");
}

/** After a soft keyword: the end of the word, and no path or relationship going on. */
const NOT_A_PATH = "(?![A-Za-z0-9_])(?!\\s*(?:\\.|<?->))";

function rewriteMonarch(text, soft) {
  const keywords = /^ {4}keywords: \[\n {8}(.*)\n {4}\],$/m.exec(text);
  if (keywords === null) throw new Error(`${MONARCH}: no keywords list`);
  const written = [...(keywords[1] ?? "").matchAll(/'([^']+)'/g)].map(([, word]) => word);
  const missing = soft.filter((word) => !written.includes(word));
  if (missing.length > 0) throw new Error(`${MONARCH}: soft keywords not listed: ${missing}`);
  const hard = written.filter((word) => !soft.includes(word));
  const quote = (words) => words.map((word) => `'${word}'`).join(",");
  const words = alternation(soft);
  const initial = "        initial: [\n";
  if (!text.includes(initial)) throw new Error(`${MONARCH}: no initial state`);
  const string = /^ {12}\{ regex: (\/"\(.*\)\*"\/), action: \{"token":"string"\} \},$/m.exec(text);
  if (string === null) throw new Error(`${MONARCH}: no string rule`);
  const rules = [
    "            // Soft keywords (spec §2): keywords only at a statement start, added after langium-cli",
    "            // (scripts/soft-keyword-highlighting.mjs); `properties` keys are no statements.",
    `            { regex: /^(\\s*)(${words})${NOT_A_PATH}/, action: [{"token":"white"},{"token":"keyword"}] },`,
    `            { regex: /([{}])(\\s*)(${words})${NOT_A_PATH}/, action: [{"token":""},{"token":"white"},{"token":"keyword"}] },`,
    `            { regex: /(properties)(\\s*)(\\{)/, action: [{"token":"keyword"},{"token":"white"},{"token":"","next":"@properties"}] },`,
  ];
  const properties = [
    "        properties: [",
    "            { include: '@whitespace' },",
    `            { regex: ${string[1]}, action: {"token":"string"} },`,
    `            { regex: /\\}/, action: {"token":"","next":"@pop"} },`,
    `            { regex: /[A-Za-z_][A-Za-z0-9_]*/, action: {"token":"ID"} },`,
    "        ],",
  ];
  // A decimal (`0.5`, spec 1.1) is a number as an integer is: langium-cli names its token after
  // the terminal.
  const decimal = '{"token":"DECIMAL"}';
  if (!text.includes(decimal)) throw new Error(`${MONARCH}: no DECIMAL rule`);
  return text
    .replace(decimal, '{"token":"number"}')
    .replace(
      keywords[0],
      `    keywords: [\n        ${quote(hard)}\n    ],\n    softKeywords: [\n        ${quote(soft)}\n    ],`,
    )
    .replace(initial, `${initial}${rules.join("\n")}\n`)
    .replace("        whitespace: [\n", `${properties.join("\n")}\n        whitespace: [\n`);
}

const KEYWORD_SCOPE = "keyword.control.c4visual";
const STRING_SCOPE = "string.quoted.double.c4visual";

function rewriteTextMate(text, soft) {
  const grammar = JSON.parse(text);
  const at = grammar.patterns.findIndex((pattern) => pattern.name === KEYWORD_SCOPE);
  const keyword = grammar.patterns[at];
  const string = grammar.patterns.find((pattern) => pattern.name === STRING_SCOPE);
  const written = /^\\b\(([A-Za-z|]+)\)\\b$/.exec(keyword?.match ?? "");
  if (written === null || string === undefined) {
    throw new Error(`${TEXTMATE}: no ${KEYWORD_SCOPE} alternation or no ${STRING_SCOPE} rule`);
  }
  const words = (written[1] ?? "").split("|");
  const missing = soft.filter((word) => !words.includes(word));
  if (missing.length > 0) throw new Error(`${TEXTMATE}: soft keywords not listed: ${missing}`);
  const hard = words.filter((word) => !soft.includes(word));
  const properties = {
    begin: "\\b(properties)\\s*(\\{)",
    beginCaptures: { 1: { name: KEYWORD_SCOPE } },
    end: "\\}",
    patterns: [{ include: "#comments" }, string],
  };
  const statementStart = {
    match: `(?:^|(?<=[{}]))\\s*(${alternation(soft)})${NOT_A_PATH}`,
    captures: { 1: { name: KEYWORD_SCOPE } },
  };
  grammar.patterns = [
    ...grammar.patterns.slice(0, at),
    properties,
    { ...keyword, match: `\\b(${hard.join("|")})\\b` },
    statementStart,
    ...grammar.patterns.slice(at + 1),
  ];
  return `${JSON.stringify(grammar, null, 2)}\n`;
}

/** A file's text with LF line endings: langium-cli writes CRLF on Windows. */
const read = (file) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");

const soft = softKeywords(read(GRAMMAR));
if (soft.length === 0 || !soft.every((word) => IDENTIFIER.test(word))) {
  throw new Error(`${GRAMMAR}: the Id rule lists no soft keywords`);
}
writeFileSync(MONARCH, rewriteMonarch(read(MONARCH), soft));
writeFileSync(TEXTMATE, rewriteTextMate(read(TEXTMATE), soft));
