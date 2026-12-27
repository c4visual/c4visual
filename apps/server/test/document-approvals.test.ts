// Who stands behind a document's text and what it rests on (ADR-0049 §7, #558), through every channel, over REST
// on real git repositories: who let it in, whether the department itself did, the facts of its step, and what
// counts in which version.
import {
  DocumentLinkResponse,
  DocumentTextResponse,
  DocumentVersionsResponse,
} from "@c4visual/api-contract";
import { contentIdOf } from "@c4visual/model";
import { type GitRunner, processGitRunner } from "@c4visual/workspace";
import { eq, sql } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import {
  auditEvents,
  documentApprovals,
  documentFactRows,
  roleAssignments,
  users,
} from "../src/db/schema.ts";
import { storeAppCommit } from "../src/model/app-commits.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import { client } from "./git-client.ts";
import { PUSH_TIMEOUT, pushing } from "./git-push-fixtures.ts";
import { useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const EINKAUF = "departments/einkauf/einkauf.c4v";
const GUIDES = "catalog/documents.c4v";
const DOCUMENT = "document:einkauf.bestellen";
const TEXT_FILE = "departments/einkauf/bestellen.md";
const einkauf = (
  options: { step?: string; describes?: string; id?: string; process?: string; file?: string } = {},
) => {
  const process = options.process ?? "p2p";
  return `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"
  process ${process} "Purchase-to-Pay" {
    step bestellen "Bestellen" { role einkaeufer  ${options.step ?? "system erp"} }
    step freigeben "Freigeben" { manual }
  }
  document ${options.id ?? "bestellen"} "Bestellen" {
    kind work_instruction
    file "${options.file ?? "bestellen.md"}"
    ${options.describes ?? `describes ${process} step "bestellen"`}
  }
}
`;
};
const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v":
    'system erp "ERP" {\n  category erp\n}\nsystem neu "Neues ERP" {\n  category erp\n}\n',
  [GUIDES]:
    'document stoerungen "Störungen" {\n  kind system_guide\n  file "stoerungen.md"\n  describes erp\n}\n',
  "catalog/stoerungen.md": "Neu starten.\n",
  [EINKAUF]: einkauf(),
  [TEXT_FILE]: "Alt.\n",
};
const ADOPTER = { name: "Alte Hand", email: "alte.hand@example.com" };

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE, author: ADOPTER }]);

const EXPERT = [{ role: "expert" }] as const;
/** An Expert who is a KeyUser of Einkauf as well: until 0.6.1 the way to a department's own word. */
const BOTH = [{ role: "expert" }, { role: "keyuser", department: "einkauf" }] as const;

async function start(options: { settleMs?: number; runner?: GitRunner } = {}) {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy(
    options.runner === undefined ? {} : { runner: options.runner },
  );
  const server = await startServer({
    config: { repoPath },
    deps: { workspace, documentApprovals: { settleMs: options.settleMs ?? 0 } },
  });
  await server.app.ready();
  await server.app.documentApprovals.sweep();
  const person = async (name: string, grants: Parameters<typeof sessionFor>[1]) => {
    const session = await sessionFor(server, grants);
    await server.db.update(users).set({ displayName: name }).where(eq(users.id, session.userId));
    return { ...session, name };
  };
  return {
    server,
    app: server.app,
    workspace,
    repoPath,
    main: commits[0] as string,
    expert: await person("Eva Expertin", EXPERT),
    both: await person("Kai Keyuser", BOTH),
    person,
  };
}
type Started = Awaited<ReturnType<typeof start>>;
type Person = { readonly cookie: string } | { readonly token: string };

async function call(
  { app }: Pick<Started, "app">,
  who: Person,
  method: "GET" | "POST",
  url: string,
  payload?: object,
) {
  const answer = await app.inject({
    method,
    url,
    headers: "token" in who ? { authorization: `Bearer ${who.token}` } : { cookie: who.cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: answer.statusCode, body: answer.json() };
}

const refUrl = (ref: string) => `/api/v1/refs/${encodeURIComponent(ref)}`;

async function commit(
  s: Started,
  who: Person,
  ref: string,
  files: Record<string, string>,
  more: { delete?: string[]; renamedKeys?: object; movedPaths?: object } = {},
): Promise<string> {
  const { delete: deleted, ...rest } = more;
  const saved = await call(s, who, "POST", `${refUrl(ref)}/commits`, {
    expectedParent: await s.workspace.resolve(ref),
    changes: {
      upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
      ...(deleted === undefined ? {} : { delete: deleted }),
    },
    origin: "editor",
    ...rest,
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  return saved.body.commit;
}

/** A proposal by `author` for `target`, merged by `merger`; the merge commit. */
async function propose(
  s: Started,
  author: Person,
  merger: Person,
  files: Record<string, string>,
  target = "main",
): Promise<{ number: number; head: string; merge: () => Promise<string> }> {
  const made = await call(s, author, "POST", "/api/v1/proposals", {
    title: "Anleitung",
    target,
    baseCommit: await s.workspace.resolve(target),
    changes: { upsert: Object.entries(files).map(([path, content]) => ({ path, content })) },
    origin: "editor",
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const { number, head } = made.body;
  return { number, head, merge: () => merge(s, merger, number, head, target) };
}

async function merge(s: Started, who: Person, number: number, head: string, target = "main") {
  const merged = await call(s, who, "POST", `/api/v1/proposals/${number}/merge`, {
    expectedHead: head,
    expectedTargetHead: await s.workspace.resolve(target),
  });
  expect(merged.status, JSON.stringify(merged.body)).toBe(200);
  return merged.body.commit as string;
}

async function textAt(s: Started, ref: string, key = DOCUMENT) {
  const { status, body } = await call(s, s.expert, "GET", `${refUrl(ref)}/documents/${key}`);
  expect(status, JSON.stringify(body)).toBe(200);
  return DocumentTextResponse.parse(body);
}
async function versionsAt(s: Started, ref: string, key = DOCUMENT) {
  const { status, body } = await call(
    s,
    s.expert,
    "GET",
    `${refUrl(ref)}/documents/${key}/versions`,
  );
  expect(status, JSON.stringify(body)).toBe(200);
  return DocumentVersionsResponse.parse(body);
}
/** What a printed code with `key` opens. */
async function linkTo(s: Started, key: string, slug?: string) {
  const query = slug === undefined ? "" : `?scenario=${slug}`;
  const { status, body } = await call(s, s.expert, "GET", `/api/v1/documents/${key}${query}`);
  expect(status, JSON.stringify(body)).toBe(200);
  return DocumentLinkResponse.parse(body);
}
const rows = ({ server }: { server: TestServer }) =>
  server.db.select().from(documentApprovals).orderBy(documentApprovals.id);
const factRows = ({ server }: { server: TestServer }) =>
  server.db.select().from(documentFactRows).orderBy(documentFactRows.id);
/** The facts of a basis as short texts, with whether its step had changed. */
const told = (basis: DocumentTextResponse["basis"]) =>
  basis.map(({ target, step, parts }) => [
    [target, step].filter(Boolean).join(" "),
    ...parts.flatMap((part) => [
      ...part.facts.map(({ fact, key, name }) => [fact, key ?? name].filter(Boolean).join(" ")),
      `changed ${part.changed}`,
    ]),
  ]);

const SCENARIO = "scenario/neues-erp";
const scenario = async (s: Started) => {
  const made = await call(s, s.expert, "POST", "/api/v1/scenarios", {
    name: "neues-erp",
    from: "main",
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
};
const intoMain = async (s: Started, who: Person) => {
  const proposed = await call(s, who, "POST", "/api/v1/scenarios/neues-erp/proposals", {
    title: "Go-live",
    expectedHead: await s.workspace.resolve(SCENARIO),
  });
  expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
  return merge(s, who, proposed.body.number, proposed.body.head);
};

/** A runner that notes each git command it starts. */
const counting = (processes: string[]): GitRunner => ({
  run: (binary, gitDir, args, options) => {
    processes.push(args.find((arg) => !arg.startsWith("-")) ?? "");
    return processGitRunner.run(binary, gitDir, args, options);
  },
  start: (binary, gitDir, args, options) => processGitRunner.start(binary, gitDir, args, options),
});

/** A push as the server records it: `ref` moved from `old` to `head`, by `who`. */
const pushed = async (
  s: Started,
  who: { userId: string },
  ref: string,
  old: string,
  head: string,
) => {
  await s.app.documentApprovals.refUpdated({
    type: "ref-update",
    actor: { userId: who.userId, tokenId: null, transport: "git" },
    origin: "git",
    ref,
    old,
    new: head,
    paths: [],
  });
  await s.server.db.insert(auditEvents).values({
    type: "ref-update",
    actorId: who.userId,
    transport: "git",
    origin: "git",
    ref,
    oldCommit: old,
    newCommit: head,
  });
};

/** Renames a document's id as the editor's F2 does, recorded by the app. */
const renameDocument = (
  s: Started,
  ref: string,
  from: string,
  to: string,
  file = einkauf({ id: to }),
) =>
  commit(
    s,
    s.expert,
    ref,
    { [EINKAUF]: file },
    {
      renamedKeys: { [`document:einkauf.${from}`]: `document:einkauf.${to}` },
    },
  );

/** Einkauf with a second document beside `bestellen`. */
const withSecond = (id: string, text: string, base = einkauf()) =>
  base.replace(/}\n}\n$/, `}\n  document ${id} "Zweite" { kind test_case  file "${text}" }\n}\n`);

/** A file that is not UTF-8. */
const latin1 = (text: string) => ({
  mode: "100644" as const,
  content: Buffer.from(text, "latin1"),
});

describe("who let a text in", () => {
  test("an Expert takes a department's text over; its KeyUser approves it; IT approves its own guide", async () => {
    const s = await start();
    const first = await commit(s, s.expert, "main", { [TEXT_FILE]: "Vom Experten.\n" });
    expect(await textAt(s, "main")).toMatchObject({
      commit: first,
      text: "Vom Experten.\n",
      approval: { state: "taken-over", person: "Eva Expertin", commit: first, channel: "rest" },
    });
    const second = await commit(s, s.both, "main", {
      [TEXT_FILE]: "Vom Einkauf.\n",
      "catalog/stoerungen.md": "Zweimal neu starten.\n",
    });
    expect((await textAt(s, "main")).approval).toMatchObject({
      state: "approved",
      person: "Kai Keyuser",
      commit: second,
    });
    expect((await textAt(s, "main", "document:stoerungen")).approval).toMatchObject({
      state: "approved",
    });
    // Another department's KeyUser is no one of Einkauf's.
    const other = await s.person("Vera Vertrieb", [
      { role: "expert" },
      { role: "keyuser", department: "vertrieb" },
    ]);
    await commit(s, other, "main", { [TEXT_FILE]: "Von Vertrieb.\n" });
    expect((await textAt(s, "main")).approval).toMatchObject({ state: "taken-over" });
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ approval }) => [approval?.state, approval?.person])).toEqual([
      ["taken-over", "Vera Vertrieb"],
      ["approved", "Kai Keyuser"],
      ["taken-over", "Eva Expertin"],
      ["taken-over", null],
    ]);
    expect(complete).toBe(true);
  });

  test("a merged proposal: the merger, and whether the step changed with the text", async () => {
    const s = await start();
    const keyuser = await s.person("Karl Einkauf", [{ role: "keyuser", department: "einkauf" }]);
    const both = await propose(s, keyuser, s.both, {
      [TEXT_FILE]: "Im neuen ERP.\n",
      [EINKAUF]: einkauf({ step: "system neu" }),
    });
    // A text only the proposal holds: nobody has let it in.
    expect(await textAt(s, `proposal/${both.number}`)).toMatchObject({
      text: "Im neuen ERP.\n",
      approval: null,
      basis: [],
    });
    expect((await versionsAt(s, `proposal/${both.number}`)).versions[0]?.approval).toBeNull();
    const merged = await both.merge();
    const answer = await textAt(s, "main");
    expect(answer.approval).toMatchObject({
      state: "approved",
      person: "Kai Keyuser",
      commit: merged,
    });
    expect(told(answer.basis)).toEqual([
      [
        "process:p2p bestellen",
        "name Bestellen",
        "performer role:einkauf.einkaeufer",
        "system element:neu",
        "changed true",
      ],
    ]);
    const only = await propose(s, keyuser, s.expert, { [TEXT_FILE]: "Genauer.\n" });
    await only.merge();
    const later = await textAt(s, "main");
    expect(later.approval).toMatchObject({ state: "taken-over", person: "Eva Expertin" });
    expect(told(later.basis)[0]?.at(-1)).toBe("changed false");
    // A new step the version before did not have did not change either.
    await commit(s, s.expert, "main", {
      [TEXT_FILE]: "Mit neuem Schritt.\n",
      [EINKAUF]: einkauf({ step: "system neu", describes: 'describes p2p step "pruefen"' }).replace(
        "    step freigeben",
        '    step pruefen "Prüfen" { manual }\n    step freigeben',
      ),
    });
    expect(told((await textAt(s, "main")).basis)).toEqual([
      ["process:p2p pruefen", "name Prüfen", "manual", "changed false"],
    ]);
  });

  test(
    "a push: the person who pushed, named as such, whoever wrote the commits",
    async () => {
      const p = await pushing(startServer, { seeded });
      try {
        await client(p.work, ["config", "user.name", "Jemand Anderes"]);
        // An Expert who is the department's KeyUser too: the push counts as their word, marked as one (ADR-0049 §5).
        await p.server.db
          .insert(roleAssignments)
          .values({ userId: p.userId, role: "keyuser", department: "einkauf" });
        await p.commit({ [TEXT_FILE]: "Zwischenstand.\n" });
        await p.commit({ [TEXT_FILE]: "Gepusht.\n" });
        const pushed = await p.push(["main"]);
        expect(pushed.code, pushed.stderr).toBe(0);
        const made = await p.server.db.select().from(documentApprovals);
        const row = made.find(({ content }) => content === contentIdOf("Gepusht.\n"));
        expect(row).toMatchObject({
          commit: await p.repository.resolve("main"),
          transport: "git",
          state: "approved",
          fromCommit: false,
        });
        const [user] = await p.server.db
          .select()
          .from(users)
          .where(eq(users.id, row?.personId ?? ""));
        expect(row?.personName).toBe(user?.displayName ?? user?.subject);
        expect(row?.personName).not.toBe("Jemand Anderes");
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test("the record outlives the person", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Neu.\n" });
    for (const table of ["sessions", "role_assignments"])
      await s.server.db.execute(
        sql`delete from ${sql.identifier(table)} where user_id = ${s.both.userId}`,
      );
    await s.server.db.execute(sql`delete from audit_events`);
    await s.server.db.execute(sql`delete from users where id = ${s.both.userId}`);
    expect((await textAt(s, "main")).approval).toMatchObject({
      state: "approved",
      person: "Kai Keyuser",
    });
  });

  test("a document that stays in another system has no text here and no approval", async () => {
    const s = await start();
    await commit(
      s,
      s.expert,
      "main",
      { [EINKAUF]: einkauf().replace('file "bestellen.md"', 'url "https://dms.example/1"') },
      { delete: [TEXT_FILE] },
    );
    expect(await textAt(s, "main")).toMatchObject({ text: null, approval: null, basis: [] });
    expect(await versionsAt(s, "main")).toMatchObject({ versions: [], complete: true });
    expect(
      (await call(s, s.expert, "GET", `${refUrl("main")}/documents/document:weg`)).body,
    ).toMatchObject({ code: "element_not_found" });
    expect(
      (await call(s, s.expert, "GET", `${refUrl("scenario/weg")}/documents/${DOCUMENT}`)).body,
    ).toMatchObject({ code: "ref_not_found" });
  });
});

describe("whose word it is", () => {
  /** `main` moved to a commit with a new text, told as `event` says; the record of it. */
  const told = async (s: Started, text: string, event: Partial<RefUpdateEvent>) => {
    const old = (await s.workspace.resolve("main")) as string;
    const [head] = (await writeCommits(s.repoPath, [
      { ref: "main", parent: old, files: { [TEXT_FILE]: text } },
    ])) as [string];
    await s.app.documentApprovals.refUpdated({
      type: "ref-update",
      actor: { userId: s.both.userId, tokenId: null, transport: "rest" },
      origin: "merge",
      ref: "main",
      old,
      new: head,
      paths: [TEXT_FILE],
      ...event,
    });
    return (await rows(s)).find((row) => row.commit === head);
  };

  test("a commit and a merge over REST with an API token take the text over, whoever owns the token", async () => {
    const s = await start();
    const { token } = await createApiToken(s.server.db, {
      userId: s.both.userId,
      name: "Skript",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    await commit(s, { token }, "main", {
      [TEXT_FILE]: "Vom Skript.\n",
      "catalog/stoerungen.md": "Vom Skript.\n",
    });
    const taken = { state: "taken-over", person: "Kai Keyuser", channel: "rest" };
    expect((await textAt(s, "main")).approval).toMatchObject(taken);
    expect((await textAt(s, "main", "document:stoerungen")).approval).toMatchObject(taken);
    const proposed = await propose(s, s.expert, { token }, { [TEXT_FILE]: "Vorgeschlagen.\n" });
    await proposed.merge();
    expect((await textAt(s, "main")).approval).toMatchObject(taken);
    // The same person from a login session.
    await commit(s, s.both, "main", { [TEXT_FILE]: "Vom Einkauf.\n" });
    expect((await textAt(s, "main")).approval).toMatchObject({ ...taken, state: "approved" });
  });

  test("what each channel records", async () => {
    const s = await start();
    const by = (transport: "rest" | "git" | "mcp", tokenId: string | null) => ({
      actor: { userId: s.both.userId, tokenId, transport },
    });
    const states: unknown[] = [];
    for (const event of [by("rest", null), by("rest", "t"), by("git", "t"), by("mcp", "t")]) {
      states.push((await told(s, `Text ${states.length}.\n`, event))?.state);
    }
    expect(states).toEqual(["approved", "taken-over", "approved", "taken-over"]);
  });

  test("a merge repaired after a crash and one nobody made are no approval of the department", async () => {
    const s = await start();
    expect(await told(s, "Repariert.\n", { recovered: true })).toMatchObject({
      state: "taken-over",
      personId: s.both.userId,
      fromCommit: false,
    });
    expect(await told(s, "Vom Server.\n", { actor: null })).toMatchObject({
      state: "taken-over",
      personId: null,
      personName: null,
      transport: null,
    });
  });

  test("a record that fails loses neither the save nor its audit entry", async () => {
    const s = await start();
    const { documentApprovals: approvals, models } = s.app;
    const record = approvals.refUpdated.bind(approvals);
    const failing = vi.spyOn(approvals, "refUpdated").mockImplementation(async (event) => {
      const reading = vi.spyOn(models, "readCompiled").mockRejectedValue(new Error("kaputt"));
      await record(event).finally(() => reading.mockRestore());
    });
    const saved = await commit(s, s.both, "main", { [TEXT_FILE]: "Neu.\n" });
    failing.mockRestore();
    const recorded = async () => (await rows(s)).find((row) => row.commit === saved);
    expect(await recorded()).toBeUndefined();
    const events = await s.server.db
      .select({ actor: auditEvents.actorId })
      .from(auditEvents)
      .where(eq(auditEvents.newCommit, saved));
    expect(events).toEqual([{ actor: s.both.userId }]);
    // The sweep makes one from the commit: taken over, since git does not say which role the person had.
    await s.app.documentApprovals.sweep();
    expect(await recorded()).toMatchObject({ state: "taken-over", fromCommit: true });
  });
});

describe("who wrote the text", () => {
  const SECOND = "departments/einkauf/zweite.md";
  const LENA = { name: "Lena", email: "lena@example.com" };
  const LARS = { name: "Lars", email: "lars@example.com" };
  const written = async (s: Started, head: string) =>
    Object.fromEntries(
      (await rows(s))
        .filter((row) => row.commit === head)
        .map(({ document, writerId, writerName }) => [
          document.slice("document:einkauf.".length),
          [writerId, writerName],
        ]),
    );
  const account = async (s: Started, name: string, email: string) => {
    const person = await s.person(name, [{ role: "keyuser", department: "einkauf" }]);
    await s.server.db.update(users).set({ email }).where(eq(users.id, person.userId));
    return person;
  };
  /** Two documents with a text of their own, and a push of `commits` on top. */
  const push = async (
    s: Started,
    commits: Omit<Parameters<typeof writeCommits>[1][number], "ref">[],
  ) => {
    const base = await commit(s, s.expert, "main", {
      [EINKAUF]: withSecond("zweite", "zweite.md"),
      [SECOND]: "Alt.\n",
    });
    const made = await writeCommits(
      s.repoPath,
      commits.map(
        (one, index) => ({ ...one, ref: "main", parent: index === 0 ? base : index - 1 }) as never,
      ),
    );
    const head = made.at(-1) as string;
    await s.app.documentApprovals.refUpdated({
      type: "ref-update",
      actor: { userId: s.both.userId, tokenId: "t", transport: "git" },
      origin: "git",
      ref: "main",
      old: base,
      new: head,
      paths: [EINKAUF, TEXT_FILE, SECOND],
    });
    return head;
  };

  test("a push of several commits by two authors: for each text the last one who changed it", async () => {
    const s = await start();
    const lena = await account(s, "Lena", LENA.email);
    const head = await push(s, [
      { parent: null, files: { [TEXT_FILE]: "Entwurf.\n" }, author: LARS },
      { parent: null, files: { [TEXT_FILE]: "Fertig.\n" }, author: LENA },
      { parent: null, files: { [SECOND]: "Neu.\n" }, author: LARS },
    ]);
    // Lars has no account here: the commit says his name.
    expect(await written(s, head)).toEqual({
      bestellen: [lena.userId, "Lena"],
      zweite: [null, "Lars"],
    });
  });

  test("two accounts with one address: nobody can say which of them it was", async () => {
    const s = await start();
    await account(s, "Lena", LENA.email);
    await account(s, "Lena (alt)", LENA.email.toUpperCase());
    const head = await push(s, [
      { parent: null, files: { [TEXT_FILE]: "Neu.\n", [SECOND]: "Neu.\n" }, author: LENA },
    ]);
    const { bestellen, zweite } = await written(s, head);
    expect(bestellen?.[0]).toBeNull();
    expect(zweite).toEqual(bestellen);
  });

  test("a proposal two people wrote on: each text has its own writer, neither the one who merged", async () => {
    const s = await start();
    const lena = await account(s, "Lena", LENA.email);
    const lars = await account(s, "Lars", LARS.email);
    const proposal = await propose(s, lena, s.both, {
      [EINKAUF]: withSecond("zweite", "zweite.md"),
      [SECOND]: "Neu.\n",
    });
    const more = await writeCommits(s.repoPath, [
      {
        ref: `proposal/${proposal.number}`,
        parent: proposal.head,
        files: { [TEXT_FILE]: "Neu.\n" },
        author: LARS,
      },
    ]);
    const merged = await merge(s, s.both, proposal.number, more[0] as string);
    expect(await written(s, merged)).toEqual({
      bestellen: [lars.userId, "Lars"],
      zweite: [lena.userId, "Lena"],
    });
  });
});

describe("only the describes lines change", () => {
  test("an approved text attached to a step stays approved and gets the step's facts of that day", async () => {
    const s = await start();
    await commit(s, s.both, "main", {
      [TEXT_FILE]: "Anmelden.\n",
      [EINKAUF]: einkauf({ describes: "" }),
    });
    const approved = await textAt(s, "main");
    expect(approved.basis).toEqual([]);
    const attached = await commit(s, s.expert, "main", { [EINKAUF]: einkauf() });
    const answer = await textAt(s, "main");
    expect(answer.approval).toEqual(approved.approval);
    expect(answer.basis).toMatchObject([
      { target: "process:p2p", step: "bestellen", commit: attached },
    ]);
    // In the version before, the added facts do not count.
    expect((await textAt(s, approved.commit)).basis).toEqual([]);
  });

  test("of two steps the one that stays keeps its older facts", async () => {
    const s = await start();
    const first = await commit(s, s.both, "main", { [TEXT_FILE]: "Neu.\n" });
    // The step runs on another system since, and the text describes a second one.
    await commit(s, s.expert, "main", { [EINKAUF]: einkauf({ step: "system neu" }) });
    const second = await commit(s, s.expert, "main", {
      [EINKAUF]: einkauf({
        step: "system neu",
        describes: 'describes p2p step "bestellen"\n    describes p2p step "freigeben"',
      }),
    });
    const { approval, basis } = await textAt(s, "main");
    expect(approval).toMatchObject({ state: "approved", commit: first });
    expect(basis.map(({ step, commit }) => [step, commit])).toEqual([
      ["bestellen", first],
      ["freigeben", second],
    ]);
    expect(told(basis)[0]).toContain("system element:erp");
  });

  test("a rename of the process and of the document, and a move of the text, store nothing", async () => {
    const s = await start();
    const first = await commit(s, s.both, "main", { [TEXT_FILE]: "Neu.\n" });
    const before = [await rows(s), await factRows(s)];
    await commit(
      s,
      s.expert,
      "main",
      { [EINKAUF]: einkauf({ process: "beschaffung" }) },
      { renamedKeys: { "process:p2p": "process:beschaffung" } },
    );
    await commit(
      s,
      s.expert,
      "main",
      { [EINKAUF]: einkauf({ process: "beschaffung", id: "bestellung_anlegen" }) },
      { renamedKeys: { [DOCUMENT]: "document:einkauf.bestellung_anlegen" } },
    );
    const moved = "departments/einkauf/texte/bestellen.md";
    await commit(
      s,
      s.expert,
      "main",
      {
        [EINKAUF]: einkauf({
          process: "beschaffung",
          id: "bestellung_anlegen",
          file: "texte/bestellen.md",
        }),
        [moved]: "Neu.\n",
      },
      { delete: [TEXT_FILE], movedPaths: { [TEXT_FILE]: moved } },
    );
    expect([await rows(s), await factRows(s)]).toEqual(before);
    const key = "document:einkauf.bestellung_anlegen";
    const { approval, basis } = await textAt(s, "main", key);
    expect(approval).toMatchObject({ state: "approved", commit: first });
    expect(basis).toMatchObject([
      { target: "process:beschaffung", step: "bestellen", commit: first },
    ]);
    // The history goes on under the earlier key and path.
    const { versions, complete } = await versionsAt(s, "main", key);
    expect(versions.map(({ commit }) => commit)).toEqual([first, s.main]);
    expect(complete).toBe(true);
  });

  test("a document that takes a renamed one's old key does not take its approval", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Neu.\n" });
    await commit(
      s,
      s.expert,
      "main",
      { [EINKAUF]: einkauf({ id: "umbenannt" }) },
      { renamedKeys: { [DOCUMENT]: "document:einkauf.umbenannt" } },
    );
    const copy = einkauf({ id: "umbenannt" }).replace(
      /}\n}\n$/,
      '}\n  document bestellen "Kopie" { kind work_instruction  file "kopie.md" }\n}\n',
    );
    await commit(s, s.expert, "main", {
      [EINKAUF]: copy,
      "departments/einkauf/kopie.md": "Neu.\n",
    });
    expect((await textAt(s, "main")).approval).toMatchObject({ state: "taken-over" });
    expect((await textAt(s, "main", "document:einkauf.umbenannt")).approval).toMatchObject({
      state: "approved",
    });
  });
});

describe("what counts in which version", () => {
  test("a KeyUser's approval in a scenario stays when an Expert merges the scenario", async () => {
    const s = await start();
    await scenario(s);
    const given = await commit(s, s.both, SCENARIO, { [TEXT_FILE]: "Fürs neue ERP.\n" });
    expect((await textAt(s, "main")).approval).toMatchObject({ commit: s.main });
    const before = (await rows(s)).length;
    await intoMain(s, s.expert);
    expect((await rows(s)).length).toBe(before);
    const answer = await textAt(s, "main");
    expect(answer).toMatchObject({
      text: "Fürs neue ERP.\n",
      approval: { state: "approved", person: "Kai Keyuser", commit: given },
    });
    expect(answer.basis).toMatchObject([{ commit: given }]);
    // The version on main came with the merge; who stands behind it is the KeyUser.
    const [version] = (await versionsAt(s, "main")).versions;
    expect(version).toMatchObject({ author: "Eva Expertin", approval: { person: "Kai Keyuser" } });
  });

  test("the same text approved on main and in a scenario keeps both; the approval goes first", async () => {
    const s = await start();
    await scenario(s);
    const inScenario = await commit(s, s.both, SCENARIO, { [TEXT_FILE]: "Gleich.\n" });
    const onMain = await commit(s, s.expert, "main", { [TEXT_FILE]: "Gleich.\n" });
    const same = (await rows(s)).filter(({ content }) => content === contentIdOf("Gleich.\n"));
    expect(same.map(({ commit, state }) => [commit, state])).toEqual([
      [inScenario, "approved"],
      [onMain, "taken-over"],
    ]);
    expect((await textAt(s, "main")).approval).toMatchObject({ commit: onMain });
    await commit(s, s.expert, SCENARIO, { [EINKAUF]: einkauf({ step: "system neu" }) });
    await intoMain(s, s.expert);
    // Now main contains both: the later one is only taken over.
    expect((await textAt(s, "main")).approval).toMatchObject({
      state: "approved",
      commit: inScenario,
    });
  });

  test("a correction on main leaves the scenario's own text and its approver alone", async () => {
    const s = await start();
    await scenario(s);
    const own = await commit(s, s.both, SCENARIO, { [TEXT_FILE]: "Fürs neue ERP.\n" });
    const corrected = await commit(s, s.expert, "main", {
      [TEXT_FILE]: "Korrigiert.\n",
      "catalog/stoerungen.md": "Anders.\n",
    });
    const updated = await call(s, s.expert, "POST", "/api/v1/scenarios/neues-erp/refresh", {
      expectedHead: own,
      expectedMainHead: corrected,
      resolutions: [{ path: TEXT_FILE, take: "proposal" }],
    });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect((await textAt(s, SCENARIO)).approval).toMatchObject({
      state: "approved",
      person: "Kai Keyuser",
      commit: own,
    });
    // What the update brought along keeps its approval of main, and gets no second one.
    expect((await textAt(s, SCENARIO, "document:stoerungen")).approval).toMatchObject({
      commit: corrected,
    });
    expect((await rows(s)).filter(({ commit }) => commit === updated.body.commit)).toEqual([]);
  });

  test("a text brought back later is let in again", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    await commit(s, s.both, "main", { [TEXT_FILE]: "Zwei.\n" });
    const again = await commit(s, s.expert, "main", { [TEXT_FILE]: "Eins.\n" });
    expect((await rows(s)).at(-1)).toMatchObject({ commit: again, state: "taken-over" });
    expect((await textAt(s, "main")).approval).toMatchObject({ state: "approved" });
  });
});

describe("a text without a record gets one from its commit", () => {
  test("an adopted repository: taken over, by name only when the author is known here", async () => {
    const s = await start();
    const [text, guide] = await rows(s);
    expect(
      [text, guide].map((row) => [row?.document, row?.state, row?.fromCommit, row?.personName]),
    ).toEqual([
      [DOCUMENT, "taken-over", true, null],
      ["document:stoerungen", "taken-over", true, null],
    ]);
    const answer = await textAt(s, "main");
    expect(answer.approval).toMatchObject({ person: null, channel: null, commit: s.main });
    expect(told(answer.basis)[0]?.at(-1)).toBe("changed null");
    // Again: nothing more to do.
    await s.app.documentApprovals.sweep();
    expect(await rows(s)).toHaveLength(2);
  });

  test("a crash between commit and record; never a commit that only a proposal holds", async () => {
    const s = await start();
    await s.server.db
      .update(users)
      .set({ email: "Kai@Example.com" })
      .where(eq(users.id, s.both.userId));
    const author = { name: "Kai K.", email: "kai@example.com" };
    const [first, , only] = await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Verwaist.\n" }, author },
      { ref: "main", parent: 0, files: { "catalog/organization.c4v": 'company m "M" { }\n' } },
      { ref: "proposal/9", parent: 0, files: { [TEXT_FILE]: "Nur Vorschlag.\n" }, author },
    ]);
    // Shown at once, stored by the next sweep.
    expect((await textAt(s, "main")).approval).toMatchObject({
      state: "taken-over",
      person: "Kai Keyuser",
      commit: first,
    });
    expect((await textAt(s, only as string)).approval).toBeNull();
    expect(await rows(s)).toHaveLength(2);
    await s.app.documentApprovals.sweep();
    const made = await rows(s);
    expect(made).toHaveLength(3);
    expect(made[2]).toMatchObject({ commit: first, personId: s.both.userId, fromCommit: true });
    expect((await factRows(s)).at(-1)).toMatchObject({ commit: first, added: false });
  });

  test("the lost facts of a step a text was attached to are read from the commit that did it", async () => {
    const s = await start();
    const [attached] = await writeCommits(s.repoPath, [
      {
        ref: "main",
        parent: s.main,
        files: { [EINKAUF]: einkauf({ describes: 'describes p2p step "freigeben"' }) },
      },
      { ref: "main", parent: 0, files: { "catalog/organization.c4v": 'company m "M" { }\n' } },
    ]);
    const shown = (await textAt(s, "main")).basis;
    expect(shown).toMatchObject([{ step: "freigeben", commit: attached }]);
    await s.app.documentApprovals.sweep();
    expect((await factRows(s)).at(-1)).toMatchObject({ commit: attached, added: true });
    expect((await textAt(s, "main")).basis).toEqual(shown);
  });

  test("the demo company beside the own data", async () => {
    const s = await start();
    await writeCommits(s.repoPath, [
      { ref: "refs/demo/main", parent: null, files: { ...BASE, [TEXT_FILE]: "Demo.\n" } },
      { ref: "refs/demo/soll-2027", parent: 0, files: { [TEXT_FILE]: "Demo 2027.\n" } },
    ]);
    await s.app.documentApprovals.sweep();
    for (const ref of ["demo/main", "demo/soll-2027"]) {
      const { approval, basis } = await textAt(s, ref);
      expect(approval, ref).toMatchObject({ state: "taken-over", person: null });
      expect(told(basis)[0], ref).toContain("system element:erp");
    }
    const contents = (await rows(s)).map(({ content }) => content);
    expect(contents).toContain(contentIdOf("Demo.\n"));
    expect(contents).toContain(contentIdOf("Demo 2027.\n"));
  });

  test("a write that was still being recorded wins over what its commit alone tells", async () => {
    const s = await start();
    const [head] = await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Gerade eben.\n" } },
    ]);
    await s.app.documentApprovals.sweep();
    expect((await textAt(s, "main")).approval).toMatchObject({ state: "taken-over", person: null });
    await s.app.documentApprovals.refUpdated({
      type: "ref-update",
      actor: { userId: s.both.userId, tokenId: null, transport: "rest" },
      origin: "editor",
      ref: "main",
      old: s.main,
      new: head as string,
      paths: [TEXT_FILE],
    });
    const { approval, basis } = await textAt(s, "main");
    expect(approval).toMatchObject({ state: "approved", person: "Kai Keyuser" });
    expect(told(basis)[0]?.at(-1)).toBe("changed false");
  });
});

describe("the versions of a text", () => {
  test("a move that nobody recorded ends the history and says so", async () => {
    const s = await start();
    const moved = "departments/einkauf/teil.c4v";
    const [away] = await writeCommits(s.repoPath, [
      {
        ref: "main",
        parent: s.main,
        files: {
          [EINKAUF]: 'department einkauf "Einkauf" {\n}\n',
          [moved]: einkauf(),
          [TEXT_FILE]: "Neu.\n",
        },
      },
    ]);
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([away]);
    expect(complete).toBe(false);
  });

  test("a document declared for an old file starts with its declaration", async () => {
    const s = await start();
    const [file, declared] = await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { "departments/einkauf/alt.md": "Lange da.\n" } },
      {
        ref: "main",
        parent: 0,
        files: {
          [EINKAUF]: einkauf().replace(
            /}\n}\n$/,
            '}\n  document alt "Alt" { kind test_case  file "alt.md" }\n}\n',
          ),
        },
      },
    ]);
    expect(file).toBeDefined();
    const { versions, complete } = await versionsAt(s, "main", "document:einkauf.alt");
    expect(versions.map(({ commit }) => commit)).toEqual([declared]);
    expect(complete).toBe(true);
  });
});

describe("a branch that follows another", () => {
  test("the facts a push stored stay when a second branch reaches the same commit", async () => {
    const s = await start();
    await scenario(s);
    const [moved, text] = (await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [EINKAUF]: einkauf({ step: "system neu" }) } },
      { ref: "main", parent: 0, files: { [TEXT_FILE]: "Neu.\n" } },
    ])) as [string, string];
    await pushed(s, s.expert, "main", s.main, moved);
    await pushed(s, s.expert, "main", moved, text);
    const stored = [await rows(s), await factRows(s)];
    expect((await factRows(s)).at(-1)?.parts).toMatchObject([{ changed: false }]);
    await writeCommits(s.repoPath, [{ ref: SCENARIO, at: text }]);
    await pushed(s, s.both, SCENARIO, s.main, text);
    expect([await rows(s), await factRows(s)]).toEqual(stored);
  });

  test("a text main has without a record is approved by nobody who pulls it into a scenario", async () => {
    const s = await start();
    const [head] = (await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Verwaist.\n" } },
    ])) as [string];
    await s.app.documentApprovals.sweep();
    const stored = await rows(s);
    expect(stored.at(-1)).toMatchObject({ commit: head, fromCommit: true });
    await writeCommits(s.repoPath, [{ ref: SCENARIO, at: head }]);
    await pushed(s, s.both, SCENARIO, s.main, head);
    expect(await rows(s)).toEqual(stored);
  });

  test("a line that is new on main gets its facts with the merge", async () => {
    const s = await start();
    await scenario(s);
    await commit(s, s.both, "main", { [TEXT_FILE]: "Gleich.\n" });
    const both = 'describes p2p step "bestellen"\n    describes p2p step "freigeben"';
    const inScenario = await commit(s, s.expert, SCENARIO, {
      [TEXT_FILE]: "Gleich.\n",
      [EINKAUF]: einkauf({ describes: both }),
    });
    await intoMain(s, s.expert);
    const { approval, basis } = await textAt(s, "main");
    expect(approval).toMatchObject({ state: "approved", person: "Kai Keyuser" });
    // As the scenario stored them, although the text's own record there does not count.
    expect(basis).toMatchObject([
      { step: "bestellen" },
      { step: "freigeben", commit: inScenario, parts: [{ changed: false }] },
    ]);
  });
});

describe("the facts of the approval that counts", () => {
  test("a text approved again rests on its step of that day, not on an older attachment", async () => {
    const s = await start();
    await commit(s, s.both, "main", {
      [TEXT_FILE]: "Eins.\n",
      [EINKAUF]: einkauf({ describes: " " }),
    });
    await commit(s, s.expert, "main", { [EINKAUF]: einkauf() });
    expect(told((await textAt(s, "main")).basis)[0]).toContain("system element:erp");
    await commit(s, s.expert, "main", {
      [TEXT_FILE]: "Zwei.\n",
      [EINKAUF]: einkauf({ step: "system neu" }),
    });
    const again = await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    const { approval, basis } = await textAt(s, "main");
    expect([approval?.commit, basis[0]?.commit]).toEqual([again, again]);
    expect(told(basis)[0]).toContain("system element:neu");
  });

  test("a line only a proposal has names no commit of the proposal", async () => {
    const s = await start();
    const attached = einkauf({ describes: 'describes p2p step "freigeben"' });
    const { number } = await propose(s, s.expert, s.expert, { [EINKAUF]: attached });
    const answer = await textAt(s, `proposal/${number}`);
    expect(answer.approval).toMatchObject({ commit: s.main });
    expect(answer.basis).toEqual([]);
  });

  test("a line written over two rows still has its facts", async () => {
    const s = await start();
    const over = (step: string) => einkauf({ describes: `describes p2p\n      step "${step}"` });
    await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [EINKAUF]: over("bestellen") } },
      { ref: "main", parent: 0, files: { [EINKAUF]: over("freigeben") } },
    ]);
    expect((await textAt(s, "main")).basis).toMatchObject([{ step: "freigeben" }]);
    await s.app.documentApprovals.sweep();
    expect((await factRows(s)).at(-1)).toMatchObject({ step: "freigeben", fromCommit: true });
  });
});

describe("renames on both sides of a merge", () => {
  test("renamed on main, there and back in the scenario: the approval stays, nothing is stored", async () => {
    const s = await start();
    const given = await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    await scenario(s);
    await renameDocument(s, "main", "bestellen", "bestellung");
    await renameDocument(s, SCENARIO, "bestellen", "bestellung");
    await renameDocument(s, SCENARIO, "bestellung", "bestellen");
    await commit(s, s.expert, SCENARIO, { "catalog/stoerungen.md": "Anders.\n" });
    const stored = await rows(s);
    await intoMain(s, s.expert);
    expect(await rows(s)).toEqual(stored);
    expect((await textAt(s, "main", "document:einkauf.bestellung")).approval).toMatchObject({
      state: "approved",
      commit: given,
    });
  });

  test("the same rename on both sides keeps the older versions", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    await scenario(s);
    await renameDocument(s, "main", "bestellen", "bestellung");
    await renameDocument(s, SCENARIO, "bestellen", "bestellung");
    await commit(s, s.both, SCENARIO, { [TEXT_FILE]: "Zwei.\n" });
    await intoMain(s, s.expert);
    const { versions, complete } = await versionsAt(s, "main", "document:einkauf.bestellung");
    expect(versions.map(({ content }) => content)).toEqual(
      ["Zwei.\n", "Eins.\n", "Alt.\n"].map(contentIdOf),
    );
    expect(complete).toBe(true);
    // Each version can be read again under the key it had then.
    const texts = await Promise.all(
      versions.map(({ commit, document }) => textAt(s, commit, document)),
    );
    expect(texts.map(({ text }) => text)).toEqual(["Zwei.\n", "Eins.\n", "Alt.\n"]);
    expect(versions.at(-1)?.document).toBe("document:einkauf.bestellen");
  });

  test.each(["alt", "zalt"])(
    "a scenario deletes one document and renames %s onto its key: nothing is let in again",
    async (id) => {
      const s = await start();
      await commit(s, s.both, "main", {
        [EINKAUF]: withSecond(id, "zweite.md"),
        "departments/einkauf/zweite.md": "Zweite.\n",
      });
      await scenario(s);
      const only = einkauf({ id, file: "zweite.md", describes: " " });
      await commit(s, s.expert, SCENARIO, { [EINKAUF]: only }, { delete: [TEXT_FILE] });
      const renamed = einkauf({ file: "zweite.md", describes: " " });
      await renameDocument(s, SCENARIO, id, "bestellen", renamed);
      const stored = await rows(s);
      await intoMain(s, s.expert);
      expect(await rows(s)).toEqual(stored);
      expect((await textAt(s, "main")).approval).toMatchObject({ person: "Kai Keyuser" });
    },
  );

  test("a new document under a key freed in the same scenario has no version of the renamed one", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    await scenario(s);
    await renameDocument(s, SCENARIO, "bestellen", "bestellung");
    await commit(s, s.expert, SCENARIO, {
      [EINKAUF]: withSecond("bestellen", "neu.md", einkauf({ id: "bestellung" })),
      "departments/einkauf/neu.md": "Ganz neu.\n",
    });
    const merged = await intoMain(s, s.expert);
    const fresh = await versionsAt(s, "main");
    expect(fresh.versions.map(({ commit }) => commit)).toEqual([merged]);
    expect(fresh.complete).toBe(true);
    const old = await versionsAt(s, "main", "document:einkauf.bestellung");
    expect(old.versions.map(({ content }) => content)).toEqual(
      ["Freigegeben.\n", "Alt.\n"].map(contentIdOf),
    );
  });
});

describe("a history that cannot be read completely says so", () => {
  test("an id renamed in its file by a push", async () => {
    const s = await start();
    const [, renamed] = await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Zwei.\n" } },
      { ref: "main", parent: 0, files: { [EINKAUF]: einkauf({ id: "bestellung" }) } },
    ]);
    const { versions, complete } = await versionsAt(s, "main", "document:einkauf.bestellung");
    expect(versions.map(({ commit }) => commit)).toEqual([renamed]);
    expect(complete).toBe(false);
  });

  test("not for a new document that shares its id with another department's, or its text with one", async () => {
    const s = await start();
    await writeCommits(s.repoPath, [
      {
        ref: "main",
        parent: s.main,
        files: {
          "departments/vertrieb/vertrieb.c4v":
            'department vertrieb "Vertrieb" {\n  document bestellen "B" { kind test_case  file "b.md" }\n}\n',
          "departments/vertrieb/b.md": "Alt.\n",
        },
      },
    ]);
    const { versions, complete } = await versionsAt(s, "main", "document:vertrieb.bestellen");
    expect(versions).toHaveLength(1);
    expect(complete).toBe(true);
  });

  test("a version with broken syntax is passed over", async () => {
    const s = await start();
    const [author] = await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Neu.\n" }, author: ADOPTER },
      {
        ref: "main",
        parent: 0,
        files: { [EINKAUF]: einkauf().replace("document bestellen ", "document ") },
      },
      {
        ref: "main",
        parent: 1,
        files: { [EINKAUF]: einkauf().replace('file "bestellen.md"', 'file "bestellen.md') },
      },
      { ref: "main", parent: 2, files: { [EINKAUF]: einkauf() } },
    ]);
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([author, s.main]);
    expect(complete).toBe(true);
    expect((await textAt(s, "main")).approval).toMatchObject({ commit: author });
  });

  test("a version that is not UTF-8 is passed over, and stops no sweep", async () => {
    const s = await start();
    const latin = latin1('department vertrieb "Übersee" {\n}\n');
    const [bad, good] = (await writeCommits(s.repoPath, [
      {
        ref: "main",
        parent: s.main,
        files: { [TEXT_FILE]: "Neu.\n" },
        entries: { "departments/vertrieb/v.c4v": latin },
      },
      {
        ref: "main",
        parent: 0,
        files: { "departments/vertrieb/v.c4v": 'department vertrieb "V" {\n}\n' },
      },
      { ref: "refs/tags/snapshot/alt", parent: s.main, entries: { "departments/x.c4v": latin } },
      { ref: "refs/tags/snapshot/neu", parent: s.main, files: { [TEXT_FILE]: "Snapshot.\n" } },
    ])) as [string, string];
    const answer = await textAt(s, "main");
    expect(answer.approval).toMatchObject({ commit: bad });
    // Its facts cannot be read there: then as they are in this version.
    expect(answer.basis).toMatchObject([{ commit: good }]);
    await s.app.documentApprovals.sweep();
    const contents = (await rows(s)).map(({ content }) => content);
    expect(contents).toEqual(expect.arrayContaining(["Neu.\n", "Snapshot.\n"].map(contentIdOf)));
  });

  test("a declaring file that was not UTF-8 for a while", async () => {
    const s = await start();
    const latin = latin1(einkauf({ describes: " " }));
    const [first] = await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Eins.\n" } },
      { ref: "main", parent: 0, entries: { [EINKAUF]: latin } },
      { ref: "main", parent: 1, files: { [EINKAUF]: einkauf() } },
    ]);
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([first, s.main]);
    expect(complete).toBe(true);
  });

  test("an author's address that only looks like one of the app", async () => {
    const s = await start();
    const author = { name: "X", email: `${"-".repeat(36)}@users.c4visual.invalid` };
    await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Neu.\n" }, author },
    ]);
    expect((await textAt(s, "main")).approval).toMatchObject({ person: null });
  });
});

describe("pushed commits", () => {
  test("the version of a pushed text names who pushed it, also from a later commit of the push", async () => {
    const s = await start();
    const [text, head] = (await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Gepusht.\n" } },
      { ref: "main", parent: 0, files: { "catalog/stoerungen.md": "Anders.\n" } },
    ])) as [string, string];
    await pushed(s, s.both, "main", s.main, head);
    const { approval } = await textAt(s, "main");
    expect(approval).toMatchObject({ person: "Kai Keyuser", commit: head, channel: "git" });
    const { versions } = await versionsAt(s, "main");
    expect(versions[0]).toMatchObject({ commit: text, approval });
    expect(versions[1]?.approval).toMatchObject({ commit: s.main });
  });

  test("a pushed `git pull` loses none of main's own versions", async () => {
    const s = await start();
    const one = await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    const two = await commit(s, s.both, "main", { [TEXT_FILE]: "Zwei.\n" });
    const local = { name: "Lokal", email: "lokal@example.com" };
    const files = { "catalog/organization.c4v": 'company m "M" { }\n' };
    const [, pull] = (await writeCommits(s.repoPath, [
      { ref: "refs/heads/proposal/lokal", parent: s.main, files, author: local },
      {
        ref: "main",
        parent: 0,
        merge: two,
        files: { ...files, [TEXT_FILE]: "Zwei.\n" },
        author: local,
      },
    ])) as [string, string];
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([two, one, s.main]);
    expect(complete).toBe(true);
    // Without its record the text is still its author's, not the one's who pulled.
    await s.server.db.delete(documentApprovals);
    await s.app.documentApprovals.sweep();
    const stored = (await rows(s)).filter(({ document }) => document === DOCUMENT);
    expect(stored.map(({ commit }) => commit)).toEqual([two]);
    expect(pull).not.toBe(two);
  });
});

describe("one id on two branches", () => {
  test("a new document of the same id in a scenario, renamed there, leaves main's approval alone", async () => {
    const s = await start();
    const second = (id: string, file: string) =>
      `department einkauf {\n  document ${id} "F" { kind test_case  file "${file}" }\n}\n`;
    await scenario(s);
    const given = await commit(s, s.both, "main", {
      "departments/einkauf/a.c4v": second("pruefen", "a.md"),
      "departments/einkauf/a.md": "Von main.\n",
    });
    await commit(s, s.expert, SCENARIO, {
      "departments/einkauf/b.c4v": second("pruefen", "b.md"),
      "departments/einkauf/b.md": "Vom Szenario.\n",
    });
    await commit(
      s,
      s.expert,
      SCENARIO,
      { "departments/einkauf/b.c4v": second("pruefen_neu", "b.md") },
      { renamedKeys: { "document:einkauf.pruefen": "document:einkauf.pruefen_neu" } },
    );
    const stored = await rows(s);
    await intoMain(s, s.expert);
    expect(await rows(s)).toEqual(stored);
    const main = "document:einkauf.pruefen";
    expect((await textAt(s, "main", main)).approval).toMatchObject({
      state: "approved",
      commit: given,
    });
    expect((await versionsAt(s, "main", main)).versions).toMatchObject([
      { commit: given, approval: { person: "Kai Keyuser" } },
    ]);
    const fresh = await versionsAt(s, "main", "document:einkauf.pruefen_neu");
    expect(fresh.versions).toHaveLength(1);
    expect(fresh.complete).toBe(true);
  });

  test.each(["target", "proposal"] as const)(
    "two names for one document, the update of the scenario takes that of the %s",
    async (take) => {
      const s = await start();
      await scenario(s);
      await renameDocument(s, "main", "bestellen", "aufgeben");
      await renameDocument(s, SCENARIO, "bestellen", "bestellung");
      const given = await commit(s, s.both, SCENARIO, { [TEXT_FILE]: "Freigegeben.\n" });
      const stored = await rows(s);
      const updated = await call(s, s.expert, "POST", "/api/v1/scenarios/neues-erp/refresh", {
        expectedHead: given,
        expectedMainHead: await s.workspace.resolve("main"),
        resolutions: [{ path: EINKAUF, take }],
      });
      expect(updated.status, JSON.stringify(updated.body)).toBe(200);
      const key = `document:einkauf.${take === "target" ? "aufgeben" : "bestellung"}`;
      const expected = ["Freigegeben.\n", "Alt.\n"].map(contentIdOf);
      for (const ref of [SCENARIO, "main"]) {
        if (ref === "main") await intoMain(s, s.expert);
        expect((await textAt(s, ref, key)).approval).toMatchObject({
          state: "approved",
          commit: given,
        });
        const { versions, complete } = await versionsAt(s, ref, key);
        expect(versions.map(({ content }) => content)).toEqual(expected);
        expect(complete).toBe(true);
      }
      expect(await rows(s)).toEqual(stored);
    },
  );
});

test("a local system mapped onto one of the catalog does not hide that this one changed", async () => {
  const s = await start();
  const local = einkauf().replace(
    "  role ",
    '  local system ablage "Ablage" { category other }\n  role ',
  );
  const systems = BASE["catalog/systems.c4v"] as string;
  await commit(s, s.expert, "main", { [EINKAUF]: local });
  const old = (await s.workspace.resolve("main")) as string;
  // As a merged proposal of the review queue (`mapLocal`) records it.
  const [mapped] = (await writeCommits(s.repoPath, [
    {
      ref: "main",
      parent: old,
      files: {
        [EINKAUF]: einkauf(),
        "catalog/systems.c4v": systems.replace(
          "{\n",
          '{\n  properties { lifecycle "phase_out" }\n',
        ),
        "catalog/stoerungen.md": "Anders.\n",
      },
      message:
        "Zuordnen\n\nC4visual-Origin: merge\nC4visual-Renamed-Key: element:einkauf.ablage -> element:erp\n",
    },
  ])) as [string];
  await storeAppCommit(s.server.db, mapped, true);
  await pushed(s, s.expert, "main", old, mapped);
  const { basis } = await textAt(s, "main", "document:stoerungen");
  expect(basis).toMatchObject([{ target: "element:erp", parts: [{ changed: true }] }]);
});

describe("merges made with a git client", () => {
  const LOCAL = { name: "Lokal", email: "lokal@example.com" };
  /** Two versions of main, and a merge of them with a text changed elsewhere, pushed by the Expert. */
  const mergedOutside = async (s: Started, text: string, mainFirst: boolean) => {
    const one = await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    const two = await commit(s, s.both, "main", { [TEXT_FILE]: "Zwei.\n" });
    const [side] = (await writeCommits(s.repoPath, [
      { ref: null, parent: s.main, files: { [TEXT_FILE]: "Lokal.\n" }, author: LOCAL },
    ])) as [string];
    const [parent, merge] = mainFirst ? [two, side] : [side, two];
    const [merged] = (await writeCommits(s.repoPath, [
      { ref: "main", parent, merge, files: { [TEXT_FILE]: text }, author: LOCAL },
    ])) as [string];
    await pushed(s, s.expert, "main", two, merged);
    return { one, two, merged };
  };

  test.each([
    ["the branch's text, main first", "Lokal.\n", true],
    ["the branch's text, main second", "Lokal.\n", false],
    ["a text of both, main first", "Beides.\n", true],
    ["a text of both, main second", "Beides.\n", false],
  ])("%s: main's own versions stay listed", async (_, text, mainFirst) => {
    const s = await start();
    const { one, two, merged } = await mergedOutside(s, text, mainFirst);
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([merged, two, one, s.main]);
    expect(versions.map(({ approval }) => approval?.state)).toEqual([
      "taken-over",
      "approved",
      "approved",
      "taken-over",
    ]);
    expect(complete).toBe(true);
  });

  test("a scenario merged on an older main, then `git pull`: main's versions stay listed", async () => {
    const s = await start();
    await scenario(s);
    const theirs = await commit(s, s.expert, SCENARIO, { "catalog/stoerungen.md": "Anders.\n" });
    const one = await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    const two = await commit(s, s.both, "main", { [TEXT_FILE]: "Zwei.\n" });
    const files = { "catalog/stoerungen.md": "Anders.\n" };
    const [, pull] = (await writeCommits(s.repoPath, [
      { ref: null, parent: s.main, merge: theirs, files, author: LOCAL },
      {
        ref: "main",
        parent: 0,
        merge: two,
        files: { ...files, [TEXT_FILE]: "Zwei.\n" },
        author: LOCAL,
      },
    ])) as [string, string];
    await pushed(s, s.expert, "main", two, pull);
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([two, one, s.main]);
    expect(complete).toBe(true);
  });

  test.each(["main", SCENARIO])(
    "the other branch merged into a local commit of %s: its own versions stay listed",
    async (ref) => {
      const s = await start();
      await scenario(s);
      const other = ref === "main" ? SCENARIO : "main";
      const theirs = await commit(s, s.expert, other, { "catalog/stoerungen.md": "Anders.\n" });
      const one = await commit(s, s.both, ref, { [TEXT_FILE]: "Eins.\n" });
      const two = await commit(s, s.both, ref, { [TEXT_FILE]: "Zwei.\n" });
      const files = { "catalog/organization.c4v": 'company m "M" { }\n' };
      const merged = (
        await writeCommits(s.repoPath, [
          { ref: null, parent: two, files, author: LOCAL },
          {
            ref,
            parent: 0,
            merge: theirs,
            files: { "catalog/stoerungen.md": "Anders.\n" },
            author: LOCAL,
          },
        ])
      )[1] as string;
      await pushed(s, s.expert, ref, two, merged);
      for (const withLog of [true, false]) {
        if (!withLog) await s.server.db.delete(auditEvents);
        const again = await commit(s, s.expert, ref, { "catalog/x.c4v": `// ${withLog}\n` });
        expect(again).not.toBe(merged);
        const { versions, complete } = await versionsAt(s, ref);
        expect(
          versions.map(({ commit }) => commit),
          `log ${withLog}`,
        ).toEqual([two, one, s.main]);
        expect(complete).toBe(true);
      }
    },
  );

  test("many of them cost no git process each", async () => {
    const processes: string[] = [];
    const s = await start({ runner: counting(processes) });
    let main = await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    const entries: Parameters<typeof writeCommits>[1][number][] = [];
    for (let index = 0; index < 30; index++) {
      const files = { "catalog/organization.c4v": `company m "M${index}" { }\n` };
      const at = entries.length;
      entries.push(
        { ref: null, parent: index === 0 ? s.main : at - 1, files, author: LOCAL },
        {
          ref: "main",
          parent: at,
          merge: index === 0 ? main : at - 1,
          files: { ...files, [TEXT_FILE]: "Eins.\n" },
          author: LOCAL,
        },
      );
    }
    const old = main;
    main = (await writeCommits(s.repoPath, entries)).at(-1) as string;
    await pushed(s, s.expert, "main", old, main);
    await textAt(s, "main");
    processes.length = 0;
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([old, s.main]);
    expect(complete).toBe(true);
    expect(processes.length).toBeLessThan(25);
  });

  test("where nobody knows the ref's own side, a text of both says that one is left out", async () => {
    const s = await start();
    await writeCommits(s.repoPath, [
      { ref: null, parent: s.main, files: { [TEXT_FILE]: "Lokal.\n" }, author: LOCAL },
      { ref: null, parent: s.main, files: { [TEXT_FILE]: "Main.\n" } },
      { ref: "main", parent: 0, merge: 1, files: { [TEXT_FILE]: "Beides.\n" } },
    ]);
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions).toHaveLength(3);
    expect(complete).toBe(false);
  });

  test("where nobody knows the ref's own side, what is left out is said", async () => {
    const s = await start();
    const [side, , merged] = (await writeCommits(s.repoPath, [
      { ref: null, parent: s.main, files: { [TEXT_FILE]: "Zweig.\n" }, author: LOCAL },
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Main.\n" } },
      { ref: "main", parent: 1, merge: 0, files: { [TEXT_FILE]: "Zweig.\n" } },
    ])) as [string, string, string];
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([side, s.main]);
    expect(complete).toBe(false);
    expect((await textAt(s, "main")).approval).toMatchObject({ commit: side });
    expect(merged).not.toBe(side);
  });
});

describe("after a version that cannot be read", () => {
  test("the versions before it stay, also when the text has a new file name", async () => {
    const s = await start();
    const one = await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    const two = await commit(s, s.both, "main", { [TEXT_FILE]: "Zwei.\n" });
    const named = einkauf({ file: "neu.md" });
    const [, repaired] = (await writeCommits(s.repoPath, [
      {
        ref: "main",
        parent: two,
        files: {
          [EINKAUF]: named.replace("document bestellen ", "document "),
          "departments/einkauf/neu.md": "Drei.\n",
        },
        delete: [TEXT_FILE],
      },
      { ref: "main", parent: 0, files: { [EINKAUF]: named } },
    ])) as [string, string];
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ commit }) => commit)).toEqual([repaired, two, one, s.main]);
    expect(complete).toBe(true);
  });

  test("the text of a push before it keeps who pushed it", async () => {
    const s = await start();
    const broken = einkauf().replace("document bestellen ", "document ");
    const [, first, , second] = (await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Eins.\n" } },
      { ref: "main", parent: 0, files: { "catalog/stoerungen.md": "Anders.\n" } },
      { ref: "main", parent: 1, files: { [EINKAUF]: broken, [TEXT_FILE]: "Zwei.\n" } },
      { ref: "main", parent: 2, files: { [EINKAUF]: einkauf() } },
    ])) as [string, string, string, string];
    await pushed(s, s.both, "main", s.main, first);
    await pushed(s, s.expert, "main", first, second);
    const { versions } = await versionsAt(s, "main");
    expect(versions.map(({ approval }) => approval?.person)).toEqual([
      "Eva Expertin",
      "Kai Keyuser",
      null,
    ]);
  });
});

describe("a rename in a scenario while main moves on", () => {
  const moveMain = (s: Started) =>
    commit(s, s.expert, "main", { "catalog/stoerungen.md": "Inzwischen.\n" });

  test("with a new text in a new file: main's versions stay listed", async () => {
    const s = await start();
    const given = await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    await scenario(s);
    await renameDocument(s, SCENARIO, "bestellen", "bestellung");
    await commit(
      s,
      s.expert,
      SCENARIO,
      {
        [EINKAUF]: einkauf({ id: "bestellung", file: "neu.md" }),
        "departments/einkauf/neu.md": "Neu.\n",
      },
      { delete: [TEXT_FILE] },
    );
    await moveMain(s);
    const merged = await intoMain(s, s.expert);
    const { versions, complete } = await versionsAt(s, "main", "document:einkauf.bestellung");
    expect(versions.map(({ commit }) => commit)).toEqual([merged, given, s.main]);
    expect(complete).toBe(true);
  });

  test("a new document under the old id and the old file name has none of the old versions", async () => {
    const s = await start();
    const given = await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    await scenario(s);
    const alt = "departments/einkauf/alt.md";
    await commit(
      s,
      s.expert,
      SCENARIO,
      { [EINKAUF]: einkauf({ id: "alt", file: "alt.md" }), [alt]: "Freigegeben.\n" },
      {
        delete: [TEXT_FILE],
        renamedKeys: { [DOCUMENT]: "document:einkauf.alt" },
        movedPaths: { [TEXT_FILE]: alt },
      },
    );
    await commit(s, s.expert, SCENARIO, {
      [EINKAUF]: withSecond("bestellen", "bestellen.md", einkauf({ id: "alt", file: "alt.md" })),
      [TEXT_FILE]: "Ganz neu.\n",
    });
    await moveMain(s);
    const merged = await intoMain(s, s.expert);
    const fresh = await versionsAt(s, "main");
    expect(fresh.versions.map(({ commit }) => commit)).toEqual([merged]);
    expect(fresh.complete).toBe(true);
    const old = await versionsAt(s, "main", "document:einkauf.alt");
    expect(old.versions.map(({ commit }) => commit)).toEqual([given, s.main]);
  });
});

describe("one text recorded twice", () => {
  const BOTH_STEPS = 'describes p2p step "bestellen"\n    describes p2p step "freigeben"';

  test("brought back with a new line, whose step changed in the same save", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    await commit(s, s.expert, "main", { [TEXT_FILE]: "Zwei.\n" });
    await commit(s, s.expert, "main", {
      [TEXT_FILE]: "Eins.\n",
      [EINKAUF]: einkauf({ describes: BOTH_STEPS }).replace("{ manual }", "{ system neu }"),
    });
    const { approval, basis } = await textAt(s, "main");
    expect(approval).toMatchObject({ person: "Kai Keyuser" });
    expect(told(basis)[1]).toEqual(expect.arrayContaining(["system element:neu", "changed true"]));
  });

  test("the same text and line on main and in a scenario: whoever let it in for the step as it is now is named", async () => {
    const s = await start();
    await scenario(s);
    const lines = einkauf({ describes: BOTH_STEPS });
    const forNew = await commit(s, s.expert, SCENARIO, {
      [TEXT_FILE]: "Gleich.\n",
      [EINKAUF]: lines.replace("{ manual }", "{ system neu }"),
    });
    const given = await commit(s, s.both, "main", { [TEXT_FILE]: "Gleich.\n", [EINKAUF]: lines });
    await call(s, s.expert, "POST", "/api/v1/scenarios/neues-erp/refresh", {
      expectedHead: await s.workspace.resolve(SCENARIO),
      expectedMainHead: given,
    });
    // Kai approved the text for the step by hand: until the scenario arrives that is what main has.
    expect((await textAt(s, "main")).approval).toMatchObject({ person: "Kai Keyuser" });
    await intoMain(s, s.expert);
    for (const ref of [SCENARIO, "main"]) {
      const { approval, basis, standing } = await textAt(s, ref);
      expect(approval, ref).toMatchObject({ person: "Eva Expertin", commit: forNew });
      expect(basis.map(({ commit }) => commit)).toEqual([forNew, forNew]);
      expect(told(basis)[1]?.join(" ")).toContain("system element:neu");
      expect(standing.changes).toEqual([]);
    }
  });

  test("an update from main keeps the facts the scenario's push stored", async () => {
    const s = await start();
    await scenario(s);
    const head = await s.workspace.resolve(SCENARIO);
    const lines = einkauf({ describes: BOTH_STEPS });
    const [, last] = (await writeCommits(s.repoPath, [
      { ref: SCENARIO, parent: head, files: { [EINKAUF]: lines, [TEXT_FILE]: "Gleich.\n" } },
      {
        ref: SCENARIO,
        parent: 0,
        files: { [EINKAUF]: lines.replace("{ manual }", "{ system neu }") },
      },
    ])) as [string, string];
    await pushed(s, s.expert, SCENARIO, head as string, last);
    const before = told((await textAt(s, SCENARIO)).basis)[1];
    expect(before).toContain("system element:neu");
    await commit(s, s.both, "main", { [TEXT_FILE]: "Gleich.\n" });
    const updated = await call(s, s.expert, "POST", "/api/v1/scenarios/neues-erp/refresh", {
      expectedHead: last,
      expectedMainHead: await s.workspace.resolve("main"),
    });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    const stored = await factRows(s);
    await s.app.documentApprovals.sweep();
    expect(await factRows(s)).toEqual(stored);
    const { approval, basis } = await textAt(s, SCENARIO);
    expect(approval).toMatchObject({ person: "Kai Keyuser" });
    expect(told(basis)[1]).toEqual(before);
  });
});

test("a commit of a computer whose clock is ahead comes after everything that contains it", async () => {
  const s = await start();
  const [ahead, , , head] = await writeCommits(s.repoPath, [
    { ref: null, parent: s.main, files: { "x.txt": "a" }, time: 4_000_000_000 },
    { ref: null, parent: s.main, merge: 0, files: { "x.txt": "a" } },
    { ref: null, parent: 1, files: { "x.txt": "b" } },
    { ref: "main", parent: 2, merge: 0, files: { "x.txt": "c" } },
  ]);
  const order = [...(await s.app.models.commitParents(head as string)).keys()];
  expect(order.slice(-2)).toEqual([ahead, s.main]);
});

test("a history longer than what is read still lists the text at hand", async () => {
  const s = await start();
  const [text] = await writeCommits(s.repoPath, [
    { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Eins.\n" } },
    ...Array.from({ length: 1100 }, (_, index) => ({
      ref: "main",
      parent: index,
      files: { [EINKAUF]: withSecond(`nachbar${index % 5}`, "bestellen.md") },
    })),
  ]);
  const { versions, complete } = await versionsAt(s, "main");
  expect(versions.map(({ commit }) => commit)).toEqual([text]);
  expect(complete).toBe(false);
});

test("the versions among many neighbours cost a few git processes, not some for each", async () => {
  const processes: string[] = [];
  const s = await start({ runner: counting(processes) });
  await writeCommits(s.repoPath, [
    ...Array.from({ length: 40 }, (_, index) => ({
      ref: "main",
      parent: index === 0 ? s.main : index - 1,
      files: {
        [EINKAUF]: withSecond(`nachbar${index}`, "bestellen.md"),
        ...(index % 4 === 0 ? { [TEXT_FILE]: `Stand ${index}.\n` } : {}),
      },
    })),
  ]);
  await textAt(s, "main");
  processes.length = 0;
  const { versions, complete } = await versionsAt(s, "main");
  expect(versions).toHaveLength(11);
  expect(complete).toBe(true);
  expect(processes.length).toBeLessThan(15);
});

describe("a printed code", () => {
  const key = (id: string) => `document:einkauf.${id}`;
  const place = (ref: string, id: string, text: string) => ({
    ref,
    document: key(id),
    content: contentIdOf(text),
  });

  test("leads to today's document from every name it had", async () => {
    const s = await start();
    expect(await linkTo(s, DOCUMENT)).toEqual({
      main: place("main", "bestellen", "Alt.\n"),
      scenario: null,
    });
    await renameDocument(s, "main", "bestellen", "bestellung");
    await renameDocument(s, "main", "bestellung", "aufgeben");
    for (const id of ["bestellen", "bestellung", "aufgeben"]) {
      expect((await linkTo(s, key(id))).main, id).toEqual(place("main", "aufgeben", "Alt.\n"));
    }
    expect(await linkTo(s, key("nie_da"))).toEqual({ main: null, scenario: null });
    // Deleted: nothing is found, also under the old names.
    await commit(
      s,
      s.expert,
      "main",
      { [EINKAUF]: 'department einkauf "E" { }\n' },
      {
        delete: [TEXT_FILE],
      },
    );
    expect((await linkTo(s, DOCUMENT)).main).toBeNull();
  });

  test("a new document under an old name is what the name says today", async () => {
    const s = await start();
    await renameDocument(s, "main", "bestellen", "bestellung");
    await commit(s, s.expert, "main", {
      [EINKAUF]: withSecond("bestellen", "neu.md", einkauf({ id: "bestellung" })),
      "departments/einkauf/neu.md": "Neu.\n",
    });
    expect((await linkTo(s, DOCUMENT)).main).toEqual(place("main", "bestellen", "Neu.\n"));
  });

  test("printed from a scenario: there until the go-live, then on main; a scenario that is gone is none", async () => {
    const s = await start();
    await scenario(s);
    await commit(s, s.expert, SCENARIO, {
      [EINKAUF]: withSecond("neu", "neu.md"),
      "departments/einkauf/neu.md": "Fürs neue ERP.\n",
      [TEXT_FILE]: "Geändert.\n",
    });
    expect(await linkTo(s, key("neu"), "neues-erp")).toEqual({
      main: null,
      scenario: place(SCENARIO, "neu", "Fürs neue ERP.\n"),
    });
    expect(await linkTo(s, DOCUMENT, "neues-erp")).toEqual({
      main: place("main", "bestellen", "Alt.\n"),
      scenario: place(SCENARIO, "bestellen", "Geändert.\n"),
    });
    await intoMain(s, s.expert);
    expect((await linkTo(s, key("neu"), "neues-erp")).main).toEqual(
      place("main", "neu", "Fürs neue ERP.\n"),
    );
    expect((await linkTo(s, key("neu"), "nie-da")).scenario).toBeNull();
  });

  test("renamed in the scenario only: main's document under its old name", async () => {
    const s = await start();
    await scenario(s);
    await renameDocument(s, SCENARIO, "bestellen", "bestellung");
    await commit(s, s.expert, "main", { "catalog/stoerungen.md": "Inzwischen.\n" });
    expect(await linkTo(s, key("bestellung"), "neues-erp")).toEqual({
      main: place("main", "bestellen", "Alt.\n"),
      scenario: place(SCENARIO, "bestellung", "Alt.\n"),
    });
    await renameDocument(s, "main", "bestellen", "aufgeben");
    expect((await linkTo(s, key("bestellung"), "neues-erp")).main).toEqual(
      place("main", "aufgeben", "Alt.\n"),
    );
  });
});

describe("a printed code whose key stands for two documents", () => {
  const key = (id: string) => `document:einkauf.${id}`;
  /** On `ref`, the document gets another name, and its old one goes to a new document. */
  const replace = async (s: Started, ref: string, to: string) => {
    await renameDocument(s, ref, "bestellen", to);
    await commit(s, s.expert, ref, {
      [EINKAUF]: withSecond("bestellen", "neu.md", einkauf({ id: to })),
      "departments/einkauf/neu.md": "Ganz neu.\n",
    });
  };

  test("the scenario gave the key to a new document: not main's old one", async () => {
    const s = await start();
    await scenario(s);
    await replace(s, SCENARIO, "bestellen_alt");
    await commit(s, s.expert, "main", { "catalog/stoerungen.md": "Inzwischen.\n" });
    const link = await linkTo(s, DOCUMENT, "neues-erp");
    expect(link.main).toBeNull();
    expect(link.scenario).toMatchObject({ content: contentIdOf("Ganz neu.\n") });
    expect((await linkTo(s, key("bestellen_alt"), "neues-erp")).main).toMatchObject({
      document: DOCUMENT,
    });
    // A sheet of main itself still means main's.
    expect((await linkTo(s, DOCUMENT)).main).toMatchObject({ content: contentIdOf("Alt.\n") });
    await intoMain(s, s.expert);
    expect((await linkTo(s, DOCUMENT, "neues-erp")).main).toMatchObject({
      content: contentIdOf("Ganz neu.\n"),
    });
  });

  test("main gave the key to a new document: the scenario's leads to the renamed one", async () => {
    const s = await start();
    await scenario(s);
    await replace(s, "main", "aufgeben");
    expect((await linkTo(s, DOCUMENT, "neues-erp")).main).toMatchObject({
      document: key("aufgeben"),
      content: contentIdOf("Alt.\n"),
    });
  });

  test("both sides renamed it, and main gave the old name away: still main's renamed one", async () => {
    const s = await start();
    const { number, head } = await propose(s, s.expert, s.expert, { "catalog/x.c4v": "// 1\n" });
    const renamed = await call(s, s.expert, "POST", `/api/v1/proposals/${number}/commits`, {
      expectedHead: head,
      changes: { upsert: [{ path: EINKAUF, content: einkauf({ id: "auf_main" }) }] },
      origin: "editor",
      renamedKeys: { [DOCUMENT]: key("auf_main") },
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    await commit(s, s.expert, "main", { "catalog/stoerungen.md": "Inzwischen.\n" });
    await scenario(s);
    await renameDocument(s, SCENARIO, "bestellen", "im_szenario");
    await merge(s, s.expert, number, (await s.workspace.resolve(`proposal/${number}`)) as string);
    await commit(s, s.expert, "main", {
      [EINKAUF]: withSecond("bestellen", "neu.md", einkauf({ id: "auf_main" })),
      "departments/einkauf/neu.md": "Etwas anderes.\n",
    });
    expect((await linkTo(s, key("im_szenario"), "neues-erp")).main).toMatchObject({
      document: key("auf_main"),
    });
  });

  test("a scenario that was given up still tells what it renamed", async () => {
    const s = await start();
    await scenario(s);
    await renameDocument(s, SCENARIO, "bestellen", "bestellung");
    const archived = await call(s, s.expert, "POST", "/api/v1/scenarios/neues-erp/archive");
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    expect(await linkTo(s, key("bestellung"), "neues-erp")).toMatchObject({
      main: { document: DOCUMENT },
      scenario: null,
    });
  });
});

describe("the approval in a proposal", () => {
  test("a text main has word for word by now has main's approval", async () => {
    const s = await start();
    const { number } = await propose(s, s.expert, s.expert, { [TEXT_FILE]: "Gleich.\n" });
    const ref = `proposal/${number}`;
    expect((await textAt(s, ref)).approval).toBeNull();
    const given = await commit(s, s.both, "main", { [TEXT_FILE]: "Gleich.\n" });
    expect((await textAt(s, ref)).approval).toMatchObject({ state: "approved", commit: given });
  });

  test("none of its own versions is approved, and it names the branch it is for", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    await commit(s, s.expert, "main", { [TEXT_FILE]: "Danach.\n" });
    const { number, head } = await propose(s, s.expert, s.expert, {
      [TEXT_FILE]: "Freigegeben.\n",
    });
    const more = await call(s, s.expert, "POST", `/api/v1/proposals/${number}/commits`, {
      expectedHead: head,
      changes: { upsert: [{ path: TEXT_FILE, content: "Zuletzt.\n" }] },
      origin: "editor",
    });
    expect(more.status, JSON.stringify(more.body)).toBe(200);
    const { versions } = await versionsAt(s, `proposal/${number}`);
    expect(versions.map(({ approval }) => approval?.state ?? null)).toEqual([
      null,
      null,
      "taken-over",
      "approved",
      "taken-over",
    ]);
    expect((await textAt(s, `proposal/${number}`)).target).toBe("main");
    expect((await textAt(s, "main")).target).toBeNull();
  });

  test("facts follow a process main renamed after the proposal was made", async () => {
    const s = await start();
    const { number } = await propose(s, s.expert, s.expert, { "catalog/stoerungen.md": "Neu.\n" });
    await commit(
      s,
      s.expert,
      "main",
      { [EINKAUF]: einkauf({ process: "beschaffung" }) },
      {
        renamedKeys: { "process:p2p": "process:beschaffung" },
      },
    );
    expect((await textAt(s, "main")).basis).toMatchObject([{ target: "process:beschaffung" }]);
    expect((await textAt(s, `proposal/${number}`)).basis).toMatchObject([
      { target: "process:p2p", step: "bestellen" },
    ]);
  });

  test("a text it changes has none, also when it brings back an approved one", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    await commit(s, s.expert, "main", { [TEXT_FILE]: "Danach.\n" });
    const { number } = await propose(s, s.expert, s.expert, { [TEXT_FILE]: "Freigegeben.\n" });
    const ref = `proposal/${number}`;
    expect(await textAt(s, ref)).toMatchObject({ approval: null, basis: [] });
    const { versions } = await versionsAt(s, ref);
    expect(versions.map(({ approval }) => approval?.state ?? null)).toEqual([
      null,
      "taken-over",
      "approved",
      "taken-over",
    ]);
  });

  test("every other text has the one of the version the proposal is for", async () => {
    const s = await start();
    const { number } = await propose(s, s.expert, s.expert, { "catalog/stoerungen.md": "Neu.\n" });
    const ref = `proposal/${number}`;
    expect((await textAt(s, ref)).approval).toMatchObject({ state: "taken-over", person: null });
    // The same text let in again on main by the department, after the proposal was made.
    await commit(s, s.expert, "main", { [TEXT_FILE]: "Kurz anders.\n" });
    const again = await commit(s, s.both, "main", { [TEXT_FILE]: "Alt.\n" });
    expect((await textAt(s, ref)).approval).toMatchObject({ state: "approved", commit: again });
    // main has another text by now: the proposal's own is still the one of its start.
    await commit(s, s.expert, "main", { [TEXT_FILE]: "Ganz anders.\n" });
    expect((await textAt(s, ref)).approval).toMatchObject({ state: "taken-over", person: null });
    expect((await textAt(s, ref, "document:stoerungen")).approval).toBeNull();
  });

  test("a document it only renames keeps its approval", async () => {
    const s = await start();
    const given = await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    const { number, head } = await propose(s, s.expert, s.expert, {
      "catalog/stoerungen.md": "Neu.\n",
    });
    const ref = `proposal/${number}`;
    const renamed = await call(s, s.expert, "POST", `/api/v1/proposals/${number}/commits`, {
      expectedHead: head,
      changes: { upsert: [{ path: EINKAUF, content: einkauf({ id: "bestellung" }) }] },
      origin: "editor",
      renamedKeys: { [DOCUMENT]: "document:einkauf.bestellung" },
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    const { approval, basis } = await textAt(s, ref, "document:einkauf.bestellung");
    expect(approval).toMatchObject({ state: "approved", commit: given });
    expect(basis).toMatchObject([{ target: "process:p2p", step: "bestellen" }]);
  });
});
