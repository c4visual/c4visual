import { INTERVIEW_DOCUMENT_LIMITS, ROUTES } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { bindPendingInvitations } from "../src/ai/pending-invitations.ts";
import { aiSettings, users } from "../src/db/schema.ts";
import { writeCommits } from "./git-seed.ts";
import {
  login,
  sessionFor,
  type TestServer,
  useSharedRepository,
  useTestServer,
} from "./helpers.ts";

// Which documents an interview can start from (ADR-0017 update 2026-12-28, #579), for a KeyUser's own one, an
// Expert's invitation and one that waits for a first sign-in.

const NOW = new Date("2026-11-08T12:00:00Z");
const PICTURE = `![Maske](picture:${"a".repeat(64)})`;
const document = (id: string, body: string) =>
  `  document ${id} "Text ${id}" { kind work_instruction ${body} }`;
const HALF = "x".repeat(INTERVIEW_DOCUMENT_LIMITS.textBytes / 2);
const startServer = useTestServer({ warm: true, compiles: true });
const repository = useSharedRepository(async (workspace, repoPath) => {
  await writeCommits(repoPath, [
    {
      ref: "main",
      parent: null,
      files: {
        "c4visual.json": '{"dslVersion":"0"}',
        "departments/vertrieb/department.c4v": [
          'department vertrieb "Vertrieb" {',
          '  process angebot "Angebot" { step pruefen "Prüfen" { manual } }',
          document("a", 'file "a.md"'),
          document("b", 'file "b.md"'),
          document("half", 'file "half.md"'),
          document("rest", 'file "rest.md"'),
          document("placed", 'file "a.md" describes angebot'),
          document("elsewhere", 'url "https://dms.example/1"'),
          "}",
        ].join("\n"),
        "departments/vertrieb/a.md": `# Ä\n\n${PICTURE}\n`,
        "departments/vertrieb/b.md": "# B\n",
        "departments/vertrieb/half.md": HALF,
        "departments/vertrieb/rest.md": `${HALF}y`,
        "departments/einkauf/department.c4v": `department einkauf "Einkauf" {\n${document("c", 'file "c.md"')}\n}`,
        "departments/einkauf/c.md": "# C\n",
      },
    },
  ]);
  return workspace;
});
const switched = (server: TestServer, processDraftsEnabled: boolean) => {
  const settings = {
    ...defaultAiSettings("claude-installation"),
    enabled: true,
    processDraftsEnabled,
  };
  return server.db
    .insert(aiSettings)
    .values({ id: 1, settings })
    .onConflictDoUpdate({ target: aiSettings.id, set: { settings } });
};
async function setup() {
  const repo = repository();
  const server = await startServer({
    config: {
      repoPath: repo.repoPath,
      ai: { apiKey: "fictional-key-no-provider", defaultModel: "claude-installation" },
    },
    deps: { workspace: repo.seeded, now: () => NOW },
  });
  const admin = await login(server.app);
  await switched(server, true);
  const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
  await server.db.update(users).set({ lastLoginAt: NOW }).where(eq(users.id, keyuser.userId));
  const send = async (cookie: string, url: string, payload: object) => {
    const response = await server.app.inject({ method: "POST", url, headers: { cookie }, payload });
    return { status: response.statusCode, body: response.json() };
  };
  const own = (documents?: readonly string[], department = "org:vertrieb") =>
    send(keyuser.cookie, ROUTES.startOwnInterview.path, {
      department,
      ...(documents === undefined ? {} : { documents }),
    });
  return { server, admin, keyuser, send, own };
}
const key = (id: string) => `document:vertrieb.${id}`;

test("a KeyUser sees the documents without a process, with the size of what is sent, and starts from them", async () => {
  const { server, keyuser, own } = await setup();
  const choices = await server.app.inject({
    method: "GET",
    url: `${ROUTES.interviewDocumentChoices.path}?department=org:vertrieb`,
    headers: { cookie: keyuser.cookie },
  });
  expect(choices.json()).toEqual({
    documents: [
      // Bytes, not characters, and the picture as its description.
      { document: key("a"), bytes: Buffer.byteLength("# Ä\n\n[picture: Maske]\n") },
      { document: key("b"), bytes: 4 },
      { document: key("half"), bytes: 50_000 },
      { document: key("rest"), bytes: 50_001 },
    ],
  });
  const started = await own([key("b"), key("a")]);
  expect(started).toMatchObject({
    status: 200,
    body: {
      created: true,
      invitation: { documents: [{ document: key("a") }, { document: key("b") }] },
    },
  });
  // The person's list and start page name them.
  const mine = await server.app.inject({
    method: "GET",
    url: ROUTES.myInterviews.path,
    headers: { cookie: keyuser.cookie },
  });
  expect(mine.json().items[0].documents).toEqual([
    { document: key("a"), name: "Text a" },
    { document: key("b"), name: "Text b" },
  ]);
  // One open interview per person and department: the same one again, never one about other documents.
  const id = started.body.invitation.id;
  expect(await own([key("a"), key("b")])).toMatchObject({
    status: 200,
    body: { created: false, invitation: { id } },
  });
  expect(await own([key("a")])).toMatchObject({
    status: 409,
    body: { code: "conflict", details: { reason: "open_interview", interviewId: id } },
  });
  expect(await own()).toMatchObject({ status: 200, body: { created: false } });
});

test("a choice main does not allow is refused whole, with its reason and the document", async () => {
  const { own } = await setup();
  for (const [documents, status, details] of [
    [
      ["document:einkauf.c"],
      404,
      { reason: "document_not_in_department", document: "document:einkauf.c" },
    ],
    [[key("none")], 404, { reason: "document_not_in_department", document: key("none") }],
    [
      [key("a"), key("elsewhere")],
      409,
      { reason: "document_without_text", document: key("elsewhere") },
    ],
    [[key("a"), key("placed")], 409, { reason: "document_has_process", document: key("placed") }],
    [[key("half"), key("rest")], 409, { reason: "documents_too_long" }],
  ] as const)
    expect(await own(documents), documents.join()).toMatchObject({ status, body: { details } });
  for (const documents of [
    [],
    [key("a"), key("a")],
    Array.from({ length: INTERVIEW_DOCUMENT_LIMITS.documents + 1 }, (_, n) => key(`d${n}`)),
  ])
    expect((await own(documents)).status).toBe(400);
  // Another department is out of a KeyUser's reach, whatever is chosen.
  expect((await own(["document:einkauf.c"], "org:einkauf")).status).toBe(403);
});

test("an Expert's invitation carries the documents, also one that waits for a first sign-in", async () => {
  const { server, admin, keyuser, send } = await setup();
  const common = { department: "org:vertrieb", documents: [key("a")] };
  const path = ROUTES.createInterviewInvitation.path;
  expect(
    await send(admin, path, { ...common, userId: keyuser.userId, process: "process:angebot" }),
  ).toMatchObject({ status: 400 });
  expect(await send(admin, path, { ...common, userId: keyuser.userId })).toMatchObject({
    status: 201,
    body: { invitation: { documents: [{ document: key("a") }], process: null } },
  });
  const pending = await send(admin, ROUTES.createPendingInterviewInvitation.path, {
    ...common,
    email: "neu@example.test",
  });
  expect(pending).toMatchObject({
    status: 201,
    body: { invitation: { documents: [{ document: key("a"), name: "Text a" }] } },
  });
  const person = await sessionFor(server, []);
  await server.db.update(users).set({ lastLoginAt: NOW }).where(eq(users.id, person.userId));
  const bound = await bindPendingInvitations(server.db, {
    userId: person.userId,
    email: "neu@example.test",
    emailVerified: true,
    keyConfigured: true,
    now: () => NOW,
  });
  expect(bound.map(({ interview }) => interview.documents)).toEqual([[key("a")]]);
});

test("while the switch is off nobody starts from documents; an ordinary interview starts as before", async () => {
  const { server, admin, keyuser, send, own } = await setup();
  await switched(server, false);
  const refused = { status: 503, body: { details: { reason: "documents_disabled" } } };
  const documents = [key("a")];
  expect(await own(documents)).toMatchObject(refused);
  const common = { department: "org:vertrieb", documents };
  expect(
    await send(admin, ROUTES.createInterviewInvitation.path, { ...common, userId: keyuser.userId }),
  ).toMatchObject(refused);
  expect(
    await send(admin, ROUTES.createPendingInterviewInvitation.path, {
      ...common,
      email: "neu@example.test",
    }),
  ).toMatchObject(refused);
  const started = await own();
  expect(started).toMatchObject({ status: 200, body: { created: true } });
  expect(started.body.invitation).not.toHaveProperty("documents");
});

test("before the interview begins the person sees what would be read and leaves some out", async () => {
  const { server, keyuser, own } = await setup();
  const started = await own([key("a"), key("b"), key("half")]);
  const id = started.body.invitation.id;
  const page = await server.app.inject({
    method: "GET",
    url: `/api/v1/interviews/${id}/participation`,
    headers: { cookie: keyuser.cookie },
  });
  expect(page.json().documents).toEqual([
    { document: key("a"), name: "Text a", bytes: 23 },
    { document: key("b"), name: "Text b", bytes: 4 },
    { document: key("half"), name: "Text half", bytes: 50_000 },
  ]);
  const begin = async (documents?: readonly string[]) => {
    const response = await server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${id}/begin`,
      headers: { cookie: keyuser.cookie },
      payload: { noticeVersion: "8", ...(documents === undefined ? {} : { documents }) },
    });
    return { status: response.statusCode, body: response.json() };
  };
  // Only fewer: a document the invitation does not name is never read.
  const begun = { status: 200, body: { invitation: { documents: [{ document: key("b") }] } } };
  expect(await begin([key("b"), key("rest")])).toMatchObject(begun);
  // Once begun the choice stands.
  expect(await begin([key("a")])).toMatchObject(begun);
});
