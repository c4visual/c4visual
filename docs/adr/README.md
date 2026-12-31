# Architecture decision records

ADRs record decisions that shape the architecture. They are binding: nothing contradicts one silently.
New directions are the maintainer's to decide. How an accepted ADR changes:

- **A dated update extends or adjusts a decision within the ADR's scope** (one more operation, a new
  limit, a further case): an "Updated:" header line plus an "Update <date>" section with the change,
  its reason and what it was before. In the same change the text in force says what holds now, with a
  link to the update: correct the sentence of the Decision it changes (as
  [ADR-0045](0045-value-stream-ai-review-report.md) does), or, in an ADR that has one, rewrite its
  "Current decision" section.
- **A reversal, or a decision outside the ADR's scope, needs a new ADR** that supersedes or amends the
  old one; the old one's status names it.
- **An ADR whose updates are longer than its decision** starts with a "Current decision" section: what
  holds now, in short, rewritten with every update. It adds no decision; the updates below it are the
  record and the detail. [ADR-0017](0017-interview-assistant.md),
  [ADR-0021](0021-one-write-path.md), [ADR-0022](0022-semantic-edit-operations.md) and
  [ADR-0032](0032-spreadsheet-import.md) have one; the other large ones get theirs when they are next
  changed.
- Typos and broken links are fixed in place.

The root `CLAUDE.md` names each ADR in one or two sentences: an update changes that row only when the
sentence is no longer true.

- **Accepted**: decided by the maintainer.
- **Proposed**: a default chosen during setup, pending explicit confirmation.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-self-hosted-single-tenant.md) | Self-hosted, single-tenant deployment per company | Accepted |
| [0002](0002-own-dsl-with-langium.md) | Own DSL built with Langium | Accepted |
| [0003](0003-catalog-departments-local-elements.md) | Catalog + department files with local elements | Accepted |
| [0004](0004-app-managed-git-repository.md) | App-managed git repository as source of truth | Accepted |
| [0005](0005-master-data-attribute-groups.md) | Stammdaten as objects with attribute groups | Accepted |
| [0006](0006-bpmn-files-and-bpmn-js.md) | BPMN 2.0 files + bpmn-js, links in the DSL | Accepted |
| [0007](0007-editing-dsl-and-guided-forms.md) | Editing: DSL for Experts, guided forms + proposals for KeyUsers | Accepted |
| [0008](0008-roles-department-scope-oidc.md) | Roles, department scope and OIDC | Accepted |
| [0009](0009-first-class-domain-concepts.md) | First-class domain concepts | Accepted |
| [0010](0010-typescript-monorepo-stack.md) | TypeScript monorepo stack | Accepted |
| [0011](0011-i18n-de-en.md) | German + English UI, English DSL keywords | Accepted |
| [0012](0012-ui-design-direction.md) | Modern, audience-adaptive UI | Accepted |
| [0013](0013-mcp-server-and-ai-assistance.md) | MCP server and opt-in AI assistance | Accepted |
| [0014](0014-mit-license-dependency-policy.md) | MIT license and dependency policy | Accepted |
| [0015](0015-derived-views.md) | Views are derived from the model | Accepted |
| [0016](0016-mpl-build-time-tools.md) | MPL-2.0 for unmodified build- and test-time tools, CC0-1.0 allowed | Accepted |
| [0017](0017-interview-assistant.md) | Interview assistant for non-technical users | Accepted |
| [0018](0018-more-permissive-licenses.md) | MIT-0, Unlicense and BlueOak-1.0.0 allowed; CC-BY-4.0 for build-time data | Accepted |
| [0019](0019-ofl-font-files.md) | OFL-1.1 for unmodified font files bundled with the SPA (2026-11-12: also the VS Code extension; 2026-11-14: bpmn-js's BPMN icon font as named files) | Accepted |
| [0020](0020-self-hosted-ci-runners.md) | CI on self-hosted Docker runners while the repository is private | Accepted |
| [0021](0021-one-write-path.md) | One write path for every channel | Accepted |
| [0022](0022-semantic-edit-operations.md) | Semantic edit operations for forms, review actions, the BPMN panel and the interview | Accepted |
| [0023](0023-change-proposal-workflow.md) | Change proposal workflow | Accepted |
| [0024](0024-api-tokens-and-git-access.md) | External access: API tokens with scopes and git over smart HTTP | Accepted |
| [0025](0025-bpmn-modeler-saves.md) | BPMN files saved by the modeler (2026-12-23: a step linked to a process is drawn as a call activity) | Accepted |
| [0026](0026-keyuser-maintained-by.md) | KeyUser proposals may change their department's maintenance of catalog Stammdaten | Accepted |
| [0027](0027-codicon-font-file.md) | CC-BY-4.0 for Monaco's unmodified codicon font file | Accepted |
| [0028](0028-monaco-without-monaco-languageclient.md) | Monaco integration without monaco-languageclient | Accepted |
| [0029](0029-diagnostic-text-package.md) | Diagnostic text in its own package | Accepted |
| [0030](0030-handovers-follow-sequence-flow-reachability.md) | Handovers follow sequence-flow reachability; display order stays the drawn order | Accepted |
| [0031](0031-push-mirror.md) | Push mirror to the company's git host, configured by the environment | Accepted |
| [0032](0032-spreadsheet-import.md) | Spreadsheet import as a write channel of edit operations | Accepted |
| [0033](0033-vite-ssr-build-for-node-apps.md) | Vite's SSR build bundles the Node apps | Accepted |
| [0034](0034-mcp-oauth.md) | MCP sign-in with the company login (OAuth 2.1) | Accepted |
| [0035](0035-read-only-demo-refs.md) | A read-only demo beside real data (`refs/demo/*`) | Accepted |
| [0036](0036-email-notifications.md) | Email notifications for proposals, configured by the environment | Accepted |
| [0037](0037-public-read-only-demo.md) | A public read-only demo (`C4V_PUBLIC_DEMO`) | Accepted |
| [0038](0038-local-accounts.md) | Local accounts managed by an admin (`C4V_LOCAL_ACCOUNTS`) | Accepted |
| [0039](0039-colour-profiles-are-app-settings.md) | Colour profiles of „Einfärben nach“ are app settings: a fixed palette, admin profiles, „Standard“ built in | Accepted |
| [0040](0040-business-data-model.md) | The business data model: KPIs, reports and fields in the DSL (soft keywords, namespaces, paths, formula, additivity, the MetricFlow mapping) | Accepted |
| [0041](0041-keyuser-fields-of-department-data.md) | KeyUser proposals may add and describe the fields of their department's data | Accepted |
| [0042](0042-physical-sources-and-dwh.md) | Physical sources and the declared DWH: schemas, tables and columns in the DSL (keys, joins, history, org and date dimensions, loads and lineage, dialects, the SRC checks, the dbt and MetricFlow export) | Accepted |
| [0043](0043-value-streams-and-process-hand-offs.md) | Value streams and process hand-offs: catalog value streams with ordered stages, `stage`, `triggers` and `notTriggers` on processes, hand-off hints from the data flows, the VS checks (spec 1.3); value stream targets `expects`, `avoids`, `guideline` and C4V-VS-010 (spec 1.4, update 2026-12-12); a call answers a hint (spec 1.5, update 2026-12-23) | Accepted |
| [0044](0044-comments-on-processes-are-app-data.md) | Comments on processes and steps are app data: anchored by key, follow renames on `main`, resolved by Experts, admins and the department's KeyUsers, the overview „Kommentare“ and `list_process_comments` | Accepted |
| [0045](0045-value-stream-ai-review-report.md) | The AI review report of a value stream: on demand by Experts and admins or weekly by an admin's schedule, the stream's model context only, structured and checked, stored as app data, the score stays rule-based | Accepted |
| [0046](0046-keyusers-commit-process-review-status.md) | KeyUsers commit the review status of their own department's processes directly: the first direct-commit exception to ADR-0007, logged with a „Statusverlauf“ | Accepted |
| [0047](0047-vscode-extension-on-the-marketplace.md) | The VS Code extension on the Visual Studio Marketplace: an HTTPS upload from the release's own job, no vsce, Trusted Publishing, stable versions only; Open VSX not for now | Accepted |
| [0048](0048-a-step-calls-a-process.md) | A step calls a process (`calls`, spec 1.5): one target in any department, „Genutzt von“ derived, the step keeps its own links, data not followed, C4V-PR-010 and C4V-PR-011 | Accepted |
| [0049](0049-documents-belong-to-processes-and-steps.md) | Documents belong to processes and steps (`document`, spec 1.6): work instructions, test cases and guides about systems as Markdown files in git, pictures and approvals in PostgreSQL, whole texts in a merge, „Freigegeben“ and „Übernommen“ for the facts of a step, C4V-DOC-001 to C4V-DOC-006 | Accepted |
| [0050](0050-missing-instruction-warning-follows-the-department.md) | The warning about a missing work instruction follows the department: `automatic`, `always` or `never` for the company and each department in `c4visual.json` (spec 1.7), changed by admins on a page with one commit per save | Accepted |
| [0051](0051-departments-approve-their-own-documents.md) | A department approves its own documents: a KeyUser merges, declines and asks back on a proposal that changes nothing but documents of the own department, decided from the merge result; the answer is kept per pair of heads | Accepted |
| [0052](0052-readers-report-mistakes-without-a-name.md) | Readers report mistakes without a name: at any element or step, as app data with the day only; read by the department that answers, the Experts and admins; a report moves with its version | Accepted |
| [0053](0053-knowledge-base-about-the-systems.md) | C4visual's own knowledge base about the systems: documentation from outside as pages through one entrance, a data dictionary per system, two questions before the first content, never approved; app data, never in git; an optional second container reads, one search inside the install | Accepted |
| [0054](0054-eigen-inside-onnx-runtime.md) | MPL-2.0 for Eigen as a part of the unmodified ONNX Runtime library, in the image of the knowledge container only | Accepted |
| [0055](0055-areas-switched-off.md) | Areas that a company does not use can be switched off | Accepted |
| [0056](0056-support-file.md) | An admin puts together a support file made of closed lists: numbers, times and our own words, never a text from elsewhere; sent nowhere, kept in memory only | Accepted |

## Template

```markdown
# ADR-NNNN: Title

- **Status:** Proposed | Accepted | Superseded by ADR-XXXX
- **Date:** YYYY-MM-DD

## Current decision
Only once updates outgrow the decision: what holds now, rewritten with every update.

## Context
What forces are at play? What problem are we solving?

## Decision
What we do, stated plainly.

## Consequences
What becomes easier, harder, or required because of this.

## Alternatives considered
What else was on the table and why it lost.
```
