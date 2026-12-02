import type { Plugin, Rolldown } from "vite";

/**
 * Fonts load from the app's own origin only (ADR-0019; the CSP of
 * apps/server/src/web/security-headers.ts): fails `vite build` when an emitted stylesheet has an
 * `@font-face` source or an `@import` that points anywhere else. Runs on every build, so the
 * Docker image (CI jobs `docker` and `e2e`) cannot ship a CDN font. Tests:
 * test/fonts.test.ts.
 */
export function sameOriginFonts(): Plugin {
  return {
    name: "c4visual:same-origin-fonts",
    apply: "build",
    // After Vite's own CSS plugin has emitted the final stylesheets.
    enforce: "post",
    generateBundle(_options, bundle) {
      const problems = foreignFontUrlsInBundle(bundle);
      if (problems.length > 0) {
        this.error(
          "Fonts must load from the app's own origin (ADR-0019), but the build references:\n" +
            problems.map((problem) => `  ${problem}`).join("\n"),
        );
      }
    },
  };
}

/** `<file>: <url>` for every foreign font URL in the stylesheets of a bundle. */
export function foreignFontUrlsInBundle(bundle: Rolldown.OutputBundle): string[] {
  const problems: string[] = [];
  for (const file of Object.values(bundle)) {
    if (file.type !== "asset" || !file.fileName.endsWith(".css")) continue;
    const css =
      typeof file.source === "string" ? file.source : new TextDecoder().decode(file.source);
    for (const url of foreignFontUrls(css)) problems.push(`${file.fileName}: ${url}`);
  }
  return problems.sort();
}

const URL_FUNCTION = /url\(\s*(["']?)(.*?)\1\s*\)/g;
const IMPORT = /@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1/g;

/**
 * The `@font-face` source URLs and `@import` URLs of a stylesheet that leave the page's origin:
 * any `scheme:` URL (`https:`, and `data:`, which the CSP blocks for fonts) and protocol-relative
 * `//host` URLs. Relative and root-relative URLs (`./files/…`, `/assets/…`) pass. Other `url()`s,
 * such as images, are not fonts and are left to the CSP.
 */
export function foreignFontUrls(css: string): string[] {
  const urls: string[] = [];
  for (const [rule] of css.matchAll(/@font-face\s*\{[^}]*\}/g)) {
    for (const match of rule.matchAll(URL_FUNCTION)) urls.push(match[2] ?? "");
  }
  for (const match of css.matchAll(IMPORT)) urls.push(match[2] ?? "");
  return urls.filter((url) => /^\s*([a-z][a-z0-9+.-]*:|[/\\]{2})/i.test(url));
}
