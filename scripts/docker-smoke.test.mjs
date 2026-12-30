// The options of scripts/docker-smoke.mjs (`pnpm docker-smoke`), the order of its restore and its
// bundle header reader. The run itself needs Docker: CI job `docker` does it.

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, vi } from "vitest";
import { isDocumentPath } from "../packages/model/src/document-files.ts";
import {
  backupBundleArgs,
  backupHelperArgs,
  bundleRefs,
  DEMO_FOLDERS,
  demoChecksums,
  exampleFiles,
  FIRST_START_MS,
  POSTGRES_READY,
  parseArgs,
  parseBlobIds,
  parseChecksums,
  processStart,
  reportAsReader,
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

test("--upgrade-from <version> tests an upgrade, beside the stack's options", () => {
  expect(parseArgs([]).upgradeFrom).toBeUndefined();
  expect(parseArgs(["--port", "3151", "--upgrade-from", "0.4.5", "--no-build"])).toMatchObject({
    port: 3151,
    build: false,
    upgradeFrom: ["0.4.5"],
  });
  expect(parseArgs(["--upgrade-from", "tested"]).upgradeFrom).toBe("tested");
  expect(() => parseArgs(["--upgrade-from"])).toThrow(/--upgrade-from needs/);
  expect(() => parseArgs(["--upgrade-from", "--no-build"])).toThrow(/--upgrade-from needs/);
});

test("the upgrade starts this checkout's stack on the old release's project, after its fill", () => {
  const source = readFileSync(new URL("./docker-smoke.mjs", import.meta.url), "utf8");
  const upgrade = source.slice(
    source.indexOf("async function upgradeFrom("),
    source.indexOf("async function main("),
  );
  const order = [
    "await next.down();",
    "stack = old;",
    "const before = await fillRelease(common.publicUrl);",
    'await old.compose(["stop", "c4visual"]);',
    "before.tables = await readTables(fixtureSql);",
    "withImage(readFileSync(old.envFile",
    "stack = next;",
    // Compared before the first sign-in changes anything, and the log read last.
    "await checkFirstStart(before, Date.now());",
    "await checkUpgraded(before, knowledgeImageOf(options.image));",
    "errorLines(await stack.logs(",
    "await stack.remove()",
  ].map((text) => upgrade.lastIndexOf(text));
  expect(order.every((at) => at > 0)).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  // One project for both stacks, so the volumes are the same; never emptied in between.
  expect(upgrade.match(/\.\.\.common,/g)).toHaveLength(2);
  expect(upgrade.match(/\.down\(\)/g)).toHaveLength(1);
});

test("the upgraded install starts as one that never heard of the knowledge container, then on and off", () => {
  const source = readFileSync(new URL("./docker-smoke.mjs", import.meta.url), "utf8");
  const between = (from, to) => source.slice(source.indexOf(from), source.indexOf(to));
  // The old release and the new one get no knowledge image: the env file is the old one but for C4V_IMAGE.
  const upgrade = between("async function upgradeFrom(", "async function main(");
  expect(upgrade).not.toMatch(/createStack\(\{[^}]*knowledgeImage/);
  // The guide's way back: the env file as before, then the container is taken away.
  const round = between("async function switchKnowledge(", "/** Every branch, tag and archived");
  const order = [
    "await waitHealthy();\n  await selfTestOnce(cookie);",
    "writeFileSync(stack.envFile, envFile);",
    '"--profile", "knowledge", "rm", "--stop", "--force", "knowledge"',
    'await checkWithoutKnowledge(cookie, "switched off again");',
  ].map((text) => round.indexOf(text));
  expect(order.every((at) => at > 0)).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  for (const guide of ["docs/operate", "docs/de/operate"])
    expect(
      readFileSync(new URL(`../${guide}/knowledge-container.md`, import.meta.url), "utf8"),
    ).toContain("docker compose --profile knowledge rm --stop --force knowledge\n");
});

test("the first start's work is waited for longer than the search index waits", () => {
  const search = readFileSync(
    new URL("../apps/server/src/documents/search.ts", import.meta.url),
    "utf8",
  );
  const delay = /^export const SEARCH_START_DELAY_MS = ([\d_]+);$/m.exec(search)?.[1];
  expect(FIRST_START_MS).toBeGreaterThan(Number(delay?.replaceAll("_", "")));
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
  const pgRestore = restore.indexOf('restoreDump("c4visual")');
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

test("the upload holds the example's documents, never its README", () => {
  const example = fileURLToPath(new URL("../examples/muster-fertigung", import.meta.url));
  const files = exampleFiles(example);
  const paths = files.map((file) => file.path);
  const markdown = paths.filter((path) => path.endsWith(".md"));
  // Every .md of the example that the server takes as a document's text, and no other.
  const documents = readdirSync(example, { recursive: true, encoding: "utf8" })
    .map((path) => path.replaceAll("\\", "/"))
    .filter(isDocumentPath);
  expect(markdown).toEqual(documents.sort());
  expect(markdown).toContain("catalog/anleitungen/edi-stoerungen.md");
  expect(paths).toContain("c4visual.json");
  expect(paths).toEqual([...paths].sort());
});

test("parseBlobIds reads git ls-tree -r -z: every blob id by its path", () => {
  const id = "0123456789abcdef0123456789abcdef01234567";
  expect(
    parseBlobIds(
      [`100644 blob ${id}\tcatalog/a b.md`, `100755 blob ${id}\tdepartments/ä.md`, ""].join("\0"),
    ),
  ).toEqual(
    new Map([
      ["catalog/a b.md", id],
      ["departments/ä.md", id],
    ]),
  );
  expect(() => parseBlobIds("fatal: not a tree")).toThrow(/Unexpected git ls-tree entry/);
});

test("the documents are checked against the example, so an older release without any passes", () => {
  const source = readFileSync(new URL("./docker-smoke.mjs", import.meta.url), "utf8");
  const body = (name) => {
    const start = source.indexOf(`async function ${name}(`);
    return source.slice(start, source.indexOf("\n}\n", start));
  };
  expect(body("checkDocuments")).toContain("if (documents.length === 0) return;");
  expect(body("uploadExample")).toContain("await checkDocuments(cookie, files);");
  // The seeding the upgrade shares writes no .md of its own: 0.5.1 does not take one.
  for (const name of ["fillRelease", "createProposals", "gitPush"]) {
    expect(body(name), name).not.toMatch(/\.md\b/);
  }
});

test("a reader's report: at the ERP of an example without documents, and no route only when the server says so", async () => {
  const example = fileURLToPath(new URL("../examples/muster-fertigung", import.meta.url));
  expect(exampleFiles(example).some(({ content }) => /^\s*system erp "/m.test(content))).toBe(true);
  const sent = [];
  let refusal;
  vi.stubGlobal("fetch", async (_url, { method, body }) => {
    if (method === "GET") return Response.json({ open: [{ count: 1 }] });
    sent.push(JSON.parse(body).element);
    return refusal === undefined
      ? new Response(null, { status: 204 })
      : Response.json({ code: refusal, message: "No" }, { status: 404 });
  });
  const log = vi.spyOn(console, "log").mockReturnValue();
  try {
    expect(await reportAsReader("", "c", null)).toEqual([{ count: 1 }]);
    expect(await reportAsReader("", "c", { approval: null, basis: [] })).toEqual([{ count: 1 }]);
    expect(sent).toEqual(["element:erp", "document:logistik.lieferung_annehmen"]);
    refusal = "not_found";
    expect(await reportAsReader("", "c", null)).toBeNull();
    refusal = "element_not_found";
    await expect(reportAsReader("", "c", null)).rejects.toThrow("element_not_found");
  } finally {
    log.mockRestore();
    vi.unstubAllGlobals();
  }
  // The upgrade's example, not this checkout's, says whether there is a document.
  const source = readFileSync(new URL("./docker-smoke.mjs", import.meta.url), "utf8");
  expect(source).toContain("await reportAsReader(cookie, before.main, before.document)");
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
