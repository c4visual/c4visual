import { randomUUID } from "node:crypto";
import { cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  KnowledgeBatch,
  KnowledgePageInput,
  KnowledgeSource,
  KnowledgeSourceFacts,
} from "@c4visual/api-contract";
import { type GitRunResult, GitWorkspace } from "@c4visual/workspace";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, onTestFinished } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import type { KnowledgeConfig } from "../src/config.ts";
import { knowledgeStatePages, knowledgeStates } from "../src/db/schema.ts";
import { type CheckedPage, checkPage, type PageTexts } from "../src/knowledge/check-page.ts";
import { type Preparer, pageKey } from "../src/knowledge/entrance.ts";
import {
  refsFollowed,
  refsMovedOutside,
  repeatsAnswered,
  unflushed,
  writeCommits,
} from "./git-seed.ts";
import {
  removeRepository,
  restoreTables,
  sessionFor,
  snapshotTables,
  type TestServer,
  type useTestServer,
} from "./helpers.ts";

// An install with one system, and pages handed in without a container: the tests of knowledge sources (ADR-0053).

export const KNOWLEDGE_URL = "/api/v1/knowledge/sources";

/** Checks in the test's own thread, as `PageChecker` does; `slow` as a text stands for a page that takes too long. */
export const checker = {
  check: async (pages: readonly PageTexts[], slowest = Number.POSITIVE_INFINITY) => {
    const found: (CheckedPage | null)[] = [];
    for (const page of pages) {
      const checked = page.text === "slow" ? null : checkPage(page);
      found.push(checked);
      if (checked?.problem !== undefined) break;
      if (found.filter((one) => one === null).length >= slowest) break;
    }
    return found;
  },
  close: async () => {},
};

export const page = (reference: string, change: Partial<KnowledgePageInput> = {}) => ({
  reference,
  parent: null,
  position: 0,
  title: `Seite ${reference}`,
  text: `Text von ${reference}`,
  original: { kind: "web" as const, url: `https://wiki.example.com/${reference}` },
  lost: [],
  ...change,
});

export const batch = (
  pages: readonly KnowledgePageInput[],
  rest: Partial<Omit<KnowledgeBatch, "pages">> = {},
): KnowledgeBatch => ({ pages: [...pages], stays: [], unread: [], ...rest });

const FACTS = {
  kind: "wiki" as const,
  publisher: "vendor" as const,
  version: "24",
  language: "en",
  licence: "CC BY 4.0",
  rightsHolder: "Beispiel AG",
  responsible: null,
  ended: false,
};

/** What git answered about objects, for every install of the file: their first commits are the same. */
const answered = new Map<string, GitRunResult>();

/**
 * The repository of an install, opened beside its server as a push writes it. The server of {@link knowledgeWorld} asks git for its refs once and then follows
 * its own moves, so whoever moves one beside it does it through this or says so with `refsMovedOutside`.
 */
export async function besideTheServer({ repoPath }: Pick<TestServer, "repoPath">) {
  const git = unflushed();
  const workspace = await GitWorkspace.open(repoPath, {
    runner: {
      ...git,
      run: (...of) => git.run(...of).finally(() => refsMovedOutside(repoPath)),
    },
  });
  return workspace;
}

export async function knowledgeWorld(
  startServer: ReturnType<typeof useTestServer>,
  options: {
    /** The credential of a knowledge container. */ readonly container?: string;
    /** What the container may read on the internet. */
    readonly hosts?: readonly string[];
    readonly limits?: Partial<KnowledgeConfig>;
    readonly now?: () => Date;
    /** Whether the search also goes by meaning. */
    readonly meaning?: boolean;
    /** Files of the model beside the system, on `main`. */
    readonly files?: Readonly<Record<string, string>>;
    /** Starts as a copy of this one instead ({@link useArrangedWorld}). */
    readonly from?: Arranged;
  } = {},
) {
  const { from } = options;
  const MB = 1024 * 1024;
  const server = await startServer({
    config: {
      ...(from === undefined ? {} : { repoPath: await copyOf(from.repoPath) }),
      knowledge: {
        pages: 1000,
        textBytes: MB,
        pictureBytes: MB,
        allPictureBytes: MB,
        dictionaryBytes: MB,
        dictionaryColumns: 100,
        fileBytes: MB,
        files: 200,
        zip: { files: 1000, unpackedBytes: MB },
        ...options.limits,
      },
      ...(options.meaning === undefined ? {} : { searchByMeaning: options.meaning }),
      ...(options.container === undefined
        ? {}
        : {
            knowledgeContainer: { token: options.container, hosts: options.hosts ?? [] },
          }),
    },
    deps: {
      pageChecker: checker,
      gitRunner: refsFollowed(repeatsAnswered(unflushed(), answered)),
      ...(options.now ? { now: options.now } : {}),
    },
  });
  await server.app.ready();
  if (from === undefined) await firstCommit(server, options.files);
  else await restoreTables(server.client, from.tables);
  const expert = from?.expert ?? (await sessionFor(server, [{ role: "expert" }]));
  const viewer = from?.viewer ?? (await sessionFor(server, [{ role: "viewer" }]));

  type Who = { readonly cookie: string } | { readonly token: string };
  const call = async (
    who: Who,
    method: "GET" | "POST" | "PUT" | "DELETE",
    url: string,
    body?: unknown,
    headers: Readonly<Record<string, string>> = {},
  ) => {
    const answer = await server.app.inject({
      method,
      url: url.startsWith("/") ? url : `${KNOWLEDGE_URL}/${url}`,
      headers: {
        ...("cookie" in who ? { cookie: who.cookie } : { authorization: `Bearer ${who.token}` }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
    const isJson = String(answer.headers["content-type"]).startsWith("application/json");
    return { status: answer.statusCode, json: isJson ? answer.json() : undefined, raw: answer };
  };
  const token = async (userId = expert.userId) => ({
    token: (
      await createApiToken(server.db, { userId, name: "t", scopes: ["read"], expiresInDays: 1 })
    ).token,
  });
  const entrance = server.app.knowledgeEntrance;

  /** A source whose two questions are answered. */
  const source = async (
    name = "Wiki",
    element = "element:erp",
    kind: KnowledgeSourceFacts["kind"] = "wiki",
    ref = "main",
  ): Promise<KnowledgeSource> => {
    const made = await call(expert, "POST", KNOWLEDGE_URL, {
      ...FACTS,
      kind,
      name,
      element,
      ref,
    });
    if (made.status !== 201) throw new Error(JSON.stringify(made.json));
    const answered = await call(expert, "PUT", `${made.json.id}/basis`, {
      basis: "licence",
      text: "CC BY 4.0",
    });
    if (answered.status !== 200) throw new Error(JSON.stringify(answered.json));
    return (await call(expert, "PUT", `${made.json.id}/ai`, { ai: false })).json;
  };
  const by = (): Preparer => ({ kind: "person", userId: expert.userId });
  /** Opens a state, fills it with `batches` and ends it. */
  const prepare = async (id: string, batches: readonly unknown[], uploaded = false) => {
    const state = await entrance.open(id, by(), { uploaded });
    for (const [index, one] of batches.entries()) {
      const answer = await entrance.addBatch(state, index + 1, one);
      if (!("stored" in answer)) throw new Error(JSON.stringify(answer));
    }
    await entrance.end(state, "complete");
    return state;
  };
  const use = async (id: string, who: Who = expert) => {
    const { json } = await call(who, "GET", `${id}/state`);
    return call(who, "POST", `${id}/state/use`, {
      state: json.id,
      changedAt: json.changedAt,
      live: json.live,
      ...(json.answers === null ? {} : { answers: json.answers }),
    });
  };
  /** The address of the page with this reference, in the state in use or the prepared one. */
  const addressOf = async (id: string, reference: string, prepared = false): Promise<string> => {
    const [row] = await server.db
      .select({ address: knowledgeStatePages.address })
      .from(knowledgeStatePages)
      .innerJoin(knowledgeStates, eq(knowledgeStates.id, knowledgeStatePages.state))
      .where(
        and(
          eq(knowledgeStates.source, id),
          prepared
            ? inArray(knowledgeStates.status, ["filling", "complete", "stopped"])
            : eq(knowledgeStates.status, "live"),
          eq(knowledgeStatePages.key, pageKey(reference)),
        ),
      );
    if (row === undefined) throw new Error(`no page ${reference}`);
    return row.address;
  };
  const titles = async (id: string, query = "") =>
    (await call(viewer, "GET", `${id}/pages${query}`)).json.pages.map(
      ({ title }: { title: string }) => title,
    );
  return {
    server,
    expert,
    viewer,
    /** Another person who maintains sources. */
    another: () => sessionFor(server, [{ role: "expert" }]),
    call,
    token,
    entrance,
    source,
    by,
    prepare,
    use,
    addressOf,
    titles,
    FACTS,
  };
}

async function firstCommit(
  { repoPath }: TestServer,
  files: Readonly<Record<string, string>> = {},
): Promise<void> {
  await writeCommits(repoPath, [
    {
      ...{ ref: "main", parent: null, message: "x", time: 1_700_000_000 },
      files: {
        "c4visual.json": '{ "dslVersion": "0" }\n',
        "catalog/org.c4v": 'company muster "Muster" { }\n',
        "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n  module pps "PPS" { }\n}\n',
        ...files,
      },
      author: { name: "Jörg", email: "joerg@example.invalid" },
    },
  ]);
}

export type KnowledgeWorld = Awaited<ReturnType<typeof knowledgeWorld>>;

type Session = Awaited<ReturnType<typeof sessionFor>>;

/** An install as it was kept: its repository, the rows of its tables and who is signed in. */
interface Arranged {
  readonly repoPath: string;
  readonly tables: string;
  readonly expert: Session;
  readonly viewer: Session;
}

/** A copy for one test, gone after it. */
async function copyOf(repoPath: string): Promise<string> {
  const copy = join(tmpdir(), `c4v-test-repo-${randomUUID()}`);
  onTestFinished(() => removeRepository(copy));
  await cp(repoPath, copy, { recursive: true });
  return copy;
}

/**
 * Arranges an install once for the file, through the real requests, and gives each test a copy of it with what `arrange` answered (notes/tests.md, „Arranged once
 * per file"). What a search leaves in the database goes along: the compiled models and the index.
 */
export function useArrangedWorld<T>(
  startServer: ReturnType<typeof useTestServer>,
  options: Omit<NonNullable<Parameters<typeof knowledgeWorld>[1]>, "from">,
  arrange: (world: KnowledgeWorld) => Promise<T>,
): () => Promise<KnowledgeWorld & T> {
  const repoPath = join(tmpdir(), `c4v-test-repo-${randomUUID()}`);
  let kept: { readonly from: Arranged; readonly answered: T } | undefined;
  beforeAll(async () => {
    const world = await knowledgeWorld(startServer, options);
    const answered = await arrange(world);
    const { expert, viewer, server } = world;
    const tables = await snapshotTables(server.client);
    await cp(server.repoPath, repoPath, { recursive: true });
    kept = { from: { repoPath, tables, expert, viewer }, answered };
    await startServer.recycle();
  });
  afterAll(() => removeRepository(repoPath));
  return async () => {
    if (kept === undefined) throw new Error("useArrangedWorld: call it inside a test");
    const { from, answered } = kept;
    return { ...(await knowledgeWorld(startServer, { ...options, from })), ...answered };
  };
}
