import { type LocaleResources, resources } from "@c4visual/i18n";
import * as web from "@c4visual/web";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import {
  createI18n,
  currentLocale,
  DEFAULT_LOCALE,
  detectLocale,
  resolveLocale,
} from "../src/i18n";
import { renderApp, session } from "./helpers";

describe("locale resolution (ADR-0011)", () => {
  test("user choice, then browser language, then German", () => {
    expect(resolveLocale({ stored: "en", browser: ["de-DE"] })).toBe("en");
    expect(resolveLocale({ stored: "fr", browser: ["en-GB", "de"] })).toBe("en");
    expect(resolveLocale({ browser: ["fr-FR", "de-AT"] })).toBe("de");
    expect(resolveLocale({ browser: ["EN-us"] })).toBe("en");
    expect(resolveLocale({ browser: ["fr", "it"] })).toBe("de");
    expect(resolveLocale({})).toBe(DEFAULT_LOCALE);
  });

  test("then the workspace's defaultLocale, then German", () => {
    expect(resolveLocale({ browser: ["fr-FR"], workspace: "en" })).toBe("en");
    expect(resolveLocale({ workspace: "en" })).toBe("en");
    expect(resolveLocale({ browser: ["de-AT"], workspace: "en" })).toBe("de");
    expect(resolveLocale({ stored: "de", browser: ["fr"], workspace: "en" })).toBe("de");
    expect(resolveLocale({ browser: ["fr"], workspace: "fr" })).toBe("de");
    expect(resolveLocale({ browser: ["fr"], workspace: null })).toBe("de");
  });

  test("detectLocale reads the stored choice", () => {
    localStorage.setItem("c4v.locale", "en");
    expect(detectLocale()).toBe("en");
    localStorage.setItem("c4v.locale", "xx");
    expect(detectLocale()).toBe(resolveLocale({ browser: navigator.languages }));
  });
});

describe("the workspace language of the session", () => {
  /** A browser whose languages are `languages` for this test. */
  function browserLanguages(languages: readonly string[]): void {
    const spy = vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
    onTestFinished(() => spy.mockRestore());
  }

  test("decides when neither a stored choice nor a browser language does, unremembered", async () => {
    browserLanguages(["fr-FR", "it"]);
    const { i18n } = await renderApp({ session: session({ defaultLocale: "en" }) });
    await waitFor(() => expect(currentLocale(i18n)).toBe("en"));
    expect(await screen.findByRole("link", { name: "Landscape" })).toBeDefined();
    expect(localStorage.getItem("c4v.locale")).toBeNull();
  });

  test("the browser's language and the stored choice come first", async () => {
    browserLanguages(["de-DE"]);
    const browser = await renderApp({ session: session({ defaultLocale: "en" }) });
    await screen.findByRole("button", { name: /Angemeldet/ });
    expect(currentLocale(browser.i18n)).toBe("de");
    cleanup();

    browserLanguages(["fr-FR"]);
    localStorage.setItem("c4v.locale", "de");
    const stored = await renderApp({ session: session({ defaultLocale: "en" }) });
    await screen.findByRole("button", { name: /Angemeldet/ });
    expect(currentLocale(stored.i18n)).toBe("de");
  });

  test("follows a local sign-in, although the login answer goes without it", async () => {
    browserLanguages(["fr-FR"]);
    const app = await renderApp({ session: null, workspaceLocale: "en" });
    await app.user.type(await screen.findByLabelText("Benutzername"), "admin");
    await app.user.type(screen.getByLabelText("Passwort"), "secret");
    await app.user.click(screen.getByRole("button", { name: "Anmelden" }));
    await waitFor(() => expect(currentLocale(app.i18n)).toBe("en"));
    expect(await screen.findByRole("link", { name: "Landscape" })).toBeDefined();
    expect(localStorage.getItem("c4v.locale")).toBeNull();
  });
});

describe("createI18n", () => {
  test("is ready synchronously with every namespace of @c4visual/i18n", () => {
    const i18n = createI18n("en");

    expect(i18n.isInitialized).toBe(true);
    expect(currentLocale(i18n)).toBe("en");
    expect(i18n.t("nav.landscape")).toBe("Landscape");
    expect(i18n.t("C4V-MD-001", { ns: "diagnostics", data: "Material" })).toContain("Material");
    expect(createI18n("de").t("shell.theme.dark")).toBe("Dunkles Design");
  });

  test("instances are independent", () => {
    const german = createI18n("de");
    const english = createI18n("en");
    void english.changeLanguage("de");
    expect(german.t("ref.asIs")).toBe("Ist-Stand");
    expect(currentLocale(english)).toBe("de");
  });

  test("is exported for other consumers of the web package", () => {
    expect(web.createI18n).toBe(createI18n);
  });
});

/** The ui resources with every string marked, so unmarked text in the DOM is hard-coded. */
function markedResources(): LocaleResources {
  const mark = (node: unknown): unknown =>
    typeof node === "string"
      ? `⟦${node}⟧`
      : Object.fromEntries(
          Object.entries(node as object).map(([key, value]) => [key, mark(value)]),
        );
  return { ...resources.de, ui: mark(resources.de.ui) as LocaleResources["ui"] };
}

/** Text that comes from data or branding, not from the UI resources. */
const DATA = new Set(["main", "DM", "C4visual"]);

function unmarkedTexts(root: HTMLElement): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    if (/\p{L}/u.test(text) && !text.includes("⟦") && !DATA.has(text)) found.push(text);
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder]")) {
    for (const attribute of ["aria-label", "title", "placeholder"]) {
      const value = element.getAttribute(attribute);
      if (value !== null && /\p{L}/u.test(value) && !value.includes("⟦")) found.push(value);
    }
  }
  return found;
}

function markedI18n() {
  const i18n = createInstance();
  i18n.use(initReactI18next);
  void i18n.init({
    resources: { de: markedResources() },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

describe("no hard-coded strings", () => {
  test("every text of the shell and the palette comes from @c4visual/i18n", async () => {
    const i18n = markedI18n();

    const { user } = await renderApp({ i18n, url: "/r/main/process/order_to_cash" });
    await screen.findByRole("button", { name: /Angemeldet/ });
    await user.click(screen.getByRole("button", { name: /⟦Expert⟧/ }));
    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");

    // The process key in Expert mode is data from the URL.
    const texts = unmarkedTexts(document.body).filter((text) => text !== "process:order_to_cash");
    expect(texts).toEqual([]);
  });

  test("the account menu and the sign-in page too", async () => {
    const { user } = await renderApp({
      i18n: markedI18n(),
      methods: { local: true, oidc: { provider: "entra-id", loginUrl: "/api/v1/auth/oidc/login" } },
      logout: () => new Response(null, { status: 204 }),
    });
    const avatar = await screen.findByRole("button", { name: /Angemeldet/ });
    avatar.focus();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu");
    expect(unmarkedTexts(document.body)).toEqual([]);

    await user.click(within(menu).getByRole("menuitem", { name: /Abmelden/ }));
    await screen.findByRole("link", { name: /Microsoft/ });
    expect(unmarkedTexts(document.body)).toEqual([]);

    // A failed OIDC login shows every part: notes, OIDC button and the local form.
    cleanup();
    await renderApp({
      i18n: markedI18n(),
      methods: { local: true, oidc: { provider: "generic", loginUrl: "/api/v1/auth/oidc/login" } },
      url: "/login?error=oidc_failed",
    });
    await screen.findByLabelText(/Passwort/);
    expect(unmarkedTexts(document.body)).toEqual([]);
  });
});
