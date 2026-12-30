import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { isPaletteShortcut } from "../src/components/shell/command-palette-context";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { currentPath, renderApp, session } from "./helpers";

function palette() {
  return screen.getByRole("dialog", { name: "Befehlspalette" });
}

function groupHeadings(dialog: HTMLElement): string[] {
  return [...dialog.querySelectorAll("[cmdk-group-heading]")].map((node) => node.textContent ?? "");
}

describe("command palette", () => {
  test("Ctrl+K opens it with views, account, the menu, modes, themes and languages; Escape closes it", async () => {
    const { user } = await renderApp();
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.keyboard("{Control>}k{/Control}");

    const dialog = palette();
    expect(groupHeadings(dialog)).toEqual([
      "Ansichten",
      "Hilfe",
      "Konto",
      "Hauptnavigation",
      "Ansichtsmodus",
      "Design",
      "Sprache",
    ]);
    const options = within(dialog)
      .getAllByRole("option")
      .map((option) => option.querySelector("b")?.textContent);
    expect(options).toEqual([
      "Unternehmenslandschaft",
      "Mein Bereich",
      "Prozess-Journey",
      "Anleitungen",
      "Datenhoheitsmatrix",
      "Kennzahlen",
      "Berichte",
      "Fähigkeitenlandkarte",
      "Katalog",
      "Schnittstellen",
      "Prozesse × Systeme",
      "Diagnosen",
      "Prüfung",
      "Hilfe",
      "API-Tokens verwalten",
      "Menü ein-/ausklappen",
      "Management",
      "Key-User",
      "Expert",
      "Helles Design",
      "Dunkles Design",
      "Systemeinstellung",
      "Deutsch",
      "English",
    ]);
    expect(within(dialog).getByRole("combobox")).toBe(document.activeElement);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("the help command opens the current audience guide in a separate protected tab", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      const { user } = await renderApp({ locale: "de", preferences: { audience: "expert" } });
      await user.keyboard("{Control>}k{/Control}");
      await user.click(within(palette()).getByRole("option", { name: /^Hilfe/ }));
      expect(open).toHaveBeenCalledExactlyOnceWith("/help/de/", "_blank", "noopener,noreferrer");
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      open.mockRestore();
    }
  });

  test("Cmd+K (macOS) toggles it too", async () => {
    const { user } = await renderApp();

    await user.keyboard("{Meta>}k{/Meta}");
    expect(palette()).toBeTruthy();
    await user.keyboard("{Meta>}k{/Meta}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("the search field opens it", async () => {
    const { user } = await renderApp({ locale: "en" });

    await user.click(screen.getByRole("button", { name: /Search: system, process, master data/ }));

    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeTruthy();
  });

  test("typing filters the entries", async () => {
    const { user } = await renderApp();
    await user.keyboard("{Control>}k{/Control}");

    await user.keyboard("matrix");

    const options = within(palette()).getAllByRole("option");
    // Both matrices: the Datenhoheitsmatrix and "Prozesse × Systeme".
    expect(options.map((option) => option.querySelector("b")?.textContent)).toEqual([
      "Datenhoheitsmatrix",
      "Prozesse × Systeme",
    ]);
    await user.clear(within(palette()).getByRole("combobox"));
    await user.keyboard("xyz-nothing");
    // Once the server has found nothing in the knowledge about systems either.
    expect(await within(palette()).findByText("Keine Treffer")).toBeTruthy();
  });

  test("changing mode refreshes technical search results", async () => {
    const { user } = await renderApp({
      preferences: { audience: "management" },
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    });
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("erp.app.api");
    await waitFor(() => expect(within(palette()).getByText("Keine Treffer")).toBeTruthy());
    await user.clear(within(palette()).getByRole("combobox"));
    await user.click(within(palette()).getByRole("option", { name: /^Expert/ }));
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("erp.app.api");
    expect(await within(palette()).findByRole("option", { name: /^REST-API/ })).toBeTruthy();
  });

  test("a view entry opens that view at the current ref and closes the palette", async () => {
    const { user, router } = await renderApp({ url: "/r/scenario%2Ferp-2027/landscape" });
    await user.keyboard("{Control>}k{/Control}");

    await user.click(within(palette()).getByRole("option", { name: /Fähigkeitenlandkarte/ }));

    await waitFor(() => expect(currentPath(router)).toBe("/r/scenario%2Ferp-2027/capabilities"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Fähigkeitenlandkarte");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test.each([
    ["Mein Bereich", "/r/scenario%2Ferp-2027/my-area", "Mein Bereich"],
    ["Katalog", "/r/scenario%2Ferp-2027/e", "Architektur"],
  ])("%s opens at the current ref and marks its sidebar entry", async (entry, path, section) => {
    const { user, router } = await renderApp({ url: "/r/scenario%2Ferp-2027/landscape" });
    await user.keyboard("{Control>}k{/Control}");

    await user.click(within(palette()).getByRole("option", { name: new RegExp(entry) }));

    await waitFor(() => expect(currentPath(router)).toBe(path));
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(within(nav).getByRole("link", { name: section }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  test("actions switch the mode, the theme and the language", async () => {
    const { user } = await renderApp();

    await user.keyboard("{Control>}k{/Control}");
    await user.click(within(palette()).getByRole("option", { name: /Expert/ }));
    expect(screen.getByRole("button", { name: "Expert", pressed: true })).toBeTruthy();

    await user.keyboard("{Control>}k{/Control}");
    await user.click(within(palette()).getByRole("option", { name: /Dunkles Design/ }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    await user.keyboard("{Control>}k{/Control}");
    await user.click(within(palette()).getByRole("option", { name: /English/ }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Company landscape");
  });

  test("a pasted text highlights the first entry it brings, so Enter opens it", async () => {
    const { user, router } = await renderApp({
      preferences: { audience: "expert" },
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    });
    await user.keyboard("{Control>}k{/Control}");
    await user.paste("REST-API");
    const option = await within(palette()).findByRole("option", { name: /^REST-API/ });
    await waitFor(() => expect(option.getAttribute("aria-selected")).toBe("true"));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(currentPath(router)).toMatch(/^\/r\/main\/e\//));

    // Also when cmdk matches an entry further down that was in the list before ("Prozesse × Systeme").
    await user.keyboard("{Control>}k{/Control}");
    await user.paste("ERP");
    const highlighted = () => palette().querySelector("[cmdk-item][aria-selected=true]");
    await waitFor(() => expect(highlighted()?.querySelector("b")?.textContent).toBe("ERP"));
    expect(highlighted()).toBe(palette().querySelector("[cmdk-item]"));
    // The arrow keys move on from there.
    await user.keyboard("{ArrowDown}");
    expect(highlighted()).toBe(palette().querySelectorAll("[cmdk-item]")[1]);
    await user.keyboard("{Escape}");

    // The next search starts with its own first entry again.
    await user.keyboard("{Control>}k{/Control}");
    expect(within(palette()).getAllByRole("option")[0]?.getAttribute("aria-selected")).toBe("true");
  });

  test("Enter runs the highlighted entry", async () => {
    const { user, router } = await renderApp();
    await user.keyboard("{Control>}k{/Control}");

    await user.keyboard("prozess{Enter}");

    await waitFor(() => expect(currentPath(router)).toBe("/r/main/process"));
  });
});

describe("isPaletteShortcut", () => {
  const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

  test("accepts Ctrl+K and Cmd+K only", () => {
    expect(isPaletteShortcut(key({ key: "k", ctrlKey: true }))).toBe(true);
    expect(isPaletteShortcut(key({ key: "K", metaKey: true }))).toBe(true);
    expect(isPaletteShortcut(key({ key: "k" }))).toBe(false);
    expect(isPaletteShortcut(key({ key: "k", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isPaletteShortcut(key({ key: "k", ctrlKey: true, altKey: true }))).toBe(false);
    expect(isPaletteShortcut(key({ key: "j", ctrlKey: true }))).toBe(false);
  });
});

describe("diagnostic search aliases", () => {
  async function workspace() {
    return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
  }

  function optionNames(dialog: HTMLElement): (string | null | undefined)[] {
    return within(dialog)
      .getAllByRole("option")
      .map((option) => option.querySelector("b")?.textContent);
  }

  test.each([
    ["Medienbruch", /^Medienbrüche/, "C4V-PR-003"],
    ["Medienbrüche", /^Medienbrüche/, "C4V-PR-003"],
    ["PR-003", /^Medienbrüche/, "C4V-PR-003"],
    ["Schatten", /^Schatten-IT/, "C4V-LOC-001"],
    ["lokale Elemente", /^Schatten-IT/, "C4V-LOC-001"],
  ])(
    "%s opens the diagnostics filtered by its code at the selected ref",
    async (query, name, code) => {
      const { user, router } = await renderApp({
        url: "/r/scenario%2Ferp-2027/landscape",
        workspace: await workspace(),
      });
      await user.keyboard("{Control>}k{/Control}");
      await user.keyboard(query);

      const option = await within(palette()).findByRole("option", { name });
      // The existing row style: icon, title, hint.
      expect(option.querySelector("svg")).toBeTruthy();
      expect(option.querySelector("b")?.nextSibling?.textContent).toMatch(/^Diagnosen zu /);
      await user.click(option);

      await waitFor(() => expect(currentPath(router)).toBe("/r/scenario%2Ferp-2027/diagnostics"));
      expect(router.state.location.search).toEqual({ code });
      expect(
        await screen.findByRole("button", { name: `Filter entfernen: Code: ${code}` }),
      ).toBeTruthy();
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  test("only while the search has text; Diagnosen keeps the highlight for its own name", async () => {
    const { user } = await renderApp();
    await user.keyboard("{Control>}k{/Control}");
    expect(optionNames(palette())).not.toContain("Medienbrüche");
    expect(optionNames(palette())).not.toContain("Schatten-IT");

    await user.keyboard("diagnosen");

    const names = optionNames(palette());
    expect(names[0]).toBe("Diagnosen");
    expect(within(palette()).getAllByRole("option")[0]?.getAttribute("aria-selected")).toBe("true");
    // cmdk's fuzzy score may still list the aliases, but after the list itself.
    expect(names.indexOf("Medienbrüche")).not.toBe(0);
  });

  test("English: the English titles, found by the German term too", async () => {
    const { user, router } = await renderApp({ locale: "en", workspace: await workspace() });
    await user.keyboard("{Control>}k{/Control}");
    const dialog = screen.getByRole("dialog", { name: "Command palette" });
    await user.keyboard("Medienbruch");
    expect(
      (await within(dialog).findByRole("option", { name: /^Manual handovers/ })).textContent,
    ).toContain("Diagnostics of data that crosses systems without an interface");

    await user.clear(within(dialog).getByRole("combobox"));
    await user.keyboard("shadow{Enter}");

    await waitFor(() => expect(currentPath(router)).toBe("/r/main/diagnostics"));
    expect(router.state.location.search).toEqual({ code: "C4V-LOC-001" });
  });

  test("Key-User mode keeps the list's own department preselection", async () => {
    const { user, router } = await renderApp({
      session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
      workspace: await workspace(),
    });
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("Medienbruch");
    await user.click(await within(palette()).findByRole("option", { name: /^Medienbrüche/ }));

    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        code: "C4V-PR-003",
        department: "org:vertrieb",
      }),
    );
  });
});

describe("the diagnostic codes in the palette", () => {
  async function workspace() {
    return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
  }

  /** The rows of the group "Befunde": name, code and number of findings. */
  function codes(dialog: HTMLElement): string[][] {
    const heading = [...dialog.querySelectorAll("[cmdk-group-heading]")].find(
      (node) => node.textContent === "Befunde",
    );
    return [...(heading?.parentElement?.querySelectorAll("[role=option]") ?? [])].map((option) =>
      [...option.querySelectorAll(":scope > :not(svg)")].map((node) => node.textContent ?? ""),
    );
  }

  test("a code is found by its number, a part of it and the words of its name in either language", async () => {
    const { user } = await renderApp({ workspace: await workspace() });
    await user.keyboard("{Control>}k{/Control}");
    expect(codes(palette())).toEqual([]);
    const row = ["Stammdaten ohne Schnittstelle", "C4V-MD-003", "1 Befund"];
    const both = "C4V-MD-003 Stammdaten ohne Schnittstelle";
    for (const query of [
      both,
      "C4V-MD-003",
      "md-003",
      "stammdaten schnittstelle",
      "without interface",
    ]) {
      await user.clear(within(palette()).getByRole("combobox"));
      await user.paste(query);
      await waitFor(() => expect(codes(palette()), query).toContainEqual(row));
    }
  });

  test("it stands below the elements, and opens the diagnostics filtered by the code", async () => {
    const { user, router } = await renderApp({ workspace: await workspace() });
    await user.keyboard("{Control>}k{/Control}");
    await user.paste("stammdaten");
    await waitFor(() => expect(codes(palette()).length).toBeGreaterThan(0));
    expect(groupHeadings(palette()).at(-1)).toBe("Befunde");

    await user.clear(within(palette()).getByRole("combobox"));
    await user.paste("MD-003");
    // The only match, so Enter takes it.
    await waitFor(() => {
      const options = within(palette()).getAllByRole("option");
      expect(options.map((option) => option.getAttribute("aria-selected"))).toEqual(["true"]);
    });
    await user.keyboard("{Enter}");
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/diagnostics"));
    expect(router.state.location.search).toEqual({ code: "C4V-MD-003", explain: "C4V-MD-003" });
    expect(
      await screen.findByRole("region", { name: "Stammdaten ohne Schnittstelle" }),
    ).toBeTruthy();
  });

  // #814: the focus stood at the top of the page.
  test("its explanation has the focus, also when it is chosen again; Escape leaves it at the finding", async () => {
    const { user, router } = await renderApp({
      session: session({ role: "expert" }),
      workspace: await workspace(),
    });
    const choose = async () => {
      await user.keyboard("{Control>}k{/Control}");
      await user.paste("MD-003");
      await within(palette()).findByRole("option", { name: /C4V-MD-003/ });
      await user.keyboard("{Enter}");
      const heading = await screen.findByRole("heading", { name: "Stammdaten ohne Schnittstelle" });
      await waitFor(() => expect(document.activeElement).toBe(heading));
    };
    await choose();
    // Used once: the entry of the history keeps no request that „Zurück“ or a reload would repeat.
    await waitFor(() => expect(router.state.location.state.focusExplanation).toBeUndefined());
    expect(router.state.location.search).toEqual({ code: "C4V-MD-003", explain: "C4V-MD-003" });
    await choose();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.querySelector("[data-explanation]")).toBeNull());
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Stammdaten ohne Schnittstelle Erklärung" }),
    );
  });

  test("a code without a finding is found, too", async () => {
    const { user } = await renderApp({ workspace: await workspace() });
    await user.keyboard("{Control>}k{/Control}");
    await user.paste("DOC-001");
    await waitFor(() =>
      expect(codes(palette())).toEqual([
        ["Dokument ohne gültigen Text", "C4V-DOC-001", "Kein Befund"],
      ]),
    );
  });

  test("in Key-User mode the list opens with every department, as the number counts them", async () => {
    const { user, router } = await renderApp({
      session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
      workspace: await workspace(),
    });
    await user.keyboard("{Control>}k{/Control}");
    await user.paste("MD-003");
    await user.click(await within(palette()).findByRole("option", { name: /C4V-MD-003/ }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        code: "C4V-MD-003",
        explain: "C4V-MD-003",
        department: "all",
      }),
    );
  });
});
