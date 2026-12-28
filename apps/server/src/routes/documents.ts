import {
  ROUTES as API,
  type DocumentParams,
  type DocumentPicture,
  pictureUrl,
} from "@c4visual/api-contract";
import { type ModelDocument, picturesOf } from "@c4visual/model";
import type { FastifyInstance } from "fastify";
import { aiTextsAmong } from "../ai/document-draft.ts";
import { requireAuth } from "../auth/access.ts";
import { clientKey } from "../auth/client-key.ts";
import type { Database } from "../db/client.ts";
import type { DocumentApprovals } from "../documents/approvals.ts";
import type { ChangeOrigins } from "../documents/change-origins.ts";
import type { DocumentConfirmations } from "../documents/confirmations.ts";
import { locateDocument } from "../documents/printed-codes.ts";
import type { DocumentSearch } from "../documents/search.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import type { PictureService } from "../pictures/service.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * One document in any version (ADR-0049, #558): its text with its pictures, who stands behind it and what it
 * rests on, and the versions of the text. Every reading role, as for the model.
 */
export function registerDocumentRoutes(
  app: FastifyInstance,
  deps: {
    readonly db: Database;
    readonly models: ModelService;
    readonly approvals: DocumentApprovals;
    readonly confirmations: DocumentConfirmations;
    readonly origins: ChangeOrigins;
    readonly pictures: PictureService;
    readonly search: DocumentSearch;
  },
): void {
  const { db, models, approvals, confirmations, origins, pictures, search } = deps;

  const documentAt = async ({ ref, key }: DocumentParams) => {
    const compiled = await models.getCompiled(ref);
    if (compiled === null) throw new ApiProblem("ref_not_found", `No ref or commit ${ref}`);
    const { elements } = compiled.result.model;
    const document = Object.hasOwn(elements, key) ? elements[key] : undefined;
    if (document?.kind !== "document")
      throw new ApiProblem("element_not_found", `No document ${key} at ${ref}`);
    return { commit: compiled.commit, compiled: compiled.result, document };
  };

  addContractRoute(app, API.documentText, async ({ params }, request) => {
    const { commit, compiled, document } = await documentAt(params);
    // Without a content id there is no text to show: a `url`, a missing or an unreadable file.
    const text =
      document.file === undefined || document.content === undefined
        ? null
        : await models.readFile(commit, document.file);
    const said =
      document.content === undefined ? [] : [{ document: document.key, content: document.content }];
    const [shown, approved, target, isAiDraft] = await Promise.all([
      picturesIn(pictures, text ?? ""),
      approvals.approvalAt(params.ref, commit, document),
      approvals.targetOf(params.ref),
      aiTextsAmong(db, said, (one) => Object.hasOwn(compiled.model.elements, one)),
    ]);
    const { approval, basis } = approved;
    const standing = await confirmations.standingFor(
      params.ref,
      compiled,
      document,
      approved,
      requireAuth(request),
    );
    return {
      document: document.key,
      commit,
      text,
      pictures: shown,
      approval,
      aiDraft: said.some(isAiDraft),
      target,
      basis,
      standing,
    };
  });

  addContractRoute(app, API.documentStates, async ({ params }) => {
    const commit = await models.resolve(params.ref);
    if (commit === null) throw new ApiProblem("ref_not_found", `No ref or commit ${params.ref}`);
    return { commit, documents: [...(await approvals.statesAt(params.ref, commit))] };
  });

  addContractRoute(app, API.documentChangeOrigins, async ({ params }) => {
    const { commit, document } = await documentAt(params);
    return {
      document: document.key,
      commit,
      origins: await origins.of(params.ref, commit, document),
    };
  });

  addContractRoute(app, API.confirmDocument, async ({ params, body }, request) => {
    const { commit, compiled, document } = await documentAt(params);
    return confirmations.confirm(
      params.ref,
      { ...compiled, commit },
      document,
      requireAuth(request),
      body.confirm,
    );
  });

  addContractRoute(app, API.documentLink, async ({ params, query }) => {
    const found = await locateDocument(
      { models, histories: approvals.histories },
      params.key,
      query.scenario,
    );
    const place = (ref: string, document: ModelDocument | undefined) =>
      document === undefined
        ? null
        : { ref, document: document.key, content: document.content ?? null };
    return {
      main: place("main", found.main),
      scenario: place(`scenario/${query.scenario}`, found.scenario),
    };
  });

  // Never logs its body, and neither does anything it calls: what people search for is theirs (#566).
  addContractRoute(app, API.searchDocuments, async ({ params, body }, request) => {
    const compiled = await models.getCompiled(params.ref);
    if (compiled === null) throw new ApiProblem("ref_not_found", `No ref or commit ${params.ref}`);
    const { userId, visitor } = requireAuth(request);
    const found = await search.search(
      compiled,
      body,
      // The visitors of a public demo are one user: they queue by address, as their request limit counts.
      visitor === true ? `visitor:${clientKey(request.ip)}` : userId,
      () => request.raw.socket?.destroyed === true,
    );
    return { commit: compiled.commit, ...found };
  });

  addContractRoute(app, API.documentVersions, async ({ params }) => {
    const { commit, document } = await documentAt(params);
    if (document.content === undefined) {
      return { document: document.key, versions: [], complete: true };
    }
    const { versions, complete } = await approvals.versionsAt(params.ref, commit, document);
    const said = versions.map((version) => ({
      document: version.document ?? document.key,
      content: version.content,
    }));
    const isAiDraft = await aiTextsAmong(db, said);
    return {
      document: document.key,
      versions: versions.map((version) => ({
        ...version,
        aiDraft: isAiDraft({
          document: version.document ?? document.key,
          content: version.content,
        }),
      })),
      complete,
    };
  });
}

async function picturesIn(
  pictures: Pick<PictureService, "describe">,
  text: string,
): Promise<DocumentPicture[]> {
  const hashes = picturesOf(text);
  const known = await pictures.describe(hashes);
  return hashes.map((hash) => {
    const picture = known.get(hash);
    if (picture === undefined) return { hash, state: "missing" };
    if (picture.removed) return { hash, state: "removed" };
    const { type, width, height } = picture;
    return { hash, state: "stored", url: pictureUrl(hash), type, width, height };
  });
}
