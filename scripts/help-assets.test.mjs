// The docs build's manifest (apps/docs/.vitepress/build.ts) and the server's help (apps/server/src/
// web/help.ts) agree on every file the site ships and on the hashes of its inline scripts; no
// VitePress build, application or browser boot.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { inlineScriptHashes, writeManifest } from "../apps/docs/.vitepress/build.ts";
import { helpFileFor, loadHelpFiles } from "../apps/server/src/web/help.ts";

const THEME = "document.documentElement.classList.add('dark')";
const PLATFORM = "document.documentElement.classList.toggle('mac',true)";
const PAGE = `<!doctype html><html lang="en"><head><script id="check-dark-mode">${THEME}</script><script id="check-mac-os">${PLATFORM}</script><script type="module" src="/help/assets/app.Ab12_Cd-3.js"></script></head><body></body></html>`;
const hash = (script) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

let owned;
let web;
let help;
let manifestPath;
let valid;
beforeAll(async () => {
  owned = await mkdtemp(join(tmpdir(), "c4v-help-contract-"));
  web = join(owned, "web");
  help = join(web, "help");
  for (const [name, content] of [
    ["index.html", PAGE],
    ["404.html", PAGE],
    ["de/index.html", PAGE],
    ["use/read-the-architecture.html", PAGE],
    ["de/use/read-the-architecture.html", PAGE],
    ["assets/app.Ab12_Cd-3.js", "export {};"],
    ["assets/chunks/theme.Xy9.js", "export {};"],
    ["assets/chunks/@localSearchIndexroot.BMUI1UOm.js", "export {};"],
    ["assets/chunks/@localSearchIndexde.83LKKOk9.js", "export {};"],
    ["assets/chunks/VPLocalSearchBox.D2ZBWEAY.js", "export {};"],
    ["assets/chunks/metadata.c494c9c3.js", "export {};"],
    ["assets/chunks/framework.BjkiRu3Q.js", "export {};"],
    ["assets/use_read-the-architecture.md.Q1w2.lean.js", "export {};"],
    ["assets/process-journey-en.Bt_Vbefa.png", "PNG"],
    ["assets/IBMPlexSans-Regular-Latin1.DYPusg7z.woff2", "font"],
    ["files/work-instruction-template.docx", "DOCX"],
    ["favicon.svg", "<svg/>"],
    ["hashmap.json", "{}"],
    ["vp-icons.css", ""],
  ]) {
    await mkdir(dirname(join(help, name)), { recursive: true });
    await writeFile(join(help, name), content);
  }
  writeManifest(help);
  manifestPath = join(help, "manifest.json");
  valid = JSON.parse(await readFile(manifestPath, "utf8"));
  await writeFile(join(help, "not-listed.html"), "UNLISTED");
  await writeFile(join(owned, "secret.txt"), "OUTSIDE HELP");
});
afterAll(async () => {
  if (dirname(owned) !== resolve(tmpdir()) || !basename(owned).startsWith("c4v-help-contract-"))
    throw new Error("Refusing cleanup outside owned help contract fixture");
  await rm(owned, { recursive: true, force: true });
});

test("the build lists every file and the hashes of the inline scripts, and the server takes them", async () => {
  expect(valid.version).toBe(2);
  expect(valid.files).not.toContain("manifest.json");
  expect(valid.scriptHashes).toEqual([hash(THEME), hash(PLATFORM)].sort());
  expect(inlineScriptHashes(PAGE)).toEqual([hash(THEME), hash(PLATFORM)]);
  const loaded = await loadHelpFiles(web);
  expect([...loaded.files].sort()).toEqual(valid.files);
  expect(loaded.files.has("assets/chunks/@localSearchIndexroot.BMUI1UOm.js")).toBe(true);
  expect(loaded.files.has("assets/chunks/@localSearchIndexde.83LKKOk9.js")).toBe(true);
  expect(loaded.files.has("not-listed.html")).toBe(false);
  expect(loaded.scriptHashes).toEqual(valid.scriptHashes);
});

test("clean URLs name the built pages; the manifest and unlisted files stay unnamed", async () => {
  const { files } = await loadHelpFiles(web);
  expect(helpFileFor("/help/", files)).toBe("index.html");
  expect(helpFileFor("/help/de/", files)).toBe("de/index.html");
  expect(helpFileFor("/help/use/read-the-architecture", files)).toBe(
    "use/read-the-architecture.html",
  );
  expect(helpFileFor("/help/assets/app.Ab12_Cd-3.js", files)).toBe("assets/app.Ab12_Cd-3.js");
  for (const path of [
    "/help/manifest.json",
    "/help/manifest",
    "/help/not-listed",
    "/help/use/",
    "/help/../secret.txt",
    "/help/use%2fread-the-architecture",
    "/helpers/index.html",
  ])
    expect(helpFileFor(path, files), path).toBeUndefined();
});

test("unsafe, unknown and malformed manifests disable the whole help", async () => {
  try {
    for (const value of [
      null,
      [],
      {},
      { version: 1, files: valid.files },
      { version: 2, files: valid.files },
      { version: 2, files: [], scriptHashes: [] },
      { version: 2, files: ["index.html", "index.html"], scriptHashes: [] },
      { version: 2, files: valid.files, scriptHashes: ["'unsafe-inline'"] },
      { version: 2, files: valid.files, scriptHashes: ["'sha256-short='"] },
      ...[
        "../secret.txt",
        "/etc/passwd",
        "use%2fread-the-architecture.html",
        "use\\read-the-architecture.html",
        "process/private.md",
        "CLAUDE.md",
        "operate/missing.html",
        "assets/../../secret.txt",
      ].map((path) => ({ version: 2, files: ["index.html", path], scriptHashes: [] })),
    ]) {
      await writeFile(manifestPath, JSON.stringify(value));
      expect([...(await loadHelpFiles(web)).files], JSON.stringify(value)).toEqual([]);
    }
    await writeFile(manifestPath, "{bad json");
    expect([...(await loadHelpFiles(web)).files]).toEqual([]);
  } finally {
    await writeFile(manifestPath, JSON.stringify(valid));
  }
});

test.skipIf(process.platform === "win32")(
  "a manifest cannot expose a symlink outside help",
  async () => {
    const path = join(help, "use", "read-the-architecture.html");
    const original = await readFile(path);
    await unlink(path);
    await symlink(join(owned, "secret.txt"), path);
    try {
      expect([...(await loadHelpFiles(web)).files]).toEqual([]);
    } finally {
      await unlink(path);
      await writeFile(path, original);
    }
  },
);
