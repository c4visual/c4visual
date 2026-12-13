import { unzipSync } from "fflate";
import { describe, expect, test } from "vitest";
import {
  contentTypesXml,
  type ExtensionManifest,
  MAX_TAGS,
  packVsix,
  shippedManifest,
  vsixTags,
} from "../packaging/vsix";

const encoder = new TextEncoder();
const manifest: ExtensionManifest = {
  name: "demo",
  version: "1.2.3",
  publisher: "acme",
  displayName: "%displayName%",
  description: "Tom & <Jerry>",
  engines: { vscode: "^1.91.0" },
  categories: ["Programming Languages"],
  contributes: { languages: [{ id: "demo" }] },
};
const files = [
  { path: "package.json", data: encoder.encode("{}") },
  { path: "LICENSE.txt", data: encoder.encode("MIT") },
  { path: "dist/extension.cjs", data: encoder.encode("exports.activate = () => {};") },
];

describe("packVsix", () => {
  test("writes the metadata first, then the extension's files sorted below extension/", () => {
    const entries = unzipSync(packVsix(manifest, { displayName: "Demo" }, [...files].reverse()));
    expect(Object.keys(entries)).toEqual([
      "extension.vsixmanifest",
      "[Content_Types].xml",
      "extension/LICENSE.txt",
      "extension/dist/extension.cjs",
      "extension/package.json",
    ]);
    const xml = new TextDecoder().decode(entries["extension.vsixmanifest"]);
    expect(xml).toContain(
      '<Identity Language="en-US" Id="demo" Version="1.2.3" Publisher="acme"/>',
    );
    expect(xml).toContain("<DisplayName>Demo</DisplayName>");
    expect(xml).toContain(
      '<Description xml:space="preserve">Tom &amp; &lt;Jerry&gt;</Description>',
    );
    expect(xml).toContain("<Tags>demo</Tags>");
  });

  test("names a README.md as the details asset, and only when the package has one", () => {
    const details = "Microsoft.VisualStudio.Services.Content.Details";
    const xmlOf = (pack: readonly { path: string; data: Uint8Array }[]) =>
      new TextDecoder().decode(unzipSync(packVsix(manifest, {}, pack))["extension.vsixmanifest"]);
    expect(xmlOf(files)).not.toContain(details);
    const withReadme = [...files, { path: "README.md", data: encoder.encode("# Demo\n") }];
    expect(xmlOf(withReadme)).toContain(
      `<Asset Type="${details}" Path="extension/README.md" Addressable="true"/>`,
    );
    expect(unzipSync(packVsix(manifest, {}, withReadme))["extension/README.md"]).toEqual(
      encoder.encode("# Demo\n"),
    );
  });

  test("writes the listing as vsce does: tags, links, banner and the icon as an asset", () => {
    const listed: ExtensionManifest = {
      ...manifest,
      keywords: ["Architecture", "demo"],
      icon: "media/icon.png",
      galleryBanner: { color: "#121312", theme: "dark" },
      repository: { url: "https://github.com/acme/demo.git" },
      bugs: { url: "https://github.com/acme/demo/issues" },
      homepage: "https://acme.example/demo",
      contributes: { languages: [{ id: "demo", extensions: [".dmo"] }] },
    };
    const icon = { path: "media/icon.png", data: new Uint8Array([0x89, 0x50]) };
    const entries = unzipSync(packVsix(listed, {}, [...files, icon]));
    const xml = new TextDecoder().decode(entries["extension.vsixmanifest"]);
    expect(xml).toContain("<Tags>architecture,demo,__ext_dmo</Tags>");
    for (const [id, value] of [
      ["Links.Source", "https://github.com/acme/demo.git"],
      ["Links.Getstarted", "https://github.com/acme/demo.git"],
      ["Links.GitHub", "https://github.com/acme/demo.git"],
      ["Links.Support", "https://github.com/acme/demo/issues"],
      ["Links.Learn", "https://acme.example/demo"],
      ["Branding.Color", "#121312"],
      ["Branding.Theme", "dark"],
    ])
      expect(xml).toContain(
        `<Property Id="Microsoft.VisualStudio.Services.${id}" Value="${value}"/>`,
      );
    expect(xml).toContain("<Icon>extension/media/icon.png</Icon>");
    expect(xml).toContain(
      '<Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/media/icon.png" Addressable="true"/>',
    );
    expect(entries["extension/media/icon.png"]).toEqual(icon.data);
    expect(new TextDecoder().decode(entries["[Content_Types].xml"])).toContain(
      '<Default Extension=".png" ContentType="image/png"/>',
    );
    // An icon the manifest names must be in the package.
    expect(() => packVsix(listed, {}, files)).toThrow(/media\/icon\.png/);
    // Without a listing the manifest stays as before.
    const plain = new TextDecoder().decode(
      unzipSync(packVsix(manifest, {}, files))["extension.vsixmanifest"],
    );
    expect(plain).not.toMatch(/Links\.|Branding\.|<Icon>|Icons\.Default/);
  });

  test("refuses more tags than the Marketplace takes", () => {
    const keywords = Array.from({ length: MAX_TAGS }, (_, index) => `word${index}`);
    expect(vsixTags({ ...manifest, keywords: keywords.slice(1) })).toHaveLength(MAX_TAGS);
    expect(() => vsixTags({ ...manifest, keywords })).toThrow(/more than 30 tags/);
  });

  test("names a CHANGELOG.md as the changelog asset, and only when the package has one", () => {
    const changelog = "Microsoft.VisualStudio.Services.Content.Changelog";
    const xmlOf = (pack: readonly { path: string; data: Uint8Array }[]) =>
      new TextDecoder().decode(unzipSync(packVsix(manifest, {}, pack))["extension.vsixmanifest"]);
    expect(xmlOf(files)).not.toContain(changelog);
    const withChangelog = [...files, { path: "CHANGELOG.md", data: encoder.encode("# C\n") }];
    expect(xmlOf(withChangelog)).toContain(
      `<Asset Type="${changelog}" Path="extension/CHANGELOG.md" Addressable="true"/>`,
    );
  });

  test("gives the same bytes for the same files", () => {
    expect(packVsix(manifest, {}, files)).toEqual(packVsix(manifest, {}, [...files].reverse()));
  });

  test("refuses node_modules, paths outside the folder, repeats and a missing manifest", () => {
    const with_ = (path: string) => [...files, { path, data: encoder.encode("") }];
    expect(() => packVsix(manifest, {}, with_("node_modules/x/index.js"))).toThrow(/node_modules/);
    expect(() => packVsix(manifest, {}, with_("dist/node_modules/x.js"))).toThrow(/node_modules/);
    expect(() => packVsix(manifest, {}, with_("../outside.txt"))).toThrow(/relative/);
    expect(() => packVsix(manifest, {}, with_("dist\\x.js"))).toThrow(/relative/);
    expect(() => packVsix(manifest, {}, with_("LICENSE.txt"))).toThrow(/twice/);
    expect(() => packVsix(manifest, {}, files.slice(1))).toThrow(/package\.json/);
  });

  test("refuses a file type without a content type", () => {
    expect(() => contentTypesXml(["dist/logo.gif"])).toThrow(/content type/);
  });
});

describe("shippedManifest", () => {
  test("drops the fields only the repository uses", () => {
    const source = {
      ...manifest,
      private: true,
      type: "module",
      exports: { ".": "./src/index.ts" },
      scripts: { build: "vite build" },
      dependencies: { "@c4visual/dsl": "workspace:*" },
      devDependencies: { vite: "^8.0.0" },
    };
    expect(shippedManifest(source)).toEqual(manifest);
  });
});
