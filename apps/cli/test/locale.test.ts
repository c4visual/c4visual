import { describe, expect, test } from "vitest";
import { environmentLocale, workspaceLocale } from "../src/locale";

describe("environmentLocale", () => {
  test("the first non-empty of LC_ALL, LC_MESSAGES, LANG decides", () => {
    expect(environmentLocale({ env: { LANG: "de_DE.UTF-8" } })).toBe("de");
    expect(environmentLocale({ env: { LC_ALL: "en_US.UTF-8", LANG: "de_DE.UTF-8" } })).toBe("en");
    expect(environmentLocale({ env: { LC_ALL: "", LC_MESSAGES: "de_AT", LANG: "en" } })).toBe("de");
    expect(environmentLocale({ env: { LANG: "de" } })).toBe("de");
  });

  test("other languages and the C locale fall back to English", () => {
    expect(environmentLocale({ env: { LANG: "fr_FR.UTF-8" }, systemLocale: "de-DE" })).toBe("en");
    expect(environmentLocale({ env: { LANG: "C.UTF-8" }, systemLocale: "de-DE" })).toBe("en");
    expect(environmentLocale({ env: { LANG: "dev" } })).toBe("en");
  });

  test("without variables (Windows) the system locale decides", () => {
    expect(environmentLocale({ env: {}, systemLocale: "de-DE" })).toBe("de");
    expect(environmentLocale({ env: {}, systemLocale: "en-GB" })).toBe("en");
    expect(environmentLocale({ env: {} })).toBe("en");
  });
});

describe("workspaceLocale", () => {
  test("reads defaultLocale of c4visual.json", () => {
    expect(workspaceLocale('{ "dslVersion": "0", "defaultLocale": "de" }')).toBe("de");
    expect(workspaceLocale('﻿{ "defaultLocale": "en" }')).toBe("en");
  });

  test("ignores missing, unsupported and broken settings", () => {
    expect(workspaceLocale(undefined)).toBeUndefined();
    expect(workspaceLocale('{ "dslVersion": "0" }')).toBeUndefined();
    expect(workspaceLocale('{ "defaultLocale": "fr" }')).toBeUndefined();
    expect(workspaceLocale('["de"]')).toBeUndefined();
    expect(workspaceLocale("{ not json")).toBeUndefined();
  });
});
