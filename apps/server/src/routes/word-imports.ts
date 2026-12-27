import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf, transportOf } from "../auth/access.ts";
import { authorOf } from "../auth/author.ts";
import type { UploadConfig } from "../config.ts";
import { openDocuments } from "../proposals/proposed-documents.ts";
import { IMAGE_CONTENT_SECURITY_POLICY } from "../web/security-headers.ts";
import {
  type ProposeWordImportDependencies,
  proposalsOfImport,
  proposeWordImport,
} from "../word-imports/propose.ts";
import { addContractRoute, BODY_OVERHEAD } from "./descriptors.ts";

const WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Word files on their way to becoming documents (ADR-0049): one person's import, its files, texts and
 * pictures. Every route takes the caller's own imports only. Saving one makes change proposals.
 * Logs hold ids and numbers, never a file's name.
 */
export function registerWordImportRoutes(
  app: FastifyInstance,
  deps: Omit<ProposeWordImportDependencies, "log" | "limits"> & { readonly uploads: UploadConfig },
): void {
  const { imports, uploads } = deps;

  addContractRoute(app, API.createWordImport, async (_, request) => {
    const created = await imports.create(principalOf(request));
    request.log.info({ wordImport: created.id }, "word import opened");
    return created;
  });

  addContractRoute(app, API.wordImport, ({ params }, request) =>
    imports.get(principalOf(request), params.id),
  );

  addContractRoute(
    app,
    API.addWordImportFile,
    async ({ params, body }, request) => {
      const file = await imports.addFile(principalOf(request), params.id, {
        name: body.name,
        data: new Uint8Array(Buffer.from(body.data, "base64")),
      });
      request.log.info(
        { wordImport: params.id, bytes: file.bytes, pictures: file.pictures.length },
        "word file read",
      );
      return file;
    },
    { bodyLimit: Math.ceil((uploads.maxBytes * 4) / 3) + BODY_OVERHEAD },
  );

  addContractRoute(app, API.wordImportFile, ({ params }, request) =>
    imports.file(principalOf(request), params.id, params.file),
  );

  addContractRoute(
    app,
    API.wordImportOriginal,
    async ({ params }, request, reply) => {
      const { name, content } = await imports.original(
        principalOf(request),
        params.id,
        params.file,
      );
      return reply
        .code(200)
        .header("content-type", WORD_TYPE)
        .header("content-disposition", attachment(name))
        .header("cache-control", "private, no-store")
        .send(Buffer.from(content));
    },
    { compress: false },
  );

  addContractRoute(
    app,
    API.wordImportPicture,
    async ({ params }, request, reply) => {
      const { type, content } = await imports.picture(principalOf(request), params.id, params.hash);
      return reply
        .code(200)
        .header("content-type", type)
        .header("content-security-policy", IMAGE_CONTENT_SECURITY_POLICY)
        .header("cache-control", "private, no-store")
        .send(Buffer.from(content));
    },
    { compress: false },
  );

  addContractRoute(app, API.removeWordImportFile, async ({ params }, request) => {
    await imports.removeFile(principalOf(request), params.id, params.file);
    return undefined;
  });

  addContractRoute(app, API.wordImportProposals, async ({ params }, request) => ({
    proposals: await proposalsOfImport(deps, { id: params.id, principal: principalOf(request) }),
  }));

  addContractRoute(app, API.saveWordImport, async ({ params, body }, request) => {
    const principal = principalOf(request);
    const saved = await proposeWordImport(
      { ...deps, limits: uploads, log: request.log },
      {
        ...body,
        id: params.id,
        principal,
        transport: transportOf(request),
        author: await authorOf(deps.db, principal.userId),
      },
    );
    request.log.info(
      {
        wordImport: params.id,
        proposals: saved.proposals.map(({ number }) => number),
        refused: saved.refused.map(({ error }) => error.code),
        waiting: saved.waiting.length,
      },
      "word import saved",
    );
    return saved;
  });

  addContractRoute(app, API.proposedDocuments, async ({ query }) => ({
    documents: (await openDocuments(deps.db, query.target)).map(({ file: _, ...rest }) => rest),
  }));

  addContractRoute(app, API.discardWordImport, async ({ params }, request) => {
    await imports.discard(principalOf(request), params.id);
    request.log.info({ wordImport: params.id }, "word import discarded");
    return undefined;
  });
}

/** `Content-Disposition` with the file's own name (RFC 6266), and an ASCII one for old clients. */
function attachment(name: string): string {
  const plain = name.replaceAll(/[^A-Za-z0-9._-]/gu, "_");
  const encoded = encodeURIComponent(name.toWellFormed()).replaceAll(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}
