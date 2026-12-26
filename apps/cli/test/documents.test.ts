import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { folderMcpContext, gitMcpContext } from "@c4visual/cli";
import type { CompileResult } from "@c4visual/engine";
import type { McpContext } from "@c4visual/mcp";
import { contentIdOf, type DocumentFile, MAX_DOCUMENT_BYTES, storedText } from "@c4visual/model";
import { FolderWorkspace, GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { readCommitContent, readFolderContent } from "../src/workspace";
import { importHistory } from "./git-fixture";
import { CLEAN_FILES, runCli, tempWorkspace, writeFiles } from "./helpers";

// The texts of documents (`.md` below `catalog/` and `departments/<id>/`, ADR-0049) in every compile
// of the CLI, from a folder, a commit and a folder of a clone's commit: with the content ids the
// server computes (`contentIdOf` of the stored text), and never stopped by a text nobody can read.

/** Records what reaches the engine: no finding tells yet whether an import passed the documents. */
const engine = vi.hoisted(() => ({ compiled: [] as unknown[], applied: [] as unknown[] }));
vi.mock("@c4visual/engine", async (importOriginal) => {
  const original = await importOriginal<typeof import("@c4visual/engine")>();
  return {
    ...original,
    compile: (...args: Parameters<typeof original.compile>) => {
      engine.compiled.push(args[1]);
      return original.compile(...args);
    },
    applyOperations: (...args: Parameters<typeof original.applyOperations>) => {
      engine.applied.push(args[2]?.documents);
      return original.applyOperations(...args);
    },
  };
});

const TEXT = "1. Bestellung öffnen\n2. Speichern\n";
const AT_LIMIT = "x".repeat(MAX_DOCUMENT_BYTES);
const FOLDER = "departments/it/texte";

/** The bytes of each text on disk or in git, by its document's id. */
const BYTES: Readonly<Record<string, Buffer>> = {
  bom: Buffer.from(`\ufeff${TEXT}`),
  crlf: Buffer.from(TEXT.replaceAll("\n", "\r\n")),
  grenze: Buffer.from(AT_LIMIT),
  gross: Buffer.from(`${AT_LIMIT}x`),
  latin1: Buffer.from("Schlüssel\n", "latin1"),
  lf: Buffer.from(TEXT),
};
const document = (id: string) =>
  `  document ${id} "${id}" {\n    kind work_instruction\n    file "texte/${id}.md"\n  }\n`;
const FILES: Readonly<Record<string, string | Uint8Array>> = {
  ...CLEAN_FILES,
  "departments/it/it.c4v": `department it "IT" {\n${Object.keys(BYTES).map(document).join("")}}\n`,
  ...Object.fromEntries(Object.entries(BYTES).map(([id, bytes]) => [`${FOLDER}/${id}.md`, bytes])),
};
/** A second spelling of a name: only a git tree holds both on every system. */
const TWIN = `${FOLDER}/LF.md`;

const ID = contentIdOf(storedText(TEXT));
const LISTED: readonly DocumentFile[] = [
  { path: `${FOLDER}/bom.md`, id: ID },
  { path: `${FOLDER}/crlf.md`, id: ID },
  { path: `${FOLDER}/grenze.md`, id: contentIdOf(AT_LIMIT) },
  { path: `${FOLDER}/gross.md`, id: null, unreadable: "size" },
  { path: `${FOLDER}/latin1.md`, id: null, unreadable: "encoding" },
  { path: `${FOLDER}/lf.md`, id: ID },
];
const LISTED_WITH_TWIN: readonly DocumentFile[] = [
  { path: TWIN, id: ID },
  ...LISTED.map((file) =>
    file.path === `${FOLDER}/lf.md` ? { ...file, unreadable: "name" as const } : file,
  ),
];
/** `content` of each document in the compiled model. */
const CONTENTS = {
  bom: ID,
  crlf: ID,
  grenze: contentIdOf(AT_LIMIT),
  gross: undefined,
  latin1: undefined,
  lf: ID,
};

const CONFIG = '{ "dslVersion": "0", "defaultLocale": "en" }\n';
let fixtureDir: string;
let bare: GitWorkspace;
let commit: string;

beforeAll(async () => {
  fixtureDir = await mkdtemp(join(tmpdir(), "c4visual-cli-documents-"));
  bare = await GitWorkspace.init(join(fixtureDir, "company.git"));
  const files = { "c4visual.json": CONFIG, ...FILES, [TWIN]: Buffer.from(TEXT) };
  // The workspace at the top of the tree, and once more in its folder `ws`.
  const nested = Object.entries(files).map(([path, content]) => [`ws/${path}`, content] as const);
  const ids = await importHistory(bare, {
    main: { branch: "main", parent: null, upsert: { ...files, ...Object.fromEntries(nested) } },
  });
  commit = ids.main;
  const clone = join(fixtureDir, "clone");
  await processGitRunner.run("git", undefined, [
    "clone",
    "--quiet",
    "--no-checkout",
    "--",
    bare.gitDir,
    clone,
  ]);
  await mkdir(join(clone, "ws"));
});

afterAll(async () => {
  await rm(fixtureDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** The content ids of the model `argv` prints, by document id. */
async function builtContents(argv: readonly string[], cwd: string) {
  const { code, stdout, stderr } = await runCli(["build", ...argv], { cwd });
  expect(code, stderr).toBe(0);
  return contentsOf(JSON.parse(stdout) as CompileResult);
}

function contentsOf({ model }: CompileResult) {
  const content = (id: string) => {
    const element = model.elements[`document:it.${id}`];
    if (element?.kind !== "document") throw new Error(`no document ${id}`);
    return element.content;
  };
  return Object.fromEntries(Object.keys(BYTES).map((id) => [id, content(id)]));
}

describe("the content ids are the server's", () => {
  test("of a folder", async () => {
    const root = await tempWorkspace(FILES);
    expect((await readFolderContent(new FolderWorkspace(root))).documents).toEqual(LISTED);
    expect(await builtContents([root], fixtureDir)).toEqual(CONTENTS);
  });

  test("of a commit and of a folder in it", async () => {
    for (const folder of ["", "ws"]) {
      expect((await readCommitContent(bare, commit, folder)).documents, folder).toEqual(
        LISTED_WITH_TWIN,
      );
    }
    expect(await builtContents(["company.git", "--ref", "main"], fixtureDir)).toEqual(CONTENTS);
    expect(await builtContents(["clone/ws", "--ref", "main"], fixtureDir)).toEqual(CONTENTS);
  });
});

test("validate reports a text that cannot be read, once, and nothing about the others", async () => {
  const root = await tempWorkspace(FILES);
  engine.compiled.length = 0;
  const { code, stdout } = await runCli(["validate", root, "--json"]);
  expect(code).toBe(0);
  const { diagnostics } = JSON.parse(stdout) as { diagnostics: { code: string; params: object }[] };
  expect(diagnostics.map((d) => [d.code, d.params])).toEqual([
    ["C4V-DOC-005", { file: `${FOLDER}/gross.md`, unreadable: "size" }],
    ["C4V-DOC-005", { file: `${FOLDER}/latin1.md`, unreadable: "encoding" }],
  ]);
  expect(engine.compiled).toEqual([LISTED]);
});

test("import hands the documents to both compiles and leaves the texts alone", async () => {
  const root = await tempWorkspace(FILES);
  const table = join(root, "systeme.csv");
  await writeFiles(root, { "systeme.csv": "id;name\ncrm;CRM\n" });
  engine.compiled.length = 0;
  engine.applied.length = 0;
  const { code, stdout, stderr } = await runCli([
    "import",
    table,
    root,
    "--content",
    "systems",
    "--apply",
    "--json",
  ]);
  expect(code, stderr || stdout).toBe(0);
  expect(JSON.parse(stdout)).toMatchObject({ status: "written" });
  expect(engine.compiled[0]).toEqual(LISTED);
  expect(engine.applied).toEqual([LISTED]);
  for (const [id, bytes] of Object.entries(BYTES)) {
    expect(bytes.equals(await readFile(join(root, ...FOLDER.split("/"), `${id}.md`))), id).toBe(
      true,
    );
  }
});

/** What both MCP hosts answer alike, for `ref`. */
async function expectHostReads(ctx: McpContext, ref: string) {
  const read = async (path: string) => {
    const { content, unreadable } = (await ctx.readFile(ref, path)) ?? {};
    return unreadable === undefined ? { content } : { content, unreadable };
  };
  for (const id of ["bom", "crlf", "lf"]) {
    expect(await read(`${FOLDER}/${id}.md`), id).toEqual({ content: TEXT });
  }
  expect((await read(`${FOLDER}/grenze.md`)).content).toHaveLength(MAX_DOCUMENT_BYTES);
  expect(await read(`${FOLDER}/gross.md`)).toEqual({ content: null, unreadable: "size" });
  expect(await read(`${FOLDER}/latin1.md`)).toEqual({ content: null, unreadable: "encoding" });
  expect(await read(`${FOLDER}/fehlt.md`)).toEqual({ content: null });
  expect(await read("README.md")).toEqual({ content: null });

  const compiled = await ctx.compiled(ref);
  expect(contentsOf(compiled?.result as CompileResult)).toEqual(CONTENTS);

  // validate_dsl's overlay: the text as it would be stored; the others keep theirs.
  const overlay = await ctx.compileOverlay(
    ref,
    new Map([
      [`${FOLDER}/lf.md`, "\ufeffNeu\r\n"],
      [`${FOLDER}/latin1.md`, "Schlüssel\n"],
    ]),
  );
  if (overlay === undefined || "refused" in overlay) throw new Error("no overlay compile");
  expect(contentsOf(overlay.result)).toEqual({
    ...CONTENTS,
    lf: contentIdOf("Neu\n"),
    latin1: contentIdOf("Schlüssel\n"),
  });
}

describe("the MCP hosts", () => {
  test("a folder lists, reads and compiles the texts", async () => {
    const root = await tempWorkspace(FILES);
    const ctx = folderMcpContext({ root, locale: "en" });
    const { files = [] } = (await ctx.listFiles("workspace")) ?? {};
    expect(files.map(({ path }) => path)).toEqual(["c4visual.json", ...Object.keys(FILES)].sort());
    // The size of the file as it is, unreadable or not.
    expect(files.find(({ path }) => path === `${FOLDER}/gross.md`)?.size).toBe(
      MAX_DOCUMENT_BYTES + 1,
    );
    await expectHostReads(ctx, "workspace");
  });

  test("a folder is compiled again when a text alone changed", async () => {
    const root = await tempWorkspace(FILES);
    const ctx = folderMcpContext({ root, locale: "en" });
    const first = (await ctx.compiled("workspace"))?.result;
    expect((await ctx.compiled("workspace"))?.result).toBe(first);
    await writeFiles(root, { [`${FOLDER}/lf.md`]: "Neu\n" });
    const second = (await ctx.compiled("workspace"))?.result as CompileResult;
    expect(contentsOf(second)).toEqual({ ...CONTENTS, lf: contentIdOf("Neu\n") });
  });

  test("a commit, and a folder in it, lists, reads and compiles the texts", async () => {
    for (const folder of ["", "ws"]) {
      const ctx = gitMcpContext({ workspace: bare, folder, defaultRef: "main", locale: "en" });
      const listed = (await ctx.listFiles("main"))?.files.map(({ path }) => path);
      expect(listed).toEqual(expect.arrayContaining([TWIN, ...LISTED.map(({ path }) => path)]));
      await expectHostReads(ctx, "main");
      // The case twin is marked by its name only: its text is there to read.
      expect(await ctx.readFile("main", TWIN)).toEqual({ ref: "main", commit, content: TEXT });
    }
  });

  test("a commit's overlay can take a text away", async () => {
    const ctx = gitMcpContext({ workspace: bare, defaultRef: "main", locale: "en" });
    const overlay = await ctx.compileOverlay("main", new Map(), [`${FOLDER}/crlf.md`]);
    if (overlay === undefined || "refused" in overlay) throw new Error("no overlay compile");
    expect(contentsOf(overlay.result)).toEqual({ ...CONTENTS, crlf: undefined });
  });
});
