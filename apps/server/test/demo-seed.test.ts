import type { ServerResponse } from "node:http";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import {
  AiSettingsResponse,
  CreateCommentRequest,
  CreateOperationsProposalRequest,
  InterviewProposalReview,
  InterviewTurnRequest,
  LocalAccountsResponse,
  ProcessDescriptionSchema,
  ProposalCommentsResponse,
  ProposalsResponse,
} from "@c4visual/api-contract";
import { FolderWorkspace } from "@c4visual/workspace";
import { afterAll, beforeAll, expect, test } from "vitest";
import { InterviewAnthropic } from "../src/ai/interview-anthropic.ts";
import { useSeededRepository } from "./git-seed.ts";
import { ADMIN, sessionFor, useTestServer } from "./helpers.ts";
import { EXAMPLE_UPLOAD_TIMEOUT } from "./model-fixtures.ts";
import {
  type ScriptedAnthropicRequest,
  scriptedAnthropic,
  sendAnthropicEvents,
} from "./scripted-anthropic.ts";

// What `pnpm demo up` seeds (scripts/demo-seed.mjs), against a
// listening server without OIDC, as in the demo's stack: the demo users' local accounts (ADR-0038)
// with the demo's passwords, the loader's call, the KeyUsers' proposals with the Expert's
// Rückfrage, and the Einkauf KeyUser's interview up to its submitted proposal, each person signed
// in with their account on the product's own sign-in.
// `main` holds the demo company here, as the loader leaves it, so the loader answers
// `not-empty` (its load is tested in test/demo.test.ts) and the test does not compile the demo
// three times. The interview's AI is a scripted provider that takes the script as the demo's
// stand-in does (`PUT /mock/script`, apps/web/e2e/support/interview-provider-server.mjs) and
// answers the real SDK's requests from it. The script and its data are `$TURBO_ROOT$` test inputs
// (turbo.json).

type Step =
  | { readonly text: string }
  | { readonly tool: { readonly name: string; readonly input: Record<string, unknown> } };

interface DemoProposals {
  readonly proposals: ReadonlyArray<{ readonly title: string }>;
  readonly rueckfrage: { readonly elementKey: string; readonly body: string };
  readonly interview: {
    readonly author: string;
    readonly department: string;
    readonly turns: ReadonlyArray<{ readonly answer: string; readonly steps: readonly Step[] }>;
  };
}

interface SeedResult {
  readonly accounts: boolean;
  readonly loaded: boolean;
  readonly proposed: boolean;
  readonly interviewed: number | undefined;
  readonly refs: readonly string[];
  readonly proposals: unknown;
}

/** The part of scripts/demo-seed.mjs this test uses (a plain .mjs: no types of its own). */
interface DemoSeed {
  seed(options: {
    readonly baseUrl: string;
    readonly admin: { readonly username: string; readonly password: string };
    readonly passwords: Readonly<Record<string, string>>;
    readonly mock: { readonly url: string; readonly key: string };
  }): Promise<SeedResult>;
  demoHoldings(options: {
    readonly baseUrl: string;
    readonly admin: { readonly username: string; readonly password: string };
  }): Promise<Pick<SeedResult, "refs" | "proposals">>;
  readDemoProposals(): DemoProposals;
  proposalRequests(demo: DemoProposals, base: string): ReadonlyArray<{ readonly body: unknown }>;
  rueckfrageRequest(demo: DemoProposals): { readonly body: unknown };
  readonly DEMO_USERS: ReadonlyArray<{
    readonly username: string;
    readonly name: string;
    readonly role: string;
    readonly department?: string;
  }>;
}

// A specifier the type checker does not resolve: the script is JavaScript without declarations.
const SCRIPT = new URL("../../../scripts/demo-seed.mjs", import.meta.url).href;
const script = (await import(SCRIPT)) as DemoSeed;
const demo = script.readDemoProposals();
const example = await new FolderWorkspace(
  fileURLToPath(new URL("../../../examples/demo-company/", import.meta.url)),
).readFiles();

const startServer = useTestServer({ warm: true, compiles: example, compileInProcess: true });
const seeded = useSeededRepository(
  [{ ref: "main", parent: null, files: Object.fromEntries(example) }],
  { answerRepeats: true, followRefs: true },
);

/** The stand-in's fictional key: the seed programs it with this one, the SDK calls with it. */
const MOCK_KEY = "fictional-demo-seed-key";

/** The demo's local admin, `setup` as scripts/demo.mjs names it: `admin` is an account there. */
const SETUP = { username: "setup", password: ADMIN.password } as const;

/** The passwords the demo keeps for its accounts, by username. */
const PASSWORDS = Object.fromEntries(
  script.DEMO_USERS.map((user, index) => [user.username, `demo-password-${index}-x`]),
);

let ai: Awaited<ReturnType<typeof scriptedAnthropic>>;
let steps: readonly Step[] = [];
let answered = 0;
beforeAll(async () => {
  ai = await scriptedAnthropic((request, response) => answer(request, response));
});
afterAll(async () => {
  await ai.close();
});

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

/** The stand-in's protocol: the script, the SDK's token counts, and one step per message. */
function answer(request: ScriptedAnthropicRequest, response: ServerResponse) {
  if (request.path === "/mock/script") {
    if (request.headers.authorization !== `Bearer ${MOCK_KEY}`) return json(response, 403, {});
    steps = (request.body as { steps: readonly Step[] }).steps;
    answered = 0;
    return json(response, 200, { ok: true });
  }
  if (request.headers["x-api-key"] !== MOCK_KEY) return json(response, 403, {});
  if (request.path === "/v1/messages/count_tokens") return json(response, 200, { input_tokens: 9 });
  const index = answered++;
  const step = steps[index];
  if (step === undefined) return json(response, 409, { error: "Script exhausted" });
  const block =
    "tool" in step
      ? { type: "tool_use", id: `toolu_demo_${index}`, name: step.tool.name, input: {} }
      : { type: "text", text: "" };
  const delta =
    "tool" in step
      ? { type: "input_json_delta", partial_json: JSON.stringify(step.tool.input) }
      : { type: "text_delta", text: step.text };
  const usage = { input_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  sendAnthropicEvents(response, [
    {
      type: "message_start",
      message: {
        id: `msg_demo_${index}`,
        type: "message",
        role: "assistant",
        model: "claude-opus-5-5",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { ...usage, output_tokens: 0 },
      },
    },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "tool" in step ? "tool_use" : "end_turn", stop_sequence: null },
      usage: { output_tokens: 7 },
    },
    { type: "message_stop" },
  ]);
}

/** A port nothing listens on right now: the server's public URL names it before the listen. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}

/** A seed's answer without its proposals, which the server's schema checks separately. */
function outline(result: SeedResult) {
  return {
    accounts: result.accounts,
    loaded: result.loaded,
    proposed: result.proposed,
    interviewed: result.interviewed,
    refs: result.refs,
  };
}

test("the data is what the API takes: two operation proposals, an anchored Rückfrage, an interview", () => {
  const requests = script.proposalRequests(demo, "a".repeat(40));
  expect(requests).toHaveLength(2);
  for (const { body } of requests) CreateOperationsProposalRequest.parse(body);
  expect(CreateCommentRequest.parse(script.rueckfrageRequest(demo).body)).toMatchObject({
    requestsChanges: true,
    elementKey: demo.rueckfrage.elementKey,
  });
  // Each answer is a turn the server takes; each drafted process one the interview's tool takes.
  const writer = { token: "a".repeat(43), generation: 0 };
  for (const { answer, steps } of demo.interview.turns) {
    InterviewTurnRequest.parse({
      writer,
      revision: 0,
      requestId: "00000000-0000-4000-8000-000000000000",
      locale: "de",
      text: answer,
    });
    for (const step of steps) {
      if (!("tool" in step)) continue;
      expect(step.tool.name).toBe("draft_process");
      const description = ProcessDescriptionSchema.parse(step.tool.input.description);
      expect(description.department).toBe(demo.interview.department);
    }
  }
});

test("pnpm demo's seed: two open KeyUser proposals, one with the Expert's Rückfrage, once", {
  timeout: EXAMPLE_UPLOAD_TIMEOUT,
}, async () => {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const { repoPath, workspace } = await seeded().copy();
  const server = await startServer({
    config: {
      repoPath,
      publicUrl: baseUrl,
      // No OIDC: local accounts are on (`C4V_LOCAL_ACCOUNTS=auto`, ADR-0038).
      localAdmin: SETUP,
      ai: { apiKey: MOCK_KEY, defaultModel: "claude-opus-5-5" },
    },
    deps: {
      workspace,
      interviewAnthropic: new InterviewAnthropic({ apiKey: MOCK_KEY, fetch: ai.fetch }),
    },
  });
  await server.app.listen({ host: "127.0.0.1", port });
  const options = {
    baseUrl,
    admin: SETUP,
    passwords: PASSWORDS,
    mock: { url: ai.origin, key: MOCK_KEY },
  };

  const first = await script.seed(options);
  expect(outline(first)).toEqual({
    accounts: true,
    loaded: false,
    proposed: true,
    interviewed: 3,
    refs: ["main"],
  });

  // One local account per demo user with its role and department, its one-time password replaced
  // by the demo's: each signs in with it, as on the sign-in page.
  const admin = await sessionFor(server, [{ role: "admin" }]);
  const listed = await server.app.inject({
    method: "GET",
    url: "/api/v1/admin/local-accounts",
    headers: { cookie: admin.cookie },
  });
  expect(listed.statusCode, listed.body).toBe(200);
  const { accounts } = LocalAccountsResponse.parse(listed.json());
  expect(
    accounts.map(({ username, displayName, roles, disabled, mustChangePassword }) => ({
      username,
      displayName,
      roles,
      disabled,
      mustChangePassword,
    })),
  ).toEqual(
    [...script.DEMO_USERS]
      .sort((a, b) => a.username.localeCompare(b.username))
      .map(({ username, name, role, department }) => ({
        username,
        displayName: name,
        roles: [{ role, department: department ?? null }],
        disabled: false,
        mustChangePassword: false,
      })),
  );
  for (const user of script.DEMO_USERS) {
    const login = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: user.username, password: PASSWORDS[user.username] },
    });
    expect(login.statusCode, `${user.username}: ${login.body}`).toBe(200);
  }
  const proposals = ProposalsResponse.shape.proposals.parse(first.proposals);
  expect(
    proposals.map(({ number, status, origin, departments, reviewState }) => ({
      number,
      status,
      origin,
      departments,
      reviewState,
    })),
  ).toEqual([
    {
      number: 3,
      status: "open",
      origin: "interview",
      departments: ["org:einkauf"],
      reviewState: undefined,
    },
    {
      number: 2,
      status: "open",
      origin: "form",
      departments: ["org:einkauf"],
      reviewState: undefined,
    },
    {
      number: 1,
      status: "open",
      origin: "form",
      departments: ["org:vertrieb"],
      reviewState: "changes_requested",
    },
  ]);
  // The interview's proposal is Markus Becker's, as the KeyUsers' are theirs.
  expect(proposals.map((proposal) => proposal.createdBy.displayName)).toEqual([
    "Markus Becker",
    "Markus Becker",
    "Julia Schneider",
  ]);
  expect(proposals.map((proposal) => proposal.title)).toEqual([
    "Interview: Einkauf",
    ...demo.proposals.map((proposal) => proposal.title).reverse(),
  ]);

  // The Rückfrage: Thomas Wagner's, on the element the first proposal adds.
  const viewer = await sessionFor(server, [{ role: "viewer" }]);
  const thread = await server.app.inject({
    method: "GET",
    url: "/api/v1/proposals/1/comments",
    headers: { cookie: viewer.cookie },
  });
  expect(thread.statusCode, thread.body).toBe(200);
  const { comments } = ProposalCommentsResponse.parse(thread.json());
  expect(
    comments.map(({ author, elementKey, requestsChanges, body }) => ({
      author: author.displayName,
      elementKey,
      requestsChanges,
      body,
    })),
  ).toEqual([
    {
      author: "Thomas Wagner",
      elementKey: demo.rueckfrage.elementKey,
      requestsChanges: true,
      body: demo.rueckfrage.body,
    },
  ]);

  // The interview: its transcript for the Expert, the answers and the stand-in's texts in turn,
  // and the drafted process in the proposal. The AI assistant is off again.
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const review = await server.app.inject({
    method: "GET",
    url: "/api/v1/proposals/3/interview",
    headers: { cookie: expert.cookie },
  });
  expect(review.statusCode, review.body).toBe(200);
  const { transcript, names, evidence } = InterviewProposalReview.parse(review.json());
  const texts = demo.interview.turns.flatMap(({ answer, steps }) => [
    { role: "user", text: answer },
    ...steps.flatMap((step) => ("text" in step ? [{ role: "assistant", text: step.text }] : [])),
  ]);
  expect(transcript.state === "available" ? transcript.messages : transcript).toEqual(
    texts.map((message) => expect.objectContaining(message)),
  );
  expect(names).toHaveProperty(["process:lieferanten_bewerten"], "Lieferanten bewerten");
  // The drafted process's open point is the proposal's, for the review's "Open points".
  const drafted = demo.interview.turns.flatMap(({ steps }) =>
    steps.flatMap((step) => ("tool" in step ? [step.tool.input.description] : [])),
  );
  expect(evidence && "openPoints" in evidence ? evidence.openPoints : evidence).toEqual(
    (drafted as Array<{ openPoints: unknown[] }>).flatMap((process) =>
      process.openPoints.map((point) => expect.objectContaining(point)),
    ),
  );
  const settings = await server.app.inject({
    method: "GET",
    url: "/api/v1/admin/ai",
    headers: { cookie: admin.cookie },
  });
  expect(AiSettingsResponse.parse(settings.json()).settings.enabled).toBe(false);
  expect(answered).toBe(demo.interview.turns.flatMap((turn) => turn.steps).length);

  // The next `up` adds nothing and shows the same.
  const again = await script.seed(options);
  expect(outline(again)).toEqual({
    accounts: false,
    loaded: false,
    proposed: false,
    interviewed: undefined,
    refs: ["main"],
  });
  // Who approves each (ADR-0051) is worked out behind the first list, so only that may have changed meanwhile.
  const settled = (items: unknown) =>
    ProposalsResponse.shape.proposals.parse(items).map(({ approval: _, ...item }) => item);
  expect(settled(again.proposals)).toEqual(settled(first.proposals));
  // `pnpm demo status` reads the same back, adding nothing.
  const held = await script.demoHoldings({ baseUrl, admin: SETUP });
  expect(held.refs).toEqual(again.refs);
  expect(settled(held.proposals)).toEqual(settled(again.proposals));
});
