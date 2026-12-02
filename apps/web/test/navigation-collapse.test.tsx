// The menu's collapse setting: one setting of this browser for every page, toggled by
// the sidebar's button, Ctrl/⌘ B outside text fields, Monaco and the BPMN modeler, and the
// palette; read before the first render; below 780px the compact navigation instead.
// The editor pages follow it too (editor.test.tsx, process-edit.test.tsx); the real browser's
// widths are e2e/views.spec.ts's.
import { act, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { isNavigationShortcut, keepsOwnKeys } from "../src/components/shell/navigation-collapse";
import { currentPath, renderApp } from "./helpers";
import { shown } from "./settle";

const LABELS = {
  de: { nav: "Hauptnavigation", collapse: "Menü einklappen", expand: "Menü ausklappen" },
  en: { nav: "Main navigation", collapse: "Collapse menu", expand: "Expand menu" },
} as const;

function nav(label: string = LABELS.de.nav) {
  return screen.getByRole("navigation", { name: label });
}

/** True while the sidebar is the 64px rail: its links show icons only, their names as tooltips. */
function isRail(label?: string): boolean {
  return within(nav(label))
    .getAllByRole("link")
    .every((link) => link.textContent === "" && link.getAttribute("title") !== null);
}

/** Only the navigation breakpoint is narrow; every other query keeps the test's port. */
function narrowViewport() {
  const original = window.matchMedia;
  const media = new EventTarget() as MediaQueryList;
  Object.defineProperties(media, {
    matches: { get: () => true },
    media: { value: "(max-width: 779px)" },
  });
  window.matchMedia = (query) => (query === "(max-width: 779px)" ? media : original(query));
  return () => {
    window.matchMedia = original;
  };
}

describe("collapsing the menu", () => {
  test.each(["de", "en"] as const)(
    "%s: expanded by default; the button collapses it, keeps the focus and stores it",
    async (locale) => {
      const text = LABELS[locale];
      const { user } = await renderApp({ locale });
      expect(isRail(text.nav)).toBe(false);
      const button = within(nav(text.nav)).getByRole("button", { name: text.collapse });
      expect(button.getAttribute("title")).toBe(text.collapse);

      await user.click(button);

      expect(isRail(text.nav)).toBe(true);
      const expand = within(nav(text.nav)).getByRole("button", { name: text.expand });
      expect(expand.getAttribute("title")).toBe(text.expand);
      // The same button, so a keyboard user stays where they were.
      expect(expand).toBe(button);
      expect(document.activeElement).toBe(button);
      expect(localStorage.getItem("c4v.navigation")).toBe("collapsed");

      await user.click(expand);
      expect(isRail(text.nav)).toBe(false);
      expect(localStorage.getItem("c4v.navigation")).toBe("expanded");
    },
  );

  test("the setting holds on every page and across a reload, read before the first render", async () => {
    const { user, router, unmount } = await renderApp();
    await user.click(within(nav()).getByRole("button", { name: "Menü einklappen" }));
    await user.click(within(nav()).getByRole("link", { name: "Mein Bereich" }));
    await shown(() => screen.queryByRole("heading", { name: "Mein Bereich", level: 1 }));
    expect(currentPath(router)).toBe("/r/main/my-area");
    expect(isRail()).toBe(true);
    unmount();

    // A fresh app (a reload): already the rail on the render that shows the page.
    await renderApp({ url: "/r/main/capabilities" });
    expect(isRail()).toBe(true);
    expect(within(nav()).getByRole("button", { name: "Menü ausklappen" })).toBeTruthy();
  });

  test("Ctrl+B and ⌘ B toggle it; not in a text field, Monaco or the BPMN modeler", async () => {
    const { user } = await renderApp();

    await user.keyboard("{Control>}b{/Control}");
    expect(isRail()).toBe(true);
    await user.keyboard("{Meta>}b{/Meta}");
    expect(isRail()).toBe(false);

    for (const host of ["monaco-editor", "djs-container"]) {
      const surface = document.createElement("div");
      surface.className = host;
      const focusable = surface.appendChild(document.createElement("div"));
      focusable.tabIndex = 0;
      document.body.append(surface);
      focusable.focus();
      await user.keyboard("{Control>}b{/Control}");
      expect(isRail(), host).toBe(false);
      surface.remove();
    }

    // The palette's search field keeps its keys too.
    await user.keyboard("{Control>}k{/Control}");
    const palette = screen.getByRole("dialog", { name: "Befehlspalette" });
    expect(document.activeElement).toBe(within(palette).getByRole("combobox"));
    await user.keyboard("{Control>}b{/Control}");
    await user.keyboard("{Escape}");
    expect(isRail()).toBe(false);
    expect(localStorage.getItem("c4v.navigation")).toBe("expanded");
  });

  test("the palette's 'Menü ein-/ausklappen' toggles it and names the key", async () => {
    const { user } = await renderApp();
    await user.keyboard("{Control>}k{/Control}");
    const palette = screen.getByRole("dialog", { name: "Befehlspalette" });
    const entry = within(palette).getByRole("option", { name: /^Menü ein-\/ausklappen/ });
    expect(entry.textContent).toContain("Strg B");

    await user.click(entry);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(isRail()).toBe(true);
    expect(localStorage.getItem("c4v.navigation")).toBe("collapsed");
  });

  test("without storage it starts expanded and still toggles for the page", async () => {
    const getItem = Storage.prototype.getItem;
    const setItem = Storage.prototype.setItem;
    Storage.prototype.getItem = () => {
      throw new Error("blocked");
    };
    Storage.prototype.setItem = () => {
      throw new Error("blocked");
    };
    try {
      const { user } = await renderApp();
      expect(isRail()).toBe(false);
      await user.click(within(nav()).getByRole("button", { name: "Menü einklappen" }));
      expect(isRail()).toBe(true);
    } finally {
      Storage.prototype.getItem = getItem;
      Storage.prototype.setItem = setItem;
    }
  });

  test("below 780px the compact navigation applies: no button, no key, no palette entry", async () => {
    const restore = narrowViewport();
    try {
      localStorage.setItem("c4v.navigation", "collapsed");
      const { user } = await renderApp();
      expect(screen.queryByRole("navigation", { name: "Hauptnavigation" })).toBeNull();
      await user.keyboard("{Control>}b{/Control}");
      expect(localStorage.getItem("c4v.navigation")).toBe("collapsed");
      await user.keyboard("{Control>}k{/Control}");
      const palette = screen.getByRole("dialog", { name: "Befehlspalette" });
      expect(within(palette).queryByRole("option", { name: /^Menü ein-\/ausklappen/ })).toBeNull();
      await user.keyboard("{Escape}");

      await user.click(screen.getByRole("button", { name: "Navigation öffnen" }));
      const sheet = screen.getByRole("dialog", { name: "Hauptnavigation" });
      // The sheet holds the labelled entries, whatever the collapse setting says.
      expect(isRail()).toBe(false);
      expect(within(sheet).queryByRole("button", { name: /^Menü/ })).toBeNull();
    } finally {
      act(() => restore());
    }
  });
});

describe("the menu's key rule", () => {
  const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

  test("Ctrl or ⌘ with B, nothing else", () => {
    expect(isNavigationShortcut(key({ key: "b", ctrlKey: true }))).toBe(true);
    expect(isNavigationShortcut(key({ key: "B", metaKey: true }))).toBe(true);
    expect(isNavigationShortcut(key({ key: "b" }))).toBe(false);
    expect(isNavigationShortcut(key({ key: "b", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isNavigationShortcut(key({ key: "b", ctrlKey: true, altKey: true }))).toBe(false);
    expect(isNavigationShortcut(key({ key: "k", ctrlKey: true }))).toBe(false);
  });

  test("text fields, editable text, Monaco and the modeler keep their keys", () => {
    const element = (html: string) => {
      const host = document.createElement("div");
      host.innerHTML = html;
      return host.querySelector("[data-target]");
    };
    for (const html of [
      '<input data-target="">',
      '<textarea data-target=""></textarea>',
      '<select data-target=""></select>',
      '<div contenteditable="true"><span data-target=""></span></div>',
      '<div class="monaco-editor"><div data-target=""></div></div>',
      '<div class="bjs-container"><svg data-target=""></svg></div>',
      '<div class="djs-container"><div data-target=""></div></div>',
    ])
      expect(keepsOwnKeys(element(html)), html).toBe(true);
    expect(keepsOwnKeys(element('<button data-target="">x</button>'))).toBe(false);
    expect(keepsOwnKeys(element('<div contenteditable="false"><a data-target=""></a></div>'))).toBe(
      false,
    );
    expect(keepsOwnKeys(null)).toBe(false);
  });
});
