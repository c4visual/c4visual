// scripts/dbt-parse.mjs: the container of `dbt parse` and the fixture it reads.
// The parse itself runs in CI's job `docker` (scripts/ci.test.mjs pins the step); these checks
// need no Docker.

import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  createArgs,
  DEFAULTS,
  FIXTURE,
  IMAGE_DIR,
  parseArgs,
  TELEMETRY_OFF,
  WARN_ERROR_OPTIONS,
} from "./dbt-parse.mjs";

const path = (file) => new URL(`../${file}`, import.meta.url);

test("the parse runs without network, telemetry off, deprecations as errors", () => {
  expect(TELEMETRY_OFF).toEqual(["DO_NOT_TRACK=1", "DBT_SEND_ANONYMOUS_USAGE_STATS=false"]);
  expect(JSON.parse(WARN_ERROR_OPTIONS)).toEqual({ error: ["Deprecations"] });
  expect(createArgs("c4visual-dbt:test")).toEqual([
    "create",
    "--network",
    "none",
    "--env",
    "DO_NOT_TRACK=1",
    "--env",
    "DBT_SEND_ANONYMOUS_USAGE_STATS=false",
    "c4visual-dbt:test",
    "parse",
    "--project-dir",
    "/fixture",
    "--profiles-dir",
    "/fixture",
    "--warn-error-options",
    '{"error": ["Deprecations"]}',
  ]);
});

test("it reads the image folder and the fixture project of packages/context-pack", () => {
  expect(existsSync(path(`${IMAGE_DIR}/Dockerfile`))).toBe(true);
  for (const file of ["dbt_project.yml", "profiles.yml", "models/_c4visual.yml"]) {
    expect(existsSync(path(`${FIXTURE}/${file}`)), file).toBe(true);
  }
  // The project's own switch, beside the two variables (ADR-0016, as for the IBM Plex packages).
  expect(readFileSync(path(`${FIXTURE}/dbt_project.yml`), "utf8")).toMatch(
    /^flags:\n {2}send_anonymous_usage_stats: false$/m,
  );
});

test("options: the image tag and --keep-image", () => {
  expect(parseArgs([])).toEqual(DEFAULTS);
  expect(DEFAULTS).toEqual({ image: "c4visual-dbt:local", keepImage: false });
  expect(parseArgs(["--image", "c4visual-dbt:story", "--keep-image"])).toEqual({
    image: "c4visual-dbt:story",
    keepImage: true,
  });
  expect(() => parseArgs(["--image"])).toThrow(/usage: pnpm dbt-parse/);
  expect(() => parseArgs(["--keep"])).toThrow(/unknown argument --keep/);
});
