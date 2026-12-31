// A server for one page whose `main` a colleague can move (#1047): it plans with the engine, as the real one does, and answers each commit with its own model.
import type { EditPreview, FileChanges } from "@c4visual/api-contract";
import {
  type AppliedOperations,
  applyOperations,
  type CompileResult,
  compile,
  type RefusedOperation,
} from "@c4visual/engine";
import { contentIdOf, diff, documentFileOf, type EditOperation } from "@c4visual/model";
import { type ApiRequest, apiErrorResponse, json, refInfo } from "./helpers";
import { proposal } from "./proposal-fixtures";

type Files = ReadonlyMap<string, string>;

export interface Sent {
  readonly kind: "commit" | "proposal";
  readonly operations: readonly EditOperation[];
}

const was = (applied: AppliedOperations, files: Files) =>
  [...applied.files.keys()].map((path) => contentIdOf(files.get(path) ?? "").slice(0, 8)).join("");

/** The texts of documents are no input of the compile, only whether they are there. */
const isText = (path: string) => path.endsWith(".md");
const sourcesOf = (files: Files) => new Map([...files].filter(([path]) => !isText(path)));
const documentsOf = (files: Files) =>
  [...files].filter(([path]) => isText(path)).map(([path, text]) => documentFileOf(path, text));

const invalidEdit = ({ index, failure }: RefusedOperation) =>
  apiErrorResponse(422, "invalid_edit", {
    index,
    reason: failure.reason,
    params: failure.params,
  });

const refusedByGate = ({ files, introduced }: EditPreview): Response | undefined => {
  const errors = introduced.filter(({ severity }) => severity === "error");
  if (errors.length > 0) return apiErrorResponse(422, "compile_errors", { introduced: errors });
  return files.length === 0
    ? apiErrorResponse(422, "invalid_changes", { reason: "no-changes" })
    : undefined;
};

/** `files` is the first commit, the one the page opens with. */
export async function twoPeople(files: Files) {
  const commits = new Map<string, { readonly files: Files; readonly result: CompileResult }>();
  let head = "";
  // The page asks for the list of refs again: it says where `main` is by then.
  const main = { ...refInfo("main", "main") };
  let made = 0;
  const add = async (next: Files) => {
    made++;
    head = String(made).padStart(40, "0");
    main.commit = head;
    commits.set(head, { files: next, result: await compile(sourcesOf(next), documentsOf(next)) });
    return head;
  };
  await add(files);
  const at = (commit: string) => {
    const found = commits.get(commit);
    if (found === undefined) throw new Error(`No commit ${commit}`);
    return found;
  };
  const plan = async (operations: readonly EditOperation[], extra?: FileChanges) => {
    const [baseCommit, base] = [head, at(head)];
    const applied = await applyOperations(sourcesOf(base.files), operations, {
      ...{ base: base.result, documents: documentsOf(base.files) },
      ...(extra === undefined ? {} : { extraChanges: { upsert: extra.upsert ?? [], delete: [] } }),
    });
    if (!applied.ok) return { refused: applied };
    const preview: EditPreview = {
      // As the server's (`commitHashOf`): with what the overwritten files held before.
      ...{ baseCommit, planHash: `${applied.planHash}-${was(applied, base.files)}` },
      ...{ parents: {}, steps: {} },
      files: [
        ...[...applied.files.keys()].map((path) => ({ path, change: "modified" as const })),
        ...applied.deleted.map((path) => ({ path, change: "deleted" as const })),
      ],
      changes: diff(base.result.model, applied.result.model, { renamedKeys: applied.renamedKeys }),
      renamedKeys: applied.renamedKeys,
      introduced: [...applied.introduced],
      resolved: [...applied.resolved],
      names: Object.fromEntries(
        Object.values(base.result.model.elements).map(({ key, name }) => [key, name]),
      ),
      summaries: [...applied.summaries],
      canSubmit:
        applied.files.size + applied.deleted.length > 0 &&
        applied.introduced.every(({ severity }) => severity !== "error"),
    };
    const after = new Map([...base.files, ...applied.files]);
    for (const path of applied.deleted) after.delete(path);
    return { preview, after };
  };
  const sent: Sent[] = [];
  const asked: string[] = [];
  let beforePreview: (() => Promise<unknown>) | undefined;
  let isModelAway = false;
  let isTextAway = false;
  let isPlanAway = false;
  let isSaveAway = false;

  const routes = async ({ method, url, body }: ApiRequest): Promise<Response | undefined> => {
    const read = /^\/api\/v1\/refs\/([^/?]+)\/(model|diagnostics)/.exec(url);
    if (method === "GET" && read !== null) {
      const commit = read[1] === "main" ? head : (read[1] ?? "");
      if (read[2] === "model") asked.push(read[1] ?? "");
      if (isModelAway && read[1] !== "main") return apiErrorResponse(503, "service_unavailable");
      const { result } = at(commit);
      return read[2] === "model"
        ? json(200, { ...result, diagnostics: undefined, commit })
        : json(200, { commit, diagnostics: result.diagnostics });
    }
    const text = /^\/api\/v1\/refs\/([^/]+)\/(documents|files)\/([^/?]+)$/.exec(url);
    if (method === "GET" && text !== null) {
      const commit = text[1] === "main" ? head : (text[1] ?? "");
      const [key, { files: there, result }] = [decodeURIComponent(text[3] ?? ""), at(commit)];
      if (isTextAway && text[1] !== "main") return apiErrorResponse(503, "service_unavailable");
      if (text[2] === "files")
        return json(200, { commit, path: key, content: there.get(key) ?? "" });
      const document = Object.values(result.model.elements).find((one) => one.key === key);
      const path = document?.kind === "document" ? (document.file ?? "") : "";
      return json(200, {
        ...{ document: key, commit, text: there.get(path) ?? null, pictures: [], approval: null },
        ...{ target: null, basis: [] },
        standing: {
          ...{ changes: [], confirmation: null, comparable: true, noKeyUser: false, confirm: null },
        },
      });
    }
    if (method !== "POST") return undefined;
    const {
      operations = [],
      extraChanges,
      planHash,
    } = body as {
      extraChanges?: FileChanges;
      operations?: EditOperation[];
      planHash?: string;
    };
    if (url.endsWith("/edits/preview")) {
      await beforePreview?.();
      if (isPlanAway) return apiErrorResponse(503, "service_unavailable");
      const { refused, preview } = await plan(operations, extraChanges);
      return refused === undefined ? json(200, preview) : invalidEdit(refused);
    }
    if (url.endsWith("/refs/main/edits")) {
      if (isSaveAway) return apiErrorResponse(503, "service_unavailable");
      if (isPlanAway) return apiErrorResponse(409, "ref_changed");
      const parent = head;
      // The real server plans before it compares the hash.
      const { refused, preview, after } = await plan(operations, extraChanges);
      if (refused !== undefined) return invalidEdit(refused);
      if (preview.planHash !== planHash) return apiErrorResponse(409, "ref_changed", { preview });
      const gate = refusedByGate(preview);
      if (gate !== undefined) return gate;
      sent.push({ kind: "commit", operations });
      return json(200, { ref: "main", commit: await add(after ?? files), parent });
    }
    if (url !== "/api/v1/proposals") return undefined;
    if (operations.length > 0) {
      const { refused, preview } = await plan(operations, extraChanges);
      const answer = refused === undefined ? refusedByGate(preview) : invalidEdit(refused);
      if (answer !== undefined) return answer;
    }
    sent.push({ kind: "proposal", operations });
    return json(201, proposal(42, { origin: "form" }));
  };
  return {
    routes,
    refs: [main],
    workspace: {
      ...{ result: at(head).result, files: sourcesOf(files), commit: head },
      documents: new Map([...files].filter(([path]) => isText(path))),
    },
    /** What was saved or sent. */
    sent,
    /** The refs and commits whose model was read. */
    asked,
    /** A colleague saves: `from` in any file becomes `to`. */
    colleague: async (from: string, to: string) => {
      const { files: before } = at(head);
      const next = new Map([...before].map(([path, text]) => [path, text.replace(from, to)]));
      if ([...next].every(([path, text]) => before.get(path) === text))
        throw new Error(`Nothing says: ${from}`);
      await add(next);
    },
    /** Runs before each plan: somebody who saves all the time. */
    beforeEachPreview: (run: (() => Promise<unknown>) | undefined) => {
      beforePreview = run;
    },
    /** The model of a commit cannot be read. */
    modelAway: (is: boolean) => {
      isModelAway = is;
    },
    /** The texts and diagrams of a commit cannot be read. */
    textAway: (is: boolean) => {
      isTextAway = is;
    },
    /** Nothing can be saved, though it can be planned. */
    saveAway: (is: boolean) => {
      isSaveAway = is;
    },
    /** Nothing can be planned: no preview, and a refused save without one. */
    planAway: (is: boolean) => {
      isPlanAway = is;
    },
    text: () => [...at(head).files.values()].join("\n"),
  };
}
