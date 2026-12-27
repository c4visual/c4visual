import { expect, test } from "vitest";
import type { RefHistory } from "../src/documents/history.ts";
import { Places } from "../src/reader-reports/places.ts";

// What `Places` keeps about where a report stands (ADR-0052 §5, #573): asked for each minute by the list of what waits, so once for each
// version; and forgotten when a branch moved, also while an answer is being read.

const process = (key: string, name: string) => ({
  key: `process:${key}`,
  kind: "process",
  name,
  steps: [],
});

function world() {
  const state = { renamed: false, loads: 0, hold: undefined as Promise<void> | undefined };
  const model = {
    elements: {
      "process:alt": process("alt", "Alter Name"),
      "process:neu": process("neu", "Neuer Name"),
    },
  };
  const places = new Places({
    models: {
      compiledAside: async () => {
        state.loads += 1;
        return { model } as never;
      },
      readFile: async () => null,
      diagramNodes: async () => null,
      mergeBase: async () => null,
    },
    history: async () => {
      // As it was when the reading began: without the rename that is being recorded.
      const names = state.renamed ? ["process:neu"] : ["process:alt"];
      await state.hold;
      return {
        reaches: () => true,
        settle: <T>(work: () => T) => work(),
        laterKeys: () => new Set(names),
      } as unknown as RefHistory;
    },
  });
  const at = () => places.at("head", { element: "process:alt", step: null, commit: "read" });
  return { places, state, at };
}

test("a place is looked up once, and again after a branch moved", async () => {
  const w = world();
  expect(await w.at()).toMatchObject({ element: "process:alt", name: "Alter Name" });
  const { loads } = w.state;
  await w.at();
  expect(w.state.loads).toBe(loads);
  w.state.renamed = true;
  w.places.forget();
  expect(await w.at()).toMatchObject({ element: "process:neu", name: "Neuer Name" });
});

test("an answer that was being read when the branch moved does not stay", async () => {
  const w = world();
  let release = () => {};
  w.state.hold = new Promise((resolve) => {
    release = resolve;
  });
  const early = w.at();
  await new Promise((resolve) => setImmediate(resolve));
  w.state.renamed = true;
  w.places.forget();
  release();
  // Whoever asked too early gets what was true then; nobody after them does.
  expect(await early).toMatchObject({ name: "Alter Name" });
  expect(await w.at()).toMatchObject({ element: "process:neu", name: "Neuer Name" });
});
