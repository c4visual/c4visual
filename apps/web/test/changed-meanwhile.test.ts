import { describe, expect, test } from "vitest";
import { ApiRequestError } from "../src/lib/api";
import {
  ChangedMeanwhile,
  hasComeIn,
  knownSince,
  type LostSave,
  mergedLost,
  saveSeen,
} from "../src/lib/changed-meanwhile";

type Values = { a?: number; b?: number };
const refused = () => new ApiRequestError("changed_meanwhile", 409, "");
const broken = () => new ApiRequestError("internal_error", 500, "");
const cut = () => new ApiRequestError("network_error", 0, "", undefined, undefined, true);

/** A store that somebody else may write to; `answers`: what becomes of each request in turn. */
function world(stored: Values, answers: (Error | "lost" | undefined)[], asks: boolean[] = []) {
  let now = stored;
  let lost: LostSave<Values> | undefined;
  const seenBy: Values[] = [];
  const told: Values[] = [];
  const save = (seen: Values, said: Values) =>
    saveSeen<Values, Values>({
      ...{ seen, said, lost, valuesOf: (answer) => answer },
      onLost: (next) => {
        lost = next;
      },
      onKnown: (known) => {
        lost = undefined;
        told.push(known);
      },
      put: async (against) => {
        seenBy.push(against);
        const answer = answers.shift();
        if (answer instanceof Error) throw answer;
        now = said;
        if (answer === "lost") throw cut();
        return now;
      },
      load: async () => {
        if (asks.shift() === false) throw cut();
        return now;
      },
    });
  return {
    ...{ save, seenBy, told },
    lost: () => lost,
    other: (next: Values) => {
      now = next;
    },
  };
}

describe("a save whose end is unknown (#1047)", () => {
  test("came in: it is saved, and nothing is left open", async () => {
    const w = world({ a: 1 }, ["lost"]);
    expect(await w.save({ a: 1 }, { a: 2 })).toEqual({ a: 2 });
    expect(w.lost()).toBeUndefined();
  });

  test("did not come in: it failed, and what is seen stays", async () => {
    const w = world({ a: 1 }, [broken()]);
    await expect(w.save({ a: 1 }, { a: 2 })).rejects.toMatchObject({ status: 500 });
    expect(w.lost()).toBeUndefined();
  });

  test("and nobody can ask: the next one asks first, and one's own value is seen", async () => {
    const w = world({ a: 1, b: 1 }, ["lost", undefined], [false]);
    await expect(w.save({ a: 1, b: 1 }, { a: 2, b: 1 })).rejects.toThrow();
    expect(w.lost()).toEqual({ seen: { a: 1, b: 1 }, said: { a: 2, b: 1 } });
    // Somebody else has changed the other one: that is not one's own.
    w.other({ a: 2, b: 7 });
    await w.save({ a: 1, b: 1 }, { a: 3, b: 1 });
    expect(w.seenBy.at(-1)).toEqual({ a: 2, b: 1 });
    expect(w.told).toEqual([{ a: 2, b: 1 }]);
    expect(w.lost()).toBeUndefined();
  });

  test("while nobody can ask, nothing is sent and nothing forgotten", async () => {
    const w = world({ a: 1 }, ["lost"], [false, false]);
    await expect(w.save({ a: 1 }, { a: 2 })).rejects.toThrow();
    await expect(w.save({ a: 1 }, { a: 1 })).rejects.toThrow();
    expect(w.seenBy).toHaveLength(1);
    expect(w.lost()).toBeDefined();
  });
});

test("a refusal says what holds now, and what counted as seen", async () => {
  const w = world({ a: 5 }, [refused()]);
  const error = await w.save({ a: 1 }, { a: 2 }).catch((one: unknown) => one);
  expect(error).toBeInstanceOf(ChangedMeanwhile);
  expect(error).toMatchObject({ now: { a: 5 }, seen: { a: 1 } });
});

test("two open saves: the later one counts for what both have changed", () => {
  const first: LostSave<Values> = { seen: { a: 1, b: 1 }, said: { a: 2, b: 1 } };
  const second: LostSave<Values> = { seen: { a: 1, b: 1 }, said: { a: 1, b: 5 } };
  expect(mergedLost(undefined, first)).toEqual(first);
  expect(mergedLost(first, second)).toEqual({ seen: { a: 1, b: 1 }, said: { a: 2, b: 5 } });
});

test("each value for itself: one taken away, and one of somebody else", () => {
  const lost: LostSave<Values> = { seen: { a: 1, b: 1 }, said: { b: 2 } };
  expect(hasComeIn(lost, { b: 2 })).toBe(true);
  expect(hasComeIn(lost, { a: 1, b: 2 })).toBe(false);
  expect(knownSince<Values>({ a: 1, b: 1 }, lost, { b: 9 })).toEqual({ b: 1 });
  expect(knownSince<Values>({ a: 1, b: 1 }, undefined, { b: 9 })).toEqual({ a: 1, b: 1 });
});
