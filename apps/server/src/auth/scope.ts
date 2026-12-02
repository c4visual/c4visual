import { authorizeChange, principalFromAuth } from "./permissions.ts";
import type { Role } from "./roles.ts";

export { isDepartmentId, normalizeWorkspacePath } from "./permissions.ts";

/** What {@link canWritePaths} needs to know about the caller (an `AuthContext` fits). */
export interface WriteScope {
  readonly role: Role | null;
  /** Departments of the caller's keyuser grants. */
  readonly departments: readonly string[];
}

/**
 * Whether the caller may change all of `paths` (ADR-0008, overview §6): experts and admins any
 * file in the workspace, keyusers only files under `departments/<id>/` of their own departments,
 * viewers (and users without a role) nothing. Department ids match exactly, by path segment, so
 * `departments/einkauf_alt/` is not part of `einkauf`. A path that `normalizeWorkspacePath`
 * rejects is denied for every role. An empty list is allowed for keyusers and above.
 *
 * The department scope of `authorizeChange` (a `propose` over REST, no ref, no grants), which
 * every write route calls itself (ADR-0021); kept for callers that ask only about paths.
 */
export function canWritePaths(user: WriteScope, paths: readonly string[]): boolean {
  const { role, departments } = user;
  const principal = principalFromAuth({ userId: "", role, departments }, "rest");
  return authorizeChange(principal, { action: "propose", paths, transport: "rest" }).allowed;
}
