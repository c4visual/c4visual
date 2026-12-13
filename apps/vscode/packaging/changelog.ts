/** Where a relative link of the repository's Markdown leads from inside the `.vsix`. */
export const REPOSITORY_BLOB = "https://github.com/c4visual/c4visual/blob/main/";

/** The first release heading of CHANGELOG.md: `## [0.4.0] - 2026-12-13`, never `## Unreleased`. */
const RELEASE_HEADING = /^## \[\d+\.\d+\.\d+[^\]]*\]/m;

/**
 * A link target as it works outside the repository: absolute addresses stay, an anchor of the
 * file itself and a path from the repository root (CHANGELOG.md lies there) become GitHub links on
 * `main`, as the README's links are.
 */
function absoluteLink(target: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return target;
  if (target.startsWith("#")) return `${REPOSITORY_BLOB}CHANGELOG.md${target}`;
  return `${REPOSITORY_BLOB}${target.replace(/^\.\//, "")}`;
}

/**
 * The `CHANGELOG.md` the `.vsix` ships, the Marketplace's Changelog tab (ADR-0047), from the
 * repository's: its release sections only, from the first `## [x.y.z]` heading on (no template
 * preamble, no Unreleased section, no HTML comment such as the release template at the end), and
 * every relative link, inline or a reference definition, made absolute. Deterministic: the same
 * file gives the same text.
 */
export function extensionChangelog(source: string): string {
  // Comments are removed until none is left (a comment inside a comment leaves its own end
  // behind after one pass); an unclosed one is refused rather than shipped.
  let text = source.replaceAll("\r\n", "\n");
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(/<!--[\s\S]*?-->\n?/g, "");
  }
  if (text.includes("<!--")) throw new Error("CHANGELOG.md has an unclosed HTML comment");
  const start = text.search(RELEASE_HEADING);
  if (start === -1) throw new Error("CHANGELOG.md has no release section");
  const body = text
    .slice(start)
    .replace(/\]\(([^)\s]+)\)/g, (_, target: string) => `](${absoluteLink(target)})`)
    .replace(
      /^(\[[^\]]+\]:[ \t]*)(\S+)/gm,
      (_, label: string, target: string) => `${label}${absoluteLink(target)}`,
    );
  return [
    "# Changelog",
    "",
    "The changes of each C4visual release. The extension's version is the release's.",
    "",
    body.trimEnd(),
    "",
  ].join("\n");
}
