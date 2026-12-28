// The steps that publish a release (release.yml): `publish` and `latest` run on a v tag only, `rehearse`
// runs the same functions in the dry run against a throwaway registry on the job's own loopback address.
// Every command goes through one injected runner, so scripts/publish-release.test.mjs holds the exact
// commands and runs a failure after each of them. What to do after a failure: docs/process/release.md.
//
// A release has a list of images (RELEASE_IMAGES in release.mjs), the server's last: no version tag before
// every image is signed, and the server's tag, which installs follow, only when the others have theirs.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { imageDigest, latestStep, releaseImage } from "./release.mjs";
import {
  assertFirstStableVersion,
  assertRegistryVersionFree,
  MANIFEST_TYPES,
  STABLE_VERSION,
  TAGS_PATH,
} from "./release-publication.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const REGISTRY = "ghcr.io";
const RUN_LABEL = "c4visual.release.run";
const TASK_LABEL = "c4visual.release.task";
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

/** The images of the target with the digests this run built. */
const withDigests = (root, { images }) =>
  images.map((image) => ({
    ...image,
    digest: imageDigest(join(root, "release/assets"), image.id),
  }));

/** Distinguishes the other images' containers and files from the server's, which have the plain name. */
const taskOf = (task, { id }) => (id === "server" ? task : `${task}-${id}`);

function required(environment, name) {
  if (!environment[name]) throw new Error(`${name} is not set`);
  return environment[name];
}

/** Where a tag publishes: the image references of the release's metadata, on ghcr.io and nowhere else. */
export function publicationTarget({ images, imageTag }) {
  const targets = (images ?? []).map(({ id, reference }) => {
    if (!reference?.startsWith(`${REGISTRY}/`) || !reference.endsWith(`:${imageTag}`))
      throw new Error("An image reference does not name ghcr.io and the release's image tag");
    return { id, name: reference.slice(0, -`:${imageTag}`.length) };
  });
  const server = targets.at(-1);
  if (
    server?.id !== "server" ||
    targets.some(({ id, name }) => name !== `${server.name}${releaseImage(id).suffix}`) ||
    new Set(targets.map(({ id }) => id)).size !== targets.length
  )
    throw new Error("The release's images must be named after the server's, which comes last");
  return { registry: REGISTRY, tag: imageTag, rehearsal: false, images: targets };
}

/** The same images on a throwaway registry, which must listen on the loopback address. */
export function rehearsalTarget(address, metadata) {
  if (!/^127\.0\.0\.1:[1-9]\d{0,4}$/.test(address))
    throw new Error("A rehearsal only writes to a registry on 127.0.0.1");
  const { tag, images } = publicationTarget(metadata);
  return {
    registry: address,
    tag,
    rehearsal: true,
    images: images.map(({ id, name }) => ({
      id,
      name: `${address}${name.slice(REGISTRY.length)}`,
    })),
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
function copyVerified({ root, run, environment }, target, image, step, source, destination) {
  const runId = required(environment, "GITHUB_RUN_ID");
  const task = taskOf(step, image);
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
    run("docker", [
      "cp",
      `release/${releaseImage(image.id).file}.oci.tar`,
      `${id}:/tmp/image.oci.tar`,
    ]);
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
  if (remote !== image.digest)
    throw new Error(`${destination} holds the index ${remote}, not the verified ${image.digest}`);
}

/**
 * Push every image by digest with no tag and verify it, sign them all, only then add the version tags, the
 * server's last, verify each, and create the release last. A failure before the first tag leaves no pullable
 * version. A re-run of the job does every step again: it takes a version tag that names this run's digest
 * for its own and refuses any other, and it refuses an existing release. A rehearsal has no release to look
 * for, sign or create; in place of the signatures it checks the version tags as the preflight does, and that
 * they are what `context.versionTags` expects.
 */
export async function publishRelease(context, target) {
  const { root, run, environment, log } = context;
  const { version, prerelease } = readJson(root, "release/metadata.json");
  const images = withDigests(root, target);
  const byDigest = ({ name, digest }) => `${name}@${digest}`;
  if (!target.rehearsal)
    run("node", [
      "scripts/release.mjs",
      "publication-preflight",
      required(environment, "GITHUB_REPOSITORY"),
      required(environment, "GITHUB_ACTOR"),
    ]);
  const archive = "oci-archive:/tmp/image.oci.tar";
  for (const image of images)
    copyVerified(context, target, image, "publication-copy", archive, byDigest(image));
  if (target.rehearsal) {
    const states = [];
    for (const image of images) {
      const reply = await read(context, target, image, `manifests/${target.tag}`);
      states.push(assertRegistryVersionFree(reply, image.digest));
    }
    if (states.join() !== context.versionTags.join())
      throw new Error(`Rehearsal: version tags ${states}, expected ${context.versionTags}`);
    log(
      `Rehearsal: copied by digest, version tags: ${states.join(", ")}; the signatures are left out`,
    );
  } else {
    for (const image of images) run("cosign", ["sign", "--yes", byDigest(image)]);
    const sums = "release/assets/SHA256SUMS";
    run("cosign", ["sign-blob", "--yes", "--bundle", `${sums}.sigstore.json`, sums]);
  }
  for (const image of images) {
    const [source, versionTag] = [`docker://${byDigest(image)}`, `${image.name}:${target.tag}`];
    copyVerified(context, target, image, "publication-tag", source, versionTag);
  }
  if (target.rehearsal) {
    log("Rehearsal: added the version tags; the GitHub release is left out");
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
 * What `latest` of one image will do, read only: `move`, `stay` (it names this version already) or
 * `create`. Never to a lower version: an install that follows the tag would refuse its own database. What
 * latest names cannot be read, or is higher: an error. A missing one is created with the first stable
 * release of an image; the server's exists, so there it stays an error.
 */
async function planLatest(context, target, image, version) {
  const { run, environment } = context;
  const inspect = ["buildx", "imagetools", "inspect", "--format", "{{json .Image}}"];
  let images;
  try {
    images = run("docker", [...inspect, `${image.name}:latest`], { capture: true });
  } catch (error) {
    if (image.id === "server") throw error;
    // Not an answer yet: the registry has to say itself that there is none.
    try {
      if (target.rehearsal) {
        const latest = await read(context, target, image, "manifests/latest");
        const tags = await read(context, target, image, TAGS_PATH);
        assertFirstStableVersion({ latest, tags }, version);
      } else {
        const repository = image.name.slice(`${REGISTRY}/`.length);
        const actor = required(environment, "GITHUB_ACTOR");
        run("node", ["scripts/release.mjs", "first-latest", repository, version, actor]);
      }
    } catch (reason) {
      throw new Error(`${error.message}, and this is no first release: ${reason.message}`);
    }
    return "create";
  }
  return latestStep(version, JSON.parse(images.toString()));
}

/**
 * Points the image tag `latest` of every image at the signed digest of a stable release, the server's last:
 * only to the release GitHub shows as the latest one (which a rehearsal cannot ask), and only when
 * `planLatest` allows it for all of them; else nothing is written. Answers the step of each image, or
 * `skip` for each (no stable version).
 */
export async function moveLatest(context, target) {
  const { root, run, environment, log } = context;
  const { version } = readJson(root, "release/assets/BUILD-METADATA.json");
  const images = withDigests(root, target);
  const answer = (steps) =>
    Object.fromEntries(images.map(({ id }, position) => [id, steps[position]]));
  if (!STABLE_VERSION.test(version)) {
    log(`::notice::${version} is not a stable version: the image tag latest stays where it is.`);
    return answer(images.map(() => "skip"));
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
  const steps = [];
  for (const image of images)
    try {
      steps.push(await planLatest(context, target, image, version));
    } catch (error) {
      throw new Error(
        `The image tag latest stays where it is: ${image.name}: ${error.message}. The release ${version} is complete without it.`,
      );
    }
  const imagetools = (args, options) => run("docker", ["buildx", "imagetools", ...args], options);
  for (const [position, { name, digest }] of images.entries()) {
    const latest = `${name}:latest`;
    // One index as the only source is copied unchanged, so latest has the signed digest.
    if (steps[position] !== "stay") imagetools(["create", "--tag", latest, `${name}@${digest}`]);
    const remote = sha256(imagetools(["inspect", "--raw", latest], { capture: true }));
    if (remote !== digest)
      throw new Error(`${latest} holds the index ${remote}, not the signed ${digest}`);
  }
  return answer(steps);
}

/** The rehearsal's own requests: to its loopback registry only, wherever an answer points to. */
function request({ fetcher }, { registry }, url, init = {}) {
  if (new URL(url).origin !== `http://${registry}`)
    throw new Error("A rehearsal only sends requests to its own registry");
  return fetcher(url, { ...init, redirect: "error" });
}

const repositoryUrl = ({ registry }, { name }) =>
  `http://${registry}/v2${name.slice(registry.length)}`;

/** An answer of the rehearsal's registry about one image, as release-publication.mjs reads ghcr.io's. */
async function read(context, target, image, path) {
  const response = await request(context, target, `${repositoryUrl(target, image)}/${path}`, {
    headers: { accept: MANIFEST_TYPES },
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  return {
    status: response.status,
    body: JSON.parse(bytes.toString()),
    link: response.headers.get("link"),
    digest: sha256(bytes),
  };
}

/** Lets `latest` of one image name an image of `version`: an index of two platforms without layers. */
async function seedLatest(context, target, image, version) {
  const url = repositoryUrl(target, image);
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

/** Stops the publisher before the server's version tag, the last moment at which the images can differ. */
const stoppedBeforeLastTag = (run) => (command, args, options) => {
  if (args.includes(`${TASK_LABEL}=publication-tag`)) throw new Error("stopped on purpose");
  return run(command, args, options);
};

/** Publishes; with several images, a first run is stopped between their version tags and run again. */
async function rehearsePublication(context, target) {
  let versionTags = target.images.map(() => "absent");
  if (target.images.length > 1) {
    const stopped = { ...context, versionTags, run: stoppedBeforeLastTag(context.run) };
    const error = await publishRelease(stopped, target).catch((reason) => reason);
    if (error?.message !== "stopped on purpose")
      throw error ?? new Error("Rehearsal: the publisher did not stop between the version tags");
    versionTags = target.images.map(({ id }) => (id === "server" ? "absent" : "same"));
    context.log("Rehearsal: stopped before the server's version tag, now the same job again");
  }
  await publishRelease({ ...context, versionTags }, target);
}

/**
 * The dry run: starts the throwaway registry, publishes the built archives to it with `publishRelease`, then
 * lets `moveLatest` create a missing tag of a new image, move the tags up, leave them where they are and
 * refuse to go down. `cleanup` removes the registry.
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
  await rehearsePublication(context, target);

  const images = withDigests(root, target);
  const server = images.at(-1);
  const others = images.slice(0, -1);
  const released = new Map(images.map(({ id, digest }) => [id, digest]));
  /** Compares every image's `latest` with the digests given; `null`: it has none. */
  const expectLatest = async (expected, what) => {
    for (const image of images) {
      const { status, digest } = await read(context, target, image, "manifests/latest");
      const actual = status === 404 ? null : digest;
      if (actual !== expected.get(image.id))
        throw new Error(`Rehearsal: latest of ${image.name} holds ${actual}, ${what}`);
    }
  };
  const expectSteps = async (expected) => {
    const steps = await moveLatest(context, target);
    for (const [position, { id, name }] of images.entries())
      if (steps[id] !== expected[position])
        throw new Error(
          `Rehearsal: latest of ${name} did "${steps[id]}", not "${expected[position]}"`,
        );
  };
  /** `latest` of every image names `version`; the result maps the image to the digest. */
  const seed = async (seeded, version) => {
    const digests = new Map();
    for (const image of seeded)
      digests.set(image.id, await seedLatest(context, target, image, version));
    return digests;
  };
  // The first release of a new image: it has no latest, the server's names an older version.
  const none = others.map(({ id }) => [id, null]);
  const lower = new Map([...none, ...(await seed([server], "0.0.0"))]);
  if (!STABLE_VERSION.test(metadata.version)) {
    await expectSteps(images.map(() => "skip"));
    await expectLatest(lower, "but only a stable version moves it");
    log(`Rehearsal: latest stayed, ${metadata.version} is not a stable version`);
    return;
  }
  await expectSteps([...others.map(() => "create"), "move"]);
  await expectLatest(released, "not the release after its move");
  await expectSteps(images.map(() => "stay"));
  await expectLatest(released, "not the release after a second run");
  if (others.length > 0) {
    // Every later release: all of them name an older version.
    await seed(images, "0.0.0");
    await expectSteps(images.map(() => "move"));
    await expectLatest(released, "not the release after a later release's move");
  }
  // One image names a higher version: none of them moves.
  const older = await seed(others, "0.0.0");
  const higherVersion = `${Number(metadata.version.split(".")[0]) + 1}.0.0`;
  const higher = await seed([server], higherVersion);
  const refusal = await moveLatest(context, target).then(
    () => null,
    (error) => error.message,
  );
  if (!refusal?.includes(`names ${higherVersion}, above ${metadata.version}`))
    throw new Error(`Rehearsal: latest was not refused a lower version (${refusal})`);
  await expectLatest(new Map([...older, ...higher]), "but a refusal writes nothing");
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
    await moveLatest(
      context,
      publicationTarget(readJson(ROOT, "release/assets/BUILD-METADATA.json")),
    );
  else if (command === "rehearse") await rehearse(context);
  else if (command === "cleanup" && args.length > 0) cleanup(context, args);
  else throw new Error("Use publish or latest (tag only), rehearse, or cleanup <tool image>...");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).catch((error) => {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  });
