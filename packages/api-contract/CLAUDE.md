# @c4visual/api-contract

The REST contract between `apps/web` and `apps/server`: zod schemas for requests and responses,
and route descriptors (`ROUTES` in `src/routes.ts`) with their required role and token scope. It
also holds the MCP draft tools' schemas (ADR-0022). It depends only on zod (4.x) and
`packages/model`: no Fastify, no React, no DOM or Node APIs, no SDK/provider types.

## Rules

- **Routes** live under `/api/v1`; a breaking change needs a new version prefix.
- **Every descriptor states its role** (`viewer`, `keyuser`, `expert`, `admin`, `public` for no
  session, or the identity-only `authenticated`, which is no `UserRole`: `roleAllows("viewer",
  null)` stays false) **and its `tokenScope`** (`read`, `propose`, `commit`, or `none` for
  session-only and public, ADR-0024). The server enforces both generically; the web app uses
  `roleAllows` only to hide actions. `test/routes.test.ts` pins every route's scope.
- A route whose scope depends on the body declares the lowest scope; its handler refuses the
  higher case with 403 `forbidden` and `MissingScopeDetails { scope }`.
- `grantAware: true` (ADR-0021, ADR-0023) admits a grant-only principal (an ADR-0017 invitee) for
  its own grant's proposals; the handler decides with `authorizeChange`.
- Token, role-mapping, role-assignment, audit and admin-token routes are session-only: a token
  never lists, creates or revokes tokens or touches access settings (403 `session_required`).
- **`once: true`** (#939) marks a save that must not come in twice when its answer gets lost: the web app names it in the
  `REPEAT_HEADER` and asks `requestOutcome` how it ended; the server runs an id once and keeps its answer in memory
  for some minutes (`src/repeats.ts`). **Never** for `createReaderReport` (it would tie a person to a report, ADR-0052), nor for
  a route whose answer is a secret (`createApiToken`, `createLocalAccount`, `resetLocalAccountPassword`), nor for a
  `public` one. A route that saves with a `POST` is `once`, or stands with its reason in `test/routes.test.ts`.
- **The ref is in the path** (`/api/v1/refs/:ref/…`, URL-encoded: `scenario%2Ferp-2027`) and
  every per-ref answer carries its `commit`, so responses cache per commit. `:ref` is a `RefName`
  or a full `CommitId`.
- **Write schemas name their ref kinds positively** (`WritableRef`, `UploadRef`, `EditableRef`,
  `ScenarioSource`, `SnapshotSource`), so none takes a `demo/*` ref (ADR-0035); every non-GET
  route with a `:ref` refuses a snapshot and a commit id, and no route moves or deletes a snapshot
  (`test/snapshots.test.ts`).
- **One error shape:** `ApiError { code, message, details? }` with codes from `API_ERROR_CODES`.
  Never rename or reuse a code; append new ones at the end (`test/errors.test.ts` pins a status
  per code). The same append-only rule holds for value sets such as `OIDC_LOGIN_ERRORS`, origins,
  `INVALID_IMPORT_REASONS` and the import issue codes.
- `errors` on a descriptor lists route-specific codes; the generic ones are implied
  (`routeErrorCodes`); the server checks thrown `ApiProblem`s against it.
- **Request schemas are strict objects:** unknown keys are `bad_request`. Query lists use
  `queryList` (`?x=a` and `?x=a&x=b` both parse to arrays).
- **Don't re-model model types in zod.** Model payloads and value types are `z.custom<T>()` with
  a shallow check (`CompanyModelSchema`, `ModelElementSchema`, `DiagnosticSchema`,
  `ModelDiffSchema`, `WorkspaceSettingChangeSchema`, `ElementKeySchema`, `OrgKeySchema`, `SeveritySchema`,
  `DiagnosticCodeSchema`). Exception: authored inputs (`EditOperationSchema`,
  `ProcessDescriptionSchema`) are full strict schemas whose output type is tested equal to the
  model's with `expectTypeOf`; a new model edit variant fails `test/edits.test.ts` until added.
- **Origins never come from a client** except `CLIENT_ORIGINS` (`editor`, `form`, `bpmn`,
  `review`, `upload`); the server sets the rest from the endpoint. The transport (`rest`, `mcp`,
  `git`, `interview`) is not an origin.
- UI edits are semantic edit operations, never text edits; the server plans them on the ref's
  head. Ordinary edit batches stay 1–50; the interview's 200 bound never widens them.
- **Departments are org keys** (`org:einkauf`) everywhere; only role mappings and assignments take
  the plain `DepartmentId`.
- **Secrets never appear in an answer** except once at creation (`CreatedApiToken.token`, a local
  account's one-time password); audit entries carry field names, never texts, addresses or tried
  user names; no field carries a provider message.
- **Compatibility:** a new field on an existing answer (`Session`, `AuthMethods`,
  `HealthResponse`) is optional, so older servers decode and exact-equality tests keep
  their shape; a missing field means unknown or off, never invented by a client.
- Preferences (audience, locale, theme) are never a permission (ADR-0008).
- No view route: web and VS Code derive views themselves, so no view params, responses or
  copies of the views' value sets belong here.
- **Naming:** contract-owned shapes are a PascalCase schema plus a same-name type (`z.infer` is
  the parsed type; clients send `z.input`, see `RouteInput`); schemas of model-owned types end in
  `Schema` and export no type; value sets are an `UPPER_CASE` tuple plus `z.enum`
  (`REF_KINDS`/`RefKind`); roles are `UserRole` (`model` has `Role`).
- **Server:** `apps/server` registers every route with `addContractRoute`;
  `apps/server/test/contract-routes.test.ts` checks it serves each: add both together.
- **Pinned together:** `test/index.test.ts` pins the exports; `test/routes.test.ts` the table
  (unique paths, params ↔ path, 204 ↔ `NoContent`, 302 ↔ `Redirect`); `test/schemas.test.ts` one
  accepted and one refused payload per route and per `invalid_changes` reason;
  `BRAND_SURFACES` and the tint shares are pinned to `packages/diagram-ui` tokens by
  `apps/web/test/branding-surfaces.test.ts`; `SYSTEM_CATEGORY_DESCRIPTION` to the spec by
  `apps/server/test/interview-category-schema.test.ts`.

## Map

- `src/index.ts`: exports. `src/routes.ts`: `ROUTES`.
- `src/descriptor.ts`: `RouteDescriptor`, `NoContent`, `Redirect`, `routeErrorCodes`,
  request/response types, `routeUrl`, `parseRequest`.
- `src/roles.ts`, `src/scopes.ts`, `src/refusals.ts`: roles and `roleAllows`, token scopes per
  role, `ForbiddenDetails`. `src/errors.ts`: `API_ERROR_CODES`, statuses, `apiError`.
- `src/primitives.ts`, `src/refs.ts`, `src/snapshots.ts`, `src/compare.ts`: ref names, slugs,
  commit ids, `RefInfo`/`compareRefs`, snapshots, compare.
- `src/payloads.ts`, `src/compiled.ts`, `src/compile-pool.ts`: payload checks, model,
  diagnostics, element answers, pool stats.
- Write path: `src/changes.ts`, `src/commits.ts`, `src/edits.ts`, `src/edit-summaries.ts`,
  `src/upload.ts`, `src/import.ts`, `src/file-lists.ts` (the file entries per route, before
  `parseRequest`).
- Proposals and scenarios: `src/proposals.ts`, `src/proposal-review.ts`,
  `src/proposal-refresh.ts`, `src/review-additions.ts`, `src/scenarios.ts`.
- Access and admin: `src/auth.ts`, `src/sign-in.ts`, `src/oauth.ts`, `src/api-tokens.ts`,
  `src/role-mappings.ts`, `src/role-assignments.ts`, `src/local-accounts.ts`, `src/audit.ts`,
  `src/preferences.ts`, `src/audience.ts`.
- Installation: `src/ai-settings.ts`, `src/interview-briefing.ts`, `src/mirror.ts`, `src/mail.ts`, `src/demo.ts`,
  `src/branding.ts`, `src/areas.ts` (append only), `src/colour-profiles.ts` (ADR-0039: `PALETTE_COLOURS`, append only, pinned
  to diagram-ui's tokens by `apps/web/test/colour-palette.test.ts`).
- Interview: `src/interviews.ts`, `src/interview-sessions.ts`, `src/interview-drafts.ts`,
  `src/interview-stream.ts`, `src/interview-submit.ts`, `src/interview-proposals.ts`,
  `src/interview-review.ts`, `src/process-description.ts`, `src/process-draft-summary.ts`.
- `test/*.test.ts`: mostly one file per `src` module.

## Notes

- [Rules](notes/rules.md): read before changing dependencies, paths, roles, errors or model payloads.
- [Naming](notes/naming.md): read before naming a schema, type or value set.
- [Routes (`ROUTES` in `src/routes.ts`)](notes/routes.md): read before adding or changing any route, its role, scope, status or errors; also refs, model, files, workspace, uploads, snapshots, compare, health, sign-in.
- [Helpers](notes/helpers.md): read before changing `RouteDescriptor`, scopes, `routeUrl`, `parseRequest` or `routeErrorCodes`.
- [Errors (`API_ERROR_CODES` in `src/errors.ts`)](notes/errors.md): read before adding an error code or its `details`.
- [Server mapping](notes/server-mapping.md): read before changing how `apps/server` registers contract routes.
- [Tests](notes/tests.md): read before changing what a test pins.
- [API tokens, role mappings and assignments](notes/api-tokens-role-mappings-and-assignments.md): read before changing tokens, mappings, direct roles, user access.
- [Audit log (`src/audit.ts`, ADR-0021, ADR-0024)](notes/audit-log.md): read before adding an audit event type, kind or entry field.
- [Proposals (`src/proposals.ts`, ADR-0023)](notes/proposals.md): read before changing proposals, comments, review, refresh, redaction.
- [Scenarios (`src/scenarios.ts`, ADR-0004, ADR-0008)](notes/scenarios.md): read before changing scenario create, archive, restore or refresh.
- [Changes (`src/changes.ts`, ADR-0021)](notes/changes.md): read before changing `FileChanges`, origins or change-set reasons.
- [Commits (`src/commits.ts`, ADR-0021)](notes/commits.md): read before changing `commitChanges`.
- [Edits (`src/edits.ts`, ADR-0022)](notes/edits.md): read before changing edit operations, previews or `invalid_edit`.
- [Import (`src/import.ts`)](notes/import.md): read before changing the import routes and reasons.
- [Structured process draft input](notes/structured-process-draft-input.md): read before changing `ProcessDescriptionSchema` or its `.describe()` texts.
- [AI installation policy](notes/ai-installation-policy.md): read before changing AI settings, notice, connection check or provider failures.
- [Push mirror status (ADR-0031)](notes/push-mirror-status.md): read before changing the mirror status or sync route.
- [Email notifications (ADR-0036)](notes/email-notifications.md): read before changing mail status, kinds, topics, preferences.
- [Demo company](notes/demo-company.md): read before changing the demo loads or demo refs.
- [Company branding](notes/company-branding.md): read before changing branding or the accent contrast check.
- [Public demo (ADR-0037)](notes/public-demo.md): read before changing the visitor session or public-demo flags.
- [Local accounts (ADR-0038)](notes/local-accounts.md): read before changing local accounts, password rules or their routes.
- [User preferences](notes/user-preferences.md): read before changing stored preferences.
- [MCP sign-in (ADR-0034)](notes/mcp-sign-in.md): read before changing OAuth scopes, consent, request encoding.
- [Interview invitations](notes/interview-invitations.md): read before changing invitation create, start, list or cancel.
- [Interview sessions](notes/interview-sessions.md): read before changing session lifecycle, writer lease, replan states.
- [Submitted interview conversation](notes/submitted-interview-conversation.md): read before changing the scoped post-submit routes or `authenticated` role use.
- [Trusted interview drafts](notes/trusted-interview-drafts.md): read before changing interview draft preview, corrections or process summaries.
- [Scoped participant identity and metadata](notes/scoped-participant-identity-and-metadata.md): read before changing `identitySession` or invitation metadata.
- [Deterministic interview confirmation contracts](notes/deterministic-interview-confirmation-contracts.md): read before changing confirm, submit or interview evidence.
- [Interview stream contract](notes/interview-stream-contract.md): read before changing turn request, SSE events, limits, stop reasons.
- [Interview proposal review](notes/interview-proposal-review.md): read before changing `InterviewProposalReview`.
- [Participant finding comparison compatibility](notes/participant-finding-comparison-compatibility.md): read before changing draft preview findings or their hashing.
- [Interview proposal list display hints](notes/interview-proposal-list-display-hints.md): read before changing response-only names on operation summaries.
- [Build identity](notes/build-identity.md): read before changing `BuildInfo` or `Session.build`.
- [Raw proposal file-range metadata](notes/raw-proposal-file-range-metadata.md): read before changing `ProposalReview.textFiles` or the review ETag.
- [Repository health](notes/repository-health.md): read before changing `HealthResponse.repository`.
- [Expert setup and proposal ordering](notes/expert-setup-and-proposal-ordering.md): read before changing `Session.mcpOAuth`, `compareRefs` or the scenario archive index.
