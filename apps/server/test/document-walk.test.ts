// The walk over the commits that changed a document (ADR-0049 §7), where a long history meets its limits: on trees written by hand,
// with limits a test can reach.
import { compile } from "@c4visual/engine";
import { contentIdOf } from "@c4visual/model";
import type { PathCommit } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import {
  type DocumentChange,
  type DocumentPlace,
  documentChanges,
  type HistoryModels,
  type WalkLimits,
} from "../src/documents/document-walk.ts";
import type { RefHistory } from "../src/documents/history.ts";
import {
  DOCUMENT,
  EINKAUF,
  einkauf,
  historyWith,
  line,
  type Renames,
  TEXT,
} from "./document-version-fixtures.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

type Files = Readonly<Record<string, string>>;

/** Reads `trees`, what each commit holds beside the settings; `asked` counts the looks along a line that left the first parents. */
function modelsOf(history: RefHistory, trees: Readonly<Record<string, Files>>) {
  const asked = { along: 0 };
  const changed = (commit: string, parent: string | undefined, paths: readonly string[]) =>
    paths.some((path) => trees[commit]?.[path] !== (parent && trees[parent]?.[path]));
  const told = (commit: string): PathCommit => {
    const parents = history.parentsOf(commit);
    const author = { name: "", email: "" };
    return { commit, parents, parent: parents[0] ?? null, author, date: "" } as PathCommit;
  };
  const models = {
    commitsChanging: async (head, paths, _pattern, limit) => {
      const found: PathCommit[] = [];
      for (let at: string | undefined = head; at !== undefined; at = history.parentsOf(at)[0]) {
        if (changed(at, history.parentsOf(at)[0], paths)) found.push(told(at));
      }
      return found.slice(0, limit);
    },
    commitsChangingAlong: async (commits, paths) => {
      asked.along += 1;
      return commits
        .filter(
          (commit, index) => index + 1 < commits.length || history.parentsOf(commit).length === 0,
        )
        .filter((commit) => changed(commit, commits[commits.indexOf(commit) + 1], paths))
        .map(told);
    },
    mergeBase: async () => null,
    readFile: async (commit, path) =>
      path === "c4visual.json" ? WORKSPACE_CONFIG : (trees[commit]?.[path] ?? null),
    readFileVersions: async () => new Map(),
    compileUncached: (files) => compile(files),
    readCompiled: () => Promise.reject(new Error("not asked")),
  } satisfies HistoryModels;
  return { models, asked };
}

const place = (text: string, file = TEXT): DocumentPlace => ({
  key: DOCUMENT,
  source: EINKAUF,
  file,
  content: contentIdOf(text),
  describes: [{ target: "process:p2p", step: "bestellen" }],
});

async function walk(
  history: RefHistory,
  trees: Readonly<Record<string, Files>>,
  from: DocumentPlace,
  limits: Partial<WalkLimits> = {},
) {
  const { models, asked } = modelsOf(history, trees);
  const changes: DocumentChange[] = [];
  for await (const change of documentChanges(models, history, from, { limits }))
    changes.push(change);
  return {
    texts: changes
      .filter(({ before, after }) => before?.content !== after.content)
      .map(({ commit }) => commit.commit),
    /** Whether the walk came to the commit that brought the document. */
    complete: changes.at(-1)?.before === null && changes.at(-1)?.unreadable === false,
    asked,
  };
}

describe("a line that left the first parents", () => {
  // A `git pull` was pushed long ago: from there up git's own log follows `theirs`, the ref's line does not.
  const after = Object.fromEntries(
    [1, 2, 3, 4, 5, 6, 7].map((day) => [`d${day}`, [day === 1 ? "pull" : `d${day - 1}`]]),
  );
  const commits = {
    start: [],
    mine: ["start"],
    theirs: ["start"],
    pull: ["theirs", "mine"],
    ...after,
  };
  const history = historyWith(commits, { updates: [{ from: "mine", to: "pull" }] });
  const texts: Files = { start: "Eins.\n", theirs: "Eins.\n", mine: "Zwei.\n", pull: "Zwei.\n" };
  const trees = Object.fromEntries(
    Object.keys(commits).map((commit) => [
      commit,
      { [EINKAUF]: einkauf(), [TEXT]: texts[commit] ?? (commit < "d4" ? "Zwei.\n" : "Drei.\n") },
    ]),
  );

  test("is read page by page, and no version between two pages is lost", async () => {
    const whole = await walk(history, trees, place("Drei.\n"));
    expect(whole).toMatchObject({ texts: ["d4", "mine", "start"], complete: true });
    for (const linePage of [1, 2, 3, 4]) {
      const paged = await walk(history, trees, place("Drei.\n"), { linePage });
      expect(paged).toMatchObject({ texts: whole.texts, complete: true });
      expect(paged.asked.along).toBeGreaterThan(whole.asked.along);
    }
  });

  test("a history longer than what is looked at says so, and names who wrote the text at hand", async () => {
    const short = await walk(history, trees, place("Drei.\n"), { commits: 1, linePage: 6 });
    expect(short).toMatchObject({ texts: ["d4", "mine"], complete: false });
  });
});

test("a file moved again and again: the walk starts anew each time, up to its limit", async () => {
  const file = (index: number) => `t${index}.md`;
  const path = (index: number) => `departments/einkauf/${file(index)}`;
  const moves: Renames = Object.fromEntries(
    [1, 2, 3, 4].map((index) => [`c${index}`, { [path(index - 1)]: path(index) }]),
  );
  const trees = Object.fromEntries(
    [0, 1, 2, 3, 4].map((index) => [
      `c${index}`,
      { [EINKAUF]: einkauf({ file: file(index) }), [path(index)]: `Fassung ${index}.\n` },
    ]),
  );
  const history = historyWith(line(5), { moves });
  const from = place("Fassung 4.\n", path(4));
  expect(await walk(history, trees, from)).toMatchObject({
    texts: ["c4", "c3", "c2", "c1", "c0"],
    complete: true,
  });
  expect(await walk(history, trees, from, { starts: 2 })).toMatchObject({
    texts: ["c4", "c3", "c2"],
    complete: false,
  });
});

test("behind many versions that cannot be read: the last readable one, or the walk says that it does not know", async () => {
  const count = 60;
  const broken = "department einkauf {{{\n";
  const trees = Object.fromEntries(
    Array.from({ length: count }, (_, index) => {
      const readable = index === 0 || index === count - 1;
      return [
        `c${index}`,
        {
          [EINKAUF]: readable ? einkauf() : broken,
          [TEXT]: index === count - 1 ? "Neu.\n" : "Alt.\n",
        },
      ];
    }),
  );
  const history = historyWith(line(count));
  expect(await walk(history, trees, place("Neu.\n"))).toMatchObject({
    texts: [`c${count - 1}`, "c0"],
    complete: true,
  });
  expect(await walk(history, trees, place("Neu.\n"), { unreadable: 50 })).toMatchObject({
    texts: [`c${count - 1}`],
    complete: false,
  });
});
