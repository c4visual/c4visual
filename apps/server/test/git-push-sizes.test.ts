// A push's size limits are judged before its files are read (git/push-policy.ts, `changeOf`):
// the changed blobs' sizes come from `blobSizes`, so a pushed file far over `maxBytes` is refused
// `too-large` without its content ever being read into memory. The rules run on a fake reader
// whose `readFiles` counts its calls.
import type { ChangedEntry } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import { type Principal, principalFromAuth } from "../src/auth/permissions.ts";
import { judgePush, type PushContext, type PushVerdict } from "../src/git/push-policy.ts";

const BASE = "a".repeat(40);
const TIP = "b".repeat(40);
const BLOB = "c".repeat(40);
const FILE = "departments/vertrieb/vertrieb.c4v";
const LIMITS = { maxBytes: 1_000, maxFiles: 3 };

const expert: Principal = principalFromAuth(
  { userId: "u-1", role: "expert", departments: [], scopes: ["read", "commit", "propose"] },
  "git",
);

/** A push context whose reader knows `main` at BASE and the change `entries` from BASE to TIP. */
function context(
  entries: readonly ChangedEntry[],
  sizes: ReadonlyMap<string, number>,
  files: ReadonlyMap<string, string> = new Map(),
): { readonly context: PushContext; readonly reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    context: {
      reader: {
        resolve: async (rev) => (rev === "refs/heads/main" ? BASE : null),
        mergeBase: async () => BASE,
        isAncestor: async () => true,
        changedEntries: async () => [...entries],
        readCommit: async () => null,
        documentPaths: async () => [],
        readBlobs: async () => new Map(),
        blobSizes: async (oids) =>
          new Map([...oids].flatMap((oid) => (sizes.has(oid) ? [[oid, sizes.get(oid) ?? 0]] : []))),
        readFiles: async (rev) => {
          reads.push(rev);
          return new Map(files);
        },
      },
      principal: expert,
      limits: LIMITS,
      compileOverlay: async () => {
        throw new Error("compiled");
      },
      proposals: { pushedProposal: async () => null },
    },
  };
}

const added = (path: string, oid = BLOB): ChangedEntry => ({
  path,
  status: "A",
  to: { mode: "100644", oid },
});

function refusals(verdict: PushVerdict) {
  expect(verdict.accepted).toBe(false);
  return verdict.accepted ? [] : verdict.refusals;
}

describe("a push's size limits, before its files are read", () => {
  test.each([
    ["main", "refs/heads/main"],
    ["a new proposal branch", "refs/heads/proposal/gross"],
  ])("a blob far over maxBytes on %s: too-large, nothing read", async (_, ref) => {
    const { context: ctx, reads } = context([added(FILE)], new Map([[BLOB, 2 ** 31]]));
    const verdict = await judgePush(
      [{ ref, old: ref.endsWith("main") ? BASE : null, new: TIP }],
      ctx,
    );
    expect(refusals(verdict)).toEqual([
      { ref, rule: "too-large", limit: "maxBytes", limits: LIMITS },
    ]);
    expect(reads).toEqual([]);
  });

  test("paths that share one blob each count: too-large, nothing read", async () => {
    const paths = ["a", "b", "c"].map((name) => added(`departments/${name}/${name}.c4v`));
    const { context: ctx, reads } = context(paths, new Map([[BLOB, 800]]));
    const verdict = await judgePush([{ ref: "refs/heads/main", old: BASE, new: TIP }], ctx);
    expect(refusals(verdict)).toMatchObject([{ rule: "too-large", limit: "maxBytes" }]);
    expect(reads).toEqual([]);
  });

  test("more paths than maxFiles: too-large, nothing read", async () => {
    const paths = ["a", "b", "c", "d"].map((name) => added(`departments/${name}/${name}.c4v`));
    const { context: ctx, reads } = context(paths, new Map([[BLOB, 1]]));
    const verdict = await judgePush([{ ref: "refs/heads/main", old: BASE, new: TIP }], ctx);
    expect(refusals(verdict)).toMatchObject([{ rule: "too-large", limit: "maxFiles" }]);
    expect(reads).toEqual([]);
  });

  test("a CRLF blob over maxBytes whose text fits is read and judged by its text", async () => {
    // 1 500 bytes stored, 750 once CRLF is LF: within the limit, so the push goes on to the gate.
    const text = "x\n".repeat(375);
    const { context: ctx, reads } = context(
      [added(FILE)],
      new Map([[BLOB, 1_500]]),
      new Map([[FILE, text]]),
    );
    await expect(judgePush([{ ref: "refs/heads/main", old: BASE, new: TIP }], ctx)).rejects.toThrow(
      "compiled",
    );
    expect(reads).toEqual([TIP]);
  });
});
