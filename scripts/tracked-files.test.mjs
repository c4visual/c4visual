// Nothing that a tool leaves behind is in the repository (#1048): the reports of a test run hold the paths of the computer they were made on, and so the name of a person.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const git = (...args) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 2 ** 26 });

/** Folders that only tools write. */
const REPORTS =
  /(?:^|\/)(?:\.vitest|test-results|playwright-report|coverage|\.turbo|node_modules)\//;
/** A home folder as a value begins with it, also with `\` written twice and in a `file:` address; not the path of a web address. */
const HOME =
  /(?:["'\s(=]|file:\/{2,3})(?:[A-Za-z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)|\/(?:Users|home)\/)[^"'\s/\\]/;

test("a report of a test run is ignored by git, in every package", () => {
  const reports = [
    "apps/server/.vitest/json/output.json",
    "packages/model/.vitest/a.json",
    ".vitest/b",
  ];
  expect(
    git("check-ignore", "--no-index", ...reports)
      .trim()
      .split("\n"),
  ).toEqual(reports);
});

test("no report is tracked, and no tracked JSON file has the path of a home folder", () => {
  const files = git("ls-files", "-z").split("\0").filter(Boolean);
  expect(files.length).toBeGreaterThan(3000);
  expect(files.filter((file) => REPORTS.test(file))).toEqual([]);
  const json = files.filter((file) => file.endsWith(".json") && existsSync(`${ROOT}/${file}`));
  expect(json.length).toBeGreaterThan(100);
  expect(json.filter((file) => HOME.test(readFileSync(`${ROOT}/${file}`, "utf8")))).toEqual([]);
});

test("what such a path looks like", () => {
  const has = (value) => HOME.test(JSON.stringify({ name: value }));
  for (const path of [
    "C:\\Users\\Anna\\x",
    "c:/Users/Anna/x",
    "/home/anna/x",
    "/Users/anna/x",
    "file:///C:/Users/Anna/x",
    "at x (/home/anna/a.ts:1:1)",
  ])
    expect(has(path), path).toBe(true);
  for (const other of [
    "https://example.com/home/page",
    "https://example.com/Users/list",
    "/app/home/x",
    "Users",
    "/home/",
  ])
    expect(has(other), other).toBe(false);
});
