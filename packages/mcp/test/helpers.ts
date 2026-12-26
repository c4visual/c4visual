import { readdirSync, readFileSync, statSync } from "node:fs";
import { type CompileResult, compile } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import {
  createMcpServer,
  type McpAccessRequest,
  type McpCommentRequest,
  type McpCommentResult,
  type McpCompiled,
  type McpContext,
  type McpFile,
  type McpOverlayRefused,
  type McpProposal,
  type McpProposalsQuery,
  type McpProposeRequest,
  type McpProposeResult,
  type McpRef,
} from "@c4visual/mcp";
import { type ElementKey, type FileSet, isDocumentPath } from "@c4visual/model";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect } from "vitest";

/** `examples/muster-fertigung`, the golden fixture (root CLAUDE.md). */
const EXAMPLE = new URL("../../../examples/muster-fertigung/", import.meta.url);

/** Every file of the example workspace (c4visual.json included), as POSIX paths in path order. */
export function readExample(): FileSet {
  const paths = readdirSync(EXAMPLE, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => statSync(new URL(name, EXAMPLE)).isFile())
    .sort();
  return new Map(paths.map((path) => [path, readFileSync(new URL(path, EXAMPLE), "utf8")]));
}

export const EXAMPLE_FILES = readExample();

/**
 * The workspace files of the example (what a host lists): `c4visual.json`, `*.c4v`, `*.bpmn` and the
 * `.md` texts of documents.
 */
export const WORKSPACE_FILES: FileSet = new Map(
  [...EXAMPLE_FILES].filter(
    ([path]) =>
      path === "c4visual.json" ||
      path.endsWith(".c4v") ||
      path.endsWith(".bpmn") ||
      isDocumentPath(path),
  ),
);

/** A text of a document that is there and cannot be read. */
export type Unreadable = Required<Pick<McpFile, "unreadable">>;

/** UTF-8 bytes, as a Node host measures them. */
export function bytesOf(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/** Compiled once per test file: the example is the `main` ref. */
let example: Promise<CompileResult> | undefined;
export function compiledExample(): Promise<CompileResult> {
  example ??= compile(EXAMPLE_FILES);
  return example;
}

const compiledModels = new WeakMap<FileSet, Promise<CompileResult>>();

/** `files` compiled once per test file (the `model` option of `exampleContext`). */
export function compiledModel(files: FileSet): Promise<CompileResult> {
  let result = compiledModels.get(files);
  if (result === undefined) {
    result = compile(files);
    compiledModels.set(files, result);
  }
  return result;
}

export const MAIN_COMMIT = "4f2a9c1e4f2a9c1e4f2a9c1e4f2a9c1e4f2a9c1e";

export const REFS: readonly McpRef[] = [
  { name: "main", kind: "main", commit: MAIN_COMMIT, committedAt: "2026-11-01T10:00:00Z" },
  { name: "scenario/erp-2027", kind: "scenario", commit: "9c1e".repeat(10) },
];

/** A test double of the host: the example as `main`, every call recorded. */
export interface TestContext extends McpContext {
  readonly requests: McpAccessRequest[];
  /**
   * Every read of model data, in call order: the compiled refs, `overlay:<ref>`,
   * `files:<ref>` (listFiles) and `file:<ref>:<path>` (readFile).
   */
  readonly compiledRefs: string[];
  readonly errors: unknown[];
  /** Every `propose` call (only with the `propose` option). */
  readonly proposals: McpProposeRequest[];
  /** Every `listProposals` query (only with the `proposalStore` option). */
  readonly proposalQueries: McpProposalsQuery[];
  /** Every `getProposal` number (only with the `proposalStore` option). */
  readonly proposalReads: number[];
  /** Every `commentOnProposal` request (only with the `comment` option). */
  readonly comments: McpCommentRequest[];
}

/** The proposal a test host creates: `proposal/42` on its `PROPOSAL_COMMIT`. */
export const PROPOSAL_COMMIT = "7d3e".repeat(10);

/** A host's `propose` that creates `proposal/42` for every request. */
export function createdProposal(request: McpProposeRequest): McpProposeResult {
  return {
    status: "created",
    ref: request.ref,
    commit: PROPOSAL_COMMIT,
    proposal: { number: 42, ref: "proposal/42", url: "https://c4visual.example.com/proposals/42" },
  };
}

export function exampleContext(
  options: {
    readonly locale?: Locale;
    readonly allow?: (request: McpAccessRequest) => boolean;
    readonly fail?: boolean;
    /** Makes it a host with write tools: `propose` records the request and answers this. */
    readonly propose?: (request: McpProposeRequest) => McpProposeResult;
    /**
     * Makes it a host with `comment_on_proposal`: `commentOnProposal` records the request and
     * answers this.
     */
    readonly comment?: (request: McpCommentRequest) => McpCommentResult;
    /**
     * Makes it a host with the proposal tools (`listProposals`, `getProposal` over these, newest
     * number first, pages of `limit` with the last number as cursor). The open `proposal/42` is
     * then readable as a ref too: the example's files on `PROPOSAL_COMMIT`.
     */
    readonly proposalStore?: readonly McpProposal[];
    /** `McpContext.userId`. */
    readonly userId?: string;
    /**
     * Older commits `readFile` also reads (a `propose_change` `base` behind the head): commit
     * id → that commit's workspace files.
     */
    readonly history?: Readonly<Record<string, ReadonlyMap<string, string | Unreadable>>>;
    /** Texts of documents the ref has besides the example's files. */
    readonly documents?: Readonly<Record<string, string | Unreadable>>;
    /**
     * Paths deleted from the ref between the tool's `readFile` and its compile: `readFile`
     * still finds them, `compileOverlay` no longer has them and refuses a delete of one.
     */
    readonly goneBeforeCompile?: readonly string[];
    /**
     * What `compiled` answers for a known ref instead of the example: a tiny workspace
     * for tests that read only a few names, so they compile far less. The files, overlays and
     * refs stay the example's.
     */
    readonly model?: FileSet;
    /** What `listRefs` answers instead of `REFS`. */
    readonly refs?: readonly McpRef[];
  } = {},
): TestContext {
  const requests: McpAccessRequest[] = [];
  const compiledRefs: string[] = [];
  const errors: unknown[] = [];
  const proposals: McpProposeRequest[] = [];
  const proposalQueries: McpProposalsQuery[] = [];
  const proposalReads: number[] = [];
  const comments: McpCommentRequest[] = [];
  const { propose, proposalStore, comment } = options;
  const onProposal = (ref: string) =>
    proposalStore !== undefined && (ref === "proposal/42" || ref === PROPOSAL_COMMIT);
  const known = (ref: string) => ref === "main" || ref === MAIN_COMMIT || onProposal(ref);
  const commitOf = (ref: string) => (onProposal(ref) ? PROPOSAL_COMMIT : MAIN_COMMIT);
  const head = new Map([...WORKSPACE_FILES, ...Object.entries(options.documents ?? {})]);
  const fileOf = (files: ReadonlyMap<string, string | Unreadable>, path: string) => {
    const file = files.get(path) ?? null;
    return typeof file === "string" || file === null
      ? { content: file }
      : { content: null, ...file };
  };
  return {
    locale: options.locale ?? "en",
    defaultRef: "main",
    ...(options.userId === undefined ? {} : { userId: options.userId }),
    requests,
    compiledRefs,
    errors,
    proposals,
    proposalQueries,
    proposalReads,
    comments,
    authorize(request) {
      requests.push(request);
      return options.allow?.(request) ?? true;
    },
    async listRefs() {
      return options.refs ?? REFS;
    },
    async compiled(ref): Promise<McpCompiled | undefined> {
      compiledRefs.push(ref);
      if (options.fail) throw new Error("cache down: secret detail");
      if (!known(ref)) return undefined;
      const result = await (options.model === undefined
        ? compiledExample()
        : compiledModel(options.model));
      return { ref, commit: commitOf(ref), result };
    },
    async compileOverlay(
      ref,
      files: FileSet,
      deleted = [],
    ): Promise<McpCompiled | McpOverlayRefused | undefined> {
      compiledRefs.push(`overlay:${ref}`);
      if (!known(ref)) return undefined;
      const all = new Map(EXAMPLE_FILES);
      for (const path of Object.keys(options.documents ?? {})) all.set(path, "");
      for (const path of options.goneBeforeCompile ?? []) all.delete(path);
      for (const path of deleted) {
        // As the server's host: a delete of a path the ref does not have is a refusal.
        if (!all.has(path)) return { refused: "not_found", path };
        all.delete(path);
      }
      for (const [path, content] of files) all.set(path, content);
      const result = await compile(all);
      return { ref, commit: commitOf(ref), result };
    },
    async listFiles(ref) {
      compiledRefs.push(`files:${ref}`);
      if (options.fail) throw new Error("repository down: secret detail");
      if (!known(ref)) return undefined;
      const files = [...head].map(([path, content]) => ({
        path,
        size: typeof content === "string" ? bytesOf(content) : 1,
      }));
      return { ref, commit: commitOf(ref), files };
    },
    async readFile(ref, path) {
      compiledRefs.push(`file:${ref}:${path}`);
      if (options.fail) throw new Error("repository down: secret detail");
      const older = options.history?.[ref];
      if (older !== undefined) return { ref, commit: ref, ...fileOf(older, path) };
      if (!known(ref)) return undefined;
      return { ref, commit: commitOf(ref), ...fileOf(head, path) };
    },
    ...(propose === undefined
      ? {}
      : {
          async propose(request: McpProposeRequest) {
            compiledRefs.push(`propose:${request.ref}`);
            proposals.push(request);
            return propose(request);
          },
        }),
    ...(comment === undefined
      ? {}
      : {
          async commentOnProposal(request: McpCommentRequest) {
            comments.push(request);
            if (options.fail) throw new Error("database down: secret detail");
            return comment(request);
          },
        }),
    ...(proposalStore === undefined
      ? {}
      : {
          async listProposals(query: McpProposalsQuery) {
            proposalQueries.push(query);
            if (options.fail) throw new Error("database down: secret detail");
            if (query.cursor !== undefined && !/^[1-9][0-9]*$/.test(query.cursor)) return undefined;
            const before =
              query.cursor === undefined ? Number.POSITIVE_INFINITY : Number(query.cursor);
            const matching = proposalStore
              .map((entry) => entry.proposal)
              .filter(
                (proposal) =>
                  proposal.number < before &&
                  query.status.includes(proposal.status) &&
                  (query.target === undefined || proposal.target === query.target) &&
                  (query.department === undefined ||
                    (proposal.departments as readonly string[]).includes(query.department)) &&
                  (query.createdBy === undefined || proposal.createdBy.id === query.createdBy) &&
                  (query.changesRequested !== true || proposal.reviewState === "changes_requested"),
              )
              .sort((a, b) => b.number - a.number);
            const page = matching.slice(0, query.limit);
            const last = page.at(-1);
            return {
              proposals: page.map((proposal) => ({ ...proposal, unread: proposal.number === 42 })),
              ...(matching.length > query.limit && last ? { nextCursor: String(last.number) } : {}),
            };
          },
          async getProposal(number: number) {
            proposalReads.push(number);
            return proposalStore.find((entry) => entry.proposal.number === number);
          },
        }),
    onError(error) {
      errors.push(error);
    },
  };
}

const ANNA = { id: "u-anna", displayName: "Anna Huber" };
const JONAS = { id: "u-jonas", displayName: "Jonas Weber" };

/** A host's `commentOnProposal` that adds every comment as Anna's `c4`. */
export function addedComment(request: McpCommentRequest): McpCommentResult {
  return {
    status: "commented",
    comment: {
      id: "c4",
      proposal: request.proposal,
      author: ANNA,
      body: request.body,
      ...(request.element === undefined ? {} : { elementKey: request.element as ElementKey }),
      requestsChanges: false,
      createdAt: "2026-11-06T11:02:00.000Z",
      editedAt: null,
      deletedAt: null,
    },
  };
}

/** The fake host's proposals: 42 open (Anna's, with a Rückfrage), 41 merged, 40 withdrawn. */
export const PROPOSAL_STORE: readonly McpProposal[] = [
  {
    proposal: {
      number: 42,
      ref: "proposal/42",
      title: "Einkauf nutzt das Lieferantenportal",
      status: "open",
      origin: "mcp",
      target: "main",
      departments: ["org:einkauf"],
      touchesCatalog: false,
      createdBy: ANNA,
      createdAt: "2026-11-06T09:12:00.000Z",
      updatedAt: "2026-11-06T10:30:00.000Z",
      head: PROPOSAL_COMMIT,
      base: MAIN_COMMIT,
      stale: false,
      commentCount: 2,
      reviewState: "changes_requested",
      description: "Aus dem Interview mit dem Einkauf.",
      events: [
        { type: "created", at: "2026-11-06T09:12:00.000Z", by: ANNA, commit: PROPOSAL_COMMIT },
        {
          type: "commented",
          at: "2026-11-06T10:30:00.000Z",
          by: JONAS,
          comment: "c1",
          requestsChanges: true,
        },
      ],
    },
    comments: [
      {
        id: "c1",
        proposal: 42,
        author: JONAS,
        body: "Welche Daten fließen ins Portal?",
        elementKey: "org:einkauf",
        requestsChanges: true,
        createdAt: "2026-11-06T10:30:00.000Z",
        editedAt: null,
        deletedAt: null,
      },
      {
        id: "c2",
        proposal: 42,
        author: JONAS,
        body: "",
        requestsChanges: false,
        createdAt: "2026-11-06T10:31:00.000Z",
        editedAt: null,
        deletedAt: "2026-11-06T10:32:00.000Z",
      },
      {
        id: "c3",
        proposal: 42,
        author: ANNA,
        body: "Die Bestellungen.",
        requestsChanges: false,
        createdAt: "2026-11-06T10:40:00.000Z",
        editedAt: "2026-11-06T10:41:00.000Z",
        deletedAt: null,
      },
    ],
    files: [
      { path: "departments/einkauf/einkauf.c4v", change: "updated" },
      { path: "departments/einkauf/lieferantenportal.c4v", change: "created" },
    ],
  },
  {
    proposal: {
      number: 41,
      ref: "proposal/41",
      title: "ERP-Kategorie korrigiert",
      status: "merged",
      origin: "editor",
      target: "main",
      departments: [],
      touchesCatalog: true,
      createdBy: JONAS,
      createdAt: "2026-11-05T08:00:00.000Z",
      updatedAt: "2026-11-05T09:00:00.000Z",
      head: "41".repeat(20),
      base: MAIN_COMMIT,
      stale: true,
      commentCount: 0,
      description: "",
      events: [
        { type: "created", at: "2026-11-05T08:00:00.000Z", by: JONAS, commit: "41".repeat(20) },
        { type: "merged", at: "2026-11-05T09:00:00.000Z", by: JONAS, commit: "4e".repeat(20) },
      ],
    },
    comments: [],
    files: [{ path: "catalog/systems.c4v", change: "updated" }],
  },
  {
    proposal: {
      number: 40,
      ref: "proposal/40",
      title: "Szenario: neues MES",
      status: "withdrawn",
      origin: "upload",
      target: "scenario/erp-2027",
      departments: ["org:einkauf", "org:produktion"],
      touchesCatalog: false,
      createdBy: { id: "u-anna", displayName: null },
      createdAt: "2026-11-04T08:00:00.000Z",
      updatedAt: "2026-11-04T09:00:00.000Z",
      head: "40".repeat(20),
      base: "9c1e".repeat(10),
      stale: false,
      commentCount: 0,
      description: "",
      events: [
        { type: "created", at: "2026-11-04T08:00:00.000Z", by: ANNA, commit: "40".repeat(20) },
        { type: "withdrawn", at: "2026-11-04T09:00:00.000Z", by: ANNA },
      ],
    },
    comments: [],
    files: [],
  },
];

/** The outcome of a tool call: the parsed JSON text, the structured content and the error flag. */
export interface ToolOutcome {
  // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON answers.
  readonly json: any;
  readonly text: string;
  /** `structuredContent`: equal to `json` for an answer, absent for an error. */
  readonly structured: Record<string, unknown> | undefined;
  readonly isError: boolean;
}

/**
 * A client connected to `createMcpServer(ctx)` over the SDK's in-memory transport. It lists the
 * tools first, so the SDK client checks every answer's `structuredContent` against the listed
 * output schema (JSON Schema, AJV) on top of the server's zod check; `call` checks that the text
 * and the structured content agree.
 */
export async function connect(ctx: McpContext = exampleContext()) {
  const server = createMcpServer(ctx);
  const client = new Client({ name: "c4visual-test", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  await client.listTools();
  return {
    client,
    async call(name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome> {
      const result = await client.callTool({ name, arguments: args });
      const content = result.content as readonly { type: string; text?: string }[];
      const text = content.map((item) => item.text ?? "").join("");
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
      const isError = result.isError === true;
      const structured = result.structuredContent as Record<string, unknown> | undefined;
      if (isError) expect(structured, text).toBeUndefined();
      else expect(structured).toStrictEqual(json);
      return { json, text, structured, isError };
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}
