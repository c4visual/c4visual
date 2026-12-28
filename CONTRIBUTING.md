# Contributing to C4visual

Thank you for your interest in C4visual. This page explains how work is tracked, how to propose a
change and what a change needs before it is merged. C4visual is MIT licensed
([LICENSE](LICENSE)); the maintainer decides its scope and roadmap.

To report a security vulnerability, do not open an issue: follow [SECURITY.md](SECURITY.md).

**Found a bug or have an idea?** Choose a [bug report](https://github.com/c4visual/c4visual/issues/new?template=bug_report.yml) or
[feature request](https://github.com/c4visual/c4visual/issues/new?template=feature_request.yml).
Questions go to [Discussions](https://github.com/c4visual/c4visual/discussions).
Describe the problem and desired outcome; maintainers refine work before it enters the ready queue.
Follow the [Code of Conduct](CODE_OF_CONDUCT.md). C4visual is maintained by one person in spare
time: answers are best effort.

Read the [architecture overview](docs/architecture/overview.md), [DSL specification](docs/reference/language-specification.md)
and [reference workspace](examples/muster-fertigung/README.md) for your change. The
[ADRs](docs/adr/README.md) record binding decisions: a dated update may extend one, a reversal needs a new,
superseding ADR.
The [roadmap](docs/product/roadmap.md) gives the scope. This page states the contributor
requirements. Read the `CLAUDE.md` of the package you change too, also without AI tools: it holds the
package's rules and an index of its notes.

## Set up

Requires Node 24+, pnpm (through corepack) and Docker, for the development database, the demo and the
end-to-end tests.

```sh
corepack enable        # once per machine; the pnpm version comes from package.json
pnpm install
pnpm lint              # Biome: lint and format check
pnpm typecheck         # tsc --noEmit per package
pnpm test              # Vitest per package, then the tests in scripts/
pnpm build             # bundles the apps
pnpm demo up           # the demo company with one test login per role, http://127.0.0.1:4100
```

`pnpm dev` needs PostgreSQL and the server's environment file, once per checkout:

```sh
docker compose -f compose.dev.yaml up -d        # PostgreSQL on port 5432
cp apps/server/.env.example apps/server/.env    # its database address and secret work as they are
pnpm dev                                        # web and server in watch mode
```

Without `C4V_TEST_DATABASE_URL`, `pnpm test` skips the server tests that need a real PostgreSQL; CI
runs them.

The main development machine runs Windows, so scripts stay cross-platform: no bash-only npm
scripts; use Node scripts or cross-platform tools.

## How work is tracked

Use an issue to agree on scope before coding. Maintainers refine it into a story with acceptance
criteria, dependencies and a milestone. New reports have no ready status. Labels mean:

| Label | Meaning |
|---|---|
| `type:story` · `type:bug` · `type:chore` · `type:spike` | Kind of work |
| `status:ready` | Refined; startable once its dependencies are closed |
| `status:in-progress` | Someone works on it; see the issue comment |
| `status:review` | Pull request open for review |
| `status:blocked` | Needs a decision or external input |
| `area:<package>` | `dsl`, `model`, `bpmn`, `engine`, `views`, `diagram-ui`, `workspace`, `mcp`, `api-contract`, `diagnostic-text`, `context-pack`, `i18n`, `web`, `server`, `cli`, `vscode`, `docs`, `infra` |

## Making a change

1. Choose an unclaimed, ready issue with closed dependencies; comment that you are working on it.
2. Branch from `main` (`story/<n>`; any name in a fork). Keep to the agreed scope; report other findings separately.
3. Use [Conventional Commits](https://www.conventionalcommits.org/) with a package scope, such as `fix(server): …`,
   and sign off every commit (`git commit -s`, see [Sign off your commits](#sign-off-your-commits)).
4. Rebase on `main`; run `pnpm lint`, `pnpm typecheck`, `pnpm test` and, for dependency changes, `pnpm check-licenses`.
   On a shared development machine run only affected tests while another full suite runs; CI runs the full suites.
5. Fill the [pull request template](.github/pull_request_template.md), link `Closes #<n>` and describe evidence and limits.
   CI checks lint, types, tests, licences, Docker and browser behavior. A pull request is
   squash-merged once all required checks are green. The owner decides what goes into a release and does not review
   every change personally.

## Sign off your commits

C4visual takes contributions under the [Developer Certificate of Origin](https://developercertificate.org/)
(DCO) 1.1, not a contributor licence agreement. By signing off a commit you certify, in short, that
you wrote the change or otherwise have the right to submit it under the project's licence, and
that the sign-off, with your name, becomes part of the public history.

Sign off with `git commit -s` (or `--signoff`). Git adds a last line with the name and address of
your git configuration:

```text
Signed-off-by: Your Name <your-address>
```

The name and address must be the commit author's. To keep your address private, set git's
`user.email` to your GitHub noreply address (GitHub → Settings → Emails): git then uses it for
the author and the sign-off alike. A check in CI fails
a pull request with a commit that has no sign-off of its author. To sign off commits you already
made, run `git rebase --signoff main` and push again with `--force-with-lease`. Merge commits
need no sign-off; commits of GitHub apps such as Dependabot carry their own.

## Shared files

Many changes touch the same few files. To keep them mergeable:

| File | Rule |
|---|---|
| Root `CLAUDE.md` | Change it only when the change alters a convention or a command; keep edits small and local, detail goes to the document that owns it (a test limits its size) |
| `docs/reference/language-specification.md` | Only the change that owns a language change edits the relevant section |
| `examples/muster-fertigung/**` | Additions only, plus updating the expected diagnostics list |
| `packages/i18n` resources | Add keys in sorted position; never reformat the files |
| Diagnostic codes `C4V-*` | Reserved in the issue when the story is refined; never reuse or renumber a code |
| ADR numbers | Take the next free number on `main` when you open the pull request; renumber on rebase if needed |
| `pnpm-lock.yaml` | Never edit by hand; regenerate it after a rebase |
| `apps/server/drizzle` migrations | Never edit a committed migration. The journal's entries stay strictly increasing in `idx` and `when`: after a rebase onto a `main` that gained a migration, delete your own and generate it again (`pnpm --filter @c4visual/server db:generate`), then add its `when` and hash to `apps/server/test/migration-hashes.json`. A committed entry's `when` never changes either (the downgrade guard refuses installs that applied it); existing installs skip a migration that sorts before their last applied one |

## Definition of Ready

- Problem and outcome described; acceptance criteria are testable.
- `area:*` labels set; "Blocked by" list complete; milestone set.
- Shared files the story will touch are named; diagnostic codes reserved if needed.
- Small enough for one pull request (rule of thumb: at most one or two packages).

## Definition of Done

- Acceptance criteria met and ticked; tests cover them.
- `pnpm lint`, `pnpm typecheck`, `pnpm test` pass.
- Spec, example workspace, i18n (de + en) and the package's `notes/` (its `CLAUDE.md` only for a
  package-wide rule) updated where affected.
- A change that a user or an operator notices has its entry under Unreleased in
  [CHANGELOG.md](CHANGELOG.md); a migration, a changed variable, another PostgreSQL image or a manual
  step also corrects the four upgrade notes there (its introduction has the form).
- No ADR contradicted; new decisions recorded as ADRs.
- The pull request links the issue with `Closes #<n>`.

## Ten conventions

1. Architecture facts live in Git's `.c4v` and `.bpmn` files; the database holds derived and app data.
2. Same inputs give the same model, diagnostics and layout. Sort stable keys; keep clock and randomness out of compilation.
3. IDs are stable across versions, diffs, comments and permissions. Rename through the DSL refactoring API, updating every reference and reporting `renamedKeys`.
4. Forms, BPMN links and AI plan targeted DSL edits, preserving formatting and comments. The modeler serializes `.bpmn` only when its drawing changed ([ADR-0025](docs/adr/0025-bpmn-modeler-saves.md)); link-only saves edit DSL. Keep the bpmn.io watermark visible.
5. `catalog/` declares shared elements; `departments/<id>/` references them and may declare `local` elements, which remain review items until promoted or mapped.
6. Every Stammdaten attribute group has exactly one leading system; violations are errors.
7. BPMN requires no custom extension attributes. Architecture semantics live in the DSL and reference BPMN element IDs.
8. Every write uses shared server-side authorization, validation and compare-and-swap commit rules. Roles and department scope are permissions; audience modes are presentation.
9. UI strings exist in German and English in `packages/i18n`; diagnostics use stable codes and parameters.
10. AI never commits: output is parsed, validated and submitted as a proposal. AI features stay off until an admin enables them.

Tests live in `<package>/test/` (Vitest); language changes extend the reference workspace and expected
diagnostics, Git tests use temporary repositories and browser changes use relevant Playwright coverage.
Do not raise a timeout to hide a failure. Follow approved [design](docs/design/README.md) and propose
visual changes in words first. Keep scripts cross-platform, isomorphic packages free of IO/Node/DOM APIs,
and [docs](docs/README.md#languages) current: reference pages in English; every guide also in German,
below `docs/de/` at the same path.

## Dependencies and licences

- Allowed: MIT, MIT-0, Apache-2.0, BSD-2/3-Clause, ISC, 0BSD, CC0-1.0, Unlicense, BlueOak-1.0.0,
  plus the named exceptions in [ADR-0014](docs/adr/0014-mit-license-dependency-policy.md) and the
  ADRs that amend it. No GPL, LGPL, AGPL, SSPL or BSL. `pnpm check-licenses` enforces this in CI.
- Ask in the issue before adding a runtime dependency to an isomorphic package (`model`, `dsl`,
  `bpmn`, `engine`, `views`, `diagnostic-text`, `context-pack`, `markdown`): they run in browsers, the server, the CLI and VS
  Code alike.
- The bpmn.io watermark of `bpmn-js` must stay visible.

## Licence of contributions

C4visual is licensed under the [MIT License](LICENSE), copyright "The C4visual authors"
([AUTHORS](AUTHORS)). By opening a pull request you agree that your contribution is licensed under
the same terms, and your sign-off certifies the DCO for each commit
([Sign off your commits](#sign-off-your-commits)). The attributed [Code of Conduct](CODE_OF_CONDUCT.md)
retains its separate CC BY 4.0 licence.
