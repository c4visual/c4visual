// The versions of a document's text (ADR-0049 §7) over REST on real git repositories: through renames, moves, merges, pushes and versions
// that cannot be read. The rules of the graph alone: document-history.test.ts; where a walk gives up: document-walk.test.ts.
import { contentIdOf } from "@c4visual/model";
import { describe, expect, test, vi } from "vitest";
import { documentApprovals, pushedMerges } from "../src/db/schema.ts";
import {
  ADOPTER,
  commit,
  counting,
  DOCUMENT,
  EINKAUF,
  einkauf,
  intoMain,
  latin1,
  linkTo,
  pushed,
  renameDocument,
  rows,
  SCENARIO,
  type Started,
  scenario,
  TEXT_FILE,
  textAt,
  useApprovals,
  versionsAt,
  withSecond,
} from "./document-approvals-fixtures.ts";
import { writeCommits } from "./git-seed.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const { start } = useApprovals();

describe("the versions of a text", () => {
  test("a move that nobody recorded ends the history and says so", async () => {
    const s = await start();
    const moved = "departments/einkauf/teil.c4v";
    const [away] = await writeCommits(s.repoPath, [
      {
        ref: "main",
        parent: s.main,
        files: {
          [EINKAUF]: 'department einkauf "Einkauf" {\n}\n',
          [moved]: einkauf(),
          [TEXT_FILE]: "Neu.\n",
        },
      },
    ]);
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([away]);
    expect(complete).toBe(false);
  });

  test("a document declared for an old file starts with its declaration", async () => {
    const s = await start();
    const [file, declared] = await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { "departments/einkauf/alt.md": "Lange da.\n" } },
      {
        ref: "main",
        parent: 0,
        files: {
          [EINKAUF]: einkauf().replace(
            /}\n}\n$/,
            '}\n  document alt "Alt" { kind test_case  file "alt.md" }\n}\n',
          ),
        },
      },
    ]);
    expect(file).toBeDefined();
    const { versions, complete } = await versionsAt(s, "main", "document:einkauf.alt");
    expect(versions.map(({ commit }) => commit)).toEqual([declared]);
    expect(complete).toBe(true);
  });
});

describe("renames on both sides of a merge", () => {
  test("renamed on main, there and back in the scenario: the approval stays, nothing is stored", async () => {
    const s = await start();
    const given = await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    await scenario(s);
    await renameDocument(s, "main", "bestellen", "bestellung");
    await renameDocument(s, SCENARIO, "bestellen", "bestellung");
    await renameDocument(s, SCENARIO, "bestellung", "bestellen");
    await commit(s, s.expert, SCENARIO, { "catalog/stoerungen.md": "Anders.\n" });
    const stored = await rows(s);
    await intoMain(s, s.expert);
    expect(await rows(s)).toEqual(stored);
    expect((await textAt(s, "main", "document:einkauf.bestellung")).approval).toMatchObject({
      state: "approved",
      commit: given,
    });
  });

  test("the same rename on both sides keeps the older versions", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    await scenario(s);
    await renameDocument(s, "main", "bestellen", "bestellung");
    await renameDocument(s, SCENARIO, "bestellen", "bestellung");
    await commit(s, s.both, SCENARIO, { [TEXT_FILE]: "Zwei.\n" });
    await intoMain(s, s.expert);
    const { versions, complete } = await versionsAt(s, "main", "document:einkauf.bestellung");
    expect(versions.map(({ content }) => content)).toEqual(
      ["Zwei.\n", "Eins.\n", "Alt.\n"].map(contentIdOf),
    );
    expect(complete).toBe(true);
    // Each version can be read again under the key it had then.
    const texts = await Promise.all(
      versions.map(({ commit, document }) => textAt(s, commit, document)),
    );
    expect(texts.map(({ text }) => text)).toEqual(["Zwei.\n", "Eins.\n", "Alt.\n"]);
    expect(versions.at(-1)?.document).toBe("document:einkauf.bestellen");
  });

  test.each(["alt", "zalt"])(
    "a scenario deletes one document and renames %s onto its key: nothing is let in again",
    async (id) => {
      const s = await start();
      await commit(s, s.both, "main", {
        [EINKAUF]: withSecond(id, "zweite.md"),
        "departments/einkauf/zweite.md": "Zweite.\n",
      });
      await scenario(s);
      const only = einkauf({ id, file: "zweite.md", describes: " " });
      await commit(s, s.expert, SCENARIO, { [EINKAUF]: only }, { delete: [TEXT_FILE] });
      const renamed = einkauf({ file: "zweite.md", describes: " " });
      await renameDocument(s, SCENARIO, id, "bestellen", renamed);
      const stored = await rows(s);
      await intoMain(s, s.expert);
      expect(await rows(s)).toEqual(stored);
      expect((await textAt(s, "main")).approval).toMatchObject({ person: "Kai Keyuser" });
    },
  );

  test("a new document under a key freed in the same scenario has no version of the renamed one", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    await scenario(s);
    await renameDocument(s, SCENARIO, "bestellen", "bestellung");
    await commit(s, s.expert, SCENARIO, {
      [EINKAUF]: withSecond("bestellen", "neu.md", einkauf({ id: "bestellung" })),
      "departments/einkauf/neu.md": "Ganz neu.\n",
    });
    const merged = await intoMain(s, s.expert);
    const fresh = await versionsAt(s, "main");
    expect(fresh.versions.map(({ commit }) => commit)).toEqual([merged]);
    expect(fresh.complete).toBe(true);
    const old = await versionsAt(s, "main", "document:einkauf.bestellung");
    expect(old.versions.map(({ content }) => content)).toEqual(
      ["Freigegeben.\n", "Alt.\n"].map(contentIdOf),
    );
  });
});

describe("a history that cannot be read completely says so", () => {
  test("an id renamed in its file by a push", async () => {
    const s = await start();
    const [, renamed] = await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Zwei.\n" } },
      { ref: "main", parent: 0, files: { [EINKAUF]: einkauf({ id: "bestellung" }) } },
    ]);
    const { versions, complete } = await versionsAt(s, "main", "document:einkauf.bestellung");
    expect(versions.map(({ commit }) => commit)).toEqual([renamed]);
    expect(complete).toBe(false);
  });

  test("not for a new document that shares its id with another department's, or its text with one", async () => {
    const s = await start();
    await writeCommits(s.repoPath, [
      {
        ref: "main",
        parent: s.main,
        files: {
          "departments/vertrieb/vertrieb.c4v":
            'department vertrieb "Vertrieb" {\n  document bestellen "B" { kind test_case  file "b.md" }\n}\n',
          "departments/vertrieb/b.md": "Alt.\n",
        },
      },
    ]);
    const { versions, complete } = await versionsAt(s, "main", "document:vertrieb.bestellen");
    expect(versions).toHaveLength(1);
    expect(complete).toBe(true);
  });

  test("a version with broken syntax is passed over", async () => {
    const s = await start();
    const [author] = await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Neu.\n" }, author: ADOPTER },
      {
        ref: "main",
        parent: 0,
        files: { [EINKAUF]: einkauf().replace("document bestellen ", "document ") },
      },
      {
        ref: "main",
        parent: 1,
        files: { [EINKAUF]: einkauf().replace('file "bestellen.md"', 'file "bestellen.md') },
      },
      { ref: "main", parent: 2, files: { [EINKAUF]: einkauf() } },
    ]);
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([author, s.main]);
    expect(complete).toBe(true);
    expect((await textAt(s, "main")).approval).toMatchObject({ commit: author });
  });

  test("a version that is not UTF-8 is passed over, and stops no sweep", async () => {
    const s = await start();
    const latin = latin1('department vertrieb "Übersee" {\n}\n');
    const [bad, good] = (await writeCommits(s.repoPath, [
      {
        ref: "main",
        parent: s.main,
        files: { [TEXT_FILE]: "Neu.\n" },
        entries: { "departments/vertrieb/v.c4v": latin },
      },
      {
        ref: "main",
        parent: 0,
        files: { "departments/vertrieb/v.c4v": 'department vertrieb "V" {\n}\n' },
      },
      { ref: "refs/tags/snapshot/alt", parent: s.main, entries: { "departments/x.c4v": latin } },
      { ref: "refs/tags/snapshot/neu", parent: s.main, files: { [TEXT_FILE]: "Snapshot.\n" } },
    ])) as [string, string];
    const answer = await textAt(s, "main");
    expect(answer.approval).toMatchObject({ commit: bad });
    // Its facts cannot be read there: then as they are in this version.
    expect(answer.basis).toMatchObject([{ commit: good }]);
    await s.app.documentApprovals.sweep();
    const contents = (await rows(s)).map(({ content }) => content);
    expect(contents).toEqual(expect.arrayContaining(["Neu.\n", "Snapshot.\n"].map(contentIdOf)));
  });

  test("a declaring file that was not UTF-8 for a while", async () => {
    const s = await start();
    const latin = latin1(einkauf({ describes: " " }));
    const [first] = await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Eins.\n" } },
      { ref: "main", parent: 0, entries: { [EINKAUF]: latin } },
      { ref: "main", parent: 1, files: { [EINKAUF]: einkauf() } },
    ]);
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([first, s.main]);
    expect(complete).toBe(true);
  });

  test("an author's address that only looks like one of the app", async () => {
    const s = await start();
    const author = { name: "X", email: `${"-".repeat(36)}@users.c4visual.invalid` };
    await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Neu.\n" }, author },
    ]);
    expect((await textAt(s, "main")).approval).toMatchObject({ person: null });
  });
});

describe("pushed commits", () => {
  test("a rename a pushed commit only claims is none: no version, approval or printed code follows it", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    const old = (await s.workspace.resolve("main")) as string;
    const key = "document:einkauf.beschaffen";
    const [head] = (await writeCommits(s.repoPath, [
      {
        ref: "main",
        parent: old,
        files: { [EINKAUF]: einkauf({ id: "beschaffen" }) },
        message: `Umbenannt\n\nC4visual-Origin: editor\nC4visual-Renamed-Key: ${DOCUMENT} -> ${key}\n`,
      },
    ])) as [string];
    await pushed(s, s.expert, "main", old, head);
    expect((await textAt(s, "main", key)).approval).toMatchObject({
      state: "taken-over",
      person: "Eva Expertin",
      commit: head,
    });
    const { versions, complete } = await versionsAt(s, "main", key);
    expect(versions.map(({ commit }) => commit)).toEqual([head]);
    expect(complete).toBe(false);
    expect((await linkTo(s, DOCUMENT)).main).toBeNull();
  });

  test("the version of a pushed text names who pushed it, also from a later commit of the push", async () => {
    const s = await start();
    const [text, head] = (await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Gepusht.\n" } },
      { ref: "main", parent: 0, files: { "catalog/stoerungen.md": "Anders.\n" } },
    ])) as [string, string];
    await pushed(s, s.both, "main", s.main, head);
    const { approval } = await textAt(s, "main");
    expect(approval).toMatchObject({ person: "Kai Keyuser", commit: head, channel: "git" });
    const { versions } = await versionsAt(s, "main");
    expect(versions[0]).toMatchObject({ commit: text, approval });
    expect(versions[1]?.approval).toMatchObject({ commit: s.main });
  });

  test("a pushed `git pull` loses none of main's own versions", async () => {
    const s = await start();
    const one = await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    const two = await commit(s, s.both, "main", { [TEXT_FILE]: "Zwei.\n" });
    const local = { name: "Lokal", email: "lokal@example.com" };
    const files = { "catalog/organization.c4v": 'company m "M" { }\n' };
    const [, pull] = (await writeCommits(s.repoPath, [
      { ref: "refs/heads/proposal/lokal", parent: s.main, files, author: local },
      {
        ref: "main",
        parent: 0,
        merge: two,
        files: { ...files, [TEXT_FILE]: "Zwei.\n" },
        author: local,
      },
    ])) as [string, string];
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([two, one, s.main]);
    expect(complete).toBe(true);
    // Without its record the text is still its author's, not the one's who pulled.
    await s.server.db.delete(documentApprovals);
    await s.app.documentApprovals.sweep();
    const stored = (await rows(s)).filter(({ document }) => document === DOCUMENT);
    expect(stored.map(({ commit }) => commit)).toEqual([two]);
    expect(pull).not.toBe(two);
  });
});

describe("merges made with a git client", () => {
  const LOCAL = { name: "Lokal", email: "lokal@example.com" };
  /** Two versions of main, and a merge of them with a text changed elsewhere, pushed by the Expert. */
  const mergedOutside = async (s: Started, text: string, mainFirst: boolean) => {
    const one = await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    const two = await commit(s, s.both, "main", { [TEXT_FILE]: "Zwei.\n" });
    const [side] = (await writeCommits(s.repoPath, [
      { ref: null, parent: s.main, files: { [TEXT_FILE]: "Lokal.\n" }, author: LOCAL },
    ])) as [string];
    const [parent, merge] = mainFirst ? [two, side] : [side, two];
    const [merged] = (await writeCommits(s.repoPath, [
      { ref: "main", parent, merge, files: { [TEXT_FILE]: text }, author: LOCAL },
    ])) as [string];
    await pushed(s, s.expert, "main", two, merged);
    return { one, two, merged };
  };

  test.each([
    ["the branch's text, main first", "Lokal.\n", true],
    ["the branch's text, main second", "Lokal.\n", false],
    ["a text of both, main first", "Beides.\n", true],
    ["a text of both, main second", "Beides.\n", false],
  ])("%s: main's own versions stay listed", async (_, text, mainFirst) => {
    const s = await start();
    const { one, two, merged } = await mergedOutside(s, text, mainFirst);
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([merged, two, one, s.main]);
    expect(versions.map(({ approval }) => approval?.state)).toEqual([
      "taken-over",
      "approved",
      "approved",
      "taken-over",
    ]);
    expect(complete).toBe(true);
  });

  test("a scenario merged on an older main, then `git pull`: main's versions stay listed", async () => {
    const s = await start();
    await scenario(s);
    const theirs = await commit(s, s.expert, SCENARIO, { "catalog/stoerungen.md": "Anders.\n" });
    const one = await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    const two = await commit(s, s.both, "main", { [TEXT_FILE]: "Zwei.\n" });
    const files = { "catalog/stoerungen.md": "Anders.\n" };
    const [, pull] = (await writeCommits(s.repoPath, [
      { ref: null, parent: s.main, merge: theirs, files, author: LOCAL },
      {
        ref: "main",
        parent: 0,
        merge: two,
        files: { ...files, [TEXT_FILE]: "Zwei.\n" },
        author: LOCAL,
      },
    ])) as [string, string];
    await pushed(s, s.expert, "main", two, pull);
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([two, one, s.main]);
    expect(complete).toBe(true);
  });

  test.each(["main", SCENARIO])(
    "the other branch merged into a local commit of %s: its own versions stay listed",
    async (ref) => {
      const s = await start();
      await scenario(s);
      const other = ref === "main" ? SCENARIO : "main";
      const theirs = await commit(s, s.expert, other, { "catalog/stoerungen.md": "Anders.\n" });
      const one = await commit(s, s.both, ref, { [TEXT_FILE]: "Eins.\n" });
      const two = await commit(s, s.both, ref, { [TEXT_FILE]: "Zwei.\n" });
      const files = { "catalog/organization.c4v": 'company m "M" { }\n' };
      const merged = (
        await writeCommits(s.repoPath, [
          { ref: null, parent: two, files, author: LOCAL },
          {
            ref,
            parent: 0,
            merge: theirs,
            files: { "catalog/stoerungen.md": "Anders.\n" },
            author: LOCAL,
          },
        ])
      )[1] as string;
      await pushed(s, s.expert, ref, two, merged);
      for (const recorded of [true, false]) {
        if (!recorded) await s.server.db.delete(pushedMerges);
        const again = await commit(s, s.expert, ref, { "catalog/x.c4v": `// ${recorded}\n` });
        expect(again).not.toBe(merged);
        const { versions, complete } = await versionsAt(s, ref);
        expect(
          versions.map(({ commit }) => commit),
          `recorded ${recorded}`,
        ).toEqual([two, one, s.main]);
        expect(complete).toBe(true);
      }
    },
  );

  test("many of them cost no git process each", async () => {
    const processes: string[] = [];
    const s = await start({ runner: counting(processes) });
    let main = await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    const entries: Parameters<typeof writeCommits>[1][number][] = [];
    for (let index = 0; index < 30; index++) {
      const files = { "catalog/organization.c4v": `company m "M${index}" { }\n` };
      const at = entries.length;
      entries.push(
        { ref: null, parent: index === 0 ? s.main : at - 1, files, author: LOCAL },
        {
          ref: "main",
          parent: at,
          merge: index === 0 ? main : at - 1,
          files: { ...files, [TEXT_FILE]: "Eins.\n" },
          author: LOCAL,
        },
      );
    }
    const old = main;
    main = (await writeCommits(s.repoPath, entries)).at(-1) as string;
    await pushed(s, s.expert, "main", old, main);
    await textAt(s, "main");
    processes.length = 0;
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([old, s.main]);
    expect(complete).toBe(true);
    expect(processes.length).toBeLessThan(25);
  });

  test("where nobody knows the ref's own side, a text of both says that one is left out", async () => {
    const s = await start();
    await writeCommits(s.repoPath, [
      { ref: null, parent: s.main, files: { [TEXT_FILE]: "Lokal.\n" }, author: LOCAL },
      { ref: null, parent: s.main, files: { [TEXT_FILE]: "Main.\n" } },
      { ref: "main", parent: 0, merge: 1, files: { [TEXT_FILE]: "Beides.\n" } },
    ]);
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions).toHaveLength(3);
    expect(complete).toBe(false);
  });

  test("where nobody knows the ref's own side, what is left out is said", async () => {
    const s = await start();
    const [side, , merged] = (await writeCommits(s.repoPath, [
      { ref: null, parent: s.main, files: { [TEXT_FILE]: "Zweig.\n" }, author: LOCAL },
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Main.\n" } },
      { ref: "main", parent: 1, merge: 0, files: { [TEXT_FILE]: "Zweig.\n" } },
    ])) as [string, string, string];
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([side, s.main]);
    expect(complete).toBe(false);
    expect((await textAt(s, "main")).approval).toMatchObject({ commit: side });
    expect(merged).not.toBe(side);
  });
});

describe("after a version that cannot be read", () => {
  test("the versions before it stay, also when the text has a new file name", async () => {
    const s = await start();
    const one = await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    const two = await commit(s, s.both, "main", { [TEXT_FILE]: "Zwei.\n" });
    const named = einkauf({ file: "neu.md" });
    const [, repaired] = (await writeCommits(s.repoPath, [
      {
        ref: "main",
        parent: two,
        files: {
          [EINKAUF]: named.replace("document bestellen ", "document "),
          "departments/einkauf/neu.md": "Drei.\n",
        },
        delete: [TEXT_FILE],
      },
      { ref: "main", parent: 0, files: { [EINKAUF]: named } },
    ])) as [string, string];
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([repaired, two, one, s.main]);
    expect(complete).toBe(true);
  });

  test("the text of a push before it keeps who pushed it", async () => {
    const s = await start();
    const broken = einkauf().replace("document bestellen ", "document ");
    const [, first, , second] = (await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Eins.\n" } },
      { ref: "main", parent: 0, files: { "catalog/stoerungen.md": "Anders.\n" } },
      { ref: "main", parent: 1, files: { [EINKAUF]: broken, [TEXT_FILE]: "Zwei.\n" } },
      { ref: "main", parent: 2, files: { [EINKAUF]: einkauf() } },
    ])) as [string, string, string, string];
    await pushed(s, s.both, "main", s.main, first);
    await pushed(s, s.expert, "main", first, second);
    const { versions } = await versionsAt(s, "main");
    expect(versions.map(({ approval }) => approval?.person)).toEqual([
      "Eva Expertin",
      "Kai Keyuser",
      null,
    ]);
  });
});

describe("a rename in a scenario while main moves on", () => {
  const moveMain = (s: Started) =>
    commit(s, s.expert, "main", { "catalog/stoerungen.md": "Inzwischen.\n" });

  test("with a new text in a new file: main's versions stay listed", async () => {
    const s = await start();
    const given = await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    await scenario(s);
    await renameDocument(s, SCENARIO, "bestellen", "bestellung");
    await commit(
      s,
      s.expert,
      SCENARIO,
      {
        [EINKAUF]: einkauf({ id: "bestellung", file: "neu.md" }),
        "departments/einkauf/neu.md": "Neu.\n",
      },
      { delete: [TEXT_FILE] },
    );
    await moveMain(s);
    const merged = await intoMain(s, s.expert);
    const { versions, complete } = await versionsAt(s, "main", "document:einkauf.bestellung");
    expect(versions.map(({ commit }) => commit)).toEqual([merged, given, s.main]);
    expect(complete).toBe(true);
  });

  test("a new document under the old id and the old file name has none of the old versions", async () => {
    const s = await start();
    const given = await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    await scenario(s);
    const alt = "departments/einkauf/alt.md";
    await commit(
      s,
      s.expert,
      SCENARIO,
      { [EINKAUF]: einkauf({ id: "alt", file: "alt.md" }), [alt]: "Freigegeben.\n" },
      {
        delete: [TEXT_FILE],
        renamedKeys: { [DOCUMENT]: "document:einkauf.alt" },
        movedPaths: { [TEXT_FILE]: alt },
      },
    );
    await commit(s, s.expert, SCENARIO, {
      [EINKAUF]: withSecond("bestellen", "bestellen.md", einkauf({ id: "alt", file: "alt.md" })),
      [TEXT_FILE]: "Ganz neu.\n",
    });
    await moveMain(s);
    const merged = await intoMain(s, s.expert);
    const fresh = await versionsAt(s, "main");
    expect(fresh.versions.map(({ commit }) => commit)).toEqual([merged]);
    expect(fresh.complete).toBe(true);
    const old = await versionsAt(s, "main", "document:einkauf.alt");
    expect(old.versions.map(({ commit }) => commit)).toEqual([given, s.main]);
  });
});

test("a commit of a computer whose clock is ahead comes after everything that contains it", async () => {
  const s = await start();
  const [ahead, , , head] = await writeCommits(s.repoPath, [
    { ref: null, parent: s.main, files: { "x.txt": "a" }, time: 4_000_000_000 },
    { ref: null, parent: s.main, merge: 0, files: { "x.txt": "a" } },
    { ref: null, parent: 1, files: { "x.txt": "b" } },
    { ref: "main", parent: 2, merge: 0, files: { "x.txt": "c" } },
  ]);
  const order = [...(await s.app.models.commitParents(head as string)).keys()];
  expect(order.slice(-2)).toEqual([ahead, s.main]);
});

test("a history longer than what is read still lists the text at hand", async () => {
  const s = await start();
  const [text] = await writeCommits(s.repoPath, [
    { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Eins.\n" } },
    ...Array.from({ length: 1100 }, (_, index) => ({
      ref: "main",
      parent: index,
      files: { [EINKAUF]: withSecond(`nachbar${index % 5}`, "bestellen.md") },
    })),
  ]);
  const { versions, complete } = await versionsAt(s, "main");
  expect(versions.map(({ commit }) => commit)).toEqual([text]);
  expect(complete).toBe(false);
});

test("the versions among many neighbours cost a few git processes, not some for each", async () => {
  const processes: string[] = [];
  const s = await start({ runner: counting(processes) });
  await writeCommits(s.repoPath, [
    ...Array.from({ length: 40 }, (_, index) => ({
      ref: "main",
      parent: index === 0 ? s.main : index - 1,
      files: {
        [EINKAUF]: withSecond(`nachbar${index}`, "bestellen.md"),
        ...(index % 4 === 0 ? { [TEXT_FILE]: `Stand ${index}.\n` } : {}),
      },
    })),
  ]);
  await textAt(s, "main");
  processes.length = 0;
  const { versions, complete } = await versionsAt(s, "main");
  expect(versions).toHaveLength(11);
  expect(complete).toBe(true);
  expect(processes.length).toBeLessThan(15);
});
