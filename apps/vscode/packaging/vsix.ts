import { posix } from "node:path";
import { type Zippable, zipSync } from "fflate";
import { resolveNls } from "./nls";

/** A file of the extension, by its path inside the extension folder (`dist/server.cjs`). */
export interface ExtensionFile {
  readonly path: string;
  readonly data: Uint8Array;
}

/** The parts of the extension manifest (`package.json`) the `.vsix` metadata names. */
export interface ExtensionManifest {
  readonly name: string;
  readonly version: string;
  readonly publisher: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly categories?: readonly string[];
  /** The listing's search words: the `.vsix` tags, before the language ids. */
  readonly keywords?: readonly string[];
  /** The listing's icon, a PNG inside the extension folder (`media/icon.png`). */
  readonly icon?: string;
  readonly galleryBanner?: { readonly color?: string; readonly theme?: "dark" | "light" };
  readonly repository?: { readonly url: string };
  readonly bugs?: { readonly url: string };
  readonly homepage?: string;
  readonly engines: { readonly vscode: string };
  readonly contributes?: {
    readonly languages?: readonly {
      readonly id: string;
      readonly extensions?: readonly string[];
    }[];
  };
  readonly [field: string]: unknown;
}

/** The `.vsix` folder that holds the extension, as VS Code installs it. */
export const EXTENSION_FOLDER = "extension";
/** The license file inside the extension folder (the repository's LICENSE). */
export const LICENSE_FILE = "LICENSE.txt";
/** The third-party notices inside the extension folder. */
export const NOTICES_FILE = "THIRD-PARTY-NOTICES.txt";
/**
 * The details page inside the extension folder (`apps/vscode/README.md`): VS Code shows it
 * after "Install from VSIX…".
 */
export const README_FILE = "README.md";
/** The Marketplace's Changelog tab inside the extension folder (`extensionChangelog`). */
export const CHANGELOG_FILE = "CHANGELOG.md";

/**
 * Fields of `apps/vscode/package.json` that only the repository uses (pnpm, turbo, the source
 * exports): the `.vsix` manifest leaves them out, so no `workspace:*` dependency leaves the
 * repository. Everything the extension runs is bundled.
 */
const REPOSITORY_FIELDS = [
  "private",
  "type",
  "exports",
  "scripts",
  "dependencies",
  "devDependencies",
];

/** The manifest the `.vsix` ships: the source manifest without {@link REPOSITORY_FIELDS}. */
export function shippedManifest(source: ExtensionManifest): ExtensionManifest {
  const manifest: Record<string, unknown> = { ...source };
  for (const field of REPOSITORY_FIELDS) delete manifest[field];
  return manifest as ExtensionManifest;
}

/**
 * Content types by file extension (`[Content_Types].xml` of the Open Packaging Conventions,
 * which the `.vsix` format follows). A file with another extension is refused, so the table
 * grows with the package's contents.
 */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".cjs": "application/javascript",
  ".css": "text/css",
  ".js": "application/javascript",
  ".json": "application/json",
  ".md": "text/markdown",
  ".png": "image/png",
  ".txt": "text/plain",
  ".vsixmanifest": "text/xml",
  ".woff2": "font/woff2",
};

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** `[Content_Types].xml`: one `Default` per file extension in the package, sorted. */
export function contentTypesXml(paths: readonly string[]): string {
  const extensions = new Set([".vsixmanifest"]);
  for (const path of paths) {
    const extension = posix.extname(path).toLowerCase();
    if (!(extension in CONTENT_TYPES)) throw new Error(`no content type for ${path}`);
    extensions.add(extension);
  }
  const defaults = [...extensions]
    .sort()
    .map(
      (extension) =>
        `  <Default Extension="${escapeXml(extension)}" ContentType="${CONTENT_TYPES[extension]}"/>`,
    );
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    ...defaults,
    "</Types>",
    "",
  ].join("\n");
}

/** The most tags the Marketplace takes for one extension. */
export const MAX_TAGS = 30;

/**
 * The `.vsix` tags, as `@vscode/vsce` derives them: the manifest's keywords, then each language
 * id and `__ext_<extension>` for each file extension a language claims (VS Code asks the
 * Marketplace by that tag which extension to recommend for an opened `.c4v` file). Lower case,
 * without repeats; more than {@link MAX_TAGS} is refused, as the Marketplace refuses them.
 */
export function vsixTags(manifest: ExtensionManifest): string[] {
  const languages = manifest.contributes?.languages ?? [];
  const tags = [
    ...(manifest.keywords ?? []),
    ...languages.map((language) => language.id),
    ...languages.flatMap((language) =>
      (language.extensions ?? []).map((extension) => `__ext_${extension.replace(/^\./, "")}`),
    ),
  ].map((tag) => tag.toLowerCase());
  const unique = [...new Set(tags)];
  if (unique.length > MAX_TAGS) throw new Error(`more than ${MAX_TAGS} tags: ${unique.length}`);
  return unique;
}

/**
 * `extension.vsixmanifest`: the package's identity, the VS Code engine, the listing (tags,
 * categories, the links to the repository, the issues and the guide, the banner colours, the
 * icon) and its assets (the manifest, the license, the details page, the icon), as `@vscode/vsce`
 * writes it, so the Visual Studio Marketplace shows the listing (ADR-0047).
 * `nls` resolves `%key%` placeholders of the display name and the description (the English texts,
 * `package.nls.json`). `withReadme` adds {@link README_FILE} as the details asset and
 * `withChangelog` {@link CHANGELOG_FILE} as the changelog asset, as vsce does for a package with
 * either file.
 */
export function vsixManifestXml(
  manifest: ExtensionManifest,
  nls: Readonly<Record<string, string>>,
  withReadme = false,
  withChangelog = false,
): string {
  const text = (value: string | undefined, fallback: string) =>
    escapeXml(resolveNls(value ?? fallback, nls));
  const property = (id: string, value: string) =>
    `      <Property Id="${id}" Value="${escapeXml(value)}"/>`;
  const asset = (type: string, file: string) =>
    `    <Asset Type="${type}" Path="${EXTENSION_FOLDER}/${file}" Addressable="true"/>`;
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">',
    "  <Metadata>",
    `    <Identity Language="en-US" Id="${escapeXml(manifest.name)}" Version="${escapeXml(manifest.version)}" Publisher="${escapeXml(manifest.publisher)}"/>`,
    `    <DisplayName>${text(manifest.displayName, manifest.name)}</DisplayName>`,
    `    <Description xml:space="preserve">${text(manifest.description, "")}</Description>`,
    `    <Tags>${escapeXml(vsixTags(manifest).join(","))}</Tags>`,
    `    <Categories>${escapeXml((manifest.categories ?? []).join(","))}</Categories>`,
    "    <GalleryFlags>Public</GalleryFlags>",
    "    <Properties>",
    property("Microsoft.VisualStudio.Code.Engine", manifest.engines.vscode),
    property("Microsoft.VisualStudio.Code.ExtensionDependencies", ""),
    property("Microsoft.VisualStudio.Code.ExtensionPack", ""),
    property("Microsoft.VisualStudio.Code.ExtensionKind", "workspace"),
    property("Microsoft.VisualStudio.Code.LocalizedLanguages", ""),
    ...(manifest.repository
      ? [
          property("Microsoft.VisualStudio.Services.Links.Source", manifest.repository.url),
          property("Microsoft.VisualStudio.Services.Links.Getstarted", manifest.repository.url),
          property("Microsoft.VisualStudio.Services.Links.GitHub", manifest.repository.url),
        ]
      : []),
    ...(manifest.bugs
      ? [property("Microsoft.VisualStudio.Services.Links.Support", manifest.bugs.url)]
      : []),
    ...(manifest.homepage
      ? [property("Microsoft.VisualStudio.Services.Links.Learn", manifest.homepage)]
      : []),
    ...(manifest.galleryBanner?.color
      ? [property("Microsoft.VisualStudio.Services.Branding.Color", manifest.galleryBanner.color)]
      : []),
    ...(manifest.galleryBanner?.theme
      ? [property("Microsoft.VisualStudio.Services.Branding.Theme", manifest.galleryBanner.theme)]
      : []),
    property("Microsoft.VisualStudio.Services.GitHubFlavoredMarkdown", "true"),
    property("Microsoft.VisualStudio.Services.Content.Pricing", "Free"),
    "    </Properties>",
    `    <License>${EXTENSION_FOLDER}/${LICENSE_FILE}</License>`,
    ...(manifest.icon ? [`    <Icon>${EXTENSION_FOLDER}/${escapeXml(manifest.icon)}</Icon>`] : []),
    "  </Metadata>",
    "  <Installation>",
    '    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>',
    "  </Installation>",
    "  <Dependencies/>",
    "  <Assets>",
    asset("Microsoft.VisualStudio.Code.Manifest", "package.json"),
    asset("Microsoft.VisualStudio.Services.Content.License", LICENSE_FILE),
    ...(withReadme ? [asset("Microsoft.VisualStudio.Services.Content.Details", README_FILE)] : []),
    ...(withChangelog
      ? [asset("Microsoft.VisualStudio.Services.Content.Changelog", CHANGELOG_FILE)]
      : []),
    ...(manifest.icon
      ? [asset("Microsoft.VisualStudio.Services.Icons.Default", manifest.icon)]
      : []),
    "  </Assets>",
    "</PackageManifest>",
    "",
  ].join("\n");
}

/**
 * The time stamp of every zip entry: fixed, so the same files give the same `.vsix` byte for byte
 * (root CLAUDE.md invariant 2). Built from local fields, as zip stores local DOS times, so it is
 * the same in every time zone.
 */
const ENTRY_TIME = new Date(1980, 0, 1, 0, 0, 0);

/**
 * The `.vsix`: a zip with `extension.vsixmanifest`, `[Content_Types].xml` and the extension's
 * files below `extension/`, sorted by path. Our own writer instead of `@vscode/vsce`, whose
 * `@vscode/vsce-sign` has a proprietary license (ADR-0014).
 * `files` must hold `package.json` (the {@link shippedManifest}), the license file, the
 * manifest's icon when it names one, and no `node_modules`.
 */
export function packVsix(
  manifest: ExtensionManifest,
  nls: Readonly<Record<string, string>>,
  files: readonly ExtensionFile[],
): Uint8Array {
  const paths = files.map((file) => file.path);
  for (const path of paths) {
    if (path.startsWith("/") || path.includes("\\") || path.split("/").includes("..")) {
      throw new Error(`not a relative POSIX path: ${path}`);
    }
    if (path.split("/").includes("node_modules")) {
      throw new Error(`the .vsix bundles its dependencies; ${path} is in node_modules`);
    }
  }
  if (new Set(paths).size !== paths.length) throw new Error("a path appears twice");
  for (const required of [
    "package.json",
    LICENSE_FILE,
    ...(manifest.icon ? [manifest.icon] : []),
  ]) {
    if (!paths.includes(required)) throw new Error(`the .vsix needs ${required}`);
  }
  const encoder = new TextEncoder();
  const entries: Zippable = {
    "extension.vsixmanifest": encoder.encode(
      vsixManifestXml(manifest, nls, paths.includes(README_FILE), paths.includes(CHANGELOG_FILE)),
    ),
    "[Content_Types].xml": encoder.encode(contentTypesXml(paths)),
  };
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    entries[`${EXTENSION_FOLDER}/${file.path}`] = file.data;
  }
  return zipSync(entries, { level: 9, mtime: ENTRY_TIME });
}
