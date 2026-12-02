import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf, transportOf } from "../auth/access.ts";
import { authorOf } from "../auth/author.ts";
import type { Database } from "../db/client.ts";
import {
  type ArchiveScenarioDependencies,
  archiveScenario,
  createScenario,
  listArchivedScenarios,
  previewScenarioRefresh,
  type RefreshScenarioDependencies,
  refreshScenario,
  restoreScenario,
  scenarioConflicts,
} from "../write/scenarios.ts";
import { addContractRoute, BODY_OVERHEAD } from "./descriptors.ts";

/** What the scenario routes need: the ref management and the refresh. */
export interface ScenarioRouteDependencies
  extends ArchiveScenarioDependencies,
    Omit<RefreshScenarioDependencies, "models" | "workspace"> {
  /** Resolves refs, compiles both heads and the merge result, writes the merge commit. */
  readonly models: RefreshScenarioDependencies["models"];
  /** The users table, for the merge commit's author (`authorOf`). */
  readonly db: Database;
}

/**
 * Scenario management (ADR-0004, ADR-0008): `POST /api/v1/scenarios` creates
 * `scenario/<name>` from `main`, a scenario or a snapshot; `POST /api/v1/scenarios/:slug/archive`
 * moves a scenario's head to `refs/archive/scenario/<slug>` (`<slug>.<n>` for a slug archived
 * again) and deletes the branch. "Aus main aktualisieren" (ADR-0023
 * update 2026-11-12): `GET /api/v1/scenarios/:slug/refresh` (the conflicts and the file sides),
 * `POST …/refresh/preview` (the gate's verdict) and `POST …/refresh` (the merge commit of the
 * source, `main` or another scenario, into the scenario, authored by the caller, origin
 * `merge`).
 * Experts and admins (the route role) with the token scope `commit` for the writes (`read` for
 * the refresh's conflicts and preview, which write nothing); the handlers call `authorizeChange`
 * (`commit` onto the scenario over the route's transport, `rest`) and audit the creation or
 * archive with the origin `ref`, the refresh with `merge`.
 */
export function registerScenarioRoutes(
  app: FastifyInstance,
  deps: ScenarioRouteDependencies,
): void {
  // JSON escaping roughly doubles text at worst.
  const bodyLimit = deps.limits.maxBytes * 2 + BODY_OVERHEAD;

  addContractRoute(app, API.createScenario, async ({ body }, request) => {
    const created = await createScenario(
      deps,
      {
        principal: principalOf(request),
        transport: transportOf(request),
        name: body.name,
        from: body.from,
      },
      request.log,
    );
    request.log.info(
      { ref: created.name, from: body.from, commit: created.commit },
      "scenario created",
    );
    return created;
  });

  addContractRoute(app, API.archivedScenarios, async () => ({
    archives: await listArchivedScenarios(deps),
  }));
  addContractRoute(app, API.restoreScenario, async ({ params, body }, request) =>
    restoreScenario(
      deps,
      {
        principal: principalOf(request),
        transport: transportOf(request),
        slug: params.slug,
        ...body,
      },
      request.log,
    ),
  );

  addContractRoute(app, API.archiveScenario, async ({ params }, request) => {
    const archived = await archiveScenario(
      deps,
      {
        principal: principalOf(request),
        transport: transportOf(request),
        slug: params.slug,
        tagger: await authorOf(deps.db, principalOf(request).userId),
      },
      request.log,
    );
    request.log.info(
      { ref: archived.name, archiveRef: archived.archiveRef, commit: archived.commit },
      "scenario archived",
    );
    return archived;
  });

  addContractRoute(app, API.scenarioConflicts, async ({ params, query }, request) =>
    scenarioConflicts(deps, {
      principal: principalOf(request),
      transport: transportOf(request),
      slug: params.slug,
      from: query.from,
    }),
  );

  addContractRoute(
    app,
    API.previewScenarioRefresh,
    async ({ params, body }, request) =>
      previewScenarioRefresh(deps, {
        principal: principalOf(request),
        transport: transportOf(request),
        slug: params.slug,
        from: body.from,
        expectedHead: body.expectedHead,
        expectedMainHead: body.expectedMainHead,
        resolutions: body.resolutions,
      }),
    { bodyLimit },
  );

  addContractRoute(
    app,
    API.refreshScenario,
    async ({ params, body }, request) => {
      const principal = principalOf(request);
      const refreshed = await refreshScenario(deps, {
        principal,
        transport: transportOf(request),
        slug: params.slug,
        author: await authorOf(deps.db, principal.userId),
        from: body.from,
        expectedHead: body.expectedHead,
        expectedMainHead: body.expectedMainHead,
        resolutions: body.resolutions,
      });
      request.log.info(
        {
          ref: refreshed.name,
          from: body.from ?? "main",
          commit: refreshed.commit,
          sourceHead: refreshed.mainHead,
        },
        "scenario refreshed",
      );
      return refreshed;
    },
    { bodyLimit },
  );
}
