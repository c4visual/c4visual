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
      async ({ params }, request, reply) => {
        // Whatever goes wrong, the rest of the file may still be coming: nobody reads it any more.
        reply.header("connection", "close");
        const sent = await deps.files.send(params.place, principalOf(request).userId, request.raw);
        if (sent === null)
          throw new ApiProblem("not_found", "There is no such place for a file (any more)");
        if (!sent.lost) reply.removeHeader("connection");
        return sent;
      },
      { compress: false },
    );
  });
}
