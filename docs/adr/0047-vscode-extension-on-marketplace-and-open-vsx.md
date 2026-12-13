# ADR-0047: The VS Code extension on the Visual Studio Marketplace and Open VSX

- **Status:** Accepted
- **Date:** 2026-12-13
- **Supersedes:** decision D3 of 2026-11-11 ("`.vsix` from CI, no Marketplace or Open VSX"), recorded
  so far in `docs/process/release.md`, `apps/vscode/CLAUDE.md`, the extension's `README.md` and the
  Expert tools guide
- **Amends:** [ADR-0014](0014-mit-license-dependency-policy.md) and
  [ADR-0016](0016-mpl-build-time-tools.md) only by stating that the publication uses no registry
  tool (nothing changes in either policy)

## Context

The VS Code extension (`apps/vscode`) is a `.vsix` that our own packer writes, because
`@vscode/vsce` depends on `@vscode/vsce-sign`, whose licence is proprietary (ADR-0014). Since D3
the `.vsix` reached Experts as a CI artifact and, since the first release, as an asset of each
GitHub release: installed by hand, never updated by VS Code. D3 was to be revisited once the
repository went public, which it is. The owner decided on 2026-12-13 (issue #451) to publish the
extension on the **Visual Studio Marketplace** (VS Code's own gallery) and on **Open VSX** (the
Eclipse Foundation's registry, used by VSCodium, Gitpod, Theia and other editors built on VS Code).

Four questions had to be settled: how the `.vsix` reaches each registry without vsce-sign, which
credentials the release needs and where they live, how the extension's version relates to a
company's server version once registries update the extension by themselves, and what the
listing shows. The facts behind the answers, checked on 2026-12-13:

- **`@vscode/vsce`** 4.1.1 (MIT) has `@vscode/vsce-sign` as a regular dependency, not an
  optional one, so every install of vsce installs the proprietary package. Publishers have no
  official vsce container image either.
- **ADR-0016's rule for CI-only tools** (update 2026-11-29) allows tools whose licence closure
  holds open-source licences outside ADR-0014's list, but excludes a proprietary licence "also
  in CI". vsce therefore cannot run in CI either, not even pinned and never shipped.
- **`ovsx`**, the Open VSX command line, is EPL-2.0 (allowed only unmodified, like elkjs) and
  itself runs vsce to package; publishing a finished `.vsix` needs none of it.
- **Both registries take a finished `.vsix` over plain HTTPS.** The Marketplace's gallery API:
  `GET /_apis/gallery/publishers/{publisher}/extensions/{name}?flags=1` lists the published
  versions, `POST /_apis/gallery/extensions` creates the extension with the `.vsix` as the
  body, `PUT /_apis/gallery/publishers/{publisher}/extensions/{name}` adds a version (409: it
  exists), each with `Authorization: Basic base64("OAuth:" + credential)` (the requests of
  `vsce publish`, the routes of Microsoft's `azure-devops-extension-api` client, API version
  `7.2-preview.2`). Open VSX: `POST /api/-/publish` with the `.vsix` as the body and the token
  as `Authorization: Bearer` (`GET /api/{namespace}/{name}/{version}` answers 404 for a version
  it lacks; an existing one is refused with "… is already published.").
- **Personal access tokens for the Marketplace are ending.** A Marketplace PAT must be an Azure
  DevOps PAT for "All accessible organizations"; Azure DevOps blocks creating such global PATs
  since 2026-03-15. VS Code's publishing guide (2026-12-09) says they were retired on 2026-12-01
  and calls PATs "not recommended"; Azure DevOps' blog of 2026-12-11 gives 2027-01-27 as the day
  the last existing ones stop working. Either way no new one can be made. The guide recommends
  **Trusted Publishing** from GitHub Actions instead (`vsce publish --oidc`, the credential valid
  for 15 minutes): a policy on the publisher's
  management page names the repository and the workflow file; the workflow's OIDC token
  (audience `marketplace.visualstudio.com`) is exchanged at
  `POST /_apis/gallery/token?api-version=7.2-preview.1` (`Authorization: FederatedToken …`,
  body `{ "publisherName": … }`) for a short-lived credential (the request of `vsce publish
  --oidc`).
- **Open VSX offers the same** (registry 1.4, `GET /api/version` names the audience
  `https://open-vsx.org`): a namespace owner registers the workflow under "Trusted publishers",
  and `POST /api/-/trusted-publishing/token` (`{ namespace, extension, token }`) returns a token
  valid for minutes. A personal access token from the account settings keeps working.
- **How documented the requests are.** The upload routes are the gallery API that Microsoft's
  published client `azure-devops-extension-api` (MIT) names. The Trusted Publishing exchange is
  documented only through vsce: the guide describes the policy and `--oidc`, and the request
  itself is in vsce's own source (`src/oidc.ts`, MIT), which we follow. Open VSX documents its
  exchange in the `ovsx` README and source (EPL-2.0); we read both, copy no code, and send the
  same requests.
- **The Marketplace takes only `major.minor.patch`** versions; a SemVer prerelease suffix is
  refused. Its pre-release channel is a flag on an ordinary version.
- **Publisher signatures are optional.** vsce-sign exists to add a publisher signature; the
  registries accept an unsigned `.vsix`, and the Marketplace signs every package it serves, which
  VS Code checks at install.

## Decision

**1. No registry tool: two HTTPS uploads from a script.** `scripts/publish-extension.mjs` sends
the requests listed above with Node's `fetch`: no vsce, vsce-sign or ovsx is installed, run or
bundled, so ADR-0014 and ADR-0016 stay as they are and `pnpm check-licenses` sees no new package.
It uploads the very `.vsix` of the GitHub release, the bytes the release's signed `SHA256SUMS`
covers (artifact `release-publication`, checked with `sha256sum --check` first). We add no
publisher signature.

**2. Where it runs: a job of its own after the GitHub release.** `release.yml` gets the job
`extension`, reached only by a tag push (the same condition as the publisher) and only after the
publisher succeeded (`needs: publish`), so the GitHub release exists before any registry has the
version. A manual dispatch is a dry run and never reaches it. Its permissions are `contents:
read` and `id-token: write`, nothing else. A job of its own because the publisher refuses to run
twice (its absence checks find the release it created), while this job can be re-run alone:
every upload is idempotent, a version the registry already has (found before the upload, a
Marketplace 409 or Open VSX's "already published") is a success. One registry's failure does not
stop the other; the job fails afterwards and is re-run once the cause is gone.

**3. Credentials.**

| Registry | Credential | Switched on by | Without it |
|---|---|---|---|
| Visual Studio Marketplace | Trusted Publishing: a policy on publisher `c4visual` for `c4visual/c4visual`, workflow `release.yml`; the job's OIDC token, exchanged per run. No secret | Repository variable `VSCODE_MARKETPLACE` = `trusted-publishing` | Skipped with a notice |
| Open VSX | The repository secret `OVSX_PAT`, an access token of a member of the namespace `c4visual` (the owner's setup); or, without that secret, trusted publishing (a trusted publisher of `c4visual.c4visual-vscode` for the same workflow) | The secret `OVSX_PAT`, or the repository variable `OPEN_VSX` = `trusted-publishing` | Skipped with a notice |

There is no Marketplace token secret: a global PAT can no longer be created, and an existing one
stops working within weeks. The variables make a missing setup a notice (`::notice`), never a
failure, so a release works before the owner has created the publisher and the namespace; once a
variable is set, a refusal fails the job, so a broken setup is never silent. Credentials that do
not come from a secret are masked in the log (`::add-mask::`).

**4. Which versions publish.** Only a stable `major.minor.patch` version. A prerelease
(`0.9.0-rc.1`) or a version with build metadata publishes on neither registry and stays an asset
of its GitHub (pre)release, with a notice: the Marketplace refuses such versions, and publishing
an rc as an ordinary version would make it the version every installed extension updates to. We
do not use the Marketplace's pre-release channel; a later decision may (it needs a version number
of its own, such as odd minor numbers).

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

**6. The listing.** Both registries read it from the `.vsix`, so `apps/vscode/package.json` and
`README.md` are the listing: the display name and description from `packages/i18n` (English, the
`.vsix`'s default), the icon `media/icon.png` (the favicon's paths in the light brand colour on a
transparent 256 × 256 square), the categories Programming Languages, Linters and Visualization,
keywords (at most 30 tags with the language's), the repository, the issues and the Expert guide's
VS Code section as links, a dark gallery banner (`#121312`, the app's dark page) and the README as
the details page with absolute `https` links only. The packer writes them into
`extension.vsixmanifest` as vsce does (tags with `__ext_c4v`, so VS Code can recommend the
extension for a `.c4v` file; the `Links.*` and `Branding.*` properties; the icon as the asset
`Microsoft.VisualStudio.Services.Icons.Default`). `test/manifest.test.ts` checks the metadata,
`test/pack.test.ts` and `test/vsix.test.ts` what the `.vsix` carries.

**7. What stays.** Every GitHub release keeps the `.vsix` as an asset, covered by the signed
`SHA256SUMS`; `main`'s CI keeps its artifact; companies without registry access install the file
as before. The extension still opens no network connection; VS Code itself asks the registry for
updates of an extension installed from it, which a company controls with VS Code's own settings
and policies.

## Consequences

- Experts install the extension from VS Code's Extensions view and get updates without an admin.
- The owner creates, once: the Marketplace publisher `c4visual` with its Trusted Publishing policy
  and the variable `VSCODE_MARKETPLACE`; the Open VSX namespace `c4visual` (Eclipse account and the
  publisher agreement) with a trusted publisher or the secret `OVSX_PAT`, and the variable
  `OPEN_VSX` for trusted publishing (`docs/process/release.md`). Until then the job only says what
  is missing.
- The requests follow the registries' current APIs; the Marketplace's token exchange in
  particular is vsce's, not a separately documented REST API. When one changes (an API version
  retired, a new field required), `scripts/publish-extension.mjs` follows vsce's or ovsx's
  source; its tests pin the requests with a fake `fetch`, and a failed upload leaves the GitHub
  release intact and the job re-runnable. Should the exchange ever need more than we can send,
  the fallback is a decision of its own (for example, vsce in an isolated container once it no
  longer depends on a proprietary package), never vsce-sign in CI.
- A version published to a registry cannot be replaced: a bad extension is fixed by the next
  patch release, as for the image.
- The listing's texts and icon are part of the reviewed source; a release cannot change them on
  the registry's page alone.

## Alternatives considered

- **`@vscode/vsce` in CI** (`npx @vscode/vsce publish --packagePath … --oidc`): the simplest
  route, but it installs `@vscode/vsce-sign`, a proprietary package, which ADR-0016's CI-only
  rule excludes; an install with `--no-optional` does not help, since it is a regular dependency.
- **`ovsx` in CI for Open VSX:** allowed in principle (EPL-2.0, unmodified, CI-only), but it is an
  npm install of our own with its own closure for one HTTPS request we can send ourselves.
- **A Marketplace PAT as a repository secret** (the issue's first idea): a global Azure DevOps PAT
  can no longer be created and stops working on 2027-01-27; a PAT for one organization is refused
  by the Marketplace.
- **Microsoft Entra ID with a managed identity** (`vsce publish --azure-credential`): needs an
  Azure subscription, a user-assigned identity and a federated credential for this repository;
  Trusted Publishing gives the same short-lived credential without them.
- **Publishing in the publisher job:** one job fewer, but a registry failure after the GitHub
  release could not be retried, since the publisher's absence checks refuse a second run.
- **Publishing release candidates as Marketplace pre-releases:** needs a numbering scheme the
  release process does not have (the Marketplace takes no suffix); left for a later decision.
