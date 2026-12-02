import type { Plugin, Rolldown } from "vite";
import { EMBEDDED_FILES } from "../../../scripts/embedded-licenses.mjs";

/**
 * Every font file the SPA ships has a checked license: fails `vite build` when the bundle
 * holds a font file that is neither one of IBM's Plex packages (ADR-0019) nor a file named in
 * `EMBEDDED_FILES` of scripts/embedded-licenses.mjs (ADR-0019, ADR-0027), and names it.
 * `pnpm check-licenses` reads one license per package, so it cannot see a font under another
 * license inside a package; this guard catches a new one when it reaches the bundle. Runs on every
 * build, so the Docker image (CI jobs `docker` and `e2e`) cannot ship it. Tests:
 * test/font-license-guard.test.ts.
 */
export function fontLicenseGuard(checked: readonly CheckedFile[] = EMBEDDED_FILES): Plugin {
  return {
    name: "c4visual:font-license-guard",
    apply: "build",
    // After Vite's asset and CSS plugins have emitted the font files.
    enforce: "post",
    generateBundle(_options, bundle) {
      const problems = uncheckedFonts(bundle, checked);
      if (problems.length > 0) {
        this.error(
          "Every font file the build ships needs a checked license: IBM Plex (ADR-0019) or a file " +
            "named in scripts/embedded-licenses.mjs (ADR-0027), but the build emits:\n" +
            problems.map((problem) => `  ${problem}`).join("\n") +
            "\nRecord a decision and add the file to scripts/embedded-licenses.mjs, or drop it.",
        );
      }
    },
  };
}

/** A file inside a package whose license has been checked: an entry of `EMBEDDED_FILES`. */
export interface CheckedFile {
  /** Exact package name. */
  readonly package: string;
  /** The file's path inside the package folder, with forward slashes. */
  readonly file: string;
}

/** The packages whose font files ADR-0019 allows as a whole: IBM's own Plex packages. */
export const PLEX_PACKAGES: readonly string[] = ["@ibm/plex-mono", "@ibm/plex-sans"];

const FONT_FILE = /\.(ttf|otf|woff2?|eot)$/i;

/**
 * Whether an emitted asset is a font file: by its extension (`.ttf`, `.otf`, `.woff`, `.woff2`,
 * `.eot`), or an SVG font (an `.svg` holding a `<font>` element; other SVGs are images).
 */
export function isFontAsset(asset: Pick<Rolldown.OutputAsset, "fileName" | "source">): boolean {
  if (FONT_FILE.test(asset.fileName)) return true;
  if (!/\.svg$/i.test(asset.fileName)) return false;
  const svg =
    typeof asset.source === "string" ? asset.source : new TextDecoder().decode(asset.source);
  return /<font[\s>]/.test(svg);
}

/**
 * The package and the path inside it of a source file: the part after the last `node_modules`
 * (`@scope/name` for a scoped package), without a query or hash. `undefined` for a file outside
 * `node_modules`, such as one of the app's own.
 */
export function packageFile(source: string): CheckedFile | undefined {
  const path = source.replaceAll("\\", "/").replace(/[?#].*$/, "");
  const at = path.lastIndexOf("node_modules/");
  if (at === -1) return undefined;
  const parts = path.slice(at + "node_modules/".length).split("/");
  const length = parts[0]?.startsWith("@") ? 2 : 1;
  const name = parts.slice(0, length).join("/");
  const file = parts.slice(length).join("/");
  if (parts.length <= length || name === "" || file === "") return undefined;
  return { package: name, file };
}

/** Whether a font's source file has a checked license: IBM Plex, or a named file. */
export function isCheckedFont(source: string, checked: readonly CheckedFile[]): boolean {
  const owner = packageFile(source);
  if (owner === undefined) return false;
  if (PLEX_PACKAGES.includes(owner.package)) return true;
  return checked.some((entry) => entry.package === owner.package && entry.file === owner.file);
}

/**
 * `<file> (<source>)` for every emitted font file whose source has no checked license, and
 * `<file> (no source file)` for one Vite cannot trace to a file. Sorted.
 */
export function uncheckedFonts(
  bundle: Rolldown.OutputBundle,
  checked: readonly CheckedFile[] = EMBEDDED_FILES,
): string[] {
  const problems: string[] = [];
  for (const file of Object.values(bundle)) {
    if (file.type !== "asset" || !isFontAsset(file)) continue;
    // A file referenced with two queries (`bpmn.eot?…` and `bpmn.eot?…#iefix`) is listed twice.
    const sources = new Set(file.originalFileNames ?? []);
    if (sources.size === 0) problems.push(`${file.fileName} (no source file)`);
    for (const source of sources) {
      if (!isCheckedFont(source, checked)) problems.push(`${file.fileName} (${source})`);
    }
  }
  return problems.sort();
}
