// What the tests on how a text stands share (#571): a department with a process of three steps and a text about one of
// them, a guide of the catalog, and the calls of an Expert and a KeyUser over REST.
import {
  ConfirmDocumentResponse,
  DocumentChangeOriginsResponse,
  DocumentStatesResponse,
  DocumentTextResponse,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { users } from "../src/db/schema.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

export const EINKAUF = "departments/einkauf/einkauf.c4v";
export const SYSTEMS = "catalog/systems.c4v";
export const DOCUMENT = "document:einkauf.bestellen";
export const GUIDE = "document:stoerungen";
export const TEXT = "departments/einkauf/bestellen.md";
export const ORDER = 'describes p2p step "bestellen"';
export const RELEASE = 'describes p2p step "freigeben"';

/** The department: its two steps, and what its document describes. `null`: the step is gone. */
export const einkauf = (
  options: {
    order?: string | null;
    release?: string | null;
    describes?: string;
    comment?: string;
  } = {},
) => {
  const { order = "system erp", release = "system erp" } = options;
  return `${options.comment ?? ""}department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"
  process p2p "Purchase-to-Pay" {
${order === null ? "" : `    step bestellen "Bestellen" { role einkaeufer  ${order} }\n`}${
  release === null ? "" : `    step freigeben "Freigeben" { ${release} }\n`
}    step ablegen "Ablegen" { manual }
  }
  document bestellen "Bestellen" {
    kind work_instruction
    file "bestellen.md"
    ${options.describes ?? ORDER}
  }
  document woanders "Woanders" {
    kind work_instruction
    url "https://dokumente.example/1"
    describes p2p step "bestellen"
  }
}
`;
};
export const systems = (erp = 'erp "ERP"', more = "") =>
  `system ${erp} {\n  category erp\n${more}}\nsystem neu "Neues ERP" {\n  category erp\n}\n`;
export const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [SYSTEMS]: systems(),
  "catalog/documents.c4v":
    'document stoerungen "Störungen" {\n  kind system_guide\n  file "stoerungen.md"\n  describes erp\n}\n',
  "catalog/stoerungen.md": "Neu starten.\n",
  [EINKAUF]: einkauf(),
  [TEXT]: "Alt.\n",
};
/** Call it once at the top of a test file: every test then starts a server on a repository of its own. */
export function useStanding() {
  const startServer = useTestServer({ warm: true, compiles: true });
  const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }]);
  return (options: { keyUser?: boolean } = {}) => start(startServer, seeded().copy, options);
}

async function start(
  startServer: ReturnType<typeof useTestServer>,
  copy: ReturnType<ReturnType<typeof useSeededRepository>>["copy"],
  options: { keyUser?: boolean },
) {
  const { repoPath, workspace } = await copy({});
  const server = await startServer({
    config: { repoPath },
    deps: { workspace, documentApprovals: { settleMs: 0 } },
  });
  await server.app.ready();
  await server.app.documentApprovals.sweep();
  const person = async (name: string, grants: Parameters<typeof sessionFor>[1]) => {
    const session = await sessionFor(server, grants);
    await server.db.update(users).set({ displayName: name }).where(eq(users.id, session.userId));
    return session;
  };
  const s = {
    server,
    app: server.app,
    db: server.db,
    workspace,
    repoPath,
    person,
    expert: await person("Eva Expertin", [{ role: "expert" }]),
  };
  return {
    ...s,
    /** The KeyUser of Einkauf; the Expert in a department without one. */
    kai:
      options.keyUser === false
        ? s.expert
        : await person("Kai Keyuser", [{ role: "keyuser", department: "einkauf" }]),
  };
}
export type Started = Awaited<ReturnType<typeof start>>;
export type Person = { readonly cookie: string };

export async function call(
  { app }: Pick<Started, "app">,
  headers: Record<string, string>,
  method: "GET" | "POST",
  url: string,
  payload?: object,
) {
  const answer = await app.inject({
    method,
    url,
    headers,
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: answer.statusCode, body: answer.json() };
}
export const refUrl = (ref: string) => `/api/v1/refs/${encodeURIComponent(ref)}`;

export async function commit(
  s: Started,
  ref: string,
  files: Record<string, string>,
  more: { delete?: string[]; renamedKeys?: object } = {},
): Promise<string> {
  const { delete: deleted, ...rest } = more;
  const saved = await call(s, { cookie: s.expert.cookie }, "POST", `${refUrl(ref)}/commits`, {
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

export async function propose(
  s: Started,
  files: Record<string, string>,
  target = "main",
  deleted: readonly string[] = [],
) {
  const made = await call(s, { cookie: s.expert.cookie }, "POST", "/api/v1/proposals", {
    title: "Änderung",
    target,
    baseCommit: await s.workspace.resolve(target),
    changes: {
      upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
      delete: deleted,
    },
    origin: "editor",
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const { number, head } = made.body as { number: number; head: string };
  const merge = async () => {
    const merged = await call(
      s,
      { cookie: s.expert.cookie },
      "POST",
      `/api/v1/proposals/${number}/merge`,
      { expectedHead: head, expectedTargetHead: await s.workspace.resolve(target) },
    );
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    return merged.body.commit as string;
  };
  return { number, ref: `proposal/${number}`, merge };
}

export const SCENARIO = "scenario/neues-erp";
export async function scenario(s: Started) {
  const made = await call(s, { cookie: s.expert.cookie }, "POST", "/api/v1/scenarios", {
    name: "neues-erp",
    from: "main",
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
}
/** The scenario as a proposal for `main`. */
export async function proposeScenario(s: Started) {
  const made = await call(
    s,
    { cookie: s.expert.cookie },
    "POST",
    "/api/v1/scenarios/neues-erp/proposals",
    { title: "Go-live", expectedHead: await s.workspace.resolve(SCENARIO) },
  );
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return made.body as { number: number; head: string; ref: string };
}
/** The scenario merged into `main` through its proposal. */
export async function goLive(s: Started) {
  const { number } = await proposeScenario(s);
  await mergeAsItIs(s, number);
}
/** Merges a proposal at the heads as they are now. */
export async function mergeAsItIs(s: Started, number: number) {
  const merged = await call(
    s,
    { cookie: s.expert.cookie },
    "POST",
    `/api/v1/proposals/${number}/merge`,
    {
      expectedHead: await s.workspace.resolve(`proposal/${number}`),
      expectedTargetHead: await s.workspace.resolve("main"),
    },
  );
  expect(merged.status, JSON.stringify(merged.body)).toBe(200);
}

export async function textAt(s: Started, ref = "main", who: Person = s.kai, key = DOCUMENT) {
  const { status, body } = await call(
    s,
    { cookie: who.cookie },
    "GET",
    `${refUrl(ref)}/documents/${key}`,
  );
  expect(status, JSON.stringify(body)).toBe(200);
  return DocumentTextResponse.parse(body);
}
/** The changes as short texts: `Bestellen: system ERP -> Neues ERP`. */
export async function mark(s: Started, ref = "main", key = DOCUMENT): Promise<string[]> {
  const { standing } = await textAt(s, ref, s.expert, key);
  const list = (names: readonly { name?: string | undefined }[]) =>
    names.map(({ name }) => name ?? "yes").join(", ") || "none";
  return standing.changes.flatMap(({ parts }) =>
    parts.flatMap(({ name, state, facts }) =>
      state === "changed"
        ? facts.map((one) => `${name}: ${one.fact} ${list(one.before)} -> ${list(one.after)}`)
        : [`${name}: ${state}`],
    ),
  );
}
/** Every text's state at `ref`: `approved`, `taken-over*` with the mark. */
export async function states(s: Started, ref = "main"): Promise<Record<string, string>> {
  const { status, body } = await call(
    s,
    { cookie: s.expert.cookie },
    "GET",
    `${refUrl(ref)}/documents/states`,
  );
  expect(status, JSON.stringify(body)).toBe(200);
  return Object.fromEntries(
    DocumentStatesResponse.parse(body).documents.map(({ document, state, changed }) => [
      document,
      `${state}${changed ? "*" : ""}`,
    ]),
  );
}
export const post = (
  s: Started,
  headers: Record<string, string>,
  confirm: string,
  ref = "main",
  key = DOCUMENT,
) => call(s, headers, "POST", `${refUrl(ref)}/documents/${key}/confirmation`, { confirm });
/** „Gilt weiterhin“ by `who`, as their page offers it. */
export async function confirm(s: Started, who: Person = s.kai, ref = "main", key = DOCUMENT) {
  const { standing } = await textAt(s, ref, who, key);
  expect(standing.confirm).not.toBeNull();
  const { status, body } = await post(
    s,
    { cookie: who.cookie },
    standing.confirm as string,
    ref,
    key,
  );
  expect(status, JSON.stringify(body)).toBe(200);
  return ConfirmDocumentResponse.parse(body);
}
export async function originsAt(s: Started, ref = "main", key: string = DOCUMENT) {
  const { status, body } = await call(
    s,
    { cookie: s.expert.cookie },
    "GET",
    `${refUrl(ref)}/documents/${key}/changes`,
  );
  expect(status, JSON.stringify(body)).toBe(200);
  return DocumentChangeOriginsResponse.parse(body).origins;
}
