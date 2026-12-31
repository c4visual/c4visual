// The support file shows a message of the log only when it stands in a closed list (ADR-0056). This reads every place in the source that writes a warning or an error.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAst } from "vite";
import { expect, test } from "vitest";
import { SUPPORT_MESSAGES } from "../src/support/messages.ts";

const SOURCE = fileURLToPath(new URL("../src", import.meta.url));
/** Places whose message is no text of their own, and where it comes from. `SupportMessage` is the type of those that are fixed all the same. */
const FROM_ELSEWHERE = {
  "app.ts": 1, // what `error-answer.ts` says of a failed request: a `SupportMessage`, or an undeclared code with its route
  "mail/delivery.ts": 1, // `failedMessage` of the kind of mail, a `SupportMessage`
  "main.ts": 1, // "startup failed" with a hint that names the host: such a server has no page either
  "proposals/recovery.ts": 1, // the warning its caller names, a `SupportMessage`
  "routes/health.ts": 1, // the database or the repository
};

interface Node {
  readonly type: string;
  readonly [key: string]: unknown;
}
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";

function* nodesOf(node: Node): Generator<Node> {
  yield node;
  for (const value of Object.values(node))
    for (const child of Array.isArray(value) ? value : [value])
      if (isNode(child)) yield* nodesOf(child);
}

/** The texts an expression can be, `undefined` when it is not made of texts alone. */
function textsOf(node: Node): string[] | undefined {
  if (node.type === "Literal" && typeof node.value === "string") return [node.value];
  if (node.type === "ConditionalExpression") {
    const [yes, no] = [textsOf(node.consequent as Node), textsOf(node.alternate as Node)];
    return yes && no && [...yes, ...no];
  }
  if (node.type === "BinaryExpression" && node.operator === "+") {
    const [left, right] = [textsOf(node.left as Node), textsOf(node.right as Node)];
    return left && right && left.flatMap((a) => right.map((b) => a + b));
  }
  return undefined;
}

function read() {
  const messages = new Set<string>();
  const elsewhere: Record<string, number> = {};
  let source = "";
  for (const name of readdirSync(SOURCE, { recursive: true, encoding: "utf8" })) {
    if (!name.endsWith(".ts")) continue;
    const file = name.replaceAll("\\", "/");
    const text = readFileSync(join(SOURCE, name), "utf8");
    if (file !== "support/messages.ts") source += text;
    if (!/\.(?:warn|error|fatal)\(|log(?:ger)?\[/i.test(text)) continue;
    for (const node of nodesOf(parseAst(text, { lang: "ts" }) as unknown as Node)) {
      const callee = node.callee as { object?: Node; property?: Node } | undefined;
      if (node.type !== "CallExpression" || !callee?.object || !callee.property) continue;
      // `log[level](…)` as well: which level it is stands elsewhere, and so may its text.
      const isComputed = node.callee !== null && (node.callee as Node).computed === true;
      if (!isComputed && !["warn", "error", "fatal"].includes(String(callee.property.name)))
        continue;
      const { start, end } = callee.object as unknown as { start: number; end: number };
      if (!/log(?:ger)?$/i.test(text.slice(start, end))) continue;
      const last = (node.arguments as Node[]).at(-1);
      const texts = last && textsOf(last);
      if (texts === undefined) elsewhere[file] = (elsewhere[file] ?? 0) + 1;
      else for (const one of texts) messages.add(one);
    }
  }
  return { messages, elsewhere, source };
}

test("every fixed message is in the list, once and in its order, and the list has no other", () => {
  const { messages, elsewhere, source } = read();
  expect(messages.size).toBeGreaterThan(150);
  const list: readonly string[] = SUPPORT_MESSAGES;
  expect([...messages].filter((message) => !list.includes(message))).toEqual([]);
  expect(elsewhere).toEqual(FROM_ELSEWHERE);
  const others = list.filter((message) => !messages.has(message));
  expect(
    others.filter(
      (message) => !source.includes(`"${message}"`) && !message.startsWith("health check: "),
    ),
  ).toEqual([]);
  expect(list).toEqual([...new Set(list)].sort());
  // A console that knows no more than ASCII, such as a pipe of PowerShell, changes none of them.
  expect(list.filter((message) => !/^[ -~]+$/.test(message))).toEqual([]);
});
