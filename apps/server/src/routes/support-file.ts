import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import type { SupportFile } from "../support/support-file.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * The support file (ADR-0056). Admins only, session only. No entry in the audit log, which would need a kind of its own there and so a database that no older version
 * starts on; the server log says who put one together.
 */
export function registerSupportFileRoute(app: FastifyInstance, file: SupportFile): void {
  addContractRoute(app, API.makeSupportFile, async (_input, request) => {
    const made = await file.make();
    request.log.info("support file put together");
    return made;
  });
}
