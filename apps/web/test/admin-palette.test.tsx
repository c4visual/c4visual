import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  ADMIN_PAGES,
  ARCHITECTURE_TABLES,
  KPI_TABS,
  MASTER_DATA_TABS,
  NAV_ENTRIES,
} from "../src/components/shell/navigation";
import { createI18n } from "../src/i18n";
import { ADMIN_TAB_NAMES } from "./admin-tabs";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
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
  await user.click(screen.getByRole("option", { name: /Wissens-Container/ }));
  await waitFor(() => expect(currentPath(router)).toBe("/admin/knowledge-container"));
});

// #813: „Protokoll“ stood in place 8 of 11, below the elements and views the search matched loosely.
describe.each(["de", "en"] as const)("exactly the name of a page, in %s", (locale) => {
  const { t } = createI18n(locale);
  /** Each name with the entries that have it: two pages may share one („Reports“). */
  const byName = new Map<string, Set<string>>();
  const add = (title: string, ...names: string[]) => {
    for (const name of [title, ...names])
      byName.set(name, (byName.get(name) ?? new Set()).add(title));
  };
  for (const page of NAV_ENTRIES) add(t(page.title), t(page.label));
  for (const page of [...ARCHITECTURE_TABLES, ...KPI_TABS, ...MASTER_DATA_TABS]) add(t(page.title));
  add(t("shell.palette.apiTokens"), t("account.apiTokens.title"));
  add(t("shell.palette.notifications"));
  add(t("shell.palette.password"));
  for (const page of ADMIN_PAGES) add(t(page.title), t(page.tab));
  const names = [...byName];

  // In parts, so that no test takes long.
  test.each([0, 1, 2, 3, 4])("brings that page first (part %i)", async (part) => {
    const { user } = await renderApp({
      locale,
      session: session({ role: "admin", mail: true, localAccount: true }),
      preferences: { audience: "expert" },
    });
    await user.keyboard("{Control>}k{/Control}");
    const dialog = screen.getByRole("dialog", { name: t("shell.palette.title") });
    const input = within(dialog).getByRole("combobox");
    for (const [name, titles] of names.filter((_, i) => i % 5 === part)) {
      fireEvent.change(input, { target: { value: name.toUpperCase() } });
      const options = [...dialog.querySelectorAll("[cmdk-item]")];
      const found = options.map((option) => option.querySelector("b")?.textContent);
      expect(new Set(found.slice(0, titles.size)), name).toEqual(titles);
      expect(options[0]?.getAttribute("aria-selected"), name).toBe("true");
      // Not a second time in its own group.
      const values = options.map((option) => option.getAttribute("data-value"));
      expect(new Set(values).size, name).toBe(values.length);
    }
  });
});

test("it stands above the elements that match („Qualitätsprüfung“), and Enter opens it", async () => {
  const { user, router } = await renderApp({
    session: session({ role: "admin" }),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
  });
  await user.keyboard("{Control>}k{/Control}");
  const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
  await user.paste("Prüfung");
  await waitFor(() =>
    expect(dialog.querySelectorAll("[cmdk-group-heading]")[1]?.textContent).toBe("Elemente"),
  );
  expect(dialog.querySelector("[cmdk-item] b")?.textContent).toBe("Prüfung");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(currentPath(router)).toBe("/r/main/review"));
});

test("part of a name moves no page, and a page the person may not open is not offered", async () => {
  const { user } = await renderApp({ session: session({ role: "viewer" }) });
  await user.keyboard("{Control>}k{/Control}");
  const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
  const headings = () =>
    [...dialog.querySelectorAll("[cmdk-group-heading]")].map((node) => node.textContent);
  await user.paste("Diagnose");
  expect(headings()).not.toContain("Seite");
  await user.paste("n");
  expect(headings()[0]).toBe("Seite");
  await user.clear(within(dialog).getByRole("combobox"));
  await user.paste("Protokoll");
  expect(headings()).not.toContain("Seite");
});
