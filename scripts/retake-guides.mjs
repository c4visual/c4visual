// The guides' and the README's screenshots (docs/img/) are Linux files, compared pixel for pixel by
// the CI job `e2e`. `pnpm e2e --retake-guides` takes them again on any machine with Docker, so an
// intended change of the look needs no failed CI run first: scripts/e2e.mjs starts its `--demo`
// stack, and this module runs the Playwright project `guides` in Playwright's own Linux image
// (Ubuntu 26.04 as on GitHub's `ubuntu-latest`, the browsers of apps/web's Playwright version,
// amd64 as in CI) with the one font of the hosted runner it lacks. Only an image that differs is replaced (`--update-snapshots=changed`, the
// comparison CI makes).
//
// The image runs in a container of its own that shares the server's network namespace: the stack's
// addresses are 127.0.0.1 inside it too, with the published port forwarded to the server's. It gets
// a copy of the checkout and its own `pnpm install` (this machine's node_modules may be
// Windows'), and is removed at the end. The Playwright image (about 2.5 GB) stays for the next run.

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT, run } from "./compose-stack.mjs";

/** Playwright's image for this version: the browsers have to be the version's own. */
export function playwrightImage(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Not a Playwright release: ${version}`);
  return `mcr.microsoft.com/playwright:v${version}-resolute`;
}

/** The pnpm that package.json's `packageManager` names, as npx runs it. */
export function pnpmPackage(packageManager) {
  const match = /^(pnpm@\d+\.\d+\.\d+)(?:\+.+)?$/.exec(packageManager ?? "");
  if (!match) throw new Error(`No pnpm version in packageManager: ${packageManager}`);
  return match[1];
}

/**
 * A script for `node -e` that forwards the stack's public port inside the network namespace to the
 * port the server listens on there (compose.yaml).
 */
export const forwarder = (port, serverPort = 3000) =>
  `require("node:net").createServer((a)=>{const b=require("node:net").connect(${serverPort},"127.0.0.1");` +
  `a.on("error",()=>b.destroy());b.on("error",()=>a.destroy());a.pipe(b).pipe(a)}).listen(${port},"127.0.0.1")`;

/**
 * The hosted runner's fallback font, which the Playwright image does not have: signs IBM Plex
 * lacks (the file tree's triangles) are drawn with it, and a wider one shifts the text beside them.
 */
export const FALLBACK_FONT = "fonts-dejavu-core";

/** The arguments of `playwright test` in the container; `extra` narrows the run (`--grep`). */
export const playwrightArgs = (extra = []) => [
  "test",
  "--project",
  "guides",
  "--update-snapshots=changed",
  ...extra,
];

/** This checkout's files as a tar: the tracked ones and new ones git does not ignore. */
async function checkoutTar() {
  const listed = await run("git", [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--deduplicate",
  ]);
  const files = listed.stdout
    .toString("utf8")
    .split("\0")
    .filter((file) => file !== "" && existsSync(path.join(ROOT, file)));
  const tar = await run("tar", ["-cf", "-", "--null", "-T", "-"], {
    input: files.map((file) => `${file}\0`).join(""),
    env: process.env,
  });
  return tar.stdout;
}

/**
 * Runs the project `guides` against `stack` (started with `--demo`) and writes the images that
 * changed into docs/img/. `env` are the suite's variables (`C4V_E2E_*`). When a test fails, for
 * another reason than a changed picture, nothing is written and the error is thrown.
 */
export async function retakeGuides({ stack, env, extra = [] }) {
  const { version } = createRequire(path.join(ROOT, "apps/web/package.json"))(
    "@playwright/test/package.json",
  );
  const { packageManager } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const container = `${stack.project}-playwright`;
  const server = (await stack.compose(["ps", "--quiet", "c4visual"])).stdout.toString().trim();
  const remove = () => run("docker", ["rm", "--force", container]).catch(() => undefined);
  const exec = (args, options) => run("docker", ["exec", ...args], options);
  await remove();
  try {
    console.log(`Starting ${playwrightImage(version)} ...`);
    await run(
      "docker",
      [
        "run",
        "--detach",
        "--init",
        "--platform",
        "linux/amd64",
        "--name",
        container,
        "--network",
        `container:${server}`,
        "--workdir",
        "/work",
        playwrightImage(version),
        "sleep",
        "infinity",
      ],
      { echo: true },
    );
    await exec(["--interactive", container, "tar", "-xf", "-"], { input: await checkoutTar() });
    await exec(["--detach", container, "node", "-e", forwarder(stack.port)]);
    console.log("Installing the suite's packages in the container ...");
    await exec([
      container,
      "sh",
      "-ec",
      `apt-get update -qq && apt-get install -y -qq --no-install-recommends ${FALLBACK_FONT}`,
    ]);
    await exec([
      container,
      "npx",
      "--yes",
      pnpmPackage(packageManager),
      "install",
      "--frozen-lockfile",
      "--filter",
      "@c4visual/web...",
    ]);
    // `CI` makes the suite compare screenshots at all (playwright.config.ts).
    const variables = Object.entries({ ...env, CI: "1" }).flatMap(([name, value]) => [
      "--env",
      `${name}=${value}`,
    ]);
    await exec(
      [
        ...variables,
        "--workdir",
        "/work/apps/web",
        container,
        "node_modules/.bin/playwright",
        ...playwrightArgs(extra),
      ],
      { inherit: true },
    );
    await run("docker", ["cp", `${container}:/work/docs/img/.`, path.join(ROOT, "docs", "img")]);
  } finally {
    await remove();
  }
  const changed = await run("git", ["status", "--short", "--", "docs/img"]);
  console.log(changed.stdout.toString("utf8").trimEnd() || "No picture in docs/img/ changed.");
}
