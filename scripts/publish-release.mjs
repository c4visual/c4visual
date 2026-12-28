// The steps that publish a release (release.yml): `publish` and `latest` run on a v tag only, `rehearse`
// runs the same functions in the dry run against a throwaway registry on the job's own loopback address.
// Every command goes through one injected runner, so scripts/publish-release.test.mjs holds the exact
// commands and runs a failure after each of them. What to do after a failure: docs/process/release.md.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { latestStep } from "./release.mjs";
import { assertRegistryVersionAbsent, MANIFEST_TYPES } from "./release-publication.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const REGISTRY = "ghcr.io";
const RUN_LABEL = "c4visual.release.run";
const TASK_LABEL = "c4visual.release.task";
/** Only `major.minor.patch` moves `latest`: a suffix is a prerelease or build metadata. */
const STABLE_VERSION = /^\d+\.\d+\.\d+$/;
const INDEX_TYPE = "application/vnd.oci.image.index.v1+json";
const MANIFEST_TYPE = "application/vnd.oci.image.manifest.v1+json";
const CONFIG_TYPE = "application/vnd.oci.image.config.v1+json";

/**
 * Runs a command in `root` and throws unless it exits with 0. Its output goes to the log, or with `capture`
 * comes back as bytes; `input` is its stdin. The error names no argument, so it can hold no credential.
 */
export const commandRunner =
  (root) =>
  (command, args, { input, capture = false } = {}) => {
    const { status, signal, error, stdout } = spawnSync(command, args, {
      cwd: root,
      input,
      stdio: [input === undefined ? "ignore" : "pipe", capture ? "pipe" : "inherit", "inherit"],
      maxBuffer: 16 * 1024 * 1024,
    });
    if (error || status !== 0)
      throw new Error(
        `${command} ${args[0]} failed (${error?.code ?? signal ?? `exit code ${status}`})`,
      );
    return stdout;
  };

const sha256 = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const readJson = (root, file) => JSON.parse(readFileSync(join(root, file), "utf8"));

function imageDigest(root) {
  const digest = readFileSync(join(root, "release/assets/IMAGE-DIGEST"), "utf8").trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(digest)) throw new Error("Invalid image index digest");
  return digest;
}

function required(environment, name) {
  if (!environment[name]) throw new Error(`${name} is not set`);
  return environment[name];
}

/** Where a tag publishes: the image reference of the release's metadata, on ghcr.io and nowhere else. */
export function publicationTarget({ imageReference, imageTag }) {
  if (!imageReference?.startsWith(`${REGISTRY}/`) || !imageReference.endsWith(`:${imageTag}`))
    throw new Error("The image reference does not name ghcr.io and the release's image tag");
  return {
    registry: REGISTRY,
    name: imageReference.slice(0, -`:${imageTag}`.length),
    tag: imageTag,
    rehearsal: false,
  };
}

/** The same image on a throwaway registry, which must listen on the loopback address. */
export function rehearsalTarget(address, metadata) {
  if (!/^127\.0\.0\.1:[1-9]\d{0,4}$/.test(address))
    throw new Error("A rehearsal only writes to a registry on 127.0.0.1");
  const { name, tag } = publicationTarget(metadata);
  return {
    registry: address,
    name: `${address}${name.slice(REGISTRY.length)}`,
    tag,
    rehearsal: true,
  };
}

/** The rehearsal's runner: Docker only (no cosign, no gh), and no command with "ghcr" anywhere in it. */
export const rehearsalRunner = (run) => (command, args, options) => {
  if (command !== "docker" || args.some((arg) => arg.includes("ghcr")))
    throw new Error(`A rehearsal must not run: ${command} ${args[0]}`);
  return run(command, args, options);
};

/** The copy inside the Skopeo container. Plain HTTP is for the rehearsal's loopback registry only. */
function copyScript({ registry, rehearsal }) {
  const [http, bothHttp] = rehearsal
    ? [" --tls-verify=false", " --src-tls-verify=false --dest-tls-verify=false"]
    : ["", ""];
  return `
    IFS= read -r token
    printf "%s" "$token" | skopeo login${http} --authfile /tmp/auth.json --username "$1" --password-stdin ${registry}
    skopeo copy --all --preserve-digests${bothHttp} --authfile /tmp/auth.json "$2" "docker://$3"
    skopeo inspect --raw${http} --authfile /tmp/auth.json "docker://$3" > /tmp/remote-index.json
  `;
}

/**
 * Copies one source to one destination in the isolated tool container, the token on stdin, and requires
 * the destination's raw index to hash to the verified digest. After a failure the container stays for
 * `cleanup`.
 */
function copyVerified({ root, run, environment }, target, digest, task, source, destination) {
  const runId = required(environment, "GITHUB_RUN_ID");
  const id = run(
    "docker",
    [
      ...["create", "--interactive", "--network", "host"],
      ...["--label", `${RUN_LABEL}=${runId}`, "--label", `${TASK_LABEL}=${task}`],
      ...["--entrypoint", "/bin/sh", `c4visual-release-skopeo:${runId}`],
      ...["-ec", copyScript(target), `release-${task}`],
      ...[required(environment, "GITHUB_ACTOR"), source, destination],
    ],
    { capture: true },
  )
    .toString()
    .trim();
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("Docker returned no owned container ID");
  if (source.startsWith("oci-archive:"))
    run("docker", ["cp", "release/c4visual-image.oci.tar", `${id}:/tmp/image.oci.tar`]);
  run("docker", ["start", "--attach", "--interactive", id], {
    input: `${required(environment, "GH_TOKEN")}\n`,
  });
  const exitCode = run("docker", ["inspect", "--format", "{{.State.ExitCode}}", id], {
    capture: true,
  });
  if (exitCode.toString().trim() !== "0") throw new Error("The copy container failed");
  const index = `release/remote-index-${task}.json`;
  run("docker", ["cp", `${id}:/tmp/remote-index.json`, index]);
  run("docker", ["rm", "--force", id]);
  const remote = sha256(readFileSync(join(root, index)));
  if (remote !== digest)
    throw new Error(`${destination} holds the index ${remote}, not the verified ${digest}`);
}

/**
 * Push by digest with no tag, verify, sign, only then add the version tag, verify, and create the release
 * last. Until the tag exists the absence checks still hold, so a failure before it leaves no pullable
 * version and a re-run of the job is safe. After the tag only the release is left. A rehearsal has no
 * release to look for, sign or create; in place of the signatures it checks that no tag exists yet.
 */
export async function publishRelease(context, target) {
  const { root, run, environment, log } = context;
  const { version, prerelease } = readJson(root, "release/metadata.json");
  const digest = imageDigest(root);
  const image = `${target.name}@${digest}`;
  if (!target.rehearsal)
    run("node", [
      "scripts/release.mjs",
      "publication-preflight",
      required(environment, "GITHUB_REPOSITORY"),
      required(environment, "GITHUB_ACTOR"),
    ]);
  const archive = "oci-archive:/tmp/image.oci.tar";
  copyVerified(context, target, digest, "publication-copy", archive, image);
  if (target.rehearsal) {
    assertRegistryVersionAbsent(await readManifest(context, target, target.tag));
    log("Rehearsal: copied by digest, no version tag yet; both signatures are left out");
  } else {
    run("cosign", ["sign", "--yes", image]);
    const sums = "release/assets/SHA256SUMS";
    run("cosign", ["sign-blob", "--yes", "--bundle", `${sums}.sigstore.json`, sums]);
  }
  const versionTag = `${target.name}:${target.tag}`;
  copyVerified(context, target, digest, "publication-tag", `docker://${image}`, versionTag);
  if (target.rehearsal) {
    log("Rehearsal: added the version tag; the GitHub release is left out");
    return;
  }
  const assets = readdirSync(join(root, "release/assets"))
    .sort()
    .map((name) => `release/assets/${name}`);
  run("gh", [
    ...["release", "create", required(environment, "GITHUB_REF_NAME"), ...assets],
    ...["--verify-tag", "--title", `C4visual ${version}`],
    ...["--notes-file", "release/assets/RELEASE-NOTES.md"],
    ...(prerelease ? ["--prerelease"] : []),
  ]);
}

/**
 * Points the image tag `latest` at the signed digest of a stable release: only to a higher version than it
 * names, and only to the release GitHub shows as the latest one (which a rehearsal cannot ask). Answers
 * `move`, `stay` (it is there already) or `skip` (no stable version).
 */
export function moveLatest({ root, run, environment, log }, target) {
  const { version } = readJson(root, "release/assets/BUILD-METADATA.json");
  const digest = imageDigest(root);
  const latest = `${target.name}:latest`;
  if (!STABLE_VERSION.test(version)) {
    log(`::notice::${version} is not a stable version: the image tag latest stays where it is.`);
    return "skip";
  }
  if (!target.rehearsal) {
    const repository = required(environment, "GITHUB_REPOSITORY");
    const tag = required(environment, "GITHUB_REF_NAME");
    const query = ["api", `repos/${repository}/releases/latest`, "--jq", ".tag_name"];
    const newest = run("gh", query, { capture: true }).toString().trim();
    if (newest !== tag)
      throw new Error(
        `GitHub's latest release is ${newest}, not ${tag}: the image tag latest was not moved.`,
      );
  }
  const imagetools = (args, options) => run("docker", ["buildx", "imagetools", ...args], options);
  // Never to a lower version: an install that follows the tag would refuse its own database. What
  // latest names cannot be read, or is higher: nothing is written.
  let step;
  try {
    const images = imagetools(["inspect", "--format", "{{json .Image}}", latest], {
      capture: true,
    });
    step = latestStep(version, JSON.parse(images.toString()));
  } catch (error) {
    throw new Error(
      `The image tag latest stays where it is: ${error.message}. The release ${version} is complete without it.`,
    );
  }
  // One index as the only source is copied unchanged, so latest has the signed digest.
  if (step === "move") imagetools(["create", "--tag", latest, `${target.name}@${digest}`]);
  const remote = sha256(imagetools(["inspect", "--raw", latest], { capture: true }));
  if (remote !== digest)
    throw new Error(`${latest} holds the index ${remote}, not the signed ${digest}`);
  return step;
}

/** The rehearsal's own requests: to its loopback registry only, wherever an answer points to. */
function request({ fetcher }, { registry }, url, init = {}) {
  if (new URL(url).origin !== `http://${registry}`)
    throw new Error("A rehearsal only sends requests to its own registry");
  return fetcher(url, { ...init, redirect: "error" });
}

const repositoryUrl = ({ registry, name }) => `http://${registry}/v2${name.slice(registry.length)}`;

async function readManifest(context, target, reference) {
  const response = await request(
    context,
    target,
    `${repositoryUrl(target)}/manifests/${reference}`,
    {
      headers: { accept: MANIFEST_TYPES },
    },
  );
  const bytes = Buffer.from(await response.arrayBuffer());
  return { status: response.status, body: JSON.parse(bytes.toString()), digest: sha256(bytes) };
}

/** Lets `latest` name an image of `version`: an index of two platforms without layers. */
async function seedLatest(context, target, version) {
  const url = repositoryUrl(target);
  const put = async (address, type, bytes) => {
    const response = await request(context, target, address, {
      method: "PUT",
      headers: { "content-type": type },
      body: bytes,
    });
    if (response.status !== 201)
      throw new Error(`The rehearsal's registry took no image (HTTP ${response.status})`);
  };
  const descriptor = (mediaType, bytes) => ({
    mediaType,
    digest: sha256(bytes),
    size: bytes.length,
  });
  const json = (value) => Buffer.from(JSON.stringify(value));
  const manifests = [];
  for (const architecture of ["amd64", "arm64"]) {
    const platform = { os: "linux", architecture };
    const labels = { "org.opencontainers.image.version": version };
    const rootfs = { type: "layers", diff_ids: [] };
    const config = json({ ...platform, config: { Labels: labels }, rootfs });
    const upload = await request(context, target, `${url}/blobs/uploads/`, { method: "POST" });
    const location = new URL(upload.headers.get("location"), url);
    location.searchParams.set("digest", sha256(config));
    await put(location.href, "application/octet-stream", config);
    const manifest = json({
      schemaVersion: 2,
      mediaType: MANIFEST_TYPE,
      config: descriptor(CONFIG_TYPE, config),
      layers: [],
    });
    await put(`${url}/manifests/${sha256(manifest)}`, MANIFEST_TYPE, manifest);
    manifests.push({ ...descriptor(MANIFEST_TYPE, manifest), platform });
  }
  const index = json({ schemaVersion: 2, mediaType: INDEX_TYPE, manifests });
  await put(`${url}/manifests/latest`, INDEX_TYPE, index);
  return sha256(index);
}

async function registryAnswers(context, target) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const response = await request(context, target, `http://${target.registry}/v2/`).catch(
      () => null,
    );
    if (response?.status === 200) return;
    await context.wait(500);
  }
  throw new Error("The rehearsal's registry does not answer");
}

/**
 * The dry run: starts the throwaway registry, publishes the built archive to it with `publishRelease`, then
 * lets `moveLatest` move the tag up, stay where it is and refuse to go down. `cleanup` removes the registry.
 */
export async function rehearse({
  root,
  run,
  environment,
  log = console.log,
  fetcher = fetch,
  wait = sleep,
}) {
  const metadata = readJson(root, "release/metadata.json");
  if (metadata.publish) throw new Error("A tag publication is no rehearsal");
  const runId = required(environment, "GITHUB_RUN_ID");
  const guarded = rehearsalRunner(run);
  const id = guarded(
    "docker",
    [
      ...["run", "--detach", "--publish", "127.0.0.1::5000"],
      ...["--label", `${RUN_LABEL}=${runId}`, "--label", `${TASK_LABEL}=rehearsal-registry`],
      `c4visual-release-registry:${runId}`,
    ],
    { capture: true },
  )
    .toString()
    .trim();
  const address = guarded("docker", ["port", id, "5000/tcp"], { capture: true }).toString().trim();
  const target = rehearsalTarget(address, metadata);
  const context = {
    root,
    run: guarded,
    // No credential: the registry asks for none, and the job's token stays out of the rehearsal.
    environment: { ...environment, GH_TOKEN: "no-credential" },
    log,
    fetcher,
    wait,
  };
  await registryAnswers(context, target);
  await publishRelease(context, target);

  const digest = imageDigest(root);
  const expectLatest = async (expected, what) => {
    const { digest: actual } = await readManifest(context, target, "latest");
    if (actual !== expected) throw new Error(`Rehearsal: latest holds ${actual}, ${what}`);
  };
  const expectStep = (expected) => {
    const step = moveLatest(context, target);
    if (step !== expected) throw new Error(`Rehearsal: latest did "${step}", not "${expected}"`);
  };
  const lower = await seedLatest(context, target, "0.0.0");
  if (!STABLE_VERSION.test(metadata.version)) {
    expectStep("skip");
    await expectLatest(lower, "but only a stable version moves it");
    log(`Rehearsal: latest stayed, ${metadata.version} is not a stable version`);
    return;
  }
  expectStep("move");
  await expectLatest(digest, "not the release after its move");
  expectStep("stay");
  await expectLatest(digest, "not the release after a second run");
  const higherVersion = `${Number(metadata.version.split(".")[0]) + 1}.0.0`;
  const higher = await seedLatest(context, target, higherVersion);
  let refusal;
  try {
    moveLatest(context, target);
  } catch (error) {
    refusal = error.message;
  }
  if (!refusal?.includes(`names ${higherVersion}, above ${metadata.version}`))
    throw new Error(`Rehearsal: latest was not refused a lower version (${refusal})`);
  await expectLatest(higher, "but a refusal writes nothing");
  log("Rehearsal: latest moved up, stayed on a second run and refused to move down");
}

/** Removes this run's containers, whatever step left them, and the tool images given. */
export function cleanup({ run, environment }, images) {
  const label = `label=${RUN_LABEL}=${required(environment, "GITHUB_RUN_ID")}`;
  const ids = run("docker", ["ps", "--all", "--quiet", "--filter", label], { capture: true });
  for (const id of ids.toString().split(/\s+/).filter(Boolean))
    run("docker", ["rm", "--force", "--volumes", id]);
  run("docker", ["image", "rm", ...images]);
}

async function main([command, ...args]) {
  const context = {
    root: ROOT,
    run: commandRunner(ROOT),
    environment: process.env,
    log: console.log,
  };
  if (command === "publish")
    await publishRelease(context, publicationTarget(readJson(ROOT, "release/metadata.json")));
  else if (command === "latest")
    moveLatest(context, publicationTarget(readJson(ROOT, "release/assets/BUILD-METADATA.json")));
  else if (command === "rehearse") await rehearse(context);
  else if (command === "cleanup" && args.length > 0) cleanup(context, args);
  else throw new Error("Use publish or latest (tag only), rehearse, or cleanup <tool image>...");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).catch((error) => {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  });
