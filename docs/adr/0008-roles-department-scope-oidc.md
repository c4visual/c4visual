# ADR-0008: Roles, department scope and OIDC

- **Status:** Accepted; extended by [ADR-0017](0017-interview-assistant.md) (interview invitations),
  [ADR-0021](0021-one-write-path.md) (`authorizeChange`, transport-bound grants, `grantAware`
  routes), [ADR-0023](0023-change-proposal-workflow.md) (proposal permissions) and
  [ADR-0024](0024-api-tokens-and-git-access.md) (API tokens with scopes for every role); amended by
  [ADR-0026](0026-keyuser-maintained-by.md) (KeyUser operation proposals may toggle their own
  department in a catalog group's `maintainedBy`) and by
  [ADR-0041](0041-keyuser-fields-of-department-data.md) (KeyUser operation
  proposals may add and describe the fields of their department's data); extended by
  [ADR-0038](0038-local-accounts.md) (local accounts managed by an admin, for
  installs without a company login); amended by
  [ADR-0051](0051-departments-approve-their-own-documents.md) (a KeyUser merges a proposal that changes nothing but
  documents of the own department)
- **Date:** 2026-11-04

## Context

Three user groups (Management, KeyUsers, Experts) plus admins use one install per company. Most
target SMEs run Microsoft 365 (Entra ID); some run only on-prem Active Directory.

## Decision

- **Roles:** `viewer` (Management), `keyuser`, `expert`, `admin`.
- **Everyone reads the whole company model**, on all refs (transparency).
- **KeyUsers are scoped to departments:** they may propose changes only to files under
  `departments/<id>/**` of their departments. Shared elements are requested via `local`
  declarations.
- **KeyUsers approve their department's own documents:** they merge a proposal that changes nothing else
  ([ADR-0051](0051-departments-approve-their-own-documents.md), 2026-12-27).
- **Experts** commit, merge, upload and manage scenarios and snapshots. **Admins** manage users,
  role mapping, departments, settings and AI enablement.
- **Login via OpenID Connect** (Authorization Code + PKCE, `openid-client`): an Entra ID preset, plus
  any OIDC IdP (Keycloak, Authentik, ADFS for on-prem AD). IdP groups map to roles and departments.
  A local bootstrap admin (env vars) handles first setup and break-glass access.
  *Update 2026-11-14 ([ADR-0038](0038-local-accounts.md)):* an install without a company
  login also has **local accounts** that an admin creates in the app (user name and password,
  `C4V_LOCAL_ACCOUNTS`, on by default only without OIDC). Their roles are direct role
  assignments; nothing else in this ADR changes.
- Server-side sessions in PostgreSQL; API tokens for CLI and MCP clients.
- **Audience modes are not security.** Authorization is enforced in API routes and MCP tools.

## Consequences

- No per-field confidentiality in v0: any logged-in user can read everything. If that's needed later
  (costs, contracts, HR processes), a new ADR must cover filtering in the API, search, exports and
  MCP.
- Department scope is cheap to enforce because ownership is path-based (ADR-0003).

## Alternatives considered

- **Roles + confidential data:** stronger, but needs filtering everywhere from day one.
- **Login + view presets only:** simplest, but any logged-in user could change anything.
