import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { apiCalls, currentPath, json, renderApp, session } from "./helpers";
import { DIAGNOSTICS, MEDIENBRUCH, reviewRoutes } from "./review-fixtures";

const EXPERT = session({ role: "expert" });

function panel(name = "Befunde") {
  return screen.getByRole("region", { name });
}

/** The table rows as cell texts: `[severity, finding, element]`; Experts also the code at the end. */
function rows(): string[][] {
  return within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent ?? ""),
    );
}

/** The codes of the shown rows (`data-code`), in every audience mode. */
function codes(): (string | null)[] {
  return within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.getAttribute("data-code"));
}

async function openList(options: Parameters<typeof renderApp>[0] = {}) {
  const app = await renderApp({ url: "/r/main/diagnostics", routes: reviewRoutes(), ...options });
  await screen.findByRole("table");
  return app;
}

describe("diagnostics list", () => {
  test("shows severity, translated message and the element, with names for Management", async () => {
    await openList();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Diagnosen");
    // Codes are technical ids: only Experts see them (docs/design/README.md, content rules).
    expect(
      within(screen.getByRole("table"))
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Schwere", "Meldung", "Element"]);
    expect(screen.getByRole("table").textContent).not.toMatch(/C4V-/);
    expect(codes()).toEqual([
      "C4V-REF-001",
      "C4V-LOC-001",
      "C4V-PR-003",
      "C4V-ORG-002",
      "C4V-CAP-001",
    ]);
    expect(rows()).toEqual([
      [
        "Fehler",
        "Unbekannter Verweis: „erp.vertreib“ wurde nicht gefunden. Meinten Sie „erp.vertrieb“?",
        "CRM",
      ],
      [
        "Warnung",
        "„Lieferantenbewertung.xlsx“ ist ein lokales Element der Abteilung „Einkauf“ (Schatten-IT) und wartet auf Prüfung: in den Katalog übernehmen oder einem Katalogelement zuordnen.",
        "Lieferantenbewertung.xlsx",
      ],
      [
        "Warnung",
        "Medienbruch im Prozess „Order-to-Cash“: „Angebot“ geht von „CRM“ (Schritt „Angebot erstellen“) an „ERP“ (Schritt „Auftrag erfassen“), aber keine Schnittstelle überträgt die Daten. Sie werden von Hand übergeben.",
        "Order-to-Cash",
      ],
      [
        "Hinweis",
        "Es muss genau ein Unternehmen (company) deklariert sein, gefunden: 0.",
        "Gesamter Workspace",
      ],
      [
        "Hinweis",
        "Die Fähigkeit „Qualitätsprüfung“ wird von keinem System und keinem Modul unterstützt (Lücke).",
        "Qualitätsprüfung",
      ],
    ]);
    // The counts as on the Expert design: errors always, then warnings and info.
    const chips = within(panel()).getAllByText(/Fehler$|Warnungen$|Hinweise$/, {
      selector: "span",
    });
    expect(chips.map((chip) => chip.textContent)).toEqual([
      "1 Fehler",
      "2 Warnungen",
      "2 Hinweise",
    ]);
  });

  test("severity ties use the existing diagnostic key, independent of response order", async () => {
    const fallback = reviewRoutes();
    await openList({
      routes: (request) =>
        request.method === "GET" && request.url === "/api/v1/refs/main/diagnostics"
          ? json(200, { diagnostics: [...DIAGNOSTICS].reverse(), commit: EXAMPLE_COMMIT })
          : fallback(request),
    });
    expect(codes()).toEqual([
      "C4V-REF-001",
      "C4V-LOC-001",
      "C4V-PR-003",
      "C4V-ORG-002",
      "C4V-CAP-001",
    ]);
    expect(DIAGNOSTICS[0]?.code).toBe("C4V-ORG-002");
  });

  test("targets link to their element page at the ref", async () => {
    await openList({ url: "/r/scenario%2Ferp-2027/diagnostics" });

    expect(screen.getByRole("link", { name: "Order-to-Cash" }).getAttribute("href")).toBe(
      "/r/scenario%2Ferp-2027/e/process%3Ao2c",
    );
    expect(screen.getByRole("link", { name: "CRM" }).getAttribute("href")).toBe(
      "/r/scenario%2Ferp-2027/e/element%3Acrm",
    );
  });

  test("Expert mode shows DSL paths in Plex Mono and the source location", async () => {
    const { user } = await openList();

    await user.click(screen.getByRole("button", { name: "Expert" }));

    const table = screen.getByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Schwere", "Befund", "Element", "Code"]);
    await screen.findByRole("button", { name: /^Medienbruch: Daten von Hand übergeben/ });
    const medienbruch = rows().find((row) => row[3] === "C4V-PR-003");
    expect(medienbruch).toEqual([
      "Warnung",
      // The name of the code, which opens the explanation, then the message.
      "Medienbruch: Daten von Hand übergebenMedienbruch im Prozess „o2c“: „angebot“ geht von „crm“ (Schritt „Task_Angebot“) an „erp“ (Schritt „Task_Auftrag“), aber keine Schnittstelle überträgt die Daten. Sie werden von Hand übergeben.",
      // The source stands below the element.
      "o2cdepartments/vertrieb/vertrieb.c4v:34",
      "C4V-PR-003",
    ]);
    expect(within(table).getByRole("link", { name: "o2c" }).className).toContain("font-mono");
  });

  test.each([
    ["org:vertrieb", true],
    ["org:einkauf", false],
  ] as const)(
    "shows the handover action only in the KeyUser's scope (%s)",
    async (department, eligible) => {
      await openList({
        url: "/r/main/diagnostics?department=all",
        session: session({ role: "keyuser", departments: [department] }),
      });
      const link = screen.queryByRole("link", { name: "Datenfluss erfassen" });
      if (eligible) expect(link?.getAttribute("href")).toContain("/r/main/my-area?");
      else expect(link).toBeNull();
      expect(screen.queryByRole("link", { name: "Lokales Element prüfen" })).toBeNull();
    },
  );

  test("opens maintenance on the selected scenario and hides it in Management mode", async () => {
    const { user } = await openList({ url: "/r/scenario%2Ferp-2027/diagnostics", session: EXPERT });
    const action = await screen.findByRole("link", { name: "Datenfluss erfassen" });
    expect(action.getAttribute("href")).toContain("/r/scenario%2Ferp-2027/my-area?");
    await user.click(screen.getByRole("button", { name: "Management" }));
    expect(screen.queryByRole("link", { name: "Datenfluss erfassen" })).toBeNull();
  });

  test("hides maintenance for a viewer using Expert mode", async () => {
    await openList({ preferences: { audience: "expert" } });
    expect(screen.getByRole("link", { name: "o2c" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Datenfluss erfassen" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Lokales Element prüfen" })).toBeNull();
  });

  test.each(["snapshot/ist-2026-q4", EXAMPLE_COMMIT])(
    "keeps actions out of read-only ref %s",
    async (ref) => {
      await openList({ url: `/r/${encodeURIComponent(ref)}/diagnostics`, session: EXPERT });
      expect(screen.queryByRole("link", { name: "Lokales Element prüfen" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Datenfluss erfassen" })).toBeNull();
      expect(screen.getByRole("link", { name: "o2c" })).toBeTruthy();
    },
  );

  test("filters by severity, kept in the URL", async () => {
    const { user, router } = await openList();

    await user.click(screen.getByRole("button", { name: "Warnungen" }));

    expect(codes()).toEqual(["C4V-LOC-001", "C4V-PR-003"]);
    expect(router.state.location.search).toEqual({ severity: "warning" });
    expect(screen.getByRole("button", { name: "Warnungen", pressed: true })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Alle" }));
    expect(rows()).toHaveLength(5);
    expect(router.state.location.search).toEqual({});
  });

  test("a deep link with a severity opens filtered; invalid values are ignored", async () => {
    await openList({ url: "/r/main/diagnostics?severity=info" });
    expect(codes()).toEqual(["C4V-ORG-002", "C4V-CAP-001"]);
    expect(screen.getByRole("button", { name: "Hinweise", pressed: true })).toBeTruthy();
  });

  test("a deep link with a code lists its findings, counted, as a removable chip", async () => {
    const { user, router } = await openList({ url: "/r/main/diagnostics?code=C4V-PR-003" });
    expect(codes()).toEqual(["C4V-PR-003"]);
    expect(within(panel()).getByText("1 Warnung")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Alle", pressed: true })).toBeTruthy();
    // The severity filter keeps the code.
    await user.click(screen.getByRole("button", { name: "Hinweise" }));
    expect(router.state.location.search).toEqual({ severity: "info", code: "C4V-PR-003" });
    expect(screen.getByText("Keine Befunde für diesen Filter.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Alle" }));
    await user.click(screen.getByRole("button", { name: "Filter entfernen: Code: C4V-PR-003" }));
    expect(router.state.location.search).toEqual({});
    expect(rows()).toHaveLength(5);
    expect(screen.queryByRole("button", { name: /^Filter entfernen/ })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Alle", pressed: true }),
    );
  });

  test("invalid filter values in the URL are ignored", async () => {
    await openList({ url: "/r/main/diagnostics?severity=fatal&department=vertrieb&code=PR-3" });
    expect(rows()).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Alle", pressed: true })).toBeTruthy();
  });

  test("filters by department through the API", async () => {
    const { user, router, fetchMock } = await openList();

    await user.selectOptions(screen.getByRole("combobox", { name: "Abteilung" }), "Vertrieb");

    await waitFor(() => expect(codes()).toEqual(["C4V-REF-001", "C4V-PR-003"]));
    expect(router.state.location.search).toEqual({ department: "org:vertrieb" });
    expect(apiCalls(fetchMock)).toContain(
      "GET /api/v1/refs/main/diagnostics?department=org%3Avertrieb",
    );
    expect(
      within(screen.getByRole("combobox", { name: "Abteilung" }))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Alle Abteilungen", "Einkauf", "Vertrieb"]);
  });

  // As Mein Bereich's select, the filter names the departments in Expert mode too,
  // while the findings keep their keys (ADR-0029).
  test("Expert mode names the departments in the filter, the findings keep their keys", async () => {
    const { user, router } = await openList();

    await user.click(screen.getByRole("button", { name: "Expert" }));

    const select = screen.getByRole("combobox", { name: "Abteilung" });
    const options = within(select).getAllByRole("option") as HTMLOptionElement[];
    expect(options.map((option) => [option.value, option.textContent])).toEqual([
      ["", "Alle Abteilungen"],
      ["org:einkauf", "Einkauf"],
      ["org:vertrieb", "Vertrieb"],
    ]);
    expect(rows().find((row) => row[3] === "C4V-PR-003")?.[2]).toMatch(/^o2c/);

    await user.selectOptions(select, "Vertrieb");
    await waitFor(() => expect(codes()).toEqual(["C4V-REF-001", "C4V-PR-003"]));
    expect(router.state.location.search).toEqual({ department: "org:vertrieb" });
  });

  // A KeyUser opens the list on their own department, kept in the URL.
  test("Key-User mode preselects the session's first department, kept in the URL", async () => {
    const { user, router, fetchMock } = await renderApp({
      url: "/r/main/diagnostics?severity=error",
      session: session({ role: "keyuser", departments: ["org:vertrieb", "org:einkauf"] }),
      routes: reviewRoutes(),
    });

    await waitFor(() => expect(codes()).toEqual(["C4V-REF-001"]));
    expect(router.state.location.search).toEqual({
      severity: "error",
      department: "org:vertrieb",
    });
    expect(apiCalls(fetchMock)).not.toContain("GET /api/v1/refs/main/diagnostics");
    const select = screen.getByRole("combobox", { name: "Abteilung" }) as HTMLSelectElement;
    expect(select.value).toBe("org:vertrieb");

    // "All departments" stays in the URL, so a reload does not narrow the list again.
    await user.selectOptions(select, "Alle Abteilungen");
    await waitFor(() => expect(codes()).toEqual(["C4V-REF-001"]));
    expect(router.state.location.search).toEqual({ severity: "error", department: "all" });
    expect(apiCalls(fetchMock)).toContain("GET /api/v1/refs/main/diagnostics");
    expect(select.value).toBe("");

    await user.click(screen.getByRole("button", { name: "Alle" }));
    expect(rows()).toHaveLength(5);
    expect(router.state.location.search).toEqual({ department: "all" });
  });

  // As Mein Bereich: a scope department the ref's model does not declare is skipped.
  test("Key-User mode skips a session department the model does not declare", async () => {
    const { router, fetchMock } = await renderApp({
      url: "/r/main/diagnostics",
      session: session({ role: "keyuser", departments: ["org:nirgendwo", "org:einkauf"] }),
      routes: reviewRoutes(),
    });

    await waitFor(() =>
      expect(router.state.location.search).toEqual({ department: "org:einkauf" }),
    );
    const select = (await screen.findByRole("combobox", {
      name: "Abteilung",
    })) as HTMLSelectElement;
    expect(select.value).toBe("org:einkauf");
    expect(apiCalls(fetchMock)).not.toContain("GET /api/v1/refs/main/diagnostics");
  });

  test("Key-User mode opens every department when the model declares none of the scope", async () => {
    const { router, fetchMock } = await openList({
      session: session({ role: "keyuser", departments: ["org:nirgendwo"] }),
    });

    expect(rows()).toHaveLength(5);
    expect(router.state.location.search).toEqual({});
    expect((screen.getByRole("combobox", { name: "Abteilung" }) as HTMLSelectElement).value).toBe(
      "",
    );
    expect(apiCalls(fetchMock).filter((call) => call.includes("/refs/main/diagnostics"))).toEqual([
      "GET /api/v1/refs/main/diagnostics",
    ]);
  });

  test("Key-User mode keeps a department from the URL, and all departments", async () => {
    await openList({
      url: "/r/main/diagnostics?department=all",
      session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
    });
    expect(rows()).toHaveLength(5);
    expect((screen.getByRole("combobox", { name: "Abteilung" }) as HTMLSelectElement).value).toBe(
      "",
    );
  });

  test("other modes open every department", async () => {
    const { router } = await openList({
      session: session({ role: "admin", departments: ["org:vertrieb"] }),
    });
    expect(rows()).toHaveLength(5);
    expect(router.state.location.search).toEqual({});
  });

  test("a filter without findings says so", async () => {
    await renderApp({
      url: "/r/main/diagnostics?department=org%3Aeinkauf&severity=error",
      routes: reviewRoutes(),
    });
    expect(await screen.findByText("Keine Befunde für diesen Filter.")).toBeTruthy();
  });

  test("no findings: the green check result", async () => {
    await renderApp({ url: "/r/main/diagnostics", routes: reviewRoutes({ diagnostics: [] }) });

    expect(await screen.findByText("Keine Befunde: alle Prüfungen bestanden.")).toBeTruthy();
    const chip = within(panel()).getByText("0 Fehler");
    expect(chip.getAttribute("data-tone")).toBe("ok");
  });

  test("a ref without files explains it, and invites experts to upload", async () => {
    await renderApp({
      url: "/r/main/diagnostics",
      routes: reviewRoutes({ diagnostics: 404, model: 404 }),
    });
    expect(
      (await screen.findByText(/Für diese Version gibt es noch keine Architekturdateien/))
        .textContent,
    ).toBe("Für diese Version gibt es noch keine Architekturdateien.");
  });

  test("experts see the upload hint when the ref has no files yet", async () => {
    await renderApp({
      url: "/r/main/diagnostics",
      session: EXPERT,
      routes: reviewRoutes({ diagnostics: 404, model: 404 }),
    });
    expect(
      await screen.findByText(/Laden Sie die Dateien des Workspace hoch, um zu beginnen/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hochladen" })).toBeTruthy();
  });

  // Management mode (an admin's default) offers no upload. It names the switch to
  // Key-User or Expert mode instead, in one neutral line without a button.
  test("an admin in Management mode is told to switch modes, without a button", async () => {
    const { user } = await renderApp({
      url: "/r/main/diagnostics",
      session: session({ role: "admin" }),
      routes: reviewRoutes({ diagnostics: 404, model: 404 }),
    });
    expect(
      (await screen.findByText(/Für diese Version gibt es noch keine Architekturdateien/))
        .textContent,
    ).toBe(
      "Für diese Version gibt es noch keine Architekturdateien. Zum Hochladen wechseln Sie oben " +
        "in den Modus Key-User oder Expert.",
    );
    expect(screen.queryByRole("button", { name: "Hochladen" })).toBeNull();

    // In Expert mode the upload is there, and the hint gives way to the upload invitation.
    await user.click(screen.getByRole("button", { name: "Expert" }));
    expect((await screen.findByText(/Laden Sie die Dateien des Workspace hoch/)).textContent).toBe(
      "Für diese Version gibt es noch keine Architekturdateien. Laden Sie die Dateien des " +
        "Workspace hoch, um zu beginnen.",
    );
    expect(screen.getByRole("button", { name: "Hochladen" })).toBeTruthy();
  });

  test("the switch hint in English", async () => {
    await renderApp({
      url: "/r/main/diagnostics",
      locale: "en",
      session: session({ role: "admin" }),
      routes: reviewRoutes({ diagnostics: 404, model: 404 }),
    });
    expect(
      (await screen.findByText(/This version has no architecture files yet/)).textContent,
    ).toBe(
      "This version has no architecture files yet. To upload, switch to Key user or Expert mode " +
        "at the top.",
    );
  });

  test("a viewer in Management mode gets no switch hint", async () => {
    await renderApp({
      url: "/r/main/diagnostics",
      session: session({ role: "viewer" }),
      routes: reviewRoutes({ diagnostics: 404, model: 404 }),
    });
    expect(
      (await screen.findByText(/Für diese Version gibt es noch keine Architekturdateien/))
        .textContent,
    ).toBe("Für diese Version gibt es noch keine Architekturdateien.");
  });

  test("a failing request shows an error", async () => {
    await renderApp({ url: "/r/main/diagnostics", routes: reviewRoutes({ diagnostics: 500 }) });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Die Diagnosen konnten nicht geladen werden.",
    );
  });

  test("in English", async () => {
    await openList({ locale: "en" });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Diagnostics");
    expect(rows()[0]).toEqual([
      "Error",
      "Unknown reference: “erp.vertreib” was not found. Did you mean “erp.vertrieb”?",
      "CRM",
    ]);
    expect(within(panel("Findings")).getByText("1 error")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Warnings" })).toBeTruthy();
  });
});

describe("the explanation of a finding", () => {
  const EXPLANATION = "Medienbruch: Daten von Hand übergeben";
  const nameButton = () => screen.findByRole("button", { name: `${EXPLANATION} Erklärung` });
  const explanation = () => screen.queryByRole("region", { name: EXPLANATION });

  /** A window as narrow as a phone, or a wide one. */
  function windowIs(narrow: boolean) {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: narrow && query === "(max-width: 1179px)",
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  }
  afterEach(() => vi.unstubAllGlobals());

  test("its name opens it beside the list, with the focus; Esc closes it and gives the focus back", async () => {
    const { user, router } = await openList({ session: EXPERT });
    const button = await nameButton();
    expect(button.getAttribute("aria-expanded")).toBe("false");

    await user.click(button);

    const aside = await waitFor(() => {
      const found = explanation();
      if (found === null) throw new Error("no explanation yet");
      return found;
    });
    expect(
      within(aside)
        .getAllByRole("heading")
        .map((heading) => heading.textContent),
    ).toEqual([EXPLANATION, "Was das heißt", "Warum es wichtig ist", "So beheben Sie es"]);
    expect(aside.textContent).toContain("C4V-PR-003 · Warnung");
    expect(within(aside).getAllByRole("listitem").length).toBeGreaterThan(1);
    expect(document.activeElement?.textContent).toBe(EXPLANATION);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.getAttribute("aria-controls")).toBe(aside.id);
    // Beside the list, not in it, and the list stays.
    expect(aside.closest("table")).toBeNull();
    expect(rows()).toHaveLength(5);
    expect(router.state.location.search).toEqual({ explain: "C4V-PR-003" });

    await user.keyboard("{Escape}");
    await waitFor(() => expect(explanation()).toBeNull());
    expect(document.activeElement).toBe(button);
    expect(router.state.location.search).toEqual({});
  });

  test("it shows only its findings, and links to its entry in the help", async () => {
    const { user, router } = await openList({ session: EXPERT });
    await user.click(await nameButton());
    const aside = await screen.findByRole("region", { name: EXPLANATION });
    expect(
      within(aside).getByRole("link", { name: "In der Hilfe öffnen" }).getAttribute("href"),
    ).toBe("/help/de/reference/diagnostics#c4v-pr-003");

    await user.click(within(aside).getByRole("button", { name: "Nur diese Befunde zeigen (1)" }));
    await waitFor(() => expect(codes()).toEqual(["C4V-PR-003"]));
    expect(router.state.location.search).toEqual({ code: "C4V-PR-003", explain: "C4V-PR-003" });
    // The list shows only them now: the button has nothing left to do, and the focus stays in the explanation.
    expect(screen.queryByRole("button", { name: /^Nur diese Befunde/ })).toBeNull();
    expect(document.activeElement?.textContent).toBe(EXPLANATION);

    await user.click(within(aside).getByRole("button", { name: "Erklärung schließen" }));
    await waitFor(() => expect(explanation()).toBeNull());
  });

  // #815: „15 Befunde“ beside a button „(2)“, with a department chosen, and nothing said why.
  test.each([
    ["de", "Nur diese Befunde zeigen (1)", "2 Befunde", "1 in dieser Abteilung, 2 insgesamt"],
    ["en", "Show only these findings (1)", "2 findings", "1 in this department, 2 in total"],
  ] as const)(
    "it says how many findings the department has of all, in %s",
    async (locale, button, all, ofDepartment) => {
      const second = { ...MEDIENBRUCH, target: "element:erp" } as const;
      const open = (search: string) =>
        openList({
          locale,
          url: `/r/main/diagnostics?explain=C4V-PR-003${search}`,
          session: EXPERT,
          workspace: {
            result: { ...result, diagnostics: [MEDIENBRUCH, second] },
            files: EXAMPLE_FILES,
            commit: EXAMPLE_COMMIT,
          },
          routes: reviewRoutes({ diagnostics: [MEDIENBRUCH, second] }),
        });
      const result = await compiledExample();
      const count = () => document.querySelector("[data-explanation] p")?.textContent;

      const { unmount } = await open("");
      await waitFor(() => expect(count()).toContain(all));
      expect(count()).not.toContain(ofDepartment);
      expect(screen.getByRole("button", { name: button.replace("1", "2") })).toBeTruthy();
      unmount();

      await open("&department=org%3Avertrieb");
      await waitFor(() => expect(count()).toContain(ofDepartment));
      expect(screen.getByRole("button", { name: button })).toBeTruthy();
    },
  );

  test("in a narrow window it stands below its row", async () => {
    windowIs(true);
    const { user } = await openList({ session: EXPERT });
    await user.click(await nameButton());
    const aside = await screen.findByRole("region", { name: EXPLANATION });
    expect(aside.closest("tr")?.previousElementSibling?.getAttribute("data-code")).toBe(
      "C4V-PR-003",
    );
  });

  test("Key-User mode shows the name and the same explanation without the code", async () => {
    const { user } = await openList({
      url: "/r/main/diagnostics?department=all",
      session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
    });
    await user.click(await nameButton());
    const aside = await screen.findByRole("region", { name: EXPLANATION });
    expect(aside.textContent).toContain("So beheben Sie es");
    expect(aside.textContent).not.toMatch(/C4V-/);
    expect(screen.getByRole("table").textContent).not.toMatch(/C4V-/);
    // What the finding offers today stays at its message.
    expect(screen.getByRole("link", { name: "Datenfluss erfassen" })).toBeTruthy();
  });

  test("the address opens it, also for a code this version has no finding of", async () => {
    await renderApp({
      url: "/r/main/diagnostics?code=C4V-DOC-001&explain=C4V-DOC-001",
      routes: reviewRoutes(),
      session: EXPERT,
    });
    expect(await screen.findByText("Diese Version hat keinen solchen Befund.")).toBeTruthy();
    const aside = await screen.findByRole("region", { name: "Dokument ohne gültigen Text" });
    expect(aside.textContent).toContain("Fehler");
    // Words of the file language, not the backticks around them.
    expect([...aside.querySelectorAll("code")].map((code) => code.textContent)).toContain("url");
    expect(aside.textContent).not.toContain("`");
  });
});

test("an address that asks for a code there is none of explains nothing", async () => {
  await openList({ url: "/r/main/diagnostics?explain=C4V-ZZ-999", session: EXPERT });
  await screen.findByRole("button", { name: /^Medienbruch: Daten von Hand übergeben/ });
  expect(document.querySelector("[data-explanation]")).toBeNull();
  // The list keeps the whole width.
  expect(screen.getByRole("region", { name: "Befunde" }).parentElement?.className).not.toContain(
    "372px",
  );
});

describe("navigation", () => {
  // The landscape renders the real compiled example (the review fixtures' model is too thin).
  async function workspace() {
    return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
  }

  test("the sidebar entry opens the list at the current ref", async () => {
    const { user, router } = await renderApp({
      url: "/r/scenario%2Ferp-2027/landscape",
      workspace: await workspace(),
    });

    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    await user.click(within(nav).getByRole("link", { name: "Diagnosen" }));

    await waitFor(() => expect(currentPath(router)).toBe("/r/scenario%2Ferp-2027/diagnostics"));
    expect(within(nav).getByRole("link", { name: "Diagnosen" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  test("the command palette opens it too", async () => {
    const { user, router } = await renderApp({ workspace: await workspace() });

    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("diagnosen{Enter}");

    await waitFor(() => expect(currentPath(router)).toBe("/r/main/diagnostics"));
    expect(await screen.findByRole("heading", { level: 1, name: "Diagnosen" })).toBeTruthy();
  });
});
