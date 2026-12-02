import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { GitWorkspace, WorkspaceError } from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import { anna, emptyRepo, files, joerg, mustCommit, rawGit, tempDir } from "./helpers";

// Every test spawns several git processes; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

const CONFIG = '{ "dslVersion": "0", "defaultLocale": "de" }\n';
const SYSTEMS = 'system erp "ERP" {\n  // Kommentar\n}\n';
const EINKAUF = 'department einkauf "Einkauf" {}\n';
const O2C = '<?xml version="1.0" encoding="UTF-8"?>\n<definitions id="o2c"/>\n';

async function seed(workspace: GitWorkspace): Promise<string> {
  return mustCommit(workspace, "main", null, {
    upsert: files({
      "c4visual.json": CONFIG,
      "catalog/systems.c4v": SYSTEMS,
      "departments/einkauf/einkauf.c4v": EINKAUF,
      "departments/vertrieb/processes/o2c.bpmn": O2C,
    }),
  });
}

async function errorOf(promise: Promise<unknown>): Promise<WorkspaceError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(WorkspaceError);
  return error as WorkspaceError;
}

describe("opening repositories", () => {
  test("init creates a bare repository whose HEAD names main", async () => {
    const workspace = await emptyRepo();

    expect(await rawGit(workspace.gitDir, ["rev-parse", "--is-bare-repository"])).toBe("true\n");
    expect(await rawGit(workspace.gitDir, ["symbolic-ref", "HEAD"])).toBe("refs/heads/main\n");
  });

  test("open accepts a bare repository created with git init --bare", async () => {
    const dir = join(await tempDir(), "plain.git");
    await rawGit(undefined, ["init", "--bare", "--quiet", dir]);

    const workspace = await GitWorkspace.open(dir);

    expect(await workspace.listBranches()).toEqual([]);
  });

  test("open rejects directories that are not bare repositories", async () => {
    const empty = await tempDir();
    const nonBare = join(await tempDir(), "checkout");
    await mkdir(nonBare);
    await rawGit(undefined, ["init", "--quiet", nonBare]);

    expect((await errorOf(GitWorkspace.open(empty))).code).toBe("not-a-repository");
    expect((await errorOf(GitWorkspace.open(join(nonBare, ".git")))).code).toBe("not-a-repository");
  });
});

describe("empty repository", () => {
  test("has no branches, tags or commits", async () => {
    const workspace = await emptyRepo();

    expect(await workspace.listBranches()).toEqual([]);
    expect(await workspace.listTags()).toEqual([]);
    expect(await workspace.resolve("main")).toBeNull();
    expect(await workspace.readCommit("main")).toBeNull();
    expect((await errorOf(workspace.readFiles("main"))).code).toBe("not-found");
  });

  test("hasRefs: none in an empty repository; a branch, a tag or an archive ref each counts", async () => {
    const workspace = await emptyRepo();
    expect(await workspace.hasRefs()).toBe(false);

    const commit = await seed(workspace);
    expect(await workspace.hasRefs()).toBe(true);

    // Only a tag, then only an archive ref: each alone makes the repository not empty.
    let previous = "refs/heads/main";
    for (const ref of ["refs/tags/snapshot/ist", "refs/archive/scenario/alt"]) {
      await rawGit(workspace.gitDir, ["update-ref", ref, commit]);
      await rawGit(workspace.gitDir, ["update-ref", "-d", previous]);
      expect(await workspace.hasRefs(), ref).toBe(true);
      expect(await workspace.listBranches(), ref).toEqual([]);
      previous = ref;
    }
    await rawGit(workspace.gitDir, ["update-ref", "-d", previous]);
    expect(await workspace.hasRefs()).toBe(false);
  });

  test("listAllRefs: every ref of every namespace, sorted; null for a ref without a commit", async () => {
    const workspace = await emptyRepo();
    expect(await workspace.listAllRefs()).toEqual([]);

    const commit = await seed(workspace);
    const blob = (await rawGit(workspace.gitDir, ["rev-parse", `${commit}:c4visual.json`])).trim();
    for (const ref of ["refs/tags/snapshot/ist", "refs/archive/scenario/alt", "refs/demo/main"]) {
      await rawGit(workspace.gitDir, ["update-ref", ref, commit]);
    }
    await rawGit(workspace.gitDir, ["update-ref", "refs/notes/x", blob]);
    expect(await workspace.listAllRefs()).toEqual([
      { ref: "refs/archive/scenario/alt", commit },
      { ref: "refs/demo/main", commit },
      { ref: "refs/heads/main", commit },
      { ref: "refs/notes/x", commit: null },
      { ref: "refs/tags/snapshot/ist", commit },
    ]);
  });

  test("first commit with expectedParent null creates the branch", async () => {
    const workspace = await emptyRepo();

    const result = await workspace.commit({
      ref: "main",
      expectedParent: null,
      changes: { upsert: files({ "c4visual.json": CONFIG }) },
      author: joerg,
      message: "Arbeitsbereich angelegt",
    });

    expect(result.status).toBe("committed");
    if (result.status !== "committed") return;
    expect(result.ref).toBe("refs/heads/main");
    expect(await workspace.resolve("main")).toBe(result.commit);
    expect(await workspace.readFiles("main")).toEqual(files({ "c4visual.json": CONFIG }));
    const info = await workspace.readCommit(result.commit);
    expect(info).toEqual({
      id: result.commit,
      tree: result.tree,
      parents: [],
      author: {
        name: "Jörg Müller",
        email: "joerg.mueller@example.com",
        date: "2026-11-04T10:00:00.000Z",
        timezone: "+0000",
      },
      committer: {
        name: "Jörg Müller",
        email: "joerg.mueller@example.com",
        date: "2026-11-04T10:00:00.000Z",
        timezone: "+0000",
      },
      message: "Arbeitsbereich angelegt\n",
    });
  });

  test("a second first commit conflicts", async () => {
    const workspace = await emptyRepo();
    const first = await seed(workspace);

    const result = await workspace.commit({
      ref: "main",
      expectedParent: null,
      changes: { upsert: files({ "c4visual.json": "{}\n" }) },
      author: anna,
      message: "Noch einmal",
    });

    expect(result).toEqual({
      status: "conflict",
      ref: "refs/heads/main",
      expected: null,
      actual: first,
    });
    expect(await workspace.resolve("main")).toBe(first);
  });

  test("a first commit may be empty", async () => {
    const workspace = await emptyRepo();

    const commit = await mustCommit(workspace, "main", null, {});

    expect(await workspace.readFiles(commit)).toEqual(new Map());
    expect((await workspace.readCommit(commit))?.tree).toBe(
      "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
    );
  });
});

describe("reading and committing files", () => {
  test("round trip: upsert, modify, delete with nested paths", async () => {
    const workspace = await emptyRepo();
    const first = await seed(workspace);
    expect(await workspace.readFiles("main")).toEqual(
      files({
        "c4visual.json": CONFIG,
        "catalog/systems.c4v": SYSTEMS,
        "departments/einkauf/einkauf.c4v": EINKAUF,
        "departments/vertrieb/processes/o2c.bpmn": O2C,
      }),
    );

    const changedSystems = `${SYSTEMS}system mes "MES" {}\n`;
    const second = await mustCommit(workspace, "main", first, {
      upsert: files({
        "catalog/systems.c4v": changedSystems,
        "departments/vertrieb/vertrieb.c4v": 'department vertrieb "Vertrieb" {}\n',
      }),
      delete: ["departments/einkauf/einkauf.c4v"],
    });

    const after = await workspace.readFiles("main");
    expect([...after.keys()]).toEqual([
      "c4visual.json",
      "catalog/systems.c4v",
      "departments/vertrieb/processes/o2c.bpmn",
      "departments/vertrieb/vertrieb.c4v",
    ]);
    expect(after.get("catalog/systems.c4v")).toBe(changedSystems);
    expect((await workspace.readCommit("main"))?.parents).toEqual([first]);
    expect(await workspace.resolve("main")).toBe(second);
    // History is untouched.
    expect((await workspace.readFiles(first)).get("departments/einkauf/einkauf.c4v")).toBe(EINKAUF);
    // The emptied directory is gone from the tree.
    const dirs = await rawGit(workspace.gitDir, [
      "ls-tree",
      "-d",
      "--name-only",
      "main:departments",
    ]);
    expect(dirs).toBe("vertrieb\n");
  });

  test("keeps umlauts in content, author and message", async () => {
    const workspace = await emptyRepo();
    const content =
      'masterData stueckliste "Stückliste" {\n  description "Größe, Maße, Übergabe"\n}\n';

    const result = await workspace.commit({
      ref: "main",
      expectedParent: null,
      changes: { upsert: files({ "catalog/masterdata.c4v": content }) },
      author: anna,
      committer: joerg,
      message: "Stückliste ergänzt\n\nÄnderung durch Fachbereich Konstruktion.",
    });

    expect(result.status).toBe("committed");
    expect((await workspace.readFiles("main")).get("catalog/masterdata.c4v")).toBe(content);
    const info = await workspace.readCommit("main");
    expect(info?.author.name).toBe("Anna Weiß");
    expect(info?.committer.name).toBe("Jörg Müller");
    expect(info?.message).toBe("Stückliste ergänzt\n\nÄnderung durch Fachbereich Konstruktion.\n");
  });

  test("stores text with LF line endings", async () => {
    const workspace = await emptyRepo();

    await mustCommit(workspace, "main", null, {
      upsert: files({ "catalog/systems.c4v": "system erp {\r\n}\r\n" }),
    });

    const blob = await rawGit(workspace.gitDir, ["cat-file", "blob", "main:catalog/systems.c4v"]);
    expect(blob).toBe("system erp {\n}\n");
  });

  test("normalizes Windows paths and rejects unsafe paths before writing", async () => {
    const workspace = await emptyRepo();
    const first = await mustCommit(workspace, "main", null, {
      upsert: files({ "catalog\\systems.c4v": SYSTEMS }),
    });
    expect([...(await workspace.readFiles("main")).keys()]).toEqual(["catalog/systems.c4v"]);

    for (const path of ["../outside.c4v", "/etc/x.c4v", "C:\\x.c4v", ".git/config", "a/../../b"]) {
      const error = await errorOf(
        workspace.commit({
          ref: "main",
          expectedParent: first,
          changes: { upsert: files({ [path]: "x" }) },
          author: joerg,
          message: "unsicher",
        }),
      );
      expect(error.code).toBe("invalid-path");
    }
    const deleteError = await errorOf(
      workspace.commit({
        ref: "main",
        expectedParent: first,
        changes: { delete: ["../catalog/systems.c4v"] },
        author: joerg,
        message: "unsicher",
      }),
    );
    expect(deleteError.code).toBe("invalid-path");
    expect(await workspace.resolve("main")).toBe(first);
  });

  test("keeps files that are not workspace files without returning them", async () => {
    const workspace = await emptyRepo();
    const first = await mustCommit(workspace, "main", null, {
      upsert: files({ "README.md": "# Muster\n", "catalog/systems.c4v": SYSTEMS }),
    });
    await mustCommit(workspace, "main", first, { upsert: files({ "c4visual.json": CONFIG }) });

    expect([...(await workspace.readFiles("main")).keys()]).toEqual([
      "c4visual.json",
      "catalog/systems.c4v",
    ]);
    expect(await rawGit(workspace.gitDir, ["cat-file", "blob", "main:README.md"])).toBe(
      "# Muster\n",
    );
  });

  test("deleting a missing file is a no-op", async () => {
    const workspace = await emptyRepo();
    const first = await seed(workspace);

    const second = await mustCommit(workspace, "main", first, { delete: ["catalog/missing.c4v"] });

    expect((await workspace.readCommit(second))?.tree).toBe(
      (await workspace.readCommit(first))?.tree,
    );
  });

  test("rejects contradictory changes and file/directory clashes", async () => {
    const workspace = await emptyRepo();
    const first = await seed(workspace);
    const attempt = (changes: { upsert?: ReadonlyMap<string, string>; delete?: string[] }) =>
      errorOf(
        workspace.commit({
          ref: "main",
          expectedParent: first,
          changes,
          author: joerg,
          message: "x",
        }),
      );

    expect(
      await attempt({
        upsert: files({ "catalog/systems.c4v": "a" }),
        delete: ["catalog\\systems.c4v"],
      }),
    ).toMatchObject({ code: "invalid-changes" });
    expect(
      await attempt({ upsert: files({ "catalog/x.c4v": "a", "catalog\\x.c4v": "b" }) }),
    ).toMatchObject({ code: "invalid-changes" });
    expect(await attempt({ upsert: files({ catalog: "a" }) })).toMatchObject({
      code: "path-conflict",
    });
    expect(await attempt({ upsert: files({ "c4visual.json/x.c4v": "a" }) })).toMatchObject({
      code: "path-conflict",
    });
    expect(await attempt({ delete: ["departments/einkauf"] })).toMatchObject({
      code: "path-conflict",
    });
    expect(await workspace.resolve("main")).toBe(first);
  });

  test("validates refs, parents, identities and messages", async () => {
    const workspace = await emptyRepo();
    const first = await seed(workspace);
    const base = {
      ref: "main",
      expectedParent: first as string | null,
      changes: {},
      author: joerg,
      message: "x",
    };

    for (const ref of ["bad..name", "with space", "HEAD", "-x", "refs/tags/v1", "main.lock"]) {
      expect((await errorOf(workspace.commit({ ...base, ref }))).code).toBe("invalid-ref");
    }
    expect(
      (await errorOf(workspace.commit({ ...base, expectedParent: first.slice(0, 7) }))).code,
    ).toBe("invalid-commit-id");
    expect(
      (await errorOf(workspace.commit({ ...base, expectedParent: "f".repeat(40) }))).code,
    ).toBe("not-found");
    expect(
      (await errorOf(workspace.commit({ ...base, author: { name: " ", email: "a@b" } }))).code,
    ).toBe("invalid-identity");
    expect(
      (await errorOf(workspace.commit({ ...base, author: { name: "A", email: "<a@b>" } }))).code,
    ).toBe("invalid-identity");
    expect((await errorOf(workspace.commit({ ...base, message: " \n" }))).code).toBe(
      "invalid-message",
    );
  });

  test("ignores ambient git environment and global config", async () => {
    const workspace = await emptyRepo();
    const bogus = join(await tempDir(), "bogus");
    vi.stubEnv("GIT_DIR", bogus);
    vi.stubEnv("GIT_INDEX_FILE", join(bogus, "index"));
    vi.stubEnv("GIT_WORK_TREE", bogus);
    vi.stubEnv("GIT_AUTHOR_NAME", "Ambient Author");
    vi.stubEnv("GIT_COMMITTER_EMAIL", "ambient@example.com");
    vi.stubEnv("GIT_CONFIG_PARAMETERS", "'user.name'='Ambient Config'");

    try {
      await seed(workspace);
      const info = await workspace.readCommit("main");
      expect(info?.author.name).toBe("Jörg Müller");
      expect(info?.committer.email).toBe("joerg.mueller@example.com");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("resolving revisions", () => {
  test("accepts full ids, full ref names and short names; not abbreviations", async () => {
    const workspace = await emptyRepo();
    const first = await seed(workspace);
    const tree = (await workspace.readCommit(first))?.tree as string;

    expect(await workspace.resolve(first)).toBe(first);
    expect(await workspace.resolve("refs/heads/main")).toBe(first);
    expect(await workspace.resolve("main")).toBe(first);
    expect(await workspace.resolve(first.slice(0, 12))).toBeNull();
    expect(await workspace.resolve("0".repeat(40))).toBeNull();
    expect(await workspace.resolve(tree)).toBeNull();
    expect(await workspace.resolve("missing")).toBeNull();
    expect((await errorOf(workspace.resolve("main~1"))).code).toBe("invalid-ref");
  });

  test("a short name means the branch before a tag of the same name", async () => {
    const workspace = await emptyRepo();
    const first = await seed(workspace);
    const second = await mustCommit(workspace, "main", first, { delete: ["c4visual.json"] });
    await workspace.createBranch("ambiguous", second);
    await workspace.createTag({ name: "ambiguous", target: first, tagger: joerg, message: "x" });

    expect(await workspace.resolve("ambiguous")).toBe(second);
    expect(await workspace.resolve("refs/tags/ambiguous")).toBe(first);
  });
});

describe("branches and tags", () => {
  test("creates and lists branches; a scenario evolves separately", async () => {
    const workspace = await emptyRepo();
    const first = await seed(workspace);

    const created = await workspace.createBranch("scenario/erp-2027", "main");
    expect(created).toEqual({
      status: "created",
      ref: "refs/heads/scenario/erp-2027",
      commit: first,
    });
    expect(await workspace.createBranch("scenario/erp-2027", "main")).toEqual({
      status: "conflict",
      ref: "refs/heads/scenario/erp-2027",
      expected: null,
      actual: first,
    });

    await mustCommit(workspace, "scenario/erp-2027", first, {
      upsert: files({ "catalog/systems.c4v": 'system erp_neu "ERP 2027" {}\n' }),
    });

    expect((await workspace.listBranches()).map((branch) => branch.name)).toEqual([
      "main",
      "scenario/erp-2027",
    ]);
    expect((await workspace.readFiles("main")).get("catalog/systems.c4v")).toBe(SYSTEMS);
    expect((await workspace.readFiles("scenario/erp-2027")).get("catalog/systems.c4v")).toBe(
      'system erp_neu "ERP 2027" {}\n',
    );
    expect((await errorOf(workspace.createBranch("proposal/1", "missing"))).code).toBe("not-found");
  });

  test("fast-forwards a branch with compare-and-swap; refuses a non-fast-forward", async () => {
    const workspace = await emptyRepo();
    const first = await seed(workspace);
    await workspace.createBranch("proposal/1", first);
    const second = await mustCommit(workspace, "main", first, {
      upsert: files({ "catalog/systems.c4v": 'system erp_neu "ERP 2027" {}\n' }),
    });

    expect(await workspace.fastForwardBranch("proposal/1", first, "main")).toEqual({
      status: "moved",
      ref: "refs/heads/proposal/1",
      commit: second,
    });
    expect(await workspace.resolve("proposal/1")).toBe(second);
    // The branch no longer points to the expected commit: nothing moves.
    expect(await workspace.fastForwardBranch("proposal/1", first, second)).toEqual({
      status: "conflict",
      ref: "refs/heads/proposal/1",
      expected: first,
      actual: second,
    });
    // Back to an ancestor is no fast-forward.
    expect(await workspace.fastForwardBranch("proposal/1", second, first)).toEqual({
      status: "not-fast-forward",
      ref: "refs/heads/proposal/1",
      expected: second,
      target: first,
    });
    expect(await workspace.resolve("proposal/1")).toBe(second);
    expect(await workspace.fastForwardBranch("proposal/2", first, second)).toEqual({
      status: "conflict",
      ref: "refs/heads/proposal/2",
      expected: first,
      actual: null,
    });
    expect((await errorOf(workspace.fastForwardBranch("proposal/1", second, "missing"))).code).toBe(
      "not-found",
    );
  });

  test("creates annotated snapshot tags that are never moved", async () => {
    const workspace = await emptyRepo();
    const first = await seed(workspace);

    const created = await workspace.createTag({
      name: "snapshot/ist-2026-q4",
      target: "main",
      tagger: anna,
      message: "Ist-Stand Q4 2026",
    });
    expect(created.status).toBe("created");
    if (created.status !== "created") return;
    expect(created.commit).toBe(first);

    const second = await mustCommit(workspace, "main", first, { delete: ["c4visual.json"] });
    expect(
      await workspace.createTag({
        name: "refs/tags/snapshot/ist-2026-q4",
        target: second,
        tagger: anna,
        message: "überschreiben",
      }),
    ).toEqual({
      status: "conflict",
      ref: "refs/tags/snapshot/ist-2026-q4",
      expected: null,
      actual: created.tag,
    });

    expect(await workspace.listTags()).toEqual([
      {
        name: "snapshot/ist-2026-q4",
        ref: "refs/tags/snapshot/ist-2026-q4",
        commit: first,
        tag: created.tag,
        tagger: {
          name: "Anna Weiß",
          email: "anna.weiss@example.com",
          date: "2026-11-04T11:30:00.000Z",
          timezone: "+0000",
        },
        message: "Ist-Stand Q4 2026\n",
      },
    ]);
    expect((await workspace.readFiles("snapshot/ist-2026-q4")).has("c4visual.json")).toBe(true);
    const tagObject = await rawGit(workspace.gitDir, ["cat-file", "tag", created.tag]);
    expect(tagObject).toContain("tag snapshot/ist-2026-q4\n");
    expect(tagObject).toContain("tagger Anna Weiß <anna.weiss@example.com> 1793791800 +0000\n");
    expect(tagObject.endsWith("\n\nIst-Stand Q4 2026\n")).toBe(true);
  });

  test("lists lightweight tags too", async () => {
    const workspace = await emptyRepo();
    const first = await seed(workspace);
    await rawGit(workspace.gitDir, ["update-ref", "refs/tags/light", first]);

    expect(await workspace.listTags()).toEqual([
      {
        name: "light",
        ref: "refs/tags/light",
        commit: first,
        tag: null,
        tagger: null,
        message: null,
      },
    ]);
  });

  test("rejects tag names outside refs/tags and malformed names", async () => {
    const workspace = await emptyRepo();
    await seed(workspace);

    for (const name of ["refs/heads/x", "snapshot/bad..name", "snapshot/x.lock", "a:b"]) {
      const error = await errorOf(
        workspace.createTag({ name, target: "main", tagger: anna, message: "x" }),
      );
      expect(error.code).toBe("invalid-ref");
    }
  });
});
