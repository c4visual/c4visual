import { readFileSync } from "node:fs";
import { SOFT_KEYWORDS } from "@c4visual/model";
import { expect, test } from "vitest";
import { c4visualMonarch } from "../src/monarch.js";

// The soft keywords (spec §2) in the generated highlighting grammars: keywords only at a
// statement start, written by `scripts/soft-keyword-highlighting.mjs` in the `generate` script.
// Monarch (the browser editor) is run here by a small tokenizer that follows Monarch's rules
// (states, includes, `^` only at a line start, group actions); the TextMate grammar the VS Code
// extension ships is tokenized by VS Code's own tokenizer in apps/vscode/test/grammar.test.ts.

type Action = MonarchAction | readonly MonarchAction[];

interface MonarchAction {
  readonly token?: string;
  readonly next?: string;
  readonly cases?: Readonly<Record<string, { readonly token: string }>>;
}

interface MonarchRule {
  readonly regex?: RegExp;
  readonly action?: Action;
  readonly include?: string;
}

const monarch = c4visualMonarch as unknown as {
  readonly keywords: readonly string[];
  readonly softKeywords: readonly string[];
  readonly operators: readonly string[];
  readonly symbols: RegExp;
  readonly tokenizer: Readonly<Record<string, readonly MonarchRule[]>>;
};

/** The rules of a state, includes expanded. */
function rulesOf(state: string): MonarchRule[] {
  return (monarch.tokenizer[state] ?? []).flatMap((rule) =>
    rule.include === undefined ? [rule] : rulesOf(rule.include.replace(/^@/, "")),
  );
}

/** The token of an action for the text it matched. */
function tokenOf(action: MonarchAction, text: string): string {
  const cases = action.cases;
  if (cases === undefined) return action.token ?? "";
  if (cases["@keywords"] && monarch.keywords.includes(text)) return cases["@keywords"].token;
  if (cases["@operators"] && monarch.operators.includes(text)) return cases["@operators"].token;
  return cases["@default"]?.token ?? "";
}

/** The words of `source` that get the `keyword` token, as `line:word`. */
function keywords(source: string): string[] {
  const found: string[] = [];
  const stack = ["initial"];
  for (const [line, text] of source.split("\n").entries()) {
    let position = 0;
    while (position < text.length) {
      const rest = text.slice(position);
      let matched: { rule: MonarchRule; match: RegExpExecArray } | undefined;
      for (const rule of rulesOf(stack.at(-1) ?? "initial")) {
        const regex = rule.regex?.source === "@symbols" ? monarch.symbols : rule.regex;
        if (regex === undefined) continue;
        const atStart = regex.source.startsWith("^");
        if (atStart && position > 0) continue;
        const source = atStart ? regex.source.slice(1) : regex.source;
        const match = new RegExp(`^(?:${source})`).exec(rest);
        if (match !== null) {
          matched = { rule, match };
          break;
        }
      }
      if (matched === undefined || matched.match[0] === "") {
        position++;
        continue;
      }
      const { rule, match } = matched;
      const action = rule.action ?? {};
      const groups: [MonarchAction, string][] = Array.isArray(action)
        ? action.map((group, index) => [group, match[index + 1] ?? ""])
        : [[action as MonarchAction, match[0]]];
      for (const [group, part] of groups) {
        if (tokenOf(group, part) === "keyword") found.push(`${line}:${part}`);
        if (group.next === "@pop") stack.pop();
        else if (group.next !== undefined) stack.push(group.next.replace(/^@/, ""));
      }
      position += match[0].length;
    }
  }
  return found;
}

test("Monarch colours a soft keyword only at a statement start", () => {
  const source = [
    'transactionData rechnung "Rechnung" {',
    '  grain "Eine Zeile"',
    '  field nummer "Nummer" { key  type text }',
    "  /* field in a comment */",
    '  properties { unit "Stück"',
    '    value "x" }',
    "}",
    'system erp "ERP" {',
    "  owner field",
    '  field -> db "SQL"',
    "  field.app -> db",
    "  fields",
    "}",
  ].join("\n");
  expect(keywords(source)).toEqual([
    "0:transactionData",
    "1:grain",
    "2:field",
    "2:key",
    "4:properties",
    "7:system",
    "8:owner",
  ]);
});

test("every soft keyword starts a statement, at a line start and after a brace", () => {
  expect([...monarch.softKeywords]).toEqual([...SOFT_KEYWORDS]);
  for (const word of SOFT_KEYWORDS) {
    expect(keywords(`  ${word} x`), word).toEqual([`0:${word}`]);
    expect(keywords(`group g "G" { ${word} x }`), word).toEqual(["0:group", `0:${word}`]);
    // As an identifier: after a statement keyword, a dot or in a properties block.
    expect(keywords(`owner ${word}`), word).toEqual(["0:owner"]);
    expect(keywords(`uses erp.${word}`), word).toEqual(["0:uses"]);
    expect(keywords(`properties {\n  ${word} "x"\n}`), word).toEqual(["0:properties"]);
  }
});

test("the TextMate grammar colours them by one statement-start rule, after the properties block", () => {
  const grammar = JSON.parse(
    readFileSync(new URL("../src/generated/c4visual.tmLanguage.json", import.meta.url), "utf8"),
  ) as { patterns: { begin?: string; match?: string; name?: string }[] };
  const soft = grammar.patterns.filter((pattern) =>
    SOFT_KEYWORDS.some((word) => pattern.match?.includes(`|${word}|`)),
  );
  expect(soft).toHaveLength(1);
  // Oniguruma's syntax here is also JavaScript's: a line start or right after a brace.
  const rule = new RegExp(soft[0]?.match ?? "");
  expect(rule.exec("  field x")?.[1]).toBe("field");
  expect(rule.exec("{ type code }")?.[1]).toBe("type");
  expect(rule.exec("owner field")).toBeNull();
  expect(rule.exec("  field -> db")).toBeNull();
  expect(rule.exec("  field.app -> db")).toBeNull();
  const order = grammar.patterns.map((pattern) =>
    pattern.begin?.includes("properties") ? "properties" : pattern.name,
  );
  expect(order.indexOf("properties")).toBeLessThan(order.indexOf("keyword.control.c4visual"));
});
