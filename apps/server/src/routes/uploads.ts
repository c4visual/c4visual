import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf } from "../auth/access.ts";
import { authorOf } from "../auth/author.ts";
import type { Database } from "../db/client.ts";
import {
  commitUpload,
  proposeUpload,
  stageUpload,
  type UploadDependencies,
} from "../upload/uploads.ts";
import { addContractRoute, BODY_OVERHEAD } from "./descriptors.ts";

export interface UploadRouteDependencies extends UploadDependencies {
  readonly db: Database;
}

/**
 * Upload (overview §7): stage files or a zip onto `main`, a scenario or a proposal branch
 * (preview), then commit the staged upload (expert and admin, onto `main` or a scenario) or
 * propose it (keyuser and up: a new proposal, or a commit onto the proposal it was staged onto).
 * Every step calls `authorizeChange` (ADR-0021): staging for the next step's action without the
 * token scope, commit and propose with it; proposals go through `ProposalService` (ADR-0023).
 */
export function registerUploadRoutes(app: FastifyInstance, deps: UploadRouteDependencies): void {
  addContractRoute(
    app,
    API.stageUpload,
    async ({ params, body }, request) => {
      const principal = principalOf(request);
      const preview = await stageUpload(deps, {
        uploader: principal,
        ref: params.ref,
        request: body,
      });
      request.log.info(
        { ref: params.ref, files: preview.files.length, canCommit: preview.canCommit },
        "upload staged",
      );
      return preview;
    },
    // JSON escaping roughly doubles text at worst; base64 adds a third to a zip.
    { bodyLimit: deps.limits.maxBytes * 2 + BODY_OVERHEAD, fileLimits: deps.limits },
  );

  addContractRoute(app, API.commitUpload, async ({ params, body }, request) => {
    const principal = principalOf(request);
    const committed = await commitUpload(deps, {
      uploader: principal,
      ref: params.ref,
      uploadId: params.uploadId,
      author: await authorOf(deps.db, principal.userId),
      message: body.message,
    });
    request.log.info({ ref: params.ref, commit: committed.commit }, "upload committed");
    return committed;
  });

  addContractRoute(app, API.proposeUpload, async ({ params, body }, request) => {
    const principal = principalOf(request);
    const proposal = await proposeUpload(deps, {
      uploader: principal,
      ref: params.ref,
      uploadId: params.uploadId,
      author: await authorOf(deps.db, principal.userId),
      title: body.title,
      description: body.description,
      message: body.message,
    });
    request.log.info(
      { ref: params.ref, proposal: proposal.number, commit: proposal.head },
      "upload proposed",
    );
    return proposal;
  });
}
