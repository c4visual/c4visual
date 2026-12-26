import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
  GIT_SERVICE_CONFIG_KEYS,
  type GitService,
  type GitServiceConfig,
  GitWorkspace,
  type QuarantineReader,
  WorkspaceError,
} from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { runGit } from "../src/git/run-git";
import { serviceArgs, serviceEnvironment } from "../src/git/service";
import { type HookCall, type Relay, startRelay, writeHooks } from "./git-http-relay";
import { files, mustCommit, rawGit, tempDir } from "./helpers";

// Clones and pushes start several git processes and a hook; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

/** Variables a service process may have (upper-cased): the minimal base, git's fixed ones, ours. */
const SERVICE_ENV = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "TMPDIR",
  "GIT_EXEC_PATH",
  "GIT_CONFIG_NOSYSTEM",
  "GIT_CONFIG_GLOBAL",
  "GIT_TERMINAL_PROMPT",
  "LC_ALL",
]);

function errorOf(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  return null;
}

describe("service options", () => {
  test("config keys come from an allow-list; every other key, service or unsafe value throws", () => {
    const refused: [Parameters<typeof serviceArgs>[1], string][] = [
      [
        { service: "upload-pack", config: { "uploadpack.packObjectsHook": "sh -c x" } },
        "config-key",
      ],
      [{ service: "receive-pack", config: { "core.sshCommand": "x" } }, "config-key"],
      [{ service: "receive-pack", config: { "core.hooksPath": "a\nb" } }, "value"],
      [{ service: "receive-pack", config: { "receive.maxInputSize": -1 } }, "value"],
      [
        { service: "receive-pack", config: { "core.hookspath": "a", "core.hooksPath": "b" } },
        "duplicate",
      ],
      [{ service: "http-backend" as GitService }, "service"],
    ];
    for (const [request, reason] of refused) {
      const error = errorOf(() => serviceArgs("/srv/c4visual.git", request));
      expect(error, JSON.stringify(request)).toBeInstanceOf(WorkspaceError);
      expect(error).toMatchObject({ code: "invalid-option", details: { reason } });
    }
  });

  test("builds `git -c safe.directory=<dir> -c … <service> --stateless-rpc [--advertise-refs] -- <dir>`", () => {
    expect(
      serviceArgs("/srv/c4visual.git", {
        service: "receive-pack",
        advertise: true,
        config: {
          "transfer.hideRefs": ["refs/archive", "refs/heads/intern"],
          "Receive.FsckObjects": true,
          "receive.maxInputSize": 52_428_800,
        },
      }),
    ).toEqual([
      "-c",
      "safe.directory=/srv/c4visual.git",
      "-c",
      "receive.fsckObjects=true",
      "-c",
      "receive.maxInputSize=52428800",
      "-c",
      "transfer.hideRefs=refs/archive",
      "-c",
      "transfer.hideRefs=refs/heads/intern",
      "receive-pack",
      "--stateless-rpc",
      "--advertise-refs",
      "--",
      "/srv/c4visual.git",
    ]);
    // Always the service's own directory, the same string as its last argument (#378).
    expect(serviceArgs("/r.git", { service: "upload-pack" })).toEqual([
      "-c",
      "safe.directory=/r.git",
      "upload-pack",
      "--stateless-rpc",
      "--",
      "/r.git",
    ]);
    expect(GIT_SERVICE_CONFIG_KEYS).toContain("core.hooksPath");
    // No caller sets it: it is not on the allow-list.
    expect(
      errorOf(() =>
        serviceArgs("/r.git", { service: "upload-pack", config: { "safe.directory": "*" } }),
      ),
    ).toMatchObject({ code: "invalid-option", details: { reason: "config-key" } });
  });
});

describe("the environment allow-list", () => {
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  test("a service gets PATH, temp dirs and Windows' start-up variables, never the server's", () => {
    vi.stubEnv("DATABASE_URL", "postgres://c4v:geheim@db/c4v");
    vi.stubEnv("C4V_OIDC_CLIENT_SECRET", "geheim");
    vi.stubEnv("GIT_DIR", "/somewhere/else.git");
    vi.stubEnv("HOME", "/home/c4v");

    const env = serviceEnvironment({
      service: "upload-pack",
      protocolV2: true,
      env: { C4V_GIT_HOOK_SOCKET: "/run/c4v/push-1.sock" },
    });

    const extra = Object.keys(env).filter((name) => !SERVICE_ENV.has(name.toUpperCase()));
    expect(extra.sort()).toEqual(["C4V_GIT_HOOK_SOCKET", "GIT_PROTOCOL"]);
    expect(env).toMatchObject({
      GIT_PROTOCOL: "version=2",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
    });
    expect(Object.keys(env).some((name) => name.toUpperCase() === "PATH")).toBe(true);
    expect(serviceEnvironment({ service: "receive-pack" })).not.toHaveProperty("GIT_PROTOCOL");
  });

  test("caller variables must be named C4V_GIT_*", () => {
    for (const name of ["DATABASE_URL", "GIT_DIR", "GIT_PROTOCOL", "c4v_git_lower", "C4V_TOKEN"]) {
      const error = errorOf(() =>
        serviceEnvironment({ service: "upload-pack", env: { [name]: "x" } }),
      );
      expect(error, name).toMatchObject({
        code: "invalid-option",
        details: { reason: "env-name" },
      });
    }
    const nul = errorOf(() =>
      serviceEnvironment({ service: "upload-pack", env: { C4V_GIT_X: "a\u0000b" } }),
    );
    expect(nul).toMatchObject({ code: "invalid-option", details: { reason: "value" } });
  });
});

/** Runs a client-side git command (clone, commit, push) in `cwd`, never through a proxy. */
async function client(cwd: string, args: readonly string[], allowFailure = false) {
  return runGit(
    "git",
    undefined,
    ["-c", "user.name=Jörg Müller", "-c", "user.email=joerg.mueller@example.com", ...args],
    { cwd, allowFailure, env: { NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1" } },
  );
}

async function clientOut(cwd: string, args: readonly string[]): Promise<string> {
  return (await client(cwd, args)).stdout.toString("utf8").trim();
}

describe("smart HTTP through a node:http relay", () => {
  let dir: string;
  let workspace: GitWorkspace;
  let relay: Relay;
  let clones: string;
  let main: string;
  /** Answers the next pre-receive call; the default accepts. */
  let onHook: (call: HookCall) => Promise<string | null> = async () => null;

  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", "postgres://c4v:geheim@db/c4v");
    vi.stubEnv("C4V_TEST_SECRET", "geheim");
    dir = await mkdtemp(join(tmpdir(), "c4v-workspace-"));
    clones = join(dir, "clones");
    await mkdir(clones);
    workspace = await GitWorkspace.init(join(dir, "c4visual.git"));
    main = await mustCommit(workspace, "main", null, {
      upsert: files({ "c4visual.json": "{}\n", "catalog/systeme.c4v": "system erp\n" }),
    });
    await workspace.createRef("refs/archive/proposal/1", main);
    const hooks = await writeHooks(dir);
    relay = await startRelay(workspace, {
      env: hooks.env,
      config: (service): GitServiceConfig =>
        service === "receive-pack"
          ? {
              "core.hooksPath": hooks.hooksPath,
              "receive.fsckObjects": true,
              "receive.denyDeletes": true,
              "transfer.hideRefs": "refs/archive",
            }
          : { "transfer.hideRefs": "refs/archive" },
      onHook: (call) => onHook(call),
    });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await relay?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test("clones over protocol v0 and v2; hidden refs are not advertised", async () => {
    await client(clones, ["-c", "protocol.version=0", "clone", "--quiet", relay.url, "v0"]);
    await client(clones, ["-c", "protocol.version=2", "clone", "--quiet", relay.url, "v2"]);

    for (const name of ["v0", "v2"]) {
      expect(await clientOut(join(clones, name), ["rev-parse", "HEAD"])).toBe(main);
    }
    expect(relay.started).toContain("upload-pack advertise v0");
    expect(relay.started).toContain("upload-pack rpc v0");
    expect(relay.started).toContain("upload-pack advertise v2");
    expect(relay.started).toContain("upload-pack rpc v2");
    const refs = await clientOut(clones, ["-c", "protocol.version=2", "ls-remote", relay.url]);
    expect(refs).toContain("refs/heads/main");
    expect(refs).not.toContain("refs/archive");
    expect(relay.failures).toEqual([]);
  });

  test("pre-receive reads the pushed objects in quarantine before git accepts them", async () => {
    const clone = join(clones, "push");
    await client(clones, ["clone", "--quiet", relay.url, "push"]);
    await mkdir(join(clone, "departments", "vertrieb"), { recursive: true });
    await writeFile(join(clone, "departments", "vertrieb", "prozesse.c4v"), "process o2c\n");
    await client(clone, ["add", "."]);
    await client(clone, ["commit", "--quiet", "-m", "Vertrieb: o2c"]);
    const pushed = await clientOut(clone, ["rev-parse", "HEAD"]);

    let seen: Record<string, unknown> = {};
    onHook = async (call) => {
      const [old, tip, ref] = call.updates.trim().split(" ");
      const reader: QuarantineReader = await workspace.quarantined({
        objectDirectory: call.objectDirectory,
        alternates: call.alternates.split(delimiter),
      });
      seen = {
        update: [old, tip, ref],
        resolved: await reader.resolve(tip as string),
        outsideQuarantine: await workspace.resolve(tip as string),
        file: (await reader.readFiles(tip as string)).get("departments/vertrieb/prozesse.c4v"),
        changed: await reader.changedPaths(old as string, tip as string),
        fastForward: await reader.isAncestor(old as string, tip as string),
        refs: await reader.resolve("main"),
        envNames: call.envNames,
      };
      return null;
    };
    await client(clone, ["push", "--quiet", "origin", "main"]);

    expect(seen).toMatchObject({
      update: [main, pushed, "refs/heads/main"],
      resolved: pushed,
      outsideQuarantine: null,
      file: "process o2c\n",
      changed: [{ path: "departments/vertrieb/prozesse.c4v", status: "A" }],
      fastForward: true,
      refs: main,
    });
    expect(await workspace.resolve("main")).toBe(pushed);
    expect(relay.started).toContain("receive-pack advertise v0");
    expect(relay.started).toContain("receive-pack rpc v0");

    // The hook ran with the minimal environment: our C4V_GIT_* variables, none of the server's.
    const names = seen.envNames as string[];
    expect(names).toContain("C4V_GIT_TEST_HOOK_URL");
    expect(names).not.toContain("DATABASE_URL");
    expect(names).not.toContain("C4V_TEST_SECRET");
    expect(relay.failures).toEqual([]);
  });

  test("a refused push lands nothing: the quarantine is dropped with its objects", async () => {
    const clone = join(clones, "refused");
    const before = await workspace.resolve("main");
    await client(clones, ["clone", "--quiet", relay.url, "refused"]);
    await writeFile(join(clone, "catalog", "systeme.c4v"), "system erp\nsystem mes\n");
    await client(clone, ["commit", "--quiet", "-am", "MES"]);
    const refused = await clientOut(clone, ["rev-parse", "HEAD"]);

    let quarantine = "";
    onHook = async (call) => {
      quarantine = (await workspace.quarantined({ objectDirectory: call.objectDirectory }))
        .objectDirectory;
      return "Abgelehnt: neue Fehler";
    };
    const push = await client(clone, ["push", "origin", "main"], true);

    expect(push.exitCode).not.toBe(0);
    expect(push.stderr).toContain("Abgelehnt: neue Fehler");
    expect(push.stderr).toContain("pre-receive hook declined");
    expect(await workspace.resolve("main")).toBe(before);
    expect(await workspace.resolve(refused)).toBeNull();
    expect(quarantine).not.toBe("");
    expect(existsSync(quarantine)).toBe(false);
  });
});

describe("quarantined", () => {
  /** A repository with `main` and a commit written only to a quarantine directory below objects/. */
  async function withQuarantine() {
    const dir = await tempDir();
    const workspace = await GitWorkspace.init(join(dir, "c4visual.git"));
    const main = await mustCommit(workspace, "main", null, {
      upsert: files({ "c4visual.json": "{}\n" }),
    });
    const objects = join(workspace.gitDir, "objects");
    const objectDirectory = join(objects, "tmp_objdir-incoming-test");
    await mkdir(objectDirectory);
    const env = {
      GIT_OBJECT_DIRECTORY: objectDirectory,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: objects,
      GIT_AUTHOR_NAME: "Anna Weiß",
      GIT_AUTHOR_EMAIL: "anna.weiss@example.com",
      GIT_COMMITTER_NAME: "Anna Weiß",
      GIT_COMMITTER_EMAIL: "anna.weiss@example.com",
    };
    const git = async (args: string[], input: string) =>
      (await runGit("git", workspace.gitDir, args, { input, env })).stdout.toString("utf8").trim();
    const blob = await git(["hash-object", "-w", "--stdin"], "system erp\n");
    const listing = await rawGit(workspace.gitDir, ["ls-tree", main]);
    // A regular file, a symlink and a submodule (a gitlink): only the first one is read.
    const tree = await git(
      ["mktree"],
      `${listing}120000 blob ${blob}\tlink.c4v\n160000 commit ${main}\tmodul\n100644 blob ${blob}\tsysteme.c4v\n`,
    );
    const commit = await git(["commit-tree", tree, "-p", main], "Quarantäne\n");
    return { dir, workspace, main, objects, objectDirectory, commit, blob };
  }

  test("sees the quarantined objects and the repository's; the repository alone does not", async () => {
    const { workspace, main, objectDirectory, commit, blob } = await withQuarantine();

    const reader = await workspace.quarantined({ objectDirectory });

    expect(await reader.resolve(commit)).toBe(commit);
    expect(await workspace.resolve(commit)).toBeNull();
    expect([...(await reader.readFiles(commit)).keys()]).toEqual(["c4visual.json", "systeme.c4v"]);
    expect(await reader.changedPaths(main, commit)).toEqual([
      { path: "link.c4v", status: "A" },
      { path: "modul", status: "A" },
      { path: "systeme.c4v", status: "A" },
    ]);
    // With modes: symlinks (120000) and submodules (160000) tell apart from regular files.
    expect(await reader.changedEntries(main, commit)).toEqual([
      { path: "link.c4v", status: "A", to: { mode: "120000", oid: blob } },
      { path: "modul", status: "A", to: { mode: "160000", oid: main } },
      { path: "systeme.c4v", status: "A", to: { mode: "100644", oid: blob } },
    ]);
    expect(await reader.changedEntries(commit, main)).toContainEqual({
      path: "modul",
      status: "D",
      from: { mode: "160000", oid: main },
    });
    expect(await reader.mergeBase(main, commit)).toBe(main);
    expect(await reader.readCommit(commit)).toMatchObject({ parents: [main] });
    // A pushed blob's size, without reading it; the repository alone does not have it.
    expect(await reader.blobSizes([blob])).toEqual(new Map([[blob, 11]]));
    expect(await workspace.blobSizes([blob])).toEqual(new Map());
    // Read-only: the reader offers no way to write objects or move refs.
    expect(Object.keys(reader).sort()).toEqual([
      "blobSizes",
      "changedEntries",
      "changedPaths",
      "documentPaths",
      "isAncestor",
      "mergeBase",
      "objectDirectory",
      "readBlobs",
      "readCommit",
      "readFiles",
      "resolve",
    ]);
  });

  test("refuses directories outside objects/, also through a link", async () => {
    const { dir, workspace, objects, objectDirectory } = await withQuarantine();
    const elsewhere = join(dir, "elsewhere");
    await mkdir(elsewhere);
    const link = join(objects, "tmp_objdir-incoming-link");
    // A junction on Windows (no privilege needed), a directory symlink elsewhere.
    await symlink(elsewhere, link, "junction");

    const refused: { objectDirectory: string; alternates?: string[] }[] = [
      { objectDirectory: workspace.gitDir },
      { objectDirectory: join(workspace.gitDir, "refs") },
      { objectDirectory: objects },
      { objectDirectory: join(objects, "..", "refs") },
      { objectDirectory: elsewhere },
      { objectDirectory: link },
      { objectDirectory: "objects/tmp_objdir-incoming-test" },
      { objectDirectory, alternates: [elsewhere] },
      { objectDirectory, alternates: [workspace.gitDir] },
    ];
    for (const location of refused) {
      await expect(workspace.quarantined(location), JSON.stringify(location)).rejects.toMatchObject(
        {
          code: "invalid-path",
          details: { reason: "outside-objects" },
        },
      );
    }
    await expect(
      workspace.quarantined({ objectDirectory: join(objects, "tmp_objdir-incoming-gone") }),
    ).rejects.toMatchObject({ code: "not-found" });
    await expect(
      workspace.quarantined({ objectDirectory, alternates: [objects] }),
    ).resolves.toMatchObject({ objectDirectory: expect.any(String) });
  });
});
