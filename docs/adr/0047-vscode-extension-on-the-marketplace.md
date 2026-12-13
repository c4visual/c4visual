# ADR-0047: The VS Code extension on the Visual Studio Marketplace

- **Status:** Accepted
- **Date:** 2026-12-13
- **Supersedes:** decision D3 of 2026-11-11 ("`.vsix` from CI, no Marketplace or Open VSX"), recorded
  so far in `docs/process/release.md`, `apps/vscode/CLAUDE.md`, the extension's `README.md` and the
  Expert tools guide
- **Amends:** nothing in [ADR-0014](0014-mit-license-dependency-policy.md) or
  [ADR-0016](0016-mpl-build-time-tools.md): the publication uses no registry tool

## Context

The VS Code extension (`apps/vscode`) is a `.vsix` that our own packer writes, because
`@vscode/vsce` depends on `@vscode/vsce-sign`, whose licence is proprietary (ADR-0014). Since D3
the `.vsix` reached Experts as a CI artifact and, since the first release, as an asset of each
GitHub release: installed by hand, never updated by VS Code. D3 was to be revisited once the
repository went public, which it is. The owner decided on 2026-12-13 (issue #451) to publish the
extension on the **Visual Studio Marketplace**, VS Code's own gallery, and, the same day, not on
Open VSX for now (see Alternatives).

Four questions had to be settled: how the `.vsix` reaches the Marketplace without vsce-sign,
which credential the release needs and where it lives, how the extension's version relates to a
company's server version once VS Code updates the extension by itself, and what the listing
shows. The facts behind the answers, checked on 2026-12-13:

- **`@vscode/vsce`** 4.1.1 (MIT) has `@vscode/vsce-sign` as a regular dependency, not an
  optional one, so every install of vsce installs the proprietary package. Microsoft publishes
  no official vsce container image either.
- **ADR-0016's rule for CI-only tools** (update 2026-11-29) allows tools whose licence closure
  holds open-source licences outside ADR-0014's list, but excludes a proprietary licence "also
  in CI". vsce therefore cannot run in CI either, not even pinned and never shipped.
- **The Marketplace takes a finished `.vsix` over plain HTTPS.** Its gallery API:
  `GET /_apis/gallery/publishers/{publisher}/extensions/{name}?flags=1` lists the published
  versions, `POST /_apis/gallery/extensions` creates the extension with the `.vsix` as the body,
  `PUT /_apis/gallery/publishers/{publisher}/extensions/{name}` adds a version (409: it exists),
  each with `Authorization: Basic base64("OAuth:" + credential)` (the requests of `vsce
  publish`; the routes of Microsoft's `azure-devops-extension-api` client, API version
  `7.2-preview.2`).
- **Personal access tokens are over.** A Marketplace PAT must be an Azure DevOps PAT for "All
  accessible organizations"; Azure DevOps blocks creating such global PATs since 2026-03-15.
  VS Code's publishing guide (2026-12-09) says they were retired on 2026-12-01 and calls PATs
  "not recommended"; Azure DevOps' blog of 2026-12-11 gives 2027-01-27 as the day the last
  existing ones stop working. Either way no new one can be made. The guide recommends **Trusted
  Publishing** from GitHub Actions: a policy on the publisher's management page names the
  repository owner, the repository and the workflow file; the workflow's OIDC token (audience
  `marketplace.visualstudio.com`) is exchanged at `POST /_apis/gallery/token?api-version=
  7.2-preview.1` (`Authorization: FederatedToken …`, body `{ "publisherName": … }`) for a
  credential valid for 15 minutes (`vsce publish --oidc`).
- **How documented the requests are.** The upload routes are the gallery API that Microsoft's
  published client `azure-devops-extension-api` (MIT) names. The Trusted Publishing exchange is
  documented through vsce: the guide describes the policy and `--oidc`, and the request itself is
  in vsce's own source (`src/oidc.ts`, MIT), which we follow without copying code.
- **The Marketplace takes only `major.minor.patch`** versions; a SemVer prerelease suffix is
  refused. Its pre-release channel is a flag on an ordinary version.
- **Publisher signatures are optional.** vsce-sign exists to add a publisher signature; the
  Marketplace accepts an unsigned `.vsix` and signs every package it serves, which VS Code checks
  at install.

## Decision

**1. No registry tool: HTTPS requests from a script.** `scripts/publish-extension.mjs` sends the
requests listed above with Node's `fetch`: no vsce or vsce-sign is installed, run or bundled, so
ADR-0014 and ADR-0016 stay as they are and `pnpm check-licenses` sees no new package. It uploads
the very `.vsix` of the GitHub release, the bytes the release's signed `SHA256SUMS` covers
(artifact `release-publication`, checked with `sha256sum --check` first). We add no publisher
signature.

**2. Where it runs: a job of its own after the GitHub release.** `release.yml` gets the job
`extension`, reached only by a tag push (the same condition as the publisher) and only after the
publisher succeeded (`needs: publish`), so the GitHub release exists before the Marketplace has
the version. A manual dispatch is a dry run and never reaches it. Its permissions are `contents:
read` and `id-token: write`, nothing else. A job of its own because the publisher refuses to run
twice (its absence checks find the release it created), while this job can be re-run alone: a
version the Marketplace already has (found before the upload, or a 409) is a success.

**3. The credential: Trusted Publishing, no secret.** The owner's publisher `c4visual` has a
Trusted Publishing policy for repository owner `c4visual`, repository `c4visual`, workflow file
`release.yml`, no environment; the job's OIDC token is exchanged per run. The repository variable
`VSCODE_MARKETPLACE` = `trusted-publishing` switches the job on: without it the job is skipped
with a notice (`::notice`) that names the variable, never failed, so a release works before the
setup exists and deleting the variable pauses the publication; with it, a refusal fails the job,
so a broken setup is never silent. The exchanged credential comes from no secret and is masked in
the log (`::add-mask::`).

**4. Which versions publish.** Only a stable `major.minor.patch` version. A prerelease
(`0.9.0-rc.1`) or a version with build metadata is not published and stays an asset of its
GitHub (pre)release, with a notice: the Marketplace refuses such versions, and publishing an rc
as an ordinary version would make it the version every installed extension updates to. We do not
use the Marketplace's pre-release channel; a later decision may (it needs a version number of its
own, such as odd minor numbers).

**5. The extension's version is the release's.** The extension keeps the root `package.json`
version (`scripts/version.test.mjs`); there is no version line of its own. It works on a local
checkout and never talks to the server, so the only coupling is the `.c4v` language: within a
major version of the language, minor versions only add (ADR-0002). An extension newer than the
company's server reads every file the server accepts and reports the same findings for them; it
also accepts constructs the server does not know yet, which the server's checks refuse at the
push (ADR-0021, ADR-0024), so nothing wrong reaches `main`. An extension older than the server
flags the new constructs; VS Code updates it. A company that wants the two in step turns off the
extension's auto update and installs the version that matches its server (VS Code's "Install
Specific Version…", or the release's `.vsix` through its software distribution or a private
gallery); the guides say how. A new major version of the language (a raised `dslVersion`) would
need its own decision on how the extension follows it.

**6. The listing, updated by every release.** The Marketplace reads it from the `.vsix`, so the
listing is part of the reviewed source and each release brings its own: the display name and
description from `packages/i18n` (English, the `.vsix`'s default), the icon `media/icon.png`
(the favicon's paths in the light brand colour on a transparent 256 × 256 square), the categories
Programming Languages, Linters and Visualization, keywords (at most 30 tags with the language's),
the repository, the issues and the Expert guide's VS Code section as links, a dark gallery banner
(`#121312`, the app's dark page), `README.md` as the details page with absolute `https` links
only, and a `CHANGELOG.md` for the Changelog tab, made at build time from the root
`CHANGELOG.md`: its release sections only (from the first `## [x.y.z]` heading on, without the
template preamble and the Unreleased section), every relative link made an absolute GitHub link
on `main`. The packer writes these into `extension.vsixmanifest` as vsce does (tags with
`__ext_c4v`, so VS Code can recommend the extension for a `.c4v` file; the `Links.*` and
`Branding.*` properties; the icon as `Microsoft.VisualStudio.Services.Icons.Default`, the
changelog as `Microsoft.VisualStudio.Services.Content.Changelog`).

**7. What stays.** Every GitHub release keeps the `.vsix` as an asset, covered by the signed
`SHA256SUMS`; `main`'s CI keeps its artifact; companies without Marketplace access, and users of
VSCodium and other editors built on VS Code, install the file as before. The extension still
opens no network connection; VS Code itself asks the Marketplace for updates of an extension
installed from it, which a company controls with VS Code's own settings and policies.

## Consequences

- Experts install the extension from VS Code's Extensions view and get updates without an admin.
- The owner's setup (publisher, policy, variable) exists since 2026-12-13
  (`docs/process/release.md`); a renamed workflow file or an `environment:` on the job needs the
  policy changed with it.
- The requests follow the Marketplace's current API; the token exchange in particular is vsce's,
  not a separately documented REST API. When it changes (an API version retired, a field added),
  `scripts/publish-extension.mjs` follows vsce's source; its tests pin the requests with a fake
  `fetch`, and a failed upload leaves the GitHub release intact and the job re-runnable. Should
  the exchange ever need more than we can send, the fallback is a decision of its own (for
  example, vsce in an isolated container once it no longer depends on a proprietary package),
  never vsce-sign in CI.
- A version published to the Marketplace cannot be replaced: a bad extension is fixed by the next
  patch release, as for the image.

## Alternatives considered

- **`@vscode/vsce` in CI** (`npx @vscode/vsce publish --packagePath … --oidc`): the simplest
  route, but it installs `@vscode/vsce-sign`, a proprietary package, which ADR-0016's CI-only
  rule excludes; an install with `--no-optional` does not help, since it is a regular dependency.
- **Open VSX as a second registry** (the Eclipse Foundation's registry, used by VSCodium, Gitpod,
  Theia and other editors built on VS Code): technically the same shape (`POST /api/-/publish`
  with a token or its own trusted publishing, no `ovsx` needed), but it needs an Eclipse account,
  the Eclipse publisher agreement, a namespace claim and its own credential. Not chosen for now
  (owner, 2026-12-13); a later decision can add it as a second step of the same job. Until then
  those editors install the release's `.vsix`.
- **A Marketplace PAT as a repository secret** (the issue's first idea): a global Azure DevOps
  PAT can no longer be created, and a PAT for one organization is refused by the Marketplace.
- **Microsoft Entra ID with a managed identity** (`vsce publish --azure-credential`): needs an
  Azure subscription, a user-assigned identity and a federated credential for this repository;
  Trusted Publishing gives the same short-lived credential without them.
- **Publishing in the publisher job:** one job fewer, but a Marketplace failure after the GitHub
  release could not be retried, since the publisher's absence checks refuse a second run.
- **Publishing release candidates as Marketplace pre-releases:** needs a numbering scheme the
  release process does not have (the Marketplace takes no suffix); left for a later decision.
