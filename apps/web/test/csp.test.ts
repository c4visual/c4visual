// the server sends a Content-Security-Policy without 'unsafe-inline' scripts or
// 'unsafe-eval' (apps/server/src/web/security-headers.ts). The app shell must stay free of inline
// code, and zod must not probe `new Function` in the browser.
import { describe, expect, test } from "vitest";
import indexHtml from "../index.html?raw";
import * as zod from "../src/lib/zod-jitless";

describe("index.html under the CSP", () => {
  const shell = new DOMParser().parseFromString(indexHtml, "text/html");
  const all = [...shell.querySelectorAll("*")];

  test("has no inline script: every script is a module file", () => {
    const scripts = [...shell.querySelectorAll("script")];
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      expect(script.getAttribute("src"), script.outerHTML).toMatch(/^\/[^/]/);
      expect(script.textContent?.trim()).toBe("");
    }
  });

  test("has no event handler attributes, javascript: URLs, style elements or attributes", () => {
    for (const element of all) {
      for (const attribute of element.getAttributeNames()) {
        expect(attribute, element.outerHTML).not.toMatch(/^on/i);
        expect(attribute, element.outerHTML).not.toBe("style");
        expect(element.getAttribute(attribute), element.outerHTML).not.toMatch(/^\s*javascript:/i);
      }
    }
    expect(shell.querySelectorAll("style")).toHaveLength(0);
  });

  test("loads nothing from another origin", () => {
    for (const element of shell.querySelectorAll("[src], [href]")) {
      const url = element.getAttribute("src") ?? element.getAttribute("href") ?? "";
      expect(url, element.outerHTML).toMatch(/^\/[^/]/);
    }
  });
});

describe("zod in the web build (src/lib/zod-jitless.ts, aliased as `zod` by vite.config.ts)", () => {
  test("runs jitless and is the whole of zod", () => {
    expect(zod.config().jitless).toBe(true);
    expect(zod.default).toBe(zod.z);
    const schema = zod.z.object({ ref: zod.string() });
    expect(schema.parse({ ref: "main" })).toEqual({ ref: "main" });
    expect(schema.safeParse({ ref: 1 }).success).toBe(false);
  });
});
