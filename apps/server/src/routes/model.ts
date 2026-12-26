import { ROUTES as API, type DiagnosticsQuery } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type Diagnostic,
  departmentFindingFilter,
  type ModelElement,
} from "@c4visual/model";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ApiProblem } from "../errors.ts";
import type { CompiledRef, ModelService } from "../model/model-service.ts";
import type { ProposalService } from "../proposals/proposal-service.ts";
import { addContractRoute } from "./descriptors.ts";

export interface ModelRouteDependencies {
  readonly models: ModelService;
  /** The labels of open proposals' refs (`RefInfo.proposal`). */
  readonly proposals: Pick<ProposalService, "refLabels">;
}

/**
 * The compiled model of a ref (overview §4): refs (proposal refs with their number and title),
 * model, diagnostics, element detail, and the workspace files it was compiled from (one, or all
 * of them). Readable by every role (overview §6).
 * Per-ref answers carry their commit and an ETag of commit and engine version (the workspace route:
 * of the commit alone); `If-None-Match` gets 304.
 */
export function registerModelRoutes(app: FastifyInstance, deps: ModelRouteDependencies): void {
  const { models } = deps;

  async function compiled(ref: string): Promise<CompiledRef> {
    const found = await models.getCompiled(ref);
    if (found === null) throw new ApiProblem("ref_not_found", `No ref or commit ${ref}`);
    return found;
  }

  // Proposal refs carry the number and title of their open proposal, from the table (a branch
  // the server has not registered carries none); `listRefs` already sorts by `compareRefs`. The
  // labels come first: `refLabels` finishes a half-done merge, which deletes its branch,
  // so the listing after it no longer has the merged proposal's branch.
  addContractRoute(app, API.refs, async () => {
    const labels = await deps.proposals.refLabels();
    const refs = await models.listRefs();
    return {
      refs: refs.map((ref) => {
        const label = ref.kind === "proposal" ? labels.get(ref.name) : undefined;
        return label === undefined
          ? ref
          : { ...ref, proposal: { number: label.number, title: label.title } };
      }),
    };
  });

  addContractRoute(app, API.model, async ({ params }, request, reply) => {
    const { commit, result } = await compiled(params.ref);
    if (notModified(request, reply, etag(commit, models))) return reply;
    return {
      commit,
      model: result.model,
      stepSequences: result.stepSequences,
      bpmnCoverage: [...result.bpmnCoverage],
    };
  });

  addContractRoute(app, API.diagnostics, async ({ params, query }, request, reply) => {
    const { commit, result } = await compiled(params.ref);
    if (notModified(request, reply, etag(commit, models))) return reply;
    const diagnostics = result.diagnostics.filter(matches(query, result.model));
    return { commit, diagnostics: [...diagnostics] };
  });

  addContractRoute(app, API.element, async ({ params }, request, reply) => {
    const { commit, result } = await compiled(params.ref);
    const elements = result.model.elements as Readonly<Record<string, ModelElement | undefined>>;
    const element = Object.hasOwn(elements, params.key) ? elements[params.key] : undefined;
    if (element === undefined) {
      throw new ApiProblem("element_not_found", `No element ${params.key} at ${params.ref}`);
    }
    if (notModified(request, reply, etag(commit, models))) return reply;
    const diagnostics = result.diagnostics.filter((diagnostic) => diagnostic.target === params.key);
    return { commit, element, diagnostics };
  });

  addContractRoute(app, API.file, async ({ params }, request, reply) => {
    const commit = await models.resolve(params.ref);
    if (commit === null) throw new ApiProblem("ref_not_found", `No ref or commit ${params.ref}`);
    const content = await models.readFile(commit, params.path);
    if (content === null) {
      throw new ApiProblem("file_not_found", `No file ${params.path} at ${params.ref}`);
    }
    if (notModified(request, reply, etag(commit, models))) return reply;
    return { commit, path: params.path, content };
  });

  // The files are a pure function of the commit (no compile), so the ETag is the commit alone, and
  // a matching If-None-Match is answered before the tree is read. A missing `main` (empty
  // repository) is the empty tree, as for uploads: `commit: null`, no files, no ETag.
  addContractRoute(app, API.workspace, async ({ params }, request, reply) => {
    const commit = await models.resolve(params.ref);
    if (commit === null && params.ref === "main") {
      reply.header("cache-control", "private, no-cache");
      return { commit: null, files: [], documents: [] };
    }
    if (commit === null) throw new ApiProblem("ref_not_found", `No ref or commit ${params.ref}`);
    // `v2`: the answer has the list of documents since spec 1.6. A browser that kept an older one for
    // the same commit must not get a 304 for it.
    if (notModified(request, reply, `"${commit}.v2"`)) return reply;
    const [files, documents] = await Promise.all([
      models.readFiles(commit),
      models.readDocuments(commit),
    ]);
    return {
      commit,
      files: [...files].map(([path, content]) => ({ path, content })),
      documents: [...documents],
    };
  });
}

/**
 * The diagnostics filter (`DiagnosticsQuery`): every given filter must match, any of its values.
 * A department matches the findings it should review, the rule of Mein Bereich and
 * `list_diagnostics` (`departmentFindingFilter`).
 */
function matches(
  query: DiagnosticsQuery,
  model: CompanyModel,
): (diagnostic: Diagnostic) => boolean {
  const severities = query.severity === undefined ? undefined : new Set<string>(query.severity);
  const codes = query.code === undefined ? undefined : new Set<string>(query.code);
  const department =
    query.department === undefined ? undefined : departmentFindingFilter(model, query.department);
  return (diagnostic) => {
    if (severities !== undefined && !severities.has(diagnostic.severity)) return false;
    if (codes !== undefined && !codes.has(diagnostic.code)) return false;
    return department === undefined || department(diagnostic);
  };
}

/** Strong ETag: the answer is a pure function of the commit and the compiler (engine version). */
function etag(commit: string, models: ModelService): string {
  return `"${commit}.${models.engineVersion}"`;
}

/** Sets the ETag and validators; true (304 sent) if the client already has this version. */
export function notModified(
  request: FastifyRequest,
  reply: FastifyReply,
  tag: string,
  cacheControl = "private, no-cache",
): boolean {
  reply.header("etag", tag);
  reply.header("cache-control", cacheControl);
  const header = request.headers["if-none-match"];
  if (header === undefined) return false;
  const tags = header.split(",").map((value) => value.trim().replace(/^W\//, ""));
  if (!tags.includes(tag) && !tags.includes("*")) return false;
  reply.code(304).send();
  return true;
}
