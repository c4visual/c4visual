/** What the preview's page needs from the webview and the extension. */
export interface PreviewHtmlOptions {
  /** `webview.cspSource`: the origin the webview serves the extension's files from. */
  readonly cspSource: string;
  /** `webview.asWebviewUri(…)` of the preview's script and style sheet. */
  readonly scriptUri: string;
  readonly styleUri: string;
  /** A fresh random value per page: only the script that carries it runs. */
  readonly nonce: string;
  /** The UI language (`<html lang>`); the webview's texts follow it. */
  readonly lang: string;
  /** VS Code's theme is dark (`isDarkTheme`): the page starts with the dark tokens. */
  readonly dark: boolean;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * The content security policy of the preview: nothing by default; styles, images and fonts only
 * from the extension's own files, scripts only with the page's nonce. No remote resources, no
 * `unsafe-eval`, no `unsafe-inline` (`apps/vscode/CLAUDE.md`); the canvas sets its styles through
 * the DOM (`element.style`), which `style-src` does not restrict.
 */
export function previewCsp(cspSource: string, nonce: string): string {
  return [
    "default-src 'none'",
    `style-src ${cspSource}`,
    `img-src ${cspSource} data:`,
    `font-src ${cspSource}`,
    `script-src 'nonce-${nonce}'`,
  ].join("; ");
}

/**
 * The preview's page: the CSP, the style sheet, `#root` for the webview's script
 * (`src/webview/main.tsx`) and the script. `<html>` carries the language and, for a dark theme,
 * the class `dark` of the design tokens.
 */
export function previewHtml(options: PreviewHtmlOptions): string {
  const attribute = (value: string) => `"${escapeHtml(value)}"`;
  const csp = previewCsp(options.cspSource, options.nonce);
  return [
    "<!doctype html>",
    `<html lang=${attribute(options.lang)}${options.dark ? ' class="dark"' : ""}>`,
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content=${attribute(csp)}>`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<link rel="stylesheet" href=${attribute(options.styleUri)}>`,
    "</head>",
    "<body>",
    '<div id="root"></div>',
    `<script type="module" nonce=${attribute(options.nonce)} src=${attribute(options.scriptUri)}></script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
