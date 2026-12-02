import { expect, test, vi } from "vitest";
import packageJson from "../../../package.json" with { type: "json" };
import { readBuildInfo } from "../src/version.ts";

const COMMIT = "1234567890abcdef1234567890abcdef12345678";

test("an untagged build names the canonical version and exact stamped commit", () => {
  expect(readBuildInfo({ C4V_VERSION: "demo", C4V_COMMIT: COMMIT })).toEqual({
    version: `${packageJson.version}-dev+1234567890ab`,
    commit: COMMIT,
  });
});

test("an unstamped development checkout is explicit about its unknown commit", () => {
  expect(readBuildInfo({})).toEqual({
    version: `${packageJson.version}-dev+unknown`,
    commit: null,
  });
  expect(() => readBuildInfo({ C4V_COMMIT: "not-a-commit" })).toThrow(/C4V_COMMIT/);
});

test("a release uses the canonical SemVer and rejects a conflicting image stamp", () => {
  expect(readBuildInfo({ C4V_VERSION: "v1.2.3", C4V_COMMIT: COMMIT }, "1.2.3")).toEqual({
    version: "1.2.3",
    commit: COMMIT,
  });
  expect(() => readBuildInfo({ C4V_VERSION: "1.2.4" }, "1.2.3")).toThrow(/C4V_VERSION/);
});

test("development versions keep canonical build metadata within one valid SemVer suffix", () => {
  expect(readBuildInfo({}, "1.2.3+build.1")).toEqual({
    version: "1.2.3-dev+build.1.unknown",
    commit: null,
  });
  expect(readBuildInfo({ C4V_COMMIT: COMMIT }, "1.2.3-rc.1+build.1")).toEqual({
    version: "1.2.3-rc.1.dev+build.1.1234567890ab",
    commit: COMMIT,
  });
  expect(
    readBuildInfo({ C4V_VERSION: "v1.2.3+build.1", C4V_COMMIT: COMMIT }, "1.2.3+build.1"),
  ).toEqual({ version: "1.2.3+build.1", commit: COMMIT });
});

test("a conflicting stamp never throws while the app is imported, only when the build is read", async () => {
  // main.ts imports the app before loadConfig runs; loadConfig reports the stamp instead. Fresh
  // imports of version.ts and a route that reads the build, not of the whole app: that took longer
  // than the timeout beside other jobs (a slow test does less work).
  vi.stubEnv("C4V_VERSION", "99.0.0");
  vi.resetModules();
  try {
    const { buildInfo, buildInfoProblems } = await import("../src/version.ts");
    await expect(import("../src/routes/health.ts")).resolves.toBeDefined();
    expect(buildInfoProblems(process.env)).toEqual([
      `C4V_VERSION: must match the root package.json version ${packageJson.version} (or be dev)`,
    ]);
    expect(() => buildInfo()).toThrow(/^C4V_VERSION: /);
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
