import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderApp, session } from "./helpers";

const build = {
  version: "0.0.0-dev+1234567890ab",
  commit: "1234567890abcdef1234567890abcdef12345678",
};

test.each([
  ["de", "Über C4visual", "Schließen"],
  ["en", "About C4visual", "Close"],
] as const)(
  "the %s account menu and About dialog identify the running server",
  async (locale, title, close) => {
    const { user } = await renderApp({ locale, session: session({ build }) });
    const avatar = screen.getByRole("button", { name: /Dirk Mertens/ });
    await user.click(avatar);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText(`C4visual ${build.version}`)).toBeTruthy();
    await user.click(within(menu).getByRole("menuitem", { name: title }));
    const dialog = await screen.findByRole("dialog", { name: title });
    expect(within(dialog).getByText(build.version)).toBeTruthy();
    expect(within(dialog).getByText(build.commit)).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "MIT" }).getAttribute("href")).toBe(
      "/LICENSE.txt",
    );
    expect(
      within(dialog)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toContain("/THIRD-PARTY-NOTICES.txt");
    const docs = within(dialog).getByRole("link", {
      name: locale === "de" ? "Dokumentation" : "Documentation",
    });
    expect(docs.getAttribute("href")).toBe(locale === "de" ? "/help/de/" : "/help/");
    expect(docs.getAttribute("hreflang")).toBe(locale);
    expect(docs.getAttribute("target")).toBe("_blank");
    expect(docs.getAttribute("rel")).toContain("noopener");
    expect(docs.getAttribute("rel")).toContain("noreferrer");
    await user.click(within(dialog).getByRole("button", { name: close }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(avatar);
  },
);

test("an older server is explicit about unavailable build identity", async () => {
  const { user } = await renderApp();
  await user.click(screen.getByRole("button", { name: /Dirk Mertens/ }));
  await user.click(await screen.findByRole("menuitem", { name: "Über C4visual" }));
  expect(within(screen.getByRole("dialog")).getAllByText("Nicht verfügbar")).toHaveLength(2);
});
