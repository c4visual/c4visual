# ADR-0035: A read-only demo beside real data (`refs/demo/*`)

- **Status:** Accepted (following [ADR-0031](0031-push-mirror.md)'s refspecs)
- **Date:** 2026-11-14
- **Amends:** [ADR-0004](0004-app-managed-git-repository.md) (a fifth ref kind beside `main`,
  `scenario/*`, `proposal/*` and `snapshot/*`). Makes one exception to
  [ADR-0021](0021-one-write-path.md): the demo-refs load writes its commits outside the write
  channels (see [Not a write channel](#not-a-write-channel)); every channel still refuses a demo
  ref. Touches [ADR-0024](0024-api-tokens-and-git-access.md) (never cloned or pushed) and
  [ADR-0031](0031-push-mirror.md) (never mirrored) without changing their decisions.
- **Updated:** 2026-12-31: the demo company comes in German or English (see
  [Update 2026-12-31](#update-2026-12-31-the-demo-company-in-german-or-english-1027)).

## Context

The demo company is loadable in an empty install only ("Beispielunternehmen
laden"): the load is refused once any ref exists or a push mirror is configured, and starting over
means new volumes. Option C, a demo browsable read-only next to real data, is this ADR: a company that already works with C4visual wants to show the demo (to a new
department, in a training) without touching its own architecture, its history or its git host.

The demo must not become company data. Its commits must never reach `main`, a scenario, a
proposal or a snapshot; no write channel may change it; and the push mirror, which publishes the
company's refs to its git host, must never carry it.

## Decision

- **A new ref kind `demo`.** The demo lives in refs `refs/demo/<slug>`, short name
  `demo/<slug>` (`refKind`, `REF_KINDS` in `packages/api-contract`). They are neither branches
  nor tags. The demo layer `examples/demo-company-layer` maps onto three of them:
  `demo/main` (the demo company on its predecessor state), `demo/ist-2026-q3` (the
  predecessor state, the snapshot of the empty-install load) and `demo/soll-2027` (the Soll
  scenario with its overlay). A branch or tag whose name reads `demo/…` is no demo ref and is
  never listed as one.
- **Loaded once, by an admin.** `POST /api/v1/admin/demo-refs` (admin, token scope `commit`,
  REST only) writes the layer's commits as the calling admin without moving any ref, then
  creates every demo ref in one create-only `git update-ref --stdin` transaction: all of them or
  none. The admin chooses German or English, and the demo keeps that language
  ([Update 2026-12-31](#update-2026-12-31-the-demo-company-in-german-or-english-1027)).
  The commits carry the trailer `C4visual-Origin: upload`, as the same commits carry on an
  empty install; each created ref is audited as a ref creation with the origin `ref` (old
  `null`, no paths), since it writes no company content. Before that it stores the pictures of the
  demo's documents (update below). A second load is refused (409
  `conflict`, `demo-present`). No route moves or deletes a demo ref; it stays in the repository,
  as the empty-install demo stays in the history (invariant 1).
- **Not on an empty repository.** A repository without any ref is refused (409 `conflict`,
  `empty`): its demo belongs on `main` ("Beispielunternehmen laden", `POST /api/v1/admin/demo`),
  and that load is refused once any ref exists, a demo ref too, so demo refs written first would
  block it for good (there is no remove action). The web offers the action only beside refs; the
  server decides (invariant 8). Chosen over making `loadDemo` ignore `refs/demo/*`, which would
  put the same demo twice into one repository.
- **Read-only everywhere.** Every write names the kinds it takes positively, so none takes
  `demo`: `authorizeChange` writes and proposes to `main` and `scenario/*` only; uploads, edits,
  commits, proposals, scenario and snapshot creation validate their refs with `WritableRef`,
  `UploadRef`, `EditableRef`, `ScenarioSource` and `SnapshotSource`; MCP's `propose_change` goes
  through `authorizeChange`; the interview proposes on `main` only. A push to `refs/demo/*` (or
  to a branch `demo/*`) is refused in `pre-receive` with the rule `unmanaged-ref`.
- **Never cloned, never mirrored.** The git endpoint advertises `main`, `scenario/*`,
  `proposal/*` and `snapshot/*` only (ADR-0024, `ADVERTISED_REFS`), so a clone never sees the
  demo. The push mirror's refspecs name `main`, `scenario/*` and `snapshot/*` only (ADR-0031),
  so it never pushes a demo ref or a commit only a demo ref reaches; a configured mirror does not
  refuse the load, unlike the empty-install load, whose demo lands on `main`.
- <a id="not-a-write-channel"></a>**Not a write channel (an exception to ADR-0021).** ADR-0021
  sends every commit through one path: `FileChanges`, `authorizeChange`, the "no new errors"
  gate and one compare-and-swap commit per save on the ref it edits. The demo-refs load is none of
  ADR-0021's channels and takes none of those steps, for these reasons: its content is the
  image's fixed demo layer, never a user's change, and it lands only below `refs/demo/`, never on
  a company ref. The admin route (role admin, token scope `commit`, REST) stands in for
  `authorizeChange`, as no path or department scope applies to a layer that comes with
  the image; the admin chooses only its language. There is no gate, because the layer is the one the empty-install load gates on its write paths and
  `packages/engine/test/demo-layer.ts` compiles in CI, so it never adds errors to anything. The
  one create-only `update-ref --stdin` transaction is its compare-and-swap: it creates all demo
  refs or none and never moves an existing ref. The origin trailer (`upload`) and the audit
  (origin `ref`) stay as ADR-0021 has them, so no new origin is added. No other write may follow
  this exception: a demo ref is never the target of a channel.
- **Browsable like any ref.** `GET /api/v1/refs` lists the demo refs after the snapshots; every
  read route, the compare route and MCP's read tools take `demo/<slug>`. The ref switcher shows
  them last, under "Demo", without row actions; the editor and the process editor open them
  read-only with their own reason. The compile cache prune keeps their commits like those of
  every other ref.

## Consequences

- A production install can show the demo company without a second install and without touching
  its own refs, history or git host. The demo's objects stay in the repository and in its
  backups (`git bundle` of all refs).
- The demo is fixed at the image version that loaded it: a later image's demo layer does not
  update it, as there is no route that moves a demo ref.
- `refKind` callers that switch over every kind must handle `demo`; the type checker names them.
  Callers that test for kinds positively (`kind === "main" || kind === "scenario"`) need no
  change, which is why the read-only rule holds without a check per write route.

## Update 2026-12-27: the pictures of the demo's documents (#565)

Since 0.6.0 the demo company has documents with pictures, and git holds no pictures
([ADR-0049](0049-documents-belong-to-processes-and-steps.md) §6). So the load also puts the demo's pictures, about
half a megabyte, into the install's own picture store, as the calling admin, before it writes the first commit. This is
the one thing the demo writes outside `refs/demo/*`:

- They count against `C4V_DOCUMENT_PICTURES_MAX_MB`. A store without room refuses the load
  (`picture_store_full`) and nothing is written.
- They count as used while a demo ref names them, so tidying up keeps them. An admin may delete one for good; the
  load does not bring such a picture back.
- When a later step of the load fails, they stay as unused pictures until an admin tidies up.

A demo loaded by an earlier version has no documents and stays as it is.

## Update 2026-12-31: the demo company in German or English (#1027)

Since 0.6.7 the demo company comes in German or English: the admin who loads it chooses, and the read-only demo keeps that language.

## Alternatives considered

- **A second install for the demo** (`pnpm demo`): stays for developers; it needs
  its own volumes and hosting, which a company showing the demo in a meeting does not have.
- **Demo refs as branches `scenario/demo-*` or tags `snapshot/demo-*`:** every write channel,
  the push rules and the mirror would treat them as company data; read-only would need an
  exception in each of them, and the mirror would publish them.
- **A remove action:** left out, as the empty-install demo has none (settled
  decisions); a removal can follow as its own story if an install needs it.
