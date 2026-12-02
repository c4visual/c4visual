import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GitWorkspace } from "@c4visual/workspace";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { type Relay, startRelay } from "../../../packages/workspace/test/git-http-relay.ts";
import { MIRROR_OFF, type MirrorConfig } from "../src/config.ts";
import { auditEvents } from "../src/db/schema.ts";
import type { MirrorPush } from "../src/mirror/mirror-service.ts";
import { refsOf, useSeededRepository, withoutFsync } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The push mirror in the server (ADR-0031): with the mirror variables set,
// the startup push and every ref update of main, scenario/* and snapshot/* reach a local bare
// remote served over https (the workspace's test relay and test CA); proposal/* and
// refs/archive/* never do. A failing remote is logged and never undoes the write, and the token
// appears in no answer, log line or audit row.

const TLS_DIR = fileURLToPath(
  new URL("../../../packages/workspace/test/fixtures/mirror-tls/", import.meta.url),
);
const TLS = {
  key: readFileSync(join(TLS_DIR, "server-key.pem"), "utf8"),
  cert: readFileSync(join(TLS_DIR, "server.pem"), "utf8"),
};
const TOKEN = "glpat-server-mirror-test-token";
const HEADER = `Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString("base64")}`;

const seeded = useSeededRepository(
  [
    {
      ref: "main",
      parent: null,
      files: {
        "c4visual.json": WORKSPACE_CONFIG,
        "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
      },
    },
    { ref: "scenario/erp-2027", at: 0 },
    { ref: "proposal/3", parent: 0, files: { "catalog/plm.c4v": 'system plm "PLM" {}\n' } },
    { ref: "refs/archive/proposal/1", at: 0 },
  ],
  { answerRepeats: true, followRefs: true },
);
const startServer = useTestServer({ warm: true });

let dir: string;
let remote: GitWorkspace;
let remotes = 0;
let relay: Relay;

// One relay per file, each test its own bare remote behind it: a test that pushes
// sees only its own refs, whatever ran before it. The relay's receive-pack flushes nothing to disk
// in it (`withoutFsync`).
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "c4v-mirror-remote-"));
  relay = await startRelay(() => remote, { tls: TLS, requireAuthorization: HEADER });
});

beforeEach(async () => {
  remote = await GitWorkspace.init(join(dir, `remote-${++remotes}.git`));
  await withoutFsync(remote.gitDir);
});

afterAll(async () => {
  await relay?.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function serverWith(mirror: MirrorConfig, push?: MirrorPush): Promise<TestServer> {
  const { repoPath, workspace } = await seeded().copy();
  return startServer({
    config: { repoPath, mirror },
    deps: { workspace, ...(push === undefined ? {} : { mirror: { push } }) },
  });
}

/**
 * The real push, but the first (the startup push) answered without git: for a test of the pushes
 * the audit trigger starts. Its remote stays empty until the first of them.
 */
function afterStartup(): MirrorPush {
  let pushes = 0;
  return (workspace, request) =>
    pushes++ === 0
      ? Promise.resolve({ status: "pushed", refs: [] })
      : workspace.pushMirror(request);
}

async function post(
  app: FastifyInstance,
  cookie: string,
  url: string,
  payload: Record<string, unknown>,
): Promise<{ status: number; text: string }> {
  const response = await app.inject({ method: "POST", url, headers: { cookie }, payload });
  return { status: response.statusCode, text: response.body };
}

/** Everything the server wrote that someone could read: logs and audit rows. */
async function readable(server: TestServer): Promise<string> {
  const rows = await server.db.select().from(auditEvents);
  return JSON.stringify([server.logs, rows]);
}

/** The mirror on the relay with the right token. */
const working = (): MirrorConfig => ({
  ...MIRROR_OFF,
  url: relay.url,
  token: TOKEN,
  caFile: join(TLS_DIR, "ca.pem"),
});

/** The token, raw or in its Basic header, appears in none of `texts`. */
function expectNoToken(texts: readonly string[]): void {
  for (const text of texts) {
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(HEADER.slice("Basic ".length));
  }
}

// A push is several git processes on each side, so a test pushes once: the startup
// push, then a scenario and a snapshot, each pushed by the audit trigger after a startup push
// answered without git. Each test has its own empty remote, which a real push makes the
// copy's mirrored refs (forced, pruned within them).
describe("push mirror", () => {
  test("the startup push sends main and the scenarios; proposals and archives never", async () => {
    const server = await serverWith(working());
    await server.app.ready();
    await server.app.mirror.idle();

    const refs = await refsOf(remote.gitDir);
    expect([...refs.keys()].sort()).toEqual(["refs/heads/main", "refs/heads/scenario/erp-2027"]);
    expect(refs.get("refs/heads/main")).toBe(seeded().commits[0]);
    expect(server.app.mirror.status()).toMatchObject({
      state: "ok",
      configured: { url: true, token: true },
      url: relay.url,
      lastError: null,
    });
    expect(server.app.mirror.status().refs.map((ref) => ref.name)).toEqual([
      "main",
      "scenario/erp-2027",
    ]);
    expect(relay.authorizations.every((header) => header === HEADER)).toBe(true);
    expectNoToken([await readable(server)]);
  });

  test.each([
    ["scenario", "/api/v1/scenarios", { name: "soll-2027", from: "main" }, "scenario/soll-2027"],
    ["snapshot", "/api/v1/snapshots", { name: "ist-2026", ref: "main" }, "snapshot/ist-2026"],
  ])("a %s created after startup reaches the remote", async (_, url, payload, name) => {
    const requests = relay.authorizations.length;
    const server = await serverWith(working(), afterStartup());
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const ref = name.startsWith("snapshot/") ? `refs/tags/${name}` : `refs/heads/${name}`;
    // The startup push is done before the write, so only the audit trigger (mirroredAudit in
    // buildApp) can bring the new ref to the remote: no request has reached the relay yet (no
    // git process to see that).
    await server.app.mirror.idle();
    expect(relay.authorizations.length).toBe(requests);

    const created = await post(server.app, cookie, url, payload);
    expect(created.status).toBe(201);
    await server.app.mirror.idle();

    const refs = await refsOf(remote.gitDir);
    expect([...refs.keys()].sort()).toEqual(
      ["refs/heads/main", "refs/heads/scenario/erp-2027", ref].sort(),
    );
    expect(server.app.mirror.status()).toMatchObject({ state: "ok", lastError: null });
    expect(server.app.mirror.status().refs.map((mirrored) => mirrored.name)).toEqual(
      ["main", "scenario/erp-2027", name].sort(),
    );
    expect(relay.authorizations.every((header) => header === HEADER)).toBe(true);
    expectNoToken([created.text, await readable(server)]);
  });

  test("a failing remote is logged without the token and never undoes the write", async () => {
    const wrong = "glpat-refused-mirror-token";
    const mirror = { ...MIRROR_OFF, url: relay.url, token: wrong, caFile: join(TLS_DIR, "ca.pem") };
    const server = await serverWith(mirror);
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);

    const scenario = await post(server.app, cookie, "/api/v1/scenarios", {
      name: "trotzdem",
      from: "main",
    });
    expect(scenario.status).toBe(201);
    await server.app.mirror.idle();
    expect((await refsOf(server.repoPath)).has("refs/heads/scenario/trotzdem")).toBe(true);
    expect((await refsOf(remote.gitDir)).has("refs/heads/scenario/trotzdem")).toBe(false);

    const status = server.app.mirror.status();
    expect(status.state).toBe("failing");
    expect(status.lastError?.message).toContain(new URL(relay.url).host);
    const warnings = server.logs
      .map((line) => JSON.parse(line) as { msg?: string; level?: number; error?: string })
      .filter((line) => line.msg === "mirror push failed");
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0]?.level).toBe(40);
    const basic = Buffer.from(`x-access-token:${wrong}`).toString("base64");
    for (const text of [scenario.text, await readable(server), status.lastError?.message ?? ""]) {
      expect(text).not.toContain(wrong);
      expect(text).not.toContain(basic);
      expect(text).not.toContain("repo.git");
    }
  });
});
