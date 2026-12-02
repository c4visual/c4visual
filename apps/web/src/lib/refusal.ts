import { ForbiddenDetails, type RefusalReason, type TokenScope } from "@c4visual/api-contract";

/** A 403 `forbidden` of a write as the web reads it (`ForbiddenDetails`). */
export interface Refusal {
  /**
   * Why `authorizeChange` (or a proposal's own rule: `role`) refused; a token scope without a
   * reason (the access hook's `MissingScopeDetails`) counts as `token-scope`; `undefined` when
   * the server named none (the route's role): the general refusal.
   */
  readonly reason: RefusalReason | undefined;
  /** The missing token scope, named by `scope.<name>`. */
  readonly scope: TokenScope | undefined;
  /** The edit routes' refused paths (`ForbiddenDetails.paths`); empty when none were named. */
  readonly paths: readonly string[];
}

/** `details` of a 403 `forbidden` → its {@link Refusal}; unreadable details name no reason. */
export function refusalOf(details: unknown): Refusal {
  const parsed = ForbiddenDetails.safeParse(details);
  if (!parsed.success) return { reason: undefined, scope: undefined, paths: [] };
  const { reason, scope, paths } = parsed.data;
  return {
    reason: reason ?? (scope === undefined ? undefined : "token-scope"),
    scope,
    paths: paths ?? [],
  };
}
