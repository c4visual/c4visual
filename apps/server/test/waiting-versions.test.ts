import { describe, expect, test } from "vitest";
import type { TextState } from "../src/documents/approvals.ts";
import { type Version, VersionTexts } from "../src/waiting/version-texts.ts";

// What is kept about the texts of the open versions (#573): worked out once, in turn, and never taken for an answer when it failed.

const MINUTE = 60_000;
const compiled = { model: { elements: {} }, stepSequences: {} } as never;
const text = (name: string) =>
  ({
    document: { key: `document:lager.${name}`, name, department: "org:lager", content: "x" },
    state: "taken-over",
    standing: undefined,
  }) as unknown as TextState;

function world() {
  let now = 0;
  const records = new Map<string, number>();
  const looked: string[] = [];
  const state = {
    fails: new Set<string>(),
    unsure: new Set<string>(),
    hold: undefined as Promise<void> | undefined,
  };
  const errors: string[] = [];
  const texts = new VersionTexts({
    approvals: {
      recordsAt: (head) => String(records.get(head) ?? 0),
      textsAt: async (ref) => {
        looked.push(ref);
        await state.hold;
        if (state.fails.has(ref)) throw new Error("queue_timeout");
        const unsure = state.unsure.has(ref) ? { unsure: true as const } : {};
        return { compiled, texts: [{ ...text(ref), ...unsure }] };
      },
    },
    log: { error: (_, message) => errors.push(message) },
    now: () => new Date(now),
  });
  return {
    texts,
    looked,
    errors,
    state,
    stored: (head: string) => records.set(head, (records.get(head) ?? 0) + 1),
    advance: (ms: number) => {
      now += ms;
    },
  };
}
const versions = (...refs: string[]): Version[] => refs.map((ref) => ({ ref, head: `${ref}-1` }));

describe("the texts of the open versions", () => {
  test("are worked out once, the open version first, and again for a new head or record", async () => {
    const w = world();
    const all = versions("main", "scenario/a", "scenario/b");
    const first = await w.texts.read(all, "scenario/b");
    expect(w.looked).toEqual(["scenario/b", "main", "scenario/a"]);
    expect([...first.values()].every(({ current }) => current)).toBe(true);
    await w.texts.read(all, "scenario/b");
    expect(w.looked).toHaveLength(3);
    w.stored("main-1");
    await w.texts.read(all, "main");
    expect(w.looked.slice(3)).toEqual(["main"]);
    // Another version that may hold a new record waits a while.
    w.stored("scenario/a-1");
    await w.texts.read(all, "main");
    expect(w.looked).toHaveLength(4);
    w.advance(MINUTE);
    await w.texts.read(all, "main");
    expect(w.looked.slice(4)).toEqual(["scenario/a"]);
  });

  test("a version that failed is no answer: it is told as open and tried again after a minute", async () => {
    const w = world();
    w.state.fails.add("main");
    const read = async () => (await w.texts.read(versions("main"), "main")).get("main");
    expect(await read()).toEqual({ texts: [], current: false, leftOut: false });
    expect(await read()).toEqual({ texts: [], current: false, leftOut: false });
    expect(w.looked).toHaveLength(1);
    expect(w.errors).toHaveLength(1);
    w.state.fails.clear();
    w.advance(MINUTE);
    expect(await read()).toMatchObject({ current: true, texts: [{ name: "main" }] });
  });

  test("while a state is only a guess the version is open, and it is looked at again soon, also when nothing was stored", async () => {
    const w = world();
    w.state.unsure.add("main");
    const read = async () => (await w.texts.read(versions("main"), "main")).get("main");
    // The texts are told all the same.
    expect(await read()).toMatchObject({ current: false, texts: [{ name: "main" }] });
    expect(await read()).toMatchObject({ current: false });
    expect(w.looked).toHaveLength(1);
    w.stored("main-1");
    expect(await read()).toMatchObject({ current: false });
    expect(w.looked).toHaveLength(2);
    w.state.unsure.clear();
    w.advance(MINUTE / 6);
    expect(await read()).toMatchObject({ current: true });
    expect(w.looked).toHaveLength(3);
  });

  test("another version with a guess in it waits half a minute for its next look", async () => {
    const w = world();
    w.state.unsure.add("scenario/a");
    const read = async () =>
      (await w.texts.read(versions("main", "scenario/a"), "main")).get("scenario/a")?.current;
    expect(await read()).toBe(false);
    w.state.unsure.clear();
    w.advance(MINUTE / 3);
    expect(await read()).toBe(false);
    expect(w.looked).toEqual(["main", "scenario/a"]);
    w.advance(MINUTE / 6);
    expect(await read()).toBe(true);
    expect(w.looked).toEqual(["main", "scenario/a", "scenario/a"]);
  });

  test("one that fails again and again is left out, so nobody waits for it for ever", async () => {
    const w = world();
    w.state.fails.add("scenario/b");
    const read = async () => {
      const all = await w.texts.read(versions("main", "scenario/b"), "main");
      return all.get("scenario/b")?.current;
    };
    for (const current of [false, false, true]) {
      expect(await read()).toBe(current);
      w.advance(MINUTE);
    }
    const { length } = w.looked;
    expect(await read()).toBe(true);
    expect(w.looked).toHaveLength(length);
    w.state.fails.clear();
    w.advance(10 * MINUTE);
    expect(await read()).toBe(true);
    expect(w.looked).toHaveLength(length + 2);
  });

  describe("a version whose new state cannot be read three times in a row", () => {
    const at = async (w: ReturnType<typeof world>, head: string) =>
      (await w.texts.read([{ ref: "main", head }], "main")).get("main");
    /** What the list has after each of three failures at `head`, a minute apart. */
    const failing = async (w: ReturnType<typeof world>, head: string) => {
      w.state.fails.add("main");
      const told: [number, boolean][] = [];
      for (let failure = 0; failure < 3; failure++) {
        w.advance(MINUTE);
        const read = await at(w, head);
        told.push([read?.texts.length ?? -1, read?.current === true]);
      }
      return told;
    };

    test("shows the texts of the one before only while the list is not complete", async () => {
      const w = world();
      expect(await at(w, "A")).toMatchObject({ current: true, texts: [{ name: "main" }] });
      expect(await failing(w, "B")).toEqual([
        [1, false],
        [1, false],
        [0, true],
      ]);
      // The next failure brings nothing back, and once it can be read it is there again.
      w.advance(10 * MINUTE);
      expect(await at(w, "B")).toEqual({ texts: [], current: true, leftOut: true });
      w.state.fails.clear();
      w.advance(10 * MINUTE);
      expect(await at(w, "B")).toMatchObject({ current: true, texts: [{ name: "main" }] });
    });

    test("does not turn a guess into an answer, of an older head or of its own", async () => {
      for (const head of ["A", "B"]) {
        const w = world();
        w.state.unsure.add("main");
        expect(await at(w, "A")).toMatchObject({ current: false, texts: [{ name: "main" }] });
        expect((await failing(w, head)).at(-1)).toEqual([0, true]);
      }
    });

    test("keeps what was read of this very head until something is stored about it", async () => {
      const w = world();
      await at(w, "A");
      // Looked at again only because of its age.
      w.advance(10 * MINUTE);
      expect(await failing(w, "A")).toEqual([
        [1, false],
        [1, false],
        [1, true],
      ]);
      expect(await at(w, "A")).toMatchObject({ leftOut: false });
      w.stored("A");
      expect(await at(w, "A")).toMatchObject({ current: false });
      w.advance(MINUTE);
      expect(await at(w, "A")).toEqual({ texts: [], current: true, leftOut: true });
    });
  });

  test("an answer waits only so long, and has the older texts then", async () => {
    const w = world();
    await w.texts.read(versions("main"), "main");
    let release = () => {};
    w.state.hold = new Promise((resolve) => {
      release = resolve;
    });
    const moved = [{ ref: "main", head: "main-2" }];
    const late = await w.texts.read(moved, "main", 10);
    expect(late.get("main")).toMatchObject({ current: false, texts: [{ name: "main" }] });
    release();
    await w.texts.idle();
    expect((await w.texts.read(moved, "main", 10)).get("main")?.current).toBe(true);
    await w.texts.stop();
  });
});
