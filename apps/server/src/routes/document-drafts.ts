import { ROUTES as API, DOCUMENT_DRAFT_LIMITS } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import type { DocumentDraftService } from "../ai/document-draft.ts";
import { principalOf } from "../auth/access.ts";
import type { UploadConfig } from "../config.ts";
import { IMAGE_CONTENT_SECURITY_POLICY } from "../web/security-headers.ts";
import { addContractRoute, BODY_OVERHEAD } from "./descriptors.ts";

/**
 * Drafts of documents made by the AI (#577): the caller's own only, from a login session. Logs hold ids and sizes, never a
 * file's name, the note or a text.
 */
export function registerDocumentDraftRoutes(
  app: FastifyInstance,
  deps: { readonly drafts: DocumentDraftService; readonly uploads: UploadConfig },
): void {
  const { drafts, uploads } = deps;

  addContractRoute(app, API.documentDrafts, (_, request) => drafts.list(principalOf(request)));

  addContractRoute(app, API.createDocumentDraft, async ({ body }, request) => {
    const draft = await drafts.create(principalOf(request), body);
    request.log.info({ draft: draft.id }, "document draft opened");
    return draft;
  });

  addContractRoute(app, API.documentDraft, ({ params }, request) =>
    drafts.get(principalOf(request), params.id),
  );

  addContractRoute(app, API.discardDocumentDraft, async ({ params }, request) => {
    await drafts.discard(principalOf(request), params.id);
    request.log.info({ draft: params.id }, "document draft deleted");
    return undefined;
  });

  addContractRoute(
    app,
    API.addDocumentDraftFile,
    async ({ params, body }, request) => {
      const file = await drafts.addFile(principalOf(request), params.id, {
        name: body.name,
        data: new Uint8Array(Buffer.from(body.data, "base64")),
      });
      request.log.info(
        { draft: params.id, type: file.type, bytes: file.bytes, pictures: file.pictures.length },
        "file added to a document draft",
      );
      return file;
    },
    {
      bodyLimit:
        Math.ceil((Math.max(uploads.maxBytes, DOCUMENT_DRAFT_LIMITS.sentBytes) * 4) / 3) +
        BODY_OVERHEAD,
    },
  );

  addContractRoute(app, API.removeDocumentDraftFile, async ({ params }, request) => {
    await drafts.removeFile(principalOf(request), params.id, params.file);
    return undefined;
  });

  addContractRoute(
    app,
    API.documentDraftPicture,
    async ({ params }, request, reply) => {
      const { type, content } = await drafts.picture(principalOf(request), params.id, params.hash);
      return reply
        .code(200)
        .header("content-type", type)
        .header("content-security-policy", IMAGE_CONTENT_SECURITY_POLICY)
        .header("cache-control", "private, no-store")
        .send(Buffer.from(content));
    },
    { compress: false },
  );

  addContractRoute(app, API.startDocumentDraft, async ({ params, body }, request) => {
    const draft = await drafts.start(principalOf(request), params.id, body);
    request.log.info({ draft: draft.id, files: draft.files.length }, "document draft started");
    return draft;
  });

  addContractRoute(app, API.keepDraftPictures, async ({ params, body }, request) => {
    await drafts.keepPictures(principalOf(request), params.id, body.pictures);
    return undefined;
  });

  addContractRoute(
    app,
    API.markAiTexts,
    async ({ body }, request) => {
      await drafts.mark(principalOf(request), body.texts);
      return undefined;
    },
    // The texts of a save, as the save takes them.
    { bodyLimit: uploads.maxBytes * 2 + BODY_OVERHEAD },
  );
}
