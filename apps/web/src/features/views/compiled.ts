/**
 * The compiled company model of a ref, from the server (TanStack Query): what every view page
 * derives from. The model and the diagnostics are read for the same commit: the diagnostics by
 * the model's commit id, whose URL never changes.
 */
import { type BpmnCoverage, ROUTES } from "@c4visual/api-contract";
import { type BpmnDocument, parseBpmn } from "@c4visual/bpmn";
import type {
  CompanyModel,
  Diagnostic,
  DocumentList,
  FileSet,
  StepSequences,
} from "@c4visual/model";
import { keepPreviousData, queryOptions, useQuery } from "@tanstack/react-query";
import { ApiRequestError, callApi, refQueryKey, useRefs } from "../../lib/api";

/** One compiled commit: the server's compile result without its stats. */
export interface Compiled {
  readonly commit: string;
  readonly model: CompanyModel;
  /** Sorted as the engine sorts them (`compareDiagnostics`). */
  readonly diagnostics: readonly Diagnostic[];
  readonly stepSequences: StepSequences;
  readonly bpmnCoverage: readonly BpmnCoverage[];
}

/**
 * The compiled model at `ref` (a ref name or commit id). Refs move, so it goes stale; keyed under
 * `refQueryKey(ref)`, so a commit to the ref (an upload) refetches it.
 */
export function compiledQuery(ref: string) {
  return queryOptions({
    queryKey: [...refQueryKey(ref), "compiled"],
    queryFn: async ({ signal }): Promise<Compiled> => {
      const answer = await callApi(ROUTES.model, { params: { ref }, signal });
      const { diagnostics } = await callApi(ROUTES.diagnostics, {
        params: { ref: answer.commit },
        query: {},
        signal,
      });
      return {
        commit: answer.commit,
        model: answer.model,
        diagnostics,
        stepSequences: answer.stepSequences,
        bpmnCoverage: answer.bpmnCoverage,
      };
    },
    staleTime: 30_000,
  });
}

export function useCompiled(ref: string) {
  return useQuery(compiledQuery(ref));
}

/**
 * Presentation only: a model-confirmed missing non-main version in a known nonempty install.
 * Observe the existing model cache without fetching or compiling; empty installs keep their
 * bootstrap/demo actions even when reached through a non-main URL.
 */
export function useMissingNonMainRef(ref: string): boolean {
  const refs = useRefs();
  const model = useQuery({ ...compiledQuery(ref), enabled: false });
  return (
    ref !== "main" &&
    refs.isSuccess &&
    refs.data.refs.length > 0 &&
    model.error instanceof ApiRequestError &&
    model.error.code === "ref_not_found"
  );
}

/** One workspace file (a BPMN diagram) at a commit: immutable, so never stale. */
export function workspaceFileQuery(commit: string, path: string) {
  return queryOptions({
    queryKey: ["file", commit, path],
    queryFn: async ({ signal }) =>
      (await callApi(ROUTES.file, { params: { ref: commit, path }, signal })).content,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * A `.bpmn` of a commit, parsed with `parseBpmn` (`["file", commit, path, "bpmn-document"]`): one
 * cache entry per drawing for the review's diagram changes and the roles note's lane names.
 */
export function bpmnDocumentQuery(commit: string, path: string) {
  return queryOptions({
    queryKey: ["file", commit, path, "bpmn-document"],
    queryFn: async ({ client }): Promise<BpmnDocument> => {
      const xml = await client.fetchQuery(workspaceFileQuery(commit, path));
      const result = await parseBpmn(xml ?? "");
      if (!result.ok) throw new Error(result.error.message);
      return result.document;
    },
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** A commit's workspace as a working copy starts from it. */
export interface CommitWorkspace {
  readonly files: FileSet;
  /** The documents with their content ids, without their texts; absent from an older server. */
  readonly documents?: DocumentList | undefined;
}

/** The workspace at a commit (`GET …/workspace` by commit id): immutable, never stale. */
export function commitWorkspaceQuery(commit: string) {
  return queryOptions({
    queryKey: ["workspace", commit],
    queryFn: async ({ signal }): Promise<CommitWorkspace> => {
      const answer = await callApi(ROUTES.workspace, { params: { ref: commit }, signal });
      return {
        files: new Map(answer.files.map(({ path, content }) => [path, content])),
        documents: answer.documents,
      };
    },
    staleTime: Number.POSITIVE_INFINITY,
  });
}

function filesOf(workspace: CommitWorkspace): FileSet {
  return workspace.files;
}

/** Every workspace file at a commit, from {@link commitWorkspaceQuery}'s one request. */
export function commitFilesQuery(commit: string) {
  return queryOptions({ ...commitWorkspaceQuery(commit), select: filesOf });
}

/**
 * The file's text; idle while `commit` or `path` is unknown. `keepPrevious`: while a new commit's
 * text loads, the last one stays (a view that is keyed by its file, so a status change's commit
 * does not unmount a presented diagram, #427).
 */
export function useWorkspaceFile(
  commit: string | undefined,
  path: string | undefined,
  options: { readonly keepPrevious?: boolean } = {},
) {
  return useQuery({
    ...workspaceFileQuery(commit ?? "", path ?? ""),
    enabled: commit !== undefined && path !== undefined,
    ...(options.keepPrevious === true ? { placeholderData: keepPreviousData } : {}),
  });
}
