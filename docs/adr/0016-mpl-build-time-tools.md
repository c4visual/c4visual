# ADR-0016: MPL-2.0 for unmodified build- and test-time tools, CC0-1.0 allowed

- **Status:** Accepted
- **Date:** 2026-11-04
- **Updated:** 2026-11-29: CI-only tools in their own container, the `dbt parse` image
  (see [Update 2026-11-29](#update-2026-11-29-ci-only-tools-the-dbt-parse-image)).
  2026-11-30: the `dbt parse` image is dbt Labs' dbt-core image plus one pinned adapter install
  (see [Update 2026-11-30](#update-2026-11-30-the-dbt-parse-image-dbt-core-plus-a-pinned-adapter)).
  2026-12-12: the Kubernetes tools kustomize, kubeconform and kind (see
  [Update 2026-12-12](#update-2026-12-12-the-kubernetes-tools-kustomize-kubeconform-and-kind)).
  2026-12-21: the tools' Dockerfiles moved from `.github/` to `ci-images/`; the paths below are
  those of their time. GitHub refused Dependabot's image updates under `.github/`.
  2026-12-28: the registry of the release's dry run (see
  [Update 2026-12-28](#update-2026-12-28-the-dry-runs-registry)).
  2026-12-28: the first MPL-2.0 part that ships has its own decision, as this ADR asks for:
  [ADR-0054](0054-eigen-inside-onnx-runtime.md).
- **Amends:** [ADR-0014](0014-mit-license-dependency-policy.md)

## Context

ADR-0014 allows MIT, Apache-2.0, BSD-2/3-Clause, ISC and 0BSD, plus elkjs and the bpmn.io
packages, and rules out other copyleft licenses. Vite 8 (ADR-0010) has a hard dependency on
`lightningcss`, which is MPL-2.0. Vitest 5 runs on Vite, and Tailwind CSS 4's Vite plugin uses
lightningcss as well, so every package's tests and the web build pull it in.

MPL-2.0 is file-level weak copyleft: its obligations cover the MPL-licensed files themselves, and
only when those files are distributed in modified form or as part of a binary. lightningcss runs
at build and test time. Its output (our CSS) is not covered, and it is not part of the SPA bundle,
the server, the CLI, the VS Code extension or the Docker runtime image.

## Decision

- MPL-2.0 is allowed for **unmodified packages that run only at build or test time** and are not
  bundled into anything we ship.
- Each such package is named, with its reason, in the exception list of the license check
  (`scripts/check-licenses.mjs`, run as `pnpm check-licenses` in CI). Currently: `lightningcss`
  and its platform binaries (`lightningcss-*`), via Vite.
- An MPL-2.0 package that would ship at runtime still needs its own decision.
- **CC0-1.0 joins the general allowlist.** It is a public-domain dedication, more permissive than
  MIT; the first case is `railroad-diagrams` (dev-only, via `langium-cli`).

## Consequences

- Vite 8, Vitest 5 and Tailwind CSS 4 can be used as decided in ADR-0010; Langium's CLI passes the
  check.
- Reviewers check that an excepted package stays build- or test-time only. The third-party notices
  file (ADR-0014) covers shipped dependencies only.

## Alternatives considered

- **Remove lightningcss through a pnpm override:** breaks Vite's CSS pipeline and Tailwind 4.
- **Check only production dependencies:** would hide dev-tool licenses entirely; named exceptions
  keep every non-standard license visible.
- **Other bundler and test runner:** ADR-0010 chose Vite and Vitest; changing that for a build-time
  tool license costs more than it protects.

## Update 2026-11-29 (CI-only tools: the `dbt parse` image)

Update 2026-11-29 ("dbt +
MetricFlow"; the rule "dbt version": "official adapter image by digest, an
ADR-0016-style amendment for CI-only tools") and [ADR-0042](0042-physical-sources-and-dwh.md)
§11. The CI step `pnpm dbt-parse` runs it.

The dbt export is checked by running `dbt parse` on a fixture project in CI. dbt is a Python
tool: it is no npm package, `pnpm check-licenses` never sees it, and its licence closure holds
licences outside ADR-0014's list. This update states when such a tool may run, the precedents
being Skopeo (`.github/skopeo/Dockerfile`, Apache-2.0, the release workflow) and Trivy
(`.github/trivy/Dockerfile`, Apache-2.0, the weekly image scan).

**A CI-only tool** (not a dependency in ADR-0014's sense) is allowed with open-source licences
outside ADR-0014's list in its closure (weak and strong copyleft included), when all of these
hold:

- **Its own container, unmodified:** it runs as its publisher's official image, pinned by
  digest in a Dockerfile of its own under `.github/<tool>/` (Dependabot's `docker` entry proposes
  new digests; `scripts/base-images.test.mjs` pins it), with **no pip, npm or other install of
  our own** on top. The tool itself is under an allowed licence (dbt-core and its adapters:
  Apache-2.0); every licence of the closure is known, and none is source-available or
  proprietary (BSL, SSPL or any licence that limits use stay excluded as ADR-0014 has it, also
  in CI).
- **Never shipped or bundled:** nothing of it enters the pnpm workspace, the Docker image, the
  SPA, the CLI, the VS Code extension or a release asset (image, `.vsix`, CLI bundle, SBOM,
  notices). It reads our fixture and writes only throw-away output inside the CI job, which
  never ships either. Since we distribute none of it, no copyleft obligation reaches C4visual.
- **No telemetry:** the tool's usage reporting is off, by every switch it has. For dbt:
  `DO_NOT_TRACK=1` and `DBT_SEND_ANONYMOUS_USAGE_STATS=false` in the step and
  `flags: send_anonymous_usage_stats: false` in the fixture's `dbt_project.yml` (the precedent for IBM's font telemetry).
- **Its closure recorded here:** the Python (or other) packages the pinned image carries, with
  their licences, so a reviewer sees what runs. A digest bump that adds a licence not listed
  below updates this list in the same change.

**The `dbt parse` image.** The plan names dbt Labs' official adapter image
`ghcr.io/dbt-labs/dbt-postgres` (Apache-2.0): `dbt parse` needs a profile and an adapter, not
a database connection. Its Python licence closure, read on 2026-11-29 from the packages'
metadata in `ghcr.io/dbt-labs/dbt-postgres:1.9.latest` and in
`ghcr.io/dbt-labs/dbt-core:1.12.latest` (the dbt-core minor current that day), as the union of
both images (the adapter image has no metricflow, the core image no adapter):

| Licence | Packages |
|---|---|
| Apache-2.0 | dbt-core, dbt-postgres, dbt-adapters, dbt-common, dbt-extractor, dbt-protos, dbt-semantic-interfaces, dbt-core-experimental-parser, metricflow, mashumaro, msgpack, requests, snowplow-tracker, parsedatetime, importlib-metadata, lazy-importer, opentelemetry-api, types-requests |
| MIT | agate, leather, python-slugify, pytimeparse, daff, deepdiff, ordered-set, orderly-set, jsonschema, jsonschema-specifications, referencing, rpds-py, attrs, pydantic, pydantic-core, annotated-types, typing-inspection, more-itertools, pytz, pyyaml, charset-normalizer, urllib3, six, zipp, sqlglot, rapidfuzz, tabulate, pip, setuptools, wheel |
| BSD-3-Clause (or BSD) | babel, click, colorama, idna, isodate, jinja2, markupsafe, networkx, protobuf, sqlparse, python-dotenv |
| Apache-2.0 or BSD (dual) | packaging, python-dateutil |
| PSF-2.0 | typing-extensions (and the Python interpreter of the base image) |
| **MPL-2.0** | **pathspec** (a dependency of dbt-core and dbt-common), **certifi** (through requests) |
| **Artistic-1.0 or GPL-2.0-or-later** (dual) | **text-unidecode** (through agate → python-slugify) |
| **LGPL-3.0-or-later with exceptions** | **psycopg2-binary** (dbt-postgres's driver; only in the adapter image) |

The base image's Debian system packages (glibc, OpenSSL and others under GPL, LGPL and
permissive licences) count as part of the same container and follow the same rule.

**Observed on 2026-11-29, for the CI step:** the newest tag of `ghcr.io/dbt-labs/dbt-postgres` is
`1.9.latest` (dbt-core 1.9.0, built 2024-12-09), while `ghcr.io/dbt-labs/dbt-core` carries
current minors (1.12.7) but no adapter. The rule asks for "the dbt-core minor current when the
export is written" on "the official adapter image"; if no official image holds both when CI pins it,
that is a decision of its own (an image we build, a pip install or a dbt-core image with an
adapter are each a change to this rule), recorded as a further update here before the step
lands, never decided inside the CI change.

**What stays out:** `mf validate-configs` stays out of CI as ADR-0042 §12 decides; this
update allows running `dbt parse`, not MetricFlow's CLI. The dbt-core 1.12 image bundles the
`metricflow` package, whose metadata (0.213.0) reads Apache-2.0 where ADR-0042 §12 has "BSL";
whether that reopens `mf validate-configs` is left to a follow-up of ADR-0042, not decided here.

Following the rule "dbt version" (official image by
digest, telemetry off), the Skopeo and Trivy precedents (an isolated, digest-pinned CI tool that Dependabot maintains
and whose output never ships) and this ADR's own reasoning (copyleft obligations
attach to distribution, and nothing of these tools is distributed).

## Update 2026-11-30 (the `dbt parse` image: dbt-core plus a pinned adapter)

The update of 2026-11-29 left this case to a decision of its own: no official dbt Labs image carries dbt-core
1.12 together with an adapter. `ghcr.io/dbt-labs/dbt-postgres` still ends at `1.9.latest`
(dbt-core 1.9.0, which refuses the error group `Deprecations` that `--warn-error-options` names),
and `ghcr.io/dbt-labs/dbt-core:1.12.7` (the `1.12.latest` tag that day) has no adapter, so
`dbt parse` stops with "Could not find adapter type postgres".

**Decision.** `.github/dbt/Dockerfile` starts `FROM ghcr.io/dbt-labs/dbt-core:1.12.7@sha256:…`
(dbt Labs' official image, pinned by its index digest; Dependabot's `docker` entry proposes new
digests, `scripts/base-images.test.mjs` pins the line) and adds the adapter with **one pinned
install**, the one exception to "no pip, npm or other install of our own":

- exactly `dbt-postgres==1.11.0` and its driver `psycopg2-binary==2.9.13`, each with its wheel's
  SHA-256 (`.github/dbt/requirements.txt`, `pip install --no-deps --require-hashes`), so pip
  resolves nothing and downloads nothing unnamed; `pip check` in the same layer proves that the
  base image's dbt-core 1.12 carries every other dependency;
- both are bumped by hand (Dependabot reads the `FROM` line, not the requirements), and a bump
  that brings a licence outside the closure table updates it in the same change;
- nothing else of the rule changes: never shipped or bundled, telemetry off (`ENV DO_NOT_TRACK=1
  DBT_SEND_ANONYMOUS_USAGE_STATS=false` in the image, the same two `--env` on the container and
  the fixture's `send_anonymous_usage_stats: false`), and the container runs with
  `--network none`: parsing reads the fixture and reaches no host.

**The closure.** The built image holds the packages of `ghcr.io/dbt-labs/dbt-core:1.12.7` (read
from its `pip list` on 2026-11-30) plus `dbt-postgres` (Apache-2.0) and `psycopg2-binary`
(LGPL-3.0-or-later with exceptions); every one of them is in the table of the update of
2026-11-29, which adds no row. The core image has none of `dbt-semantic-interfaces`,
`types-requests` and `ordered-set`, so the table stays a superset.

**Where it runs.** `node scripts/dbt-parse.mjs` (`pnpm dbt-parse`) builds the image, copies
`packages/context-pack/test/dbt-fixture` into a container (`docker cp`: the runner and its Docker
daemon are separate containers, ADR-0020) and runs `dbt parse` there with deprecations as errors
(`--warn-error-options '{"error": ["Deprecations"]}'`); CI's job `docker` runs it after the image
smoke test and before its last step, the cache trim. The image is removed afterwards; the daemon's build cache keeps its layers.

**Alternatives considered.** A `pip install` in the CI step itself: the same packages, but
outside a file that Dependabot and `scripts/base-images.test.mjs` see, and repeated in every run.
Waiting for an official adapter image of dbt-core 1.12: dbt Labs publishes none (the adapter
images stopped at 1.9), and `dbt parse` in CI would wait with it.

Option (a), following this
ADR's update of 2026-11-29 ("a decision of its own, recorded as a further update") and the
Skopeo precedent (`.github/skopeo/Dockerfile`, an isolated, digest-pinned CI tool); the pins by
hash, `--no-deps`, `pip check` and `--network none` following the same
update's "every licence of the closure is known" and invariant 2 (the same files give the same
image).

## Update 2026-12-12 (the Kubernetes tools: kustomize, kubeconform and kind)

Issue #382 and [ADR-0001](0001-self-hosted-single-tenant.md)'s update of 2026-12-12. CI's job
`kubernetes` (`scripts/k8s-smoke.mjs`, `pnpm k8s-smoke`) renders the Kubernetes base, validates
it and applies it to a throwaway cluster. Three CI-only tools, none of them an npm package, under
the rule of the update of 2026-11-29:

| Tool | How it is pinned | Licence |
|---|---|---|
| kustomize 5.8 | The Kubernetes project's official image `registry.k8s.io/kustomize/kustomize`, by version and digest in `.github/kustomize/Dockerfile` (Dependabot's `docker` entry) | Apache-2.0 |
| kubeconform 0.8 | Its author's official image `ghcr.io/yannh/kubeconform`, by version and digest in `.github/kubeconform/Dockerfile` (Dependabot's `docker` entry) | Apache-2.0 |
| kind 0.33 | Its **release binary** for the machine's platform, checked against the SHA-256 of the release's asset before every use (`KIND` in `scripts/k8s-smoke.mjs`), with the node image `kindest/node` by the version and digest that kind release names | Apache-2.0 (kind); the node image holds Kubernetes (Apache-2.0), containerd and runc (Apache-2.0) on a Debian base whose packages follow the update of 2026-11-29 |

**The exception: a release binary.** kind publishes no image of its command line (it drives the
host's Docker to create the node container, so it runs on the host), and `pnpm k8s-smoke` runs it
on Windows too. The rule's "its own container" therefore gives way, for kind alone, to: the
publisher's unmodified release binary, its SHA-256 per platform pinned in the script, downloaded
from the GitHub release over HTTPS and checked before every run, kept only in the system's
temporary folder, never in the workspace, the image or a release asset. The node image is pinned
by the digest the kind release names, because an image of the same tag built for another kind
release may differ; kind, its checksums and the node image are bumped by hand together
(Dependabot reads none of them), and kubeconform validates against the node's Kubernetes version.

**Unchanged:** kustomize and kubeconform run unmodified as `docker run` of their Dockerfile's
`FROM` image (nothing installed on top), kustomize with `--network none`; kubeconform downloads
the JSON schemas of that Kubernetes version from `github.com/yannh/kubernetes-json-schema`
(Apache-2.0). None of the three has usage reporting. Nothing of them is shipped or bundled: they
read the base and the throwaway overlay, and the cluster is deleted after the run.

**Alternatives considered.** kubectl's built-in kustomize: the job would then need a kubectl
binary pinned the same way, and the rendered base would depend on that kubectl's kustomize
version; the smoke test uses the node's kubectl only to apply what the pinned kustomize rendered.
k3d instead of kind: also a release binary, plus the k3s image, a distribution of its own;
kind is the Kubernetes project's own tool (SIG Testing), and its node image runs upstream
Kubernetes.

## Update 2026-12-28 (the dry run's registry)

Issue #647. The release's dry run publishes the built image to a throwaway registry inside its job
(`scripts/publish-release.mjs`), so that the publisher runs before a real tag needs it. The registry is
a CI-only tool under the rule of the update of 2026-11-29: CNCF Distribution 3.1 (Apache-2.0) as the Docker
Official Image `registry`, unmodified, pinned by version and digest in `ci-images/registry/Dockerfile`
(Dependabot's `docker` entry). Its Alpine base's packages follow the same rule. It listens on the job's loopback
address, is removed with its data after the step, and nothing of it is shipped. Its trace export is off in the image
(`OTEL_TRACES_EXPORTER=none`).
