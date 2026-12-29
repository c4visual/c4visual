# Upgrade

<p class="lead">From one release to the next: what to read first, the steps, and how often.</p>

## Before you upgrade

On Kubernetes, the steps are those of [Upgrade on Kubernetes](kubernetes.md#upgrade-on-kubernetes); read the
release notes the same way. With the [knowledge container](knowledge-container.md#upgrade-both-together) switched on, the steps below take
both images; without it there is nothing to do for it.

Before you upgrade, read the new release's entry in the [changelog](changelog.md): it names the
steps an upgrade needs, such as a setting to change before the new version starts. From the
release after 0.3.4 on, each entry opens with `Upgrade notes`, four lines that say whether the
database schema migrates, whether the PostgreSQL image changes, which configuration changes and
which manual steps there are (`unchanged` and `none` are written out). Read them for every
release you skip over, too.

**You may skip releases.** The server applies all pending database migrations in order, whatever version
you come from. An upgrade in one step is tested from version 0.4.0 on: each release starts on the data of
the last release of every minor version since then. From an older version it works the same way but is not
tested, so take the backup of step 1 and, if you can, try the upgrade on a restored copy first.

## The steps

1. Read the release notes and **take a backup** ([Backup and restore](backup.md#take-a-backup)). Database migrations only go forward; a
   rollback means going back to the old release first (check out its tag, set the old `C4V_IMAGE`, and the old
   `C4V_KNOWLEDGE_IMAGE` if `.env` has one; built from source: set the old `C4V_VERSION` and build again) and then restoring that backup. An older version refuses to start on a database that a
   newer version migrated: with `restart: unless-stopped` its container then restarts in a loop,
   and `docker compose logs c4visual` shows `startup failed` with `The database was migrated by a
   newer C4visual than this build`. Start the newer version again, or restore the backup.
2. Get the new release, set `C4V_IMAGE` in `.env` to its version
   (`ghcr.io/c4visual/c4visual:<new version>`), and `C4V_KNOWLEDGE_IMAGE` too if it is set there, pull its image and
   [verify](install.md#verify-the-image) it, then start it:

   ```sh
   git fetch --tags
   git checkout <new release tag>
   docker compose pull
   docker compose up -d
   ```

   Built [from source](install.md#build-the-image-from-source): set `C4V_VERSION` in `.env` to the new
   version (or its tag) and rebuild instead of pulling; the build command stamps the new commit.
   A `C4V_COMMIT` line in `.env` has no effect; you can delete it. With the knowledge container, build
   [both images](knowledge-container.md#build-both-from-source).

   ```sh
   docker compose -f compose.yaml -f compose.build.yaml build --build-arg C4V_COMMIT=$(git rev-parse HEAD)
   docker compose up -d
   ```

   The server applies pending database migrations at startup and recompiles
   cached models with the new engine on first access. Compare `.env.example` with your `.env` for
   new variables.

   Your own Compose settings (resource limits, the company CA, the AI key file, the mirror token)
   belong in the one `compose.override.yaml` next to `compose.yaml`, which `docker compose up -d`
   reads by itself. An install that was started with extra files (`-f compose.ai.yaml`,
   `-f compose.mirror.yaml`) loses their mounts with the plain command, and the server then
   refuses to start: move their lines into `compose.override.yaml` before you upgrade.
3. Check `docker compose ps` and `docker compose logs c4visual`. The `server ready` line,
   public `/api/v1/health` and account menu’s About dialog identify the same running version and
   full commit; MCP initialization reports that version. A development image reads `<root version>-dev+<12 commit digits>`;
   an unstamped build explicitly reads `dev+unknown` and reports a null commit. Old images (and a
   source build's cache) stay on the disk until `docker image prune` (and `docker builder prune`)
   remove them.
4. Then update the `c4visual` command line and the VS Code extension to the same release
   ([Expert tools](../model/expert-tools.md)). The server comes first: newer tools may accept files
   that an older server still refuses.

## Files, rhythm and base images

**Your architecture files.** An upgrade never rewrites the `.c4v`, `.bpmn` and `.md` files in the git
repository. A workspace that compiles keeps compiling with later releases; a release that changes
the language says so in its release notes, and a breaking change comes with a new major version
of the language and a migration note for existing files (the
[compatibility promise](../reference/language-specification.md) of the language reference).

**How often.** Upgrade to each release, at least once a month, and within a week of a release
that names a security fix ([security policy](../../SECURITY.md): only the latest release gets
fixes). The base images are pinned by digest: the Dockerfile's Node 24 image
(`node:24-trixie-slim@sha256:…`) and `compose.yaml`'s PostgreSQL 17 image
(`postgres:17@sha256:…`). Nothing in your install changes between upgrades. When Debian, Node or
PostgreSQL publish fixes, Dependabot proposes the new digests to the project within a week, and a
weekly rebuild scans the image for known vulnerabilities (Trivy); the next release brings the
fixes. An image built from source can take Debian's security updates between releases: once a
month, rebuild it without the layer cache, so the image applies them to the runtime base
packages, as well as reinstalling git and its certificates. This includes fixes published before
the upstream Node image is rebuilt:

```sh
docker compose -f compose.yaml -f compose.build.yaml build --no-cache --build-arg C4V_COMMIT=$(git rev-parse HEAD) c4visual
docker compose up -d
```

A new Node major comes with C4visual itself: a newer release changes the Dockerfile, and the
upgrade above applies it.

**PostgreSQL major versions** (e.g. 17 → 18) need a dump and restore: back up, change the image
in `compose.yaml` (tag and digest; `docker buildx imagetools inspect postgres:18` prints the
digest), then [restore](backup.md#restore) into the new, empty volume.
