import type { BuildInfo } from "@c4visual/api-contract";
import packageJson from "../../../package.json" with { type: "json" };

/**
 * What is wrong with the image's build stamps, in `loadConfig`'s form (`NAME: problem`), empty
 * when nothing is. `loadConfig` reports them with every other configuration problem.
 */
export function buildInfoProblems(
  env: Readonly<Record<string, string | undefined>>,
  canonicalVersion = packageJson.version,
): string[] {
  const problems: string[] = [];
  const stamp = env.C4V_VERSION?.replace(/^v/, "");
  if (
    stamp !== undefined &&
    /^\d+\.\d+\.\d+(?:[-+].*)?$/.test(stamp) &&
    stamp !== canonicalVersion
  ) {
    problems.push(
      `C4V_VERSION: must match the root package.json version ${canonicalVersion} (or be dev)`,
    );
  }
  const commit = env.C4V_COMMIT || null;
  if (commit !== null && !/^[0-9a-f]{40}$/.test(commit)) {
    problems.push("C4V_COMMIT: must be the full 40-character lowercase git commit");
  }
  return problems;
}

/** Root package version is canonical; image stamps identify that build, never another release. */
export function readBuildInfo(
  env: Readonly<Record<string, string | undefined>>,
  canonicalVersion = packageJson.version,
): BuildInfo {
  const [problem] = buildInfoProblems(env, canonicalVersion);
  if (problem !== undefined) throw new Error(problem);
  const stamp = env.C4V_VERSION?.replace(/^v/, "");
  const commit = env.C4V_COMMIT || null;
  const release = stamp === canonicalVersion && canonicalVersion !== "0.0.0";
  const [identity = canonicalVersion, metadata] = canonicalVersion.split("+");
  const development = `${identity}${identity.includes("-") ? ".dev" : "-dev"}`;
  const build = [metadata, commit?.slice(0, 12) ?? "unknown"].filter(Boolean).join(".");
  return {
    version: release ? canonicalVersion : `${development}+${build}`,
    commit,
  };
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
