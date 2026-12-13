import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";

/** The repository root. */
export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** `apps/vscode`. */
export const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The entries of a zip file by path. */
export function unzip(file: string): Record<string, Uint8Array> {
  return unzipSync(readFileSync(file));
}

/** An entry as UTF-8 text. */
export function text(entries: Record<string, Uint8Array>, path: string): string {
  const data = entries[path];
  if (!data) throw new Error(`no ${path} in the package`);
  return new TextDecoder().decode(data);
}

/**
 * The `dist/…` paths whose entry below `extension/` is missing or differs from the file `dist`
 * holds. A byte comparison (`Buffer.equals`), not a deep `toEqual`: the bundles are megabytes, and
 * vitest's deep equality walks them element by element.
 */
export function differingFromDist(
  entries: Record<string, Uint8Array>,
  dist: string,
  paths: readonly string[],
): string[] {
  return paths.filter((path) => {
    const shipped = entries[`extension/${path}`];
    if (shipped === undefined) return true;
    const built = readFileSync(join(dist, path.slice("dist/".length)));
    return !Buffer.from(shipped.buffer, shipped.byteOffset, shipped.byteLength).equals(built);
  });
}

/** `apps/vscode/package.json`, the source manifest. */
export function readSourceManifest(): Record<string, unknown> & {
  contributes: {
    languages: { id: string; extensions: string[]; configuration: string }[];
    grammars: { language: string; scopeName: string; path: string }[];
    commands: { command: string; title: string; category: string }[];
    semanticTokenTypes: { id: string; superType: string; description: string }[];
    semanticTokenModifiers: { id: string; description: string }[];
  };
  activationEvents: string[];
  capabilities: Record<string, unknown>;
  main: string;
  engines: { vscode: string };
  devDependencies: Record<string, string>;
  name: string;
  publisher: string;
  version: string;
  icon: string;
  galleryBanner: { color: string; theme: string };
  homepage: string;
  repository: { type: string; url: string; directory: string };
  bugs: { url: string };
  categories: string[];
  keywords: string[];
} {
  return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
}
