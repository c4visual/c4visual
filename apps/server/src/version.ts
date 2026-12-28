import {
  type BuildInfo,
  readBuildInfo as readBuild,
  buildInfoProblems as stampProblems,
} from "@c4visual/api-contract";
import packageJson from "../../../package.json" with { type: "json" };

/**
 * What is wrong with the image's build stamps, in `loadConfig`'s form (`NAME: problem`), empty
 * when nothing is. `loadConfig` reports them with every other configuration problem.
 */
export function buildInfoProblems(
  env: Readonly<Record<string, string | undefined>>,
  canonicalVersion = packageJson.version,
): string[] {
  return stampProblems(env, canonicalVersion);
}

/** Root package version is canonical; image stamps identify that build, never another release. */
export function readBuildInfo(
  env: Readonly<Record<string, string | undefined>>,
  canonicalVersion = packageJson.version,
): BuildInfo {
  return readBuild(env, canonicalVersion);
}

let current: BuildInfo | undefined;

/**
 * The running build, read from the environment once on first use, so health, sessions, startup
 * logging and MCP describe the same build. Never at import: `main.ts` imports the app
 * before `loadConfig` runs, which refuses bad stamps with the formatted configuration report.
 */
export function buildInfo(): BuildInfo {
  current ??= readBuildInfo(process.env);
  return current;
}
