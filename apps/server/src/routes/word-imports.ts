import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf } from "../auth/access.ts";
import type { UploadConfig } from "../config.ts";
import { IMAGE_CONTENT_SECURITY_POLICY } from "../web/security-headers.ts";
import type { WordImportService } from "../word-imports/service.ts";
import { addContractRoute, BODY_OVERHEAD } from "./descriptors.ts";

const WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Word files on their way to becoming documents (ADR-0049): one person's import, its files, texts and
 * pictures. Every route takes the caller's own imports only. Saving one comes with the import page (#564).
 * Logs hold ids and numbers, never a file's name.
 */
export function registerWordImportRoutes(
  app: FastifyInstance,
  deps: { readonly imports: WordImportService; readonly uploads: UploadConfig },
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
