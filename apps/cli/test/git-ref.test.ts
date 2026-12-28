import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { snapshotTagMessage } from "@c4visual/api-contract";
import { type BuildJson, type CliIo, gitMcpContext, run, type ValidationJson } from "@c4visual/cli";
import { createMcpServer } from "@c4visual/mcp";
import { GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { cloneRepository, importHistory, initRepository } from "./git-fixture";
import {
  CLEAN_FILES,
  collector,
  EXAMPLE,
  EXAMPLE_ARG,
  REPO_ROOT,
  readmeDiagnostics,
  runCli,
} from "./helpers";
import { callTool, StreamClientTransport, testClient } from "./mcp-helpers";

/**
 * One fixture for the whole file, written with one `git fast-import`:
 *
 * - `main`: `clean` (the smallest workspace without findings) → `broken` (a syntax error);
 * - `scenario/erp-2027` and `topic/german` (not a managed name, `defaultLocale` de) off `clean`;
 * - `proposal/7` at `broken`; the annotated tag `snapshot/ist-2026` (not written by the app: its
 *   message is the note as it is) and the lightweight tag `v1` on `clean`;
 * - `topic/nested` off `clean`: a second workspace in the folder `ws`, with a syntax error;
 *
 * in the bare repository `company.git`, and `clone`, a `git clone` of it (`main` checked out,
 * `origin/*` remote-tracking).
 */
let fixtureDir: string;
let bare: GitWorkspace;
let cloneDir: string;
let ids: Record<"clean" | "broken" | "scenario" | "german" | "nested", string>;

const CONFIG_EN = '{ "dslVersion": "0", "defaultLocale": "en" }\n';
const CONFIG_DE = '{ "dslVersion": "0", "defaultLocale": "de" }\n';
const SYSTEMS = 'system crm "CRM" {\n}\n';
/** When `snapshot/ist-2026` was tagged, and what `list_refs` says about it. */
const TAGGED_AT = "2026-10-01T08:00:00.000Z";
const IST_2026 = { createdAt: TAGGED_AT, createdBy: "Jörg Müller", note: "Ist 2026" };

beforeAll(async () => {
  fixtureDir = await mkdtemp(join(tmpdir(), "c4visual-cli-git-"));
  bare = await initRepository(join(fixtureDir, "company.git"));
  ids = await importHistory(
    bare,
    {
      clean: {
        branch: "main",
        parent: null,
        upsert: { "c4visual.json": CONFIG_EN, ...CLEAN_FILES },
      },
      broken: {
        branch: "main",
        parent: "clean",
        upsert: { "catalog/broken.c4v": "system erp {\n" },
      },
      scenario: {
        branch: "scenario/erp-2027",
        parent: "clean",
        upsert: { "catalog/systems.c4v": SYSTEMS },
      },
      german: { branch: "topic/german", parent: "clean", upsert: { "c4visual.json": CONFIG_DE } },
      nested: {
        branch: "topic/nested",
        parent: "clean",
        upsert: Object.fromEntries(
          Object.entries({
            "c4visual.json": CONFIG_EN,
            ...CLEAN_FILES,
            "catalog/broken.c4v": "system erp {\n",
          }).map(([path, content]) => [`ws/${path}`, content]),
        ),
      },
    },
    {
      refs: {
        "refs/heads/proposal/7": "broken",
        // A branch named like a demo ref is none (ADR-0035): list_refs never lists it.
        "refs/heads/demo/main": "clean",
        "refs/tags/v1": "clean",
      },
      tags: {
        "snapshot/ist-2026": {
          at: "clean",
          tagger: "Jörg Müller <joerg.mueller@example.com>",
          date: new Date(TAGGED_AT),
          message: "Ist 2026\n",
        },
      },
    },
  );
  cloneDir = join(fixtureDir, "clone");
  await cloneRepository(bare.gitDir, cloneDir);
});

afterAll(async () => {
  // git writes read-only object files; `rm` with `force` handles them on Windows too.
  await rm(fixtureDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** The CLI with the fixture folder as cwd, so the repository prints as `company.git`. */
function cli(argv: readonly string[], cwd = fixtureDir) {
  return runCli(argv, { cwd });
}

describe("validate --ref", () => {
  test("reads the commit from a bare repository and prints its files by their tree paths", async () => {
    const { code, stdout, stderr } = await cli(["validate", "company.git", "--ref", "main"]);

    expect(code).toBe(1);
    expect(stderr).toBe("");
    const lines = stdout.trimEnd().split("\n");
    expect(lines[0]).toBe(
      `Read main (commit ${ids.broken}) from the git repository “company.git”.`,
    );
    expect(lines[1]).toBe("");
    expect(lines[2]).toMatch(/^catalog\/broken\.c4v:1:\d+ {2}\S/);
    expect(stdout).toMatch(/^catalog\/broken\.c4v:1:\d+ {2}Error {2}C4V-SYN-001 {2}\S/m);
    expect(lines.at(-1)).toMatch(/^[1-9]\d* errors?, \d+ warnings?, \d+ infos?$/);
  });

  test("any git revision: ancestry syntax, tags, abbreviated ids", async () => {
    for (const ref of ["main~1", "snapshot/ist-2026", "v1", ids.clean.slice(0, 10)]) {
      const { code, stdout } = await cli(["validate", "company.git", "--ref", ref]);
      expect(code, ref).toBe(0);
      expect(stdout).toBe(
        `Read ${ref} (commit ${ids.clean}) from the git repository “company.git”.\n\n` +
          "0 errors, 0 warnings, 0 infos\n",
      );
    }
  });

  test("--json names the repository, the ref and the commit", async () => {
    const { code, stdout, stderr } = await cli([
      "validate",
      "company.git",
      "--ref=proposal/7",
      "--json",
    ]);

    expect(code).toBe(1);
    expect(stderr).toBe("");
    const json = JSON.parse(stdout) as ValidationJson;
    expect(json).toMatchObject({
      workspace: bare.gitDir,
      ref: "proposal/7",
      commit: ids.broken,
      locale: "en",
      valid: false,
    });
    expect(json.diagnostics).toContainEqual(
      expect.objectContaining({ code: "C4V-SYN-001", file: "catalog/broken.c4v", line: 1 }),
    );
  });

  test("a clone: its top folder (the default) or its .git folder, never the working tree", async () => {
    // A broken file in the working tree only: the folder sees it, --ref does not.
    await writeFile(join(cloneDir, "catalog", "draft.c4v"), "system draft {\n", "utf8");
    try {
      const folder = await cli(["validate", "--json"], cloneDir);
      const fromTop = await cli(["validate", "--ref", "origin/main~1", "--json"], cloneDir);
      const fromGitDir = await cli(["validate", ".git", "--ref", "HEAD", "--json"], cloneDir);
      const tracking = await cli(
        ["validate", "clone", "--ref", "origin/scenario/erp-2027", "--json"],
        fixtureDir,
      );
      // The clone has no local branch scenario/erp-2027: the managed name reads origin's.
      const short = await cli(
        ["validate", "clone", "--ref", "scenario/erp-2027", "--json"],
        fixtureDir,
      );

      expect(JSON.parse(folder.stdout).diagnostics).toContainEqual(
        expect.objectContaining({ file: "catalog/draft.c4v" }),
      );
      expect(fromTop.code).toBe(0);
      expect(JSON.parse(fromTop.stdout)).toMatchObject({ commit: ids.clean, valid: true });
      expect(fromGitDir.code).toBe(1);
      expect(JSON.parse(fromGitDir.stdout)).toMatchObject({ commit: ids.broken, valid: false });
      expect(tracking.code).toBe(0);
      expect(JSON.parse(tracking.stdout)).toMatchObject({ commit: ids.scenario, valid: true });
      expect(short.code).toBe(0);
      expect(JSON.parse(short.stdout)).toMatchObject({
        ref: "scenario/erp-2027",
        commit: ids.scenario,
      });
    } finally {
      await rm(join(cloneDir, "catalog", "draft.c4v"), { force: true });
    }
  });

  test("the language comes from the ref's c4visual.json", async () => {
    const { stdout } = await cli(["validate", "company.git", "--ref", "topic/german"]);

    expect(stdout).toBe(
      `topic/german (Commit ${ids.german}) aus dem Git-Repository „company.git“ gelesen.\n\n` +
        "0 Fehler, 0 Warnungen, 0 Hinweise\n",
    );
  });

  test("an unknown ref, a folder that is no repository or inside a git folder and a missing path exit with 2", async () => {
    const plain = join(fixtureDir, "plain");
    await mkdir(plain, { recursive: true });

    expect(await cli(["validate", "company.git", "--ref", "nope", "--json"])).toEqual({
      code: 2,
      stdout: "",
      stderr: "c4visual: The git repository “company.git” has no commit “nope”.\n",
    });
    // Never an option of git.
    expect((await cli(["validate", "company.git", "--ref=--all"])).stderr).toBe(
      "c4visual: The git repository “company.git” has no commit “--all”.\n",
    );
    expect(await cli(["validate", "plain", "--ref", "main"])).toEqual({
      code: 2,
      stdout: "",
      stderr:
        "c4visual: “plain” is not a git repository. --ref reads a bare repository, the .git " +
        "folder of a clone, its top folder or a folder inside it.\n",
    });
    expect(await cli(["validate", "clone/.git/refs", "--ref", "main"])).toEqual({
      code: 2,
      stdout: "",
      stderr:
        "c4visual: “clone/.git/refs” is not a git repository. --ref reads a bare repository, the " +
        ".git folder of a clone, its top folder or a folder inside it.\n",
    });
    expect((await cli(["validate", "nowhere", "--ref", "main"])).stderr).toBe(
      "c4visual: Workspace folder not found: “nowhere”.\n",
    );
    expect((await cli(["validate", "company.git", "--ref"])).code).toBe(2);
  });
});

describe("--ref on a folder inside a clone", () => {
  /** `clone/ws`: the folder `topic/nested` has, made in the working tree (main has none). */
  async function withFolder<T>(body: (folder: string) => Promise<T>): Promise<T> {
    const folder = join(cloneDir, "ws");
    await mkdir(folder, { recursive: true });
    try {
      return await body(folder);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  test("validate reads that folder of the commit and prints its files by their tree paths", async () => {
    await withFolder(async () => {
      const { code, stdout, stderr } = await cli([
        "validate",
        "clone/ws",
        "--ref",
        "origin/topic/nested",
      ]);

      expect(code).toBe(1);
      expect(stderr).toBe("");
      const lines = stdout.trimEnd().split("\n");
      expect(lines[0]).toBe(
        `Read the folder “ws” of origin/topic/nested (commit ${ids.nested}) from the git ` +
          "repository “clone”.",
      );
      expect(lines[1]).toBe("");
      expect(stdout).toMatch(/^ws\/catalog\/broken\.c4v:1:\d+ {2}Error {2}C4V-SYN-001 {2}\S/m);
      // Only the folder's files: none from the top of the tree.
      expect(stdout).not.toMatch(/^catalog\//m);
      expect(lines.at(-1)).toMatch(/^[1-9]\d* errors?, \d+ warnings?, \d+ infos?$/);
    });
  });

  test("--json names the folder; files are relative to it", async () => {
    await withFolder(async (folder) => {
      const { code, stdout } = await cli([
        "validate",
        "clone/ws",
        "--ref=origin/topic/nested",
        "--json",
      ]);

      expect(code).toBe(1);
      const json = JSON.parse(stdout) as ValidationJson;
      expect(json).toMatchObject({
        workspace: folder,
        ref: "origin/topic/nested",
        commit: ids.nested,
        folder: "ws",
        valid: false,
      });
      expect(json.diagnostics).toContainEqual(
        expect.objectContaining({ code: "C4V-SYN-001", file: "catalog/broken.c4v", line: 1 }),
      );
      // Only the folder's broken file has findings; the clean files beside it have none.
      expect(new Set(json.diagnostics.map((diagnostic) => diagnostic.file))).toEqual(
        new Set(["catalog/broken.c4v"]),
      );
      // The top folder still reads the whole tree, without `folder`.
      const top = JSON.parse((await cli(["validate", "clone", "--ref", "main", "--json"])).stdout);
      expect(top).not.toHaveProperty("folder");
    });
  });

  test("from inside the folder, the repository prints as the cwd's path names it", async () => {
    await withFolder(async (folder) => {
      const { code, stdout } = await cli(["validate", "--ref", "origin/topic/nested"], folder);

      expect(code).toBe(1);
      // Outside the cwd: absolute, as the cwd spells it (a temp folder's short name `RUNNER~1`
      // stays short on Windows), not the real path git and `realpath` give.
      expect(stdout.split("\n")[0]).toBe(
        `Read the folder “ws” of origin/topic/nested (commit ${ids.nested}) from the git ` +
          `repository “${cloneDir.replaceAll("\\", "/")}”.`,
      );
    });
  });

  test("a commit without the folder and an unknown ref exit with 2, in German too", async () => {
    await withFolder(async () => {
      expect(await cli(["validate", "clone/ws", "--ref", "main"])).toEqual({
        code: 2,
        stdout: "",
        stderr: `c4visual: main (commit ${ids.broken}) of the git repository “clone” has no folder “ws”.\n`,
      });
      expect((await cli(["validate", "clone/ws", "--ref", "main", "--lang", "de"])).stderr).toBe(
        `c4visual: main (Commit ${ids.broken}) des Git-Repositorys „clone“ hat keinen Ordner „ws“.\n`,
      );
      expect((await cli(["validate", "clone/ws", "--ref", "nope"])).stderr).toBe(
        "c4visual: The git repository “clone” has no commit “nope”.\n",
      );
    });
  });

  test("build writes the folder's CompileResult", async () => {
    await withFolder(async () => {
      const out = join(fixtureDir, "out", "nested.json");
      const { code, stdout } = await cli([
        "build",
        "clone/ws",
        "--ref",
        "origin/topic/nested",
        "--out",
        out,
        "--json",
      ]);

      // The folder has a syntax error: exit code 1, the file is written all the same.
      expect(code).toBe(1);
      expect(JSON.parse(stdout) as BuildJson).toMatchObject({
        commit: ids.nested,
        folder: "ws",
        valid: false,
        out,
      });
      const written = JSON.parse(await readFile(out, "utf8"));
      expect(written.stats.files).toMatchObject({ config: 1, catalog: 2, department: 1 });
    });
  });

  test("gitMcpContext with a folder reads it on every ref; a commit without it is empty", async () => {
    const workspace = await GitWorkspace.open(cloneDir, { nonBare: true });
    const ctx = gitMcpContext({
      workspace,
      folder: "ws",
      defaultRef: "origin/topic/nested",
      locale: "en",
    });

    const files = await ctx.listFiles("origin/topic/nested");
    expect(files?.files.map((file) => file.path)).toEqual([
      "c4visual.json",
      "catalog/broken.c4v",
      "catalog/organization.c4v",
      "departments/it/it.c4v",
    ]);
    expect((await ctx.readFile("origin/topic/nested", "catalog/broken.c4v"))?.content).toBe(
      "system erp {\n",
    );
    const compiled = await ctx.compiled("origin/topic/nested");
    expect(compiled?.result.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      "C4V-SYN-001",
    );
    // main has no folder ws: an empty workspace, not a failure.
    expect(await ctx.listFiles("main")).toEqual({ ref: "main", commit: ids.broken, files: [] });
    expect((await ctx.readFile("main", "c4visual.json"))?.content).toBeNull();
    expect((await ctx.compiled("main"))?.commit).toBe(ids.broken);
  });
});

describe("build --ref", () => {
  test("writes the commit's CompileResult; the JSON report names ref and commit", async () => {
    const out = join(fixtureDir, "out", "snapshot.json");
    const { code, stdout } = await cli([
      "build",
      "company.git",
      "--ref",
      "snapshot/ist-2026",
      "--out",
      out,
      "--json",
    ]);

    expect(code).toBe(0);
    const json = JSON.parse(stdout) as BuildJson;
    expect(json).toMatchObject({ ref: "snapshot/ist-2026", commit: ids.clean, valid: true, out });
    const written = JSON.parse(await readFile(out, "utf8"));
    expect(written.diagnostics).toEqual([]);
    expect(written.stats.files).toMatchObject({ config: 1, catalog: 1, department: 1 });
  });
});

async function connect(defaultRef = "main", repository = bare.gitDir) {
  const errors: unknown[] = [];
  const workspace = await GitWorkspace.open(repository, { nonBare: true });
  const ctx = gitMcpContext({
    workspace,
    defaultRef,
    locale: "en",
    onError: (error) => errors.push(error),
  });
  const server = createMcpServer(ctx);
  const client = testClient();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    ctx,
    client,
    errors,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describe("gitMcpContext", () => {
  test("list_refs lists main, scenarios, proposals and snapshots with their commits", async () => {
    const { client, errors, close } = await connect();
    const { json } = await callTool(client, "list_refs");

    expect(json).toEqual({
      defaultRef: "main",
      refs: [
        { name: "main", kind: "main", commit: ids.broken, committedAt: expect.any(String) },
        {
          name: "scenario/erp-2027",
          kind: "scenario",
          commit: ids.scenario,
          committedAt: expect.any(String),
        },
        {
          name: "proposal/7",
          kind: "proposal",
          commit: ids.broken,
          committedAt: expect.any(String),
        },
        {
          name: "snapshot/ist-2026",
          kind: "snapshot",
          commit: ids.clean,
          committedAt: expect.any(String),
          snapshot: IST_2026,
        },
      ],
    });
    expect(new Date(json.refs[0].committedAt).toISOString()).toBe(json.refs[0].committedAt);
    expect(errors).toEqual([]);
    await close();
  });

  // As the server's list_refs: the annotated tag's tagger and the note of its message.
  test("list_refs gives a snapshot's date, author and note; none for a lightweight tag", async () => {
    const tagger = { name: "Sabine Krüger", email: "sabine.krueger@example.com" };
    const tag = (name: string, note: string | undefined, date: string) =>
      bare.createTag({
        name,
        target: ids.scenario,
        tagger: { ...tagger, date: new Date(date) },
        message: snapshotTagMessage(name, note),
      });
    const git = (args: readonly string[]) => processGitRunner.run("git", bare.gitDir, args);
    // Two snapshots as the app tags them (with and without a note), and a lightweight tag.
    await tag(
      "snapshot/soll-2027",
      " Stand vor dem ERP-Wechsel\nfreigegeben ",
      "2026-11-12T16:00:00Z",
    );
    await tag("snapshot/soll-2027-ohne", undefined, "2026-11-12T16:05:00Z");
    await git(["tag", "snapshot/von-hand", ids.clean]);
    const { client, errors, close } = await connect();
    try {
      const { json } = await callTool(client, "list_refs");
      const snapshots = (json.refs as Array<{ name: string; kind: string }>).filter(
        (ref) => ref.kind === "snapshot",
      );
      expect(snapshots).toEqual([
        {
          name: "snapshot/ist-2026",
          kind: "snapshot",
          commit: ids.clean,
          committedAt: expect.any(String),
          snapshot: IST_2026,
        },
        {
          name: "snapshot/soll-2027",
          kind: "snapshot",
          commit: ids.scenario,
          committedAt: expect.any(String),
          snapshot: {
            createdAt: "2026-11-12T16:00:00.000Z",
            createdBy: "Sabine Krüger",
            note: "Stand vor dem ERP-Wechsel\nfreigegeben",
          },
        },
        {
          name: "snapshot/soll-2027-ohne",
          kind: "snapshot",
          commit: ids.scenario,
          committedAt: expect.any(String),
          snapshot: { createdAt: "2026-11-12T16:05:00.000Z", createdBy: "Sabine Krüger" },
        },
        {
          name: "snapshot/von-hand",
          kind: "snapshot",
          commit: ids.clean,
          committedAt: expect.any(String),
        },
      ]);
      // No other kind carries the details.
      for (const ref of json.refs as Array<{ kind: string }>) {
        if (ref.kind !== "snapshot") expect(ref).not.toHaveProperty("snapshot");
      }
      expect(errors).toEqual([]);
    } finally {
      await close();
      await git([
        "tag",
        "-d",
        "snapshot/soll-2027",
        "snapshot/soll-2027-ohne",
        "snapshot/von-hand",
      ]);
    }
  });

  test("listRefs reads every ref and its date with one for-each-ref, not a git process per commit", async () => {
    const commands: string[] = [];
    const runner = {
      run: (...args: Parameters<typeof processGitRunner.run>) => {
        commands.push(args[2][0] ?? "");
        return processGitRunner.run(...args);
      },
      start: (...args: Parameters<typeof processGitRunner.start>) => {
        commands.push(args[2][0] ?? "");
        return processGitRunner.start(...args);
      },
    };
    // The clone: local `main`, remote-tracking scenarios and proposals, an annotated tag.
    const workspace = await GitWorkspace.open(cloneDir, { nonBare: true, runner });
    const ctx = gitMcpContext({ workspace, defaultRef: "main", locale: "en" });
    commands.length = 0;
    const refs = await ctx.listRefs();
    expect(commands).toEqual(["for-each-ref", "cat-file"]);
    expect(refs.map((ref) => ref.name)).toEqual([
      "main",
      "scenario/erp-2027",
      "proposal/7",
      "snapshot/ist-2026",
    ]);
    // The same dates as each commit's committer.
    for (const ref of refs) {
      const commit = await bare.readCommit(ref.commit as string);
      expect(ref.committedAt).toBe(commit?.committer.date);
    }
  });

  test("the tools read the default ref, any listed ref and any revision", async () => {
    const { client, close } = await connect();

    const main = await callTool(client, "list_diagnostics");
    expect(main.json).toMatchObject({ ref: "main", commit: ids.broken });
    expect(main.json.counts.error).toBeGreaterThan(0);
    const scenario = await callTool(client, "list_files", { ref: "scenario/erp-2027" });
    expect(scenario.json).toMatchObject({ ref: "scenario/erp-2027", commit: ids.scenario });
    expect(scenario.json.files.map((file: { path: string }) => file.path)).toContain(
      "catalog/systems.c4v",
    );
    const file = await callTool(client, "get_file", {
      ref: "main~1",
      path: "catalog/organization.c4v",
    });
    expect(file.json).toMatchObject({
      commit: ids.clean,
      content: CLEAN_FILES["catalog/organization.c4v"],
    });
    const unknown = await callTool(client, "list_diagnostics", { ref: "origin/main" });
    expect(unknown.isError).toBe(true);
    expect(unknown.json.error.code).toBe("unknown_ref");
    await close();
  });

  test("validate_dsl lays files over the commit in memory and writes nothing", async () => {
    const { client, close } = await connect();
    const before = await bare.resolve("main");

    const { json } = await callTool(client, "validate_dsl", {
      files: [{ path: "catalog/broken.c4v", content: 'system erp "ERP" {\n}\n' }],
    });

    expect(json).toMatchObject({ ref: "main", commit: ids.broken, valid: true });
    expect(await bare.resolve("main")).toBe(before);
    await close();
  });

  test("resolves the ref on every call and compiles a commit once", async () => {
    const { ctx, client, close } = await connect();
    const first = await ctx.compiled("main");
    expect((await ctx.compiled("refs/heads/main"))?.result).toBe(first?.result);

    const created = await bare.createBranch("scenario/later", ids.clean);
    expect(created.status).toBe("created");
    try {
      const { json } = await callTool(client, "list_refs");
      expect(json.refs.map((ref: { name: string }) => ref.name)).toContain("scenario/later");
      expect((await ctx.compiled("scenario/later"))?.commit).toBe(ids.clean);
    } finally {
      await bare.deleteBranch("scenario/later", ids.clean);
    }
    expect(await ctx.compiled("scenario/later")).toBeUndefined();
    await close();
  });

  test("a clone lists its remote-tracking scenarios and proposals; a local branch wins, then origin", async () => {
    const clone = await GitWorkspace.open(cloneDir, { nonBare: true });
    const git = (args: readonly string[]) => processGitRunner.run("git", clone.gitDir, args);
    // A local proposal/7 behind origin's, and a second remote with a scenario of its own and
    // another commit for origin's scenario; all removed again afterwards.
    await git(["update-ref", "refs/heads/proposal/7", ids.clean]);
    await git(["update-ref", "refs/remotes/backup/scenario/erp-2027", ids.clean]);
    await git(["update-ref", "refs/remotes/backup/scenario/only-backup", ids.german]);
    const { client, errors, close } = await connect("main", cloneDir);
    try {
      const { json } = await callTool(client, "list_refs");
      expect(
        json.refs.map(({ name, kind, commit }: Record<string, string>) => [name, kind, commit]),
      ).toEqual([
        ["main", "main", ids.broken],
        ["scenario/erp-2027", "scenario", ids.scenario],
        ["scenario/only-backup", "scenario", ids.german],
        ["proposal/7", "proposal", ids.clean],
        ["snapshot/ist-2026", "snapshot", ids.clean],
      ]);
      // Every listed name reads the listed commit.
      for (const ref of json.refs as Array<{ name: string; commit: string }>) {
        const listed = await callTool(client, "list_files", { ref: ref.name });
        expect(listed.json, ref.name).toMatchObject({ ref: ref.name, commit: ref.commit });
      }
      expect(errors).toEqual([]);
    } finally {
      await close();
      await git(["update-ref", "-d", "refs/heads/proposal/7"]);
      await git(["update-ref", "-d", "refs/remotes/backup/scenario/erp-2027"]);
      await git(["update-ref", "-d", "refs/remotes/backup/scenario/only-backup"]);
    }
  });
});

describe("c4visual mcp --ref (in-process stdio)", () => {
  test("serves the repository's refs, logs on stderr, exits with 0 when stdin ends", async () => {
    const toServer = new PassThrough();
    const fromServer = new PassThrough();
    const stderr = collector();
    const io: CliIo = {
      cwd: fixtureDir,
      env: {},
      systemLocale: "en-US",
      stdin: toServer,
      stdout: fromServer,
      stderr: stderr.stream,
    };
    const exit = run(["mcp", "clone", "--ref", "origin/scenario/erp-2027"], io);
    const client = testClient();
    await client.connect(new StreamClientTransport(fromServer, toServer));

    const refs = await callTool(client, "list_refs");
    // `git clone` checks out main only; the scenario and the proposal are origin's.
    expect(refs.json).toEqual({
      defaultRef: "origin/scenario/erp-2027",
      refs: [
        { name: "main", kind: "main", commit: ids.broken, committedAt: expect.any(String) },
        {
          name: "scenario/erp-2027",
          kind: "scenario",
          commit: ids.scenario,
          committedAt: expect.any(String),
        },
        {
          name: "proposal/7",
          kind: "proposal",
          commit: ids.broken,
          committedAt: expect.any(String),
        },
        {
          name: "snapshot/ist-2026",
          kind: "snapshot",
          commit: ids.clean,
          committedAt: expect.any(String),
          snapshot: IST_2026,
        },
      ],
    });
    const listed = await callTool(client, "list_files");
    expect(listed.json).toMatchObject({ ref: "origin/scenario/erp-2027", commit: ids.scenario });

    await client.close();
    expect(await exit).toBe(0);
    expect(stderr.text()).toBe(
      "C4visual MCP server for the git repository “clone” on stdio, default ref " +
        "origin/scenario/erp-2027. There is no sign-in: every tool may read every ref of this " +
        "repository.\n",
    );
  });

  test("serves a folder inside a clone", async () => {
    const folder = join(cloneDir, "ws");
    await mkdir(folder, { recursive: true });
    const toServer = new PassThrough();
    const fromServer = new PassThrough();
    const stderr = collector();
    try {
      const exit = run(["mcp", "clone/ws", "--ref", "origin/topic/nested"], {
        cwd: fixtureDir,
        env: {},
        systemLocale: "en-US",
        stdin: toServer,
        stdout: fromServer,
        stderr: stderr.stream,
      });
      const client = testClient();
      await client.connect(new StreamClientTransport(fromServer, toServer));

      const file = await callTool(client, "get_file", { path: "catalog/broken.c4v" });
      expect(file.json).toMatchObject({ commit: ids.nested, content: "system erp {\n" });

      await client.close();
      expect(await exit).toBe(0);
      expect(stderr.text()).toBe(
        "C4visual MCP server for the folder “ws” of the git repository “clone” on stdio, default " +
          "ref origin/topic/nested. There is no sign-in: every tool may read every ref of this " +
          "repository.\n",
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  test("an unknown default ref exits with 2 before serving", async () => {
    const stdout = collector();
    const stderr = collector();
    const code = await run(["mcp", "company.git", "--ref", "nope", "--lang", "en"], {
      cwd: fixtureDir,
      env: {},
      stdin: new PassThrough(),
      stdout: stdout.stream,
      stderr: stderr.stream,
    });
    expect(code).toBe(2);
    expect(stdout.text()).toBe("");
    expect(stderr.text()).toBe(
      "c4visual: The git repository “company.git” has no commit “nope”.\n",
    );
  });

  test("a default ref whose commit has no such folder exits with 2 before serving", async () => {
    const folder = join(cloneDir, "ws");
    await mkdir(folder, { recursive: true });
    const stdout = collector();
    const stderr = collector();
    try {
      const code = await run(["mcp", "clone/ws", "--ref", "main", "--lang", "en"], {
        cwd: fixtureDir,
        env: {},
        stdin: new PassThrough(),
        stdout: stdout.stream,
        stderr: stderr.stream,
      });
      expect(code).toBe(2);
      expect(stdout.text()).toBe("");
      expect(stderr.text()).toBe(
        `c4visual: main (commit ${ids.broken}) of the git repository “clone” has no folder “ws”.\n`,
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe("--ref on examples/muster-fertigung in this repository", () => {
  /** The README's expected diagnostics at `HEAD`: the commit `--ref HEAD` reads, not the working tree. */
  async function expectedAtHead(): Promise<string[]> {
    const { workspace, folder } = await GitWorkspace.openFolder(EXAMPLE);
    const readme = await processGitRunner.run("git", workspace.gitDir, [
      "show",
      `HEAD:${folder}/README.md`,
    ]);
    return readmeDiagnostics(readme.stdout.toString("utf8"));
  }

  function rows(document: ValidationJson): string[] {
    return document.diagnostics
      .map((diagnostic) => `${diagnostic.severity} ${diagnostic.code} ${diagnostic.target}`)
      .sort();
  }

  test("validate --ref HEAD reports exactly the README's expected diagnostics", async () => {
    const expected = await expectedAtHead();
    const json = await runCli(["validate", EXAMPLE_ARG, "--ref", "HEAD", "--json", "--lang", "en"]);
    const human = await runCli(["validate", EXAMPLE_ARG, "--ref", "HEAD", "--lang", "en"]);

    expect(json.code).toBe(0);
    expect(json.stderr).toBe("");
    const document = JSON.parse(json.stdout) as ValidationJson;
    expect(document).toMatchObject({
      workspace: EXAMPLE,
      ref: "HEAD",
      folder: "examples/muster-fertigung",
      valid: true,
    });
    expect(rows(document)).toEqual(expected);

    expect(human.code).toBe(0);
    const lines = human.stdout.trimEnd().split("\n");
    expect(lines[0]).toBe(
      `Read the folder “examples/muster-fertigung” of HEAD (commit ${document.commit}) from ` +
        "the git repository “.”.",
    );
    expect(lines).toHaveLength(expected.length + 4);
    for (const line of lines.slice(2, -2)) {
      expect(line).toMatch(/^examples\/muster-fertigung\/\S+\.c4v:\d+:\d+ {2}(Warning|Info) {2}/);
    }
  });

  test("build and mcp take the same folder", async () => {
    const expected = await expectedAtHead();
    const out = join(await mkdtemp(join(tmpdir(), "c4visual-cli-head-")), "model.json");
    try {
      const built = await runCli(["build", EXAMPLE_ARG, "--ref", "HEAD", "--out", out, "--json"]);
      expect(built.code).toBe(0);
      expect(JSON.parse(built.stdout)).toMatchObject({
        folder: "examples/muster-fertigung",
        valid: true,
        out,
      });
      const written = JSON.parse(await readFile(out, "utf8"));
      expect(written.diagnostics).toHaveLength(expected.length);
    } finally {
      await rm(dirname(out), { recursive: true, force: true });
    }

    const toServer = new PassThrough();
    const fromServer = new PassThrough();
    const exit = run(["mcp", EXAMPLE_ARG, "--ref", "HEAD", "--lang", "en"], {
      cwd: REPO_ROOT,
      env: {},
      stdin: toServer,
      stdout: fromServer,
      stderr: collector().stream,
    });
    const client = testClient();
    await client.connect(new StreamClientTransport(fromServer, toServer));
    const journey = await callTool(client, "get_process_journey", { process: "o2c" });
    const diagnostics = await callTool(client, "list_diagnostics");
    await client.close();
    expect(await exit).toBe(0);

    expect(journey.isError).toBe(false);
    expect(journey.json.ref).toBe("HEAD");
    const count = (severity: string) =>
      expected.filter((row) => row.startsWith(`${severity} `)).length;
    expect(diagnostics.json.counts).toEqual({
      error: count("error"),
      warning: count("warning"),
      info: count("info"),
    });
  });
});
