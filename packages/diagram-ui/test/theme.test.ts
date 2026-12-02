// The C4visual look as a package export (ADR-0012, ADR-0019): `@c4visual/diagram-ui/theme.css`
// brings IBM Plex and the design tokens, so the web app and the VS Code preview share one theme and
// no app imports another. The token contract itself is tested in apps/web/test/tokens.test.ts, the
// font faces in apps/web/test/fonts.test.ts. Read from disk: Vitest empties CSS imports.
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { build, type Rolldown } from "vite";
import { describe, expect, test } from "vitest";

// A path, not a URL: jsdom replaces the global URL class.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const packageJson = JSON.parse(read("package.json")) as {
  exports: Record<string, string>;
  dependencies: Record<string, string>;
};

/** The `@import`s of a stylesheet, comments removed. */
function imports(css: string): string[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...code.matchAll(/@import\s+"([^"]+)";/g)].map(([, path]) => path as string);
}

/**
 * Builds a Tailwind CSS 4 entry outside this package, in a folder with no node_modules, as an app
 * that does not depend on IBM's packages: `@import "tailwindcss"`, then the given export. Returns
 * the emitted files by name.
 */
async function buildConsumer(exportPath: string): Promise<Map<string, string | Uint8Array>> {
  const resolve = createRequire(join(root, "package.json")).resolve;
  const entry = (path: string) => `@import "${resolve(path).replaceAll("\\", "/")}";`;
  const dir = await mkdtemp(join(tmpdir(), "c4v-theme-"));
  try {
    await writeFile(
      join(dir, "index.html"),
      '<!doctype html><link rel="stylesheet" href="./main.css" />\n',
    );
    await writeFile(
      join(dir, "main.css"),
      `${entry("tailwindcss/index.css")}\n${entry(`@c4visual/diagram-ui/${exportPath}`)}\n`,
    );
    const output = (await build({
      root: dir,
      configFile: false,
      logLevel: "silent",
      plugins: [tailwindcss()],
      build: { write: false, outDir: join(dir, "dist") },
    })) as Rolldown.RolldownOutput;
    return new Map(
      output.output.map((file) => [file.fileName, file.type === "asset" ? file.source : file.code]),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("@c4visual/diagram-ui/theme.css", () => {
  test("is exported with its two parts, which the web app imports at their own places", () => {
    expect(packageJson.exports).toMatchObject({
      "./theme.css": "./src/theme/theme.css",
      "./theme/fonts.css": "./src/theme/fonts.css",
      "./theme/tokens.css": "./src/theme/tokens.css",
    });
    for (const file of Object.values(packageJson.exports)) {
      expect(existsSync(join(root, file)), file).toBe(true);
    }
  });

  test("imports the fonts, then the tokens, and nothing else", () => {
    const theme = read("src/theme/theme.css");
    expect(imports(theme)).toEqual(["./fonts.css", "./tokens.css"]);
    expect(
      theme
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/@import\s+"[^"]+";/g, "")
        .trim(),
    ).toBe("");
    expect(imports(read("src/theme/fonts.css"))).toEqual([]);
    expect(imports(read("src/theme/tokens.css"))).toEqual([]);
  });

  test("brings the fonts and tokens into a Tailwind entry of an app without IBM's packages", async () => {
    expect(Object.keys(packageJson.dependencies)).toEqual(
      expect.arrayContaining(["@ibm/plex-mono", "@ibm/plex-sans"]),
    );
    const files = await buildConsumer("theme.css");
    const fonts = [...files.keys()].filter((name) => name.endsWith(".woff2"));
    const sheets = [...files.entries()].filter(([name]) => name.endsWith(".css"));
    expect(sheets).toHaveLength(1);
    const css = String(sheets[0]?.[1]);

    // Every face's file is emitted and the stylesheet points at it; no url() is left unresolved.
    expect(fonts).toHaveLength(21);
    expect(fonts.filter((name) => name.includes("-Pi-"))).toHaveLength(7);
    const urls = [...css.matchAll(/url\(\s*"?([^")]+)"?\s*\)/g)].map(([, url]) => url as string);
    expect(urls.sort()).toEqual(fonts.map((name) => `/${name}`).sort());
    expect(css).not.toContain("@ibm/");
    // The tokens and their Tailwind colours came along.
    expect(css).toContain("--c4v-");
  });
});
