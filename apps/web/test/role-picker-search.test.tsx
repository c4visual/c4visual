// The search field of the role pickers, as the System, data and interface menus have it
// (step-link-search.test.tsx): StepRoleField's "Andere Rolle" and the lane panel's "Wer
// arbeitet hier?" list the roles, actors and departments; with more than 15 entries ("Rolle der
// Lane" / "Keine Rolle" counted) the menu gets a search row at its top (focused on open, filters
// as you type under the headings with matches, Enter picks the first match, "Keine Treffer"); a
// menu with 15 or fewer stays the Radix menu with type-ahead. Both alone, with made-up performers.

import type { Locale } from "@c4visual/i18n";
import type { PerformerKey } from "@c4visual/model";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import type { PerformerOption } from "../src/features/process-edit/link-options";
import { LaneLinks } from "../src/features/process-edit/link-panel";
import { StepRoleField } from "../src/features/process-edit/step-link-form";
import { createI18n } from "../src/i18n";
import { exampleCompiled } from "./example";

/** `roles` roles, then `actors` actors and `departments` departments, as `linkOptions` sorts them. */
function performers(roles: number, actors: number, departments: number): PerformerOption[] {
  const option = (group: PerformerOption["group"], name: string, i: number): PerformerOption => {
    const path = `${name.toLowerCase()}_${i}`;
    return {
      key: `${group === "department" ? "org" : "element"}:${path}` as PerformerKey,
      label: `${name} ${i}`,
      path,
      group,
    };
  };
  return [
    ...Array.from({ length: roles }, (_, i) => option("role", "Sachbearbeiter", i + 1)),
    ...Array.from({ length: actors }, (_, i) => option("actor", "Kunde", i + 1)),
    ...Array.from({ length: departments }, (_, i) => option("department", "Abteilung", i + 1)),
  ];
}

function renderRole(props: {
  readonly options: readonly PerformerOption[];
  readonly performer?: PerformerKey;
  readonly inherited?: PerformerKey;
  readonly technical?: boolean;
  readonly locale?: Locale;
}) {
  const onChange = vi.fn<(performer: PerformerKey | null) => void>();
  const { unmount } = render(
    <I18nextProvider i18n={createI18n(props.locale ?? "de")}>
      <StepRoleField
        performer={props.performer}
        inherited={props.inherited}
        options={props.options}
        label={(key) => props.options.find((option) => option.key === key)?.label ?? key}
        writable
        technical={props.technical}
        onChange={onChange}
      />
    </I18nextProvider>,
  );
  return { user: userEvent.setup({ delay: null }), onChange, unmount };
}

/** Opens a menu from its button with the keyboard; `searched`: one with the search field. */
async function openMenu(
  user: ReturnType<typeof userEvent.setup>,
  button: HTMLElement,
  searched = true,
) {
  button.focus();
  await user.keyboard("{Enter}");
  return screen.findByRole(searched ? "dialog" : "menu");
}

function itemNames(menu: HTMLElement): (string | null)[] {
  return [...menu.querySelectorAll('[role="menuitemradio"], [role="option"]')].map(
    (item) => item.textContent,
  );
}

function otherRole(): HTMLElement {
  return screen.getByRole("button", { name: "Andere Rolle" });
}

const MANY = performers(10, 4, 4);

describe("a role menu with 15 entries or fewer", () => {
  test("stays the Radix menu with type-ahead", async () => {
    // "Keine eigene Rolle" and 14 performers.
    const { user } = renderRole({ options: performers(8, 3, 3) });
    const menu = await openMenu(user, otherRole(), false);
    expect(within(menu).queryByRole("combobox")).toBeNull();
    expect(itemNames(menu)).toHaveLength(15);
    await user.keyboard("A");
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Abteilung 1"));
  });
});

describe("'Andere Rolle' with more than 15 entries", () => {
  test("opens with the search field focused; typing filters under the headings, Enter picks", async () => {
    const { user, onChange } = renderRole({ options: MANY });
    const menu = await openMenu(user, otherRole());
    const field = within(menu).getByRole("combobox", { name: "Rollen suchen" });
    expect(field.getAttribute("placeholder")).toBe("Suchen …");
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(itemNames(menu)).toHaveLength(19);
    expect(itemNames(menu)[0]).toBe("Keine eigene Rolle");
    expect(menu.textContent).toContain("Rollen");
    expect(menu.textContent).toContain("Externe Akteure");
    expect(menu.textContent).toContain("Abteilungen");

    // No type-ahead: the letters go into the field and filter; a heading only with matches.
    await user.keyboard("kunde");
    expect(document.activeElement).toBe(field);
    expect(itemNames(menu)).toEqual(["Kunde 1", "Kunde 2", "Kunde 3", "Kunde 4"]);
    expect(menu.textContent).toContain("Externe Akteure");
    expect(menu.textContent).not.toContain("Abteilungen");

    await user.keyboard(" 3{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onChange).toHaveBeenCalledExactlyOnceWith("element:kunde_3");
  });

  test("'Rolle der Lane' by its beginning; no match says so; the query empties", async () => {
    const { user, onChange } = renderRole({
      options: MANY,
      performer: "element:kunde_1" as PerformerKey,
      inherited: "element:sachbearbeiter_1" as PerformerKey,
    });
    const menu = await openMenu(user, otherRole());
    await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
    await user.keyboard("lane");
    expect(itemNames(menu)).toEqual([]);
    await user.clear(within(menu).getByRole("combobox"));
    await user.keyboard("rolle");
    expect(itemNames(menu)).toEqual(["Rolle der Lane"]);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onChange).toHaveBeenCalledExactlyOnceWith(null);

    const again = await openMenu(user, otherRole());
    const field = within(again).getByRole("combobox");
    expect(field).toHaveProperty("value", "");
    expect(itemNames(again)).toHaveLength(19);
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.keyboard("xyz");
    expect(itemNames(again)).toEqual([]);
    expect(again.textContent).toContain("Keine Treffer");
    // Enter without a match picks nothing.
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledOnce();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  /** Names that share letters with the clearing entries; the rest makes the field show. */
  const NAMED: PerformerOption[] = [
    ...["Einkäufer", "Controlling", "Noah Beispiel (extern)"].map(
      (label): PerformerOption => ({
        key: `role:${label.toLowerCase().slice(0, 4)}` as PerformerKey,
        label,
        path: label.toLowerCase().slice(0, 4),
        group: "role",
      }),
    ),
    ...performers(0, 6, 8),
  ];

  test.each([
    { locale: "de", query: "rolle", items: ["Keine Treffer"], picks: undefined },
    { locale: "de", query: "ein", items: ["Einkäufer"], picks: "role:eink" },
    {
      locale: "de",
      query: "k",
      items: [
        "Einkäufer",
        ...Array.from({ length: 6 }, (_, i) => `Kunde ${i + 1}`),
        "Keine eigene Rolle",
      ],
      picks: "role:eink",
    },
    { locale: "de", query: "keine e", items: ["Keine eigene Rolle"], picks: null },
    { locale: "en", query: "role", items: ["No results"], picks: undefined },
    {
      locale: "en",
      query: "no",
      items: ["Noah Beispiel (extern)", "No role of its own"],
      picks: "role:noah",
    },
    {
      locale: "en",
      query: "no r",
      items: ["No role of its own", "Noah Beispiel (extern)"],
      picks: null,
    },
  ] as const)(
    "Enter on '$query' ($locale) picks $picks",
    async ({ locale, query, items, picks }) => {
      const { user, onChange } = renderRole({
        options: NAMED,
        performer: "element:kunde_1" as PerformerKey,
        locale,
      });
      const menu = await openMenu(
        user,
        screen.getByRole("button", { name: locale === "de" ? "Andere Rolle" : "Other role" }),
      );
      await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
      await user.keyboard(query);
      if (picks === undefined) expect(menu.textContent).toBe(items[0]);
      else expect(itemNames(menu)).toEqual(items);
      await user.keyboard("{Enter}");
      expect(onChange.mock.calls).toEqual(picks === undefined ? [] : [[picks]]);
      await user.keyboard("{Escape}");
    },
  );

  test("picking the checked entry changes nothing", async () => {
    for (const { performer, name } of [
      { performer: undefined, name: "Keine eigene Rolle" },
      { performer: "element:kunde_2" as PerformerKey, name: "Kunde 2" },
    ]) {
      const { user, onChange, unmount } = renderRole({
        options: MANY,
        ...(performer === undefined ? {} : { performer }),
      });
      const menu = await openMenu(user, otherRole());
      const item = within(menu).getByRole("option", { name });
      expect(item.ariaSelected).toBe("true");
      await user.click(item);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(onChange).not.toHaveBeenCalled();
      unmount();
    }
  });

  test("Experts also find a performer by its DSL path", async () => {
    const { user } = renderRole({ options: MANY, technical: true });
    const menu = await openMenu(user, otherRole());
    await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
    await user.keyboard("abteilung_");
    expect(itemNames(menu)).toHaveLength(4);
    await user.keyboard("{Escape}");
  });
});

describe("the lane's 'Wer arbeitet hier?' with more than 15 entries", () => {
  test("searches the same way and sets the lane's performer", async () => {
    const compiled = await exampleCompiled();
    const onChange = vi.fn<(performer: PerformerKey | null) => void>();
    render(
      <I18nextProvider i18n={createI18n("de")}>
        <LaneLinks
          lane={{ id: "Lane_Vertrieb", name: "Vertrieb", pool: false }}
          compiled={compiled}
          writable
          technical={false}
          options={{ systems: [], data: [], interfaces: [], performers: MANY, processes: [] }}
          value={undefined}
          onChange={onChange}
          tasks={3}
          refusal={undefined}
          source={undefined}
          currentRef="main"
        />
      </I18nextProvider>,
    );
    const user = userEvent.setup({ delay: null });
    const menu = await openMenu(user, screen.getByRole("button", { name: /^Wer arbeitet hier\?/ }));
    const field = within(menu).getByRole("combobox", { name: "Rollen suchen" });
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(itemNames(menu)[0]).toBe("Keine Rolle");
    await user.keyboard("abteilung 2");
    expect(itemNames(menu)).toEqual(["Abteilung 2"]);
    expect(menu.textContent).not.toContain("Externe Akteure");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onChange).toHaveBeenCalledExactlyOnceWith("org:abteilung_2");
  });

  test("for Experts the closed field has name and path as a title", async () => {
    const compiled = await exampleCompiled();
    render(
      <I18nextProvider i18n={createI18n("de")}>
        <LaneLinks
          lane={{ id: "Lane_Vertrieb", name: "Vertrieb", pool: false }}
          compiled={compiled}
          writable
          technical
          options={{ systems: [], data: [], interfaces: [], performers: MANY, processes: [] }}
          value={"org:abteilung_2" as PerformerKey}
          onChange={() => {}}
          tasks={3}
          refusal={undefined}
          source={undefined}
          currentRef="main"
        />
      </I18nextProvider>,
    );
    const field = screen.getByRole("button", { name: "Wer arbeitet hier? Abteilung 2" });
    expect(within(field).getByTitle("Abteilung 2 · abteilung_2")).toBeDefined();
  });
});

describe("English", () => {
  test("the search field and its empty state", async () => {
    const { user } = renderRole({ options: MANY, locale: "en" });
    const menu = await openMenu(user, screen.getByRole("button", { name: "Other role" }));
    const field = within(menu).getByRole("combobox", { name: "Search roles" });
    expect(field.getAttribute("placeholder")).toBe("Search …");
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.keyboard("xyz");
    expect(menu.textContent).toContain("No results");
    await user.keyboard("{Escape}");
  });
});
