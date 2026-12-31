import { ROUTES as API, type ReplaceInterviewBriefingQuery } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import {
  readInterviewBriefing,
  readInterviewBriefingVersion,
  writeInterviewBriefing,
} from "../ai/briefing.ts";
import { requireAuth, transportOf } from "../auth/access.ts";
import type { Database } from "../db/client.ts";
import { ApiProblem } from "../errors.ts";
import type { RecordAudit } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * Administration → KI-Assistent → „Projektbriefing“ (ADR-0017, update 2026-11-16): admins only,
 * session only (the descriptors). Each write that changes the texts is one new version and one
 * `interview-briefing-change` audit event in the same transaction; no route logs a text.
 */
export function registerInterviewBriefingRoutes(
  app: FastifyInstance,
  deps: { readonly db: Database; readonly recordAudit: RecordAudit },
): void {
  const { db, recordAudit } = deps;
  const actorOf = (request: Parameters<typeof requireAuth>[0]) => {
    const auth = requireAuth(request);
    return { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) };
  };
  const found = async (version: string) => {
    const kept = await readInterviewBriefingVersion(db, Number(version));
    if (kept === null) throw new ApiProblem("not_found", "No such briefing version");
    return kept;
  };
  addContractRoute(app, API.interviewBriefing, () => readInterviewBriefing(db));
  addContractRoute(app, API.interviewBriefingVersion, ({ params }) => found(params.version));
  addContractRoute(app, API.updateInterviewBriefing, async ({ body }, request) => {
    await writeInterviewBriefing(db, recordAudit, actorOf(request), {
      action: "save",
      content: body,
    });
    return readInterviewBriefing(db);
  });
  /** The version the question named as the one that is replaced; a page from before names none. */
  const baseOf = ({ replaces }: ReplaceInterviewBriefingQuery) =>
    replaces === undefined ? {} : { baseVersion: Number(replaces) };
  addContractRoute(app, API.restoreInterviewBriefing, async ({ params, query }, request) => {
    const kept = await found(params.version);
    await writeInterviewBriefing(db, recordAudit, actorOf(request), {
      action: "restore",
      content: {
        ...{ briefing: kept.briefing, departmentNotes: kept.departmentNotes },
        ...baseOf(query),
      },
      restoredFrom: kept.version,
    });
    return readInterviewBriefing(db);
  });
  addContractRoute(app, API.resetInterviewBriefing, async ({ query }, request) => {
    await writeInterviewBriefing(db, recordAudit, actorOf(request), {
      action: "reset",
      content: { briefing: "", departmentNotes: [], ...baseOf(query) },
    });
    return readInterviewBriefing(db);
  });
}
