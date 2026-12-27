import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

/**
 * The documentation site as the image ships it (apps/docs, built with `C4V_DOCS_BASE=/help/` into
 * `<webDir>/help`): its pages, VitePress's hashed assets, the downloads and the few files at its root. Names come
 * from the build's manifest, never from a request or the installation workspace.
 */
const PAGE = /^(?:[a-z0-9][a-z0-9-]*\/)*[a-z0-9][a-z0-9-]*\.html$/;
const ASSET = /^assets\/(?:chunks\/)?[A-Za-z0-9_@][A-Za-z0-9_.@-]*\.(?:js|css|woff2|png|svg)$/;
/** The files a page offers to download (docs/public/files): the Word templates. */
const DOWNLOAD = /^files\/[a-z0-9][a-z0-9-]*\.docx$/;
const ROOT_FILES = new Set(["favicon.svg", "hashmap.json", "vp-icons.css"]);
/** A CSP hash source of an inline script (`'sha256-…'`, base64 of 32 bytes). */
const SCRIPT_HASH = /^'sha256-[A-Za-z0-9+/]{43}='$/;

const MAX_FILES = 4096;
const MAX_MANIFEST_BYTES = 1024 * 1024;

export interface HelpFiles {
  /** The served files below `help/`, relative, with `/`. Empty: the image has no help. */
  readonly files: ReadonlySet<string>;
  /** The CSP hash sources of the pages' inline scripts. */
  readonly scriptHashes: readonly string[];
}

const NO_HELP: HelpFiles = { files: new Set(), scriptHashes: [] };

export function publicFile(name: string): boolean {
  return ROOT_FILES.has(name) || PAGE.test(name) || ASSET.test(name) || DOWNLOAD.test(name);
}

function manifestOf(value: unknown): HelpFiles | null {
  if (
    value === null ||
    typeof value !== "object" ||
    !("version" in value) ||
    value.version !== 2 ||
    !("files" in value) ||
    !Array.isArray(value.files) ||
    !("scriptHashes" in value) ||
    !Array.isArray(value.scriptHashes)
  )
    return null;
  const names: unknown[] = value.files;
  const hashes: unknown[] = value.scriptHashes;
  if (
    names.length === 0 ||
    names.length > MAX_FILES ||
    !names.every(
      (name): name is string => typeof name === "string" && name.length < 200 && publicFile(name),
    ) ||
    hashes.length > 16 ||
    !hashes.every((hash): hash is string => typeof hash === "string" && SCRIPT_HASH.test(hash))
  )
    return null;
  const files = names as string[];
  if (new Set(files).size !== files.length || !files.includes("index.html")) return null;
  return { files: new Set(files), scriptHashes: [...(hashes as string[])] };
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
}

/**
 * The help's files, from `<webRoot>/help/manifest.json`. A missing, malformed or unsafe manifest,
 * or a listed file that is missing or a symlink out of `help/`, disables the help as a whole: its
 * URLs then answer a real 404, never the SPA. The manifest itself is not served.
 */
export async function loadHelpFiles(webRoot: string): Promise<HelpFiles> {
  try {
    const root = await realpath(webRoot);
    const help = await realpath(resolve(root, "help"));
    if (relative(root, help) !== "help") return NO_HELP;
    const manifest = await realpath(resolve(help, "manifest.json"));
    if (!inside(help, manifest)) return NO_HELP;
    const source = await readFile(manifest, "utf8");
    if (source.length > MAX_MANIFEST_BYTES) return NO_HELP;
    const loaded = manifestOf(JSON.parse(source));
    if (loaded === null) return NO_HELP;
    for (const name of loaded.files) {
      const file = await realpath(resolve(help, name));
      if (!inside(help, file) || !(await stat(file)).isFile()) return NO_HELP;
    }
    return loaded;
  } catch {
    // An image or development build without help is not a server failure. No path is logged.
    return NO_HELP;
  }
}

/**
 * The file below `help/` a request path (`/help/…`, raw, without query) names, or `undefined`.
 * The site uses clean URLs: `/help/use/faq` is `use/faq.html`, `/help/de/` is `de/index.html`.
 * The raw path is compared with the manifest's names, never decoded.
 */
export function helpFileFor(path: string, files: ReadonlySet<string>): string | undefined {
  if (!path.startsWith("/help/")) return undefined;
  const name = path.slice("/help/".length);
  const candidates =
    name === "" || name.endsWith("/") ? [`${name}index.html`] : [name, `${name}.html`];
  return candidates.find((candidate) => candidate !== "manifest.json" && files.has(candidate));
}
