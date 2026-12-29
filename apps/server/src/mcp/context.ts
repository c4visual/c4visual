import {
  type CompareResponse,
  type CompileErrorsDetails,
  type InvalidChangesDetails,
  OrgKeySchema,
  type ProposalsQuery,
  RefOrCommit,
  WritableRef,
} from "@c4visual/api-contract";
import { isLocale, type Locale } from "@c4visual/i18n";
import {
  changeProblemText,
  type McpAccessRequest,
  type McpCommentRefused,
  type McpCommentRequest,
  type McpCommentResult,
  type McpCompareQuery,
  type McpCompareRefused,
  type McpCompiled,
  type McpContext,
  type McpDenial,
  type McpDenialReason,
  type McpFile,
  type McpFileChange,
  type McpFileListing,
  type McpMessage,
  type McpOverlayRefused,
  type McpProcessComments,
  type McpProposal,
  type McpProposalFile,
  type McpProposalPage,
  type McpProposalsQuery,
  type McpProposeRefused,
  type McpProposeRequest,
  type McpProposeResult,
  type McpRef,
} from "@c4visual/mcp";
import { isDocumentPath } from "@c4visual/model";
import type { ChangedPath, Signature } from "@c4visual/workspace";
import type { ValueStreamReportService } from "../ai/value-stream-report.ts";
import type { AuthContext } from "../auth/grants.ts";
import {
  authorizeChange,
  type ChangeAction,
  type PrincipalSource,
  pathsOutsideDepartments,
  principalFromAuth,
  TOKEN_SCOPES,
  type Transport,
} from "../auth/permissions.ts";
import type { ProcessCommentService } from "../comments/service.ts";
import { ApiProblem } from "../errors.ts";
import { DEFAULT_LOCALE, localeFromAcceptLanguage } from "../locale.ts";
import { type CompareDependencies, compareRefModels } from "../model/compare.ts";
import type { ModelService, OverlayCompile } from "../model/model-service.ts";
import type { ProposalService } from "../proposals/proposal-service.ts";
import { type McpDocuments, mcpDocuments, refPageUrl } from "./documents.ts";
import { type McpKnowledgeDependencies, mcpKnowledge } from "./knowledge.ts";

/** German is the reference language and the fallback (ADR-0011), as in the web app. */
export const MCP_DEFAULT_LOCALE: Locale = DEFAULT_LOCALE;

/** The ref a tool call reads when it names none. */
export const MCP_DEFAULT_REF = "main";

/** The MCP endpoint's transport (ADR-0021): fixed by the endpoint, never sent by a client. */
export const MCP_TRANSPORT: Transport = "mcp";

/** The `authorizeChange` action of each MCP permission; MCP never commits (invariant 10). */
const MCP_ACTIONS: Readonly<Record<string, ChangeAction>> = { read: "read", propose: "propose" };

/**
 * The caller's MCP permissions: `authorizeChange` over the `mcp` transport (ADR-0021), the
 * same rules as every other channel. `read` (every tool, on every ref) needs the viewer role;
 * `validate_dsl`'s overlay paths must be safe workspace paths. `propose` needs keyuser and
 * up, with every path inside the caller's department scope, onto `main` or a scenario. A
 * `propose` onto an open proposal (`request.proposal`) names no ref: the department scope
 * is checked here, the proposal's target, author and scope by `ProposalService.append`.
 * `comment` (`comment_on_proposal`) follows ADR-0023's permission table: every role that
 * reads proposals comments (`read`), with the token scope `propose` (ADR-0024; a session has every
 * scope); `ProposalService.addComment` checks the proposal (readable, open, the anchor). Users
 * without a role (and without a grant over `mcp`) and unknown permissions are denied.
 */
export function authorizeMcp(auth: PrincipalSource, request: McpAccessRequest): boolean {
  const principal = principalFromAuth(auth, MCP_TRANSPORT);
  if (request.permission === "comment") {
    return (
      principal.scopes.includes("propose") &&
      authorizeChange(principal, { action: "read", paths: [], transport: MCP_TRANSPORT }).allowed
    );
  }
  const action = Object.hasOwn(MCP_ACTIONS, request.permission)
    ? MCP_ACTIONS[request.permission]
    : undefined;
  if (action === undefined) return false;
  return authorizeChange(principal, {
    action,
    target: request.ref,
    paths: request.paths ?? [],
    transport: MCP_TRANSPORT,
  }).allowed;
}

/**
 * Why {@link authorizeMcp} denied `request`, for the answer to the caller only (#760): asked after a "no", it decides nothing.
 * The missing token scope comes first; then what `authorizeChange` would still say with every scope, since a new token would
 * not help a viewer. `false` when none of the three is the reason (an unsafe path, a ref that takes no proposals).
 */
export function whyDeniedMcp(auth: PrincipalSource, request: McpAccessRequest): McpDenial | false {
  if (request.permission !== "propose" && request.permission !== "comment") return false;
  const principal = principalFromAuth(auth, MCP_TRANSPORT);
  const reasons: McpDenialReason[] = principal.scopes.includes("propose") ? [] : ["token"];
  // A comment asks for no more than reading (ADR-0023), which every role may.
  if (request.permission === "comment") return reasons.length > 0 && { reasons };
  const paths = request.paths ?? [];
  const verdict = authorizeChange(
    { ...principal, scopes: TOKEN_SCOPES },
    { action: "propose", target: request.ref, paths, transport: MCP_TRANSPORT },
  );
  const reason = verdict.allowed ? undefined : verdict.reason;
  if (reason === "role") reasons.push("role");
  if (reason !== "department") return reasons.length > 0 && { reasons };
  const transport = { transport: MCP_TRANSPORT };
  const outside = [...new Set(pathsOutsideDepartments(paths, principal.departments, transport))];
  return { reasons: [...reasons, "department"], outside };
}

/**
 * The tools' language: `lang` (`?lang=en` on the endpoint URL, for clients that cannot set
 * headers), else the first supported language of `Accept-Language` by quality, else German.
 */
export function mcpLocale(lang: unknown, acceptLanguage: string | undefined): Locale {
  if (typeof lang === "string" && isLocale(lang)) return lang;
  return localeFromAcceptLanguage(acceptLanguage, MCP_DEFAULT_LOCALE);
}

/** The origin of every change the MCP endpoint takes (ADR-0021): set here, never by a client. */
export const MCP_ORIGIN = "mcp";

/**
 * Where a person reviews proposal `number` in the web app: the review page under the proposal's
 * target, `<C4V_PUBLIC_URL>/r/<target>/review/proposals/<number>` (the ref URL-encoded, as the
 * web app's router does: `scenario%2Ferp-2027`).
 */
export function proposalReviewUrl(publicUrl: string, target: string, number: number): string {
  return `${refPageUrl(publicUrl, target)}/review/proposals/${number}`;
}

/** Turns `ApiProblem` `invalid_changes` reasons into the refusal codes of `propose_change`. */
const INVALID_CHANGES_CODES: Readonly<
  Partial<Record<InvalidChangesDetails["reason"], McpProposeRefused["code"]>>
> = {
  "base-not-on-target": "ref_changed",
  "no-changes": "no_changes",
  "unsafe-path": "invalid_path",
  "not-workspace-file": "invalid_path",
  "duplicate-path": "invalid_path",
  "missing-delete": "not_found",
  "not-unicode": "invalid_content",
  "document-too-large": "too_large",
};

function refused(
  code: McpProposeRefused["code"],
  text: McpMessage,
  introduced?: McpProposeRefused["introduced"],
): McpProposeRefused {
  return { status: "refused", code, text, ...(introduced === undefined ? {} : { introduced }) };
}

/**
 * The `propose_change` refusal of a `ProposalService.create` or `append` error (the ADR-0021
 * checks; for an append also the proposal's state and compare-and-swap), or `undefined` for
 * anything else (the tool then answers `internal_error`, logged). Texts are keys of
 * `ui:mcp.errors`, which the tool renders in the caller's language; never the problem's
 * English `message`.
 */
export function proposeRefusal(error: unknown, target: string): McpProposeRefused | undefined {
  if (!(error instanceof ApiProblem)) return undefined;
  switch (error.code) {
    case "proposal_not_found":
      return refused("not_found", { key: "proposalGone" });
    case "proposal_not_open":
      return refused("proposal_closed", { key: "proposalNotOpen" });
    case "proposal_changed":
      return refused("ref_changed", { key: "proposalMoved" });
    case "proposal_head_missing":
      return refused("not_found", { key: "proposalCommitsMissing" });
    case "forbidden": {
      const reason = (error.details as { reason?: unknown } | undefined)?.reason;
      if (reason === "department") return refused("forbidden", { key: "outsideScopeDepartment" });
      // The role may propose, or the tool had refused: it is somebody else's proposal, or one of an interview.
      if (reason === "role") return refused("forbidden", { key: "outsideScopeProposal" });
      return refused(
        "forbidden",
        typeof reason === "string"
          ? { key: "outsideScopeReason", params: { reason } }
          : { key: "outsideScope" },
      );
    }
    case "ref_not_found":
      return refused("unknown_ref", { key: "notTargetBranch", params: { ref: target } });
    case "payload_too_large":
      return refused("too_large", changeProblemText(error) ?? { key: "changeTooLarge.other" });
    case "compile_errors": {
      const { introduced } = error.details as CompileErrorsDetails;
      return refused(
        "compile_errors",
        { key: "compileErrors", count: introduced.length },
        introduced,
      );
    }
    case "invalid_changes": {
      const details = error.details as InvalidChangesDetails | undefined;
      const code = details === undefined ? undefined : INVALID_CHANGES_CODES[details.reason];
      const text = changeProblemText(error);
      if (code === undefined || text === undefined) return undefined;
      return refused(code, text);
    }
    default:
      return undefined;
  }
}

/**
 * The path of an `ApiProblem` `invalid_changes` `missing-delete` (`ModelService.compileOverlay`:
 * a deleted path the base does not have), or `undefined` for any other error.
 */
function missingDelete(error: unknown): string | undefined {
  if (!(error instanceof ApiProblem) || error.code !== "invalid_changes") return undefined;
  const details = error.details as InvalidChangesDetails | undefined;
  return details?.reason === "missing-delete" ? details.path : undefined;
}

/**
 * The `comment_on_proposal` refusal of a `ProposalService.addComment` error, or `undefined`
 * for anything else (the tool then answers `internal_error`, logged). An unknown proposal answers
 * `not_found`; `forbidden` (scope, grant) answers `forbidden` with `forbiddenProposal`, as the
 * runner's denied call does; texts are keys of `ui:mcp.errors`.
 */
export function commentRefusal(
  error: unknown,
  request: McpCommentRequest,
): McpCommentRefused | undefined {
  if (!(error instanceof ApiProblem)) return undefined;
  const number = request.proposal;
  const refusal = (code: McpCommentRefused["code"], text: McpMessage): McpCommentRefused => ({
    status: "refused",
    code,
    text,
  });
  switch (error.code) {
    case "proposal_not_found":
      return refusal("not_found", { key: "proposalNotFound", params: { number } });
    case "proposal_not_open":
      return refusal("proposal_closed", { key: "commentProposalClosed", params: { number } });
    case "element_not_found":
      return request.element === undefined
        ? undefined
        : refusal("not_found", {
            key: "commentElementNotChanged",
            params: { number, element: request.element },
          });
    case "proposal_changed":
      return refusal("ref_changed", { key: "commentProposalMoved", params: { number } });
    case "forbidden": {
      const isToken = (error.details as { reason?: unknown } | undefined)?.reason === "token-scope";
      return refusal("forbidden", {
        key: "forbiddenProposal",
        params: { tool: "comment_on_proposal", number },
        ...(isToken ? { because: [{ key: "denied.token" as const }] } : {}),
      });
    }
    default:
      return undefined;
  }
}

/** How `get_proposal` names a file change (`McpFileChange`, as `propose_change` does). */
const FILE_CHANGES: Readonly<Record<ChangedPath["status"], McpFileChange>> = {
  A: "created",
  M: "updated",
  D: "deleted",
};

/**
 * What the proposal tools need of the server: the one proposal writer (`propose_change` creates
 * and appends, `list_proposals` and `get_proposal` read, `comment_on_proposal` comments) and the
 * commit author.
 */
export interface McpProposals {
  readonly service: Pick<
    ProposalService,
    "create" | "append" | "list" | "read" | "comments" | "changedFiles" | "addComment"
  >;
  /** The commit author of the caller's proposal (`authorOf` the user). */
  readonly author: (userId: string) => Promise<Signature>;
  /** `C4V_PUBLIC_URL`, for the review URL of a created proposal. */
  readonly publicUrl: string;
}

export interface ServerMcpContextOptions {
  /** The caller, as access control resolved it (session or API token). */
  readonly auth: AuthContext;
  readonly models: ModelService;
  readonly locale: Locale;
  /** Unexpected tool errors (their message never reaches the client). */
  readonly onError: (error: unknown, tool: string) => void;
  /**
   * Proposals for `propose_change`, `list_proposals`, `get_proposal` and `comment_on_proposal`;
   * absent: no `propose`, `listProposals`, `getProposal` or `commentOnProposal`, so those tools
   * are not listed.
   */
  readonly proposals?: McpProposals | undefined;
  /**
   * The compare route's dependencies, for `compare_refs`; absent: no `compareRefs`, so
   * the tool is not listed.
   */
  readonly compare?: CompareDependencies | undefined;
  /**
   * The comments on processes (ADR-0044), for `list_process_comments`; absent: no
   * `listProcessComments`, so the tool is not listed.
   */
  readonly processComments?: ProcessCommentService | undefined;
  /**
   * The value stream reports (ADR-0045), for `get_value_stream_report`; absent: no
   * `valueStreamReport`, so the tool is not listed.
   */
  readonly reports?: Pick<ValueStreamReportService, "latest" | "report"> | undefined;
  /**
   * The records about documents and the addresses of their pages ({@link mcpDocuments}); absent: the
   * tools answer the state `unknown`.
   */
  readonly documents?: McpDocuments | undefined;
  /** Documentation from outside and data dictionaries (ADR-0053); absent: the knowledge tools are not listed. */
  readonly knowledge?: McpKnowledgeDependencies | undefined;
}

/** `ApiProblem`s that mean "no proposal you may read": the tools answer `not_found`. */
const UNREADABLE = new Set(["proposal_not_found", "forbidden"]);

/**
 * The `ProposalsQuery` of a `list_proposals` query, or `undefined` when a filter can match nothing
 * (a target that is no branch a proposal can target, a department that is no org key).
 */
export function proposalsQueryOf(query: McpProposalsQuery): ProposalsQuery | undefined {
  const target = query.target === undefined ? undefined : WritableRef.safeParse(query.target);
  const department =
    query.department === undefined ? undefined : OrgKeySchema.safeParse(query.department);
  if (target?.success === false || department?.success === false) return undefined;
  return {
    status: [...query.status],
    ...(target === undefined ? {} : { target: [target.data] }),
    ...(department === undefined ? {} : { department: [department.data] }),
    ...(query.createdBy === undefined ? {} : { createdBy: query.createdBy }),
    ...(query.changesRequested === true ? { reviewState: ["changes_requested" as const] } : {}),
    ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    limit: query.limit,
  };
}

/**
 * The `McpContext` of one MCP request (`packages/mcp`): the caller's permissions
 * ({@link authorizeMcp}) and the compiled models of `ModelService`, so MCP shares the compile
 * cache and the ref rules with the REST API. Refs are managed ref names or commit ids.
 * `listFiles` lists the workspace files of the resolved commit's tree, the files the model is
 * compiled from, and the texts of documents, with their blob sizes (`ModelService.listFiles`: one
 * `ls-tree -l`, no blob read); `readFile` reads one of them (`ModelService.readFile`: that one blob)
 * and says why the text of a document cannot be read.
 * `propose` (`propose_change`) creates the proposal through `ProposalService.create` over the
 * `mcp` transport with origin `mcp`: the caller's principal (with its token id, for the audit),
 * the caller as author, the checks and the gate of the one write path (ADR-0021); never a write
 * to the target (invariant 10). With `request.proposal` it adds the change to that open
 * proposal through `ProposalService.append` instead, with the client's `base` (else the tool's
 * `baseCommit`) as the expected head (compare-and-swap) and the title (and description) as
 * the commit message; the service checks that the caller is its author or a reviewer (an
 * interview proposal: a reviewer only, ADR-0017) and the scope on what the proposal
 * changes.
 * `listProposals` and `getProposal` (`list_proposals`, `get_proposal`) read through
 * `ProposalService.list`, `read` (which marks the proposal read for the caller), `comments` and
 * `changedFiles`, with the caller as reader over `mcp`; `userId` is the caller's.
 * `commentOnProposal` (`comment_on_proposal`) adds the caller's comment through
 * `ProposalService.addComment` over `mcp` (the author's comment resets an open Rückfrage,
 * ADR-0023); its refusals are {@link commentRefusal}'s.
 * `compareRefs` (`compare_refs`) answers exactly `GET /api/v1/compare`'s comparison
 * ({@link compareMcpRefs}).
 * `listProcessComments` (`list_process_comments`, ADR-0044) answers what
 * `GET /api/v1/process-comments` answers the caller, with each comment's reply count instead
 * of its replies.
 */
export function serverMcpContext(options: ServerMcpContextOptions): McpContext {
  const { auth, models, proposals, compare, processComments } = options;
  const reader = () => ({
    principal: principalFromAuth(auth, MCP_TRANSPORT),
    transport: MCP_TRANSPORT,
  });
  // The files a proposal changes; none when its head commit is gone (a partial restore):
  // the thread stays readable.
  const changedFiles = async (number: number): Promise<McpProposalFile[]> => {
    if (proposals === undefined) return [];
    try {
      const files = await proposals.service.changedFiles(number, reader());
      return files.map(({ path, status }) => ({ path, change: FILE_CHANGES[status] }));
    } catch (error) {
      if (error instanceof ApiProblem && error.code === "proposal_head_missing") return [];
      throw error;
    }
  };
  const append =
    proposals === undefined
      ? undefined
      : async (request: McpProposeRequest, number: number): Promise<McpProposeResult> => {
          const principal = principalFromAuth(auth, MCP_TRANSPORT);
          // The proposal head the client read (`base`), else the one the tool checked on: a
          // server read always has a commit.
          const expectedHead = request.base ?? request.baseCommit;
          if (expectedHead === undefined) {
            return refused("ref_changed", { key: "proposalHeadUnknown" });
          }
          try {
            const appended = await proposals.service.append({
              principal,
              transport: MCP_TRANSPORT,
              author: await proposals.author(principal.userId),
              number,
              expectedHead,
              changes: request.changes,
              origin: MCP_ORIGIN,
              message:
                request.description === undefined
                  ? request.title
                  : `${request.title}\n\n${request.description}`,
            });
            return {
              status: "appended",
              ref: appended.target,
              commit: appended.head,
              proposal: {
                number: appended.number,
                ref: appended.ref,
                url: proposalReviewUrl(proposals.publicUrl, appended.target, appended.number),
              },
            };
          } catch (error) {
            const refusal = proposeRefusal(error, request.ref);
            if (refusal === undefined) throw error;
            return refusal;
          }
        };
  const propose =
    proposals === undefined || append === undefined
      ? undefined
      : async (request: McpProposeRequest): Promise<McpProposeResult> => {
          if (request.proposal !== undefined) return append(request, request.proposal);
          const principal = principalFromAuth(auth, MCP_TRANSPORT);
          const target = request.ref;
          // A server compile always has a commit; resolve the target if a request had none.
          const baseCommit = request.baseCommit ?? (await models.resolve(target));
          if (baseCommit === null) {
            return refused("unknown_ref", { key: "refMissing", params: { ref: target } });
          }
          try {
            const created = await proposals.service.create({
              principal,
              transport: MCP_TRANSPORT,
              author: await proposals.author(principal.userId),
              target,
              baseCommit,
              title: request.title,
              description: request.description,
              origin: MCP_ORIGIN,
              changes: request.changes,
            });
            return {
              status: "created",
              ref: created.target,
              commit: created.head,
              proposal: {
                number: created.number,
                ref: created.ref,
                url: proposalReviewUrl(proposals.publicUrl, created.target, created.number),
              },
            };
          } catch (error) {
            const refusal = proposeRefusal(error, target);
            if (refusal === undefined) throw error;
            return refusal;
          }
        };
  return {
    locale: options.locale,
    defaultRef: MCP_DEFAULT_REF,
    authorize: (request) => authorizeMcp(auth, request) || whyDeniedMcp(auth, request),
    async listRefs(): Promise<readonly McpRef[]> {
      const refs = await models.listRefs();
      // A snapshot's tag details as the ref switcher shows them; a note of `null` is left
      // out, as MCP answers leave out what is empty.
      return refs.map(({ name, kind, commit, committedAt, snapshot }) => ({
        name,
        kind,
        commit,
        committedAt,
        ...(snapshot === undefined
          ? {}
          : {
              snapshot: {
                createdAt: snapshot.createdAt,
                createdBy: snapshot.createdBy,
                ...(snapshot.note === null ? {} : { note: snapshot.note }),
              },
            }),
      }));
    },
    async compiled(ref): Promise<McpCompiled | undefined> {
      const compiled = await models.getCompiled(ref);
      if (compiled === null) return undefined;
      return { ref, commit: compiled.commit, result: compiled.result };
    },
    async compileOverlay(
      ref,
      files,
      deleted,
    ): Promise<McpCompiled | McpOverlayRefused | undefined> {
      const upsert = [...files].map(([path, content]) => ({ path, content }));
      // `propose_change` passes its deletes: its gate must see the errors a delete introduces.
      let overlay: OverlayCompile | null;
      try {
        overlay = await models.compileOverlay(ref, { upsert, delete: [...(deleted ?? [])] });
      } catch (error) {
        // A deleted file the tool read is gone from the ref by the compile: `not_found`.
        const missing = missingDelete(error);
        if (missing === undefined) throw error;
        return { refused: "not_found", path: missing };
      }
      if (overlay === null || overlay.baseCommit === null) return undefined;
      return { ref, commit: overlay.baseCommit, result: overlay.result };
    },
    async listFiles(ref): Promise<McpFileListing | undefined> {
      const commit = await models.resolve(ref);
      if (commit === null) return undefined;
      return { ref, commit, files: await models.listFiles(commit) };
    },
    async readFile(ref, path): Promise<McpFile | undefined> {
      const commit = await models.resolve(ref);
      if (commit === null) return undefined;
      const content = await models.readFile(commit, path);
      if (content !== null || !isDocumentPath(path)) return { ref, commit, content };
      // An unreadable text is there: only the list of documents tells it from a missing one.
      const documents = await models.readDocuments(commit);
      const unreadable = documents.find((file) => file.path === path)?.unreadable;
      if (unreadable !== "encoding" && unreadable !== "size") return { ref, commit, content };
      return { ref, commit, content, unreadable };
    },
    ...(options.documents === undefined ? {} : mcpDocuments(options.documents)),
    ...(options.knowledge === undefined ? {} : mcpKnowledge(options.knowledge, reader().principal)),
    ...(propose === undefined ? {} : { propose }),
    ...(processComments === undefined
      ? {}
      : {
          async listProcessComments(): Promise<McpProcessComments> {
            const listed = await processComments.list(reader().principal, {});
            return {
              commit: listed.commit,
              comments: listed.comments.map((comment) => ({
                id: comment.id,
                process: comment.process,
                ...(comment.step === undefined ? {} : { step: comment.step }),
                kind: comment.kind,
                state: comment.state,
                body: comment.body,
                author: comment.author.displayName,
                authorId: comment.author.id,
                createdAt: comment.createdAt,
                changedSince: comment.changedSince,
                replies: comment.replies.length,
              })),
            };
          },
        }),
    ...(compare === undefined
      ? {}
      : { compareRefs: (query: McpCompareQuery) => compareMcpRefs(compare, query) }),
    ...(options.reports === undefined
      ? {}
      : {
          valueStreamReport: (
            query: { readonly valueStream: string } | { readonly report: string },
          ) => {
            const reports = options.reports as NonNullable<typeof options.reports>;
            return "report" in query
              ? reports.report(query.report)
              : reports.latest(query.valueStream);
          },
        }),
    ...(proposals === undefined
      ? {}
      : {
          userId: auth.userId,
          async listProposals(query: McpProposalsQuery): Promise<McpProposalPage | undefined> {
            const filters = proposalsQueryOf(query);
            if (filters === undefined) return { proposals: [] };
            try {
              const page = await proposals.service.list(filters, reader());
              return {
                proposals: page.proposals,
                ...(page.nextCursor === null ? {} : { nextCursor: page.nextCursor }),
              };
            } catch (error) {
              // A cursor the service did not hand out.
              if (error instanceof ApiProblem && error.code === "bad_request") return undefined;
              throw error;
            }
          },
          async getProposal(number: number): Promise<McpProposal | undefined> {
            try {
              const proposal = await proposals.service.read(number, reader());
              const [{ comments }, files] = await Promise.all([
                proposals.service.comments(number, reader()),
                changedFiles(number),
              ]);
              return { proposal, comments, files };
            } catch (error) {
              if (error instanceof ApiProblem && UNREADABLE.has(error.code)) return undefined;
              throw error;
            }
          },
          async commentOnProposal(request: McpCommentRequest): Promise<McpCommentResult> {
            try {
              const comment = await proposals.service.addComment({
                ...reader(),
                number: request.proposal,
                body: request.body,
                elementKey: request.element,
              });
              return { status: "commented", comment };
            } catch (error) {
              const refusal = commentRefusal(error, request);
              if (refusal === undefined) throw error;
              return refusal;
            }
          },
        }),
    onError: options.onError,
  };
}

/**
 * `compare_refs`: the compare route's `compareRefModels` on `query`, so the tool answers
 * the same comparison as `GET /api/v1/compare`. A side that is no ref name or commit id
 * (`RefOrCommit`, the route's query check) or does not exist (`ref_not_found`) is `unknown_ref`
 * naming it; `unrelated_histories` (`fork` without a merge base) stays that code. Any other error
 * is the tool's `internal_error`.
 */
export async function compareMcpRefs(
  deps: CompareDependencies,
  query: McpCompareQuery,
): Promise<CompareResponse | McpCompareRefused> {
  for (const ref of [query.base, query.head]) {
    if (!RefOrCommit.safeParse(ref).success) return { refused: "unknown_ref", ref };
  }
  try {
    return await compareRefModels(deps, query);
  } catch (error) {
    if (!(error instanceof ApiProblem)) throw error;
    if (error.code === "unrelated_histories") return { refused: "unrelated_histories" };
    if (error.code === "ref_not_found") {
      const { ref } = (error.details ?? {}) as { readonly ref?: unknown };
      return { refused: "unknown_ref", ref: typeof ref === "string" ? ref : query.head };
    }
    throw error;
  }
}
