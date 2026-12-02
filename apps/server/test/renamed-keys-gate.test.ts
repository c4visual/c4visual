import {
  CompileErrorsDetails,
  type FileChanges,
  InvalidChangesDetails,
} from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { seedProposal, useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Case 2 of the correctness pass: a client-supplied `renamedKeys` pair whose keys both
// exist, but where nothing was renamed, must not make a new error look inherited.
//
// The base has C4V-MD-001 on `data:old` (no leading system); `data:victim` is clean. The change
// fixes `data:old` and breaks `data:victim`: no declaration is renamed, both keys exist before and
// after (so an existence check alone would pass). Sent as `data:old -> data:victim`, the map would
// carry the base's MD-001 onto `data:victim`, and the gate (diagnosticsDelta) would count the new
// error as inherited. `renamedKeysProblem` refuses the pair before the gate: 422 `invalid_changes`
// `invalid-renamed-key`, and nothing is written.
//
// Less work per case: the base is seeded once per file and each test copies it (its ref
// reads answered from one listing), the servers warm up and compile once in `beforeAll`, the
// proposal the swap is appended to is seeded as the create leaves it, and each test runs at most
// two gated writes.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const SYSTEMS = 'system erp "ERP" {\n  category erp\n}\n';
const MASTERDATA = (oldLeading: boolean, victimLeading: boolean) =>
  `masterData old "Old" {\n${oldLeading ? "  leading erp\n" : ""}}\n` +
  `masterData victim "Victim" {\n${victimLeading ? "  leading erp\n" : ""}}\n`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": SYSTEMS,
  "catalog/masterdata.c4v": MASTERDATA(false, true),
};

/** Fixes MD-001 on data:old, introduces MD-001 on data:victim. Renames nothing. */
const SWAP: FileChanges = {
  upsert: [{ path: "catalog/masterdata.c4v", content: MASTERDATA(true, false) }],
  delete: [],
};

/** Both keys exist in the base and in the staged model: a pure existence check lets this pass. */
const FAKE_RENAME = { "data:old": "data:victim" } as const;

const REFUSED = {
  reason: "invalid-renamed-key",
  from: "data:old",
  to: "data:victim",
  check: "from-still-declared",
};

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
  followRefs: true,
});
const startServer = useTestServer({ warm: true, compiles: true });

/** A server on a copy of the seed and an Expert's session; `base` is main's head. */
async function expertServer(): Promise<{
  server: TestServer;
  cookie: string;
  userId: string;
  base: string;
}> {
  const { repoPath, workspace } = await seeded().copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
  return { server, cookie, userId, base: seeded().commits[0] as string };
}

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function post(
  app: FastifyInstance,
  cookie: string,
  url: string,
  payload: Record<string, unknown>,
): Promise<Answer> {
  const response = await app.inject({ method: "POST", url, headers: { cookie }, payload });
  return { status: response.statusCode, body: response.json() };
}

async function proposalRefs(server: TestServer) {
  return (await server.app.models.listRefs()).filter((ref) => ref.kind === "proposal");
}

function introduced(answer: Answer): (string | undefined)[][] {
  return CompileErrorsDetails.parse(answer.body.details).introduced.map((d) => [d.code, d.target]);
}

function expectRefused(answer: Answer): void {
  expect([answer.status, answer.body.code]).toEqual([422, "invalid_changes"]);
  expect(InvalidChangesDetails.parse(answer.body.details)).toEqual(REFUSED);
}

describe("client-supplied renamedKeys cannot hide a new error (ADR-0021)", () => {
  test("commitChanges: a fake rename between two existing keys is refused", async () => {
    const { server, cookie, base } = await expertServer();
    const url = "/api/v1/refs/main/commits";

    // Both keys exist in the base model: an existence check on `from` and `to` is satisfied.
    const model = await server.app.inject({
      method: "GET",
      url: `/api/v1/refs/${base}/model`,
      headers: { cookie },
    });
    expect(Object.keys(model.json().model.elements)).toEqual(
      expect.arrayContaining(["data:old", "data:victim"]),
    );

    // Without renamedKeys the gate sees the new error.
    const honest = await post(server.app, cookie, url, {
      expectedParent: base,
      changes: SWAP,
      origin: "editor",
    });
    expect(honest).toMatchObject({ status: 422, body: { code: "compile_errors" } });
    expect(introduced(honest)).toEqual([["C4V-MD-001", "data:victim"]]);

    // With the fake rename the change is refused before the gate, and main stays.
    const faked = await post(server.app, cookie, url, {
      expectedParent: base,
      changes: SWAP,
      renamedKeys: FAKE_RENAME,
      origin: "editor",
    });
    expectRefused(faked);
    expect(await server.app.models.resolve("main")).toBe(base);
  });

  test("createProposal: the fake rename is refused and no proposal is created", async () => {
    const { server, cookie, base } = await expertServer();
    const created = await post(server.app, cookie, "/api/v1/proposals", {
      title: "Swap",
      target: "main",
      baseCommit: base,
      changes: SWAP,
      renamedKeys: FAKE_RENAME,
      origin: "editor",
    });
    expectRefused(created);
    expect(await proposalRefs(server)).toEqual([]);
  });

  test("commitToProposal: the swap appended with the fake rename to a clean proposal is refused", async () => {
    const { server, cookie, userId, base } = await expertServer();
    // A clean proposal as the create leaves it (one git process where the create runs about
    // twenty), then the swap appended with the fake rename.
    const head = await seedProposal(server, {
      number: 1,
      base,
      files: { "catalog/crm.c4v": 'system crm "CRM" {\n  category crm\n}\n' },
      title: "CRM",
      origin: "editor",
      createdBy: userId,
    });
    const appended = await post(server.app, cookie, "/api/v1/proposals/1/commits", {
      expectedHead: head,
      changes: SWAP,
      renamedKeys: FAKE_RENAME,
      origin: "editor",
    });
    expectRefused(appended);
    expect(await server.app.models.resolve("proposal/1")).toBe(head);
  });
});

describe("a genuine rename keeps its inherited findings, a new error beside it still blocks", () => {
  /** Renames data:old to data:renamed (its MD-001 inherited) and introduces MD-001 on victim. */
  const RENAME_AND_BREAK: FileChanges = {
    upsert: [
      {
        path: "catalog/masterdata.c4v",
        content: 'masterData renamed "Old" {\n}\nmasterData victim "Victim" {\n}\n',
      },
    ],
    delete: [],
  };
  const GENUINE = { "data:old": "data:renamed" } as const;

  test("commitChanges answers compile_errors with only the new finding", async () => {
    const { server, cookie, base } = await expertServer();

    // Without the rename map the renamed element's inherited MD-001 counts as new as well.
    const unmapped = await post(server.app, cookie, "/api/v1/refs/main/commits", {
      expectedParent: base,
      changes: RENAME_AND_BREAK,
      origin: "editor",
    });
    expect(unmapped).toMatchObject({ status: 422, body: { code: "compile_errors" } });
    expect(introduced(unmapped)).toEqual([
      ["C4V-MD-001", "data:renamed"],
      ["C4V-MD-001", "data:victim"],
    ]);

    // The genuine rename passes the check and maps the inherited finding; the new one blocks.
    const committed = await post(server.app, cookie, "/api/v1/refs/main/commits", {
      expectedParent: base,
      changes: RENAME_AND_BREAK,
      renamedKeys: GENUINE,
      origin: "editor",
    });
    expect(committed).toMatchObject({ status: 422, body: { code: "compile_errors" } });
    expect(introduced(committed)).toEqual([["C4V-MD-001", "data:victim"]]);
    expect(await server.app.models.resolve("main")).toBe(base);
  });

  test("createProposal answers compile_errors with only the new finding", async () => {
    const { server, cookie, base } = await expertServer();
    const proposed = await post(server.app, cookie, "/api/v1/proposals", {
      title: "Rename and break",
      target: "main",
      baseCommit: base,
      changes: RENAME_AND_BREAK,
      renamedKeys: GENUINE,
      origin: "editor",
    });
    expect(proposed).toMatchObject({ status: 422, body: { code: "compile_errors" } });
    expect(introduced(proposed)).toEqual([["C4V-MD-001", "data:victim"]]);
    expect(await proposalRefs(server)).toEqual([]);
  });
});
