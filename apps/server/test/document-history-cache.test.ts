// What keeps the histories of versions in memory, and which heads the hourly sweep looks at (#626): counted, never timed. No git, no
// database.
import { documentFacts } from "@c4visual/model";
import { describe, expect, test, vi } from "vitest";
import {
  ApprovalSweep,
  type ApprovalSweepDeps,
  FINISHED_FOR_MS,
} from "../src/documents/approval-sweep.ts";
import { Histories, type HistoryDependencies } from "../src/documents/histories.ts";
import {
  type ApprovalRow,
  type FactRow,
  type TextRecords,
  textDocuments,
} from "../src/documents/standing.ts";
import { TextRecordStore } from "../src/documents/text-records.ts";
import { DOCUMENT, einkauf, historyWith, line, version } from "./document-version-fixtures.ts";

describe("the histories in memory", () => {
  /** Histories of versions of one commit each; `read` lists the heads that were read. */
  const histories = () => {
    const read: string[] = [];
    const models = {
      commitParents: async (head: string) => {
        read.push(head);
        if (head === "gone") throw new Error("gone");
        return new Map([[head, []]]);
      },
      trailersBetween: async () => [],
    };
    const kept = new Histories(() => ({ models, db: {} }) as unknown as HistoryDependencies);
    const readFor = async (work: () => Promise<unknown>) => {
      read.length = 0;
      await work();
      return read.length;
    };
    return { kept, readFor };
  };
  const others = Array.from({ length: 30 }, (_, index) => `other${index}`);

  test("`main` stays, whatever else is opened; of the others the least recently used one goes", async () => {
    const { kept, readFor } = histories();
    kept.mainAt("main");
    await kept.at("main");
    await kept.at("often");
    for (const head of others) {
      await kept.at(head);
      await kept.at("often");
    }
    expect(await readFor(() => kept.at("main"))).toBe(0);
    expect(await readFor(() => kept.at("often"))).toBe(0);
    expect(await readFor(() => kept.at("other0"))).toBe(1);
    // The version before stays for a while, as a proposal may still be compared with it.
    kept.mainAt("next");
    expect(await readFor(() => kept.at("main"))).toBe(0);
    expect(await readFor(() => kept.at("next"))).toBe(1);
    expect(await readFor(() => kept.at("next"))).toBe(0);
  });

  test("background work uses what is there and pushes nothing out", async () => {
    const { kept, readFor } = histories();
    await kept.at("page");
    expect(await readFor(() => kept.aside("page"))).toBe(0);
    for (const head of others) await kept.aside(head);
    expect(await readFor(() => kept.at("page"))).toBe(0);
    // What it needs again right away is still there.
    expect(await readFor(() => kept.aside(others.at(-1) as string))).toBe(0);
  });

  test("one that failed or was forgotten is read again, also that of `main`", async () => {
    const { kept, readFor } = histories();
    for (const read of ["at", "aside"] as const) {
      const fails = () => expect(kept[read]("gone")).rejects.toThrow("gone");
      expect(await readFor(fails)).toBe(1);
      expect(await readFor(fails)).toBe(1);
    }
    kept.mainAt("main");
    await kept.at("main");
    await kept.aside("other");
    kept.forget("main");
    kept.forget("other");
    expect(await readFor(() => kept.at("main"))).toBe(1);
    expect(await readFor(() => kept.aside("other"))).toBe(1);
  });
});

describe("the hourly sweep", () => {
  const HEADS = ["main", "scenario/a"];
  /** A sweep of two heads with one document each; `fail` breaks what it names. */
  async function sweeping(texts: { readonly former?: boolean } = {}) {
    const steps = { bestellen: "system erp" };
    const compiled = await version(einkauf({ steps }));
    const [document] = textDocuments(compiled.model);
    const both = await version(einkauf({ describes: ["bestellen", "freigeben"] }));
    const fail = new Set<"read" | "document" | "given-up">();
    const looked: string[] = [];
    const searched = vi.fn(async () => {
      if (fail.has("given-up")) throw new Error("git is busy");
      return [];
    });
    let time = Date.UTC(2026, 11, 28);
    const records = new TextRecordStore({} as never);
    const word = { document: DOCUMENT, content: document?.content as string, commit: "c0" };
    // A text that was approved for a step it does not name any more, and the step is gone.
    const stored: TextRecords = {
      approvals: [{ ...word, id: 1, state: "approved", at: new Date(0) } as ApprovalRow],
      confirmations: [],
      facts: textDocuments(both.model).flatMap((one) =>
        documentFacts(both.model, both.stepSequences, one).map(
          ({ target, step, parts }, id) =>
            ({ ...word, id, target, step, parts, line: null, added: false }) as unknown as FactRow,
        ),
      ),
    };
    vi.spyOn(records, "approvalsOf").mockResolvedValue([]);
    vi.spyOn(records, "factsOf").mockResolvedValue([]);
    vi.spyOn(records, "of").mockResolvedValue(
      new Map(texts.former ? [[word.content, stored]] : []),
    );
    const sweep = new ApprovalSweep({
      models: () => ({
        listRefs: async () => HEADS.map((name) => ({ name, commit: name })),
        readDocuments: async (head: string) => {
          looked.push(head);
          if (fail.has("read") && head === "scenario/a") throw new Error("cannot be read");
          return ["a text"];
        },
        compiledAside: async () => compiled,
        commitsChanging: searched,
      }),
      histories: { aside: async () => historyWith(line(1)) },
      commits: {
        reader: () => ({ load: async () => {} }),
        missing: async () => {
          if (fail.has("document")) throw new Error("no records");
          return { approval: undefined, facts: [] };
        },
      },
      records,
      log: { info: () => {}, error: () => {} },
      now: () => new Date(time),
      settleMs: 0,
    } as unknown as ApprovalSweepDeps);
    const hour = async () => {
      time += 60 * 60_000;
      looked.length = 0;
      await sweep.hourly();
      return [...new Set(looked)];
    };
    return { sweep, records, fail, hour, looked, searched, wait: (ms: number) => (time += ms) };
  }

  test("leaves out the heads it has finished, until something is stored that may count there, or a day is over", async () => {
    const { sweep, records, hour, looked, wait } = await sweeping();
    expect(await hour()).toEqual(HEADS);
    expect(await hour()).toEqual([]);
    records.changed("main");
    expect(await hour()).toEqual(["main"]);
    records.changed();
    expect(await hour()).toEqual(HEADS);
    expect(await hour()).toEqual([]);
    wait(FINISHED_FOR_MS);
    expect(await hour()).toEqual(HEADS);
    // Asked for by name everything is looked at, as at every start.
    looked.length = 0;
    await sweep.run();
    expect(new Set(looked)).toEqual(new Set(HEADS));
  });

  test("looks again at a head that could not be read, and at one with a document that failed", async () => {
    const { fail, hour } = await sweeping();
    fail.add("read");
    expect(await hour()).toEqual(HEADS);
    expect(await hour()).toEqual(["scenario/a"]);
    fail.delete("read");
    fail.add("document");
    // Nothing is known of this one yet; `main` is finished.
    expect(await hour()).toEqual(["scenario/a"]);
    expect(await hour()).toEqual(["scenario/a"]);
    fail.clear();
    expect(await hour()).toEqual(["scenario/a"]);
    expect(await hour()).toEqual([]);
  });

  test("looks again for a line that was given up when the search for it failed, and once when it did not", async () => {
    const { fail, hour, searched } = await sweeping({ former: true });
    fail.add("given-up");
    expect(await hour()).toEqual(HEADS);
    const first = searched.mock.calls.length;
    expect(first).toBeGreaterThan(0);
    expect(await hour()).toEqual(HEADS);
    expect(searched.mock.calls.length).toBeGreaterThan(first);
    fail.clear();
    await hour();
    const found = searched.mock.calls.length;
    expect(await hour()).toEqual([]);
    expect(searched.mock.calls.length).toBe(found);
  });
});
