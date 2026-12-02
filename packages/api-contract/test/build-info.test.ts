import { BuildInfo, HealthResponse } from "@c4visual/api-contract";
import { expect, test } from "vitest";

const build = {
  version: "0.0.0-dev+1234567890ab",
  commit: "1234567890abcdef1234567890abcdef12345678",
};

test("build identity permits only version and full commit, with explicit unknown commits", () => {
  expect(BuildInfo.parse(build)).toEqual(build);
  expect(BuildInfo.parse({ ...build, commit: null }).commit).toBeNull();
  for (const invalid of [
    { ...build, commit: "1234567" },
    { ...build, version: "" },
    { ...build, hostname: "private-host" },
  ]) {
    expect(BuildInfo.safeParse(invalid).success).toBe(false);
  }
});

test("successful public health must identify the build", () => {
  expect(HealthResponse.parse({ status: "ok", ...build })).toEqual({ status: "ok", ...build });
  expect(HealthResponse.safeParse({ status: "ok" }).success).toBe(false);
});
