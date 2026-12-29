import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  FolderWorkspace,
  type GitRunner,
  GitWorkspace,
  processGitRunner,
} from "@c4visual/workspace";
import { beforeAll, describe, expect, test } from "vitest";
import { emptyRepo, joerg, mustCommit, rawGit, tempDir } from "./helpers";

// The texts of documents (`.md` below `catalog/` and `departments/<id>/`, ADR-0049): listed with their
// content ids beside the `FileSet`, never in it, and never a reason to fail, whatever they hold.

/** Git's id of a text's blob: what `contentIdOf` of `@c4visual/model` computes. */
const contentId = (text: string) =>
  createHash("sha1")
    .update(`blob ${Buffer.byteLength(text, "utf8")}\0${text}`)
    .digest("hex");

const TEXT = "1. Bestellung öffnen\n2. Speichern\n";
const LIMIT = 1024 * 1024;
const FILES: Readonly<Record<string, string | Buffer>> = {
  "c4visual.json": '{ "dslVersion": "0" }\n',
  "catalog/systems.c4v": 'system erp "ERP" {}\n',
  "README.md": "# Workspace\n",
  "catalog/anleitungen/erp.md": TEXT,
  "departments/einkauf/crlf.md": TEXT.replaceAll("\n", "\r\n"),
  "departments/einkauf/bom.md": `\ufeff${TEXT}`,
  "departments/einkauf/latin1.md": Buffer.from("Schlüssel\n", "latin1"),
  "departments/einkauf/gross.md": "x".repeat(LIMIT + 1),
  "departments/einkauf/sehr-gross.md": "x".repeat(2 * LIMIT + 4),
  "departments/einkauf/gerade-noch.md": "\r\n".repeat(LIMIT),
  "departments/ein-kauf/kein-bezeichner.md": TEXT,
};

const EXPECTED = [
  { path: "catalog/anleitungen/erp.md", id: contentId(TEXT) },
  { path: "departments/einkauf/bom.md", id: contentId(TEXT) },
  { path: "departments/einkauf/crlf.md", id: contentId(TEXT) },
  { path: "departments/einkauf/gerade-noch.md", id: contentId("\n".repeat(LIMIT)) },
  { path: "departments/einkauf/gross.md", id: null, unreadable: "size" },
  { path: "departments/einkauf/latin1.md", id: null, unreadable: "encoding" },
  { path: "departments/einkauf/sehr-gross.md", id: null, unreadable: "size" },
];

/** Commits raw bytes, as a push brings them: `GitWorkspace.commit` would store LF. */
async function commitRaw(
  workspace: GitWorkspace,
  files: Readonly<Record<string, string | Buffer>>,
  branch = "main",
): Promise<string> {
  const parts: (string | Buffer)[] = [
    `commit refs/heads/${branch}\ncommitter ${joerg.name} <${joerg.email}> 1767225600 +0000\ndata 4\nroh\n\n`,
  ];
  for (const [path, content] of Object.entries(files)) {
    const bytes = Buffer.from(content);
    parts.push(`M 100644 inline ${path}\ndata ${bytes.length}\n`, bytes, "\n");
  }
  parts.push("\ndone\n");
  const input = Buffer.concat(parts.map((part) => Buffer.from(part)));
  await rawGit(workspace.gitDir, ["fast-import", "--quiet", "--done"], input);
  return (await workspace.resolve(branch)) as string;
}

describe("readDocuments", () => {
  let workspace: GitWorkspace;
  let commit: string;
  let folder: string;
  const calls: string[] = [];

  beforeAll(async () => {
    const { mkdtemp } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const root = await mkdtemp(join(tmpdir(), "c4v-documents-"));
    folder = join(root, "folder");
    for (const [path, content] of Object.entries(FILES)) {
      await mkdir(dirname(join(folder, path)), { recursive: true });
      await writeFile(join(folder, path), content);
    }
    const runner: GitRunner = {
      run: (binary, gitDir, args, options) => {
        calls.push(args.find((arg) => !arg.startsWith("-")) ?? "");
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: (...args) => processGitRunner.start(...args),
    };
    workspace = await GitWorkspace.init(join(root, "repo.git"), { runner });
    commit = await commitRaw(workspace, FILES);
    return async () => {
      const { rm } = await import("node:fs/promises");
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    };
  });

  test("a commit and a folder list the same documents with the ids of their stored texts", async () => {
    expect(await workspace.readDocuments("main", contentId)).toEqual(EXPECTED);
    expect(await new FolderWorkspace(folder).readDocuments(contentId)).toEqual(EXPECTED);
  });

  test("reads each blob once", async () => {
    await workspace.readDocuments(commit, contentId);
    calls.length = 0;
    await workspace.readDocuments(commit, contentId);
    expect(calls).toEqual([]);
  });

  test("the files of the model are read as before, without the documents", async () => {
    const paths = ["c4visual.json", "catalog/systems.c4v"];
    expect([...(await workspace.readFiles(commit)).keys()]).toEqual(paths);
    expect([...(await new FolderWorkspace(folder).readFiles()).keys()]).toEqual(paths);
    // A listing for people and tools names the texts too, with their stored sizes.
    const listed = await workspace.listFiles(commit);
    const documents = EXPECTED.map(({ path }) => path);
    expect(listed.map(({ path }) => path)).toEqual([...paths, ...documents].sort());
    const inFolder = await new FolderWorkspace(folder).listDocuments();
    expect(inFolder).toEqual(listed.filter(({ path }) => documents.includes(path)));
  });

  test("one document of a folder answers as in the list", async () => {
    const reader = new FolderWorkspace(folder);
    for (const document of EXPECTED) {
      expect(await reader.readDocument(document.path, contentId), document.path).toEqual(document);
    }
    expect(await reader.readDocumentText("departments/einkauf/crlf.md")).toBe(TEXT);
    for (const path of ["README.md", "catalog/weg.md", "catalog/systems.c4v", "catalog/../x.md"]) {
      expect(await reader.readDocument(path, contentId), path).toBeUndefined();
      expect(await reader.readDocumentText(path), path).toBeUndefined();
    }
  });

  test("a single text is read with readFile; a README in the root is no workspace file", async () => {
    expect(await workspace.readFile(commit, "departments/einkauf/crlf.md")).toBe(TEXT);
    expect(await workspace.readFile(commit, "README.md")).toBeNull();
  });
});

test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "a text the system does not open is unreadable; the rest of the folder is read",
  async () => {
    const root = await tempDir();
    await mkdir(join(root, "catalog"));
    await writeFile(join(root, "catalog/offen.md"), TEXT);
    await writeFile(join(root, "catalog/gesperrt.md"), TEXT, { mode: 0o000 });
    expect(await new FolderWorkspace(root).readDocuments(contentId)).toEqual([
      { path: "catalog/gesperrt.md", id: null, unreadable: "encoding" },
      { path: "catalog/offen.md", id: contentId(TEXT) },
    ]);
  },
);

test("a name the server would refuse is listed, not thrown", async () => {
  const workspace = await emptyRepo();
  await commitRaw(workspace, {
    "catalog/systems.c4v": "",
    '"catalog/a\\\\b.md"': TEXT,
    '"catalog/sch\\374ler.md"': TEXT,
  });
  expect((await workspace.readDocuments("main", contentId)).map(({ path }) => path)).toEqual([
    "catalog/a\\b.md",
    "catalog/sch\ufffdler.md",
  ]);
  expect((await workspace.readFiles("main")).size).toBe(1);
});

test("many documents leave the files of the model in the memory of objects", async () => {
  const calls: string[] = [];
  const runner: GitRunner = {
    run: (binary, gitDir, args, options) => {
      calls.push(args.join(" "));
      return processGitRunner.run(binary, gitDir, args, options);
    },
    start: (...args) => processGitRunner.start(...args),
  };
  // Room for the model and the listings, far too little for the texts.
  const workspace = await GitWorkspace.init(join(await tempDir(), "repo.git"), {
    runner,
    objectCacheBytes: 200_000,
  });
  const documents = Object.fromEntries(
    Array.from({ length: 50 }, (_, index) => [
      `departments/einkauf/a${index}.md`,
      `${index}${"x".repeat(20_000)}`,
    ]),
  );
  const commit = await commitRaw(workspace, { "catalog/systems.c4v": "x", ...documents });
  await workspace.readFiles(commit);
  await workspace.readDocuments(commit, contentId);
  calls.length = 0;
  await workspace.readFiles(commit);
  expect(calls).toEqual([]);
});

test("commitParents lists every commit with its parents", async () => {
  const workspace = await emptyRepo();
  const first = await mustCommit(workspace, "main", null, {
    upsert: new Map([["catalog/a.md", "a\n"]]),
  });
  const second = await mustCommit(workspace, "main", first, {
    upsert: new Map([["catalog/a.md", "b\n"]]),
  });
  expect(await workspace.commitParents("main")).toEqual(
    new Map([
      [second, [first]],
      [first, []],
    ]),
  );
  expect(await workspace.commitParents("main", first)).toEqual(new Map([[second, [first]]]));
});

test("commitParents puts a commit before its parents, whatever its clock says, and a merge's own line first", async () => {
  const workspace = await emptyRepo();
  // The first commit is from a computer whose clock is years ahead: by date it would come before one that contains it.
  const commit = (mark: number, time: number, more = "") =>
    `commit refs/heads/main\nmark :${mark}\ncommitter J <j@x> ${time} +0000\ndata 1\nx\n${more}\n`;
  const input = [
    commit(1, 2_000_000_000),
    commit(2, 1_000_000_000, "from :1\n"),
    commit(3, 1_500_000_000, "from :1\n"),
    commit(4, 1_600_000_000, "from :2\nmerge :3\n"),
    ...[1, 2, 3, 4].map((mark) => `get-mark :${mark}\n`),
    "done\n",
  ].join("");
  const [first, own, other, merge] = (
    await rawGit(workspace.gitDir, ["fast-import", "--quiet", "--force", "--done"], input)
  )
    .trimEnd()
    .split("\n") as [string, string, string, string];
  const parents = await workspace.commitParents("main");
  expect(parents.get(merge)).toEqual([own, other]);
  const order = [...parents.keys()];
  expect(order[0]).toBe(merge);
  expect(order.at(-1)).toBe(first);
  expect(order).toHaveLength(4);
});

test("holdsCommit asks git for the commit itself, never for another object", async () => {
  const workspace = await emptyRepo();
  const commit = await mustCommit(workspace, "main", null, {
    upsert: new Map([["catalog/a.md", "a\n"]]),
  });
  expect(await workspace.holdsCommit(commit)).toBe(true);
  expect(await workspace.holdsCommit("0123456789".repeat(4))).toBe(false);
  const [file] = await workspace.readDocuments("main", contentId);
  expect(await workspace.holdsCommit(file?.id as string)).toBe(false);
});

describe("the texts of a version", () => {
  const picture = `picture:${"ab".repeat(32)}`;

  test("documentTexts reads each document in order, in small batches, and names an unreadable one", async () => {
    const workspace = await emptyRepo();
    const large = "x".repeat(LIMIT - 10);
    const files: Record<string, string | Buffer> = { ...FILES };
    for (let index = 0; index < 10; index++) files[`catalog/gross-${index}.md`] = large;
    const commit = await commitRaw(workspace, files);
    const texts: Record<string, string | null> = {};
    for await (const { path, text } of workspace.documentTexts(commit)) texts[path] = text;
    const listed = await workspace.documentPaths(commit);
    expect(Object.keys(texts)).toEqual(listed);
    expect(texts["departments/einkauf/bom.md"]).toBe(TEXT);
    expect(texts["departments/einkauf/crlf.md"]).toBe(TEXT);
    expect(texts["departments/einkauf/latin1.md"]).toBeNull();
    // As `readDocuments` judges them: by the text as it is stored.
    expect(texts["departments/einkauf/gross.md"]).toBeNull();
    expect(texts["departments/einkauf/gerade-noch.md"]).toBe("\n".repeat(LIMIT));
    expect(texts["departments/einkauf/sehr-gross.md"]).toBeNull();
    expect(texts["catalog/gross-9.md"]).toBe(large);
  });

  test("searchMarkdown finds a text in any version, any .md file and any bytes, once per path", async () => {
    const workspace = await emptyRepo();
    const first = await commitRaw(workspace, {
      "catalog/a.md": `x ${picture} ${picture}\n${picture.toUpperCase()}\n`,
      "catalog/b: c\u00e4.md": Buffer.concat([Buffer.from([0, 0xff]), Buffer.from(picture)]),
      "catalog/systems.c4v": `// ${picture}\n`,
    });
    const second = await commitRaw(
      workspace,
      { "README.md": picture, "catalog/a.md": picture },
      "scenario/neu",
    );
    const empty = await commitRaw(await emptyRepo(), { "catalog/a.md": "nichts" });
    const pattern = "picture:[0-9a-f]{64}";
    const found = await workspace.searchMarkdown([first, second, first], pattern);
    expect(found.map(({ path, match }) => `${path} ${match === picture}`).sort()).toEqual([
      "README.md true",
      "catalog/a.md false",
      "catalog/a.md true",
      "catalog/b: c\u00e4.md true",
    ]);
    expect(await workspace.searchMarkdown([], pattern)).toEqual([]);
    await expect(workspace.searchMarkdown([empty], pattern)).rejects.toThrow();
    await expect(workspace.searchMarkdown(["main"], pattern)).rejects.toThrow("full object id");
  });
});
