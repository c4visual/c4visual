# Token setup availability metadata

describeSession includes the actual configured mcpOAuth boolean in login/session/identity answers,
alongside gitHttp, so token setup copy never advertises disabled OAuth sign-in. This is only public
installation capability metadata: no role, scope, cookie, password, OAuth grant or endpoint behavior
changes. AuthRouteDependencies defaults the optional test/dependency input off; buildApp always
passes config.mcpOAuth. Existing roleless workspace-language privacy is unchanged. auth.test.ts
checks both configurations and all three answer paths against real app config.

### Private archived scenarios

`GET /api/v1/scenarios/archived` is Expert/admin + `read`, separate from `/refs`. One batched
`listRefHeads([SCENARIO_ARCHIVE_PREFIX])` supplies generations and the original peeled commit.
New archives use a trusted `authorOf` signature in a hidden annotated Git object; legacy raw
archives have `archivedAt: null`, never the commit date or a prunable audit-row fallback.
`POST /api/v1/scenarios/:slug/restore` is Expert/admin + `commit`, under the existing target lock.
It checks the requested generation/head and main ancestry, then `restoreBranch` atomically verifies
the exact source object and creates the absent original name. The archive stays; occupied names
and changed sources are refused without mutation. No compile/content write or SQL migration.
Audit is the existing best-effort post-ref `ref-update`, origin `ref`, old null/new archived head;
a process stop after Git can miss that event, but cannot lose the durable archive date. A restore
records a new branch creation for the existing audit-based proposal association rule. A missing
or pruned creation audit keeps that rule's existing historical-proposal fallback; no cross-store
recovery is added. New coverage:
`test/scenario-archives.test.ts` (privacy, permissions, legacy/generations, lifecycle, concurrent
restore, exact refusals and audit-failure behavior). ADR-0004 records the Notes-authorized private
list exception; clone, mirror, advertisements and ordinary ref kinds remain unchanged.
