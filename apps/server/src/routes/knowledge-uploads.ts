import type { IncomingMessage } from "node:http";
import { PassThrough } from "node:stream";
import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf } from "../auth/access.ts";
import { ApiProblem } from "../errors.ts";
import type { FilePassages } from "../knowledge-jobs/file-passage.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * The bytes of a file on their way into the knowledge container (ADR-0053 §8), whatever the file is for: a source of files (#661), a list of
 * tables and columns (#664). What it is for was said in the small request that got the place (`FilePassages.place`).
 */
export function registerKnowledgeUploadRoutes(
  app: FastifyInstance,
  deps: { readonly files: FilePassages },
): void {
  // A context of its own: raw bytes are taken here only, and nothing else. The parser leaves the body unread, so Fastify's limit does not
  // apply; `FilePassages` lets exactly the promised bytes through.
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("application/octet-stream", (_request, _payload, done) =>
      done(null),
    );
    addContractRoute(
      scope,
      API.sendKnowledgeFile,
      async ({ params }, request) => {
        // A stream of its own, because whatever goes wrong destroys it, and with the request's own one the connection would go
        // before the answer.
        const file = new PassThrough();
        const { raw } = request;
        raw.once("close", () => {
          if (!raw.readableEnded) file.destroy(new Error("the sender left"));
        });
        raw.once("error", (error) => file.destroy(error));
        file.on("error", () => {});
        raw.pipe(file);
        try {
          const sent = await deps.files.send(params.place, principalOf(request).userId, file);
          if (sent === null)
            throw new ApiProblem("not_found", "There is no such place for a file (any more)");
          return sent;
        } finally {
          if (!raw.readableEnded) discard(raw, file);
        }
      },
      { compress: false },
    );
  });
}

/** How long the rest of a file nobody wants may still come. */
const DISCARD_MS = 30_000;

/**
 * Reads the rest of a request into nothing: most senders look at the answer only when they are through, and closing the connection on them would show them
 * an error instead.
 */
function discard(raw: IncomingMessage, file: PassThrough): void {
  raw.unpipe(file);
  file.destroy();
  raw.resume();
  const enough = setTimeout(() => raw.destroy(), DISCARD_MS);
  enough.unref();
  raw.once("close", () => clearTimeout(enough));
  raw.once("end", () => clearTimeout(enough));
}
