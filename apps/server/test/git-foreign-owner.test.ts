// Git over smart HTTP on a repository directory that belongs to another user than the server
// (#378: the root of an NFS volume owned by `nobody`). git refuses such a repository when it has
// to find it itself ("detected dubious ownership"), which only the pack services do; they get
// `safe.directory` for their one repository (`serviceArgs` in packages/workspace).
//
// No test can change a directory's owner without root, so the pack services of this file run as
// git's own tests do: with GIT_TEST_ASSUME_DIFFERENT_OWNER=1 git treats every repository it
// discovers as someone else's. A service's environment takes no such variable from the server, so
// this file wraps `spawn` and adds it to exactly those processes; what receive-pack starts
// (index-pack, the hooks) inherits it. The git client runs through `execFile` and is left alone.
import { describe, expect, test, vi } from "vitest";
import { client, runClient } from "./git-client.ts";
import { CRM, PUSH_TIMEOUT, pushing, SYSTEMS, useSeededBase } from "./git-push-fixtures.ts";
import { useTestServer } from "./helpers.ts";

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

const startServer = useTestServer({ warm: true, compiles: true });
const seeded = useSeededBase();

describe("a repository directory of another owner", () => {
  test(
    "ls-remote and a push to main work through the git route",
    async () => {
      const p = await pushing(startServer, { seeded });
      try {
        // The control: git refuses this repository when it finds it itself and nothing names it
        // safe. If this stops failing, the rest of the test proves nothing. receive-pack, because
        // upload-pack depends on the version: git 2.46 and 2.47 refuse it too, 2.56 does not.
        const refused = await runClient(
          p.work,
          ["receive-pack", "--advertise-refs", p.server.repoPath],
          { GIT_TEST_ASSUME_DIFFERENT_OWNER: "1" },
        );
        expect(refused.code).not.toBe(0);
        expect(refused.stderr).toContain("detected dubious ownership");

        const refs = await client(p.work, ["ls-remote", "origin"]);
        expect(refs).toContain(`${p.main}\trefs/heads/main`);

        const pushed = await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` });
        const run = await p.push(["main"]);
        expect(run.code, run.stderr).toBe(0);
        expect(run.stderr).toContain("C4visual accepted the push.");
        expect(await p.repository.resolve("refs/heads/main")).toBe(pushed);
        // pre-receive and post-receive both reached the server: the push is audited.
        expect(p.events).toMatchObject([{ type: "ref-update", ref: "main", new: pushed }]);

        expect(new Set(assumed.services)).toEqual(new Set(["upload-pack", "receive-pack"]));
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
});
