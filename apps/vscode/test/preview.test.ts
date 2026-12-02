// The preview's page, its CSP and the pure parts of its protocol: the strict CSP (no
// remote resource, no `unsafe-eval`), the page's escaping and theme class, the request names
// against the dsl's, the answers and messages the extension and the webview accept, the collapsed
// groups of a view request and a chevron's toggle, light or dark per VS Code theme kind,
// and `uiLocale`. The built script itself is checked in bundles.test.ts.
import { DECLARATION_AT_REQUEST as DSL_DECLARATION_AT } from "@c4visual/dsl/lsp";
import { describe, expect, test } from "vitest";
import { uiLocale } from "../src/locale";
import { previewCsp, previewHtml } from "../src/preview-html";
import {
  COLOR_THEME_KIND,
  isDarkTheme,
  isHostMessage,
  isWebviewMessage,
} from "../src/preview-messages";
import {
  DECLARATION_AT_REQUEST,
  declarationKey,
  MAX_COLLAPSED_GROUPS,
  readCollapsed,
  toggledGroups,
} from "../src/protocol";

const CSP_SOURCE = "https://file+.vscode-resource.vscode-cdn.net";

describe("preview page", () => {
  const options = {
    cspSource: CSP_SOURCE,
    scriptUri: `${CSP_SOURCE}/ext/dist/webview/main.js`,
    styleUri: `${CSP_SOURCE}/ext/dist/webview/main.css`,
    nonce: "bm9uY2U=",
    lang: "de",
    dark: false,
  };

  test("allows only the extension's files and the nonce's script", () => {
    expect(previewCsp(options.cspSource, options.nonce)).toBe(
      [
        "default-src 'none'",
        `style-src ${options.cspSource}`,
        `img-src ${options.cspSource} data:`,
        `font-src ${options.cspSource}`,
        "script-src 'nonce-bm9uY2U='",
      ].join("; "),
    );
  });

  test("the CSP allows no remote resource, no unsafe-eval and no inline code", () => {
    const csp = previewCsp(options.cspSource, options.nonce);
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toContain("unsafe-inline");
    const directives = new Map(
      csp.split("; ").map((directive) => {
        const [name = "", ...sources] = directive.split(" ");
        return [name, sources] as const;
      }),
    );
    expect(directives.get("default-src")).toEqual(["'none'"]);
    // No connect-src, frame-src, worker-src or others: they fall back to `default-src 'none'`.
    expect([...directives.keys()].sort()).toEqual([
      "default-src",
      "font-src",
      "img-src",
      "script-src",
      "style-src",
    ]);
    // Every source is the webview's origin of the extension's files, the nonce or `data:` images:
    // no other host, no scheme wildcard (`https:`), no `*`.
    for (const [name, sources] of directives) {
      for (const source of sources) {
        const allowed =
          source === "'none'" ||
          source === options.cspSource ||
          source === "'nonce-bm9uY2U='" ||
          (name === "img-src" && source === "data:");
        expect(allowed, `${name} ${source}`).toBe(true);
      }
    }
  });

  test("links the script with the nonce and the style sheet, and escapes the attributes", () => {
    const html = previewHtml({ ...options, lang: 'de"><script>' });
    expect(html).toContain('<html lang="de&quot;&gt;&lt;script&gt;">');
    expect(html).toContain(
      `<script type="module" nonce="bm9uY2U=" src="${options.scriptUri}"></script>`,
    );
    expect(html).toContain(`<link rel="stylesheet" href="${options.styleUri}">`);
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain("default-src &#39;none&#39;");
    expect(html).not.toMatch(/https?:\/\/(?!file\+\.vscode-resource)/);
    // One script, the nonce's: no inline code.
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  test("starts with the dark tokens in a dark theme", () => {
    expect(previewHtml(options)).toContain('<html lang="de">');
    expect(previewHtml({ ...options, dark: true })).toContain('<html lang="de" class="dark">');
  });
});

describe("protocol", () => {
  test("the declaration request is the dsl's", () => {
    expect(DECLARATION_AT_REQUEST).toBe(DSL_DECLARATION_AT);
  });

  test("a declaration answer gives its key; anything else none", () => {
    const range = { start: { line: 0, character: 0 }, end: { line: 1, character: 1 } };
    expect(declarationKey({ key: "element:crm", kind: "system", range })).toBe("element:crm");
    for (const answer of [null, undefined, "element:crm", { key: "", kind: "system" }, {}]) {
      expect(declarationKey(answer)).toBeUndefined();
    }
    // A cancelled request's error object arriving as a result.
    expect(declarationKey({ code: -32800, message: "Request cancelled" })).toBeUndefined();
  });

  test("the extension takes only the webview's messages", () => {
    expect(isWebviewMessage({ type: "ready" })).toBe(true);
    expect(isWebviewMessage({ type: "togglePin" })).toBe(true);
    expect(
      isWebviewMessage({ type: "toggleGroup", key: "element:kunde", group: "group:unowned" }),
    ).toBe(true);
    for (const message of [
      null,
      "ready",
      { type: "open" },
      {},
      { type: "toggleGroup" },
      { type: "toggleGroup", key: "element:kunde" },
      { type: "toggleGroup", key: "", group: "group:unowned" },
      { type: "toggleGroup", key: "element:kunde", group: 3 },
    ]) {
      expect(isWebviewMessage(message)).toBe(false);
    }
  });

  test("the webview takes only the extension's messages", () => {
    expect(isHostMessage({ type: "theme", dark: true })).toBe(true);
    expect(isHostMessage({ type: "state", state: { pinned: false } })).toBe(true);
    for (const message of [
      null,
      { type: "theme" },
      { type: "theme", dark: "yes" },
      { type: "state" },
      { type: "state", state: {} },
      { type: "ready" },
    ]) {
      expect(isHostMessage(message)).toBe(false);
    }
  });

  test("a view request's collapsed groups: distinct and sorted, anything else none", () => {
    expect(readCollapsed(["group:org:vertrieb", "group:external", "group:external"])).toEqual([
      "group:external",
      "group:org:vertrieb",
    ]);
    for (const value of [
      undefined,
      null,
      "group:external",
      [],
      ["group:external", ""],
      ["group:external", 3],
      Array.from({ length: MAX_COLLAPSED_GROUPS + 1 }, (_, index) => `group:${index}`),
    ]) {
      expect(readCollapsed(value)).toBeUndefined();
    }
  });

  test("a chevron toggles its group in the stored set, if the graph's group can collapse", () => {
    const graph = {
      groups: [
        { id: "group:unowned", collapsible: true as const, collapsed: { counts: [] } },
        { id: "group:org:vertrieb", collapsible: true as const },
        { id: "group:external" },
      ],
    } as unknown as Parameters<typeof toggledGroups>[0];
    const stored = ["group:unowned"];
    expect(toggledGroups(graph, stored, "group:org:vertrieb")).toEqual([
      "group:org:vertrieb",
      "group:unowned",
    ]);
    expect(toggledGroups(graph, stored, "group:unowned")).toEqual([]);
    // The stored set counts, not what the graph draws: an answer may still be on its way.
    expect(toggledGroups(graph, ["group:org:vertrieb"], "group:unowned")).toEqual([
      "group:org:vertrieb",
      "group:unowned",
    ]);
    expect(toggledGroups(graph, [], "group:unowned")).toEqual(["group:unowned"]);
    // Ids the graph has no group for (an older compile's) are dropped.
    expect(toggledGroups(graph, ["group:gone", "group:unowned"], "group:org:vertrieb")).toEqual([
      "group:org:vertrieb",
      "group:unowned",
    ]);
    expect(toggledGroups(graph, stored, "group:external")).toBeUndefined();
    expect(toggledGroups(graph, stored, "group:none")).toBeUndefined();
  });

  test("dark and high contrast themes are dark; light and high contrast light are light", () => {
    expect(isDarkTheme(COLOR_THEME_KIND.dark)).toBe(true);
    expect(isDarkTheme(COLOR_THEME_KIND.highContrast)).toBe(true);
    expect(isDarkTheme(COLOR_THEME_KIND.light)).toBe(false);
    expect(isDarkTheme(COLOR_THEME_KIND.highContrastLight)).toBe(false);
  });
});

describe("uiLocale", () => {
  test("is German for every de variant and English otherwise", () => {
    expect(["de", "de-ch", "DE-AT", "en", "en-us", "fr", "deu"].map(uiLocale)).toEqual([
      "de",
      "de",
      "de",
      "en",
      "en",
      "en",
      "en",
    ]);
  });
});
