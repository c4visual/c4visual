# API tokens, role mappings and assignments (`src/api-tokens.ts`, `src/role-mappings.ts`, `src/role-assignments.ts`)

Session-only routes (`tokenScope: none`): a token never lists, creates or revokes tokens and
never touches role mappings, direct role assignments or the admins' token overview (ADR-0024,
403 `session_required`). The token page and the admin screens for role mappings, direct roles and
all tokens use these routes.

- **Tokens** (every role, its own only). `CreateApiTokenRequest { name, expiresInDays?, scopes? }`:
  `name` trimmed, 1-100 (`ApiTokenName`); `expiresInDays` a whole number 1 to
  `API_TOKEN_MAX_DAYS` (365), `API_TOKEN_DEFAULT_DAYS` (90) when left out; `scopes` non-empty and
  distinct, `DEFAULT_TOKEN_SCOPES` (`[read]`) when left out. The schema takes any scope set; the
  server refuses one above the caller's role (`allowedTokenScopes(role)`, the same limits the
  token page offers) with `bad_request` and `details { issues: [{ path: ["scopes", i], message }],
  allowed }`. `ApiToken { id, name, scopes, createdAt, expiresAt, lastUsedAt }` (ISO dates;
  `expiresAt` and `lastUsedAt` nullable) never carries the secret; `CreatedApiToken` adds `token`
  (`ApiTokenSecret`, `c4v_` + 43 base64url characters), shown only in the create answer.
  `ApiTokensResponse { tokens }`: the caller's own, oldest first. Revoking another user's token is
  `not_found`.
- **The admins' token overview** (ADR-0024). `listAllApiTokens` answers `AdminApiTokensResponse
  { tokens }`: every user's tokens, oldest first, expired ones included; `AdminApiToken` is
  `ApiToken` plus `owner` (`ApiTokenOwner { id, displayName, email, lastLoginAt }`, all but `id`
  nullable; `lastLoginAt` the owner's last sign-in, to spot leavers). `revokeAnyApiToken` revokes
  any user's token by id (`ApiTokenParams`); an unknown id is `not_found`.
- **Role mappings** (admins). `CreateRoleMappingRequest { group, role, department? }`: `group`
  (`RoleMappingGroup`) the IdP group id or name or the app role value as the groups claim carries
  it, trimmed, 1-256; `role` a `UserRole`; the department rule: a `keyuser` mapping names its
  department, other roles name none (`null` or left out), else one `bad_request` issue at
  `department`. `DepartmentId` is the plain id of `departments/<id>/` (a DSL identifier, at most 64
  characters), not an org key: a mapping may name a department the model does not declare yet.
  It takes any DSL identifier, also one off the `lower_snake_case` convention (`Einkauf`): the
  convention is no rule, so only the web's add-mapping dialog checks it. The pattern also
  lets reserved keywords such as `department` through, which no workspace can declare; only the
  dialog rejects them (zod reserved-word checks).
  `RoleMapping { id, group, role, department, createdAt }` (`department` `null` unless keyuser);
  `RoleMappingsResponse { mappings }` sorted by group, role, then department (none first). The
  same group, role and department twice is 409 `conflict`. Changes apply at each user's next
  request, with the groups of their last sign-in.
- **Direct role assignments and offboarding** (admins). `RoleAssignmentsResponse
  { assignments, users }`: every `RoleAssignment { id, user, role, department, createdAt }`
  (sorted by user id, role, department, none first; `department` the stored id, `string | null`,
  since assignments made by hand may break the mapping rule) and every known user
  (oldest first) for the create dialog. A user is `AdminUser`: `ApiTokenOwner` plus `local` (the
  local bootstrap admin, whose admin assignment comes back at its next sign-in).
  `CreateRoleAssignmentRequest { userId, role, department? }` has the mapping's department rule
  (one `bad_request` issue at `department`); the same user, role and department twice is 409
  `conflict`, an unknown user 404 `not_found`. `revokeUserApiTokens` (`UserParams { id }`)
  revokes every token of one user and answers `RevokeUserApiTokensResponse { revoked }` (0 when
  there were none); an unknown user is `not_found`.
- **One person's access** (admins, the Personen page). `userAccess` (`UserParams { id }`)
  answers `UserAccess { user, groups, mappings, sessions }`: the `AdminUser`, the IdP groups (or
  app roles) of their last sign-in, sorted and without duplicates (none for the local admin or a
  person who never signed in with groups), the `RoleMapping`s matching one of them exactly, sorted
  as `listRoleMappings` sorts, and the number of login sessions not yet expired. Read only, no
  audit event; an unknown user is `not_found`.
- `:id` (`ApiTokenParams`, `RoleMappingParams`, `RoleAssignmentParams`, `UserParams`) is opaque text (`ResourceId`, a UUID today); an
  unknown id, also one that is not a UUID, is `not_found`.
