// How long a line of the log is looked at for the support file (#1038): the server does it while the line is being written, so nothing else goes on meanwhile. Each line is
// one that a rule could read again and again. Now each takes some milliseconds, so the limit has room for a slow machine, and what breaks the rule is far above it.
import { expect, test } from "vitest";
import { linesOf, SupportLog } from "../src/support/log.ts";
import { Shown } from "../src/support/shown.ts";

const LIMIT_MS = 1000;
/** Enough that reading it again and again takes many seconds, and that it still ends. */
const LENGTH = 200_000;

const took = (work: () => void) => {
  const started = performance.now();
  work();
  return performance.now() - started;
};

test.each([
  ..."\n|\r|\r\n|\u2028|\u2029|\t| |\\|/|(|.mjs:|at".split("|"),
  ...[
    " at ",
    " at x\n",
    "    at x\r",
    " at /\n",
    "    at /server.mjs:1\n",
    " at /server.mjs:1:",
    "\n    at ",
  ],
  ...[
    "    at y (/app/other.mjs:1:1)\n",
    "    at /a-b.mjs:1:1\u2028",
    "/server.mjs:1:1 ",
    "{",
    '{"a":',
    "[",
  ],
])("a stack of nothing but %j", (unit) => {
  const many = unit.repeat(Math.ceil(LENGTH / unit.length));
  const line = (stack: string) =>
    JSON.stringify({ level: 50, time: 1, msg: "git failed", err: { stack } }).slice(0, 1024 * 1024);
  const log = new SupportLog();
  expect(took(() => log.heard(line(many)))).toBeLessThan(LIMIT_MS);
  // As a line of another program, with a brace before it or not.
  expect(took(() => log.add(many))).toBeLessThan(LIMIT_MS);
  expect(took(() => log.add(`{${many}`))).toBeLessThan(LIMIT_MS);
  // And as every other text that is compared with a list.
  const texts = () => [Shown.message(many), Shown.code(many), Shown.route(many), Shown.build(many)];
  expect(took(texts)).toBeLessThan(LIMIT_MS);
});

test("the longest line that is looked into, and one that is longer", () => {
  for (const length of [1_000_000, 5_000_000]) {
    const line = JSON.stringify({ level: 50, time: 1, msg: "x ".repeat(length / 2) });
    expect(took(() => new SupportLog().heard(line))).toBeLessThan(LIMIT_MS);
  }
});

test("the place behind all that is still found, whatever ends a line", () => {
  for (const end of ["\n", "\r\n", "\r", "\u2028"]) {
    const stack = `fatal${end.repeat(100_000)}    at a (file:///app/server.mjs:12:3)${end}`;
    let place = "";
    expect(took(() => (place = String(Shown.place(stack))))).toBeLessThan(LIMIT_MS);
    expect(place).toBe("server.mjs:12");
  }
});

test("a log in very small pieces, of very many lines or without one", async () => {
  async function* input() {
    for (let n = 0; n < 200_000; n++) yield "\n";
    for (let n = 0; n < 200_000; n++) yield "x".repeat(10);
  }
  const started = performance.now();
  let lines = 0;
  for await (const _ of linesOf(input())) lines += 1;
  expect(lines).toBe(200_001);
  expect(performance.now() - started).toBeLessThan(LIMIT_MS * 3);
});
