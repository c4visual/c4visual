// The base images of the deployment:
// - the Dockerfile's Node image and compose.yaml's PostgreSQL image are pinned by digest, and the
//   Trivy image of the weekly scan, the Skopeo image of the release, the registry of its dry run and
//   the dbt-core image of CI's `dbt parse` too (ci-images/trivy, ci-images/skopeo, ci-images/registry,
//   ci-images/dbt; the dbt image's adapter is
//   pinned by wheel hash, ADR-0016's update of 2026-11-30), and the kustomize and kubeconform
//   images of CI's job `kubernetes` (ci-images/kustomize, ci-images/kubeconform, ADR-0016's update of
//   2026-12-12); the quick start's two pins (compose.quickstart.yaml) are held to compose.yaml's
//   digest by scripts/quick-start.test.mjs, the Kubernetes base's PostgreSQL here: Dependabot
//   updates both in one pull request (the multi-ecosystem group `postgres`), and this test fails
//   when one comes alone;
// - Dependabot's `docker` and `docker-compose` entries propose their new digests and ignore majors,
//   which are bumped by hand (a PostgreSQL major needs a dump and restore);
// - the images that keep only the tag (compose.dev.yaml, ci.yml's postgres service, the E2E's mock
//   images, the CI runner) use the same majors, and Node's major is .node-version's;
// - .github/workflows/images.yml rebuilds the image weekly without the layer cache and scans it and
//   compose.yaml's PostgreSQL with Trivy, on the runners the repository variable CI_RUNNER picks
//   (ADR-0020, update 2026-12-01: the self-hosted ones or ubuntu-latest), starts the image on
//   GitHub's native arm64 runner, and upgrades from the releases that ci.yml upgrades from;
// - every workflow pins its actions by commit SHA, and the release workflow its QEMU and BuildKit
//   images by version and digest: Dependabot's github-actions entry keeps the SHAs current, the
//   two images are bumped by hand. No Dockerfile names a frontend image (`# syntax=`): the
//   digest-pinned BuildKit builds them with its own built-in frontend.

import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { REQUIRED_IMAGES } from "./release.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const DIGEST = "@sha256:[0-9a-f]{64}";

/** A GitHub expression: `text` in dollar sign and double braces. */
const expression = (text) => `$${"{{"} ${text} }}`;
const NODE = "node:24-trixie-slim";
const POSTGRES = "postgres:17";

/** The `FROM` lines of a Dockerfile. */
const froms = (text) => text.split("\n").filter((line) => line.startsWith("FROM "));

/** The `image:` lines of compose.yaml's services, indented by four spaces. */
const composeImages = () =>
  [...read("compose.yaml").matchAll(/^ {4}image: (.+)$/gm)].map((match) => match[1]);

test("the Dockerfile pins its one base image by digest, and every stage starts from it", () => {
  const dockerfile = read("Dockerfile");
  expect(froms(dockerfile)).toEqual([
    expect.stringMatching(new RegExp(`^FROM ${NODE}${DIGEST} AS base$`)),
    "FROM base AS build",
    "FROM base AS search-model",
    "FROM base AS knowledge",
    // The last one: a build without a target gives the server.
    "FROM base AS runtime",
  ]);
  // Dependabot reads FROM lines, not ARG defaults: no build argument names the image.
  expect(dockerfile).not.toMatch(/^ARG NODE_IMAGE/m);
});

test("no Dockerfile pulls a frontend image: the pinned BuildKit's built-in one builds them", () => {
  for (const file of [
    "Dockerfile",
    ".github/runner/Dockerfile",
    "ci-images/dbt/Dockerfile",
    "ci-images/skopeo/Dockerfile",
    "ci-images/registry/Dockerfile",
    "ci-images/trivy/Dockerfile",
    "ci-images/kustomize/Dockerfile",
    "ci-images/kubeconform/Dockerfile",
  ]) {
    // A parser directive stands before the first instruction or comment line of its own.
    expect(read(file), file).not.toMatch(/^#\s*syntax\s*=/im);
  }
});

test("compose.yaml pins PostgreSQL by digest; the C4visual images are the release's", () => {
  // The project's own image by its release tag, which is never moved (scripts/version.test.mjs
  // holds it to the root version); compose.build.yaml builds it from the Dockerfile instead.
  expect(composeImages()).toEqual([
    expect.stringMatching(/^\$\{C4V_IMAGE:-ghcr\.io\/c4visual\/c4visual:[0-9][^}]*\}$/),
    expect.stringMatching(new RegExp(`^${POSTGRES}${DIGEST}$`)),
    expect.stringMatching(
      /^\$\{C4V_KNOWLEDGE_IMAGE:-ghcr\.io\/c4visual\/c4visual-knowledge:[0-9][^}]*\}$/,
    ),
  ]);
});

test("the Kubernetes base runs compose.yaml's PostgreSQL, by the same digest", () => {
  const postgres = composeImages().find((image) => image.startsWith(`${POSTGRES}@`));
  const base = read("deploy/kubernetes/base/postgres.yaml");
  expect([...base.matchAll(/^ {10}image: (.+)$/gm)].map(([, image]) => image)).toEqual([postgres]);
});

test("the Kubernetes tools are their publishers' official images, pinned by version and digest", () => {
  expect(froms(read("ci-images/kustomize/Dockerfile"))).toEqual([
    expect.stringMatching(
      new RegExp(`^FROM registry\\.k8s\\.io/kustomize/kustomize:v\\d+\\.\\d+\\.\\d+${DIGEST}$`),
    ),
  ]);
  expect(froms(read("ci-images/kubeconform/Dockerfile"))).toEqual([
    expect.stringMatching(
      new RegExp(`^FROM ghcr\\.io/yannh/kubeconform:v\\d+\\.\\d+\\.\\d+${DIGEST}$`),
    ),
  ]);
});

test("the images that keep only the tag follow the pinned majors", () => {
  expect(read(".node-version").trim()).toBe(/^node:(\d+)-/.exec(NODE)[1]);
  expect(read(".github/runner/Dockerfile")).toMatch(new RegExp(`^ARG NODE_IMAGE=${NODE}$`, "m"));
  for (const file of ["apps/web/e2e/compose.oidc.yaml", "apps/web/e2e/compose.interview.yaml"]) {
    expect(read(file), file).toMatch(new RegExp(`^ {8}FROM ${NODE}$`, "m"));
  }
  expect(read("compose.dev.yaml")).toMatch(new RegExp(`^ {4}image: ${POSTGRES}$`, "m"));
  expect(read(".github/workflows/ci.yml")).toMatch(new RegExp(`^ {8}image: ${POSTGRES}$`, "m"));
});

test("the scanner is Trivy, pinned by version and digest", () => {
  expect(froms(read("ci-images/trivy/Dockerfile"))).toEqual([
    expect.stringMatching(new RegExp(`^FROM aquasec/trivy:\\d+\\.\\d+\\.\\d+${DIGEST}$`)),
  ]);
});

test("the OCI materializer is the official Skopeo stable image, pinned by version and digest", () => {
  expect(froms(read("ci-images/skopeo/Dockerfile"))).toEqual([
    expect.stringMatching(
      new RegExp(`^FROM quay.io/skopeo/stable:v\\d+\\.\\d+\\.\\d+-immutable${DIGEST}$`),
    ),
  ]);
});

test("the dry run's throwaway registry is the Docker Official Image, pinned by version and digest", () => {
  expect(froms(read("ci-images/registry/Dockerfile"))).toEqual([
    expect.stringMatching(new RegExp(`^FROM registry:\\d+\\.\\d+\\.\\d+${DIGEST}$`)),
  ]);
});

test("the dbt parse image is dbt Labs' dbt-core 1.12 image by version and digest plus a hash-pinned adapter", () => {
  const dockerfile = read("ci-images/dbt/Dockerfile");
  expect(froms(dockerfile)).toEqual([
    expect.stringMatching(new RegExp(`^FROM ghcr\\.io/dbt-labs/dbt-core:1\\.12\\.\\d+${DIGEST}$`)),
  ]);
  // The one install of our own (ADR-0016, update 2026-11-30): exact versions by wheel hash, no
  // dependency resolution, and pip check proves that the base image carries everything else.
  expect(dockerfile.split("\n").filter((line) => line.includes("pip install"))).toEqual([
    "RUN pip install --no-cache-dir --no-deps --require-hashes --disable-pip-version-check --requirement /tmp/requirements.txt \\",
  ]);
  expect(dockerfile).toContain("\n    && pip check \\\n");
  expect(dockerfile).toMatch(/^ENV DO_NOT_TRACK=1 DBT_SEND_ANONYMOUS_USAGE_STATS=false$/m);
  const requirements = read("ci-images/dbt/requirements.txt");
  const pins = requirements.split("\n").filter((line) => /^[^\s#]/.test(line));
  expect(pins).toEqual(["dbt-postgres==1.11.0 \\", "psycopg2-binary==2.9.13 \\"]);
  expect(requirements.match(/^ {4}--hash=sha256:[0-9a-f]{64}$/gm)).toHaveLength(pins.length);
});

test("every workflow pins every action by commit SHA with its version, one version of each", () => {
  const files = readdirSync(new URL("../.github/workflows/", import.meta.url));
  expect(files).toContain("release.yml");
  /** Action (without a path inside it) → its pins over all workflows. */
  const pins = new Map();
  for (const file of files) {
    const uses = [...read(`.github/workflows/${file}`).matchAll(/^ *(?:- )?uses: *(.+)$/gm)];
    expect(uses.length, file).toBeGreaterThan(0);
    for (const [, use] of uses) {
      expect(use, file).toMatch(/^[\w.-]+(?:\/[\w.-]+)+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
      const [action, pin] = use.split("@");
      const name = action.split("/").slice(0, 2).join("/");
      pins.set(name, (pins.get(name) ?? new Set()).add(pin));
    }
  }
  for (const [name, versions] of pins) expect([...versions], name).toHaveLength(1);
});

test("release.yml pins the build tools by digest", () => {
  const workflow = read(".github/workflows/release.yml");
  expect(workflow).toMatch(
    /^ {10}image: docker\.io\/tonistiigi\/binfmt:qemu-v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/m,
  );
  expect(workflow).toMatch(
    /^ {10}driver-opts: image=moby\/buildkit:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/m,
  );
  expect(workflow).toMatch(
    /^ {10}sbom: generator=docker\.io\/docker\/buildkit-syft-scanner:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/m,
  );
  // The runner's job-completed hook trims the build cache; no fifth copy of its limit.
  expect(workflow).not.toContain("builder prune");
});

/** The `updates:` entries of one ecosystem in .github/dependabot.yml: their lines, no comments. */
function updates(ecosystem) {
  return read(".github/dependabot.yml")
    .split(/\n(?= {2}- package-ecosystem: )/)
    .filter((text) => text.startsWith(`  - package-ecosystem: ${ecosystem}\n`))
    .map((entry) =>
      entry
        .split("\n")
        .filter((line) => /^ +[^ #]/.test(line))
        .join("\n"),
    );
}

test("Dependabot gives every new version a few days before it proposes it", () => {
  for (const [ecosystem, count] of [
    ["npm", 1],
    ["github-actions", 1],
    ["docker", 3],
    ["docker-compose", 1],
  ]) {
    const entries = updates(ecosystem);
    expect(entries, ecosystem).toHaveLength(count);
    for (const entry of entries)
      expect(entry, ecosystem).toContain("    cooldown:\n      default-days: 3\n");
  }
  // Except the two base images: their tags are rebuilt often, which restarts the wait.
  const [node, tools, kubernetes] = updates("docker");
  const [compose] = updates("docker-compose");
  expect(node).toContain(
    "      default-days: 3\n      exclude:\n        - node\n    commit-message:",
  );
  for (const entry of [compose, kubernetes])
    expect(entry).toContain(
      "      default-days: 3\n      exclude:\n        - postgres\n    ignore:",
    );
  expect(tools).not.toContain("exclude:");
});

test("Dependabot refreshes the digests weekly and leaves majors to a person", () => {
  const MAJORS_IGNORED = [
    "    ignore:",
    '      - dependency-name: "*"',
    "        update-types:",
    "          - version-update:semver-major",
  ].join("\n");
  // The Node image has an entry of its own: a refused update of a CI tool never holds it back.
  const [node, tools, kubernetes] = updates("docker");
  expect(node).toContain("    directory: /\n");
  // Every folder of ci-images, and none under .github, where GitHub refused the docker entry's
  // pull requests.
  const folders = [...tools.matchAll(/^ {6}- (\/\S+)$/gm)].map((match) => match[1]);
  expect(folders.toSorted()).toEqual(
    readdirSync(new URL("../ci-images/", import.meta.url))
      .map((folder) => `/ci-images/${folder}`)
      .toSorted(),
  );
  // dbt-core's minor is the export's to raise, and a release candidate counts as the next minor.
  expect(tools).toContain(
    '      - dependency-name: "dbt-labs/dbt-core"\n        update-types:\n          - version-update:semver-minor',
  );
  const [compose] = updates("docker-compose");
  expect(compose).toContain("    directory: /\n");
  for (const [name, entry] of [
    ["docker /", node],
    ["docker ci-images", tools],
  ]) {
    expect(entry, name).toContain("    schedule:\n      interval: weekly\n");
    expect(entry, name).toContain(MAJORS_IGNORED);
    expect(entry, name).toContain("      prefix: chore\n");
  }
  expect(compose).toContain(MAJORS_IGNORED);
  expect(kubernetes).toContain(MAJORS_IGNORED.replace("    ignore:\n", ""));
});

test("PostgreSQL's digest reaches the compose files and the Kubernetes base in one pull request", () => {
  const config = read(".github/dependabot.yml");
  const group = config.slice(
    config.indexOf("\nmulti-ecosystem-groups:\n"),
    config.indexOf("\nupdates:\n"),
  );
  expect(group.trimEnd()).toBe(
    [
      "",
      "multi-ecosystem-groups:",
      "  postgres:",
      "    schedule:",
      "      interval: weekly",
      "    commit-message:",
      "      prefix: chore",
      "      include: scope",
    ].join("\n"),
  );
  const [compose] = updates("docker-compose");
  const kubernetes = updates("docker").at(-1);
  expect(kubernetes).toContain("    directory: /deploy/kubernetes/base\n");
  // Only PostgreSQL there: the project's own image moves with a release.
  expect(kubernetes).toContain("    patterns:\n      - postgres\n");
  expect(kubernetes).toContain('      - dependency-name: "c4visual/c4visual"\n');
  for (const entry of [compose, kubernetes]) {
    expect(entry).toContain("    multi-ecosystem-group: postgres\n");
    // Dependabot refuses the whole file when a member sets one of these itself, and a member has
    // the group's schedule.
    expect(entry).not.toMatch(
      /^ {4}(?:commit-message|milestone|target-branch|pull-request-branch-name|schedule|groups):/m,
    );
  }
});

const images = read(".github/workflows/images.yml");

/** The step with this name: its lines up to the next step. */
function step(name) {
  const found = images
    .split(/\n(?= {6}- )/)
    .find((chunk) => chunk.startsWith(`      - name: ${name}\n`));
  expect(found, `step ${name}`).toBeDefined();
  return found;
}

/** The `run:` command of the step with this name (one line, or the block after `run: |`). */
function run(name) {
  const text = step(name);
  const line = /^ {8}run: (.+)$/m.exec(text)?.[1];
  if (line !== "|") return line;
  return text
    .slice(text.indexOf("run: |\n") + "run: |\n".length)
    .split("\n")
    .filter((row) => row.startsWith("          "))
    .map((row) => row.slice(10))
    .join("\n");
}

test("the image scan runs weekly and by hand on the runners CI_RUNNER picks", () => {
  const on = images.slice(images.indexOf("\non:\n"), images.indexOf("\npermissions:"));
  const cron = /^ {4}- cron: "(.+)"$/m.exec(on)?.[1];
  // Once a week: a fixed minute, hour and weekday, every day of the month and every month.
  expect(cron).toMatch(/^\d+ \d+ \* \* [0-6]$/);
  expect(on).toMatch(/^ {2}workflow_dispatch:$/m);
  expect(on).not.toMatch(/^ {2}(push|pull_request):/m);
  expect(/^ {4}runs-on: (.+)$/m.exec(images)?.[1]).toBe(
    expression(
      "vars.CI_RUNNER == 'self-hosted' && fromJSON('[\"self-hosted\", \"c4visual\"]') || 'ubuntu-latest'",
    ),
  );
  expect(images).toMatch(/^permissions:\n {2}contents: read$/m);
  // The default shell with pipefail, so `trivy … | tee` fails the step when Trivy does.
  expect(images).toMatch(/^defaults:\n {2}run:\n {4}shell: bash$/m);
});

test("the Images run starts the image on a native arm64 runner, on the public repository only", () => {
  const arm64 = images.slice(images.indexOf("\n  arm64:\n"));
  expect(arm64).toMatch(/^ {4}if: github\.repository == 'c4visual\/c4visual'$/m);
  expect(arm64).toMatch(/^ {4}runs-on: ubuntu-24\.04-arm$/m);
  expect(run("Build the image, start compose.yaml and check it")).toBe(
    `test "$(docker version --format '{{.Server.Arch}}')" = arm64\nnode scripts/docker-smoke.mjs --keep-image`,
  );
  // From the same releases as on x86-64 (#835).
  const upgrade = "Upgrade an install of each tested release";
  expect(run(upgrade)).toBe("node scripts/docker-smoke.mjs --upgrade-from tested --no-build");
  const step = (workflow) =>
    workflow.split(`- name: ${upgrade}\n`)[1]?.match(/^ +run: (.+)$/m)?.[1];
  expect(step(read(".github/workflows/ci.yml"))).toBe(run(upgrade));
  // The release's gate names the jobs (scripts/release.mjs).
  const names = [...images.matchAll(/^ {2}[a-z0-9]+:\n {4}name: (.+)$/gm)].map((match) => match[1]);
  expect(REQUIRED_IMAGES).toEqual(names);
});

test("the scan rebuilds without the layer cache and fails on fixable HIGH and CRITICAL findings", () => {
  expect(run("Rebuild the image without the layer cache")).toBe(
    "docker build --no-cache --tag c4visual:scan .",
  );
  // The build stage comes from the step above; the filter keeps an old layer of its own stage out.
  expect(run("Rebuild the knowledge image without the layer cache of its stage")).toBe(
    "docker build --no-cache-filter knowledge --target knowledge --tag c4visual-knowledge:scan .",
  );
  expect(images.indexOf("--no-cache --tag c4visual:scan")).toBeLessThan(
    images.indexOf("--no-cache-filter knowledge"),
  );
  expect(run("Build the scanner")).toBe("docker build --tag c4visual-trivy:local ci-images/trivy");
  const trivy = /^ {6}TRIVY: >-\n((?: {8}.+\n)+)/m
    .exec(images)?.[1]
    .split("\n")
    .map((line) => line.trim())
    .join(" ")
    .trim();
  // The runner's Docker daemon, where the image was built: a self-hosted runner's on its TCP
  // address, a GitHub-hosted runner's through its socket.
  const daemon = expression(
    "vars.CI_RUNNER == 'self-hosted' && '--env DOCKER_HOST=tcp://127.0.0.1:2375' || '--volume /var/run/docker.sock:/var/run/docker.sock'",
  );
  expect(trivy).toBe(
    [
      `docker run --rm --network host ${daemon}`,
      "--volume c4visual-trivy-cache:/cache c4visual-trivy:local image --cache-dir /cache",
      "--image-src docker --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed",
    ].join(" "),
  );
  // The self-hosted runner's daemon listens there (.github/runner/compose.yaml).
  expect(read(".github/runner/compose.yaml")).toContain("--host=tcp://127.0.0.1:2375");
  expect(run("Scan the C4visual image")).toBe(
    "$TRIVY --exit-code 1 c4visual:scan | tee trivy-c4visual.txt",
  );
  expect(run("Scan the knowledge image")).toBe(
    "$TRIVY --exit-code 1 c4visual-knowledge:scan | tee trivy-knowledge.txt",
  );
  expect(step("Scan the knowledge image")).toMatch(/^ {8}if: success\(\) \|\| failure\(\)$/m);
  // PostgreSQL is reported, not failed on: its findings are the official image's (gosu).
  expect(run("Scan PostgreSQL (report only)")).toBe(
    [
      "image=$(sed -n 's/^    image: \\(postgres:.*\\)$/\\1/p' compose.yaml)",
      'docker pull "$image"',
      '$TRIVY --exit-code 0 "$image" | tee trivy-postgres.txt',
    ].join("\n"),
  );
  // The sed expression finds exactly compose.yaml's pinned PostgreSQL image.
  expect(composeImages().filter((image) => image.startsWith("postgres:"))).toHaveLength(1);
  // The reports are kept also when the scan fails.
  const upload = step("Upload the reports");
  expect(upload).toMatch(/^ {8}if: always\(\)$/m);
  expect(upload).toMatch(/^ {8}uses: actions\/upload-artifact@[0-9a-f]{40} # v[\d.]+$/m);
  expect(upload).toMatch(/^ {10}path: trivy-\*\.txt$/m);
});
