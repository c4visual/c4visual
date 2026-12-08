// Refused pushes land nothing (ADR-0024 "Push rules"): each rule of git/push-policy.ts with a
// real `git push` against a listening server; neither the ref nor the pushed objects arrive, and
// the refusal names the ref and its rule.
import { execFile } from "node:child_process";
import { describe, expect, test } from "vitest";
import { client, clientEnvironment } from "./git-client.ts";
import {
  BROKEN_MASTERDATA,
  CRM,
  expectRefused,
  PUSH_TIMEOUT,
  pushing,
  remoteLines,
  SYSTEMS,
  useSeededBase,
} from "./git-push-fixtures.ts";
import { useTestServer } from "./helpers.ts";

const startServer = useTestServer({ warm: true, compiles: true });
/** `main` with BASE, seeded once for the file; every push test runs on a copy. */
const seeded = useSeededBase();

/**
 * One `update-index --index-info` record for `catalog/sch<0xfc>ler.c4v` in `work`, its name as
 * bytes (a Latin-1 `ü`): no argument and no Windows file name holds them. `entry` is the record's
 * `<mode> <blob>`; mode 0 removes the path.
 */
function indexInfo(work: string, entry: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = execFile(
      "git",
      ["update-index", "--add", "-z", "--index-info"],
      { cwd: work, env: clientEnvironment() },
      (error) => (error ? reject(error) : resolve()),
    );
    child.stdin?.end(
      Buffer.concat([
        Buffer.from(`${entry}\tcatalog/sch`),
        Buffer.from([0xfc]),
        Buffer.from("ler.c4v\0"),
      ]),
    );
  });
}

describe("refused pushes land nothing", () => {
  test(
    "a force push that is no fast-forward",
    async () => {
      const p = await pushing(startServer, { seeded });
      try {
        await client(p.work, ["commit", "--quiet", "--amend", "-m", "Umgeschrieben"]);
        const rewritten = await client(p.work, ["rev-parse", "HEAD"]);
        const lines = await expectRefused(
          p,
          ["--force", "main"],
          "non-fast-forward",
          "refs/heads/main",
        );
        expect(lines[1]).toBe(
          "refs/heads/main: Not a fast-forward. Fetch, rebase or merge, and push again; force pushes are refused. (rule non-fast-forward)",
        );
        expect(await p.repository.resolve(rewritten)).toBeNull();
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a delete",
    async () => {
      const p = await pushing(startServer, { seeded, scenarios: ["scenario/alt"] });
      try {
        await expectRefused(p, ["--delete", "scenario/alt"], "delete", "refs/heads/scenario/alt");
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a tag, also a snapshot tag; in German by default",
    async () => {
      const p = await pushing(startServer, { seeded });
      try {
        await client(p.work, ["tag", "snapshot/ist-2026"]);
        await expectRefused(
          p,
          ["refs/tags/snapshot/ist-2026"],
          "tag",
          "refs/tags/snapshot/ist-2026",
        );
        // No LANGUAGE: git sends no Accept-Language, and the server answers in German.
        const german = await p.push(["refs/tags/snapshot/ist-2026"], {});
        expect(remoteLines(german.stderr)).toEqual(
          expect.arrayContaining([
            "C4visual hat den Push abgelehnt. Nichts wurde geschrieben.",
            "refs/tags/snapshot/ist-2026: Tags werden nicht gepusht; Snapshots entstehen in der App. (Regel tag)",
          ]),
        );
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test.each([
    ["an unmanaged branch", "HEAD:refs/heads/feature", "unmanaged-ref", "refs/heads/feature"],
    ["an archive ref", "HEAD:refs/archive/proposal/9", "unmanaged-ref", "refs/archive/proposal/9"],
    // ADR-0035: the read-only demo refs, and a branch named like one, are never pushed.
    ["a demo ref", "HEAD:refs/demo/main", "unmanaged-ref", "refs/demo/main"],
    [
      "a branch named demo/<slug>",
      "HEAD:refs/heads/demo/main",
      "unmanaged-ref",
      "refs/heads/demo/main",
    ],
    [
      "an invalid proposal branch",
      "HEAD:refs/heads/proposal/Fix_1",
      "unmanaged-ref",
      "refs/heads/proposal/Fix_1",
    ],
    [
      "a new numbered proposal",
      "HEAD:refs/heads/proposal/7",
      "proposal-number",
      "refs/heads/proposal/7",
    ],
  ])(
    "%s",
    async (_name, refspec, rule, ref) => {
      const p = await pushing(startServer, { seeded });
      try {
        const pushed = await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` });
        await expectRefused(p, [refspec], rule, ref);
        expect(await p.repository.resolve(pushed)).toBeNull();
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "one refused ref refuses the whole push",
    async () => {
      const p = await pushing(startServer, { seeded });
      try {
        const pushed = await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` });
        await expectRefused(
          p,
          ["main", "HEAD:refs/heads/feature"],
          "unmanaged-ref",
          "refs/heads/feature",
        );
        expect(await p.repository.resolve(pushed)).toBeNull();
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "an introduced error, named with its place and code; the objects never land",
    async () => {
      const p = await pushing(startServer, { seeded });
      try {
        const pushed = await p.commit({ "catalog/masterdata.c4v": BROKEN_MASTERDATA });
        const lines = await expectRefused(p, ["main"], "compile-errors", "refs/heads/main");
        expect(lines[1]).toBe(
          "refs/heads/main: The push introduces 1 new error: (rule compile-errors)",
        );
        expect(lines[2]).toMatch(/^ {2}catalog\/masterdata\.c4v:\d+:\d+ C4V-MD-002: /);
        expect(lines[3]).toBe("Run “c4visual validate” in your clone to see every finding.");
        expect(await p.repository.resolve(pushed)).toBeNull();
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a name Windows cannot check out, and a case twin",
    async () => {
      const p = await pushing(startServer, { seeded });
      try {
        const blob = await client(p.work, ["rev-parse", "HEAD:catalog/systems.c4v"]);
        // Into the index only: a working tree on Windows or macOS cannot hold these files.
        const commit = async (path: string) => {
          const config = ["-c", "core.protectNTFS=false", "-c", "core.ignoreCase=false"];
          await client(p.work, [
            ...config,
            "update-index",
            "--add",
            "--cacheinfo",
            `100644,${blob},${path}`,
          ]);
          await client(p.work, [...config, "commit", "--quiet", "-m", path]);
        };
        await commit("catalog/aux.c4v");
        const device = await expectRefused(p, ["main"], "unsafe-path", "refs/heads/main");
        expect(device[1]).toContain(
          "“catalog/aux.c4v” is not a safe workspace path: no leading /, no \\, no :, no empty, . or .. parts and no .git. Windows must also be able to check out every name: no device name",
        );

        await client(p.work, ["reset", "--quiet", "--soft", p.main]);
        await client(p.work, ["read-tree", p.main]);
        await commit("catalog/Systems.c4v");
        const twin = await expectRefused(p, ["main"], "unsafe-path", "refs/heads/main");
        expect(twin[1]).toContain(
          "“catalog/Systems.c4v” is not a safe workspace path: no leading /,",
        );
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a file name that is not valid UTF-8",
    async () => {
      const p = await pushing(startServer, { seeded });
      try {
        const blob = await client(p.work, ["rev-parse", "HEAD:catalog/systems.c4v"]);
        await indexInfo(p.work, `100644 ${blob}`);
        await client(p.work, ["commit", "--quiet", "-m", "Latin-1"]);
        await expectRefused(p, ["main"], "unreadable", "refs/heads/main");
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a base that holds such a file name: also the push that removes the file, which is named",
    async () => {
      const p = await pushing(startServer, { seeded });
      try {
        const blob = await client(p.work, ["rev-parse", "HEAD:catalog/systems.c4v"]);
        await indexInfo(p.work, `100644 ${blob}`);
        await client(p.work, ["commit", "--quiet", "-m", "Altbestand"]);
        // Into the repository past the server, as a restore or an adopted repository brings it.
        await client(p.server.repoPath, [
          "fetch",
          "--quiet",
          p.work,
          "+refs/heads/main:refs/heads/main",
        ]);
        // Mode 0 removes the entry from the index.
        await indexInfo(p.work, `0 ${"0".repeat(blob.length)}`);
        await client(p.work, ["commit", "--quiet", "-m", "Reparatur"]);
        const lines = await expectRefused(p, ["main"], "unreadable", "refs/heads/main");
        // The name as its lossy text: U+FFFD for the byte that is no UTF-8.
        expect(lines[1]).toBe(
          "refs/heads/main: “catalog/sch�ler.c4v” cannot be read: not valid UTF-8 or an unsupported file name. (rule unreadable)",
        );
        expect(p.server.logs.some((line) => line.includes("git push check failed"))).toBe(false);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a symlink and a submodule: only regular files",
    async () => {
      const p = await pushing(startServer, { seeded });
      try {
        const blob = await client(p.work, ["rev-parse", "HEAD:catalog/systems.c4v"]);
        await client(p.work, [
          "update-index",
          "--add",
          "--cacheinfo",
          `120000,${blob},catalog/link.c4v`,
        ]);
        await client(p.work, ["commit", "--quiet", "-m", "Link"]);
        const lines = await expectRefused(p, ["main"], "symlink", "refs/heads/main");
        expect(lines[1]).toContain("“catalog/link.c4v” is a symbolic link");

        await client(p.work, ["reset", "--quiet", "--hard", p.main]);
        await client(p.work, [
          "update-index",
          "--add",
          "--cacheinfo",
          `160000,${p.main},departments/vertrieb/modul`,
        ]);
        await client(p.work, ["commit", "--quiet", "-m", "Submodul"]);
        await expectRefused(p, ["--force", "main"], "submodule", "refs/heads/main");
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a file outside the workspace layout, and more files than the upload limit",
    async () => {
      const p = await pushing(startServer, {
        seeded,
        server: { config: { upload: { maxBytes: 1024 * 1024, maxFiles: 2 } } },
      });
      try {
        await p.commit({ "README.md": "# Architektur\n" });
        await expectRefused(p, ["main"], "not-workspace-file", "refs/heads/main");

        await client(p.work, ["reset", "--quiet", "--hard", p.main]);
        await p.commit({
          "departments/a/a.c4v": 'department a "A" {\n}\n',
          "departments/b/b.c4v": 'department b "B" {\n}\n',
          "departments/c/c.c4v": 'department c "C" {\n}\n',
        });
        const lines = await expectRefused(p, ["--force", "main"], "too-large", "refs/heads/main");
        expect(lines[1]).toContain("more than 2 files");
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
});
