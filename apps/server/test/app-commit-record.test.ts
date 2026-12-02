import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { AppCommit, RecordAppCommit } from "../src/model/app-commits.ts";
import type { CompileCache } from "../src/model/compile-cache.ts";
import { ModelService } from "../src/model/model-service.ts";
import type { RecordAudit } from "../src/write/audit.ts";
import { createBareRepository, knownBare, writeCommits } from "./git-seed.ts";

// The record of the app's commits is independent of the audit record: `ModelService`
// records each commit it wrote in `app_commits` apart from the audit event, so a failed audit
// record no longer loses it, and a failed record of its own is logged and the commit stands.

const CONFIG = '{"dslVersion":"0"}';

let dir = "";
let base = "";

beforeAll(async () => {
  dir = join(tmpdir(), `c4v-test-app-commit-record-${randomUUID()}`);
  await createBareRepository(dir);
  [base = ""] = await writeCommits(dir, [
    { ref: "main", parent: null, files: { "c4visual.json": CONFIG } },
    { ref: "scenario/audit-down", at: 0 },
    { ref: "scenario/record-down", at: 0 },
  ]);
});

afterAll(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

/** A `ModelService` on the seeded repository with the given record ports and a captured log. */
async function service(ports: { recordAudit: RecordAudit; recordAppCommit: RecordAppCommit }) {
  const workspace = await GitWorkspace.open(dir, { runner: knownBare(processGitRunner) });
  const errors: string[] = [];
  const models = new ModelService({
    workspace: async () => workspace,
    cache: { engineVersion: "app-commit-record-1277" } as unknown as CompileCache,
    compile: () => Promise.reject(new Error("no compile")),
    applyOperations: () => Promise.reject(new Error("no plan")),
    ...ports,
    log: { error: (_object, message) => errors.push(message) },
  });
  return { models, errors };
}

/** Commits one new file onto `ref` (a branch seeded at `main`'s commit) through the editor. */
function commitOnto(models: ModelService, ref: string) {
  return models.commitFiles(
    {
      ref,
      expectedParent: base,
      changes: { upsert: [{ path: "catalog/systems.c4v", content: "// systems\n" }], delete: [] },
      author: { name: "Test", email: "test@example.invalid" },
      message: "Add systems",
    },
    {
      origin: "editor",
      actor: { userId: randomUUID(), tokenId: null, transport: "rest" },
    },
  );
}

describe("ModelService records its commits apart from the audit", () => {
  test("a failed audit record still records the app commit", async () => {
    const recorded: AppCommit[] = [];
    const { models, errors } = await service({
      recordAudit: () => Promise.reject(new Error("audit down")),
      recordAppCommit: async (commit) => {
        recorded.push(commit);
      },
    });
    const result = await commitOnto(models, "scenario/audit-down");
    expect(result.status).toBe("committed");
    if (result.status !== "committed") return;
    expect(recorded).toEqual([
      { commit: result.commit, origin: "editor", ref: "scenario/audit-down", pathCount: 1 },
    ]);
    expect(errors).toEqual(["audit record failed"]);
  });

  test("a failed app-commit record is logged at error and the commit stands", async () => {
    let audited = 0;
    const { models, errors } = await service({
      recordAudit: async () => {
        audited++;
      },
      recordAppCommit: () => Promise.reject(new Error("table down")),
    });
    const result = await commitOnto(models, "scenario/record-down");
    expect(result.status).toBe("committed");
    expect(errors).toEqual(["app commit record failed"]);
    // The audit event is recorded all the same.
    expect(audited).toBe(1);
  });
});
