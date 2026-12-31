# Preparing and publishing a release

> **For contributors:** an internal project record. User docs start at the [docs index](../README.md).

The source workflow is [release.yml](../../.github/workflows/release.yml). This page prepares a release; it does not select the version or date, create a
tag, publish anything, change repository visibility/settings or activate an identity trust.
The owner makes those release-day decisions. Its jobs, like CI's, take their runners from the
repository variable `CI_RUNNER` ([ADR-0020](../adr/0020-self-hosted-ci-runners.md), update
2026-12-01): the self-hosted runners in the private repository, GitHub-hosted runners in the
public repository `c4visual/c4visual`, which publishes two images: the server,
`ghcr.io/c4visual/c4visual`, and the optional knowledge container,
`ghcr.io/c4visual/c4visual-knowledge` ([ADR-0053](../adr/0053-knowledge-base-about-the-systems.md)).
Both are built from one commit with one version. Their list is `RELEASE_IMAGES` in
[`scripts/release.mjs`](../../scripts/release.mjs), the server's last: it always gets its tags last.

**Releases named `search-model-<n>` are no versions of C4visual.** Each holds the files of one search model, and the build of the knowledge container takes them from
there by checksum ([Dockerfile](../../Dockerfile), stage `search-model`). Never delete one while a supported version is built from it: that version could not be built again. Another model
gets the next number, marked as a prerelease, so that GitHub's "latest" stays with C4visual.

## Rehearse without publishing

After this workflow is on `main`, and after its source review and normal CI, run **Release → Run
workflow** on the release candidate commit. Manual dispatch is always a dry run, even with an
existing `v*` tag selected. There is no publish input. It never logs in at ghcr.io, creates a release,
signs or requests an OIDC identity token, and it pushes only to a throwaway registry inside its own job
([What the dry run covers](#what-the-dry-run-covers-of-the-publisher)).

The workflow keeps `release-preparation` for seven days:

- for each image the actual multi-architecture OCI archive (`linux/amd64`, `linux/arm64`), with BuildKit's SBOM
  and build provenance attestations; ordinary Docker `--load` would discard those attestations;
- a checked proof per image (`image-proof.json`, `image-proof-knowledge.json`: both architectures, canonical version/full-commit OCI labels and both
  attestations), plus the image index digest and OCI archive checksum. The OCI export receives
  the same metadata-derived image reference as the future publisher: lowercase repository and
  the existing encoded image tag. Naming the archive does not push an image or create a Git tag.
  BuildKit uses this name to generate native in-toto subjects; the runtime inspector requires
  every SPDX/SLSA statement's nonempty subject list to match its exact target-platform image
  digest. Outer OCI annotations alone do not satisfy this portable-verification gate;
- a CycloneDX image SBOM per image and architecture, with both Debian and bundled npm packages visible;
  fixable HIGH/CRITICAL findings fail the rehearsal; the scanner is the pinned weekly Trivy.
  A pinned Apache-2.0 Skopeo tool container materializes a single-platform Docker-save archive
  for each scan. Its sole configuration hash and architecture must match the original OCI
  platform descriptor before Trivy sees it: Trivy 0.76.1 cannot read the direct OCI tar, and its
  OCI-directory reader would otherwise pick the first image. Tools use `docker cp` across DinD;
  no runner package/service change or registry login occurs in this preparation;
- the proof that these bytes run: the amd64 archives of the scan are loaded and go through the compose
  smoke test together, with the knowledge container switched on (`docker-smoke --no-build`), and the release's own `.vsix` through the check in a real
  VS Code. CI tested its own builds of the same commit; the release builds again, with that hour's
  Debian updates. The arm64 images are scanned here and started by the **Images** workflow only;
- the publisher's comparison files (`remote-index-*.json`) of its rehearsal;
- `c4visual.mjs`, its notices and npm inventory; the `.vsix` and its inventory (also inside the
  package); the [ready-made skills](../../skills/) as `c4visual-skills-<version>.zip` (`scripts/skills-archive.mjs`); the image notices, MIT license, build metadata, notes and `SHA256SUMS`.

Download and retain these inputs and the run URL/head for review before any real publication.
`scripts/sbom.mjs` writes the npm inventories: deterministic CycloneDX 1.6 with npm purls, from the
same package records as the notices. The CLI's and the `.vsix`'s come from their actual bundled module
sets, with a sidecar for each release asset and an embedded copy in the `.vsix`; keep their turbo inputs
current. The image embeds `/app/c4visual.cdx.json`, so a customer's
scanner can see inlined npm code. This npm inventory complements the scanner-generated full
image inventories; it does not pretend to be a Debian package list or a transitive dependency graph.

Every tool on this path is pinned: each action in `release.yml` by its commit SHA with a
version comment (Dependabot's `github-actions` entry keeps both current), the privileged QEMU
emulator image (`tonistiigi/binfmt`) and BuildKit (`moby/buildkit`, which writes the SBOM and
provenance) by version and digest, bumped by hand since Dependabot does not read action inputs,
and so is BuildKit's SBOM scanner (`docker/buildkit-syft-scanner`), whose list the signature covers;
Skopeo, Trivy and the dry run's registry by the digests of their Dockerfiles (`scripts/base-images.test.mjs`). The
Dockerfiles name no frontend image (`# syntax=`), so that BuildKit's own built-in Dockerfile
frontend builds the image.
Skopeo uses its `-immutable` tag (`v<version>-immutable`): quay.io re-pushes the plain version tag
and then drops the old digest, which broke the dry run once (`not found`). If a pinned digest
vanishes anyway, repin by hand: `docker buildx imagetools inspect quay.io/skopeo/stable:<tag>`,
copy the index digest into `ci-images/skopeo/Dockerfile` and run `scripts/base-images.test.mjs`.
Dependabot's `docker` entry covers `/ci-images/skopeo` weekly. `release.yml` keeps no build-cache prune
of its own: a self-hosted runner's `job-completed.sh` trims the cache after every job.

A passing focused test is source evidence. It does not replace a real green dry-run workflow. If the dry
run fails, fix the demonstrated failure and rehearse the new commit; do not publish a
partial result, suppress the finding or increase a budget to make it pass.

### What the dry run covers of the publisher

The steps that publish are [`scripts/publish-release.mjs`](../../scripts/publish-release.mjs): `publish` and
`latest` are the jobs of those names, `rehearse` is the dry run's step, `cleanup` removes a run's containers.
`rehearse` calls the same functions as the two jobs, with the archives the run has just built.

The dry run executes:

- the copy of both images by digest and its comparison, in the same Skopeo container, and that no version tag
  exists yet;
- the version tag of the knowledge image, then a stop on purpose, and the whole job again: it accepts that tag,
  because it names this run's digest, and adds the server's;
- `latest`, over stand-in images: it is created where the new image has none, moves up, stays on a second run,
  and moves neither image when one of them would go down;
- the removal of the containers and the tool image.

These steps run for the first time on the tag. A fault in the tagged commit itself cannot be repaired by a
re-run, which runs the same code. "Re-run" is always *Re-run failed jobs*:

| Only on the tag | What is out when it fails | Repair |
|---|---|---|
| The artifact's download and checksums, the installed cosign, the login at ghcr.io, the token's rights on the package, the checks for an existing release and version tag | nothing | re-run the failed job; a fault in the commit: the next patch version |
| `cosign sign` for each image, `cosign sign-blob` | the images by their digests, without a tag | the same |
| The version tags on ghcr.io, the server's last | both images signed; perhaps the knowledge image with its version tag, which nothing uses without the server's | re-run the failed job ([Failed or withdrawn release](#failed-or-withdrawn-release)) |
| `gh release create` with the assets | both signed images with their version tags | re-run the failed job, or by hand from the signed assets ([Failed or withdrawn release](#failed-or-withdrawn-release)) |
| The question for GitHub's latest release, `latest` on ghcr.io | the complete release; `latest` names the version before | re-run the job `latest` alone; a fault in the commit: [by hand](#the-image-tag-latest), or leave it to the next patch version |
| The Marketplace upload | the complete release | re-run the job `extension` alone |

What no dry run reaches is held by `scripts/publish-release.test.mjs`: the exact arguments, and after a failure at
each command what is out and what a re-run does. A change to one of those commands is proven by the next tag only,
so merge it early in a milestone.

**Why a dry run cannot write to ghcr.io:** its job has `contents: read` and `actions: read` only, and the step gets
no token. The registry is the official `registry` image (`ci-images/registry`, ADR-0016), started on a free port
of 127.0.0.1. The script refuses any other address, every command but `docker`, and every command that
names ghcr.io. Plain HTTP is for that address only.

## Ordered release-day checklist

**A release is published first, and its pull request is merged afterwards** (#818, owner, 2026-12-30). `main` is what the quick start's
readers download, what GitHub shows as the README and what the site is built from. So it names a version only once
everybody can download it, also when the owner waits with the tag or decides against it.

**What the owner does and sees, in order:**

1. You get a list: what is new, whether every check is good, and every flaw we know of and have not repaired.
2. You are asked "Publish now?". Nothing is out before you answer, and without a yes nothing changes for anybody.
3. After your yes the new version is put out. That takes about 20 minutes, and you do nothing.
4. You are told that it is out. When its last checks are good, about 20 minutes later, you get a link to one page on GitHub.
5. On that page you press the green button "Squash and merge". From then on our own pages name the new version.

1. **Owner decision.** Select the release version and date. The supported-release policy is in
   [SECURITY.md](../../SECURITY.md): the latest release only. Keyless signing sends the
   repository/workflow identity and artifact digest to Sigstore's public transparency
   infrastructure.
2. **Version and notes.** The root `package.json` version is canonical. Use its version
   consistently in package manifests and the `.vsix`, and as the default image tag of
   `compose.yaml`, `compose.quickstart.yaml` and the Kubernetes base
   (`deploy/kubernetes/base/c4visual.yaml`) (`ghcr.io/c4visual/c4visual:<version>`; the
   quick start's readers download that file from `main`), and of the knowledge container in `compose.yaml`,
   `compose.quickstart.knowledge.yaml` and `deploy/kubernetes/components/knowledge/knowledge.yaml`. Name it as the released one in the README's status, in the support table of
   [SECURITY.md](../../SECURITY.md) and in the [roadmap](../product/roadmap.md): after the tag no file can change any more. Keep the version consistency tests green.
   Add the real `## [x.y.z] - YYYY-MM-DD` section to [CHANGELOG.md](../../CHANGELOG.md), with upgrade
   steps and language compatibility notes, in the form of [Release notes](#release-notes).
   The date, here and in the README's status, is the day it comes out in Germany, never a day still to come: a release with tomorrow's date
   reads as one that is not out. Look at it once more on the day itself: the tag keeps it for good.
   `scripts/version.test.mjs` holds the manifests, the default tags and the heading to the root
   version. A tag must be exactly `v<root-version>`; placeholder
   `0.0.0`, mismatches and empty notes are refused. Numeric prerelease identifiers obey SemVer
   (no leading zeroes). A valid `+build` suffix remains in the canonical version/Git tag/labels;
   only the derived Docker tag encodes `+` as `_`, since registries do not permit `+` in tags.
   GitHub prerelease status is derived only from a prerelease suffix in the owner-chosen version;
   build metadata alone does not mark a release as a prerelease.
   `C4V_VERSION` is the canonical version and
   `C4V_COMMIT` is the full release commit SHA, supplied as image build arguments (`.git` stays out of
   the Docker build; the compose-stack builds resolve the checked-out SHA first). Neither an
   ad-hoc environment label nor a tag changes the source version independently. Health, the sessions'
   About data, the startup log and MCP name this one build
   ([running build identity](../../apps/server/notes/running-build-identity.md)); that anyone can read
   the version is a deliberate trade-off ([security.md](../operate/security.md)).
3. **Review the release commit.** That is the last commit of the release pull request. The pull request is a **draft** and stays one until
   the version is out: GitHub merges no draft. Its branch holds today's `main`, and from here on nobody merges anything into
   `main` until the release pull request is in. A draft starts no checks, so start them by hand on the branch: `gh workflow run ci.yml --ref <branch>`,
   the same with `images.yml`, `coverage.yml` and `release.yml` (the dry run of step 4), and look that each run has this commit.
   A new commit on the branch makes all four worthless: start them again. The check of the sign-offs does not run on a draft either:
   `node scripts/dco.mjs origin/main HEAD`.
   Require all six CI jobs of `REQUIRED_CI`
   (`scripts/release.mjs`, which the preflight checks) on that exact commit, including Docker smoke,
   E2E, the Kubernetes job and the **VS Code extension smoke test**; in a run started by hand
   the last two always run their smoke tests, never only their scope step. No missing check
   counts as success. The extension's smoke test installs the `.vsix` in a real VS Code and checks
   its findings and the preview; do the wider
   [manual checks](../../apps/vscode/notes/manual-smoke-in-a-real-vs-code.md) before the tag too when
   the extension or the language server changed, since a Marketplace version cannot be replaced. The
   Docker job's step
   **Upgrade an install of each tested release** runs there too: it fills the newest published image
   and the last one of each earlier minor and starts this commit's image on their volumes
   ([ci-runner.md](ci-runner.md#the-jobs-docker-and-e2e)). Its log names them (`Upgrading from …`);
   what a release's upgrade notes promise for a starting release is asserted there
   (`checkUpgraded` in `scripts/docker-smoke.mjs`). Run the existing **Images** workflow
   on that commit and require both of its jobs green (`REQUIRED_IMAGES`): the actual Trivy scan, and
   both images started on a native arm64 runner through the compose smoke test, then on the volumes of each tested release. The no-cache image build applies
   Debian security updates even when the Node base digest has not been refreshed. Review the
   per-architecture rehearsal scan as well; it deliberately catches previously invisible npm CVEs.
   Start the **Workspace coverage** workflow by hand on that commit (about 10 minutes) and have it green, so that no release goes
   out unmeasured: `gh workflow run coverage.yml --ref <branch>`. The preflight does not check it; what a red one means stands in
   [workflow.md](workflow.md#measuring-workspace-test-coverage).
4. **Rehearse the final commit.** Complete the manual Release dry run above. Verify `SHA256SUMS`,
   both architecture inventories, labels and image attestations. Keep the actual logs/artifacts.
   The release preflight checks version/notes and the exact CI/Images run jobs before any write.
   **What must be checked by hand comes before the tag:** the rehearsal's artifacts, the changelog's
   upgrade notes and the extension's manual checks. From the tag on nothing waits for a person: the
   release starts its own image and `.vsix`, publishes, and moves `latest` minutes later, so installs that
   follow `latest` have the version before step 6. Steps 6 and 7 confirm what is out; what they
   find is repaired by the next patch release.
5. **The owner's word, then the tag.** When CI, Images, the dry run and the coverage run are finished and green on exactly that commit, the
   coordinating session shows the owner the result and the whole list of what is known and not repaired, and asks
   "Publish now?". Only right after the owner's answer is the agreed `v*` tag created on that reviewed commit and pushed. No earlier and no
   general OK counts. The tag starts the release workflow only: the gate is the finished CI run of the same
   commit, started by hand, and the tag starts no other. The release builds/validates its actual OCI
   and assets again and starts both, the image and the `.vsix`; then the isolated publishing job rechecks the gates and hashes before it
   obtains registry credentials or requests a signature. A pre-existing GitHub release is refused
   before publication. The final publisher's existing `contents: write` token also lists releases,
   including pending drafts and prereleases, through every page to an explicit empty page (ten
   releases per page, because each entry carries its notes and assets; a page over 4 MiB is
   refused). A matching tag, malformed response, repeated entry or incomplete pagination stops publication;
   the build job keeps read-only permissions and does not claim draft visibility. Immediately
   before copying, the publisher also refuses a registry version tag of either image, unless it names
   exactly the digest this run built: then an earlier attempt of the same run set it, and the
   job writes the same bytes again. GitHub absence requires the authenticated
   list to reach an empty page; registry absence requires a protocol-defined not-found response.
   Authentication, network, redirect, malformed and unknown
   responses fail closed. No clobber or replacement retry exists. Manual dispatch cannot reach
   that job. Per-tag workflow concurrency serializes this workflow's writes; do not publish the
   same version from another process or service. Absence follows the
   [GitHub release endpoint](https://docs.github.com/en/rest/releases/releases#get-a-release-by-tag-name),
   the publisher's authenticated [draft-aware listing](https://docs.github.com/en/rest/releases/releases#list-releases),
   and [Registry V2 error codes](https://distribution.github.io/distribution/spec/api/#errors),
   not a generic command failure.
6. **Verify publication.** The publishing job works in this order: it copies the same two
   checked OCI archives with all manifests and preserved digests to
   `ghcr.io/c4visual/c4visual-knowledge@<KNOWLEDGE-IMAGE-DIGEST>` and
   `ghcr.io/c4visual/c4visual@<IMAGE-DIGEST>`, by digest and without a tag, and compares each
   remote index digest; it signs both digests and `SHA256SUMS`; only then it adds the version tags
   (`:<version>`, a copy of the digest, compared again), the server's last, and it creates
   the GitHub release with the assets at the end. The signed assets stay in the run's
   `release-publication` artifact for 30 days.
   BuildKit image provenance is attached to the image; CLI/VSIX bytes and their inventories are
   covered by the signed checksum manifest. `BUILD-METADATA.json` identifies the source commit;
   it is metadata, not a separate SLSA attestation for those executable files. Then the job
   `latest` moves the image tag `latest` of both images to the same digests
   ([The image tag latest](#the-image-tag-latest)), and the job `extension` publishes the `.vsix` on the Visual Studio Marketplace (see
   [The VS Code extension on the Marketplace](#the-vs-code-extension-on-the-marketplace)); there
   is no Open VSX or npm publication.

   Then check, as an anonymous visitor, that both version tags list both architectures and that their
   images download:

   ```sh
   anon=$(mktemp -d)
   for image in ghcr.io/c4visual/c4visual ghcr.io/c4visual/c4visual-knowledge; do
     DOCKER_CONFIG="$anon" docker buildx imagetools inspect "$image:<version>"
     DOCKER_CONFIG="$anon" docker pull "$image:<version>"
   done
   rm -r "$anon"
   ```

   The inspect must list `linux/amd64` and `linux/arm64`; it reads the published index and stores
   no image. The empty configuration (buildx writes a folder into it) makes both commands
   anonymous and keeps your own ghcr.io login, which `docker logout` would end. With it, Docker
   talks to the local engine of its default context. The pull, without `--platform`, fetches the
   image for this machine's architecture. Do not pull both architectures with `--platform`: the
   local tag names one image only, the last pull keeps it, and a later `docker run` or
   `docker compose up`, which does not pull an image that is already there, then starts the
   other architecture under emulation.
7. **Check what is out.** Once the anonymous pull of step 6 works, check the running
   version/commit, CLI `--version` and installed `.vsix`; for a stable version, check the
   `extension` job's log ("published", "already published" or a notice that it was skipped) and
   that the Marketplace listing shows the version (it can take a few minutes). Verify the
   signed checksums and image identity as below.
8. **The owner merges the pull request.** Mark it ready for review: that starts its own CI run. The step **A new version is published before it is merged**
   (`scripts/release-order.mjs`) is red while an image of the version is missing or a file differs from the tag, and says which. When all is green,
   **the owner merges it, and nobody else**: not the coordinating session and not a side session. Look right before the owner is asked
   that `main` still is what it was. The same step runs once more on `main`.
   Then check the documentation site as in [The documentation site](#the-documentation-site): the **Docs** run
   on the merged commit is green and the site's Changelog page shows the new version. Update the reference deployment. Then announce the tested release.

**The tagged commit is not in the history of `main`,** because the pull request is squashed: the merged commit has the same files and
another number. The tag keeps the tagged one. What looks for the last release therefore goes by the version number and
not by the history (`lastReleaseTag` in `scripts/release.mjs`); `git describe` on `main` does not find it.

### Between the publication and the merge

`main` still names the version before, which goes on working. Nothing is in a hurry, and **no commit is added to the pull request**: its files are those of the tag.

- **A flaw that can wait or that the next patch repairs:** the owner merges as planned. The repair is a pull request of its own after that, and
  the next patch version.
- **A flaw that harms an install:** do not merge, also when the checks are green: they only ask for the images, and those stay on ghcr.io. The owner
  withdraws the GitHub release ([Failed or withdrawn release](#failed-or-withdrawn-release)). The pull request
  goes back to draft and gets the repair, the next patch version and its section in the changelog; that of the withdrawn version stays, with a word on
  what was wrong. Then the list starts again at step 3. The quick start names the good version all the time. The image tag `latest` and the
  VS Code extension on the Marketplace are the bad version until the next patch is out, so be quick for those who follow them.
- **The step says that files differ:** either the pull request has a commit after the tag, then take it out again (it belongs to the next version),
  or something else was merged into `main` meanwhile. Take that back with a pull request of its own, renew the release pull request with
  `gh pr update-branch <n>` (its files stay those of the tag, and its checks start again), merge the release, then bring the other change in again.
- **The step says that `main` has changed:** GitHub had put the pull request together before that. The same command renews it.
- **The step is red on `main` after the merge:** something came in between the check and the merge. Nobody's install is harmed: the images are out.
  Look which files it names. When they come from another change, nothing has to be repaired; a missing file of the release comes back
  with a pull request of its own.
- **ghcr.io does not answer:** the step says so. Run it again; it says nothing about the version.

## Which releases upgrade directly

An install may skip releases, and no version refuses an older database: the new version applies all
pending migrations in order at its start, and its work at start-up holds everything the start of an
earlier release did (compared from 0.1.1 to 0.6.7). A release that takes such work out again has to do it
in a migration, or a jump would miss it.

The upgrade is tested from the newest release and from the last release of each earlier minor down to the
**oldest tested release**, today 0.4.0: `OLDEST_TESTED_RELEASE` in
[`scripts/upgrade-from.mjs`](../../scripts/upgrade-from.mjs), on x86-64 and on arm64. The install guide names it and tells an older
install to take its backup and try a copy first. A published release is a starting release from the day it is out, whatever the changelog says (the
script asks the registry). Before a tag, read in the logs of the Docker job and of the Images run's arm64 job which versions they started from (`Upgrading from …`): from 0.6.2 to #738 the newest one was
left out without a word while `## Unreleased` was empty. A required stop, with a start-up check that refuses, comes
only with a migration that needs one.

## Release notes

`scripts/release.mjs prepare` copies the version's CHANGELOG section (`Unreleased` while the version is
the placeholder `0.0.0`) byte for byte into the body of the GitHub release. It refuses text before the first `###`
heading and any heading other than Added, Changed, Deprecated, Removed, Fixed and Security, except a
first `### Upgrade notes` block. That block has exactly four entries, none empty ("unchanged" and
"none" written out): `Database schema` (`unchanged` or `migrates forward (backup first)`),
`PostgreSQL image`, `Configuration` and `Manual steps`. `upgradeNotesOf` parses it into the release
metadata (`upgradeNotes`). The CHANGELOG lint (`changelogProblems`, run by `scripts/release.test.mjs`)
requires it for every release after 0.3.4 and for a non-empty Unreleased section (#383).

## Done with the first release

A record, nothing to repeat:

- **Public repository:** the prerequisites were a green run of every workflow job on hosted
  runners, private vulnerability reporting, fork-workflow approval and the owner's account privacy
  setting.
- **Release candidate:** the manual dry run could not reach the publisher then, so its write steps (GHCR
  token and absence probe, Skopeo login and copy, Cosign keyless signing, `gh release create
  --verify-tag`) first ran against the real services with the prerelease `v0.1.0-rc.1`. Its tag,
  image and prerelease stay; they are never deleted, moved or reused.
- **Package visibility:** the first copy created the `c4visual` container package on GHCR; it is
  linked to the repository and **Public**.
- **Merge rule:** squash merges with all required checks green since `v0.1.1` ([workflow.md](workflow.md) step 5,
  [CONTRIBUTING.md](../../CONTRIBUTING.md), the root `CLAUDE.md`).
- **Install instructions:** the reference deployment and the quick start pull the published image.

## A new image's first publication

The knowledge image is published for the first time with 0.6.3. Two things then differ from every other release,
and no dry run reaches them, so they ran once with a prerelease (`v0.6.3-rc.1`) before the final tag. A third one,
the image's first `latest`, runs for the first time on the final tag, because a prerelease moves none; when it stops, nothing
is written, and [the way by hand](#the-image-tag-latest) is left.

- **The package does not exist yet.** The publisher's first copy creates it. The registry answers "not found" for
  its version tag until then, which the absence check accepts; every other answer stops the job before a write.
- **Check that everybody can pull the new package.** With `v0.6.3-rc.1` the package that the workflow of the public repository
  created was public at once, without a click. Do not count on it for the next image: after the prerelease and before the
  final tag, look without a login, as in step 6:
  `DOCKER_CONFIG="$(mktemp -d)" docker buildx imagetools inspect ghcr.io/c4visual/c4visual-knowledge:0.6.3-rc.1`.
  Only when that is refused, **the owner makes the package public once:**
  GitHub → the organization `c4visual` → *Packages* → `c4visual-knowledge` → *Package settings*. There,
  under *Manage Actions access*, check that the repository `c4visual/c4visual` is listed with the role *Write* (a package
  that the workflow created has it); then *Danger Zone* → *Change visibility* → *Public*. This cannot be taken
  back to private. Then look once more without a login.

If a package stays private, the release is complete all the same and the server's image works. Installs that switch the knowledge
container on get `denied` for its image until the package is public; nothing has to be published again.

## The image tag latest

`ghcr.io/c4visual/c4visual:latest` and `ghcr.io/c4visual/c4visual-knowledge:latest` are the only tags that move. It serves container platforms that find an
update by watching one tag; `compose.yaml`, the quick start and the Kubernetes base keep naming the
version. The job `latest` of `release.yml` (`needs: publish`, tag pushes only, `packages: write`)
copies each signed digest to it and compares the result, the server's last. It checks both images before it moves the first
one: when one of them must stay, both stay.

- **Which versions:** only `major.minor.patch`. For a release candidate or a version with build
  metadata, the job says in a notice that the tag stays.
- **Never backwards:** the job fails without writing unless GitHub's latest release is the one it runs
  for and its version is above the one `latest` names (the image's version label). Where `latest`
  names it already, a re-run only compares the digest.
- **An image's first one:** the knowledge image has no `latest` before its first stable release. The job
  creates it only when the registry says that there is none and that this version is the image's only
  stable one. For the server's image a missing `latest` is an error.
- **If it fails,** the release is complete without it: fix the cause and re-run **only the failed
  job**. Never re-run the publisher for it. An image that moved before the failure stays where it is, and the re-run
  moves the other.
- **By hand,** with a login that may write the packages, when a re-run cannot help, for example because the knowledge
  image missed its first `latest` and has a second stable version by now. In this order, each digest from the
  release's assets:

  ```sh
  docker buildx imagetools create --tag ghcr.io/c4visual/c4visual-knowledge:latest ghcr.io/c4visual/c4visual-knowledge@<KNOWLEDGE-IMAGE-DIGEST>
  docker buildx imagetools create --tag ghcr.io/c4visual/c4visual:latest ghcr.io/c4visual/c4visual@<IMAGE-DIGEST>
  ```

- **A withdrawn release:** `latest` keeps naming it until the next patch release moves it on.

After a stable release, `docker buildx imagetools inspect` of each image's `latest` must show
the digest of its version tag.

## The VS Code extension on the Marketplace

[ADR-0047](../adr/0047-vscode-extension-on-the-marketplace.md) replaces "`.vsix` from
CI, no Marketplace or Open VSX". After the publisher created the GitHub release, the job
`extension` (`needs: publish`, tag pushes only, permissions `contents: read` and `id-token:
write`) downloads the `release-publication` artifact, checks `SHA256SUMS` and runs
`node scripts/publish-extension.mjs release`: plain HTTPS requests that exchange the job's OIDC
token for a Marketplace credential (Trusted Publishing) and upload that `.vsix`, no
`@vscode/vsce` (its `@vscode/vsce-sign` is proprietary, ADR-0014). Open VSX is not published to
for now (owner, 2026-12-13).

- **Which versions:** only `major.minor.patch`. A prerelease such as `0.9.0-rc.1` (and a version
  with build metadata) is not published; the job says so in a notice and the `.vsix` stays on
  the GitHub prerelease. The Marketplace's pre-release channel is not used.
- **A missing setting is a notice, not a failure:** without the repository variable
  `VSCODE_MARKETPLACE` = `trusted-publishing` the job is skipped with a notice that names it.
  Once set, a refusal (no matching Trusted Publishing policy, for example) fails the job.
- **Idempotent:** a version the Marketplace already has is a success. If the upload fails (an
  outage, a changed policy), fix the cause and re-run **only the failed job** (*Re-run failed
  jobs*): the publisher stays green and is not run again. Never re-run the publisher for it.
- **No replacement:** a published extension version cannot be overwritten. A bad version is
  fixed by the next patch release.

**Owner setup, once (not part of any pull request; done on 2026-12-13):**

1. At the [publisher management page](https://marketplace.visualstudio.com/manage), with the
   project's Microsoft account, the publisher with the id **`c4visual`** (it must equal
   `publisher` in `apps/vscode/package.json`).
2. On that publisher → **Trusted Publishing**, a policy for GitHub Actions: repository owner
   `c4visual`, repository `c4visual`, workflow file `release.yml`, no environment. A renamed
   workflow file or an added `environment:` on the job needs the policy changed with it.
3. The repository variable **`VSCODE_MARKETPLACE`** = `trusted-publishing` (Settings → Secrets
   and variables → Actions → Variables). There is no Marketplace secret: the job's OIDC token is
   exchanged for a credential valid for 15 minutes, and Azure DevOps no longer issues the global
   personal access tokens a Marketplace token would need (VS Code's guide: retired on
   2026-12-01). To pause the publication, delete the variable.

The next stable release creates the listing. Its texts and images (name, description, icon,
links, categories, keywords, banner, the details page and the changelog) come from
`apps/vscode/package.json`, `apps/vscode/media/icon.png`, `apps/vscode/README.md` and the release
sections of `CHANGELOG.md`, so each release updates them; change them there, never on the
Marketplace page alone.

## The documentation site

The site is built from `main`, so it may describe what no release has yet: a line above every page says so, and the help in the
app, which is built with its release, has none. Every release deploys the documentation site: a release commit always changes `CHANGELOG.md`,
one of the paths that start the **Docs** workflow (`.github/workflows/docs.yml`) on a push to
`main`. That run starts after the release pull request is merged, so after the publication, and
the release does not wait for it. Check it in step 8 with the merged
commit's full SHA (`gh run list` does not match a short one):

```sh
gh run list --workflow Docs --commit "$(git rev-parse <merged commit>)"
gh api repos/c4visual/c4visual/pages --jq .html_url
```

The run must be green, and the Changelog page of the site at that address (Operate → Changelog)
must show the new version's section. If the job **Deploy to GitHub Pages** failed (in 0.4.2 it
waited at `syncing_files` and stopped with "Deployment failed, try again later.", an outage on
GitHub's side), deploy again:

- **Within a day of the run:** re-run only the failed job (*Re-run failed jobs*). It deploys the
  site artifact `github-pages` that the build job uploaded, which `actions/upload-pages-artifact`
  keeps for one day by default.
- **Later:** the artifact is gone, and re-running the deploy job alone fails with
  `No artifacts named "github-pages" were found`. Re-run the whole run (*Re-run all jobs*), which
  builds the site again from the merged commit. Starting Docs by hand on `main` (*Run workflow*)
  works too, but it builds `main`'s current head, so use it only when `main` has not moved past
  the release in a way that changes the site.

Docs stays outside the release preflight (`REQUIRED_CI` in `scripts/release.mjs`) on purpose: a
GitHub Pages outage must not block a release whose image and assets are fine.

## Verify what was published

Use the exact release tag and image digest from the release inputs, and cosign 3 (the release
signs with it; cosign 2 cannot read its bundle format). With the downloaded assets:

```sh
sha256sum --check SHA256SUMS
cosign verify-blob --bundle SHA256SUMS.sigstore.json \
  --certificate-identity "https://github.com/c4visual/c4visual/.github/workflows/release.yml@refs/tags/v<VERSION>" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" SHA256SUMS
cosign verify \
  --certificate-identity "https://github.com/c4visual/c4visual/.github/workflows/release.yml@refs/tags/v<VERSION>" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" \
  ghcr.io/c4visual/c4visual@<IMAGE-DIGEST> ghcr.io/c4visual/c4visual-knowledge@<KNOWLEDGE-IMAGE-DIGEST>
```

Do not substitute a broad identity regex or skip transparency verification. [GitHub's artifact
attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations)
require an Enterprise Cloud plan for private repositories; this preparation uses
BuildKit provenance and prepares tag-only Cosign signing rather than assuming that entitlement.
The commands and limitations follow [Docker's attestation guide](https://docs.docker.com/build/ci/github-actions/attestations/),
[Trivy's image SBOM documentation](https://trivy.dev/docs/latest/target/container_image/#sbom)
and [Sigstore's blob signing guide](https://docs.sigstore.dev/cosign/signing/signing_with_blobs/).
No signing service is contacted during a manual rehearsal.

## Failed or withdrawn release

A failed preparation/pre-publication gate starts no external publication. When a fault in the
tagged commit itself stops it (a rerun runs the same code), fix it in the release pull request, which is still a draft, and give it the next
patch version; the tag stays where it is, without a release, and `main` never named that version. The publishing job's
log shows the last stage it reached; an external registry/release operation cannot be an atomic
transaction, so stop, inspect the exact digest and report what was written before retrying:

- **Before the first version tag** (a copy by digest, a remote digest check, `cosign sign` or
  `cosign sign-blob` failed, for example during a Sigstore or OIDC outage): the registry holds at
  most untagged images under their digests, perhaps with a signature, and no version tag or
  release. Re-run the failed publishing job once the cause is
  gone; it copies the same digests again (no change) and signs them again.
- **Between the two version tags:** the knowledge image has its version tag, the server's has none, and there is no
  release. Whoever pulls that image by hand in the meantime has a new container beside an old server. That does no harm, because the server gives a container of
  another version no jobs and says so on its page. **Re-run the failed job.** It accepts the
  tag that is there, because it names this run's digest, writes the same bytes again and goes on with the
  server's.
- **After both version tags** (`gh release create` failed): both images are out, the release is missing. Re-run the failed
  job; it finds its own two tags and creates the release. When it says that a release exists already, a
  draft may be left from the failed attempt: look at it, delete the **draft** by hand and re-run.
- **The release is out, but the job is red** (GitHub published it and the answer was lost, the job was cancelled right
  after, or keeping its artifact failed): it is complete when it is no draft and has every asset of `SHA256SUMS`. A re-run
  is refused for ever, and the jobs `latest` and `extension` wait for this job, so do their work by hand: move
  [`latest`](#the-image-tag-latest) of both images, and upload the release's own `.vsix` on the
  [publisher management page](https://marketplace.visualstudio.com/manage) (the extension → *Update*). The same after a release that
  was created by hand.

**What a re-run attaches belongs to the tags it finds.** Before it writes, the job checks all of it again: the files against `SHA256SUMS`, which covers
`BUILD-METADATA.json` with the commit and both digest files; that the git tag still names that commit, with green CI and Images on it; and that each version tag
names the digest in its file. Then it signs both digests and `SHA256SUMS` anew, so the release has the signatures of the attempt that created it.

**The VS Code extension** is published only after a green publisher, so no re-run of the publisher meets a published one. A re-run of its own job takes a version that the
Marketplace already has as a success.

**Always *Re-run failed jobs*, never *Re-run all jobs*.** The failed job takes the archives of the first attempt, which
the artifact `release-preparation` keeps for seven days. A new build has other bytes, and the publisher refuses them as soon as one version
tag exists ("never replace a published image"). So publish no release of this version, and go on with the next patch version,

- when a version tag names another digest than `IMAGE-DIGEST` or `KNOWLEDGE-IMAGE-DIGEST` (compare with
  `docker buildx imagetools inspect <image>:<VERSION>`), or
- after seven days, unless both version tags are there with the right digests: then the way by hand below is open for 30 days.

A version tag that is left over then belongs to no release; it stays. When it was the knowledge image's first one, the next
release's job `latest` stops for both images, because that image has two stable versions and no `latest`: move both
[by hand](#the-image-tag-latest) then.

**By hand,** when both version tags name the right digests but a re-run cannot create the release: download the run's
`release-publication` artifact. It holds the folder `assets/`
(the release assets, `SHA256SUMS`, its signature bundle and `RELEASE-NOTES.md`) and, beside it,
`remote-index-*.json`, the publisher's registry checks, which are not release assets. Run every command inside
`assets/`: `cd assets`, then `sha256sum --check SHA256SUMS` and `cosign verify-blob` as in
[Verify what was published](#verify-what-was-published), and create the release by hand from
those exact files: `gh release create v<VERSION> * --verify-tag --title "C4visual <VERSION>"
--notes-file RELEASE-NOTES.md` (add `--prerelease` for a prerelease version).

Never overwrite a version tag (only [`latest`](#the-image-tag-latest) moves). If a published version is bad, the owner withdraws its GitHub release, clearly warns
users and publishes a new fixed patch version. Never move or reuse a release tag. Revoke a leaked
credential separately; deleting a release does not undo an image pull or remove transparency logs.
