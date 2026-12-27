import {
  DepartmentId,
  type ForbiddenDetails,
  REFUSAL_REASONS,
  type RefusalReason,
  refKind,
  TOKEN_SCOPES,
  type TokenScope,
} from "@c4visual/api-contract";
import { isSafeWorkspacePath } from "@c4visual/model";
import { ApiProblem } from "../errors.ts";
import { hasRole, type Role } from "./roles.ts";

// The one authorization function of workspace content (ADR-0021 "One authorization function"):
// every write route, MCP tool, git hook and the interview calls `authorizeChange`; no channel
// allows what it refuses. A workflow step's floor beside it only narrows: "Experts and admins only"
// goes through `requireReviewer`, "REST only" through `requireRest`; ADR-0021 (update 2026-12-24)
// lists the floors that stay with their step.

/**
 * How a request reached the server. The server derives it from the endpoint (the route's
 * descriptor, `transportOf` in auth/access.ts); a client never sends it (ADR-0021).
 */
export const TRANSPORTS = ["rest", "mcp", "git", "interview"] as const;

export type Transport = (typeof TRANSPORTS)[number];

/** What a caller does with workspace content. */
export const CHANGE_ACTIONS = ["read", "propose", "commit", "merge"] as const;

export type ChangeAction = (typeof CHANGE_ACTIONS)[number];

/**
 * Scopes of an API token (ADR-0024, `@c4visual/api-contract`): they cap the owner's rights. A
 * session carries all of them; a token those it was created with (`api_tokens.scopes`).
 */
export { TOKEN_SCOPES, type TokenScope };

/** The token scope each action needs: a merge changes `main`, so it needs `commit`. */
export const ACTION_SCOPE: Readonly<Record<ChangeAction, TokenScope>> = {
  read: "read",
  propose: "propose",
  commit: "commit",
  merge: "commit",
};

/**
 * A transport-bound grant (ADR-0021): rights on one department's `departments/<id>/**` over one
 * transport, without a role. ADR-0017 interview invitations become `read` and `propose` over
 * `interview`, until the interview is submitted, cancelled or expired (the grant source returns
 * live grants only).
 */
export interface Grant {
  readonly actions: readonly ("read" | "propose")[];
  /** Department id (`vertrieb`): the grant covers `departments/<id>/**`. */
  readonly department: string;
  readonly transport: Transport;
  /**
   * The `originRef` of the proposals the grant lets its holder read (ADR-0023: a grant-only
   * principal sees only its own grant's proposals), e.g. the interview's id. Without it a
   * grant-only principal reads no proposal. `authorizeChange` ignores it.
   */
  readonly originRef?: string;
}

/** Who is acting, as {@link authorizeChange} sees it ({@link principalFromAuth}). */
export interface Principal {
  readonly userId: string;
  /** The highest effective role; `null` for a user without one (e.g. an interview invitee). */
  readonly role: Role | null;
  /** Departments of the user's effective keyuser grants, sorted. */
  readonly departments: readonly string[];
  /** Token scopes; a session has all of them. */
  readonly scopes: readonly TokenScope[];
  /** Grants bound to the transport the principal was built for. */
  readonly grants: readonly Grant[];
  /** The API token the request authenticated with; `null` for a session. For the audit. */
  readonly tokenId: string | null;
}

/** What {@link principalFromAuth} reads: an `AuthContext` fits, as does a `Principal`. */
export interface PrincipalSource {
  readonly userId: string;
  readonly role: Role | null;
  readonly departments: readonly string[];
  /** Absent: all scopes, as for a session. */
  readonly scopes?: readonly TokenScope[] | undefined;
  /** Absent: none. Access control loads them on `grantAware` routes. */
  readonly grants?: readonly Grant[] | undefined;
  readonly tokenId?: string | null | undefined;
}

/**
 * The principal of an authenticated request on an endpoint of `transport` (from the route, never
 * from the request): role, departments, token scopes and only the grants bound to `transport`.
 */
export function principalFromAuth(auth: PrincipalSource, transport: Transport): Principal {
  return {
    userId: auth.userId,
    role: auth.role,
    departments: auth.departments,
    scopes: auth.scopes ?? TOKEN_SCOPES,
    grants: (auth.grants ?? []).filter((grant) => grant.transport === transport),
    tokenId: auth.tokenId ?? null,
  };
}

/**
 * A catalog file whose change is departments' maintenance of Stammdaten groups (ADR-0026) and
 * their description of the fields of their data (ADR-0041), and nothing else: every edit there
 * comes from a `setMaintainedBy` or a key-user field operation the server planned itself
 * (`write/maintained-by.ts`: from its own plan of a request's operations, or from the replay of a
 * proposal's stored operations). Never taken from a request.
 */
export interface MaintainedByChange {
  /** A workspace path under `catalog/`. */
  readonly path: string;
  /**
   * Department ids (`vertrieb`) the `setMaintainedBy` operations on the file name: every one
   * must be in the scope checked.
   */
  readonly departments: readonly string[];
  /**
   * ADR-0041: per field operation on the file (`addField`, `setElementField` on a field), the
   * department ids whose data its target is (the groups they maintain, the records their own
   * process steps write), sorted, each list once: one of every list must be in the scope checked.
   * Absent or empty without field operations.
   */
  readonly fields?: readonly (readonly string[])[] | undefined;
}

/**
 * Whether a {@link MaintainedByChange} lets `departments` (the scope checked: a role's departments
 * or the grants') change its file: every department `setMaintainedBy` names is among them, and
 * so is one department of every field operation's list (ADR-0026, ADR-0041).
 */
export function exceptionAllows(
  change: Pick<MaintainedByChange, "departments" | "fields">,
  departments: ReadonlySet<string>,
): boolean {
  return (
    change.departments.every((id) => departments.has(id)) &&
    (change.fields ?? []).every((ids) => ids.some((id) => departments.has(id)))
  );
}

/** One authorization question. */
export interface ChangeRequest {
  readonly action: ChangeAction;
  /**
   * The ref read or written: for `propose` the proposal's target, for `merge` the ref the
   * proposal merges into. Writes go to `main` or `scenario/<slug>` only; a `read` may name any ref
   * or commit. Omitted: `read` and `propose` skip the ref check, `commit` and `merge` are refused.
   */
  readonly target?: string | undefined;
  /** Workspace paths read (an overlay) or changed, as given; normalized here. */
  readonly paths: readonly string[];
  /** The endpoint's transport, never taken from a request. */
  readonly transport: Transport;
  /**
   * The ADR-0026 and ADR-0041 exceptions: catalog `paths` whose change is a `setMaintainedBy` of
   * the named departments and key-user field operations on their data alone. For a `propose`
   * below the role `expert` such a path counts as a path of those departments
   * ({@link exceptionAllows}), over every transport but `git`. Entries for other paths are
   * ignored.
   */
  readonly maintainedBy?: readonly MaintainedByChange[] | undefined;
  /**
   * ADR-0046: the change is exactly one `setProcessReviewStatus` the server planned itself
   * (`write/review-status.ts`), never taken from a request. A `commit` over `rest` by a KeyUser
   * is then allowed on paths of the KeyUser's departments, as a `propose` would be.
   */
  readonly reviewStatus?: boolean | undefined;
  /**
   * ADR-0051: the merge changes nothing but documents of this department (its id), as the server found by comparing the
   * target with the merge result (`proposals/document-approval.ts`), never taken from a request. A `merge` over `rest`
   * from a KeyUser's session is then allowed when the department is one of theirs and holds every path.
   */
  readonly documentsOf?: string | undefined;
}

/**
 * Why {@link authorizeChange} refuses: the contract's `REFUSAL_REASONS`, so that clients name
 * each reason (`details.reason` of a 403 `forbidden`).
 */
export { REFUSAL_REASONS, type RefusalReason };

export type Authorization =
  { readonly allowed: true } | { readonly allowed: false; readonly reason: RefusalReason };

/** The least role of each action (ADR-0008, ADR-0021). */
const ACTION_ROLE: Readonly<Record<ChangeAction, Role>> = {
  read: "viewer",
  propose: "keyuser",
  commit: "expert",
  merge: "expert",
};

/**
 * Transports each action may use: AI and MCP always propose (invariant 10), the interview reads
 * and proposes, direct commits come over REST or a git push, merges from the web app.
 */
const ACTION_TRANSPORTS: Readonly<Record<ChangeAction, readonly Transport[]>> = {
  read: TRANSPORTS,
  propose: TRANSPORTS,
  commit: ["rest", "git"],
  merge: ["rest"],
};

const ALLOWED: Authorization = { allowed: true };

function refuse(reason: RefusalReason): Authorization {
  return { allowed: false, reason };
}

/**
 * A department id is a DSL identifier (spec §2) and the name of its `departments/<id>/` folder.
 * The rule is the contract's `DepartmentId`, so role mappings accept exactly the ids grants match.
 */
export function isDepartmentId(value: string): boolean {
  return DepartmentId.safeParse(value).success;
}

/**
 * A workspace-relative file path in canonical POSIX form (`departments/einkauf/prozesse.c4v`),
 * or `null` if it is not a safe path to a file inside the workspace. Backslashes count as
 * separators; empty and `.` segments are dropped. Rejected: absolute paths (`/x`,
 * `\\server\share`) and whatever `isSafeWorkspacePath` from `@c4visual/model` rejects in the
 * canonical form: empty paths, drive letters and any other `:`, any `..` segment (even one that
 * would stay inside), control characters, a segment that is `.git` or one of its NTFS/HFS+ aliases
 * (trailing spaces or dots, `git~1`, HFS-ignorable code points) in any letter case, and
 * paths longer than `MAX_PATH_LENGTH` (512) characters.
 * Letter case is otherwise kept: git paths and department ids are case-sensitive.
 */
export function normalizeWorkspacePath(path: string): string | null {
  const posix = path.replaceAll("\\", "/");
  if (posix.startsWith("/")) return null;
  const canonical = posix
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".")
    .join("/");
  return isSafeWorkspacePath(canonical) ? canonical : null;
}

/** The department whose folder holds a canonical path (`departments/<id>/<file>`), else `null`. */
export function departmentOf(path: string): string | null {
  const [root, department, ...rest] = path.split("/");
  return root === "departments" && department !== undefined && rest.length > 0 ? department : null;
}

/** Writes land on `main` or a scenario; proposals, snapshots and commit ids are not targets. */
function isWriteTarget(target: string): boolean {
  const kind = refKind(target);
  return kind === "main" || kind === "scenario";
}

function refAllowed(action: ChangeAction, target: string | undefined): boolean {
  if (action === "read") return true;
  if (target === undefined) return action === "propose";
  return isWriteTarget(target);
}

/**
 * Whether `principal` may do `request` (ADR-0021, ADR-0008, ADR-0024):
 *
 * - `read`: viewer and up, any ref.
 * - `propose` to `main` or `scenario/*`: keyusers on paths of their departments
 *   (`departments/<id>/**`, matched by segment), experts and admins on any workspace path.
 * - `commit` to `main` or `scenario/*`: experts and admins, over `rest` or `git`.
 * - `merge` into `main` or `scenario/*`: experts and admins, over `rest`.
 * - A grant adds `read` and `propose` over its transport, on `main` only, with changed paths
 *   inside its department, to a principal without a role and to one with a role alike: a keyuser
 *   of `einkauf` invited to the Vertrieb interview proposes on `departments/vertrieb/**` there.
 *   Role and grants are checked one after the other, not merged: one request's paths lie within
 *   the role's departments or within the grants' departments. A grant's `read` sees the whole
 *   model, as the interview needs the catalog; paths it names (an overlay) must lie in the
 *   department.
 * - A token never acts over `interview` (`transport`), before role or grant rights count.
 * - Token scopes cap all of it: a `[read, propose]` token never commits or merges.
 * - The `setMaintainedBy` exception (ADR-0026): a `propose` may also change a `catalog/` path of
 *   `request.maintainedBy` when every department named there is in the scope checked (the role's
 *   departments, or the grants' departments), never over `git`. The caller vouches that the
 *   file's change comes from `setMaintainedBy` operations alone (`write/maintained-by.ts`).
 * - The field exception (ADR-0041), on the same entries: a `propose` may also change a
 *   `catalog/` path whose change comes from key-user field operations alone when one department
 *   of every field operation's list is in the scope checked ({@link exceptionAllows}).
 * - The review status exception (ADR-0046): a `commit` with `request.reviewStatus` (one
 *   `setProcessReviewStatus` the server planned) by a KeyUser over `rest`, onto `main` or a
 *   scenario, with every path in `departments/<id>/**` of the KeyUser's departments; the token
 *   scope `commit` still applies. Grants never commit.
 * - The documents of a department (ADR-0051): a `merge` with `request.documentsOf` (the server found nothing else in it) by a
 *   KeyUser of that department over `rest`, from a session, into `main` or a scenario, with every path in
 *   `departments/<id>/**` of that department. Grants never merge.
 *
 * Every path must pass {@link normalizeWorkspacePath}, for every role (`path`). The checks run in
 * this order, and the first failure is the reason: `path`, `transport` (a token on interview, or
 * the action never travels
 * over it), `ref`, then the role's right (`token-scope`, `department`), then the grants
 * (`role` without one for the action, then `transport`, `token-scope`, `ref`, `department`).
 * When the role covers the action but refuses on `department`, a grant may still allow it; if
 * none does, the reason is the role's (`department`).
 */
export function authorizeChange(principal: Principal, request: ChangeRequest): Authorization {
  const paths: string[] = [];
  for (const path of request.paths) {
    const canonical = normalizeWorkspacePath(path);
    if (canonical === null) return refuse("path");
    paths.push(canonical);
  }
  const { action, target, transport } = request;
  // ADR-0024: tokens never act through an interview, even with a role or invitation.
  if (transport === "interview" && principal.tokenId !== null) return refuse("transport");
  if (!ACTION_TRANSPORTS[action].includes(transport)) return refuse("transport");
  if (!refAllowed(action, target)) return refuse("ref");
  const scoped = principal.scopes.includes(ACTION_SCOPE[action]);
  const exempt = action === "propose" ? maintainedByPaths(request, paths) : NO_EXEMPTIONS;

  // The role's verdict; a refusal on department scope still lets a grant decide.
  let roleRefusal: RefusalReason | null = null;
  const { role } = principal;
  // ADR-0046: a KeyUser commits the review status of the own department's processes.
  if (
    action === "commit" &&
    request.reviewStatus === true &&
    role !== null &&
    hasRole(role, "keyuser") &&
    !hasRole(role, "expert")
  ) {
    // From a session only: a KeyUser's token never has `commit`; one kept from an earlier
    // Expert role does not count (#424).
    if (!scoped || principal.tokenId !== null) return refuse("token-scope");
    return inDepartments(paths, principal.departments, NO_EXEMPTIONS)
      ? ALLOWED
      : refuse("department");
  }
  // ADR-0051: a KeyUser approves the own department's documents, from a session only as above.
  if (
    action === "merge" &&
    request.documentsOf !== undefined &&
    role !== null &&
    hasRole(role, "keyuser") &&
    !hasRole(role, "expert")
  ) {
    if (!scoped || principal.tokenId !== null) return refuse("token-scope");
    return principal.departments.includes(request.documentsOf) &&
      inDepartments(paths, [request.documentsOf], NO_EXEMPTIONS)
      ? ALLOWED
      : refuse("department");
  }
  if (role !== null && hasRole(role, ACTION_ROLE[action])) {
    if (!scoped) return refuse("token-scope");
    if (action !== "propose" || hasRole(role, "expert")) return ALLOWED;
    if (inDepartments(paths, principal.departments, exempt)) return ALLOWED;
    roleRefusal = "department";
  }

  const viaGrants = authorizeByGrants(principal, action, target, transport, paths, scoped, exempt);
  if (viaGrants.allowed) return ALLOWED;
  // A role that covers the action names its own refusal; else the grants' reason stands.
  return roleRefusal === null ? viaGrants : refuse(roleRefusal);
}

/**
 * The role floor of a workflow step for Experts and admins only, where {@link authorizeChange} has no
 * action for the step or is asked besides. `message` names the step.
 *
 * @throws ApiProblem `forbidden` (`reason` `role`)
 */
export function requireReviewer(principal: Pick<Principal, "role">, message: string): void {
  if (principal.role === null || !hasRole(principal.role, "expert")) {
    throw new ApiProblem("forbidden", message, { reason: "role" } satisfies ForbiddenDetails);
  }
}

/**
 * A step of the web app only: refused over MCP, git and the interview. `message` names the step.
 *
 * @throws ApiProblem `forbidden` (`reason` `transport`)
 */
export function requireRest(transport: Transport, message: string): void {
  if (transport !== "rest") {
    throw new ApiProblem("forbidden", message, { reason: "transport" } satisfies ForbiddenDetails);
  }
}

/**
 * Catalog paths and what their only change asks of the scope: the departments whose maintenance
 * it is (ADR-0026) and the department lists of its field operations (ADR-0041).
 */
type Exemptions = ReadonlyMap<string, Pick<MaintainedByChange, "departments" | "fields">>;

const NO_EXEMPTIONS: Exemptions = new Map();

/**
 * The `maintainedBy` entries of a request that may widen it (ADR-0026): canonical `catalog/` paths
 * among the request's (canonical) `paths`, with at least one department; none over `git`.
 */
function maintainedByPaths(
  request: Pick<ChangeRequest, "maintainedBy" | "transport">,
  paths: readonly string[],
): Exemptions {
  if (request.maintainedBy === undefined || request.transport === "git") return NO_EXEMPTIONS;
  const named = new Set(paths);
  const exempt = new Map<string, { departments: string[]; fields: (readonly string[])[] }>();
  for (const change of request.maintainedBy) {
    const path = normalizeWorkspacePath(change.path);
    if (path === null || !isCatalogPath(path) || !named.has(path)) continue;
    const fields = change.fields ?? [];
    if (change.departments.length === 0 && fields.length === 0) continue;
    // A field operation without a department vouches for nobody: the file is judged by its path.
    if (fields.some((ids) => ids.length === 0)) continue;
    const entry = exempt.get(path) ?? { departments: [], fields: [] };
    entry.departments.push(...change.departments);
    entry.fields.push(...fields);
    exempt.set(path, entry);
  }
  return exempt;
}

/** A canonical path under `catalog/`. */
function isCatalogPath(path: string): boolean {
  const [root, ...rest] = path.split("/");
  return root === "catalog" && rest.length > 0;
}

/**
 * Whether every (canonical) path lies in `departments/<id>/**` of one of `departments`, or is a
 * catalog path of `exempt` that {@link exceptionAllows} for `departments` (ADR-0026, ADR-0041).
 */
function inDepartments(
  paths: readonly string[],
  departments: Iterable<string>,
  exempt: Exemptions,
): boolean {
  const allowed = new Set(departments);
  return paths.every((path) => {
    const department = departmentOf(path);
    if (department !== null) return allowed.has(department);
    const maintained = exempt.get(path);
    return maintained !== undefined && exceptionAllows(maintained, allowed);
  });
}

/**
 * The paths of a `propose` that the department scope `departments` does not cover, as
 * {@link authorizeChange} judges them for a role below `expert` or a grant: neither in
 * `departments/<id>/**` of one of `departments` nor a catalog path whose `maintainedBy` entries
 * the ADR-0026 and ADR-0041 exceptions allow for them (never over `git`). A path that fails
 * {@link normalizeWorkspacePath} is outside. The interview evaluator's `scope.ownership` asks this
 * question, so it never copies the rule.
 */
export function pathsOutsideDepartments(
  paths: readonly string[],
  departments: Iterable<string>,
  request: Pick<ChangeRequest, "maintainedBy" | "transport">,
): string[] {
  const canonical = paths.map((path) => [path, normalizeWorkspacePath(path)] as const);
  const exempt = maintainedByPaths(
    request,
    canonical.flatMap(([, path]) => (path === null ? [] : [path])),
  );
  const allowed = [...departments];
  return canonical
    .filter(([, path]) => path === null || !inDepartments([path], allowed, exempt))
    .map(([path]) => path);
}

/** The grants' verdict (see {@link authorizeChange}), on already canonical paths. */
function authorizeByGrants(
  principal: Principal,
  action: ChangeAction,
  target: string | undefined,
  transport: Transport,
  paths: readonly string[],
  scoped: boolean,
  exempt: Exemptions,
): Authorization {
  if (action !== "read" && action !== "propose") return refuse("role");
  const forAction = principal.grants.filter((grant) => grant.actions.includes(action));
  if (forAction.length === 0) return refuse("role");
  const grants = forAction.filter((grant) => grant.transport === transport);
  if (grants.length === 0) return refuse("transport");
  if (!scoped) return refuse("token-scope");
  if (target !== undefined && refKind(target) !== "main") return refuse("ref");
  return inDepartments(
    paths,
    grants.map((grant) => grant.department),
    exempt,
  )
    ? ALLOWED
    : refuse("department");
}
