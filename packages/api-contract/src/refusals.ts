import { z } from "zod";
import { TokenScope } from "./scopes";

/**
 * Why the server's one authorization function (`authorizeChange`, ADR-0021) refuses a change, in
 * the order it checks: a role without the action's right or outside a proposal it may add to
 * (`role`), a KeyUser's path outside their departments (`department`), an API token without the
 * action's scope (`token-scope`, ADR-0024), a ref that takes no such write (`ref`: a commit onto a
 * proposal or a snapshot), an unsafe path (`path`), an action that never travels over the
 * endpoint's transport (`transport`). Stable: clients pick their text by it; add new reasons at
 * the end.
 */
export const REFUSAL_REASONS = [
  "role",
  "department",
  "token-scope",
  "ref",
  "path",
  "transport",
] as const;

export type RefusalReason = (typeof REFUSAL_REASONS)[number];

export const RefusalReason = z.enum(REFUSAL_REASONS);

/**
 * Why only Experts and admins approve a proposal, and no department (ADR-0051): it was made from a scenario
 * (`scenario`); its target is gone or shares no history with it (`target`); it conflicts with its target (`conflict`);
 * merging it changes nothing (`nothing`), something in the catalog (`catalog`), another file than a `.c4v` file in place or
 * a document's text (`file`), files of several departments (`departments`), something besides documents in a `.c4v` file
 * (`content`), or a text that no document of the department names or nobody can read (`text`). Add new ones at the end.
 */
export const EXPERTS_ONLY_REASONS = [
  "scenario",
  "target",
  "conflict",
  "nothing",
  "catalog",
  "file",
  "departments",
  "content",
  "text",
] as const;

export const ExpertsOnlyReason = z.enum(EXPERTS_ONLY_REASONS);

export type ExpertsOnlyReason = z.infer<typeof ExpertsOnlyReason>;

/**
 * `details` of a 403 `forbidden` from a write: `reason` when `authorizeChange` (or a proposal's
 * own rule, such as "only its author or a reviewer adds commits": `role`) refused, plus `scope`
 * for a token that lacks one (`token-scope`); the access hook's refusals carry `scope` alone (a
 * missing token scope, `MissingScopeDetails`) or no details (the route's role). The edit routes
 * (`previewEdits`, `commitEdits`, operation proposals) add `paths`: the planned paths refused on
 * their own (all of them when only the whole set is refused), or, for a KeyUser's operation
 * proposal across departments (`department`), every planned path. `expertsOnly` says why a KeyUser may not merge,
 * decline or ask back on a proposal that no department approves (ADR-0051).
 */
export const ForbiddenDetails = z.object({
  reason: RefusalReason.optional(),
  paths: z.array(z.string()).optional(),
  scope: TokenScope.optional(),
  expertsOnly: ExpertsOnlyReason.optional(),
});

export type ForbiddenDetails = z.infer<typeof ForbiddenDetails>;
