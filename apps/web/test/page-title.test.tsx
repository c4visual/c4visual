// The browser tab names the page: "<page> · C4visual · <company>", with the ref before
// the product name on a ref other than `main`; before, every tab read "C4visual". A page change
// is announced to screen readers in one polite live region ("Seite: <page>"); the first page and
// a change of search params are not, and the focus stays where it is.
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { DEFAULT_BRANDING } from "../src/theme/branding";
import { BrandingValueProvider } from "../src/theme/branding-provider";
import { type PageName, pageText, pageTitle, usePageTitle } from "../src/theme/page-title";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { NO_BRANDING, renderApp } from "./helpers";

afterEach(() => {
  document.title = "";
});

function announcer(): HTMLElement {
  const region = document.querySelector<HTMLElement>("[data-slot='route-announcer']");
  if (region === null) throw new Error("no route announcer");
  return region;
}

describe("the browser tab's title", () => {
  test.each([
    ["/r/main/landscape", "Unternehmenslandschaft · C4visual"],
    ["/r/main/process", "Prozesse · C4visual"],
    // A title with markup (the name and, for Experts, the id) passes its plain name.
    ["/r/main/process/order_to_cash", "Prozess-Journey · C4visual"],
    ["/r/main/masterdata/material", "Stammdaten-Karte · C4visual"],
    ["/r/main/e/element%3Aerp.pps", "Element · C4visual"],
    ["/r/main/review", "Prüfung · C4visual"],
    // The ref as the ref switcher shows it, on every ref but main.
    ["/r/scenario%2Ferp-2027/landscape", "Unternehmenslandschaft · scenario/erp-2027 · C4visual"],
    // The pages without the shell name themselves too.
    ["/nowhere", "Seite nicht gefunden · C4visual"],
  ])("%s reads '%s'", async (url, title) => {
    await renderApp({ url });
    await waitFor(() => expect(document.title).toBe(title));
  });

  test("a name from the data: the process, with the ref on a scenario", async () => {
    await renderApp({
      url: "/r/scenario%2Ferp-2027/process/o2c",
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    });
    await waitFor(() =>
      expect(document.title).toBe("Order-to-Cash · scenario/erp-2027 · C4visual"),
    );
  });

  test("the company name stays the end of the title, also on the sign-in page", async () => {
    const branding = { ...NO_BRANDING, name: "Muster Fertigung" };
    const app = await renderApp({ branding });
    await waitFor(() =>
      expect(document.title).toBe("Unternehmenslandschaft · C4visual · Muster Fertigung"),
    );
    app.unmount();

    await renderApp({ session: null, branding });
    await waitFor(() => expect(document.title).toBe("Anmelden · C4visual · Muster Fertigung"));
  });

  test("it follows the page and the language", async () => {
    const { user } = await renderApp();
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    await user.click(within(nav).getByRole("link", { name: "Prozesse" }));
    await waitFor(() => expect(document.title).toBe("Prozesse · C4visual"));

    await user.click(screen.getByRole("button", { name: "DE / EN – Sprache wechseln: English" }));
    await waitFor(() => expect(document.title).toBe("Processes · C4visual"));
  });
});

describe("the route announcement", () => {
  test("a page change is announced politely; the first page and search params are not", async () => {
    const { user, router } = await renderApp();
    const region = announcer();
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.className).toContain("sr-only");
    expect(region.textContent).toBe("");

    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    const link = within(nav).getByRole("link", { name: "Prozesse" });
    await user.click(link);
    await waitFor(() => expect(region.textContent).toBe("Seite: Prozesse"));
    // The focus stays on the link: nothing steals it.
    expect(document.activeElement).toBe(link);

    await user.click(within(nav).getByRole("link", { name: "Landschaft" }));
    await waitFor(() => expect(region.textContent).toBe("Seite: Unternehmenslandschaft"));

    // The grouping is a search param: it changes neither the announcement nor the page's name.
    await act(() =>
      router.navigate({
        to: "/r/$ref/landscape",
        params: { ref: "main" },
        search: { grouping: "site" },
      }),
    );
    expect(router.state.location.search).toMatchObject({ grouping: "site" });
    expect(region.textContent).toBe("Seite: Unternehmenslandschaft");
    expect(document.title).toBe("Unternehmenslandschaft · C4visual");
  });

  test("a drill-down renames the page in the tab and announces nothing", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/process",
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    });
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    await user.click(within(nav).getByRole("link", { name: "Landschaft" }));
    await waitFor(() => expect(announcer().textContent).toBe("Seite: Unternehmenslandschaft"));

    // Level and focus are search params; the header then names the focus (Vertrieb).
    await act(() =>
      router.navigate({
        to: "/r/$ref/landscape",
        params: { ref: "main" },
        search: { level: "L1", focus: "org:vertrieb" },
      }),
    );
    await waitFor(() => expect(document.title).toBe("Vertrieb · C4visual"));
    expect(announcer().textContent).toBe("Seite: Unternehmenslandschaft");

    // Back at the company level the name is the page's again, and still nothing is announced anew.
    await act(() => router.navigate({ to: "/r/$ref/landscape", params: { ref: "main" } }));
    await waitFor(() => expect(document.title).toBe("Unternehmenslandschaft · C4visual"));
    expect(announcer().textContent).toBe("Seite: Unternehmenslandschaft");

    // The next path change is announced as before.
    await user.click(within(nav).getByRole("link", { name: "Prozesse" }));
    await waitFor(() => expect(announcer().textContent).toBe("Seite: Prozesse"));

    // A page whose name comes from the data is announced by that name.
    await user.click(await screen.findByRole("link", { name: /Order-to-Cash/ }));
    await waitFor(() => expect(announcer().textContent).toBe("Seite: Order-to-Cash"));
  });

  test("in English, with the ref on a scenario, and on the way to a page without a ref", async () => {
    const { user, router } = await renderApp({
      url: "/r/scenario%2Ferp-2027/landscape",
      locale: "en",
    });
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    await user.click(within(nav).getByRole("link", { name: "Processes" }));
    await waitFor(() =>
      expect(announcer().textContent).toBe("Page: Processes · scenario/erp-2027"),
    );

    // Another shell mounts for the account pages; the announcer is outside the shells.
    await act(() => router.navigate({ to: "/account/api-tokens" }));
    await waitFor(() => expect(announcer().textContent).toBe("Page: API tokens"));
  });
});

function Named(props: { readonly name?: string; readonly at?: string }) {
  usePageTitle(props.name, props.at);
  return null;
}

describe("page title helpers", () => {
  test("the page before the branding's title, the ref between them", () => {
    const page: PageName = { name: "Order-to-Cash" };
    expect(pageText(page)).toBe("Order-to-Cash");
    expect(pageText({ ...page, ref: "scenario/erp-2027" })).toBe(
      "Order-to-Cash · scenario/erp-2027",
    );
    expect(pageTitle(undefined, "C4visual")).toBe("C4visual");
    expect(pageTitle(page, "C4visual · Muster Fertigung")).toBe(
      "Order-to-Cash · C4visual · Muster Fertigung",
    );
  });

  test("the mounted header names the page; without one the branding's title is back", () => {
    const tree = (...pages: readonly React.ReactNode[]) => (
      <BrandingValueProvider branding={DEFAULT_BRANDING}>{pages}</BrandingValueProvider>
    );
    const view = render(tree());
    expect(document.title).toBe("C4visual");

    view.rerender(tree(<Named key="a" name="Prozesse" at="main" />));
    expect(document.title).toBe("Prozesse · C4visual");
    // A commit id is shortened as the ref switcher shortens it; an empty name names nothing.
    view.rerender(
      tree(<Named key="a" name="Prozesse" at="0123456789abcdef0123456789abcdef01234567" />),
    );
    expect(document.title).toBe("Prozesse · 0123456 · C4visual");
    view.rerender(tree(<Named key="a" name=" " />));
    expect(document.title).toBe("C4visual");

    // The newest header is the page; when it leaves, the one before it is again.
    view.rerender(tree(<Named key="a" name="Prüfung" />, <Named key="b" name="Vorschlag 3" />));
    expect(document.title).toBe("Vorschlag 3 · C4visual");
    view.rerender(tree(<Named key="a" name="Prüfung" />));
    expect(document.title).toBe("Prüfung · C4visual");
    view.rerender(tree());
    expect(document.title).toBe("C4visual");
  });
});
