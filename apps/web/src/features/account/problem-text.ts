import type { TokenScope } from "@c4visual/api-contract";
import type { TFunction } from "i18next";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "../../lib/api";
import { tokenProblem } from "./errors";

/** Scope words joined for a sentence: "Lesen, Vorschlagen". */
export function scopeList(t: TFunction, scopes: readonly TokenScope[]): string {
  return scopes.map((scope) => t(`scope.${scope}`)).join(", ");
}

/**
 * The note text of a failed token call: the problem's own sentence, or "Das hat nicht geklappt"
 * for what the user cannot fix. Field problems (`name`, `days`, `scopes`) mark their field in the
 * create dialog; outside it they read as `failed`. The scope sentence names the scopes the
 * session's role may give a token (`allowedTokenScopes`).
 */
export function useProblemText(): (error: unknown) => string {
  const { t } = useTranslation();
  const { data: session } = useSession();
  const role = session?.role;
  return useCallback(
    (error: unknown) => {
      const problem = tokenProblem(error, role);
      switch (problem.kind) {
        case "forbidden":
          return t("account.errors.forbidden");
        case "sessionRequired":
          return t("account.errors.sessionRequired");
        case "missingScope":
          return t("account.errors.missingScope", {
            scope: t(`scope.${problem.scope}`),
            allowed: scopeList(t, problem.allowed),
          });
        case "unknown":
          return t("shell.unknown.again");
        default:
          return t("account.errors.failed");
      }
    },
    [t, role],
  );
}
