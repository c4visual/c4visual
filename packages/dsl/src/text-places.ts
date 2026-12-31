import { AstUtils, CstUtils, GrammarAST, isLeafCstNode } from "langium";
import { createC4visualServices } from "./c4visual-module.js";
import { stringLiteral } from "./edit/literals.js";
import { parseSource } from "./parse.js";
import { convertString, convertTextBlock } from "./value-converter.js";

// The texts of a `.c4v` file that people read, told by their place in the syntax tree: names, descriptions and values, never an identifier, a code, a physical name or an address. For a
// workspace whose texts exist in another language as well (the demo company, #1027). A string in a comment is none of them, and one that only looks like a text is told by where it stands.

/** Where a string stands: the rule of the grammar, and what the string is in it. */
export type StringPlace = `${string}.${string}`;
/** {@link StringPlace}, or a whole comment of one line, without its `//`. */
export type TextPlace = StringPlace | "comment";

/**
 * The strings that are no text for people. Every other string of the grammar is one; `test/text-places.test.ts` holds both against the grammar, so that a new construct has to be put
 * into one of the two. A step or lane whose id is written as a string has no place of its own here, since the grammar reads it as an identifier.
 */
export const OTHER_STRINGS: ReadonlySet<StringPlace> = new Set([
  // Physical names of a database.
  ...(["Schema.displayName", "Table.displayName", "Column.displayName"] as const),
  ...(["DatatypeStatement.value", "DatabaseStatement.value", "DbtStatement.value"] as const),
  ...(["LandingStatement.database", "LandingStatement.schema"] as const),
  // Codes, and the filters that name them.
  ...(["ValueStatement.code", "WhereStatement.values"] as const),
  // Files, addresses, and a step by the id its drawing has.
  ...(["BpmnStatement.value", "FileStatement.value", "UrlStatement.value"] as const),
  "DescribesStatement.step",
  // What a property is called; its value is a text.
  ...(["PropertyEntry.key", "PropertyScale.property"] as const),
]);

/**
 * The file with every text people read replaced by what `exchange` answers; `undefined` leaves it. A text of several lines is handed over in one: its lines are only how it is written,
 * and an empty line parts two paragraphs. A comment is handed over line by line as `comment`: whoever wants only texts leaves it. Everything else stays as it is.
 *
 * @throws Error for a file with a syntax error: nobody can say what its strings are
 */
export function exchangeTexts(
  file: string,
  source: string,
  exchange: (text: string, place: TextPlace) => string | undefined,
): string {
  const { ast, diagnostics } = parseSource(createC4visualServices().C4visual, file, source);
  if (diagnostics.length > 0) throw new Error(`${file} has a syntax error`);
  const parts: string[] = [];
  let from = 0;
  for (const node of ast.$cstNode === undefined ? [] : CstUtils.flattenCst(ast.$cstNode)) {
    if (!isLeafCstNode(node)) continue;
    const kind = node.tokenType.name;
    if (kind === "SL_COMMENT") {
      const comment = node.text.slice(2).trim();
      const other = exchange(comment, "comment");
      if (other === undefined || other === comment) continue;
      parts.push(source.slice(from, node.offset), `// ${other}`);
      from = node.end;
      continue;
    }
    if (kind !== "STRING" && kind !== "TEXT_BLOCK") continue;
    const assignment = AstUtils.getContainerOfType(node.grammarSource, GrammarAST.isAssignment);
    if (assignment === undefined) continue;
    const place: StringPlace = `${node.astNode.$type}.${assignment.feature}`;
    if (OTHER_STRINGS.has(place)) continue;
    const isBlock = kind === "TEXT_BLOCK";
    const text = isBlock ? inOne(convertTextBlock(node.text)) : convertString(node.text);
    const other = exchange(text, place);
    if (other === undefined || other === text) continue;
    parts.push(source.slice(from, node.offset));
    parts.push(isBlock ? textBlock(other, indentAt(source, node.offset)) : stringLiteral(other));
    from = node.end;
  }
  return parts.join("") + source.slice(from);
}

/** One line for each paragraph, with an empty one between two. */
function inOne(text: string): string {
  const paragraphs: string[][] = [[]];
  for (const line of text.split("\n")) {
    const words = line.split(/\s/).filter((word) => word !== "");
    if (words.length === 0) paragraphs.push([]);
    else paragraphs.at(-1)?.push(...words);
  }
  return paragraphs
    .filter((words) => words.length > 0)
    .map((words) => words.join(" "))
    .join("\n\n");
}

/** The spaces before the statement that begins at or before `offset` in its line. */
const indentAt = (source: string, offset: number) =>
  /^\s*/.exec(source.slice(source.lastIndexOf("\n", offset - 1) + 1, offset))?.[0] ?? "";

/** Pages show these lines as they are, beside other columns: about as long as people write them in the demo company. */
const WIDTH = 68;

/** A text block with lines of a readable length, one level deeper than its statement, as people write one here. */
function textBlock(text: string, indent: string): string {
  if (text.includes('"""')) return stringLiteral(text);
  const lines = inOne(text)
    .split("\n\n")
    .flatMap((paragraph, at) => {
      const wrapped: string[] = at === 0 ? [] : [""];
      let line = "";
      for (const word of paragraph.split(" ")) {
        if (line !== "" && line.length + word.length >= WIDTH) {
          wrapped.push(line);
          line = word;
        } else line = line === "" ? word : `${line} ${word}`;
      }
      return [...wrapped, line];
    });
  const written = lines.map((line) => (line === "" ? "" : `${indent}  ${line}`));
  return `"""\n${written.join("\n")}\n${indent}  """`;
}
