import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type GitServiceConfig, GitWorkspace } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { runGit } from "../src/git/run-git";
import { type Relay, startRelay, writeHooks } from "./git-http-relay";
import { files, mustCommit } from "./helpers";

// A repository whose directory belongs to another user than the process (#378: the root of an
// NFS volume owned by `nobody`). No test can change a directory's owner without root, so the
// pack services of this file run as git's own tests do: with GIT_TEST_ASSUME_DIFFERENT_OWNER=1
// git treats every repository it discovers as someone else's. The services' environment takes no
// such variable from a caller (`C4V_GIT_*` only), so this file wraps `spawn` and adds it to
// exactly those processes; `receive-pack`'s children and the hook inherit it.
const assumed = vi.hoisted(() => ({ services: [] as string[] }));

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  const spawn = (binary: string, args: readonly string[], options: { env?: NodeJS.ProcessEnv }) => {
    if (!args.includes("--stateless-rpc")) return actual.spawn(binary, args, options);
    assumed.services.push(args.find((arg) => arg.endsWith("-pack")) ?? "");
    return actual.spawn(binary, args, {
      ...options,
      env: { ...options.env, GIT_TEST_ASSUME_DIFFERENT_OWNER: "1" },
    });
  };
  return { ...actual, spawn };
});

// Clones and pushes start several git processes and a hook; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

/** Runs a client-side git command (clone, commit, push) in `cwd`, never through a proxy. */
async function client(cwd: string, args: readonly string[]): Promise<string> {
  const run = await runGit(
    "git",
    undefined,
    ["-c", "user.name=Jörg Müller", "-c", "user.email=joerg.mueller@example.com", ...args],
    { cwd, env: { NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1" } },
  );
  return run.stdout.toString("utf8").trim();
}

describe("the pack services on a repository directory of another owner", () => {
  let dir: string;
  let workspace: GitWorkspace;
  let relay: Relay;
  let clones: string;
  let main: string;
  let hookCalls = 0;
  let config: (service: string) => GitServiceConfig;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "c4v-workspace-"));
    clones = join(dir, "clones");
    await mkdir(clones);
    workspace = await GitWorkspace.init(join(dir, "c4visual.git"));
    main = await mustCommit(workspace, "main", null, {
      upsert: files({ "c4visual.json": "{}\n", "catalog/systeme.c4v": "system erp\n" }),
    });
    const hooks = await writeHooks(dir);
    config = (service): GitServiceConfig =>
      service === "receive-pack"
        ? { "core.hooksPath": hooks.hooksPath, "receive.fsckObjects": true }
        : {};
    relay = await startRelay(workspace, {
      env: hooks.env,
      config,
      onHook: async () => {
        hookCalls += 1;
        return null;
      },
    });
  });

  afterAll(async () => {
    await relay?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test("the installed git refuses such a repository without `safe.directory`", async () => {
    // The control: the same process as `service` starts, without the setting. If this stops
    // failing, the other tests of this file prove nothing. receive-pack, because upload-pack
    // depends on the version: git 2.46 and 2.47 refuse it too, git 2.56 serves any owner's.
    const run = await runGit(
      "git",
      undefined,
      ["receive-pack", "--stateless-rpc", "--advertise-refs", "--", workspace.gitDir],
      { allowFailure: true },
    );
    expect(run.exitCode).toBe(128);
    expect(run.stderr).toContain("detected dubious ownership");
  });

  test("clone and ls-remote work, over protocol v0 and v2", async () => {
    assumed.services.length = 0;
    await client(clones, ["-c", "protocol.version=0", "clone", "--quiet", relay.url, "v0"]);
    await client(clones, ["-c", "protocol.version=2", "clone", "--quiet", relay.url, "v2"]);

    for (const name of ["v0", "v2"]) {
      expect(await client(join(clones, name), ["rev-parse", "HEAD"])).toBe(main);
    }
    expect(await client(clones, ["ls-remote", relay.url])).toContain("refs/heads/main");
    expect(relay.failures).toEqual([]);
    expect(new Set(assumed.services)).toEqual(new Set(["upload-pack"]));
  });

  test("a push works: receive-pack, the processes it starts and the hook", async () => {
    assumed.services.length = 0;
    const clone = join(clones, "push");
    await client(clones, ["clone", "--quiet", relay.url, "push"]);
    await writeFile(join(clone, "catalog", "systeme.c4v"), "system erp\nsystem mes\n");
    await client(clone, ["commit", "--quiet", "-am", "MES"]);
    const pushed = await client(clone, ["rev-parse", "HEAD"]);

    await client(clone, ["push", "--quiet", "origin", "main"]);

    expect(await workspace.resolve("main")).toBe(pushed);
    expect(hookCalls).toBe(1);
    expect(relay.failures).toEqual([]);
    expect(assumed.services).toContain("receive-pack");
  });

  test("a repository opened through a linked path is served too", async () => {
    // A mount path that is a link (a junction on Windows, no privilege needed): git compares
    // `safe.directory` with the path it was given or, from 2.46 on, with both resolved.
    const link = join(dir, "linked");
    await symlink(dir, link, "junction");
    const linked = await GitWorkspace.open(join(link, "c4visual.git"));
    const other = await startRelay(linked, { config });
    try {
      expect(await client(clones, ["ls-remote", other.url])).toContain("refs/heads/main");
      expect(other.failures).toEqual([]);
    } finally {
      await other.close();
    }
  });
});
