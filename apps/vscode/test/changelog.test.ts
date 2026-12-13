import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { extensionChangelog, REPOSITORY_BLOB } from "../packaging/changelog";
import { REPO_ROOT } from "./helpers";

const SOURCE = [
  "# Changelog",
  "",
  "Template preamble with [a link](docs/README.md).",
  "",
  "## Unreleased",
  "",
  "## [1.2.3] - 2026-12-13",
  "",
  "### Added",
  "",
  "- A guide ([Upgrade](docs/operate/install.md#upgrade)), [the policy](./SECURITY.md),",
  "  [above](#unreleased) and [the site](https://example.org/x).",
  "",
  "## [1.2.2-rc.1] - 2026-12-01",
  "",
  "### Fixed",
  "",
  "- A fix.",
  "",
  "<!--",
  "## [x.y.z] - YYYY-MM-DD",
  "-->",
  "",
  "[1.2.2-rc.1]: https://github.com/c4visual/c4visual/releases/tag/v1.2.2-rc.1",
  "[local]: docs/operate/backup.md",
  "",
].join("\r\n");

/** Every link target of a Markdown text: inline links and reference definitions. */
const targets = (text: string): string[] => [
  ...[...text.matchAll(/\]\(([^)\s]+)\)/g)].map(([, target]) => target ?? ""),
  ...[...text.matchAll(/^\[[^\]]+\]:[ \t]*(\S+)/gm)].map(([, target]) => target ?? ""),
];

describe("the extension's CHANGELOG.md (the Marketplace's Changelog tab)", () => {
  test("holds the release sections only, from the newest on, without preamble or comments", () => {
    const changelog = extensionChangelog(SOURCE);
    expect(changelog).toMatch(
      /^# Changelog\n\nThe changes of each C4visual release\. [^\n]+\n\n## \[1\.2\.3\] - /,
    );
    expect(changelog).not.toContain("Unreleased\n");
    expect(changelog).not.toContain("preamble");
    expect(changelog).not.toContain("x.y.z");
    expect(changelog).toContain("## [1.2.2-rc.1] - 2026-12-01");
    expect(changelog).not.toContain("\r");
    expect(changelog.endsWith("\n")).toBe(true);
    expect(extensionChangelog(SOURCE)).toBe(changelog);
  });

  test("makes every relative link an absolute GitHub link on main, as the README's", () => {
    const changelog = extensionChangelog(SOURCE);
    expect(targets(changelog)).toEqual([
      `${REPOSITORY_BLOB}docs/operate/install.md#upgrade`,
      `${REPOSITORY_BLOB}SECURITY.md`,
      `${REPOSITORY_BLOB}CHANGELOG.md#unreleased`,
      "https://example.org/x",
      "https://github.com/c4visual/c4visual/releases/tag/v1.2.2-rc.1",
      `${REPOSITORY_BLOB}docs/operate/backup.md`,
    ]);
  });

  test("leaves no comment behind, also one inside another, and refuses an unclosed one", () => {
    const release = "## [1.0.0] - 2026-01-01\n\n### Fixed\n\n- A fix.\n";
    const nested = extensionChangelog(`${release}<!-- a <!-- b --> c -->\n<!<!---->--x-->\n`);
    expect(nested).not.toContain("<!--");
    expect(nested).toContain("- A fix.");
    expect(() => extensionChangelog(`${release}<!-- open\n`)).toThrow(/unclosed HTML comment/);
  });

  test("refuses a CHANGELOG.md without a release", () => {
    expect(() => extensionChangelog("# Changelog\n\n## Unreleased\n")).toThrow(/release section/);
  });

  test("the repository's CHANGELOG.md: its newest release first, every link absolute", () => {
    const source = readFileSync(join(REPO_ROOT, "CHANGELOG.md"), "utf8");
    const changelog = extensionChangelog(source);
    const newest = /^## \[\d+\.\d+\.\d+[^\]]*\][^\n]*/m.exec(source)?.[0];
    expect(newest).toBeDefined();
    expect(changelog.split("\n")[4]).toBe(newest);
    for (const target of targets(changelog)) expect(target, target).toMatch(/^https:\/\//);
    // Every relative link of the source is one of GitHub's on main now.
    const relative = targets(source).filter((target) => !/^https?:/.test(target));
    expect(relative.length).toBeGreaterThan(0);
  });
});
