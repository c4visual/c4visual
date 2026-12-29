import { randomUUID } from "node:crypto";
import { InterviewWriter } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { afterEach, beforeAll, expect } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import type { InterviewAgentObservation } from "../src/ai/interview-agent.ts";
import { InterviewAnthropic } from "../src/ai/interview-anthropic.ts";
import type { InterviewDraftActor } from "../src/ai/interview-drafts.ts";
import { invitationGrantSource } from "../src/ai/invitations.ts";
import { type GrantSource, livePrincipalOf } from "../src/auth/access.ts";
import { authContextOf } from "../src/auth/grants.ts";
import type { Principal } from "../src/auth/permissions.ts";
import { hashToken } from "../src/auth/sessions.ts";
import type { Database } from "../src/db/client.ts";
import { aiSettings, interviewSessions, users } from "../src/db/schema.ts";
import { useSeededRepository } from "./git-seed.ts";
import {
  restoreTables,
  sessionFor,
  snapshotTables,
  type TestServer,
  useTestServer,
} from "./helpers.ts";
import { scriptedAnthropic } from "./scripted-anthropic.ts";

export const AGENT_DSL = "departments/sales/sales.c4v";
const BASE = {
  "c4visual.json": '{"dslVersion":"0"}',
  "catalog/org.c4v": 'company demo "Demo" {}',
  "catalog/systems.c4v":
    'system erp "ERP" { category erp description "CATALOG_PRIVATE_DETAIL" }\nsystem crm "CRM" { category crm }',
  [AGENT_DSL]: 'department sales "Sales" { role clerk "Clerk" {} process order "Order" {} }\n',
  "departments/other/other.c4v":
    'department other "Other" { description "OTHER_PRIVATE_DETAIL" role secret "Secret" {} }',
};
// Repeated reads of objects come from memory (git-seed.ts): about a third of the git
// processes of a test, seconds of a loaded CI machine. So do the reads of objects another
// copy ran, and every ref listing.
/** Files a test file adds to or replaces in `BASE` (`withAgentFiles`), before the seed runs. */
let extraFiles: Readonly<Record<string, string>> = {};
/**
 * Adds files to the fixture's `main` or replaces some of `BASE`'s, for the whole test file: call
 * it at the top of the file, before its first test (the seed runs in `beforeAll`).
 */
export function withAgentFiles(files: Readonly<Record<string, string>>): void {
  extraFiles = files;
}
const seeded = useSeededRepository(
  async () => [{ ref: "main", parent: null, files: { ...BASE, ...extraFiles } }],
  { answerRepeats: true, followRefs: true },
);
const startServer = useTestServer({ warm: true, compiles: true });
export const AGENT_START = new Date("2026-11-09T00:00:00Z");
const providers: Awaited<ReturnType<typeof scriptedAnthropic>>[] = [];
afterEach(async () => {
  for (const provider of providers.splice(0)) await provider.close();
});

interface Arranged {
  readonly id: string;
  readonly writer: InterviewWriter;
  readonly admin: { readonly cookie: string; readonly userId: string };
  readonly owner: { readonly cookie: string; readonly userId: string };
  /** The owner's login token, for the actor's principal. */
  readonly token: string;
}

/**
 * The actor's principal as production interview turns read it (app.ts `liveInterviewPrincipal`):
 * {@link livePrincipalOf} on a request whose login the access hook resolved, so every call reads
 * the grants and then the roles and the exact login again.
 */
export function livePrincipal(
  db: Database,
  userId: string,
  sessionHash: string,
  grants: GrantSource,
  now: () => Date,
): () => Promise<Principal | null> {
  const request = {
    auth: { ...authContextOf(userId, [], "session"), sessionHash },
    routeOptions: { config: { transport: "interview" } },
  } as unknown as FastifyRequest;
  return () => livePrincipalOf(request, db, grants, now);
}

/** An invited owner who began the interview and holds its writer lease. */
async function arrange(server: TestServer): Promise<Arranged> {
  const admin = await sessionFor(server, [{ role: "admin" }]);
  const owner = await sessionFor(server, []);
  await server.db.update(users).set({ lastLoginAt: AGENT_START }).where(eq(users.id, owner.userId));
  const settings = { ...defaultAiSettings("claude-opus-5-5"), enabled: true };
  await server.db
    .insert(aiSettings)
    .values({ id: 1, settings })
    .onConflictDoUpdate({ target: aiSettings.id, set: { settings } });
  const invited = await server.app.inject({
    method: "POST",
    url: "/api/v1/interview-invitations",
    headers: { cookie: admin.cookie },
    payload: { userId: owner.userId, department: "org:sales" },
  });
  expect(invited.statusCode, invited.body).toBe(201);
  const id = invited.json().invitation.id as string;
  const begin = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/begin`,
    headers: { cookie: owner.cookie },
    payload: { noticeVersion: "8" },
  });
  expect(begin.statusCode, begin.body).toBe(200);
  const acquired = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/writer`,
    headers: { cookie: owner.cookie },
    payload: { takeover: false },
  });
  expect(acquired.statusCode, acquired.body).toBe(200);
  const writer = InterviewWriter.parse(acquired.json().writer);
  const token = server.app.unsignCookie(owner.cookie.slice(owner.cookie.indexOf("=") + 1)).value;
  if (token === null) throw new Error("Missing fictional login token");
  return { id, writer, admin, owner, token };
}
// The owner who holds the writer lease is arranged once for the file and restored into each
// test's own database: arranging it took about a second of every test on a loaded
// machine. Arranging writes nothing to git.
let arranged: { readonly rows: string; readonly ids: Arranged } | undefined;
beforeAll(async () => {
  const repo = await seeded().copy({ forFile: true });
  const server = await startServer({
    config: {
      repoPath: repo.repoPath,
      compileWorkers: 1,
      ai: { apiKey: "fictional-local-test-only", defaultModel: "claude-opus-5-5" },
    },
    deps: { workspace: repo.workspace, now: () => AGENT_START },
  });
  const ids = await arrange(server);
  arranged = { rows: await snapshotTables(server.client), ids };
  // Closed before the tests (nothing of it runs on beside them), its database back in the pool
  // for the first test.
  await startServer.recycle();
});

/** Where an interview stands: the rows of every table and the repository, for {@link agentFixture} to go on from. */
export interface AgentState {
  readonly rows: string;
  readonly repoPath: string;
}
/**
 * The state `work` leaves, arranged once per file in a `beforeAll` of its own: for tests that go on
 * from the same answer or proposal. `work` calls {@link agentFixture} with `forFile`.
 */
export function useAgentState(
  work: () => Promise<Awaited<ReturnType<typeof agentFixture>>>,
): () => AgentState {
  let state: AgentState | undefined;
  beforeAll(async () => {
    const { server, repo } = await work();
    state = { rows: await snapshotTables(server.client), repoPath: repo.repoPath };
    await startServer.recycle();
    for (const provider of providers.splice(0)) await provider.close();
  });
  return () => {
    if (!state) throw new Error("useAgentState(): call inside a test or a later hook");
    return state;
  };
}

export async function agentFixture(
  script: Parameters<typeof scriptedAnthropic>[0],
  options: {
    readonly withPeer?: boolean;
    readonly providerTimeoutMs?: number;
    /** Go on from this state instead of an interview without an answer. */
    readonly from?: AgentState;
    /** Keep the repository for the file's tests: for the `work` of {@link useAgentState}. */
    readonly forFile?: boolean;
  } = {},
) {
  if (!arranged) throw new Error("agentFixture(): call inside a test");
  const provider = await scriptedAnthropic(script);
  providers.push(provider);
  const repo = await seeded().copy({
    ...(options.from === undefined ? {} : { from: options.from.repoPath }),
    ...(options.forFile === undefined ? {} : { forFile: options.forFile }),
  });
  let now = AGENT_START;
  const server = await startServer({
    config: {
      repoPath: repo.repoPath,
      compileWorkers: 1,
      ai: { apiKey: "fictional-local-test-only", defaultModel: "claude-opus-5-5" },
    },
    deps: {
      workspace: repo.workspace,
      now: () => now,
      interviewAnthropic: new InterviewAnthropic({
        apiKey: "fictional-local-test-only",
        fetch: provider.fetch,
        // A scripted 429, 503 or 529 is retried: no test waits the production backoff.
        retryBaseMs: 5,
        ...(options.providerTimeoutMs === undefined
          ? {}
          : { timeoutMs: options.providerTimeoutMs }),
      }),
    },
  });
  const peer = options.withPeer
    ? await startServer({
        database: server,
        config: {
          repoPath: repo.repoPath,
          compileWorkers: 1,
          ai: { apiKey: "fictional-local-test-only", defaultModel: "claude-opus-5-5" },
        },
        deps: {
          workspace: repo.workspace,
          now: () => now,
          interviewAnthropic: new InterviewAnthropic({
            apiKey: "fictional-local-test-only",
            fetch: provider.fetch,
            retryBaseMs: 5,
            ...(options.providerTimeoutMs === undefined
              ? {}
              : { timeoutMs: options.providerTimeoutMs }),
          }),
        },
      })
    : null;
  // Both startups revoke the sessions of test-provider logins: restored after them.
  await server.app.ready();
  await peer?.app.ready();
  await restoreTables(server.client, (options.from ?? arranged).rows);
  const { id, writer, admin, owner, token } = arranged.ids;
  const settings = { ...defaultAiSettings("claude-opus-5-5"), enabled: true };
  const actor: InterviewDraftActor = {
    userId: owner.userId,
    loginSessionHash: hashToken(token),
    principal: livePrincipal(
      server.db,
      owner.userId,
      hashToken(token),
      invitationGrantSource(server.db, () => now),
      () => now,
    ),
  };
  const current = async () => {
    const [row] = await server.db
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, id));
    if (!row) throw new Error("Missing interview session");
    return row;
  };
  return {
    server,
    provider,
    repo,
    admin,
    owner,
    id,
    writer,
    actor,
    current,
    settings,
    peer,
    time(date: Date) {
      now = date;
    },
    turn: async (
      options: {
        text?: string;
        locale?: "de" | "en";
        requestId?: string;
        onText?: (delta: string) => void | Promise<void>;
        /** The assistant's opening reply instead of an answer. */
        opening?: true;
        observe?: (event: InterviewAgentObservation) => void;
      } = {},
    ) =>
      server.app.interviewAgent.turn({
        id,
        actor,
        writer,
        revision: (await current()).revision,
        requestId: options.requestId ?? randomUUID(),
        ...(options.opening
          ? { opening: options.opening }
          : { text: options.text ?? "We take sales orders" }),
        locale: options.locale ?? "en",
        ...(options.onText ? { onText: options.onText } : {}),
        ...(options.observe ? { observe: options.observe } : {}),
      }),
  };
}
