// The hook side of pushes (ADR-0024 "Push mechanism"): the sh wrappers in git-hooks/, the hook
// script git-hook.mjs and the per-push socket (git/hook-channel.ts). Real pushes into a bare
// repository over git's local transport, whose receive-pack runs with `core.hooksPath` set to
// git-hooks/, as the server starts it: every way the channel can fail refuses the push.
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { GitWorkspace } from "@c4visual/workspace";
import { afterEach, describe, expect, test } from "vitest";
import {
  type HookCall,
  type HookChannel,
  type HookHandler,
  openHookChannel,
} from "../src/git/hook-channel.ts";
import { parseRefUpdates } from "../src/git/push-policy.ts";
import {
  defaultGitHooks,
  hookProgramEnvironment,
  missingHookFiles,
  receivePackConfig,
} from "../src/git/receive.ts";
import { client, clientDir, runClient } from "./git-client.ts";
import { unflushed, withoutFsync } from "./git-seed.ts";

// Each push starts git, receive-pack and one or two hooks (Node processes); slow on Windows.
const PUSH_TIMEOUT = 30_000;
const HOOKS = defaultGitHooks(new URL("../src/git/receive.ts", import.meta.url).href);
const forSh = (path: string) => path.replaceAll("\\", "/");

const channels: HookChannel[] = [];
afterEach(async () => {
  await Promise.all(channels.splice(0).map((channel) => channel.close()));
});

async function channel(handle: HookHandler, timeoutMs?: number): Promise<HookChannel> {
  const opened = await openHookChannel({
    handle,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    texts: { refused: "Abgelehnt: keine Antwort.", unconfirmed: "Nicht bestätigt." },
  });
  channels.push(opened);
  return opened;
}

interface Local {
  readonly repository: GitWorkspace;
  readonly main: string;
  readonly work: string;
  /** The commit in `work` that a push sends. */
  readonly pushed: string;
  /** `git push` of `work`'s HEAD to the repository's main, receive-pack with C4visual's hooks. */
  push(env: Record<string, string>): ReturnType<typeof runClient>;
  cleanup(): Promise<void>;
}

/** A bare repository with `main` and a clone one commit ahead of it. */
async function local(): Promise<Local> {
  const { dir, cleanup } = await clientDir();
  // No flushes to disk for the seed or for the pushes into it.
  const repository = await GitWorkspace.init(join(dir, "repo.git"), { runner: unflushed() });
  await withoutFsync(repository.gitDir);
  const seeded = await repository.commit({
    ref: "refs/heads/main",
    expectedParent: null,
    changes: { upsert: new Map([["c4visual.json", "{}\n"]]) },
    author: { name: "Seed", email: "seed@example.invalid" },
    message: "Seed",
  });
  if (seeded.status !== "committed") throw new Error(seeded.status);
  await client(dir, ["clone", "--quiet", repository.gitDir, "work"]);
  const work = join(dir, "work");
  await client(work, ["commit", "--quiet", "--allow-empty", "-m", "Neu"]);
  const pushed = await client(work, ["rev-parse", "HEAD"]);
  // git runs the --receive-pack command through its shell.
  const receivePack = `git -c "core.hooksPath=${forSh(HOOKS.hooksPath)}" receive-pack`;
  return {
    repository,
    main: seeded.commit,
    work,
    pushed,
    push: (env) =>
      runClient(
        work,
        ["push", `--receive-pack=${receivePack}`, repository.gitDir, "HEAD:main"],
        env,
      ),
    cleanup,
  };
}

/** The `remote:` lines of a push, without the prefix. */
function remoteLines(stderr: string): string[] {
  return stderr
    .split(/\r?\n/)
    .filter((line) => line.startsWith("remote: "))
    .map((line) => line.slice("remote: ".length).trimEnd());
}

describe("the hooks refuse unless the server accepts", () => {
  test(
    "an accepted push lands; pre-receive sees the quarantine, post-receive the moved ref",
    async () => {
      const l = await local();
      try {
        const calls: HookCall[] = [];
        const open = await channel(async (call) => {
          calls.push(call);
          return { accept: true, messages: [`ok ${call.hook}`] };
        });
        const run = await l.push({ ...hookProgramEnvironment(HOOKS), ...open.env });
        expect(run.code, run.stderr).toBe(0);
        expect(await l.repository.resolve("refs/heads/main")).toBe(l.pushed);
        expect(remoteLines(run.stderr)).toEqual(["ok pre-receive", "ok post-receive"]);
        expect(calls.map((call) => call.hook)).toEqual(["pre-receive", "post-receive"]);
        const [pre, post] = calls;
        expect(parseRefUpdates(pre?.updates ?? "")).toEqual([
          { ref: "refs/heads/main", old: l.main, new: l.pushed },
        ]);
        expect(post?.updates).toBe(pre?.updates);
        // During pre-receive, the objects wait in a quarantine below the repository's objects/.
        const quarantine = pre?.objectDirectory ?? "";
        expect(forSh(quarantine)).toMatch(
          /\/repo\.git\/(?:\.\/)?objects\/tmp_objdir-incoming-[^/]+$/,
        );
        expect(existsSync(quarantine)).toBe(false);
        expect(post?.objectDirectory).not.toBe(quarantine);
        // Without `git push -o`, no push options (git sets GIT_PUSH_OPTION_COUNT=0).
        expect(calls.map((call) => call.pushOptions)).toEqual([[], []]);
      } finally {
        await l.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "both hooks pass git's push options on, in order",
    async () => {
      const l = await local();
      try {
        const calls: HookCall[] = [];
        const open = await channel(async (call) => {
          calls.push(call);
          return { accept: true, messages: [] };
        });
        // receive-pack takes push options only when it advertises them (receivePackConfig).
        const receivePack = `git -c "core.hooksPath=${forSh(HOOKS.hooksPath)}" -c receive.advertisePushOptions=true receive-pack`;
        const run = await runClient(
          l.work,
          [
            "push",
            "-o",
            "target=scenario/erp-2027",
            "-o",
            "ci.skip",
            `--receive-pack=${receivePack}`,
            l.repository.gitDir,
            "HEAD:main",
          ],
          { ...hookProgramEnvironment(HOOKS), ...open.env },
        );
        expect(run.code, run.stderr).toBe(0);
        expect(calls.map((call) => [call.hook, call.pushOptions])).toEqual([
          ["pre-receive", ["target=scenario/erp-2027", "ci.skip"]],
          ["post-receive", ["target=scenario/erp-2027", "ci.skip"]],
        ]);
      } finally {
        await l.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a refusal prints the server's messages and lands nothing",
    async () => {
      const l = await local();
      try {
        const open = await channel(async () => ({ accept: false, messages: ["Regel verletzt"] }));
        const run = await l.push({ ...hookProgramEnvironment(HOOKS), ...open.env });
        expect(run.code).not.toBe(0);
        expect(remoteLines(run.stderr)).toEqual(["Regel verletzt"]);
        expect(run.stderr).toContain("pre-receive hook declined");
        expect(await l.repository.resolve("refs/heads/main")).toBe(l.main);
        expect(await l.repository.resolve(l.pushed)).toBeNull();
      } finally {
        await l.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "no socket: without the channel's variables, or with a socket nobody listens on",
    async () => {
      const l = await local();
      try {
        // The wrappers alone (no Node, no script): refused by the sh guard.
        const bare = await l.push({});
        expect(bare.code).not.toBe(0);
        expect(remoteLines(bare.stderr)).toEqual([
          "C4visual: no hook channel; the push is refused.",
        ]);
        // The script without a socket.
        const noSocket = await l.push(hookProgramEnvironment(HOOKS));
        expect(noSocket.code).not.toBe(0);
        expect(remoteLines(noSocket.stderr)).toEqual([
          "C4visual refused the push: the server did not answer. Nothing was written.",
        ]);
        // A socket that is gone (the push's channel closed).
        const open = await channel(async () => ({ accept: true, messages: [] }));
        const env = { ...hookProgramEnvironment(HOOKS), ...open.env };
        await open.close();
        const closed = await l.push(env);
        expect(closed.code).not.toBe(0);
        expect(remoteLines(closed.stderr)).toEqual(["Abgelehnt: keine Antwort."]);
        for (const run of [bare, noSocket, closed]) {
          expect(run.stderr).toContain("pre-receive hook declined");
        }
        expect(await l.repository.resolve("refs/heads/main")).toBe(l.main);
        expect(await l.repository.resolve(l.pushed)).toBeNull();
      } finally {
        await l.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a wrong secret and no answer in time are refused",
    async () => {
      const l = await local();
      try {
        const calls: HookCall[] = [];
        const open = await channel(async (call) => {
          calls.push(call);
          return { accept: true, messages: [] };
        });
        const wrong = await l.push({
          ...hookProgramEnvironment(HOOKS),
          ...open.env,
          C4V_GIT_HOOK_SECRET: "0".repeat(64),
        });
        expect(wrong.code).not.toBe(0);
        expect(calls).toEqual([]);
        expect(wrong.stderr).toContain("pre-receive hook declined");

        const silent = await channel(() => new Promise<never>(() => {}), 500);
        const late = await l.push({ ...hookProgramEnvironment(HOOKS), ...silent.env });
        expect(late.code).not.toBe(0);
        expect(remoteLines(late.stderr)).toEqual(["Abgelehnt: keine Antwort."]);
        expect(await l.repository.resolve("refs/heads/main")).toBe(l.main);
        expect(await l.repository.resolve(l.pushed)).toBeNull();
      } finally {
        await l.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
});

/** Sends one request line to a channel and reads its answer, as git-hook.mjs does. */
function call(env: Readonly<Record<string, string>>, request: Record<string, unknown>) {
  return new Promise<unknown>((resolve, reject) => {
    const socket = connect(env.C4V_GIT_HOOK_SOCKET ?? "");
    let answer = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify(request)}\n`));
    socket.on("data", (chunk: string) => {
      answer += chunk;
    });
    socket.on("end", () => resolve(JSON.parse(answer)));
    socket.on("error", reject);
  });
}

describe("the hook channel", () => {
  const request = (env: Readonly<Record<string, string>>, hook: string, extra = {}) => ({
    secret: env.C4V_GIT_HOOK_SECRET,
    hook,
    updates: "",
    objectDirectory: null,
    alternates: null,
    ...extra,
  });

  test("each hook calls once, post-receive only after an accepted pre-receive", async () => {
    const calls: string[] = [];
    const open = await channel(async (hookCall) => {
      calls.push(hookCall.hook);
      return { accept: true, messages: [] };
    });
    const { env } = open;
    expect(await call(env, request(env, "post-receive"))).toEqual({ accept: false, messages: [] });
    expect(await call(env, request(env, "pre-receive"))).toEqual({ accept: true, messages: [] });
    expect(await call(env, request(env, "pre-receive"))).toEqual({ accept: false, messages: [] });
    expect(await call(env, request(env, "post-receive"))).toEqual({ accept: true, messages: [] });
    expect(await call(env, request(env, "post-receive"))).toEqual({ accept: false, messages: [] });
    expect(calls).toEqual(["pre-receive", "post-receive"]);
  });

  test("a malformed request, an unknown hook and a handler that throws are refused", async () => {
    const errors: unknown[] = [];
    const open = await openHookChannel({
      handle: async () => {
        throw new Error("kaputt");
      },
      onError: (error) => void errors.push(error),
    });
    channels.push(open);
    const { env } = open;
    expect(await call(env, request(env, "update"))).toEqual({ accept: false, messages: [] });
    expect(await call(env, request(env, "pre-receive", { updates: 7 }))).toEqual({
      accept: false,
      messages: [],
    });
    // Push options are a list of strings, or none.
    expect(await call(env, request(env, "pre-receive", { pushOptions: [1] }))).toEqual({
      accept: false,
      messages: [],
    });
    expect(await call(env, request(env, "pre-receive", { pushOptions: "target=main" }))).toEqual({
      accept: false,
      messages: [],
    });
    expect(await call(env, request(env, "pre-receive"))).toEqual({ accept: false, messages: [] });
    expect(errors).toHaveLength(5);
  });

  test("its variables are C4V_GIT_* only, and closing removes the socket", async () => {
    const open = await channel(async () => ({ accept: true, messages: [] }));
    expect(Object.keys(open.env).sort()).toEqual([
      "C4V_GIT_HOOK_REFUSED",
      "C4V_GIT_HOOK_SECRET",
      "C4V_GIT_HOOK_SOCKET",
      "C4V_GIT_HOOK_TIMEOUT_MS",
      "C4V_GIT_HOOK_UNCONFIRMED",
    ]);
    expect(open.env.C4V_GIT_HOOK_SECRET).toMatch(/^[0-9a-f]{64}$/);
    const other = await channel(async () => ({ accept: true, messages: [] }));
    expect(other.env.C4V_GIT_HOOK_SECRET).not.toBe(open.env.C4V_GIT_HOOK_SECRET);
    expect(other.env.C4V_GIT_HOOK_SOCKET).not.toBe(open.env.C4V_GIT_HOOK_SOCKET);
    const socket = open.env.C4V_GIT_HOOK_SOCKET ?? "";
    if (process.platform === "win32") {
      expect(socket).toMatch(/^\\\\\.\\pipe\\c4visual-git-[0-9a-f]{32}$/);
    } else {
      // Its own directory, readable by the server's user only.
      expect(statSync(dirname(socket)).mode & 0o077).toBe(0);
    }
    await open.close();
    if (process.platform !== "win32") expect(existsSync(dirname(socket))).toBe(false);
    await expect(call(open.env, request(open.env, "pre-receive"))).rejects.toThrow();
  });
});

describe("the hook files", () => {
  test("the wrappers and the script exist, LF-only sh scripts, executable", async () => {
    expect(await missingHookFiles(HOOKS)).toEqual([]);
    expect(forSh(HOOKS.hooksPath).endsWith("apps/server/git-hooks")).toBe(true);
    for (const hook of ["pre-receive", "post-receive"]) {
      const path = join(HOOKS.hooksPath, hook);
      const text = await readFile(path, "utf8");
      expect(text.startsWith("#!/bin/sh\n"), hook).toBe(true);
      expect(text).not.toContain("\r");
      expect(text).toContain(`"$C4V_GIT_HOOK_SCRIPT" ${hook}\n`);
      if (process.platform !== "win32") expect(statSync(path).mode & 0o111).toBe(0o111);
    }
    expect(
      await missingHookFiles({ ...HOOKS, hooksPath: join(HOOKS.hooksPath, "nirgends") }),
    ).toEqual([
      join(HOOKS.hooksPath, "nirgends", "pre-receive"),
      join(HOOKS.hooksPath, "nirgends", "post-receive"),
    ]);
  });

  test("git-hook.mjs imports Node built-ins only", async () => {
    const script = await readFile(HOOKS.script, "utf8");
    const imports = [...script.matchAll(/^import .* from "([^"]+)";$/gm)].map((match) => match[1]);
    expect(imports.length).toBeGreaterThan(0);
    for (const specifier of imports) expect(specifier).toMatch(/^node:/);
    expect(script).not.toMatch(/\brequire\(|import\(/);
  });

  test("receive-pack's options: the hooks from outside, fsck, the size limit, deletes, push options", () => {
    // No receive.denyNonFastForwards: a force push to a proposal restarts its review (ADR-0023),
    // and the hook refuses non-fast-forwards of main and scenarios.
    expect(receivePackConfig({ hooksPath: "C:\\app\\git-hooks", script: "x" }, 1024)).toEqual({
      "core.hooksPath": "C:/app/git-hooks",
      "receive.fsckObjects": true,
      "receive.maxInputSize": 1024,
      "receive.denyDeletes": true,
      "receive.advertisePushOptions": true,
    });
  });

  test("the hooks of a bundle sit beside it; the sources find apps/server/git-hooks", () => {
    const sources = defaultGitHooks(new URL("../src/git/receive.ts", import.meta.url).href);
    expect(forSh(sources.script).endsWith("apps/server/src/git/git-hook.mjs")).toBe(true);
    const bundle = defaultGitHooks(new URL("../dist/server.mjs", import.meta.url).href);
    expect(forSh(bundle.script).endsWith("apps/server/dist/git-hook.mjs")).toBe(true);
    expect(forSh(bundle.hooksPath).endsWith("apps/server/git-hooks")).toBe(true);
  });
});

describe("parseRefUpdates", () => {
  const a = "a".repeat(40);
  const b = "b".repeat(40);
  const zero = "0".repeat(40);

  test("reads git's lines; the zero id is none", () => {
    expect(
      parseRefUpdates(
        `${a} ${b} refs/heads/main\n${zero} ${b} refs/heads/scenario/x\n${a} ${zero} refs/tags/t\n`,
      ),
    ).toEqual([
      { ref: "refs/heads/main", old: a, new: b },
      { ref: "refs/heads/scenario/x", old: null, new: b },
      { ref: "refs/tags/t", old: a, new: null },
    ]);
    expect(parseRefUpdates("")).toEqual([]);
    expect(
      parseRefUpdates(`${"c".repeat(64)} ${zero.repeat(1)}${"0".repeat(24)} refs/heads/main\n`),
    ).toEqual([{ ref: "refs/heads/main", old: "c".repeat(64), new: null }]);
  });

  test("anything else is malformed", () => {
    for (const text of [
      `${a} ${b}\n`,
      `${a} ${b} main\n`,
      `${a} ${b} refs/heads/main extra\n`,
      `${a.slice(1)} ${b} refs/heads/main\n`,
      `${a.toUpperCase()} ${b} refs/heads/main\n`,
    ]) {
      expect(parseRefUpdates(text), text).toBeNull();
    }
  });
});
