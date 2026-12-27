import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { currentPath, renderApp, session } from "./helpers";

describe("shell in German and English", () => {
  test("renders the frame in German", async () => {
    await renderApp({ locale: "de" });

    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Landschaft",
      "Mein Bereich",
      "Prozesse",
      "Anleitungen",
      "Stammdaten",
      "Kennzahlen",
      "Fähigkeiten",
      "Architektur",
      "Diagnosen",
      "Prüfung",
    ]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Unternehmenslandschaft");
    // The Main design's search field: the palette finds elements too.
    expect(
      screen.getByRole("button", { name: /^Suchen: System, Prozess, Stammdaten …/ }),
    ).toBeTruthy();
    const modes = screen.getByRole("group", { name: "Ansichtsmodus" });
    expect(
      within(modes)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Management", "Key-User", "Expert"]);
    expect(
      screen.getByRole("button", { name: "DE / EN – Sprache wechseln: English" }).textContent,
    ).toBe("DE/ EN");
    expect(screen.getByRole("button", { name: "Dunkles Design" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("de");
  });

  test("renders the frame in English", async () => {
    await renderApp({ locale: "en" });

    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Landscape",
      "My area",
      "Processes",
      "Instructions",
      "Master data",
      "KPIs",
      "Capabilities",
      "Architecture",
      "Diagnostics",
      "Review",
    ]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Company landscape");
    expect(
      screen.getByRole("button", { name: /^Search: system, process, master data …/ }),
    ).toBeTruthy();
    const modes = screen.getByRole("group", { name: "View mode" });
    expect(within(modes).getByRole("button", { name: "Key user" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "EN / DE – Switch language: Deutsch" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Dark theme" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
  });

  test("the DE/EN button switches the language and remembers it", async () => {
    const { user } = await renderApp({ locale: "de" });

    await user.click(screen.getByRole("button", { name: "DE / EN – Sprache wechseln: English" }));

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Company landscape");
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem("c4v.locale")).toBe("en");
  });
});

describe("routes", () => {
  test("/ opens the landscape of the default ref", async () => {
    const { router } = await renderApp({ url: "/" });

    expect(currentPath(router)).toBe("/r/main/landscape");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Unternehmenslandschaft");
  });

  test("a ref without a view opens its landscape", async () => {
    const { router } = await renderApp({ url: "/r/main" });

    expect(currentPath(router)).toBe("/r/main/landscape");
  });

  test.each([
    ["/r/main/landscape", "Unternehmenslandschaft", "Landschaft"],
    ["/r/main/my-area", "Mein Bereich", "Mein Bereich"],
    ["/r/main/my-area?department=org%3Avertrieb", "Mein Bereich", "Mein Bereich"],
    ["/r/main/process", "Wertströme", "Prozesse"],
    ["/r/main/process/order_to_cash", "Prozess-Journey", "Prozesse"],
    ["/r/main/masterdata/data-ownership", "Datenhoheitsmatrix", "Stammdaten"],
    ["/r/main/masterdata/material", "Stammdaten-Karte", "Stammdaten"],
    ["/r/main/capabilities", "Fähigkeitenlandkarte", "Fähigkeiten"],
    ["/r/main/kpis", "Kennzahlen", "Kennzahlen"],
    ["/r/main/kpis/reports", "Berichte", "Kennzahlen"],
    ["/r/main/kpis/measure%3Anettoumsatz", "Kennzahl", "Kennzahlen"],
    ["/r/main/diagnostics", "Diagnosen", "Diagnosen"],
    ["/r/main/review", "Prüfung", "Prüfung"],
    ["/r/main/review?status=closed", "Prüfung", "Prüfung"],
    ["/r/main/e", "Katalog", "Architektur"],
    ["/r/main/e/", "Katalog", "Architektur"],
    ["/r/main/e/element%3Aerp.pps", "Element", "Architektur"],
  ])("%s shows its page and marks its section", async (url, title, section) => {
    await renderApp({ url });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    const current = within(nav)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page")
      .map((link) => link.textContent);
    expect(current).toEqual([section]);
  });

  test("an unknown ref is not found", async () => {
    await renderApp({ url: "/r/feature%2Fx/landscape" });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Seite nicht gefunden");
    expect(screen.getByRole("link", { name: "Zur Landschaft" }).getAttribute("href")).toBe(
      "/r/main/landscape",
    );
  });

  test("an unknown path is not found", async () => {
    await renderApp({ url: "/nowhere", locale: "en" });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Page not found");
  });

  test("sidebar links keep the ref of the URL", async () => {
    await renderApp({ url: "/r/scenario%2Ferp-2027/landscape" });

    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(within(nav).getByRole("link", { name: "Fähigkeiten" }).getAttribute("href")).toBe(
      "/r/scenario%2Ferp-2027/capabilities",
    );
  });
});

describe("element ids follow the audience mode", () => {
  test("Expert mode shows the id from the URL, Management does not", async () => {
    const { user } = await renderApp({ url: "/r/main/process/order_to_cash" });
    expect(screen.queryByText("process:order_to_cash")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Expert" }));

    expect(screen.getByText("process:order_to_cash")).toBeTruthy();
  });
});

describe("avatar", () => {
  test("shows the initials of the signed-in user", async () => {
    await renderApp({ session: session({ user: { id: "u1", displayName: "Dirk Mertens" } }) });

    const avatar = await screen.findByRole("button", { name: "DM – Angemeldet als Dirk Mertens" });
    expect(avatar.textContent).toBe("DM");
  });
});
