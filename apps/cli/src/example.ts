import { isLocale, type Locale } from "@c4visual/i18n";
import type { FileSet } from "@c4visual/model";

/** Where the glob below finds the example, relative to this file. */
const EXAMPLE_PREFIX = "../../../examples/muster-fertigung/";

/**
 * Every file of `examples/muster-fertigung` (the golden fixture, README included) as text,
 * inlined by Vite at build time, so the bundle carries the example and needs no repository.
 */
const BUNDLED: Readonly<Record<string, string>> = import.meta.glob<string>(
  "../../../examples/muster-fertigung/**/*",
  { query: "?raw", import: "default", eager: true },
);

/**
 * The files of the Muster Fertigung example for `init --example`, POSIX paths relative to the
 * workspace root in path order, with LF line endings (as `.gitattributes` keeps them in git).
 * The content stays as it is in the repository: German, with its intended findings.
 */
export function exampleFiles(): FileSet {
  const entries = Object.entries(BUNDLED).map(([key, content]) => {
    if (!key.startsWith(EXAMPLE_PREFIX)) throw new Error(`Unexpected example file ${key}`);
    return [key.slice(EXAMPLE_PREFIX.length), content.replaceAll("\r\n", "\n")] as const;
  });
  if (entries.length === 0) throw new Error("The example workspace is not bundled");
  return new Map(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The example's `defaultLocale` (from its `c4visual.json`): the language of its content. */
export function exampleLocale(files: FileSet): Locale {
  const config = JSON.parse(files.get("c4visual.json") ?? "{}") as { defaultLocale?: unknown };
  const locale = config.defaultLocale;
  if (typeof locale !== "string" || !isLocale(locale)) {
    throw new Error("The example's c4visual.json has no supported defaultLocale");
  }
  return locale;
}
