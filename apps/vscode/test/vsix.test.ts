import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, inject, test } from "vitest";
import { bundledPackages } from "../../../scripts/license-notices.mjs";
import { SBOM_FILE, shippedGrammar, VSIX_BUDGET_BYTES } from "../packaging/build";
import { extensionChangelog } from "../packaging/changelog";
import { manifestNls } from "../packaging/nls";
import { BUNDLE_PATHS } from "../src/index";
import { differingFromDist, REPO_ROOT, readSourceManifest, text, unzip } from "./helpers";

// What `pnpm build` ships: the .vsix built once by test/vsix.setup.ts.
const vsix = inject("vsix");
const dist = inject("dist");
const modules = inject("modules");
const entries = unzip(vsix);
/** The shipped files of `BUNDLE_PATHS` (not the webview folder). */
const BUNDLES = Object.values(BUNDLE_PATHS).filter((path) => path.includes("."));

/** IBM Plex for the preview (`@c4visual/diagram-ui/theme.css`): the files its style sheet links. */
const FONTS = [
  "IBMPlexMono-Italic-Latin1.woff2",
  "IBMPlexMono-Italic-Latin2.woff2",
  "IBMPlexMono-Italic-Pi.woff2",
  "IBMPlexMono-Regular-Latin1.woff2",
  "IBMPlexMono-Regular-Latin2.woff2",
  "IBMPlexMono-Regular-Pi.woff2",
  "IBMPlexMono-SemiBold-Latin1.woff2",
  "IBMPlexMono-SemiBold-Latin2.woff2",
  "IBMPlexMono-SemiBold-Pi.woff2",
  "IBMPlexSans-Bold-Latin1.woff2",
  "IBMPlexSans-Bold-Latin2.woff2",
  "IBMPlexSans-Bold-Pi.woff2",
  "IBMPlexSans-Medium-Latin1.woff2",
  "IBMPlexSans-Medium-Latin2.woff2",
  "IBMPlexSans-Medium-Pi.woff2",
  "IBMPlexSans-Regular-Latin1.woff2",
  "IBMPlexSans-Regular-Latin2.woff2",
  "IBMPlexSans-Regular-Pi.woff2",
  "IBMPlexSans-SemiBold-Latin1.woff2",
  "IBMPlexSans-SemiBold-Latin2.woff2",
  "IBMPlexSans-SemiBold-Pi.woff2",
];

describe("the .vsix", () => {
  test("holds the manifests, the nls files, the bundles and the notices, and no node_modules", () => {
    expect(Object.keys(entries)).toEqual([
      "extension.vsixmanifest",
      "[Content_Types].xml",
      "extension/CHANGELOG.md",
      "extension/LICENSE.txt",
      "extension/README.md",
      "extension/THIRD-PARTY-NOTICES.txt",
      `extension/${SBOM_FILE}`,
      "extension/dist/c4visual.tmLanguage.json",
      "extension/dist/extension.cjs",
      "extension/dist/server.cjs",
      ...FONTS.map((font) => `extension/dist/webview/${font}`),
      "extension/dist/webview/main.css",
      "extension/dist/webview/main.js",
      "extension/language-configuration.json",
      "extension/media/icon.png",
      "extension/package.json",
      "extension/package.nls.de.json",
      "extension/package.nls.json",
    ]);
    expect(Object.keys(entries).filter((path) => path.includes("node_modules"))).toEqual([]);
    expect(BUNDLES.length).toBeGreaterThan(0);
    expect(differingFromDist(entries, dist, BUNDLES)).toEqual([]);
    expect(text(entries, "extension/LICENSE.txt")).toBe(
      readFileSync(join(REPO_ROOT, "LICENSE"), "utf8"),
    );
  });

  test("ships README.md as the details page: what it does, how to install it, the guide", () => {
    const readme = text(entries, "extension/README.md");
    expect(readme).toBe(readFileSync(join(REPO_ROOT, "apps/vscode/README.md"), "utf8"));
    expect(readme).not.toContain("\r");
    expect(readme).toMatch(/^# C4visual for VS Code\n/);
    expect(readme).toContain("Install from VSIX…");
    expect(readme).toContain("code --install-extension c4visual-vscode-<version>.vsix");
    // Relative links lead nowhere inside VS Code: the guide is linked on GitHub, and
    // scripts/docs.test.mjs checks that the anchor names one of the guide's headings.
    expect(readme).toContain(
      "https://github.com/c4visual/c4visual/blob/main/docs/model/expert-tools.md#3-vs-code",
    );
    expect(readme).not.toMatch(/\]\((?!https:)/);
    expect(text(entries, "extension.vsixmanifest")).toContain(
      '<Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>',
    );
  });

  test("ships the release sections of CHANGELOG.md as the Marketplace's Changelog tab", () => {
    const changelog = text(entries, "extension/CHANGELOG.md");
    expect(changelog).toBe(
      extensionChangelog(readFileSync(join(REPO_ROOT, "CHANGELOG.md"), "utf8")),
    );
    expect(changelog).toMatch(/^# Changelog\n\n[^\n]+\n\n## \[\d+\.\d+\.\d+/);
    expect(changelog).not.toMatch(/\]\((?!https:)/);
    expect(text(entries, "extension.vsixmanifest")).toContain(
      '<Asset Type="Microsoft.VisualStudio.Services.Content.Changelog" Path="extension/CHANGELOG.md" Addressable="true"/>',
    );
  });

  test("the bundle check names a shipped bundle that differs from dist/ or is missing", () => {
    const [changed, missing] = BUNDLES;
    if (changed === undefined || missing === undefined) throw new Error("two bundles expected");
    // One flipped byte at the end, where a prefix comparison would not look.
    const flipped = entries[`extension/${changed}`]?.slice() ?? new Uint8Array();
    flipped[flipped.length - 1] = (flipped.at(-1) ?? 0) ^ 1;
    const altered = { ...entries, [`extension/${changed}`]: flipped };
    delete altered[`extension/${missing}`];
    expect(differingFromDist(altered, dist, BUNDLES)).toEqual([changed, missing]);
  });

  test("ships the generated TextMate grammar with the text block and integer rules", () => {
    const grammar = text(entries, `extension/${BUNDLE_PATHS.grammar}`);
    expect(JSON.parse(grammar)).toEqual(shippedGrammar());
    expect(grammar).not.toContain("\r");
  });

  test("is the production build, as `pnpm build` ships it, also from a test run", () => {
    // A warning only React's development build holds.
    expect(text(entries, "extension/dist/webview/main.js")).not.toContain("Each child in a list");
  });

  test("stays under the size budget", () => {
    expect(statSync(vsix).size).toBeLessThan(VSIX_BUDGET_BYTES);
  });

  test("ships the manifest without the repository's fields, and every file it names", () => {
    const source = readSourceManifest();
    const shipped = JSON.parse(text(entries, "extension/package.json"));
    for (const field of [
      "private",
      "type",
      "exports",
      "scripts",
      "dependencies",
      "devDependencies",
    ]) {
      expect(shipped, field).not.toHaveProperty(field);
    }
    expect(shipped.contributes).toEqual(source.contributes);
    expect(shipped.activationEvents).toEqual(source.activationEvents);
    expect(shipped.capabilities).toEqual(source.capabilities);
    const named = [
      shipped.main,
      ...shipped.contributes.languages.map(
        (language: { configuration: string }) => language.configuration,
      ),
      ...shipped.contributes.grammars.map((grammar: { path: string }) => grammar.path),
    ];
    for (const path of named) {
      expect(path.startsWith("./"), path).toBe(true);
      expect(entries[`extension/${path.slice(2)}`], path).toBeDefined();
    }
  });

  test("carries the nls files of packages/i18n", () => {
    expect(JSON.parse(text(entries, "extension/package.nls.json"))).toEqual(manifestNls("en"));
    expect(JSON.parse(text(entries, "extension/package.nls.de.json"))).toEqual(manifestNls("de"));
  });

  test("names the manifest's identity, engine and license in extension.vsixmanifest", () => {
    const source = readSourceManifest();
    const xml = text(entries, "extension.vsixmanifest");
    expect(xml).toContain(
      `<Identity Language="en-US" Id="${source.name}" Version="${source.version}" Publisher="${source.publisher}"/>`,
    );
    expect(xml).toContain(
      `<Property Id="Microsoft.VisualStudio.Code.Engine" Value="${source.engines.vscode}"/>`,
    );
    expect(xml).toContain("<DisplayName>C4visual</DisplayName>");
    expect(xml).toContain(`<Description xml:space="preserve">${manifestNls("en").description}`);
    expect(xml).toContain(
      'Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json"',
    );
    expect(xml).toContain('Path="extension/LICENSE.txt"');
    // The listing (ADR-0047): the icon, the links and the banner of the source manifest.
    expect(xml).toContain(`<Icon>extension/${source.icon}</Icon>`);
    expect(xml).toContain(
      `<Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/${source.icon}" Addressable="true"/>`,
    );
    expect(entries[`extension/${source.icon}`]).toEqual(
      new Uint8Array(readFileSync(join(REPO_ROOT, "apps/vscode", source.icon))),
    );
    expect(xml).toContain(
      `<Property Id="Microsoft.VisualStudio.Services.Links.Source" Value="${source.repository.url}"/>`,
    );
    expect(xml).toContain(
      `<Property Id="Microsoft.VisualStudio.Services.Branding.Color" Value="${source.galleryBanner.color}"/>`,
    );
    expect(xml).toMatch(/<Tags>c4visual,c4v,[^<]*,__ext_c4v<\/Tags>/);
    const types = text(entries, "[Content_Types].xml");
    for (const extension of [
      ".cjs",
      ".css",
      ".js",
      ".json",
      ".md",
      ".png",
      ".txt",
      ".vsixmanifest",
      ".woff2",
    ]) {
      expect(types).toContain(`<Default Extension="${extension}" `);
    }
  });

  test("lists every npm package the bundles contain in THIRD-PARTY-NOTICES.txt", () => {
    const notices = text(entries, "extension/THIRD-PARTY-NOTICES.txt");
    const index = notices.slice(notices.indexOf("Packages ("), notices.indexOf("\n\n\n"));
    const listed = index
      .split("\n")
      .slice(2)
      .map((line) => line.trim().split(" ").slice(0, 2).join("@"));
    const bundled = bundledPackages(Object.values(modules).flat()).map(
      (pkg) => `${pkg.name}@${pkg.version}`,
    );
    expect(listed).toEqual(bundled);
    const sbom = JSON.parse(text(entries, `extension/${SBOM_FILE}`));
    expect(
      sbom.components
        .map(
          (component: { name: string; version: string }) =>
            `${component.name}@${component.version}`,
        )
        .sort(),
    ).toEqual([...bundled].sort());
    expect(readFileSync(join(dist, SBOM_FILE), "utf8")).toBe(
      text(entries, `extension/${SBOM_FILE}`),
    );
    const names = listed.map((entry) => entry.slice(0, entry.lastIndexOf("@")));
    for (const name of [
      "langium",
      "chevrotain",
      "vscode-languageclient",
      "vscode-languageserver",
      // The preview: ELK in the server, React and React Flow in the webview, IBM Plex's files.
      "elkjs",
      "react",
      "react-dom",
      "@xyflow/react",
      "@ibm/plex-sans",
      "@ibm/plex-mono",
    ]) {
      expect(names).toContain(name);
    }
    // Build tools and the workspace's own packages are not shipped.
    for (const name of ["vite", "fflate", "vitest", "rolldown"]) expect(names).not.toContain(name);
    expect(names.some((name) => name.startsWith("@c4visual/"))).toBe(false);
    expect(notices).toMatch(/\nlangium 4\.\d+\.\d+\nLicense: MIT\n/);
    // IBM Plex ships unmodified under OFL-1.1 with its license text (ADR-0019, Update 2026-11-12).
    expect(notices).toMatch(/\n@ibm\/plex-sans \S+\nLicense: OFL-1\.1\n/);
    expect(notices).toMatch(/\n@ibm\/plex-mono \S+\nLicense: OFL-1\.1\n/);
    expect(notices).toContain("SIL OPEN FONT LICENSE Version 1.1");
    expect(notices).not.toContain("\r");
  });
});
