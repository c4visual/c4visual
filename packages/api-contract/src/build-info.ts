import { BuildInfo } from "./auth";

// Which build runs, from the version of the root package.json and the image's stamps. The server and the
// knowledge container (ADR-0053) work it out the same way, because they compare the result.

type Environment = Readonly<Record<string, string | undefined>>;

/**
 * What is wrong with the image's build stamps (`NAME: problem`), empty when nothing is.
 * `canonicalVersion` is the version of the root package.json.
 */
export function buildInfoProblems(env: Environment, canonicalVersion: string): string[] {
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
export function readBuildInfo(env: Environment, canonicalVersion: string): BuildInfo {
  const [problem] = buildInfoProblems(env, canonicalVersion);
  if (problem !== undefined) throw new Error(problem);
  const stamp = env.C4V_VERSION?.replace(/^v/, "");
  const commit = env.C4V_COMMIT || null;
  const release = stamp === canonicalVersion && canonicalVersion !== "0.0.0";
  const [identity = canonicalVersion, metadata] = canonicalVersion.split("+");
  const development = `${identity}${identity.includes("-") ? ".dev" : "-dev"}`;
  const build = [metadata, commit?.slice(0, 12) ?? "unknown"].filter(Boolean).join(".");
  return BuildInfo.parse({
    version: release ? canonicalVersion : `${development}+${build}`,
    commit,
  });
}
