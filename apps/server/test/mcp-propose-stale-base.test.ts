// A stale base: an MCP client reads a file at commit A (get_file), a collaborator changes the
// same file on main (commit B), then the client sends its edited copy of A as whole-file
// `content` through propose_change. Were the tool to read B itself and use B as the proposal's
// base, the proposal would silently revert the collaborator's change. ADR-0021: "Saves that send
// FileChanges: the client sends the base commit it loaded". So the client passes `base` (the
// commit get_file answered): a file changed since then is
// refused with ref_changed, a replacement without `base` with base_required. Real git + PGlite +
// the SDK's Streamable HTTP client, a KeyUser token [read, propose]. The collaborators' commits
// and the proposal are seeded once per file (one git fast-import), so a test does at most one
// write through the tool.

import type { GitWorkspace } from "@c4visual/workspace";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { proposals } from "../src/db/schema.ts";
import { proposalCommit, seedProposal, useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const PATH = "departments/einkauf/einkauf.c4v";
const NOTES = "departments/einkauf/notizen.c4v";
const VERSION_A = 'department einkauf "Einkauf" {\n  uses erp\n}\n';
// The collaborator's change (commit B): a comment line the MCP client never saw.
const COLLEAGUE_LINE = "  // Kollegin: Rahmenvertrag 2027\n";
const VERSION_B = `department einkauf "Einkauf" {\n  uses erp\n${COLLEAGUE_LINE}}\n`;
const NOTES_B = "// Notizen\n// Kollegin\n";
// The client's edit, made on A: renames the department's display name.
const CLIENT_EDIT_OF_A = 'department einkauf "Einkauf und Beschaffung" {\n  uses erp\n}\n';
const TITLE = "Einkauf heißt jetzt Einkauf und Beschaffung";

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  [PATH]: VERSION_A,
  [NOTES]: "// Notizen\n",
};

/** The proposal's first commit, on A; the second changes {@link PATH} on it. */
const PORTAL = { [NOTES]: "// Portal\n" };

/**
 * A on `main`; the collaborators' commits on A, on no branch (a test moves `main` to one): B
 * changes {@link PATH}, B' only {@link NOTES}; proposal #1's two commits on its branch.
 */
const seeded = useSeededRepository([
  { ref: "main", parent: null, files: BASE },
  { ref: null, parent: 0, files: { [PATH]: VERSION_B }, message: "Kollegin" },
  { ref: null, parent: 0, files: { [NOTES]: NOTES_B }, message: "Kollegin" },
  proposalCommit({ number: 1, parent: 0, files: PORTAL, origin: "mcp" }),
  { ref: "proposal/1", parent: 3, files: { [PATH]: VERSION_B }, message: "Nachtrag" },
]);

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

function jsonOf(result: CallResult) {
  const content = result.content as ReadonlyArray<{ type: string; text?: string }>;
  return JSON.parse(content.map((item) => item.text ?? "").join(""));
}

interface Fixture {
  readonly server: TestServer;
  readonly repository: GitWorkspace;
  readonly client: Client;
  /** The KeyUser the client's token belongs to. */
  readonly userId: string;
  readonly commitA: string;
  /** The collaborator's commit of {@link PATH} on A. */
  readonly commitB: string;
  /** The collaborator's commit of {@link NOTES} alone on A. */
  readonly notesOnly: string;
  /** Proposal #1's commits: the first, on A, and the next one. */
  readonly proposal: readonly [string, string];
  call(name: string, args: Record<string, unknown>): Promise<CallResult>;
  /** The collaborator's commit lands on `main` (one git process). */
  collaborate(commit: string): Promise<void>;
}

/** A server on a copy of the seed (`main` at A) and an MCP client of an Einkauf KeyUser. */
async function setup(): Promise<Fixture> {
  const { repoPath, workspace: repository } = await seeded().copy();
  const [commitA, commitB, notesOnly, first, next] = seeded().commits as [
    string,
    string,
    string,
    string,
    string,
  ];
  const server = await startServer({ config: { repoPath }, deps: { workspace: repository } });
  const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
  const { userId } = await sessionFor(server, [{ role: "keyuser", department: "einkauf" }]);
  const { token } = await createApiToken(server.db, {
    userId,
    name: "mcp client",
    expiresInDays: 1,
    scopes: ["read", "propose"],
  });
  const client = new Client({ name: "c4visual-test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp?lang=en", base), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return {
    server,
    repository,
    client,
    userId,
    commitA,
    commitB,
    notesOnly,
    proposal: [first, next],
    call: (name, args) => client.callTool({ name, arguments: args }),
    async collaborate(commit) {
      await writeCommits(repoPath, [{ ref: "main", at: commit }]);
    },
  };
}

describe("propose_change with a whole-file replacement read at an older commit", () => {
  test("is refused with ref_changed naming the file instead of reverting a collaborator's change", async () => {
    const fixture = await setup();
    try {
      // 1. The client reads version A.
      const read = jsonOf(await fixture.call("get_file", { path: PATH }));
      expect(read).toMatchObject({ ref: "main", commit: fixture.commitA, content: VERSION_A });

      // 2. A collaborator commits B on main.
      await fixture.collaborate(fixture.commitB);

      // 3. The client submits its edited copy of A as whole-file content, with base = A.
      const answer = await fixture.call("propose_change", {
        title: TITLE,
        base: read.commit,
        changes: [{ path: PATH, content: CLIENT_EDIT_OF_A }],
      });
      expect(answer.isError).toBe(true);
      const { error } = jsonOf(answer);
      expect(error.code).toBe("ref_changed");
      expect(error.message).toContain(`"${PATH}"`);

      // Without base the tool cannot tell, so a replacement of an existing file is refused too.
      const unbased = await fixture.call("propose_change", {
        title: TITLE,
        changes: [{ path: PATH, content: CLIENT_EDIT_OF_A }],
      });
      expect(unbased.isError).toBe(true);
      expect(jsonOf(unbased).error.code).toBe("base_required");
      expect(jsonOf(unbased).error.message).toContain(`"${PATH}"`);

      expect(await fixture.server.db.select().from(proposals)).toEqual([]);
    } finally {
      await fixture.client.close();
    }
  });

  test("goes onto the head when only another file changed since base", async () => {
    const fixture = await setup();
    try {
      // The client read A (as get_file answers it above); then a collaborator changed only NOTES.
      await fixture.collaborate(fixture.notesOnly);

      const answer = await fixture.call("propose_change", {
        title: TITLE,
        base: fixture.commitA,
        changes: [{ path: PATH, content: CLIENT_EDIT_OF_A }],
      });
      expect(answer.isError, JSON.stringify(answer)).toBeFalsy();
      const created = jsonOf(answer);
      const [row] = await fixture.server.db.select().from(proposals);
      expect(row?.baseCommit).toBe(fixture.notesOnly);
      // The client's file as sent; the collaborator's other file stays.
      const head = await fixture.repository.readFiles(created.commit);
      expect(head.get(PATH)).toBe(CLIENT_EDIT_OF_A);
      expect(head.get(NOTES)).toBe(NOTES_B);
    } finally {
      await fixture.client.close();
    }
  });

  test("an append to a proposal that got another commit since base is refused", async () => {
    const fixture = await setup();
    try {
      // The client opened #1 (its first commit) and read PATH there; then the proposal moved on.
      const [first, next] = fixture.proposal;
      await seedProposal(fixture.server, {
        number: 1,
        base: fixture.commitA,
        head: next,
        files: { ...PORTAL, [PATH]: VERSION_B },
        title: "Einkauf: Lieferantenportal",
        origin: "mcp",
        createdBy: fixture.userId,
      });

      const stale = await fixture.call("propose_change", {
        proposal: 1,
        title: TITLE,
        base: first,
        changes: [{ path: PATH, content: CLIENT_EDIT_OF_A }],
      });
      expect(stale.isError).toBe(true);
      expect(jsonOf(stale).error.code).toBe("ref_changed");
      expect(jsonOf(stale).error.message).toContain(`"${PATH}"`);
      // The proposal keeps the later commit as its head.
      expect(await fixture.repository.resolve("refs/heads/proposal/1")).toBe(next);
    } finally {
      await fixture.client.close();
    }
  });
});
