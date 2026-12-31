import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { knowledgeImageOf } from "./knowledge-smoke.mjs";
import { publicationTarget } from "./publish-release.mjs";
import {
  acceptedRun,
  assertReleaseGates,
  assertTagCommit,
  changelogProblems,
  checksums,
  DATABASE_SCHEMA_VALUES,
  demoCompanyChangedSinceLastTag,
  latestStep,
  NOTE_HEADINGS,
  RELEASE_IMAGES,
  REQUIRED_CI,
  REQUIRED_IMAGES,
  releaseMetadata,
  requireFreeTargets,
  UPGRADE_NOTE_FIELDS,
  untaggedVersion,
  upgradeNotesOf,
} from "./release.mjs";
import {
  assertFullInventory,
  inspectDockerArchive,
  inspectOci,
  materializationArgs,
  STARTED_ARCHITECTURE,
  scannedImage,
} from "./release-image.mjs";

const sha = "a".repeat(40);
const changelog =
  "# Changelog\n\n## Unreleased\n\n### Added\nDraft.\n\n## [1.2.3] - 2026-11-15\n\n### Fixed\nAn actual fix.\n";
const input = {
  version: "1.2.3",
  sha,
  changelog,
  ref: "refs/tags/v1.2.3",
  event: "push",
  repository: "Fixture/Repo",
};

test("manual dispatch always rehearses, even when a tag ref is selected", () => {
  expect(releaseMetadata({ ...input, event: "workflow_dispatch" })).toMatchObject({
    publish: false,
    notes: "### Fixed\nAn actual fix.\n",
  });
  expect(
    releaseMetadata({
      ...input,
      version: "0.0.0",
      ref: "refs/heads/main",
      event: "workflow_dispatch",
    }).publish,
  ).toBe(false);
  expect(
    releaseMetadata({
      ...input,
      event: "workflow_dispatch",
      changelog: "## Unreleased\n\n## [1.2.3] - 2026-11-15\n### Fixed\nFixed.",
    }).publish,
  ).toBe(false);
  expect(releaseMetadata(input)).toMatchObject({
    publish: true,
    version: "1.2.3",
    sha,
    notes: "### Fixed\nAn actual fix.\n",
  });
});

test("publication refuses placeholder/mismatched versions, absent/empty notes and invalid inputs", () => {
  for (const change of [
    { version: "0.0.0" },
    { ref: "refs/tags/v2.0.0" },
    { version: "../bad" },
    { sha: "short" },
    { event: "pull_request" },
    { repository: undefined },
    { repository: "../repo" },
    { repository: "fixture/repo,name=other" },
    { changelog: "## Unreleased\nDraft" },
    { changelog: "## [1.2.3] - 2026-11-15\n\n## [1.2.2]\nOld" },
  ])
    expect(() => releaseMetadata({ ...input, ...change })).toThrow();
});

test("release notes put every entry under one of CHANGELOG.md's change headings", () => {
  const notes = (body) =>
    releaseMetadata({ ...input, changelog: `## [1.2.3] - 2026-11-15\n\n${body}\n` }).notes;
  expect(NOTE_HEADINGS).toEqual(["Added", "Changed", "Deprecated", "Removed", "Fixed", "Security"]);
  expect(notes("### Added\n\n- A.\n\n### Security\n\n- B.")).toBe(
    "### Added\n\n- A.\n\n### Security\n\n- B.\n",
  );
  // A stray bullet before the first heading, as CHANGELOG.md had.
  expect(() => notes("- Stray.\n\n### Added\n\n- A.")).toThrow(/must start with one of: Added/);
  expect(() => notes("Plain text.")).toThrow(/must start with/);
  for (const heading of ["Internal", "Fixes", "added", ""])
    expect(() => notes(`### Added\n\n- A.\n\n### ${heading}\n\n- B.`)).toThrow(/heading/);
});

test("the root version's section of CHANGELOG.md is valid release notes", () => {
  // Unreleased while the version is the 0.0.0 placeholder, else the version's own section.
  const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  expect(() =>
    releaseMetadata({ ...input, version, event: "workflow_dispatch", changelog }),
  ).not.toThrow();
});

test("SemVer rejects leading zeros in numeric prerelease identifiers but permits build metadata", () => {
  for (const version of ["1.2.3-01", "1.2.3-rc.01", "1.2.3-000.abc"])
    expect(() =>
      releaseMetadata({
        ...input,
        version,
        ref: `refs/tags/v${version}`,
        changelog: `## [${version}] - 2026-11-15\n### Fixed\nFixed.`,
      }),
    ).toThrow(/canonical version/);
  expect(
    releaseMetadata({
      ...input,
      version: "1.2.3+001",
      ref: "refs/tags/v1.2.3+001",
      changelog: "## [1.2.3+001] - 2026-11-15\n### Fixed\nFixed.",
    }),
  ).toMatchObject({ version: "1.2.3+001", imageTag: "1.2.3_001", publish: true });
});

test("the owner's prerelease suffix controls GitHub prerelease status, not build metadata", () => {
  const metadata = (version) =>
    releaseMetadata({
      ...input,
      version,
      ref: `refs/tags/v${version}`,
      changelog: `## [${version}] - 2026-11-15\n### Fixed\nFixed.`,
    });
  expect(metadata("1.2.3-rc.1+build.1").prerelease).toBe(true);
  expect(metadata("1.2.3+build-meta.1").prerelease).toBe(false);
  expect(metadata("1.2.3").prerelease).toBe(false);
});

function gates() {
  return {
    ci: {
      head_sha: sha,
      status: "completed",
      conclusion: "success",
      jobs: REQUIRED_CI.map((name) => ({ name, conclusion: "success" })),
    },
    image: {
      head_sha: sha,
      status: "completed",
      conclusion: "success",
      jobs: REQUIRED_IMAGES.map((name) => ({ name, conclusion: "success" })),
    },
  };
}
test("the required CI jobs are ci.yml's, and none of them skips its checks on main or a tag", () => {
  const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  // A name that differs on a draft pull request only: the last text is that of every other run.
  const names = [...ci.matchAll(/^ {2}([a-z0-9-]+):\n {4}name: (.+)$/gm)].map(([, id, name]) => [
    /^\$\{\{ github\.event\.pull_request\.draft && '.+' \|\| '(.+)' \}\}$/.exec(name)?.[1] ?? name,
    id,
  ]);
  const ids = Object.fromEntries(names);
  expect(REQUIRED_CI).toEqual([
    "Lint, typecheck, test, licenses",
    "Server tests",
    "Docker image and compose smoke test",
    "E2E (Playwright against compose)",
    "Kubernetes manifests and kind smoke test",
    "VS Code extension smoke test",
  ]);
  for (const name of REQUIRED_CI) expect(ids[name], name).toBeDefined();
  // The smoke tests of kubernetes and extension depend on the scope's output of the job's name,
  // which every run that is not a pull request sets to true (a push to main): the gate
  // never takes a skipped step for a run.
  const kubernetes = ci.slice(
    ci.indexOf(`  ${ids["Kubernetes manifests and kind smoke test"]}:\n`),
  );
  expect(kubernetes).toContain("        if: steps.scope.outputs.kubernetes != 'false'\n");
  const extension = ci.slice(ci.indexOf(`  ${ids["VS Code extension smoke test"]}:\n`));
  expect(extension).toContain(
    "        id: smoke\n        if: steps.scope.outputs.extension != 'false'\n",
  );
  expect(ci).not.toMatch(/^ {4}tags:/m);
  const script = fileURLToPath(new URL("./ci-scope.mjs", import.meta.url));
  for (const event of ["push", "workflow_dispatch"]) {
    const result = spawnSync(process.execPath, [script, event], { encoding: "utf8" });
    expect(result.stdout, event).toContain("kubernetes=true\n");
    expect(result.stdout, event).toContain("extension=true\n");
  }
});

test("the release takes a finished green run on the tagged commit, and waits for no other", () => {
  const run = { head_sha: sha, event: "push", status: "completed", conclusion: "success" };
  const main = { ...run, id: 1, head_branch: "main" };
  // As with 0.6.0: a run that the tag started was still going when both preflights passed.
  const ofTag = { ...run, id: 2, head_branch: "v1.2.3", status: "in_progress", conclusion: null };
  expect(acceptedRun([ofTag, main], "ci.yml", sha)).toBe(main);
  expect(acceptedRun([main], "ci.yml", sha)).toBe(main);
  for (const other of [
    ofTag,
    { ...main, conclusion: "failure" },
    { ...main, head_sha: "b".repeat(40) },
    { ...main, event: "pull_request" },
  ]) {
    expect(acceptedRun([other], "ci.yml", sha)).toBeUndefined();
  }
});

test("release gates require every actual job and a scan on this exact commit", () => {
  const { ci, image } = gates();
  expect(() => assertReleaseGates(sha, ci, image)).not.toThrow();
  for (const broken of [
    null,
    { ...ci, head_sha: "b".repeat(40) },
    { ...ci, status: "in_progress" },
    { ...ci, conclusion: "failure" },
    { ...ci, jobs: [] },
    { ...ci, jobs: ci.jobs.slice(1) },
    { ...ci, jobs: [...ci.jobs, ci.jobs[0]] },
    { ...ci, jobs: ci.jobs.map((j) => ({ ...j, conclusion: "skipped" })) },
  ])
    expect(() => assertReleaseGates(sha, broken, image)).toThrow();
  // Each job alone, by name: a red or missing extension smoke test stops the Marketplace version.
  for (const name of REQUIRED_CI) {
    const others = ci.jobs.filter((job) => job.name !== name);
    for (const jobs of [others, [...others, { name, conclusion: "failure" }]])
      expect(() => assertReleaseGates(sha, { ...ci, jobs }, image), name).toThrow(name);
  }
  for (const broken of [null, { ...image, head_sha: "b".repeat(40) }, { ...image, jobs: [] }])
    expect(() => assertReleaseGates(sha, ci, broken)).toThrow();
  // The scan and the arm64 start: a skipped job (a repository without arm64 runners) is no pass.
  for (const name of REQUIRED_IMAGES) {
    const others = image.jobs.filter((job) => job.name !== name);
    for (const jobs of [others, [...others, { name, conclusion: "skipped" }]])
      expect(() => assertReleaseGates(sha, ci, { ...image, jobs }), name).toThrow(name);
  }
});

test("a tag must still resolve to the reviewed commit, including annotated tags", () => {
  expect(() =>
    assertTagCommit(sha, { type: "commit", sha }, () => {
      throw new Error("unused");
    }),
  ).not.toThrow();
  expect(() =>
    assertTagCommit(sha, { type: "tag", sha: "annotation" }, () => ({
      object: { type: "commit", sha },
    })),
  ).not.toThrow();
  expect(() => assertTagCommit(sha, { type: "commit", sha: "b".repeat(40) }, () => null)).toThrow(
    /no longer/,
  );
  expect(() =>
    assertTagCommit(sha, { type: "tag", sha: "loop" }, () => ({
      object: { type: "tag", sha: "loop" },
    })),
  ).toThrow(/no longer/);
});

test("checksums cover actual bytes, sorted assets and notes; tampering changes the proof", () => {
  const dir = mkdtempSync(join(tmpdir(), "c4visual-release-checksums-"));
  try {
    writeFileSync(join(dir, "z.vsix"), "zip bytes");
    writeFileSync(join(dir, "RELEASE-NOTES.md"), "Notes");
    writeFileSync(join(dir, "SHA256SUMS"), "stale");
    const hash = (text) => createHash("sha256").update(text).digest("hex");
    expect(checksums(dir)).toBe(
      `${hash("Notes")}  RELEASE-NOTES.md\n${hash("zip bytes")}  z.vsix\n`,
    );
    writeFileSync(join(dir, "z.vsix"), "changed bytes");
    expect(checksums(dir)).toContain(hash("changed bytes"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function ociFixture() {
  const blobs = new Map();
  const manifests = [];
  for (const arch of ["amd64", "arm64"]) {
    const imageDigest = `sha256:${(arch === "amd64" ? "a" : "b").repeat(64)}`;
    manifests.push({ digest: imageDigest, platform: { os: "linux", architecture: arch } });
    blobs.set(imageDigest, { config: { digest: `config-${arch}` } });
    blobs.set(`config-${arch}`, {
      architecture: arch,
      os: "linux",
      config: {
        Labels: {
          "org.opencontainers.image.version": "1.2.3",
          "org.opencontainers.image.revision": sha,
        },
      },
    });
    manifests.push({
      digest: `attest-${arch}`,
      annotations: {
        "vnd.docker.reference.type": "attestation-manifest",
        "vnd.docker.reference.digest": imageDigest,
      },
    });
    blobs.set(`attest-${arch}`, {
      subject: { digest: imageDigest, mediaType: "application/vnd.oci.image.manifest.v1+json" },
      layers: [{ digest: `sbom-${arch}` }, { digest: `provenance-${arch}` }],
    });
    const statement = (predicateType) => ({
      _type: "https://in-toto.io/Statement/v1",
      predicateType,
      subject: [
        {
          name: `pkg:docker/ghcr.io/fixture/repo@1.2.3?platform=linux%2F${arch}`,
          digest: { sha256: imageDigest.slice(7) },
        },
      ],
      predicate: {},
    });
    blobs.set(`sbom-${arch}`, statement("https://spdx.dev/Document"));
    blobs.set(`provenance-${arch}`, statement("https://slsa.dev/provenance/v1"));
  }
  return { index: { manifests }, blobs, blob: (digest) => blobs.get(digest) };
}
test("actual OCI metadata must contain both architectures, matching stamps and both attestations", () => {
  const { index, blobs, blob } = ociFixture();
  expect(inspectOci(index, blob, "1.2.3", sha)).toMatchObject({
    platforms: ["linux/amd64", "linux/arm64"],
    sbom: true,
    provenance: true,
    images: [
      {
        architecture: "amd64",
        attestationSubjects: [
          {
            predicateType: "https://slsa.dev/provenance/v1",
            subjectDigests: [`sha256:${"a".repeat(64)}`],
          },
          {
            predicateType: "https://spdx.dev/Document",
            subjectDigests: [`sha256:${"a".repeat(64)}`],
          },
        ],
      },
      {
        architecture: "arm64",
        attestationSubjects: [
          {
            predicateType: "https://slsa.dev/provenance/v1",
            subjectDigests: [`sha256:${"b".repeat(64)}`],
          },
          {
            predicateType: "https://spdx.dev/Document",
            subjectDigests: [`sha256:${"b".repeat(64)}`],
          },
        ],
      },
    ],
  });
  expect(() => inspectOci({ manifests: index.manifests.slice(0, 2) }, blob, "1.2.3", sha)).toThrow(
    /arm64/,
  );
  expect(() => inspectOci(index, blob, "9.0.0", sha)).toThrow(/labels/);
  blobs.set("provenance-arm64", { predicateType: "wrong" });
  expect(() => inspectOci(index, blob, "1.2.3", sha)).toThrow(/provenance/);
  blobs.set("provenance-arm64", ociFixture().blobs.get("provenance-arm64"));
  blobs.set("sbom-amd64", { predicateType: "wrong" });
  expect(() => inspectOci(index, blob, "1.2.3", sha)).toThrow(/SBOM/);
});
test("materialization selects both architectures explicitly and refuses any host fallback", () => {
  for (const [id, architecture, tag] of [
    ["server", "amd64", "c4visual-scan:amd64"],
    ["server", "arm64", "c4visual-scan:arm64"],
    ["knowledge", "amd64", "c4visual-scan-knowledge:amd64"],
    ["knowledge", "arm64", "c4visual-scan-knowledge:arm64"],
  ]) {
    const args = materializationArgs(id, architecture);
    expect(args.slice(0, 5)).toEqual([
      "--override-os",
      "linux",
      "--override-arch",
      architecture,
      "copy",
    ]);
    expect(args.at(-1)).toBe(`docker-archive:/tmp/scan.tar:${tag}`);
  }
  for (const invalid of [undefined, "", "host", "ARM64", "s390x"])
    expect(() => materializationArgs("server", invalid)).toThrow(/explicit/);
  expect(() => materializationArgs("other", "amd64")).toThrow(/Unknown release image/);
});

test("the actual single-platform config must match the original OCI config digest and architecture", () => {
  const configs = Object.fromEntries(
    ["amd64", "arm64"].map((arch) => [
      arch,
      Buffer.from(
        JSON.stringify({
          os: "linux",
          architecture: arch,
          config: { Labels: { release: "fixture" } },
        }),
      ),
    ]),
  );
  const digest = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  const manifest = [{ Config: "config.json", Layers: ["layer.tar"] }];
  const expected = {
    architecture: "arm64",
    configDigest: digest(configs.arm64),
    imageDigest: "source-arm64",
  };
  expect(inspectDockerArchive(manifest, () => configs.arm64, expected)).toEqual({
    architecture: "arm64",
    sourceImageDigest: "source-arm64",
    sourceConfigDigest: expected.configDigest,
    selectedConfigDigest: expected.configDigest,
  });
  // Scanning the first amd64 entry a second time cannot pass as the requested arm64 image.
  expect(() => inspectDockerArchive(manifest, () => configs.amd64, expected)).toThrow(
    /configuration/,
  );
  expect(() =>
    inspectDockerArchive(manifest, () => configs.amd64, {
      ...expected,
      configDigest: digest(configs.amd64),
    }),
  ).toThrow(/configuration/);
  expect(() =>
    inspectDockerArchive(manifest, () => Buffer.from(`${configs.arm64.toString()} `), expected),
  ).toThrow(/configuration/);
  expect(() =>
    inspectDockerArchive([...manifest, ...manifest], () => configs.arm64, expected),
  ).toThrow(/exactly one/);
  expect(() =>
    inspectDockerArchive([{ Config: "../outside.json" }], () => configs.arm64, expected),
  ).toThrow(/path/);
});

test("a scan that sees only OS packages is a failure, even when no CVEs were reported", () => {
  expect(() =>
    assertFullInventory({
      components: [{ purl: "pkg:deb/debian/zlib1g@1.0" }, { purl: "pkg:npm/langium@4.0.0" }],
    }),
  ).not.toThrow();
  for (const sbom of [
    {},
    { components: [] },
    { components: [{ purl: "pkg:deb/debian/zlib1g@1.0" }] },
    { components: [{ purl: "pkg:npm/langium@4.0.0" }] },
  ])
    expect(() => assertFullInventory(sbom)).toThrow();
});

test("workflow manual path cannot write/push/sign or request OIDC; tag path is isolated and gated", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/release.yml", import.meta.url),
    "utf8",
  );
  const [build, afterBuild] = workflow.split("\n  publish:\n");
  const publish = afterBuild.split("\n  latest:\n")[0];
  expect(build).toContain('tags: ["v*"]');
  expect(build).toContain("  workflow_dispatch:");
  expect(build).toContain("          push: false");
  expect(build).toContain("          platforms: linux/amd64,linux/arm64");
  for (const { id, file } of RELEASE_IMAGES)
    expect(build).toContain(
      `outputs: type=oci,dest=release/${file}.oci.tar,name=\${{ steps.metadata.outputs.${id}Reference }}`,
    );
  expect(build).toContain('"$GITHUB_SHA" "$GITHUB_REPOSITORY"');
  expect(build).toContain("          sbom: generator=");
  expect(build).toContain("          provenance: mode=max");
  expect(build).toContain("ci-images/skopeo");
  expect(build).not.toContain("apt-get install");
  expect(publish).not.toContain("apt-get install");
  expect(build).toContain("node scripts/release.mjs preflight");
  expect(build).not.toContain("docker/login-action");
  expect(build).not.toContain("publication-preflight");
  expect(build).not.toMatch(
    /(?:contents|packages|id-token): write|cosign sign|skopeo login|gh release create/,
  );
  expect(publish).toContain(
    "if: github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')",
  );
  expect(publish).toContain("needs: build");
  expect(publish).toContain("id-token: write");
  // Every gate is rechecked before the job has a registry credential; the steps after it, and their
  // order, are scripts/publish-release.mjs (scripts/publish-release.test.mjs).
  const order = [
    "node scripts/release.mjs preflight",
    "docker/login-action@",
    "node scripts/publish-release.mjs publish\n",
  ].map((text) => publish.indexOf(text));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
});

test("the dry run executes the publisher against a registry of its own, with nothing to write elsewhere", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/release.yml", import.meta.url),
    "utf8",
  );
  // Without a job-level block the build job has the workflow's permissions: reading only.
  expect(workflow).toContain("\npermissions:\n  contents: read\n  actions: read\n\n");
  const build = workflow.split("\n  build:\n")[1].split("\n  publish:\n")[0];
  expect(build).not.toMatch(/^ {4}permissions:/m);
  const steps = build.split(/\n(?= {6}- )/);
  const step = (text) => {
    const found = steps.filter((lines) => lines.includes(text));
    expect(found, text).toHaveLength(1);
    return found[0];
  };
  const rehearsal = step("node scripts/publish-release.mjs rehearse");
  expect(rehearsal).toContain("        if: steps.metadata.outputs.publish != 'true'\n");
  expect(rehearsal).toContain(
    'docker build --tag "c4visual-release-registry:$GITHUB_RUN_ID" ci-images/registry',
  );
  expect(rehearsal).not.toMatch(/_TOKEN|github\.token|secrets\./);
  // The scan built the copy tool, and the image has run before its copy is rehearsed.
  expect(build.indexOf("ci-images/skopeo")).toBeLessThan(build.indexOf(rehearsal));
  expect(build.indexOf("scripts/docker-smoke.mjs")).toBeLessThan(build.indexOf(rehearsal));
  const cleanup = step("node scripts/publish-release.mjs cleanup");
  expect(cleanup).toContain("        if: always() && steps.rehearsal.outcome != 'skipped'\n");
  expect(cleanup).not.toContain("continue-on-error: true");
  // The build job calls the script for the rehearsal only.
  expect(build.match(/publish-release\.mjs \w+/g)).toEqual([
    "publish-release.mjs rehearse",
    "publish-release.mjs cleanup",
  ]);
});

test("both images are built alike, and each step that keeps or checks one has the other as well", () => {
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const workflow = read(".github/workflows/release.yml");
  const build = workflow.split("\n  publish:\n")[0];
  const steps = build.replace(/^ {6}#.*\n/gm, "").split(/\n(?= {6}- )/);
  // The same build but for the stage and the names: version, commit, platforms, SBOM and provenance.
  const builds = steps.filter((step) => step.includes("uses: docker/build-push-action@"));
  const options = builds.map((step) => step.slice(step.indexOf("        with:\n")));
  expect(builds).toHaveLength(RELEASE_IMAGES.length);
  expect(options[1]).toBe(
    options[0]
      .replace("          context: .\n", "          context: .\n          target: knowledge\n")
      .replace("c4visual-image.oci.tar", "c4visual-knowledge-image.oci.tar")
      .replace("serverReference", "knowledgeReference"),
  );
  for (const { file, digest } of RELEASE_IMAGES) {
    expect(build).toContain(`> release/assets/${digest}\n`);
    expect(build).toContain(` release/${file}-NOTICES.txt`);
    expect(build).toMatch(new RegExp(`sha256sum .*\\b${file}\\.oci\\.tar .*> OCI-SHA256SUMS`));
    expect(build).toContain(`            release/${file}.oci.tar\n`);
  }
});

test("nothing is published before the release's own images and .vsix have run", () => {
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const [build, publish] = read(".github/workflows/release.yml").split("\n  publish:\n");
  const at = (text) => {
    expect(build.split(text), text).toHaveLength(2);
    return build.indexOf(text);
  };
  // The scanned archives of the OCI exports, never a second build, and both images together.
  const [knowledge, server] = RELEASE_IMAGES.map(({ id }) =>
    scannedImage(id, STARTED_ARCHITECTURE),
  );
  const order = [
    at("node scripts/release-image.mjs server "),
    at("node scripts/release-image.mjs knowledge "),
    at("node scripts/release.mjs assets"),
    at(`docker load --input release/${server.archive}\n`),
    at(`docker load --input release/${knowledge.archive}\n`),
    // The smoke test takes the image of the knowledge container by the server's name.
    at(`node scripts/docker-smoke.mjs --no-build --image ${server.tag}\n`),
    at("cmp apps/vscode/dist/c4visual-vscode-*.vsix release/assets/c4visual-vscode-*.vsix"),
    at('/apps/vscode/smoke/extension-host.mjs"'),
  ];
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(publish).toMatch(/^ {4}needs: build$/m);
  expect(knowledge.tag).toBe(knowledgeImageOf(server.tag));
  // One VS Code for both checks: the commands of ci.yml's job `extension`.
  const commands = /^ {10}cd "\$RUNNER_TEMP"\n(?: {10}.+\n)+/m;
  const ofCi = commands.exec(read(".github/workflows/ci.yml"))?.[0];
  expect(ofCi).toContain("extension-host.mjs");
  // A download that breaks off (curl's exit code 18) is tried again; the checksum follows.
  expect(ofCi).toMatch(/curl .*--retry 3 --retry-all-errors .*\n.*sha256sum --check\n/);
  expect(commands.exec(build)?.[0]).toBe(ofCi);
});

test("the publisher is the tested script, its signed assets are kept and its containers removed", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/release.yml", import.meta.url),
    "utf8",
  );
  const publish = workflow.split("\n  publish:\n")[1].split("\n  latest:\n")[0];
  expect(publish.match(/publish-release\.mjs .+/g)).toEqual([
    "publish-release.mjs publish",
    'publish-release.mjs cleanup "c4visual-release-skopeo:$GITHUB_RUN_ID"',
  ]);
  expect(publish).toContain(
    'docker build --tag "c4visual-release-skopeo:$GITHUB_RUN_ID" ci-images/skopeo',
  );
  // No second way to publish beside the script.
  expect(workflow).not.toMatch(/cosign sign|skopeo (?:login|copy)|gh release|imagetools/);
  // The signed assets survive a failed release creation.
  const kept = publish.split(/\n(?= {6}- )/).find((step) => step.includes("upload-artifact"));
  // An attempt that was refused before it signed never replaces the signed ones of an earlier attempt.
  expect(kept).toContain(
    "        if: always() && hashFiles('release/assets/SHA256SUMS.sigstore.json') != ''\n",
  );
  expect(kept).toContain("name: release-publication");
  expect(kept).toContain("release/remote-index-*.json");
});

test("a slow download leaves the publisher at least 15 minutes for its writes", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/release.yml", import.meta.url),
    "utf8",
  );
  const publish = workflow.split("\n  publish:\n")[1].split("\n  latest:\n")[0];
  const minutes = (pattern) => Number(pattern.exec(publish)?.[1]);
  const job = minutes(/^ {4}timeout-minutes: (\d+)$/m);
  const download = minutes(
    /- uses: actions\/download-artifact@\S+ # \S+\n {8}timeout-minutes: (\d+)\n/,
  );
  // The 0.4.5 download took 17 minutes and the release succeeded: the limit is not below that.
  expect(download).toBeGreaterThanOrEqual(20);
  expect(job - download).toBeGreaterThanOrEqual(15);
});

test("the image tag latest moves after the release, in a job of its own with the registry only", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/release.yml", import.meta.url),
    "utf8",
  );
  const [beforeLatest, rest] = workflow.split("\n  latest:\n");
  expect(rest).toBeDefined();
  const latest = rest.split("\n  extension:\n")[0];
  expect(beforeLatest).toContain("node scripts/publish-release.mjs publish\n");
  expect(latest).toContain(
    "    if: github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')\n    needs: publish\n",
  );
  // The publisher never writes the moving tag, and the extension does not wait for it.
  expect(beforeLatest).not.toContain("publish-release.mjs latest");
  expect(rest.split("\n  extension:\n")[1]).toContain("    needs: publish\n");
  // Least privilege: the registry only; it signs nothing and changes no release.
  const permissions = /\n {4}permissions:\n((?: {6}.+\n)+)/.exec(latest)?.[1];
  expect(permissions).toBe("      contents: read\n      packages: write\n");
  expect(latest).not.toMatch(/cosign|secrets\./);
  // The signed checksums are checked before the script; its own checks and its one write are held by
  // scripts/publish-release.test.mjs.
  expect(latest).toContain(
    [
      "          (cd release/assets && sha256sum --check SHA256SUMS)",
      "          node scripts/publish-release.mjs latest",
      "",
    ].join("\n"),
  );
});

test("latest moves only to a higher version, by its numbers, and stays when it is there already", () => {
  const named = (...versions) =>
    Object.fromEntries(
      versions.map((version, index) => [
        `linux/${index}`,
        { config: { Labels: { "org.opencontainers.image.version": version } } },
      ]),
    );
  expect(latestStep("0.6.1", named("0.6.0", "0.6.0"))).toBe("move");
  expect(latestStep("0.10.0", named("0.9.9"))).toBe("move");
  expect(latestStep("1.0.0", named("0.99.99"))).toBe("move");
  expect(latestStep("0.6.1", named("0.6.1", "0.6.1"))).toBe("stay");
  // A newer GitHub release was deleted, or a patch of an older minor came later.
  expect(() => latestStep("0.6.1", named("0.7.0"))).toThrow(/names 0\.7\.0, above 0\.6\.1/);
  expect(() => latestStep("0.9.9", named("0.10.0"))).toThrow(/above/);
  // What it names is unclear: nothing moves.
  for (const images of [
    {},
    null,
    named("0.6.0", "0.5.0"),
    named(undefined),
    { "linux/amd64": {} },
  ]) {
    expect(() => latestStep("0.6.1", images)).toThrow(/unknown/);
  }
  expect(() => latestStep("0.6.1-rc.1", named("0.6.0"))).toThrow(/unknown/);
});

test("the extension job publishes the signed .vsix on the Marketplace after the release, never on a dry run (ADR-0047)", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/release.yml", import.meta.url),
    "utf8",
  );
  const [beforeExtension, extension] = workflow.split("\n  extension:\n");
  expect(extension).toBeDefined();
  // The last job, reached only by a tag push and only after the publisher created the release.
  expect(extension).not.toMatch(/^ {2}[a-z0-9-]+:$/m);
  expect(beforeExtension).toContain("node scripts/publish-release.mjs publish\n");
  expect(extension).toContain(
    "    if: github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')\n    needs: publish\n",
  );
  // Least privilege: the OIDC token for trusted publishing, no write to GitHub.
  const permissions = /\n {4}permissions:\n((?: {6}.+\n)+)/.exec(extension)?.[1];
  expect(permissions).toBe("      contents: read\n      id-token: write\n");
  // The bytes the release signed: the publisher's artifact, checked before any upload.
  expect(extension).toContain("          name: release-publication\n");
  const check = extension.indexOf("(cd release/assets && sha256sum --check SHA256SUMS)");
  expect(check).toBeGreaterThan(-1);
  expect(check).toBeLessThan(extension.indexOf("node scripts/publish-extension.mjs release"));
  // The variable that switches the Marketplace on (a missing one is a notice, not a failure); no
  // secret: Trusted Publishing exchanges the job's OIDC token.
  expect(extension).toContain(`VSCODE_MARKETPLACE: \${{ vars.VSCODE_MARKETPLACE }}`);
  expect(extension).not.toContain("secrets.");
  // No registry tool: neither vsce (vsce-sign is proprietary, ADR-0014) nor ovsx is installed.
  expect(workflow).not.toMatch(/vsce|ovsx|\bnpm (?:i|install)\b|\bnpx /);
  // The job runs the script on Node alone: it installs nothing.
  expect(extension).not.toContain("pnpm install");
  // The build job and the publisher name no registry credential.
  expect(beforeExtension).not.toContain("VSCODE_MARKETPLACE");
});

test("only the final publisher enables draft-aware release listing", () => {
  const source = readFileSync(new URL("./release.mjs", import.meta.url), "utf8");
  const [before, publisher] = source.split("export async function requireFreeTargets(");
  expect(before).not.toContain("includeDrafts: true");
  expect(publisher).toContain("includeDrafts: true");
  expect(publisher.indexOf("includeDrafts: true")).toBeLessThan(
    publisher.indexOf("await requireFreeRegistryVersion"),
  );
});

const sha256 = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;

test("the publisher's preflight asks for the version tag of both images, each with its own digest", async () => {
  /** The raw index of an image that this release has built. */
  const indexOf = (id) => JSON.stringify({ schemaVersion: 2, image: id });
  const assets = mkdtempSync(join(tmpdir(), "c4visual-release-preflight-"));
  try {
    for (const { id, digest } of RELEASE_IMAGES)
      writeFileSync(join(assets, digest), `${sha256(indexOf(id))}\n`);
    /** With what the registry has under each tag; everything else is not there. */
    const preflight = async (tags) => {
      const asked = [];
      const json = (status, body) =>
        new Response(typeof body === "string" ? body : JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });
      const found = await requireFreeTargets(
        releaseMetadata(input),
        assets,
        "fixture/repo",
        "fixture-actor",
        "fictional-token",
        async (url) => {
          const { host, pathname } = new URL(url);
          if (host === "api.github.com")
            return pathname.endsWith("/releases")
              ? json(200, [])
              : json(404, { message: "Not Found" });
          if (pathname === "/token") return json(200, { token: "fictional" });
          asked.push(pathname);
          return pathname in tags
            ? json(200, tags[pathname])
            : json(404, { errors: [{ code: "MANIFEST_UNKNOWN", message: "unknown" }] });
        },
      );
      return { asked, found };
    };
    const [knowledge, server] = ["fixture/repo-knowledge", "fixture/repo"].map(
      (image) => `/v2/${image}/manifests/1.2.3`,
    );
    const nothing = await preflight({});
    expect(nothing.asked).toEqual([knowledge, server]);
    expect(nothing.found).toEqual([
      "fixture/repo-knowledge:1.2.3 does not exist yet.",
      "fixture/repo:1.2.3 does not exist yet.",
    ]);
    // An earlier attempt of this run left them there: accepted, each by its own bytes, not by the other's.
    const { found } = await preflight({
      [knowledge]: indexOf("knowledge"),
      [server]: indexOf("server"),
    });
    for (const line of found) expect(line).toMatch(/names this run's image already/);
    for (const tags of [
      { [knowledge]: indexOf("server") },
      { [knowledge]: indexOf("knowledge"), [server]: indexOf("knowledge") },
      { [server]: `${indexOf("server")} ` },
    ])
      await expect(preflight(tags)).rejects.toThrow(/never replace a published image/);
  } finally {
    rmSync(assets, { recursive: true, force: true });
  }
});

test("the command first-latest asks for the image it is given", () => {
  const preload = `globalThis.fetch = async (url) => {
    console.log("asked " + url);
    const [status, body] = url.includes("/token?") ? [200, { token: "fictional" }]
      : url.endsWith("/tags/list?n=1000") ? [200, { tags: ["1.2.3-rc.1", "1.2.3"] }]
      : [404, { errors: [{ code: "MANIFEST_UNKNOWN", message: "unknown" }] }];
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };`;
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [
      ...["--import", `data:text/javascript,${encodeURIComponent(preload)}`],
      fileURLToPath(new URL("./release.mjs", import.meta.url)),
      ...["first-latest", "fixture/repo-knowledge", "1.2.3", "fixture-actor"],
    ],
    { encoding: "utf8", env: { ...process.env, GH_TOKEN: "fictional-token" } },
  );
  expect(stderr).toBe("");
  expect(status).toBe(0);
  expect([...stdout.matchAll(/^asked (.+)$/gm)].map(([, url]) => url).slice(1)).toEqual([
    "https://ghcr.io/v2/fixture/repo-knowledge/manifests/latest",
    "https://ghcr.io/v2/fixture/repo-knowledge/tags/list?n=1000",
  ]);
});

test("OCI and publication share lowercase metadata-derived image references, the server's last", () => {
  expect(releaseMetadata(input)).toMatchObject({
    repository: "fixture/repo",
    imageReference: "ghcr.io/fixture/repo:1.2.3",
    images: [
      { id: "knowledge", reference: "ghcr.io/fixture/repo-knowledge:1.2.3" },
      { id: "server", reference: "ghcr.io/fixture/repo:1.2.3" },
    ],
  });
  // The publisher takes exactly this list.
  expect(publicationTarget(releaseMetadata(input)).images.map(({ id }) => id)).toEqual([
    "knowledge",
    "server",
  ]);
  expect(RELEASE_IMAGES.at(-1)).toEqual({
    id: "server",
    suffix: "",
    file: "c4visual-image",
    digest: "IMAGE-DIGEST",
  });
  expect(
    releaseMetadata({
      ...input,
      version: "1.2.3+001",
      ref: "refs/tags/v1.2.3+001",
      changelog: "## [1.2.3+001] - 2026-11-15\n### Fixed\nFixed.",
    }),
  ).toMatchObject({
    version: "1.2.3+001",
    imageTag: "1.2.3_001",
    imageReference: "ghcr.io/fixture/repo:1.2.3_001",
  });
});

const subjectCases = ["empty", "missing", "swapped", "mismatched"].flatMap((kind) =>
  ["amd64", "arm64"].flatMap((arch) =>
    ["sbom", "provenance"].map((predicate) => ({ kind, arch, predicate })),
  ),
);
test.each(subjectCases)(
  "$arch $predicate refuses $kind platform subjects",
  ({ kind, arch, predicate }) => {
    const { index, blobs, blob } = ociFixture();
    const statement = blobs.get(`${predicate}-${arch}`);
    if (kind === "empty") statement.subject = [];
    if (kind === "missing") delete statement.subject;
    if (kind === "swapped")
      statement.subject = blobs.get(`${predicate}-${arch === "amd64" ? "arm64" : "amd64"}`).subject;
    if (kind === "mismatched") statement.subject[0].digest.sha256 = "c".repeat(64);
    expect(() => inspectOci(index, blob, "1.2.3", sha)).toThrow(/subject/i);
  },
);

test("a matching subject cannot hide another platform or an unbound duplicate statement", () => {
  for (const extraStatement of [false, true]) {
    const { index, blobs, blob } = ociFixture();
    if (extraStatement) {
      blobs.get("attest-amd64").layers.push({ digest: "duplicate-sbom" });
      blobs.set("duplicate-sbom", { predicateType: "https://spdx.dev/Document", subject: [] });
    } else blobs.get("sbom-amd64").subject.push({ digest: { sha256: "b".repeat(64) } });
    expect(() => inspectOci(index, blob, "1.2.3", sha)).toThrow(/subject.*amd64/i);
  }
});

test("the release's image notices come from the Dockerfile's inputs, the help's modules included", () => {
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  /** The options of a `pnpm third-party-notices` call, without its output files. */
  const inputs = (text) => {
    // The call and its continuation lines (a backslash at the end of a line).
    const call = /pnpm third-party-notices((?:[^\\\n]|\\\n)*)/.exec(text)?.[1] ?? "";
    const words = call.replace(/\\\n/g, " ").trim().split(/\s+/);
    const kept = [];
    for (let i = 0; i < words.length; i++) {
      if (words[i] === "--out" || words[i] === "--sbom") i++;
      else kept.push(words[i]);
    }
    return kept;
  };
  const dockerfile = read("Dockerfile");
  const workflow = read(".github/workflows/release.yml");
  expect(inputs(dockerfile)).toEqual(["--modules", "apps/docs/dist/modules.json"]);
  expect(inputs(workflow)).toEqual(inputs(dockerfile));
  // The help is built the same way first, so its modules.json exists.
  const docsBuild = "C4V_DOCS_BASE=/help/ pnpm --filter c4visual-docs build";
  expect(dockerfile).toContain(docsBuild);
  expect(workflow.indexOf(docsBuild)).toBeGreaterThan(-1);
  expect(workflow.indexOf(docsBuild)).toBeLessThan(workflow.indexOf("pnpm third-party-notices"));
});

const UPGRADE = [
  "### Upgrade notes",
  "",
  "- Database schema: migrates forward (backup first)",
  "- PostgreSQL image: unchanged",
  "- Configuration: none",
  "- Manual steps: none",
].join("\n");

test("upgrade notes open a release with four fixed fields, machine-readable (#383)", () => {
  expect(UPGRADE_NOTE_FIELDS).toEqual([
    "Database schema",
    "PostgreSQL image",
    "Configuration",
    "Manual steps",
  ]);
  expect(DATABASE_SCHEMA_VALUES).toEqual(["unchanged", "migrates forward (backup first)"]);
  const release = releaseMetadata({
    ...input,
    changelog: `## [1.2.3] - 2026-11-15\n\n${UPGRADE}\n\n### Added\n\n- A.\n`,
  });
  expect(release.upgradeNotes).toEqual({
    databaseSchema: "migrates forward (backup first)",
    postgresImage: "unchanged",
    configuration: "none",
    manualSteps: "none",
  });
  expect(release.notes.startsWith("### Upgrade notes\n")).toBe(true);
  expect(releaseMetadata(input).upgradeNotes).toBeNull();
  // Only as the first heading; every field in its order, none empty, a known schema value.
  for (const body of [
    `### Added\n\n- A.\n\n${UPGRADE}`,
    UPGRADE.replace("- Configuration: none\n", ""),
    UPGRADE.replace("Configuration: none", "Configuration:"),
    UPGRADE.replace("- Manual steps: none", "- Manual steps: none\n- Extra: x"),
    UPGRADE.replace("migrates forward (backup first)", "changed"),
    UPGRADE.replace(
      "- PostgreSQL image: unchanged\n- Configuration: none",
      "- Configuration: none\n- PostgreSQL image: unchanged",
    ),
  ])
    expect(() =>
      releaseMetadata({ ...input, changelog: `## [1.2.3] - 2026-11-15\n\n${body}\n` }),
    ).toThrow();
  expect(upgradeNotesOf("### Added\n\n- A.")).toBeNull();
});

test("the CHANGELOG lint: every release after 0.3.4 and a non-empty Unreleased start with upgrade notes (#383)", () => {
  const sections = (unreleased, newer) =>
    `# Changelog\n\n## Unreleased\n\n${unreleased}\n\n## [0.4.0] - 2026-12-12\n\n${newer}\n\n## [0.3.4] - 2026-12-08\n\n### Fixed\n\n- Old.\n`;
  expect(changelogProblems(sections("", `${UPGRADE}\n\n### Added\n\n- A.`))).toEqual([]);
  expect(
    changelogProblems(sections("### Added\n\n- B.", `${UPGRADE}\n\n### Added\n\n- A.`)),
  ).toEqual(["Unreleased does not start with ### Upgrade notes"]);
  expect(changelogProblems(sections("", "### Added\n\n- A."))).toEqual([
    "[0.4.0] does not start with ### Upgrade notes",
  ]);
  const real = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  expect(changelogProblems(real)).toEqual([]);
});

test("a changed demo company needs the public demo's step in the next release's manual steps (#420)", () => {
  const changelog = (steps) =>
    `# Changelog\n\n## Unreleased\n\n${UPGRADE.replace("Manual steps: none", `Manual steps: ${steps}`)}\n\n### Added\n\n- A.\n`;
  const problem =
    'Unreleased: the demo company changed, so "Manual steps" must name the public demo (docs/operate/public-demo.md#upgrades)';
  expect(changelogProblems(changelog("none"))).toEqual([]);
  expect(changelogProblems(changelog("none"), { demoCompanyChanged: true })).toEqual([problem]);
  expect(
    changelogProblems(changelog("a public demo starts over"), { demoCompanyChanged: true }),
  ).toEqual([]);
  // On the release commit the notes stand under the version, which has no tag yet, and Unreleased
  // is empty; an entry added to Unreleased meanwhile belongs to the release after it.
  const released = (steps, unreleased = "") =>
    `# Changelog\n\n## Unreleased\n\n${unreleased}\n\n${changelog(steps).split("## Unreleased\n\n")[1].replace(/^/, "## [0.5.0] - 2026-12-24\n\n")}`;
  const pending = { demoCompanyChanged: true, pendingVersion: "0.5.0" };
  expect(changelogProblems(released("none"), pending)).toEqual([
    problem.replace("Unreleased", "[0.5.0]"),
  ]);
  expect(changelogProblems(released("a public demo starts over"), pending)).toEqual([]);
  expect(
    changelogProblems(
      released("a public demo starts over", `${UPGRADE}\n\n### Added\n\n- B.`),
      pending,
    ),
  ).toEqual([]);
  // Once the version is tagged, its notes are final and the rule looks at Unreleased again.
  expect(changelogProblems(released("none"), { demoCompanyChanged: true })).toEqual([]);
});

test("the real CHANGELOG names the public demo's step when the demo company changed since the last tag", () => {
  const changed = demoCompanyChangedSinceLastTag();
  // Without the history (a shallow clone, a fork without tags) there is nothing to compare with.
  // CI's job verify on the public repository has it and says so: there `null` is a failure.
  if (changed === null) {
    expect({ ...process.env }.C4V_RELEASE_HISTORY || "optional").toBe("optional");
    return;
  }
  const real = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  expect(
    changelogProblems(real, { demoCompanyChanged: changed, pendingVersion: untaggedVersion() }),
  ).toEqual([]);
});

describe("whether the demo company changed since the last release", () => {
  /** Each on the one before it: a release, two READMEs of the demo company, a change of it, the next release, and its texts in another language. */
  const EN = "examples/demo-company-layer/translations/en";
  const COMMITS = [
    ["released", ["package.json", '{ "version": "1.0.0" }']],
    [
      "readmes",
      ["examples/demo-company/README.md", "# Demo"],
      ["examples/demo-company-layer/README.md", "# Layer"],
      ["examples/demo-company-layer/import/README.md", "# Samples"],
    ],
    ["changed", ["examples/demo-company/catalog/systems.c4v", "system erp {}"]],
    ["next", ["package.json", '{ "version": "1.1.0" }']],
    ["begun", [`${EN}/todo.json`, '["catalog"]'], [`${EN}/names.json`, '{ "Einkauf": "Buying" }']],
    ["complete", [`${EN}/todo.json`, "[]"]],
    ["reworded", [`${EN}/names.json`, '{ "Einkauf": "Purchasing" }']],
    ["sampled", [`${EN}/import/systems.csv`, "ID"]],
  ];
  /** One repository for all cases, made by two git processes: each of them can take a second on Windows (#984). */
  let dir;
  /** The id of each commit. */
  let ids;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "c4visual-release-history-"));
    const git = (args, input) => {
      const { status, stderr } = spawnSync("git", args, { cwd: dir, encoding: "utf8", input });
      expect(status, `git ${args[0]}: ${stderr}`).toBe(0);
    };
    const stream = COMMITS.flatMap(([name, ...files], index) => [
      ...[`commit refs/heads/${name}`, `mark :${index + 1}`],
      ...[`committer t <t@example.invalid> ${1_700_000_000 + index} +0000`, "data 0", ""],
      ...(index === 0 ? [] : [`from :${index}`]),
      ...files.flatMap(([file, text]) => [`M 100644 inline ${file}`, `data ${text.length}`, text]),
      "",
    ]);
    git(["init", "--quiet", "--template="]);
    git(["fast-import", "--quiet", "--export-marks=marks"], stream.join("\n"));
    const marks = readFileSync(join(dir, "marks"), "utf8").trim().split("\n");
    const byMark = new Map(marks.map((line) => line.split(" ")));
    ids = Object.fromEntries(COMMITS.map(([name], index) => [name, byMark.get(`:${index + 1}`)]));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** The repository with exactly these tags and HEAD on the commit `name`, where the root version is `version`. Moves both without git. */
  const at = (tags, name, version) => {
    const folder = join(dir, ".git/refs/tags");
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    for (const [tag, commit] of Object.entries(tags))
      writeFileSync(join(folder, tag), `${ids[commit]}\n`);
    writeFileSync(join(dir, ".git/HEAD"), `${ids[name]}\n`);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ version }));
  };

  test("the comparison with the last release needs its tag in the history", () => {
    // No tag, as in CI's shallow checkouts: unknown, never "unchanged".
    at({}, "released", "1.0.0");
    expect(demoCompanyChangedSinceLastTag(dir)).toBeNull();
    expect(untaggedVersion(dir)).toBe("1.0.0");
  });

  test("a changed demo company counts since the last tag, its READMEs do not", () => {
    const tags = { "v1.0.0": "released" };
    // A public demo loads no README, so it starts as before.
    at(tags, "readmes", "1.0.0");
    expect(untaggedVersion(dir)).toBeNull();
    expect(demoCompanyChangedSinceLastTag(dir)).toBe(false);
    at(tags, "changed", "1.0.0");
    expect(demoCompanyChangedSinceLastTag(dir)).toBe(true);
  });

  test("texts in another language count once a release could load them (#1027)", () => {
    const changed = (tag, name) => {
      at({ "v1.1.0": tag }, name, "1.1.0");
      return demoCompanyChangedSinceLastTag(dir);
    };
    expect(changed("next", "begun")).toBe(false);
    expect(changed("next", "reworded")).toBe(false);
    expect(changed("begun", "reworded")).toBe(false);
    expect(changed("complete", "reworded")).toBe(true);
    expect(changed("reworded", "reworded")).toBe(false);
    // No install loads the import sample.
    expect(changed("reworded", "sampled")).toBe(false);
  });

  test("the commit of the next release still counts the change", () => {
    at({ "v1.0.0": "released" }, "next", "1.1.0");
    expect(demoCompanyChangedSinceLastTag(dir)).toBe(true);
    expect(untaggedVersion(dir)).toBe("1.1.0");
  });

  test("a tag beside the history ends that too, as after a release that was merged once it was out (#818)", () => {
    // v1.1.0 stands on a commit that is no ancestor of HEAD, here the one after it.
    const tags = { "v1.0.0": "released", "v1.1.0": "next" };
    at(tags, "changed", "1.1.0");
    expect(demoCompanyChangedSinceLastTag(dir)).toBe(false);
    // The next version has no tag yet: compared with the highest one below it.
    at(tags, "changed", "1.2.0");
    expect(demoCompanyChangedSinceLastTag(dir)).toBe(false);
  });

  test("the highest tag below the version counts, 1.10.0 after 1.9.0 and none above it", () => {
    at({ "v1.9.0": "changed", "v1.10.0": "released", "v2.0.0": "changed" }, "changed", "1.11.0");
    expect(demoCompanyChangedSinceLastTag(dir)).toBe(true);
  });

  test("a release candidate is no release: its tag does not hide a change since the last one", () => {
    at({ "v1.0.0": "released", "v1.1.0-rc.1": "changed" }, "changed", "1.1.0");
    expect(demoCompanyChangedSinceLastTag(dir)).toBe(true);
  });

  test("the tag of the next release ends that", () => {
    at({ "v1.0.0": "released", "v1.1.0": "next" }, "next", "1.1.0");
    expect(demoCompanyChangedSinceLastTag(dir)).toBe(false);
    expect(untaggedVersion(dir)).toBeNull();
  });
});
