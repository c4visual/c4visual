// What the tests on who stands behind a text share (ADR-0049 §7): a department with a process and a text about one of its steps, a guide
// of the catalog, and the calls of an Expert and of one who is the department's KeyUser as well, over REST.
import {
  DocumentLinkResponse,
  DocumentTextResponse,
  DocumentVersionsResponse,
} from "@c4visual/api-contract";
import { type GitRunner, processGitRunner } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { auditEvents, documentApprovals, documentFactRows, users } from "../src/db/schema.ts";
import { type SeededRepository, useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

export const EINKAUF = "departments/einkauf/einkauf.c4v";
export const GUIDES = "catalog/documents.c4v";
export const DOCUMENT = "document:einkauf.bestellen";
export const TEXT_FILE = "departments/einkauf/bestellen.md";
export const einkauf = (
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
export const BASE: Readonly<Record<string, string>> = {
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
export const ADOPTER = { name: "Alte Hand", email: "alte.hand@example.com" };

export const EXPERT = [{ role: "expert" }] as const;
/** An Expert who is a KeyUser of Einkauf as well: until 0.6.1 the way to a department's own word. */
export const BOTH = [{ role: "expert" }, { role: "keyuser", department: "einkauf" }] as const;

/** Call it once at the top of a test file: every test then starts a server on a repository of its own. */
export function useApprovals() {
  const startServer = useTestServer({ warm: true, compiles: true });
  const seeded = useSeededRepository(
    [{ ref: "main", parent: null, files: BASE, author: ADOPTER }],
    // Most of the time of these tests went into git processes that say the same again.
    { answerRepeats: true, followRefs: true },
  );
  const start = (options: StartOptions = {}) => started(startServer, seeded(), options);
  return { start, startServer };
}

interface StartOptions {
  readonly settleMs?: number;
  readonly retryAfterMs?: readonly number[];
  readonly unrecordedMax?: number;
  readonly runner?: GitRunner;
}

async function started(
  startServer: ReturnType<typeof useTestServer>,
  { commits, copy }: SeededRepository,
  options: StartOptions,
) {
  const { repoPath, workspace } = await copy(
    options.runner === undefined ? {} : { runner: options.runner },
  );
  const server = await startServer({
    config: { repoPath },
    deps: {
      workspace,
      documentApprovals: {
        settleMs: options.settleMs ?? 0,
        ...(options.retryAfterMs === undefined ? {} : { retryAfterMs: options.retryAfterMs }),
        ...(options.unrecordedMax === undefined ? {} : { unrecordedMax: options.unrecordedMax }),
      },
    },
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
export type Started = Awaited<ReturnType<typeof started>>;
export type Person = { readonly cookie: string } | { readonly token: string };

export async function call(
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

export const refUrl = (ref: string) => `/api/v1/refs/${encodeURIComponent(ref)}`;

export async function commit(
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
export async function propose(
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

export async function merge(
  s: Started,
  who: Person,
  number: number,
  head: string,
  target = "main",
) {
  const merged = await call(s, who, "POST", `/api/v1/proposals/${number}/merge`, {
    expectedHead: head,
    expectedTargetHead: await s.workspace.resolve(target),
  });
  expect(merged.status, JSON.stringify(merged.body)).toBe(200);
  return merged.body.commit as string;
}

export async function textAt(s: Started, ref: string, key = DOCUMENT) {
  const { status, body } = await call(s, s.expert, "GET", `${refUrl(ref)}/documents/${key}`);
  expect(status, JSON.stringify(body)).toBe(200);
  return DocumentTextResponse.parse(body);
}
export async function versionsAt(s: Started, ref: string, key = DOCUMENT) {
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
export async function linkTo(s: Started, key: string, slug?: string) {
  const query = slug === undefined ? "" : `?scenario=${slug}`;
  const { status, body } = await call(s, s.expert, "GET", `/api/v1/documents/${key}${query}`);
  expect(status, JSON.stringify(body)).toBe(200);
  return DocumentLinkResponse.parse(body);
}
export const rows = ({ server }: { server: TestServer }) =>
  server.db.select().from(documentApprovals).orderBy(documentApprovals.id);
export const factRows = ({ server }: { server: TestServer }) =>
  server.db.select().from(documentFactRows).orderBy(documentFactRows.id);
/** The facts of a basis as short texts, with whether its step had changed. */
export const told = (basis: DocumentTextResponse["basis"]) =>
  basis.map(({ target, step, parts }) => [
    [target, step].filter(Boolean).join(" "),
    ...parts.flatMap((part) => [
      ...part.facts.map(({ fact, key, name }) => [fact, key ?? name].filter(Boolean).join(" ")),
      `changed ${part.changed}`,
    ]),
  ]);

export const SCENARIO = "scenario/neues-erp";
export const scenario = async (s: Started) => {
  const made = await call(s, s.expert, "POST", "/api/v1/scenarios", {
    name: "neues-erp",
    from: "main",
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
};
export const intoMain = async (s: Started, who: Person) => {
  const proposed = await call(s, who, "POST", "/api/v1/scenarios/neues-erp/proposals", {
    title: "Go-live",
    expectedHead: await s.workspace.resolve(SCENARIO),
  });
  expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
  return merge(s, who, proposed.body.number, proposed.body.head);
};

/** A runner that notes each git command it starts. */
export const counting = (processes: string[]): GitRunner => ({
  run: (binary, gitDir, args, options) => {
    processes.push(args.find((arg) => !arg.startsWith("-")) ?? "");
    return processGitRunner.run(binary, gitDir, args, options);
  },
  start: (binary, gitDir, args, options) => processGitRunner.start(binary, gitDir, args, options),
});

/** A push as the server records it: `ref` moved from `old` to `head`, by `who`. */
export const pushed = async (
  s: Pick<Started, "app" | "server">,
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
export const renameDocument = (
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
export const withSecond = (id: string, text: string, base = einkauf()) =>
  base.replace(/}\n}\n$/, `}\n  document ${id} "Zweite" { kind test_case  file "${text}" }\n}\n`);

/** A file that is not UTF-8. */
export const latin1 = (text: string) => ({
  mode: "100644" as const,
  content: Buffer.from(text, "latin1"),
});
