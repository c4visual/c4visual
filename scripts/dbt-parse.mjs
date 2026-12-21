// `dbt parse` on the dbt export's fixture project, run by CI's job `docker` and
// locally:
//
//   pnpm dbt-parse [--image <tag>] [--keep-image]
//
// Builds the CI-only dbt image (ci-images/dbt: dbt Labs' dbt-core image by digest plus the pinned
// adapter, ADR-0016's updates of 2026-11-29 and 2026-11-30), copies
// packages/context-pack/test/dbt-fixture into a container of it and runs `dbt parse` there with
// deprecations as errors, usage reporting off and no network at all: parsing needs a profile and
// an adapter, never a connection. The container is removed, and so is the image unless
// --keep-image (the daemon's build cache keeps its layers). The exit code is dbt's.
// `docker cp` rather than a bind mount: CI's runner and its Docker daemon are separate containers
// (.github/runner/compose.yaml), so a path of the runner is no path of the daemon. Needs Docker
// and Node 24+; no shell, so it runs on Windows too.

import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The image's Dockerfile folder and the fixture project, relative to the repository root. */
export const IMAGE_DIR = "ci-images/dbt";
export const FIXTURE = "packages/context-pack/test/dbt-fixture";
export const DEFAULTS = { image: "c4visual-dbt:local", keepImage: false };

/** Every deprecation fails the parse (dbt-core 1.12's name for the group). */
export const WARN_ERROR_OPTIONS = '{"error": ["Deprecations"]}';
/** dbt's usage reporting, off by both switches (the fixture's dbt_project.yml sets the flag). */
export const TELEMETRY_OFF = ["DO_NOT_TRACK=1", "DBT_SEND_ANONYMOUS_USAGE_STATS=false"];
/** Where the fixture lands in the container. */
const PROJECT = "/fixture";

export function parseArgs(argv) {
  const options = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--image" && argv[i + 1]) options.image = argv[++i];
    else if (arg === "--keep-image") options.keepImage = true;
    else
      throw new Error(
        `unknown argument ${arg}; usage: pnpm dbt-parse [--image <tag>] [--keep-image]`,
      );
  }
  return options;
}

/** `docker create` of the parse: no network, telemetry off, the project and profile in /fixture. */
export function createArgs(image) {
  return [
    "create",
    "--network",
    "none",
    ...TELEMETRY_OFF.flatMap((variable) => ["--env", variable]),
    image,
    "parse",
    "--project-dir",
    PROJECT,
    "--profiles-dir",
    PROJECT,
    "--warn-error-options",
    WARN_ERROR_OPTIONS,
  ];
}

function docker(args, stdio = "inherit") {
  console.log(`$ docker ${args.join(" ")}`);
  return execFileSync("docker", args, { cwd: ROOT, encoding: "utf8", stdio });
}

function main(options) {
  docker(["build", "--tag", options.image, IMAGE_DIR]);
  let container;
  try {
    container = docker(createArgs(options.image), ["ignore", "pipe", "inherit"]).trim();
    // The trailing "/." copies the folder's contents into /fixture, which docker cp creates.
    docker(["cp", `${path.join(ROOT, FIXTURE)}/.`, `${container}:${PROJECT}`]);
    const result = spawnSync("docker", ["start", "--attach", container], { stdio: "inherit" });
    if (result.error) throw result.error;
    return result.status ?? 1;
  } finally {
    if (container) docker(["rm", "--force", container], ["ignore", "ignore", "inherit"]);
    if (!options.keepImage) docker(["image", "rm", "--force", options.image], "ignore");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(parseArgs(process.argv.slice(2)));
}
