import type { Locale } from "@c4visual/i18n";
import { WORKSPACE_CONFIG_FILE } from "@c4visual/workspace";
import type { FastifyBaseLogger } from "fastify";
import { workspaceLocale } from "../locale.ts";
import type { ModelService } from "./model-service.ts";

/** The branch whose `c4visual.json` names the workspace language. */
const MAIN = "main";

/**
 * The workspace language (ADR-0011): `defaultLocale` of `c4visual.json` on `main`, `undefined`
 * when `main` has no commit or sets no supported value. A file is a pure function of its commit,
 * so the answer is kept for `main`'s current commit and read again only when `main` moves. A
 * failed read answers `undefined` (and is not kept): the language never fails a session request.
 */
export function workspaceLocaleReader(
  models: Pick<ModelService, "resolve" | "readFile">,
  log?: FastifyBaseLogger,
): () => Promise<Locale | undefined> {
  let known: { readonly commit: string; readonly locale: Locale | undefined } | undefined;
  return async () => {
    try {
      const commit = await models.resolve(MAIN);
      if (commit === null) return undefined;
      if (known?.commit === commit) return known.locale;
      const locale = workspaceLocale(await models.readFile(commit, WORKSPACE_CONFIG_FILE));
      known = { commit, locale };
      return locale;
    } catch (error) {
      log?.warn(
        { detail: error instanceof Error ? error.name : undefined },
        "workspace language unavailable",
      );
      return undefined;
    }
  };
}
