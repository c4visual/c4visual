import { z } from "zod";
import { ResourceId } from "./api-tokens";
import { IsoDateTime } from "./primitives";
import { UserRole } from "./roles";

// Role mappings (ADR-0008): IdP group (or app role value) → role, plus a department for KeyUsers.
// Admin only, from a login session only (ADR-0024).

/**
 * A department id as a grant stores it: a DSL identifier (spec §2, at most 64 characters) and the
 * name of its `departments/<id>/` folder, e.g. `einkauf`. Role mappings take the plain id, not the
 * org key: they configure grants for departments the model may not declare yet.
 *
 * Any DSL identifier passes, also one off the `lower_snake_case` convention such as `Einkauf`: the
 * convention is a spec convention (C4V-ID-002 is info only), not a rule, so the contract takes
 * every department id a workspace can declare. Only the admin dialog in the web app insists on
 * the convention for new mappings; scripts calling the routes may use any identifier.
 * The pattern also lets reserved keywords such as `department` through, which no workspace can
 * declare; only the dialog rejects them (`typedDepartmentProblem`).
 */
export const DepartmentId = z
  .string()
  .regex(
    /^[A-Za-z_][A-Za-z0-9_]{0,63}$/,
    "must be a department id (A-Z a-z 0-9 _, not starting with a digit)",
  );

/** The IdP group id or name, or the app role value, exactly as the groups claim carries it. */
export const RoleMappingGroup = z.string().trim().min(1).max(256);

/**
 * Body of `createRoleMapping`. The department rule: a `keyuser` mapping names its department,
 * every other role names none (`null` or left out). The same group, role and department twice is
 * `conflict`.
 */
export const CreateRoleMappingRequest = z
  .strictObject({
    group: RoleMappingGroup,
    role: UserRole,
    department: DepartmentId.nullish(),
  })
  .refine((body) => (body.role === "keyuser") === (body.department != null), {
    path: ["department"],
    message: "is required for keyuser mappings and not allowed for other roles",
  });

export type CreateRoleMappingRequest = z.infer<typeof CreateRoleMappingRequest>;

/** One mapping; `department` is set exactly for `keyuser` mappings. */
export const RoleMapping = z.object({
  id: z.uuid(),
  group: z.string(),
  role: UserRole,
  department: DepartmentId.nullable(),
  createdAt: IsoDateTime,
});

export type RoleMapping = z.infer<typeof RoleMapping>;

/** Answer of `listRoleMappings`: sorted by group, role, then department (none first). */
export const RoleMappingsResponse = z.object({ mappings: z.array(RoleMapping) });

export type RoleMappingsResponse = z.infer<typeof RoleMappingsResponse>;

/** Path params of `deleteRoleMapping`. */
export const RoleMappingParams = z.strictObject({ id: ResourceId });

export type RoleMappingParams = z.infer<typeof RoleMappingParams>;
