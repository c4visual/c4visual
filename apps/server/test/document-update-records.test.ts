// What an update of `main` or a scenario records about its texts (ADR-0049 §7): one case per rule, on compiled versions and a history
// written by hand. The rows are permanent. Every channel over REST and git is in document-approvals.test.ts.
import { contentIdOf } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import type { ApprovalRow, Compiled, FactRow, TextRecords } from "../src/documents/standing.ts";
import { textDocuments } from "../src/documents/standing.ts";
import {
  type NewApproval,
  type NewFact,
  recordsOfUpdate,
  type TextUpdate,
} from "../src/documents/update-records.ts";
import {
  DOCUMENT,
  einkauf,
  historyWith,
  line,
  PROCESS,
  version,
} from "./document-version-fixtures.ts";

const AT = new Date("2026-12-27T08:00:00Z");
const BY = { id: "kai", name: "Kai", transport: "rest", approves: () => true } as const;

/** The update to the newest version of `history` from `old`, on what `stored` updates recorded before. */
async function update(
  history: TextUpdate["history"],
  old: string | null,
  [before, after]: readonly [Compiled, Compiled],
  stored: readonly { approvals: readonly NewApproval[]; facts: readonly NewFact[] }[] = [],
  more: Partial<TextUpdate> = {},
) {
  let id = 0;
  const row = (one: object) => ({ id: ++id, line: null, writerId: null, writerName: null, ...one });
  const approvals = stored
    .flatMap((one) => one.approvals)
    .map((one) => row(one) as unknown as ApprovalRow);
  const facts = stored.flatMap((one) => one.facts).map((one) => row(one) as unknown as FactRow);
  const records = new Map(
    textDocuments(after.model).map(({ content }): [string, TextRecords] => [
      content,
      {
        approvals: approvals.filter((one) => one.content === content),
        facts: facts.filter((one) => one.content === content),
        confirmations: [],
      },
    ]),
  );
  const all = { history, head: history.head, old, before, after, stored: records };
  return history.settle(() =>
    recordsOfUpdate({ ...all, elsewhere: false, by: BY, at: AT, ...more }),
  );
}
const short = ({ approvals, facts }: { approvals: NewApproval[]; facts: NewFact[] }) => [
  ...approvals.map(({ document, state }) => `${document} ${state}`),
  ...facts.map(
    ({ step, added, line: kind }) => `${step}${added ? " added" : ""}${kind ? ` ${kind}` : ""}`,
  ),
];
const EMPTY = { model: { elements: {} }, stepSequences: {} } as unknown as Compiled;
const BOTH = ["bestellen", "freigeben"];

describe("one branch", () => {
  const history = historyWith(line(2));

  test("a new text: one approval with the facts of its lines, by whom and when", async () => {
    const first = historyWith(line(1));
    const made = await update(first, null, [EMPTY, await version()]);
    expect(made).toEqual({
      approvals: [
        {
          document: DOCUMENT,
          content: contentIdOf("Alt.\n"),
          commit: "c0",
          state: "approved",
          personId: "kai",
          personName: "Kai",
          transport: "rest",
          at: AT,
          fromCommit: false,
        },
      ],
      facts: [
        expect.objectContaining({
          document: DOCUMENT,
          commit: "c0",
          target: PROCESS,
          step: "bestellen",
          added: false,
          fromCommit: false,
        }),
      ],
    });
    const by = { ...BY, approves: () => false };
    const taken = await update(first, null, [EMPTY, await version()], [], { by });
    expect(taken.approvals).toMatchObject([{ state: "taken-over", personId: "kai" }]);
  });

  test("a changed text: a new approval, and whether its step changed along", async () => {
    const changedIn = async (system: string) => {
      const steps = { bestellen: `system ${system}`, freigeben: "manual" };
      const made = await update(history, "c0", [
        await version(),
        await version(einkauf({ steps }), "Neu.\n"),
      ]);
      expect(short(made)).toEqual([`${DOCUMENT} approved`, "bestellen"]);
      return made.facts[0]?.parts?.map(({ changed }) => changed);
    };
    expect(await changedIn("erp")).toEqual([false]);
    expect(await changedIn("neu")).toEqual([true]);
  });

  test("a changed text with a new line: only that line is one the text got", async () => {
    const versions = [
      await version(),
      await version(einkauf({ describes: BOTH }), "Neu.\n"),
    ] as const;
    expect(short(await update(history, "c0", versions))).toEqual([
      `${DOCUMENT} approved`,
      "bestellen",
      "freigeben added",
    ]);
  });

  test("the same text: nothing, whatever else changed", async () => {
    const steps = { bestellen: "system neu", freigeben: "manual" };
    const versions = [await version(), await version(einkauf({ steps }))] as const;
    expect(short(await update(history, "c0", versions))).toEqual([]);
  });

  test("the same text with a new line: the facts of that line only", async () => {
    const versions = [await version(), await version(einkauf({ describes: BOTH }))] as const;
    expect(short(await update(history, "c0", versions))).toEqual(["freigeben added"]);
  });

  test("a line given up is recorded while its step is still there, not when the step went with it", async () => {
    const before = await version(einkauf({ describes: BOTH }));
    const first = await update(historyWith(line(1)), null, [EMPTY, before]);
    const left = await version();
    expect(short(await update(history, "c0", [before, left], [first]))).toEqual([
      "freigeben given-up",
    ]);
    const gone = await version(einkauf({ steps: { bestellen: "system erp" } }));
    expect(short(await update(history, "c0", [before, gone], [first]))).toEqual([]);
  });
});

test("a line given up in an earlier update that did not record it: with the one that takes its step", async () => {
  const both = await version(einkauf({ describes: BOTH }));
  const first = await update(historyWith(line(1)), null, [EMPTY, both]);
  const gone = await version(einkauf({ steps: { bestellen: "system erp" } }));
  const later = historyWith(line(3));
  expect(short(await update(later, "c1", [await version(), gone], [first]))).toEqual([
    "freigeben given-up",
  ]);
});

describe("renames", () => {
  const renamed = () => version(einkauf({ id: "beschaffen" }));
  const NEW = "document:einkauf.beschaffen";

  test("one the app recorded is no new document", async () => {
    const history = historyWith(line(2), { renames: { c1: { [DOCUMENT]: NEW } } });
    expect(short(await update(history, "c0", [await version(), await renamed()]))).toEqual([]);
  });

  test("one nobody recorded is", async () => {
    const versions = [await version(), await renamed()] as const;
    expect(short(await update(historyWith(line(2)), "c0", versions))).toEqual([
      `${NEW} approved`,
      "bestellen",
    ]);
  });
});

describe("whether the step changed with the text", () => {
  const changed = async (history: TextUpdate["history"], versions: readonly [Compiled, Compiled]) =>
    (await update(history, "c0", versions)).facts.map(({ parts }) =>
      parts?.map((part) => part.changed),
    );

  test("a system that only got another id is the same one", async () => {
    const at = (neu: string, text: string) =>
      version(einkauf({ steps: { bestellen: `system ${neu}` } }), text, { neu });
    const versions = [await at("neu", "Alt.\n"), await at("s4", "Neu.\n")] as const;
    const renamed = historyWith(line(2), { renames: { c1: { "element:neu": "element:s4" } } });
    expect(await changed(renamed, versions)).toEqual([[false]]);
    expect(await changed(historyWith(line(2)), versions)).toEqual([[true]]);
  });
});

describe("what a merge or another branch brings", () => {
  const FORK = { base: [], ours: ["base"], theirs: ["base"], merge: ["ours", "theirs"] };
  const merge = historyWith(FORK, { own: ["merge"] });
  const onTheirs = historyWith({ base: [], theirs: ["base"] });

  test("a text recorded on the merged side is let in already", async () => {
    const [old, text] = [await version(), await version(einkauf(), "Neu.\n")];
    const theirs = await update(onTheirs, "base", [old, text]);
    expect(short(await update(merge, "ours", [old, text], [theirs]))).toEqual([]);
    // A record the ref had before is none that came with this merge.
    const before = {
      ...theirs,
      approvals: theirs.approvals.map((one) => ({ ...one, commit: "base" })),
    };
    expect(short(await update(merge, "ours", [old, text], [{ ...before, facts: [] }]))).toEqual([
      `${DOCUMENT} approved`,
      "bestellen",
    ]);
  });

  test("what a sweep read from this very commit counts only when another branch had the commit before", async () => {
    const [old, text] = [await version(), await version(einkauf(), "Neu.\n")];
    const history = historyWith(line(2));
    const made = await update(history, "c0", [old, text]);
    const sweep = {
      approvals: made.approvals.map((one) => ({
        ...one,
        state: "taken-over" as const,
        fromCommit: true,
      })),
      facts: made.facts.map((one) => ({ ...one, fromCommit: true })),
    };
    expect(short(await update(history, "c0", [old, text], [sweep]))).toEqual(short(made));
    const elsewhere = { elsewhere: true };
    expect(short(await update(history, "c0", [old, text], [sweep], elsewhere))).toEqual([]);
  });

  test("a line one side gave up and this one keeps", async () => {
    const both = await version(einkauf({ describes: BOTH }));
    const first = await update(historyWith({ base: [] }), null, [EMPTY, both]);
    const theirs = await update(onTheirs, "base", [both, await version()], [first]);
    expect(short(theirs)).toEqual(["freigeben given-up"]);
    expect(short(await update(merge, "ours", [both, both], [first, theirs]))).toEqual([
      "freigeben kept",
    ]);
    // The ref itself had given it up before: the merge did not bring that.
    const commits = {
      base: [],
      gave: ["base"],
      ours: ["gave"],
      theirs: ["base"],
      merge: ["ours", "theirs"],
    };
    const history = historyWith({ base: [], gave: ["base"] });
    const gave = await update(history, "base", [both, await version()], [first]);
    const own = historyWith(commits, { own: ["merge"] });
    expect(short(await update(own, "ours", [both, both], [first, gave]))).toEqual([]);
  });
});
