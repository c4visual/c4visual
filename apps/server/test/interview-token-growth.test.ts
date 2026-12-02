import { beforeAll, expect, test } from "vitest";
import { DEMO_DEPARTMENT, useDemoInterview } from "./interview-demo-fixture.ts";
import { scriptedEvents } from "./scripted-anthropic.ts";

// Every provider call sends the whole conversation again, so what each answer adds sets an
// interview's cost: one draft step per answer, and the department's elements only where they
// changed (with stable line ranges and key order, an unchanged element reads as unchanged). This
// replays a 2-answer Einkauf interview with a scripted provider through the real turn, session
// store and draft planner and measures the request JSON each answer sends. Bytes, not provider
// tokens: the scripted replies carry no thinking blocks. Over 16 answers on the whole company
// that is about 3.4 MB and 129 KB in the last call (about 3 KB more per answer). This file keeps
// the slope, not the length: two answers on the company narrowed to Einkauf (the first is the
// baseline, the second shows the growth), with the diagram file left out for time: 2 calls per
// answer, 510 KB in all, 2 to 5 KB more per answer; sending 3 calls for the first answer alone
// fails the call count. The physical sources (`catalog/schemas/`) are left out as well: no
// Einkauf answer touches them, and with them every compile of a turn grows. The boot and the
// first answer, the baseline, run in hooks of their own, so the test holds the second answer
// alone, well inside its timeout beside other jobs; its two linked steps plan the company twice
// (`interview-batch-plans.test.ts`).
const start = useDemoInterview(
  (path) =>
    (!path.startsWith("departments/") || path.startsWith("departments/einkauf/")) &&
    !path.startsWith("catalog/schemas/") &&
    !path.endsWith(".bpmn"),
);
const role = (id: string) => `role:einkauf.${id}`;
const perform = (process: string, step: string, performer: string) => ({
  op: "linkStep",
  process: `process:${process}`,
  step,
  performer,
});
const ANSWER =
  "Das läuft bei uns etwas anders: Die Disponenten machen das Tagesgeschäft, also Bestellvorschläge, Abrufe und Termine. Die strategischen Einkäufer kümmern sich um Lieferanten, Verträge und Anfragen für die großen Sachen, und unsere Assistentin erfasst die Auftragsbestätigungen.";
/** The draft operations of each answer: role changes across processes, as in the live run. Two
 * answers show the growth per answer (the first is the baseline) with an eighth of the work of the
 * live run's sixteen: the pin is the slope, not the length. */
const ANSWERS: readonly (readonly object[])[] = [
  [
    {
      op: "addRole",
      department: DEMO_DEPARTMENT,
      id: "strategisch",
      name: "Strategische/r Einkäufer/in",
      count: 2,
    },
    { op: "addRole", department: DEMO_DEPARTMENT, id: "disponent", name: "Disponent/in", count: 5 },
    {
      op: "addRole",
      department: DEMO_DEPARTMENT,
      id: "assistenz",
      name: "Assistentin Einkauf",
      count: 1,
    },
  ],
  [
    perform("p2p", "bestellen", role("disponent")),
    perform("sonderbedarf", "bestellen", role("disponent")),
  ],
];

let s: Awaited<ReturnType<typeof start>>;
const answers: { calls: number; bytes: number; last: number }[] = [];

/** One participant answer with the draft operations of `ANSWERS[number]`, measured. */
async function giveAnswer(number: number): Promise<void> {
  s.queue.push(
    scriptedEvents([{ name: "draft_operations", input: { operations: ANSWERS[number] } }]),
  );
  const before = s.bodies.length;
  expect((await s.turn(`${ANSWER} (${number + 1})`)).kind).toBe("complete");
  const sent = s.bodies.slice(before).map((body) => Buffer.byteLength(JSON.stringify(body)));
  answers.push({
    calls: sent.length,
    bytes: sent.reduce((sum, bytes) => sum + bytes, 0),
    last: sent.at(-1) ?? 0,
  });
}

// Each in a hook of its own, with its own timeout: the boot, then the first answer (the baseline).
beforeAll(async () => {
  s = await start({ forFile: true });
});
beforeAll(() => giveAnswer(0));

// Two answers narrowed to Einkauf: the first is the baseline, the second shows the growth.
test("a 2-answer interview grows by what each answer changes, two calls per answer", async () => {
  for (let number = 1; number < ANSWERS.length; number++) await giveAnswer(number);
  for (const result of s.results) expect(result).toMatchObject({ ok: true });
  // One call drafts the answer's operations together, one replies.
  expect(answers.map((answer) => answer.calls)).toEqual(ANSWERS.map(() => 2));
  // Every answer after the first adds what changed, not another copy of the department.
  const first = answers[0]?.last ?? 0;
  const last = answers.at(-1)?.last ?? 0;
  expect((last - first) / (ANSWERS.length - 1)).toBeLessThan(6_000);
  expect(answers.reduce((sum, answer) => sum + answer.bytes, 0)).toBeLessThan(700_000);
  const departments = (s.bodies.at(-1)?.messages ?? [])
    .filter((message) => message.role === "user" && typeof message.content === "string")
    .map((message) => JSON.parse(message.content as string).currentDepartment);
  expect(departments).toHaveLength(ANSWERS.length);
  for (const later of departments.slice(1)) {
    expect(later.catalog).toBe("unchanged");
    expect(Array.isArray(later.elements)).toBe(false);
  }
  // The second answer carries only the three new roles.
  expect(
    departments[1].elements.changed.map((element: { key: string }) => element.key).sort(),
  ).toEqual([role("assistenz"), role("disponent"), role("strategisch")]);
});
