import { screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { ADMIN_PAGES } from "../src/components/shell/navigation";
import { ADMIN_TAB_NAMES } from "./admin-tabs";
import { currentPath, renderApp, session } from "./helpers";

const group = () =>
  within(screen.getByRole("dialog", { name: "Befehlspalette" })).getByRole("group", {
    name: "Administration",
  });

test("an admin finds every page of the Administration by the name of its tab, and opens it", async () => {
  const { user, router } = await renderApp({ session: session({ role: "admin" }) });
  await user.keyboard("{Control>}k{/Control}");
  const search = within(screen.getByRole("dialog", { name: "Befehlspalette" })).getByRole(
    "combobox",
  );
  const names = within(group())
    .getAllByRole("option")
    .map((option) => option.textContent);
  expect(names).toHaveLength(ADMIN_PAGES.length);
  // Each is found by the name of its tab: „Alle API-Tokens“ holds the tab's „API-Tokens“, too.
  ADMIN_PAGES.forEach(({ to }, i) => {
    expect(names[i], to).toContain(ADMIN_TAB_NAMES[to]);
  });
  await user.click(search);
  await user.paste("Wissens-Container");
  await user.click(within(group()).getByRole("option", { name: /Wissens-Container/ }));
  await waitFor(() => expect(currentPath(router)).toBe("/admin/knowledge-container"));
});
