import { execFileSync } from "node:child_process";
import type { GitWorkspace } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import { appCommitsOf, proposalMoves } from "../src/proposals/review.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import {
  arrowOf,
  MOVED_PATH_TRAILER,
  RENAMED_KEY_TRAILER,
  recordedMovesOf,
  undoneMoves,
  withTrailers,
} from "../src/write/trailers.ts";
import { useSeededRepository } from "./git-seed.ts";
import { useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

/** What git itself reads as the trailers of `message`. */
function gitTrailers(message: string, options: readonly string[] = []): string {
  return execFileSync("git", ["interpret-trailers", "--parse", ...options], {
    input: message,
  }).toString();
}

describe("withTrailers", () => {
  test("appends C4visual-Origin in its own last paragraph", () => {
    expect(withTrailers("Erstimport\n\n\n", { origin: "upload" })).toBe(
      "Erstimport\n\nC4visual-Origin: upload\n",
    );
  });

  test("adds one C4visual-Renamed-Key per renamed key, sorted by the key before", () => {
    const message = withTrailers("Rename ERP\n\nBody line.", {
      origin: "form",
      renamedKeys: { "element:erp.pps": "element:sap.pps", "element:erp": "element:sap" },
    });
    expect(message).toBe(
      "Rename ERP\n\nBody line.\n\nC4visual-Origin: form\n" +
        "C4visual-Renamed-Key: element:erp -> element:sap\n" +
        "C4visual-Renamed-Key: element:erp.pps -> element:sap.pps\n",
    );
    expect(gitTrailers(message)).toBe(
      "C4visual-Origin: form\n" +
        "C4visual-Renamed-Key: element:erp -> element:sap\n" +
        "C4visual-Renamed-Key: element:erp.pps -> element:sap.pps\n",
    );
  });

  test("adds C4visual-Proposal to a merge commit after the origin (ADR-0023)", () => {
    const message = withTrailers("Vertrieb anpassen", { origin: "merge", proposal: 7 });
    expect(message).toBe("Vertrieb anpassen\n\nC4visual-Origin: merge\nC4visual-Proposal: 7\n");
    expect(gitTrailers(message)).toBe("C4visual-Origin: merge\nC4visual-Proposal: 7\n");
    expect(() => withTrailers("x", { origin: "merge", proposal: 0 })).toThrow(/positive/);
  });

  test("adds one C4visual-Moved-Path per recorded move after the renamed keys", () => {
    const message = withTrailers("Stammdaten", {
      origin: "editor",
      renamedKeys: { "element:erp": "element:sap" },
      movedPaths: {
        "departments/vertrieb/z prozess.c4v": "departments/vertrieb/neu prozess.c4v",
        "catalog/masterdata.c4v": "catalog/stammdaten.c4v",
      },
    });
    const trailers =
      "C4visual-Origin: editor\n" +
      "C4visual-Renamed-Key: element:erp -> element:sap\n" +
      "C4visual-Moved-Path: catalog/masterdata.c4v -> catalog/stammdaten.c4v\n" +
      "C4visual-Moved-Path: departments/vertrieb/z prozess.c4v -> departments/vertrieb/neu prozess.c4v\n";
    expect(message).toBe(`Stammdaten\n\n${trailers}`);
    expect(gitTrailers(message)).toBe(trailers);
    // A path with the separator in it could not be split again: no trailer.
    expect(
      withTrailers("x", {
        origin: "editor",
        movedPaths: { "catalog/a -> b.c4v": "catalog/c.c4v" },
      }),
    ).toBe("x\n\nC4visual-Origin: editor\n");
    expect(() =>
      withTrailers("x", { origin: "editor", movedPaths: { "catalog/a.c4v": "catalog/b\n.c4v" } }),
    ).toThrow(/line break/);
  });

  test("keeps a line of the message from ending the message for git's trailer parser", () => {
    const cut = "# ------------------------ >8 ------------------------";
    const clientParagraph = "C4visual-Renamed-Key: element:alt -> element:neu";
    const message = withTrailers(`Rolle entfernt\n\n${clientParagraph}\n${cut}`, {
      origin: "form",
      renamedKeys: { "element:erp": "element:sap" },
    });
    expect(message).toBe(
      `Rolle entfernt\n\n${clientParagraph}\n ${cut}\n\n` +
        "C4visual-Origin: form\nC4visual-Renamed-Key: element:erp -> element:sap\n",
    );
    // The parser `%(trailers)` uses (git log reads with no divider).
    expect(gitTrailers(message, ["--no-divider"])).toBe(
      "C4visual-Origin: form\nC4visual-Renamed-Key: element:erp -> element:sap\n",
    );
    // A title that is a cut line, and one with CRLF line ends.
    expect(gitTrailers(withTrailers(cut, { origin: "editor" }), ["--no-divider"])).toBe(
      "C4visual-Origin: editor\n",
    );
    expect(withTrailers(`x\r\n${cut}\r\ny`, { origin: "editor" })).toBe(
      `x\r\n ${cut}\r\ny\n\nC4visual-Origin: editor\n`,
    );
    // Anything else is kept as it is.
    expect(withTrailers(`x\n  ${cut}\n${cut} \ny`, { origin: "editor" })).toBe(
      `x\n  ${cut}\n${cut} \ny\n\nC4visual-Origin: editor\n`,
    );
  });

  test("refuses a key with a line break", () => {
    expect(() =>
      withTrailers("x", { origin: "editor", renamedKeys: { "element:a\nX: y": "element:b" } }),
    ).toThrow(/line break/);
  });
});

describe("GitWorkspace.trailersBetween on a message with a cut line", () => {
  const cut = "# ------------------------ >8 ------------------------";
  const seeded = useSeededRepository([
    { ref: "main", parent: null, files: { "c4visual.json": WORKSPACE_CONFIG } },
    {
      ref: "main",
      parent: 0,
      files: { "catalog/a.c4v": "" },
      message: withTrailers(
        `Rolle entfernt\n\nC4visual-Renamed-Key: element:alt -> element:neu\n${cut}`,
        { origin: "form", renamedKeys: { "element:erp": "element:sap" } },
      ),
    },
  ]);

  test("reads the app's trailers, never the message's paragraph before the line", async () => {
    const { workspace } = await seeded().copy();
    const [c0, c1] = seeded().commits as [string, string];
    expect(await workspace.trailersBetween(c0, c1, RENAMED_KEY_TRAILER)).toEqual([
      { commit: c1, values: ["element:erp -> element:sap"] },
    ]);
  });
});

describe("ModelService.commitFiles", () => {
  const startServer = useTestServer({ warm: true });
  /** A new repository, copied (no `git init` or open check in the test). */
  const empty = useSeededRepository([]);

  test(
    "writes the trailers and records one audit event per ref update",
    async () => {
      const events: AuditEvent[] = [];
      const { repoPath, workspace: repository } = await empty().copy();
      const server = await startServer({
        config: { repoPath },
        deps: { workspace: repository, recordAudit: async (e) => void events.push(e) },
      });
      const author = { name: "Test", email: "test@example.invalid" };
      const actor = { userId: "u1", tokenId: "t1", transport: "rest" as const };
      const first = await server.app.models.commitFiles(
        {
          ref: "main",
          expectedParent: null,
          changes: {
            upsert: [
              { path: "c4visual.json", content: WORKSPACE_CONFIG },
              { path: "catalog/old.c4v", content: 'system erp "ERP" {\n}\n' },
            ],
            delete: [],
          },
          author,
          message: "Start",
        },
        { origin: "editor", actor },
      );
      if (first.status !== "committed") throw new Error(first.status);
      const second = await server.app.models.commitFiles(
        {
          ref: "main",
          expectedParent: first.commit,
          changes: {
            upsert: [{ path: "catalog/new.c4v", content: 'system sap "SAP" {\n}\n' }],
            delete: ["catalog/old.c4v"],
          },
          author,
          message: "Rename erp",
        },
        { origin: "form", renamedKeys: { "element:erp": "element:sap" }, actor },
      );
      if (second.status !== "committed") throw new Error(second.status);

      expect((await repository.readCommit(second.commit))?.message).toBe(
        "Rename erp\n\nC4visual-Origin: form\nC4visual-Renamed-Key: element:erp -> element:sap\n",
      );
      expect(events).toEqual([
        {
          type: "ref-update",
          actor,
          origin: "editor",
          ref: "main",
          old: null,
          new: first.commit,
          paths: ["c4visual.json", "catalog/old.c4v"],
        },
        {
          type: "ref-update",
          actor,
          origin: "form",
          ref: "main",
          old: first.commit,
          new: second.commit,
          paths: ["catalog/new.c4v", "catalog/old.c4v"],
        },
      ]);

      // A refused compare-and-swap moves no ref and records nothing.
      const stale = await server.app.models.commitFiles(
        {
          ref: "main",
          expectedParent: first.commit,
          changes: { upsert: [{ path: "catalog/x.c4v", content: "" }], delete: [] },
          author,
          message: "Stale",
        },
        { origin: "editor", actor },
      );
      expect(stale.status).not.toBe("committed");
      expect(events).toHaveLength(2);
    },
    UPLOAD_TIMEOUT,
  );
});

describe("appCommitsOf", () => {
  test("the app's created and committed commits, never a push's (ADR-0024)", () => {
    const events = [
      { type: "created", data: { commit: "a" } },
      { type: "committed", data: { commit: "b", origin: "form" } },
      { type: "committed", data: { commit: "c", origin: "git" } },
      { type: "review_restarted", data: { from: "c", to: "d" } },
      { type: "refreshed", data: { commit: "e" } },
      { type: "committed", data: { commit: "f", origin: "mcp" } },
    ];
    expect([...appCommitsOf("form", events, ["f"])]).toEqual([
      ["a", false],
      ["b", false],
      ["f", true],
    ]);
    // Registered from a push: its first commit is the push's.
    expect([...appCommitsOf("git", events, [])]).toEqual([
      ["b", false],
      ["f", false],
    ]);
  });

  test("never the scenario head a follow moved to: app_commits classifies it (ADR-0023)", () => {
    const events = [
      { type: "created", data: { commit: "a" } },
      { type: "committed", data: { commit: "b", origin: "scenario" } },
      { type: "committed", data: { commit: "c", origin: "form" } },
    ];
    expect([...appCommitsOf("scenario", events, ["b", "c"])]).toEqual([["c", true]]);
  });
});

describe("recordedMovesOf", () => {
  const files = (...paths: string[]) => new Set(paths);

  test("composes the moves of a run of commits, oldest first", () => {
    const before = files("a.c4v", "x.c4v", "keep.c4v");
    const after = files("c.c4v", "y.c4v", "keep.c4v");
    const commits = [
      { values: ["a.c4v -> b.c4v"] },
      { values: ["b.c4v -> c.c4v", "x.c4v -> y.c4v"] },
    ];
    expect(recordedMovesOf(commits, before, after)).toEqual({
      "a.c4v": "c.c4v",
      "x.c4v": "y.c4v",
    });
  });

  test("keeps a move only when the two sides agree: the source deleted, the target created", () => {
    const before = files("a.c4v", "b.c4v", "e.c4v", "f.c4v");
    // `a` is still there (not deleted), `b`'s target is missing, `e`'s target existed before.
    const after = files("a.c4v", "x.c4v", "e.c4v", "g.c4v");
    const commits = [
      {
        values: [
          "a.c4v -> x.c4v",
          "b.c4v -> gone.c4v",
          "f.c4v -> e.c4v",
          "nowhere.c4v -> g.c4v",
          "malformed",
          "p.c4v -> q.c4v -> r.c4v",
        ],
      },
    ];
    expect(recordedMovesOf(commits, before, after)).toEqual({});
  });

  test("leaves out a file moved back, one created meanwhile and moves onto one target", () => {
    const before = files("a.c4v", "m.c4v", "n.c4v");
    const after = files("a.c4v", "t.c4v", "z.c4v");
    const commits = [
      // `a` moved and moved back.
      { values: ["a.c4v -> b.c4v", "m.c4v -> t.c4v"] },
      { values: ["b.c4v -> a.c4v", "n.c4v -> t2.c4v"] },
      // `t2` was created meanwhile by the move of `n`: a later move of it continues `n`'s chain,
      // and `n` and `m` then both end on `t`, so neither counts.
      { values: ["t2.c4v -> t.c4v"] },
    ];
    expect(recordedMovesOf(commits, before, after)).toEqual({});
    // A file created meanwhile under a moved-away name is no move of the input.
    const created = [{ values: ["m.c4v -> z.c4v"] }, { values: ["m.c4v -> t.c4v"] }];
    expect(recordedMovesOf(created, files("m.c4v"), files("z.c4v", "t.c4v"))).toEqual({
      "m.c4v": "z.c4v",
    });
  });
});

describe("undoneMoves", () => {
  const files = (...paths: string[]) => new Set(paths);

  test("reverses the commits and each move, a malformed value kept", () => {
    expect(
      undoneMoves([{ values: ["a.c4v -> b.c4v"] }, { values: ["b.c4v -> c.c4v", "malformed"] }]),
    ).toEqual([{ values: ["c.c4v -> b.c4v", "malformed"] }, { values: ["b.c4v -> a.c4v"] }]);
  });

  test("composes the moves between two runs from one start (base undone, then head)", () => {
    // From the merge base (`a`, `x`, `keep`): the base moved `a -> b -> c`, the head moved `a -> h`
    // and `x -> y`; base → head is `c -> h` and `x -> y`.
    const base = files("c.c4v", "x.c4v", "keep.c4v");
    const head = files("h.c4v", "y.c4v", "keep.c4v");
    const towardBase = [{ values: ["a.c4v -> b.c4v"] }, { values: ["b.c4v -> c.c4v"] }];
    const towardHead = [{ values: ["a.c4v -> h.c4v", "x.c4v -> y.c4v"] }];
    expect(recordedMovesOf([...undoneMoves(towardBase), ...towardHead], base, head)).toEqual({
      "c.c4v": "h.c4v",
      "x.c4v": "y.c4v",
    });
    // Head onto base: the head's moves undone, then the base's.
    expect(recordedMovesOf([...undoneMoves(towardHead), ...towardBase], head, base)).toEqual({
      "h.c4v": "c.c4v",
      "y.c4v": "x.c4v",
    });
  });
});

describe("proposalMoves", () => {
  /** A workspace whose `trailersBetween` answers `commits` for the moved-path trailer. */
  function workspaceOf(commits: { commit: string; values: string[] }[]) {
    const calls: unknown[][] = [];
    const workspace = {
      trailersBetween: async (from: string | null, to: string, key: string) => {
        calls.push([from, to, key]);
        return commits;
      },
    } as unknown as GitWorkspace;
    return { workspace, calls };
  }

  test("reads the app's commits of the range only, never a push's (ADR-0024)", async () => {
    const { workspace, calls } = workspaceOf([
      { commit: "c1", values: ["a.c4v -> b.c4v"] },
      { commit: "pushed", values: ["x.c4v -> y.c4v"] },
    ]);
    const appCommits = new Map([["c1", false]]);
    expect(await proposalMoves(workspace, { from: "base", to: "head" }, appCommits)).toEqual([
      { values: ["a.c4v -> b.c4v"] },
    ]);
    expect(calls).toEqual([["base", "head", MOVED_PATH_TRAILER]]);
  });

  test("none without a base, for an empty range or without app commits", async () => {
    const { workspace, calls } = workspaceOf([{ commit: "c1", values: ["a.c4v -> b.c4v"] }]);
    const appCommits = new Map([["c1", false]]);
    expect(await proposalMoves(workspace, { from: null, to: "head" }, appCommits)).toEqual([]);
    expect(await proposalMoves(workspace, { from: "head", to: "head" }, appCommits)).toEqual([]);
    expect(await proposalMoves(workspace, { from: "base", to: "head" }, new Map())).toEqual([]);
    expect(calls).toEqual([]);
  });
});

test.each([
  ["element:erp -> element:sap", ["element:erp", "element:sap"]],
  [
    "departments/lager/Neue Anleitung.md -> departments/lager/a b.md",
    ["departments/lager/Neue Anleitung.md", "departments/lager/a b.md"],
  ],
  ["a -> b -> c", undefined],
  ["a->b", undefined],
  [" -> b", undefined],
  ["a -> ", undefined],
  ["", undefined],
])("a trailer value %j", (value, arrow) => {
  expect(arrowOf(value)).toEqual(arrow);
});
