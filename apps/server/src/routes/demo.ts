import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf } from "../auth/access.ts";
import { authorOf } from "../auth/author.ts";
import type { Credentials } from "../auth/local-accounts.ts";
import type { LoginThrottle } from "../auth/login-throttle.ts";
import type { Database } from "../db/client.ts";
import {
  type DemoApprovalDependencies,
  loadDemoApprovals,
  readDemoApprovals,
} from "../demo/demo-approvals.ts";
import type { TranslateDemoFunction } from "../demo/demo-exchange.ts";
import {
  type DemoKnowledgeDependencies,
  loadDemoKnowledge,
  readDemoKnowledge,
} from "../demo/demo-knowledge.ts";
import { inLanguage } from "../demo/demo-layer.ts";
import { demoLanguages } from "../demo/demo-texts.ts";
import { createDemoLoader, DEMO_TRANSPORT, type DemoDependencies } from "../demo/load-demo.ts";
import { loadDemoRefs } from "../demo/load-demo-refs.ts";
import { type PublicDemoCommits, publicDemoContent } from "../demo/public-demo-content.ts";
import type { QuickStartLogin } from "../quickstart/logins-list.ts";
import { createQuickStartLogins } from "../quickstart/quickstart-logins.ts";
import type { RecordAudit } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";

export interface DemoRouteDependencies extends DemoDependencies {
  /** Exchanges the texts for another language (`CompilePool.translateDemo`). */
  readonly translateDemo: TranslateDemoFunction;
  readonly db: Database;
  /**
   * The audit port of the demo beside real data (one event per created demo ref) and of the quick
   * start's logins (an admin's "Konto anlegen" events).
   */
  readonly recordAudit: RecordAudit;
  /**
   * The quick start's logins (`C4V_QUICKSTART_LOGINS`): created as the last step of a
   * successful demo load; `null` (every install but the quick start): none.
   */
  readonly quickStartLogins: readonly QuickStartLogin[] | null;
  /** Hashes the quick start's passwords (ADR-0038's one place for password work). */
  readonly credentials: Credentials;
  readonly loginThrottle: LoginThrottle;
  /**
   * The public demo's verified commits (ADR-0037), checked again after a load so that visitors
   * read the loaded demo; `null` without the mode.
   */
  readonly publicDemoCommits: PublicDemoCommits | null;
  /** Where the demo company's knowledge sources go in. */
  readonly knowledge: DemoKnowledgeDependencies;
  /** Where the approvals of its texts go in. */
  readonly records: DemoApprovalDependencies["records"];
}

/**
 * One load asks for the same texts up to three times: for the commits, the approvals and the public demo's check. The compile worker does it once, so nothing that comes after the commits can fail for a busy
 * worker.
 */
function once(translate: TranslateDemoFunction): TranslateDemoFunction {
  let translated: ReturnType<TranslateDemoFunction> | undefined;
  return (steps, translation) => {
    translated ??= translate(steps, translation);
    return translated;
  };
}

/**
 * "Beispielunternehmen laden": `POST /api/v1/admin/demo` loads the demo
 * company (`demo/load-demo.ts`) onto an empty repository, as the calling admin (author and
 * tagger, `authorOf`). The route role is admin, the token scope `commit`; each step authorizes
 * itself again on its own write path. 201 with the ref list after the load; 409 `conflict` with
 * `DemoRefusedDetails` once a ref exists or a push mirror is configured, before anything is
 * written. A failing step answers its write path's code and details (`ref_changed`,
 * `compile_errors`, `invalid_upload`, `payload_too_large`, `picture_store_full`, `ref_not_found`), never
 * `conflict`.
 * In the quick start (`quickStartLogins`), a successful load ends by creating its logins.
 */
export function registerDemoRoutes(app: FastifyInstance, deps: DemoRouteDependencies): void {
  const load = createDemoLoader(deps);
  addContractRoute(app, API.demoLanguages, async (_input, request) => ({
    languages: await demoLanguages(deps.demoDir, (error) =>
      request.log.error({ err: error }, "the demo's texts in another language cannot be read"),
    ),
  }));
  addContractRoute(app, API.loadDemo, async ({ body }, request) => {
    const principal = principalOf(request);
    const language = body?.language ?? "de";
    const other = inLanguage(language, once(deps.translateDemo));
    request.log.info({ demoDir: deps.demoDir, language }, "demo load started");
    const { refs, main } = await load(
      { principal, author: await authorOf(deps.db, principal.userId), other },
      request.log,
    );
    request.log.info({ refs: refs.map((ref) => ref.name) }, "demo loaded");
    try {
      if (main !== null)
        await loadDemoApprovals(
          deps,
          await readDemoApprovals(deps.demoDir, other),
          main,
          request.log,
        );
    } catch (error) {
      request.log.error({ err: error }, "demo approvals not loaded");
    }
    // Only now that `main` has the systems. Never a reason to call the load failed: the company is there and loads only once.
    try {
      const knowledge = await readDemoKnowledge(deps.demoDir, language);
      await loadDemoKnowledge(deps.knowledge, principal, knowledge, request.log);
    } catch (error) {
      request.log.error({ err: error }, "demo knowledge not loaded");
    }
    if (deps.publicDemoCommits !== null) {
      // A public demo serves by id only what the content check verifies, as at startup.
      try {
        const content = await publicDemoContent(
          await deps.workspace(),
          deps.demoDir,
          other?.translate ?? deps.translateDemo,
        );
        deps.publicDemoCommits.update(content);
        if (content.kind === "other")
          request.log.error({ reason: content.reason }, "public demo: the load is not the demo");
      } catch (error) {
        // The demo company is there: a restart checks it again.
        request.log.error({ err: error }, "public demo: the load could not be checked");
      }
    }
    if (deps.quickStartLogins !== null) {
      // The quick start's logins (ADR-0038 amendment): the demo company's people, only now
      // that `main` holds it, as the admin who loaded it. The demo stands whatever happens here:
      // a failure is logged, and the admin creates the accounts under Lokale Konten instead.
      try {
        const outcomes = await createQuickStartLogins(
          deps,
          deps.quickStartLogins,
          { userId: principal.userId, tokenId: principal.tokenId, transport: DEMO_TRANSPORT },
          request.log,
        );
        request.log.info({ logins: outcomes }, "quick start logins ready");
      } catch (error) {
        request.log.error({ err: error }, "quick start logins not created");
      }
    }
    return { refs };
  });

  // The demo beside real data (ADR-0035): `POST /api/v1/admin/demo-refs` writes the demo
  // company as the read-only refs `refs/demo/*` (`demo/load-demo-refs.ts`), as the calling admin
  // (author, `authorOf`); the company's refs stay untouched. 201 with the ref list; 409
  // `conflict` with `DemoRefsRefusedDetails` once a demo ref exists.
  addContractRoute(app, API.loadDemoRefs, async ({ body }, request) => {
    const principal = principalOf(request);
    const language = body?.language ?? "de";
    request.log.info({ demoDir: deps.demoDir, language }, "demo refs load started");
    const refs = await loadDemoRefs(
      {
        models: deps.models,
        workspace: deps.workspace,
        pictures: deps.pictures,
        recordAudit: deps.recordAudit,
        demoDir: deps.demoDir,
      },
      {
        principal,
        author: await authorOf(deps.db, principal.userId),
        other: inLanguage(language, deps.translateDemo),
      },
      request.log,
    );
    request.log.info({ refs: refs.map((ref) => ref.name) }, "demo refs loaded");
    return { refs };
  });
}
