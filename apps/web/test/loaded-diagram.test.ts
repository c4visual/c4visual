// What the process editor edits and how it changes (loaded-diagram.ts), pure: following the ref,
// discarding, the page's own commit, a rebase and the diagram the process got meanwhile. Each
// transition leaves the rest of the state alone, and one that changes nothing answers the same
// state. How the page reaches them is process-edit-save, -save-pending and process-new-diagram.
import { describe, expect, test } from "vitest";
import {
  discarded,
  drew,
  followed,
  movedToHead,
  movedToOwnCommit,
  NOTHING_LOADED,
  opened,
  ownCommitAnswered,
  ownCommitSettled,
  type PageDiagram,
  type PageDiagramChange,
  tookHeadsDiagram,
} from "../src/features/process-edit/loaded-diagram";

const LOADED: PageDiagram = { ...NOTHING_LOADED, diagram: { commit: "one", xml: "<loaded>" } };
const DRAWN: PageDiagram = { ...LOADED, modelerDirty: true };
/** A drawing kept over a move: it imported `<loaded>` and is compared with `<head>`. */
const KEPT: PageDiagram = {
  ...DRAWN,
  diagram: { commit: "two", xml: "<loaded>", base: "<head>" },
};

const after = (page: PageDiagram, ...changes: PageDiagramChange[]): PageDiagram =>
  changes.reduce((current, change) => change(current), page);

describe("following the ref", () => {
  const head = (commit: string, dirty = false) => followed({ commit, xml: `<${commit}>`, dirty });

  test("the first diagram loads whatever is unsaved; a clean page takes a newer head's", () => {
    expect(after(NOTHING_LOADED, head("one", true)).diagram).toEqual({
      commit: "one",
      xml: "<one>",
    });
    expect(after(LOADED, head("two")).diagram).toEqual({ commit: "two", xml: "<two>" });
  });

  test("unsaved work, a kept drawing and the same head leave it as it is", () => {
    expect(after(LOADED, head("two", true))).toBe(LOADED);
    expect(after(KEPT, head("three"))).toBe(KEPT);
    const same = after(LOADED, head("two"));
    expect(after(same, head("two"))).toBe(same);
  });

  test("never back from the own commit to its parent, until the ref caught up", () => {
    const own = after(LOADED, ownCommitAnswered({ from: "one", to: "own" }), head("own"));
    expect(after(own, head("one"))).toBe(own);
    expect(after(own, head("three")).diagram?.commit).toBe("three");
    expect(after(own, ownCommitSettled, head("one")).diagram?.commit).toBe("one");
  });
});

describe("the modeler and discarding", () => {
  test("a report that changes nothing answers the same state", () => {
    expect(after(LOADED, drew(false))).toBe(LOADED);
    expect(after(LOADED, drew(true))).toEqual(DRAWN);
    expect(after(DRAWN, drew(false))).toEqual(LOADED);
    expect(after(LOADED, ownCommitSettled)).toBe(LOADED);
  });

  test("'Verwerfen' mounts another modeler on the loaded diagram, or on the head's after 'Meine Fassung'", () => {
    expect(after(DRAWN, discarded({ generated: false }))).toEqual({ ...LOADED, generation: 1 });
    expect(after(KEPT, discarded({ generated: false }))).toEqual({
      ...LOADED,
      generation: 1,
      diagram: { commit: "two", xml: "<head>" },
    });
  });

  test("a generated diagram goes with its path", () => {
    const generated = after(
      { ...NOTHING_LOADED, movedPath: "b.bpmn" },
      opened({ commit: "one", xml: "<generated>" }),
    );
    expect(generated.diagram).toEqual({ commit: "one", xml: "<generated>" });
    expect(after(generated, discarded({ generated: true }))).toEqual({
      ...NOTHING_LOADED,
      generation: 1,
    });
  });
});

describe("the page's own commit", () => {
  const move = (options: Partial<Parameters<typeof movedToOwnCommit>[0]> = {}) =>
    movedToOwnCommit({
      commit: "own",
      theirs: "<saved>",
      keepsCanvas: true,
      createdPath: undefined,
      ...options,
    });

  test("the user's canvas stays, unsaved against the committed file", () => {
    expect(after(DRAWN, move())).toEqual({
      ...DRAWN,
      diagram: { commit: "own", xml: "<loaded>", base: "<saved>" },
    });
    // The commit left the file as the modeler imported it: nothing to compare apart.
    expect(after(DRAWN, move({ theirs: "<loaded>" })).diagram).toEqual({
      commit: "own",
      xml: "<loaded>",
    });
    expect(after(DRAWN, move({ theirs: undefined })).diagram).toEqual({
      commit: "own",
      xml: "<loaded>",
    });
  });

  test("a canvas that is not the user's any more takes the committed file", () => {
    expect(after(LOADED, move({ keepsCanvas: false }))).toEqual({
      ...LOADED,
      diagram: { commit: "own", xml: "<saved>" },
    });
  });

  test("a new diagram's first commit is kept as the page's file", () => {
    const first = after(LOADED, move({ createdPath: "a.bpmn" }));
    expect(first.committedPath).toBe("a.bpmn");
    expect(after(first, move({ commit: "next" })).committedPath).toBe("a.bpmn");
  });
});

describe("'Aktualisieren'", () => {
  const move = (options: Partial<Parameters<typeof movedToHead>[0]> = {}) =>
    movedToHead({
      commit: "head",
      theirs: "<head>",
      choice: "mine",
      drawingDirty: true,
      movedPath: undefined,
      ...options,
    });

  test("'Meine Fassung' keeps the modeler, twice in a row too", () => {
    const once = after(DRAWN, move());
    expect(once).toEqual({
      ...DRAWN,
      diagram: { commit: "head", xml: "<loaded>", base: "<head>" },
    });
    expect(after(once, move({ commit: "later", theirs: "<later>" }))).toEqual({
      ...DRAWN,
      diagram: { commit: "later", xml: "<loaded>", base: "<later>" },
    });
    // Back to the file the modeler imported: nothing to compare apart.
    expect(after(once, move({ commit: "later", theirs: "<loaded>" })).diagram).toEqual({
      commit: "later",
      xml: "<loaded>",
    });
  });

  test("'Fassung aus <ref>' mounts another modeler on the head's", () => {
    expect(after(DRAWN, move({ choice: "theirs" }))).toEqual({
      ...LOADED,
      generation: 1,
      diagram: { commit: "head", xml: "<head>" },
    });
  });

  test("without a drawing change the same modeler takes the head's diagram, if it has one", () => {
    for (const choice of ["mine", "theirs"] as const) {
      expect(after(LOADED, move({ choice, drawingDirty: false }))).toEqual({
        ...LOADED,
        diagram: { commit: "head", xml: "<head>" },
      });
    }
    expect(after(LOADED, move({ theirs: undefined, drawingDirty: false })).diagram).toEqual({
      commit: "head",
      xml: "<loaded>",
    });
  });

  test("a new diagram's path moves with the commit and stays moved", () => {
    const moved = after(DRAWN, move({ movedPath: "b.bpmn" }));
    expect(moved.movedPath).toBe("b.bpmn");
    expect(after(moved, move({ commit: "later" })).movedPath).toBe("b.bpmn");
  });

  test("right after the own commit in the same turn: the canvas stays, on the head", () => {
    expect(
      after(
        DRAWN,
        ownCommitAnswered({ from: "one", to: "own" }),
        movedToOwnCommit({
          commit: "own",
          theirs: "<saved>",
          keepsCanvas: true,
          createdPath: undefined,
        }),
        move(),
      ).diagram,
    ).toEqual({ commit: "head", xml: "<loaded>", base: "<head>" });
  });

  test("'Diagramm aus <ref>' drops the new one", () => {
    expect(after(DRAWN, tookHeadsDiagram({ commit: "head", xml: "<head>" }))).toEqual({
      ...LOADED,
      ownDiagram: false,
      generation: 1,
      diagram: { commit: "head", xml: "<head>" },
    });
  });

  test("nothing moves before a diagram is loaded", () => {
    expect(after(NOTHING_LOADED, move())).toBe(NOTHING_LOADED);
  });
});
