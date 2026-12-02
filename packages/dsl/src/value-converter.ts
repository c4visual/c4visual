import { AstUtils, type CstNode, DefaultValueConverter, GrammarAST, type ValueType } from "langium";

/**
 * Converts terminal text to AST values: strings with the escapes of spec §2, `"""` text blocks
 * with their common indentation stripped, and an integer of a formula (`NumberText`) as written.
 */
export class C4visualValueConverter extends DefaultValueConverter {
  protected override runConverter(
    rule: GrammarAST.AbstractRule,
    input: string,
    cstNode: CstNode,
  ): ValueType {
    switch (rule.name) {
      case "STRING":
        return convertString(input);
      case "TEXT_BLOCK":
        return convertTextBlock(input);
      case "INT":
        // Langium reads `INT` with `parseInt` and a datatype rule takes the result's `toString()`:
        // `007` would become `7` and a long integer would lose digits. A number stays as written.
        return inNumberText(cstNode) ? input : super.runConverter(rule, input, cstNode);
      default:
        return super.runConverter(rule, input, cstNode);
    }
  }
}

/** Whether `cstNode` was parsed by the `NumberText` rule (a formula's number, spec 1.1). */
function inNumberText(cstNode: CstNode): boolean {
  const rule = AstUtils.getContainerOfType(cstNode.grammarSource, GrammarAST.isParserRule);
  return rule?.name === NUMBER_TEXT;
}

const NUMBER_TEXT = "NumberText";

/**
 * Unquotes a `"…"` literal. Escapes are `\"`, `\\` and `\n` (spec §2); any other backslash is kept
 * as written, so Windows paths like `"C:\temp"` survive unchanged.
 */
export function convertString(input: string): string {
  return input.slice(1, -1).replace(/\\(.)/g, (sequence, char: string) => {
    if (char === "n") return "\n";
    if (char === '"' || char === "\\") return char;
    return sequence;
  });
}

/**
 * Converts a `"""…"""` text block: drops the line break after the opening and the line of the
 * closing delimiter, strips the indentation common to all lines (the closing delimiter's line
 * counts, as in Java text blocks) and trailing whitespace. Line breaks become `\n`.
 */
export function convertTextBlock(input: string): string {
  const [first = "", ...rest] = input.slice(3, -3).replace(/\r\n?/g, "\n").split("\n");
  const last = rest.length - 1;
  const hasClosingLine = last >= 0 && isBlank(rest[last] ?? "");
  // A loop, not `Math.min(...lines)`: a spread of 150,000 lines overflows the stack.
  let indent = Number.POSITIVE_INFINITY;
  for (const [index, line] of rest.entries()) {
    if (isBlank(line) && !(hasClosingLine && index === last)) continue;
    indent = Math.min(indent, line.length - line.trimStart().length);
  }
  const body = (hasClosingLine ? rest.slice(0, -1) : rest).map((line) =>
    line.slice(indent).trimEnd(),
  );
  // Text right after the opening delimiter stays the first line; it has no indentation of its own.
  return (isBlank(first) ? body : [first.trim(), ...body]).join("\n");
}

function isBlank(line: string): boolean {
  return line.trim() === "";
}
