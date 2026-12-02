import { z } from "zod";
import { ApiTokenOwner, ResourceId } from "./api-tokens";
import { IsoDateTime } from "./primitives";
import { DepartmentId, RoleMapping } from "./role-mappings";
import { UserRole } from "./roles";

// Direct role assignments (ADR-0008): a role given to one person, whatever their IdP groups
// say, plus a department for KeyUsers. Admins only, from a login session only (ADR-0024). The
// offboarding actions of the admins: remove a leaver's direct roles and revoke all their tokens.

/**
 * A person as the admins' pages name them: the display name and email of their last sign-in
 * (`null` if the IdP sent none), when that was (`null`: never), and `local` for the local
 * bootstrap admin (`C4V_ADMIN_*`), whose admin assignment comes back at its next sign-in.
 * `visitor: true` for the shared visitor of a public demo (ADR-0037), whom the app names in the
 * admin's language; left out for everyone else.
 */
export const AdminUser = ApiTokenOwner.extend({
  local: z.boolean(),
  visitor: z.literal(true).optional(),
});

export type AdminUser = z.infer<typeof AdminUser>;

/**
 * One direct assignment. `department` is the stored department id: set for KeyUser assignments
 * (one made before this route existed may name none), `null` for the other roles.
 */
export const RoleAssignment = z.object({
  id: z.uuid(),
  user: AdminUser,
  role: UserRole,
  department: z.string().nullable(),
  createdAt: IsoDateTime,
});

export type RoleAssignment = z.infer<typeof RoleAssignment>;

/**
 * Answer of `listRoleAssignments`: every direct assignment, sorted by user id, role, then
 * department (none first), and every known user (everyone who signed in once, oldest first), for
 * the "Rolle zuweisen" dialog.
 */
export const RoleAssignmentsResponse = z.object({
  assignments: z.array(RoleAssignment),
  users: z.array(AdminUser),
});

export type RoleAssignmentsResponse = z.infer<typeof RoleAssignmentsResponse>;

/**
 * Body of `createRoleAssignment`: which user gets which role. The department rule of the role
 * mappings: a `keyuser` assignment names its department, every other role names none (`null` or
 * left out). The same user, role and department twice is `conflict`; an unknown user `not_found`.
 */
export const CreateRoleAssignmentRequest = z
  .strictObject({
    userId: z.uuid(),
    role: UserRole,
    department: DepartmentId.nullish(),
  })
  .refine((body) => (body.role === "keyuser") === (body.department != null), {
    path: ["department"],
    message: "is required for keyuser assignments and not allowed for other roles",
  });

export type CreateRoleAssignmentRequest = z.infer<typeof CreateRoleAssignmentRequest>;

/** Path params of `deleteRoleAssignment`. */
export const RoleAssignmentParams = z.strictObject({ id: ResourceId });

export type RoleAssignmentParams = z.infer<typeof RoleAssignmentParams>;

/**
 * Path params of `revokeUserApiTokens` and `endUserSessions`: the user id (an unknown one is
 * `not_found`).
 */
export const UserParams = z.strictObject({ id: ResourceId });

export type UserParams = z.infer<typeof UserParams>;

/** Answer of `revokeUserApiTokens`: how many tokens were revoked (0 when there were none). */
export const RevokeUserApiTokensResponse = z.object({ revoked: z.int().min(0) });

export type RevokeUserApiTokensResponse = z.infer<typeof RevokeUserApiTokensResponse>;

/**
 * Answer of `endUserSessions`: how many login sessions were ended (0 when the person had
 * none open).
 */
export const EndUserSessionsResponse = z.object({ ended: z.int().min(0) });

export type EndUserSessionsResponse = z.infer<typeof EndUserSessionsResponse>;

/**
 * Answer of `userAccess` (the person-centred access view for offboarding): what the server
 * knows of one person beyond the lists of direct roles and tokens. `groups` are the IdP groups
 * (or app roles) of their last sign-in, sorted (none for the local admin or a person who never
 * signed in with groups); `mappings` the role mappings matching one of them, sorted as
 * `listRoleMappings` sorts (group, role, department), which give the person their role in addition
 * to any direct assignment, also on their API tokens; `sessions` the login sessions still open
 * (not yet expired).
 */
export const UserAccess = z.object({
  user: AdminUser,
  groups: z.array(z.string()),
  mappings: z.array(RoleMapping),
  sessions: z.int().min(0),
});

export type UserAccess = z.infer<typeof UserAccess>;
