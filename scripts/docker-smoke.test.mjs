// The options of scripts/docker-smoke.mjs (`pnpm docker-smoke`), the order of its restore and its
// bundle header reader. The run itself needs Docker: CI job `docker` does it.

import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  backupBundleArgs,
  backupHelperArgs,
  bundleRefs,
  DEMO_FOLDERS,
  demoChecksums,
  POSTGRES_READY,
  parseArgs,
  parseChecksums,
  processStart,
} from "./docker-smoke.mjs";

test("defaults: build, port 3999, project c4visual-smoke, image c4visual:smoke, tear down", () => {
  expect(parseArgs([])).toEqual({
    port: 3999,
    project: "c4visual-smoke",
    image: "c4visual:smoke",
    build: true,
    keep: false,
    keepImage: false,
  });
});

test("--project and --image give a parallel session its own stack", () => {
  expect(
    parseArgs([
      "--project",
      "c4visual-smoke-151",
      "--image",
      "c4visual:smoke-151",
      "--port",
      "3151",
    ]),
  ).toEqual({
    port: 3151,
    project: "c4visual-smoke-151",
    image: "c4visual:smoke-151",
    build: true,
    keep: false,
    keepImage: false,
  });
  expect(parseArgs(["--no-build", "--keep"])).toMatchObject({ build: false, keep: true });
  expect(parseArgs(["--keep-image"])).toMatchObject({ build: true, keepImage: true });
});

test("refuses unknown arguments, bad ports, project names and image tags", () => {
  expect(() => parseArgs(["--"])).toThrow(/unknown argument --$/);
  expect(() => parseArgs(["--port", "0"])).toThrow(/port number/);
  expect(() => parseArgs(["--project", "Smoke"])).toThrow(/--project needs/);
  expect(() => parseArgs(["--image"])).toThrow(/--image needs/);
});

test("the restore asks postgres over TCP, as compose.yaml's healthcheck does, before pg_restore", () => {
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  // The healthcheck the stack's `up --wait` waits for.
  expect(read("compose.yaml")).toContain(
    `      test: ["CMD-SHELL", "${POSTGRES_READY.join(" ")}"]\n`,
  );
  const restore = read("scripts/docker-smoke.mjs").slice(
    read("scripts/docker-smoke.mjs").indexOf("async function backupAndRestore"),
  );
  const up = restore.indexOf('await stack.up({ services: ["postgres"] });');
  const ready = restore.indexOf('await exec("postgres", POSTGRES_READY)', up);
  const pgRestore = restore.indexOf('"pg_restore"');
  expect(up).toBeGreaterThan(0);
  expect(ready).toBeGreaterThan(up);
  expect(pgRestore).toBeGreaterThan(ready);
});

test("bundleRefs lists the refs of a bundle's header, archive refs included", () => {
  const a = "a".repeat(40);
  const b = "b".repeat(40);
  const header = [
    "# v2 git bundle",
    `${a} refs/heads/main`,
    `${b} refs/heads/proposal/1`,
    `${a} refs/archive/proposal/2`,
    `${a} HEAD`,
  ].join("\n");
  const bundle = Buffer.concat([
    Buffer.from(`${header}\n\n`),
    Buffer.from([0x50, 0x41, 0x43, 0x4b]),
  ]);
  expect(bundleRefs(bundle)).toEqual([
    `${a} refs/heads/main`,
    `${b} refs/heads/proposal/1`,
    `${a} refs/archive/proposal/2`,
  ]);
});

test("backup helper uses the selected Compose project context and overrides only the repo mount", () => {
  const override = "C:/owned smoke project/backup-readonly.yaml";
  const args = backupBundleArgs(override);
  expect(args.slice(0, 4)).toEqual(["-f", expect.stringMatching(/compose\.yaml$/), "-f", override]);
  expect(args.slice(4)).toEqual([
    "run",
    "--rm",
    "--no-deps",
    "-T",
    "c4visual",
    "git",
    "-C",
    "/data/repo",
    "bundle",
    "create",
    "-",
    "--all",
  ]);
  expect(args).not.toContain("-p"); // stack.compose supplies its unique project; no accidental second volume.
  expect(backupHelperArgs(override, ["node", "-e", "a b"]).slice(-3)).toEqual([
    "node",
    "-e",
    "a b",
  ]);
});

test("the demo files check: the checkout's two demo folders against sha256sum's lines", () => {
  expect(DEMO_FOLDERS).toEqual(["demo-company", "demo-company-layer"]);
  const expected = demoChecksums();
  expect(Object.keys(expected)).toContain("demo-company/c4visual.json");
  expect(Object.keys(expected)).toContain("demo-company-layer/demo.json");
  expect(
    Object.keys(expected).every((file) => /^(demo-company|demo-company-layer)\//.test(file)),
  ).toBe(true);
  const hash = "a".repeat(64);
  const other = "b".repeat(64);
  const output = [
    `${other}  /app/demo/demo-company-layer/demo.json`,
    `${hash}  /app/demo/demo-company/c4visual.json`,
    "",
  ].join("\n");
  expect(parseChecksums(output)).toEqual({
    "demo-company-layer/demo.json": other,
    "demo-company/c4visual.json": hash,
  });
  expect(() => parseChecksums(`${hash}  /app/web/index.html`)).toThrow(/Unexpected/);
});

test("processStart reads field 22 of /proc/<pid>/stat, whatever the command's name holds", () => {
  const fields = Array.from({ length: 49 }, (_, index) => String(index + 4));
  // Field 1 is the pid, 2 the command, 3 the state; field n of the rest is the text n.
  expect(processStart(`1 (node server) x) S ${fields.join(" ")}\n`)).toBe("22");
  expect(() => processStart("")).toThrow(/Unexpected/);
});

test("the database restart is checked before the backup's checks on the same stack", () => {
  const source = readFileSync(new URL("./docker-smoke.mjs", import.meta.url), "utf8");
  const main = source.slice(source.indexOf("async function main("));
  expect(main.indexOf("await checkDatabaseRestart(cookie);")).toBeGreaterThan(-1);
  expect(main.indexOf("await checkDatabaseRestart(cookie);")).toBeLessThan(
    main.indexOf("await backupAndRestore("),
  );
});

test("each run starts from fresh volumes, and Ctrl+C still reaches the teardown", () => {
  const source = readFileSync(new URL("./docker-smoke.mjs", import.meta.url), "utf8");
  const main = source.slice(source.indexOf("async function main("));
  const down = main.indexOf("await stack.down();");
  expect(down).toBeGreaterThan(-1);
  expect(down).toBeLessThan(main.indexOf("await waitHealthy();"));
  expect(source).toContain('process.on("SIGINT", ');
});
