import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRAND_LOGO_MAX_BYTES } from "@c4visual/api-contract";
import { afterAll, describe, expect, test } from "vitest";
import { logoTypeOf } from "../src/branding/logo.ts";
import { BRANDING_OFF, ConfigError, loadConfig } from "../src/config.ts";

// Company branding: C4V_BRAND_NAME, C4V_BRAND_LOGO_FILE and C4V_BRAND_ACCENT
// from the environment only, checked at startup. A logo over 200 KB or of another type than SVG
// or PNG (by its content), a malformed accent and an accent below 4.5:1 against a light surface
// or its own tint (the dark theme shows a lighter variant, which always reads) stop the server with a message that names the variable, never the file's path.

const base = { DATABASE_URL: "postgres://test@localhost/test", C4V_SESSION_SECRET: "s".repeat(32) };
const dir = mkdtempSync(join(tmpdir(), "c4v-branding-config-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect/></svg>\n';
/** A 1×1 transparent PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

function file(name: string, content: string | Buffer): string {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

function issuesOf(env: Record<string, string>): readonly string[] {
  try {
    loadConfig({ ...base, ...env });
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as ConfigError).issues;
  }
  throw new Error("expected a ConfigError");
}

describe("branding configuration", () => {
  test("off without variables: every field null; compose.yaml's empty values count as unset", () => {
    expect(loadConfig(base).branding).toEqual(BRANDING_OFF);
    expect(BRANDING_OFF).toEqual({ name: null, logo: null, accent: null });
    expect(
      loadConfig({ ...base, C4V_BRAND_NAME: "", C4V_BRAND_LOGO_FILE: "", C4V_BRAND_ACCENT: " " })
        .branding,
    ).toEqual(BRANDING_OFF);
  });

  test("reads the name, the logo (by content) and the accent", () => {
    const logo = file("logo.svg", SVG);
    const branding = loadConfig({
      ...base,
      C4V_BRAND_NAME: "  Muster Fertigung GmbH ",
      C4V_BRAND_LOGO_FILE: logo,
      C4V_BRAND_ACCENT: "#005A9C",
    }).branding;
    expect(branding).toEqual({
      name: "Muster Fertigung GmbH",
      logo: {
        contentType: "image/svg+xml",
        bytes: Buffer.from(SVG),
        version: expect.stringMatching(/^[0-9a-f]{16}$/),
      },
      accent: "#005a9c",
    });
    // The type comes from the content, not the name.
    const png = loadConfig({ ...base, C4V_BRAND_LOGO_FILE: file("logo.svg.txt", PNG) }).branding;
    expect(png.logo?.contentType).toBe("image/png");
    expect(png.logo?.version).not.toBe(branding.logo?.version);
  });

  test("a logo of exactly 200 KB is fine; one byte more is refused with the sizes", () => {
    const padded = (bytes: number) =>
      SVG.replace("<rect/>", `<!--${"x".repeat(bytes - Buffer.byteLength(SVG) - 7)}--><rect/>`);
    const exact = file("exact.svg", padded(BRAND_LOGO_MAX_BYTES));
    expect(loadConfig({ ...base, C4V_BRAND_LOGO_FILE: exact }).branding.logo?.bytes.length).toBe(
      BRAND_LOGO_MAX_BYTES,
    );
    const large = file("large.svg", padded(BRAND_LOGO_MAX_BYTES + 1));
    expect(issuesOf({ C4V_BRAND_LOGO_FILE: large })).toEqual([
      "C4V_BRAND_LOGO_FILE: must be at most 200 KB (the file has 201 KB)",
    ]);
  });

  test("a logo that is neither SVG nor PNG by its content is refused, whatever its name", () => {
    const others = [
      file("photo.png", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])),
      file("page.svg", "<!doctype html><html><body><svg></svg></body></html>"),
      file("no-namespace.svg", "<svg><rect/></svg>"),
      file("truncated.png", PNG.subarray(0, 12)),
      file("empty.svg", ""),
    ];
    for (const path of others) {
      expect(issuesOf({ C4V_BRAND_LOGO_FILE: path }), path).toEqual([
        "C4V_BRAND_LOGO_FILE: must be an SVG or PNG image (checked by its content)",
      ]);
    }
  });

  test("an unreadable logo or a relative path is refused without naming the path", () => {
    const missing = join(dir, "missing-secret-logo.svg");
    const [message] = issuesOf({ C4V_BRAND_LOGO_FILE: missing });
    expect(message).toBe("C4V_BRAND_LOGO_FILE: cannot read the logo file");
    expect(issuesOf({ C4V_BRAND_LOGO_FILE: dir })).toEqual([
      "C4V_BRAND_LOGO_FILE: cannot read the logo file",
    ]);
    expect(issuesOf({ C4V_BRAND_LOGO_FILE: "branding/logo.svg" })).toEqual([
      "C4V_BRAND_LOGO_FILE: must be an absolute file path",
    ]);
    expect(String(new ConfigError(issuesOf({ C4V_BRAND_LOGO_FILE: missing })))).not.toContain(
      "missing-secret",
    );
  });

  test("a malformed accent is refused", () => {
    for (const accent of ["#FFF", "005a9c", "red", "#005a9c80", "rgb(0, 90, 156)"]) {
      expect(issuesOf({ C4V_BRAND_ACCENT: accent }), accent).toEqual([
        "C4V_BRAND_ACCENT: must be a colour as #rrggbb",
      ]);
    }
  });

  test("an accent below 4.5:1 against a light surface is refused, naming the surface", () => {
    expect(issuesOf({ C4V_BRAND_ACCENT: "#FFCC00" })).toEqual([
      "C4V_BRAND_ACCENT: contrast 1.38:1 against the light surface page (#f5f5f2) is below 4.5:1; " +
        "choose a darker colour",
    ]);
    // 4.54:1 on white, but the page behind the sidebar is darker, and its own tint (#f1f1f1)
    // darker still: the message names the worst surface.
    expect(issuesOf({ C4V_BRAND_ACCENT: "#767676" })).toEqual([
      "C4V_BRAND_ACCENT: contrast 4.02:1 against the light surface accent-tint (#f1f1f1) is below " +
        "4.5:1; choose a darker colour",
    ]);
    expect(loadConfig({ ...base, C4V_BRAND_ACCENT: "#6b6b6b" }).branding.accent).toBe("#6b6b6b");
  });

  test("the accent's own tint is a surface too: accent text sits on it (the active sidebar item)", () => {
    // 4.56:1 on the light page, 4.33:1 on its tint.
    expect(issuesOf({ C4V_BRAND_ACCENT: "#0077aa" })).toEqual([
      "C4V_BRAND_ACCENT: contrast 4.33:1 against the light surface accent-tint (#e6f1f7) is below " +
        "4.5:1; choose a darker colour",
    ]);
  });

  test("on the dark surfaces the accent shows lighter, so a readable light accent never fails", () => {
    for (const accent of ["#000000", "#000080", "#c00000", "#1f4aae"]) {
      expect(loadConfig({ ...base, C4V_BRAND_ACCENT: accent }).branding.accent).toBe(accent);
    }
  });

  test("a name of more than one line or over 80 characters is refused", () => {
    expect(issuesOf({ C4V_BRAND_NAME: "Muster\nMaschinenbau" })).toEqual([
      "C4V_BRAND_NAME: must be one line of text",
    ]);
    expect(issuesOf({ C4V_BRAND_NAME: "M".repeat(81) })).toEqual([
      "C4V_BRAND_NAME: must be at most 80 characters",
    ]);
    expect(loadConfig({ ...base, C4V_BRAND_NAME: "Ä".repeat(80) }).branding.name).toHaveLength(80);
  });

  test("every problem of the three is listed at once", () => {
    const issues = issuesOf({
      C4V_BRAND_LOGO_FILE: file("all.png", "not an image"),
      C4V_BRAND_ACCENT: "#ffff00",
    });
    expect(issues).toEqual([
      "C4V_BRAND_LOGO_FILE: must be an SVG or PNG image (checked by its content)",
      expect.stringMatching(/^C4V_BRAND_ACCENT: contrast /),
    ]);
  });
});

describe("logoTypeOf", () => {
  test("knows an SVG after an XML declaration, comments, a BOM and a doctype", () => {
    const svg = [
      "﻿<?xml version='1.0' encoding='UTF-8'?>",
      "<!-- Generator: a design tool -->",
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [ <!ENTITY a "b"> ]>',
      '<svg version="1.1" xmlns="http://www.w3.org/2000/svg"><g/></svg>',
      "<!-- end -->",
      "",
    ].join("\n");
    expect(logoTypeOf(Buffer.from(svg))).toBe("image/svg+xml");
    expect(logoTypeOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe(
      "image/svg+xml",
    );
  });

  test("refuses an SVG that is not closed, not UTF-8 or has another root", () => {
    for (const text of [
      '<svg xmlns="http://www.w3.org/2000/svg"><rect/>',
      '<svgx xmlns="http://www.w3.org/2000/svg"></svgx>',
      "<?xml version='1.0'",
      '<html xmlns="http://www.w3.org/1999/xhtml"><svg xmlns="http://www.w3.org/2000/svg"/></html>',
    ]) {
      expect(logoTypeOf(Buffer.from(text)), text).toBeNull();
    }
    expect(logoTypeOf(Buffer.from([0x3c, 0x73, 0x76, 0x67, 0x20, 0xff, 0x3e]))).toBeNull();
  });
});
