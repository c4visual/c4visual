// Release preparation is read-only. Publishing lives in scripts/publish-release.mjs (release.yml's tag jobs).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  requireFirstStableVersion,
  requireFreeRegistryVersion,
  requireNoGitHubRelease,
} from "./release-publication.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
/** CHANGELOG.md's change headings (Keep a Changelog), the only `###` headings of release notes. */
export const NOTE_HEADINGS = ["Added", "Changed", "Deprecated", "Removed", "Fixed", "Security"];
/**
 * The block that opens a release section (#383): `### Upgrade notes` and these four lines in
 * this order, `- <field>: <value>`. "unchanged" and "none" are written out, so an empty value
 * never means "unknown".
 */
export const UPGRADE_NOTES_HEADING = "Upgrade notes";
export const UPGRADE_NOTE_FIELDS = [
  "Database schema",
  "PostgreSQL image",
  "Configuration",
  "Manual steps",
];
/** The two values of "Database schema"; the other fields take "unchanged"/"none" or a text. */
export const DATABASE_SCHEMA_VALUES = ["unchanged", "migrates forward (backup first)"];
/** The last release written before the block existed: every later section must have it. */
export const UPGRADE_NOTES_SINCE = "0.3.4";

/**
 * The upgrade notes at the start of release notes, as `{ databaseSchema, postgresImage,
 * configuration, manualSteps }`; `null` when the notes do not start with the block.
 *
 * @throws Error for a block that is not exactly the four fields in order with valid values
 */
export function upgradeNotesOf(notes) {
  const heading = `### ${UPGRADE_NOTES_HEADING}`;
  if (!notes.startsWith(`${heading}\n`) && notes !== heading) return null;
  const end = notes.indexOf("\n### ", heading.length);
  const lines = notes
    .slice(heading.length, end === -1 ? notes.length : end)
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line !== "");
  if (lines.length !== UPGRADE_NOTE_FIELDS.length)
    throw new Error(`Upgrade notes must have exactly: ${UPGRADE_NOTE_FIELDS.join(", ")}`);
  const values = UPGRADE_NOTE_FIELDS.map((field, index) => {
    const prefix = `- ${field}: `;
    const line = lines[index] ?? "";
    const value = line.startsWith(prefix) ? line.slice(prefix.length).trim() : "";
    if (value === "") throw new Error(`Upgrade notes line ${index + 1} must be "${prefix}<value>"`);
    return value;
  });
  if (!DATABASE_SCHEMA_VALUES.includes(values[0]))
    throw new Error(`"Database schema" must be one of: ${DATABASE_SCHEMA_VALUES.join(" | ")}`);
  const [databaseSchema, postgresImage, configuration, manualSteps] = values;
  return { databaseSchema, postgresImage, configuration, manualSteps };
}

/**
 * The `## ` sections of CHANGELOG.md, newest first: their title (`Unreleased` or `[x.y.z]`) and
 * notes, as `releaseMetadata` cuts them.
 */
export function changelogSections(changelog) {
  const headings = [...changelog.matchAll(/^## (.+)$/gm)];
  return headings.map((match, index) => ({
    title: match[1].split(" - ")[0],
    notes: changelog
      .slice(match.index + match[0].length, headings[index + 1]?.index ?? changelog.length)
      .split("<!--")[0]
      .trim(),
  }));
}

/** The folders of the demo company a public demo compares its repository with (ADR-0037). */
export const DEMO_COMPANY_PATHS = ["examples/demo-company", "examples/demo-company-layer"];

/** Their READMEs and the import samples, which no install loads (`readDemoLayer` in apps/server): no public demo notices them. */
const NOT_LOADED = [
  ...DEMO_COMPANY_PATHS.map((path) => `:(exclude)${path}/README.md`),
  ":(exclude)examples/demo-company-layer/import",
];

/** The texts of the demo company in other languages, each in a folder whose `todo.json` names what is not translated yet (#1027). */
const DEMO_TRANSLATIONS = "examples/demo-company-layer/translations";

/**
 * The CHANGELOG lint (#383): every release section above `[UPGRADE_NOTES_SINCE]`, and the
 * Unreleased section once it has entries, starts with valid upgrade notes. With
 * `demoCompanyChanged` (the demo company differs from the last release's, #420) the "Manual steps"
 * of the next release must name the public demo: it refuses to start until it is reseeded. The
 * next release's section is the one of `pendingVersion`, a version without its tag yet (the
 * release commit, whose Unreleased is empty), else Unreleased. Answers the problems.
 */
export function changelogProblems(
  changelog,
  { demoCompanyChanged = false, pendingVersion = null } = {},
) {
  const problems = [];
  const sections = changelogSections(changelog);
  const pending = `[${pendingVersion}]`;
  const next = sections.some(({ title }) => title === pending) ? pending : "Unreleased";
  for (const section of sections) {
    if (section.title === `[${UPGRADE_NOTES_SINCE}]`) break;
    if (section.title === "Unreleased" && section.notes === "") continue;
    try {
      const notes = upgradeNotesOf(section.notes);
      if (notes === null)
        problems.push(`${section.title} does not start with ### ${UPGRADE_NOTES_HEADING}`);
      else if (
        section.title === next &&
        demoCompanyChanged &&
        !/public demo/i.test(notes.manualSteps)
      )
        problems.push(
          `${next}: the demo company changed, so "Manual steps" must name the public demo (docs/operate/public-demo.md#upgrades)`,
        );
    } catch (error) {
      problems.push(`${section.title}: ${error.message}`);
    }
  }
  return problems;
}

/**
 * The tag of the last release, seen from `cwd`'s root package.json: of that version, or while it has none (a
 * release commit) of the highest stable one below it. By its number and never by the history: a release is
 * tagged on its pull request's commit, which the squash merge leaves outside `main` (#818).
 */
function lastReleaseTag(git, cwd) {
  const { version } = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
  const numbers = (text) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(text)?.slice(1).map(Number) ?? [];
  const above = (a, b) => {
    const at = a.findIndex((part, index) => part !== b[index]);
    return at === -1 ? 0 : a[at] - b[at];
  };
  return git("tag", "--list", "v*")
    .split("\n")
    .filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag) && above(numbers(tag), numbers(version)) <= 0)
    .sort((a, b) => above(numbers(b), numbers(a)))[0];
}

/**
 * Whether what a public demo loads of the demo company changed since the last release; `null` when the
 * checkout holds no tag of one (a shallow CI checkout).
 */
export function demoCompanyChangedSinceLastTag(cwd = ROOT) {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const tag = lastReleaseTag(git, cwd);
  if (tag === undefined) return null;
  const changed = (...paths) =>
    git("diff", "--name-only", tag, "HEAD", "--", ...paths).trim() !== "";
  if (changed(...DEMO_COMPANY_PATHS, ...NOT_LOADED, `:(exclude)${DEMO_TRANSLATIONS}`)) return true;
  // The texts of another language matter only where that release could load them: before it nobody holds them.
  const offered = git("ls-tree", "--name-only", tag, `${DEMO_TRANSLATIONS}/`)
    .split("\n")
    .filter((folder) => folder !== "")
    .filter((folder) => JSON.parse(git("show", `${tag}:${folder}/todo.json`)).length === 0);
  return (
    offered.length > 0 && changed(...offered, `:(exclude,glob)${DEMO_TRANSLATIONS}/*/import/**`)
  );
}

/** The version of `cwd`'s root package.json while it has no `v*` tag (a release commit), else `null`. */
export function untaggedVersion(cwd = ROOT) {
  const { version } = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
  const tag = execFileSync("git", ["tag", "--list", `v${version}`], { cwd, encoding: "utf8" });
  return tag.trim() === "" ? version : null;
}

/**
 * The CI jobs a release needs green on its exact commit. The Kubernetes job (deploy/kubernetes,
 * ADR-0001) runs its smoke test on every run that is not a pull request (scripts/ci-scope.mjs),
 * so on `main`, and in a run started by hand, its success is a real run, never a skipped step. The same
 * holds for the VS Code extension's smoke test: the release publishes the .vsix on the Marketplace, where a
 * version is never replaced (ADR-0047).
 */
export const REQUIRED_CI = [
  "Lint, typecheck, test, licenses",
  "Server tests",
  "Docker image and compose smoke test",
  "E2E (Playwright against compose)",
  "Kubernetes manifests and kind smoke test",
  "VS Code extension smoke test",
];

/** The jobs of the Images run on the same commit: the scan, and the image started on arm64. */
export const REQUIRED_IMAGES = [
  "Rebuild the image and scan it with Trivy",
  "Start the image on arm64 and smoke-test compose.yaml",
];

/**
 * The images of a release in the order in which they get their tags: the server's last, because installs
 * follow its tag. `suffix` follows the repository's name; `file` starts the names of the OCI archive
 * (`release/<file>.oci.tar`) and of the assets about the image; `digest` is the asset with its index digest.
 */
export const RELEASE_IMAGES = [
  {
    id: "knowledge",
    suffix: "-knowledge",
    file: "c4visual-knowledge-image",
    digest: "KNOWLEDGE-IMAGE-DIGEST",
  },
  { id: "server", suffix: "", file: "c4visual-image", digest: "IMAGE-DIGEST" },
];

/** The entry of `RELEASE_IMAGES` with this id. */
export function releaseImage(id) {
  const image = RELEASE_IMAGES.find((entry) => entry.id === id);
  if (!image) throw new Error(`Unknown release image: ${id}`);
  return image;
}

/** The index digest of an image, as the build recorded it among the assets. */
export function imageDigest(assets, id) {
  const digest = readFileSync(join(assets, releaseImage(id).digest), "utf8").trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(digest)) throw new Error("Invalid image index digest");
  return digest;
}

/** Validate inputs before a workflow can obtain write permissions. A manual run is always dry. */
export function releaseMetadata({ version, ref, event, sha, changelog, repository }) {
  const imagePath =
    /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/i;
  if (!imagePath.test(repository ?? "")) throw new Error("Invalid image repository");
  const normalizedRepository = repository.toLowerCase();
  if (!SEMVER.test(version) || !/^[a-f0-9]{40}$/.test(sha))
    throw new Error("Invalid canonical version or full commit SHA");
  const publish = event === "push" && ref.startsWith("refs/tags/v");
  if (event !== "workflow_dispatch" && !publish)
    throw new Error("Only a v tag or a manual dry run is a release input");
  if (publish && (version === "0.0.0" || ref !== `refs/tags/v${version}`))
    throw new Error("The tag must match the non-placeholder root package version");
  const title = version === "0.0.0" ? "Unreleased" : `[${version}]`;
  const headings = [...changelog.matchAll(/^## (.+)$/gm)];
  const entry = headings.find((match) => match[1] === title || match[1].startsWith(`${title} - `));
  if (!entry) throw new Error(`CHANGELOG.md has no ${title} section`);
  const next = headings.find((match) => match.index > entry.index);
  const notes = changelog
    .slice(entry.index + entry[0].length, next?.index ?? changelog.length)
    .split("<!--")[0]
    .trim();
  if (!notes) throw new Error("Release notes must not be empty");
  // The notes become the GitHub release body byte for byte: every entry sits under one of the
  // headings CHANGELOG.md names, never before the first one.
  if (!notes.startsWith("### "))
    throw new Error(`Release notes must start with one of: ${NOTE_HEADINGS.join(", ")}`);
  // The upgrade notes, when there, come first and are checked field by field (#383).
  const upgradeNotes = upgradeNotesOf(notes);
  for (const [index, [, heading]] of [...notes.matchAll(/^### (.*)$/gm)].entries())
    if (!NOTE_HEADINGS.includes(heading) && !(index === 0 && upgradeNotes !== null))
      throw new Error(
        `Unknown release-notes heading "${heading}"; use ${NOTE_HEADINGS.join(", ")}`,
      );
  const imageTag = version.replace("+", "_");
  if (imageTag.length > 128) throw new Error("Canonical version exceeds the image tag limit");
  const prerelease = version.split("+")[0].includes("-");
  const images = RELEASE_IMAGES.map(({ id, suffix }) => ({
    id,
    reference: `ghcr.io/${normalizedRepository}${suffix}:${imageTag}`,
  }));
  return {
    version,
    imageTag,
    repository: normalizedRepository,
    imageReference: images.at(-1).reference,
    images,
    prerelease,
    sha,
    ref,
    publish,
    notes: `${notes}\n`,
    upgradeNotes,
  };
}

/** Exact commit, actual jobs, all expected gates. An empty check list is never green. */
export function assertReleaseGates(sha, ci, image) {
  for (const [name, run] of [
    ["CI", ci],
    ["Images", image],
  ]) {
    if (!run || run.head_sha !== sha || run.status !== "completed" || run.conclusion !== "success")
      throw new Error(`${name} must be green on the exact release commit`);
  }
  for (const [workflow, run, required] of [
    ["CI", ci, REQUIRED_CI],
    ["Images", image, REQUIRED_IMAGES],
  ])
    for (const name of required) {
      const matching = run.jobs.filter((job) => job.name === name);
      if (matching.length !== 1 || matching[0].conclusion !== "success")
        throw new Error(`Missing or unsuccessful ${workflow} gate: ${name}`);
    }
}

/** Follow annotated tags without accepting a moved or non-commit target. */
export function assertTagCommit(sha, object, readTag) {
  for (let depth = 0; object.type === "tag" && depth < 10; depth++)
    object = readTag(object.sha).object;
  if (object.type !== "commit" || object.sha !== sha)
    throw new Error("The remote release tag no longer names the reviewed commit");
}

/**
 * What the image tag `latest` does for a release: `move` to a version above the one it names, `stay` when
 * it names this one already (a re-run). `images` is what `docker buildx imagetools inspect --format
 * '{{json .Image}}'` prints of `latest`: a configuration per platform, with the version in its labels. A
 * lower version is refused: an install that follows the tag would get a build older than its database.
 */
export function latestStep(version, images) {
  const named = [
    ...new Set(
      Object.values(images ?? {}).map(
        (image) => image?.config?.Labels?.["org.opencontainers.image.version"],
      ),
    ),
  ];
  const numbers = (text) =>
    /^(\d+)\.(\d+)\.(\d+)$/
      .exec(text ?? "")
      ?.slice(1)
      .map(Number);
  const [next, current] = [numbers(version), numbers(named[0])];
  if (named.length !== 1 || !next || !current)
    throw new Error("The version that the image tag latest names is unknown; it was not moved");
  const at = next.findIndex((part, index) => part !== current[index]);
  if (at === -1) return "stay";
  if (next[at] > current[at]) return "move";
  throw new Error(`The image tag latest names ${named[0]}, above ${version}; it was not moved`);
}

/** Hash every published input, including notes; the checksum manifest cannot hash itself. */
export function checksums(dir) {
  const lines = readdirSync(dir)
    .filter((name) => name !== "SHA256SUMS")
    .sort()
    .map((name) => {
      if (basename(name) !== name) throw new Error("An asset name must be one file name");
      return `${createHash("sha256")
        .update(readFileSync(join(dir, name)))
        .digest("hex")}  ${name}`;
    });
  return `${lines.join("\n")}\n`;
}

function api(path) {
  return JSON.parse(
    execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }),
  );
}
/**
 * The finished green run of `workflow` on exactly `sha`, of the runs GitHub lists: for CI one started by hand (a
 * release's, on its pull request's commit) or the one `main` got from a merge, whatever the branch is.
 * A run that is still going is passed over, never waited for.
 */
export const acceptedRun = (runs, workflow, sha) =>
  runs.find(
    (run) =>
      run.head_sha === sha &&
      run.status === "completed" &&
      run.conclusion === "success" &&
      (workflow === "images.yml" || run.event === "push" || run.event === "workflow_dispatch"),
  );

function successfulRun(repo, workflow, sha) {
  const runs = api(
    `repos/${repo}/actions/workflows/${workflow}/runs?head_sha=${sha}&per_page=100`,
  ).workflow_runs;
  const run = acceptedRun(runs, workflow, sha);
  if (!run) return null;
  return { ...run, jobs: api(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`).jobs };
}

/**
 * The last check before the first write: no GitHub release, also no draft, and no version tag of any image but one
 * that names the digest this run built, which an earlier attempt of it left there. Answers what it found.
 */
export async function requireFreeTargets(metadata, assets, repo, actor, token, fetcher = fetch) {
  await requireNoGitHubRelease(repo, metadata.ref.slice("refs/tags/".length), token, fetcher, {
    includeDrafts: true,
  });
  const found = [];
  for (const { id } of metadata.images) {
    const image = {
      repo: `${repo}${releaseImage(id).suffix}`,
      imageTag: metadata.imageTag,
      digest: imageDigest(assets, id),
    };
    const state = await requireFreeRegistryVersion(image, actor, token, fetcher);
    found.push(
      state === "same"
        ? `${image.repo}:${image.imageTag} names this run's image already; it is written again unchanged.`
        : `${image.repo}:${image.imageTag} does not exist yet.`,
    );
  }
  return found;
}

async function main(args) {
  const command = args[0];
  const out = resolve(ROOT, "release");
  const assets = join(out, "assets");
  if (command === "prepare") {
    const [ref, event, sha, repository] = args.slice(1);
    const version = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
    const metadata = releaseMetadata({
      version,
      ref,
      event,
      sha,
      repository,
      changelog: readFileSync(join(ROOT, "CHANGELOG.md"), "utf8"),
    });
    mkdirSync(assets, { recursive: true });
    writeFileSync(join(out, "metadata.json"), `${JSON.stringify(metadata, null, 2)}\n`);
    writeFileSync(join(assets, "RELEASE-NOTES.md"), metadata.notes);
    console.log(
      [
        `version=${metadata.version}`,
        `sha=${metadata.sha}`,
        `publish=${metadata.publish}`,
        // `knowledgeReference`, `serverReference`
        ...metadata.images.map(({ id, reference }) => `${id}Reference=${reference}`),
      ].join("\n"),
    );
  } else if (command === "preflight") {
    const metadata = JSON.parse(readFileSync(join(out, "metadata.json"), "utf8"));
    if (!metadata.publish) throw new Error("Preflight is only for a tag publication");
    const repo = args[1];
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo ?? ""))
      throw new Error("Invalid repository");
    const object = api(
      `repos/${repo}/git/ref/tags/${encodeURIComponent(metadata.ref.slice("refs/tags/".length))}`,
    ).object;
    assertTagCommit(metadata.sha, object, (tag) => api(`repos/${repo}/git/tags/${tag}`));
    const ci = successfulRun(repo, "ci.yml", metadata.sha);
    const image = successfulRun(repo, "images.yml", metadata.sha);
    assertReleaseGates(metadata.sha, ci, image);
    // The tag and CI lookups above established access to this exact private repository.
    // biome-ignore lint/suspicious/noUndeclaredEnvVars: root CI script, not a turbo task
    const token = process.env.GH_TOKEN;
    await requireNoGitHubRelease(repo, metadata.ref.slice("refs/tags/".length), token);
    writeFileSync(join(out, "gate-evidence.json"), `${JSON.stringify({ ci, image }, null, 2)}\n`);
  } else if (command === "publication-preflight") {
    const metadata = JSON.parse(readFileSync(join(out, "metadata.json"), "utf8"));
    if (!metadata.publish)
      throw new Error("Manual rehearsals cannot request registry authorization");
    const [repo, actor] = args.slice(1);
    // biome-ignore lint/suspicious/noUndeclaredEnvVars: root CI script, not a turbo task
    const token = process.env.GH_TOKEN;
    for (const line of await requireFreeTargets(metadata, assets, repo, actor, token))
      console.log(line);
    console.log("No release or other image is replaced.");
  } else if (command === "first-latest") {
    const [repo, version, actor] = args.slice(1);
    // biome-ignore lint/suspicious/noUndeclaredEnvVars: root CI script, not a turbo task
    await requireFirstStableVersion({ repo, version }, actor, process.env.GH_TOKEN);
    console.log(`${repo} has no tag latest, and ${version} is its first stable version.`);
  } else if (command === "assets") {
    const { version } = JSON.parse(readFileSync(join(out, "metadata.json"), "utf8"));
    const vsix = `c4visual-vscode-${version}.vsix`;
    for (const [from, name] of [
      ["apps/cli/dist/c4visual.mjs", "c4visual.mjs"],
      ["apps/cli/dist/THIRD-PARTY-NOTICES.txt", "c4visual-cli-NOTICES.txt"],
      ["apps/cli/dist/c4visual-cli.cdx.json", "c4visual-cli.cdx.json"],
      [`apps/vscode/dist/${vsix}`, vsix],
      ["apps/vscode/dist/c4visual-vscode.cdx.json", "c4visual-vscode.cdx.json"],
      ...RELEASE_IMAGES.map(({ file }) => [`release/${file}-NOTICES.txt`, `${file}-NOTICES.txt`]),
      ["LICENSE", "LICENSE.txt"],
      ["release/metadata.json", "BUILD-METADATA.json"],
    ])
      copyFileSync(join(ROOT, from), join(assets, name));
    // Here and not above: the publishing job runs this file without installing any package.
    const { skillsArchive, skillsArchiveName } = await import("./skills-archive.mjs");
    writeFileSync(join(assets, skillsArchiveName(version)), skillsArchive());
    writeFileSync(join(assets, "SHA256SUMS"), checksums(assets));
  } else
    throw new Error(
      "Use prepare <ref> <event> <full-sha> <owner/repo>, preflight <owner/repo>, publication-preflight <owner/repo> <actor> or first-latest <image> <version> <actor> (tag only), or assets",
    );
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
