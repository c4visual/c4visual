import { Readable } from "node:stream";
import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { principalOf, transportOf } from "../auth/access.ts";
import type { PicturesConfig } from "../config.ts";
import { ApiProblem } from "../errors.ts";
import { localeFromAcceptLanguage } from "../locale.ts";
import type { ModelService } from "../model/model-service.ts";
import { documentArchive } from "../pictures/archive.ts";
import type { PictureService, StoredPicture } from "../pictures/service.ts";
import { IMAGE_CONTENT_SECURITY_POLICY } from "../web/security-headers.ts";
import { addContractRoute, BODY_OVERHEAD } from "./descriptors.ts";

/**
 * The pictures of documents (ADR-0049 §6): upload, delivery, what an admin sees and removes, and the
 * archive of a version's documents. The roles and token scopes come from the contract.
 */
export function registerPictureRoutes(
  app: FastifyInstance,
  deps: {
    readonly models: ModelService;
    readonly pictures: PictureService;
    readonly limits: PicturesConfig;
  },
): void {
  const { pictures } = deps;

  addContractRoute(
    app,
    API.uploadPicture,
    async ({ body }, request) => {
      const picture = await pictures.add(principalOf(request), Buffer.from(body.data, "base64"));
      request.log.info({ picture: picture.hash, bytes: picture.bytes }, "picture uploaded");
      return picture;
    },
    // Base64 adds a third; twice leaves room for a file over the limit to get the plain answer.
    { bodyLimit: deps.limits.maxBytes * 2 + BODY_OVERHEAD },
  );

  addContractRoute(
    app,
    API.picture,
    ({ params }, request, reply) =>
      sendPicture(request, reply, params.hash, async (content) =>
        content ? pictures.read(params.hash) : { state: await pictures.stateOf(params.hash) },
      ),
    { compress: false },
  );

  addContractRoute(app, API.listPictures, ({ query }) => pictures.list(query));

  addContractRoute(app, API.removePictures, ({ body }, request) =>
    pictures.remove(principalOf(request), transportOf(request), body),
  );

  addContractRoute(
    app,
    API.adminPicture,
    ({ params }, request, reply) =>
      sendPicture(request, reply, params.hash, async (content) =>
        content
          ? pictures.read(params.hash, "any")
          : { state: await pictures.stateOf(params.hash, "any") },
      ),
    { compress: false },
  );

  addContractRoute(app, API.allowPicture, async ({ params, query }, request) => {
    await pictures.allow(
      principalOf(request),
      transportOf(request),
      params.hash,
      query.purpose ?? "document",
    );
    return undefined;
  });

  addContractRoute(
    app,
    API.documentArchive,
    async ({ params, query }, request, reply) => {
      const archive = await documentArchive(
        deps,
        params.ref,
        query.locale ?? localeFromAcceptLanguage(request.headers["accept-language"]),
      );
      reply
        .code(200)
        .header("content-type", "application/zip")
        .header("content-disposition", `attachment; filename="${archive.fileName}"`)
        .header("cache-control", "private, no-store");
      // Fastify answers HEAD with the same handler and would read the whole archive for nothing.
      // An empty stream, not nothing: that would promise a file of 0 bytes.
      if (request.method === "HEAD") return reply.send(Readable.from([]));
      request.log.info({ ref: params.ref }, "documents downloaded");
      return reply.send(Readable.from(archive.chunks));
    },
    { compress: false },
  );
}

/** Sends a picture, or that it was removed or never was. `read` is asked with its content only when a body is due. */
export async function sendPicture(
  request: FastifyRequest,
  reply: FastifyReply,
  hash: string,
  read: (content: boolean) => Promise<StoredPicture | { readonly state: StoredPicture["state"] }>,
): Promise<FastifyReply> {
  // The browser asks again on each use: a removed picture is gone from every page at once, and one that is
  // allowed again is back. On every answer: browsers keep a 410 without it.
  reply.header("cache-control", "private, no-cache");
  const etag = `"${hash}"`;
  // Asked on every use of a picture, so the content is not read for an answer without a body.
  const isKnown = request.headers["if-none-match"] === etag;
  const picture = await read(!isKnown);
  if (picture.state === "unknown") throw new ApiProblem("picture_not_found", "No such picture");
  if (picture.state === "removed")
    throw new ApiProblem("picture_removed", "The picture was removed");
  reply.header("etag", etag);
  if (!("content" in picture)) return reply.code(304).send();
  const { type, content } = picture;
  return (
    reply
      .code(200)
      .header("content-type", type)
      .header("content-security-policy", IMAGE_CONTENT_SECURITY_POLICY)
      // The driver's bytes as they are: `Buffer.from(content)` would copy them.
      .send(Buffer.from(content.buffer, content.byteOffset, content.byteLength))
  );
}
