// The search field of the step-linking pickers: a System, data or interface menu with more
// than 15 entries gets a search row at its top (focused on open, filters as you type, ↓ / ↑
// between the field and the items, Enter picks the first match, which is marked, "Keine Treffer"); it
// is a combobox with a listbox then, no menu. A menu with 15
// or fewer stays the Radix menu with type-ahead. StepLinkForm alone, with made-up options.
// "Beschrieben in Prozess" (#490) always searches, by process and by department. The process
// editor's own menus (the example has 16 systems) are in step-linking.test.tsx.

import type { Locale } from "@c4visual/i18n";
import type { DataKey, InterfaceKey, LandscapeKey, ProcessKey } from "@c4visual/model";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../src/components/ui/dropdown-menu";
import {
  clearingEntryPlace,
  matchesPickerQuery,
  PICKER_SEARCH_THRESHOLD,
  pickerSearchShown,
  startsWithPickerQuery,
  usePickerSearch,
} from "../src/components/ui/dropdown-menu-search";
import type {
  DataOption,
  LinkOption,
  LinkOptions,
  ProcessOption,
  StepLinkValue,
} from "../src/features/process-edit/link-options";
import { type StepLinkChange, StepLinkForm } from "../src/features/process-edit/step-link-form";
import { createI18n } from "../src/i18n";

function systems(count: number): LinkOption<LandscapeKey>[] {
  const names = ["ERP", "MES", "PLM", "CRM", "WMS", "QMS", "DMS", "BI"];
  return Array.from({ length: count }, (_, i) => {
    const path = `sys_${String(i).padStart(2, "0")}`;
    const name = names[i % names.length] ?? "X";
    return {
      key: `element:${path}` as LandscapeKey,
      label: `${name} Werk ${Math.floor(i / names.length) + 1}`,
      path,
    };
  });
}

function data(masterData: number, transactionData: number): DataOption[] {
  const option = (group: DataOption["group"], name: string, i: number): DataOption => ({
    key: `data:${name.toLowerCase()}_${i}` as DataKey,
    label: `${name} ${i}`,
    path: `${name.toLowerCase()}_${i}`,
    group,
  });
  return [
    ...Array.from({ length: masterData }, (_, i) => option("masterData", "Stückliste", i + 1)),
    ...Array.from({ length: transactionData }, (_, i) =>
      option("transactionData", "Auftrag", i + 1),
    ),
  ];
}

function interfaces(count: number): LinkOption<InterfaceKey>[] {
  return Array.from({ length: count }, (_, i) => ({
    key: `interface:if_${i + 1}` as InterfaceKey,
    label: `Schnittstelle ${i + 1}`,
    path: `if_${i + 1}`,
  }));
}

/** `count` processes per department, as `linkOptions` sorts them, and one archived. */
function processes(count: number): ProcessOption[] {
  const option = (department: string, name: string, archived = false): ProcessOption => {
    const path = `${department}_${name.toLowerCase().replace(" ", "_")}`;
    return {
      key: `process:${path}` as ProcessKey,
      label: name,
      path,
      department: `org:${department}`,
      departmentName:
        { einkauf: "Einkauf", logistik: "Logistik", qs: "Qualität" }[department] ?? "",
      ...(archived ? { archived: true as const } : {}),
    };
  };
  return [
    ...Array.from({ length: count }, (_, i) => option("einkauf", `Bestellen ${i + 1}`)),
    ...Array.from({ length: count }, (_, i) => option("logistik", `Einlagern ${i + 1}`)),
    option("logistik", "Fax ablegen", true),
    ...Array.from({ length: count }, (_, i) => option("qs", `Prüfen ${i + 1}`)),
  ];
}

const EMPTY: StepLinkValue = { manual: false, reads: [], writes: [], via: [] };

function renderForm(props: {
  readonly options: Partial<LinkOptions>;
  readonly value?: StepLinkValue;
  readonly technical?: boolean;
  readonly locale?: Locale;
  readonly onNewTool?: () => void;
}) {
  const onChange = vi.fn<(change: StepLinkChange, next: StepLinkValue) => void>();
  const options: LinkOptions = {
    systems: [],
    data: [],
    interfaces: [],
    performers: [],
    processes: [],
    ...props.options,
  };
  const { unmount } = render(
    <I18nextProvider i18n={createI18n(props.locale ?? "de")}>
      <StepLinkForm
        process="process:eigener"
        value={props.value ?? EMPTY}
        options={options}
        technical={props.technical}
        onChange={onChange}
        {...(props.onNewTool === undefined ? {} : { onNewTool: props.onNewTool })}
      />
    </I18nextProvider>,
  );
  const user = userEvent.setup({ delay: null });
  return { user, onChange, unmount };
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

/** Presses `key` and waits until the item named `name` has focus. */
async function press(user: ReturnType<typeof userEvent.setup>, key: string, name: string) {
  await user.keyboard(key);
  await waitFor(() => expect(document.activeElement?.textContent).toBe(name));
}

function itemNames(menu: HTMLElement): (string | null)[] {
  return [
    ...menu.querySelectorAll('[role="menuitemradio"], [role="menuitem"], [role="option"]'),
  ].map((item) => item.textContent);
}

describe("when a picker gets the search field", () => {
  test("above 15 entries", () => {
    expect(PICKER_SEARCH_THRESHOLD).toBe(15);
    expect(pickerSearchShown(15)).toBe(false);
    expect(pickerSearchShown(16)).toBe(true);
  });

  test("every word, in any case, without diacritics, anywhere in the texts", () => {
    expect(matchesPickerQuery(["ERP · Vertrieb"], "")).toBe(true);
    expect(matchesPickerQuery(["ERP · Vertrieb"], "  ")).toBe(true);
    expect(matchesPickerQuery(["ERP · Vertrieb"], "vertr")).toBe(true);
    expect(matchesPickerQuery(["ERP · Vertrieb"], "vertrieb erp")).toBe(true);
    expect(matchesPickerQuery(["ERP · Vertrieb"], "erp einkauf")).toBe(false);
    expect(matchesPickerQuery(["Stückliste"], "stuck")).toBe(true);
    expect(matchesPickerQuery(["Stuckliste"], "Stück")).toBe(true);
    expect(matchesPickerQuery(["ERP · Vertrieb", "erp.vertrieb"], "erp.ver")).toBe(true);
  });
});

test("a 'none' entry is searched by its beginning only", () => {
  expect(startsWithPickerQuery("Kein Prozess", "kein")).toBe(true);
  expect(startsWithPickerQuery("Kein Prozess", " KEIN pro")).toBe(true);
  expect(startsWithPickerQuery("Kein Prozess", "pro")).toBe(false);
  expect(startsWithPickerQuery("Kein Prozess", "ein")).toBe(false);
  expect(startsWithPickerQuery("Kein Prozess", " ")).toBe(false);
});

test("where a 'none' entry stands: a query for something else never puts it first", () => {
  const place = (query: string, ...labels: string[]) =>
    clearingEntryPlace("Kein System", query, labels);
  expect(place("", "ERP")).toBe("first");
  expect(place(" ", "ERP")).toBe("first");
  expect(place("sys", "SysLog")).toBe("hidden");
  expect(place("ein")).toBe("hidden");
  // One word may still be the start of something else: after the matches.
  expect(place("k", "Einkauf")).toBe("last");
  expect(place("kein ", "Kein-Papier-App")).toBe("last");
  // Into its second word it is meant, unless an entry begins the same way.
  expect(place("kein s", "Lager kein Sonderfall")).toBe("first");
  expect(place("KEIN S", "Kein Stau")).toBe("last");
});

describe("a menu with 15 entries or fewer", () => {
  test("stays the Radix menu with type-ahead", async () => {
    // "Kein System" and 14 systems.
    const { user } = renderForm({ options: { systems: systems(14) } });
    const menu = await openMenu(user, screen.getByRole("button", { name: /^System/ }), false);
    expect(within(menu).queryByRole("combobox")).toBeNull();
    expect(itemNames(menu)).toHaveLength(15);
    await user.keyboard("P");
    expect(document.activeElement?.textContent).toBe("PLM Werk 1");
  });

  test("a data menu whose rest is 15 or fewer has no search field", async () => {
    const options = data(8, 8);
    const { user } = renderForm({
      options: { data: options },
      value: { ...EMPTY, reads: [options[0]?.key as DataKey] },
    });
    const reads = screen.getByRole("group", { name: "Liest" });
    const menu = await openMenu(
      user,
      within(reads).getByRole("button", { name: "Daten hinzufügen" }),
      false,
    );
    expect(within(menu).queryByRole("combobox")).toBeNull();
    expect(itemNames(menu)).toHaveLength(15);
  });
});

describe("the System menu with more than 15 entries", () => {
  test("opens with the search field focused; typing filters, Enter picks the first match", async () => {
    const { user, onChange } = renderForm({ options: { systems: systems(30) } });
    const button = screen.getByRole("button", { name: /^System/ });
    const menu = await openMenu(user, button);
    const field = within(menu).getByRole("combobox", { name: "Systeme suchen" });
    expect(field.getAttribute("placeholder")).toBe("Suchen …");
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(itemNames(menu)).toHaveLength(31);
    expect(itemNames(menu)[0]).toBe("Kein System");

    // No type-ahead: the letters go into the field and filter, words in any order.
    await user.keyboard("werk 2 mes");
    expect(document.activeElement).toBe(field);
    expect(field).toHaveProperty("value", "werk 2 mes");
    expect(itemNames(menu)).toEqual(["MES Werk 2"]);

    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toEqual({ system: "element:sys_09" });
  });

  test("↓ moves to the first match, ↑ back to the field; the query empties on close", async () => {
    const { user, onChange } = renderForm({ options: { systems: systems(30) } });
    const button = screen.getByRole("button", { name: /^System/ });
    let menu = await openMenu(user, button);
    const field = within(menu).getByRole("combobox");
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.keyboard("crm");
    expect(itemNames(menu)).toEqual(["CRM Werk 1", "CRM Werk 2", "CRM Werk 3", "CRM Werk 4"]);

    await user.keyboard("{ArrowDown}");
    expect(document.activeElement?.textContent).toBe("CRM Werk 1");
    // The menu moves between its items a timer turn later.
    await press(user, "{ArrowDown}", "CRM Werk 2");
    await press(user, "{ArrowUp}", "CRM Werk 1");
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(field);

    await user.keyboard("{ArrowDown}");
    await press(user, "{ArrowDown}", "CRM Werk 2");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onChange.mock.calls[0]?.[0]).toEqual({ system: "element:sys_11" });

    menu = await openMenu(user, button);
    expect(within(menu).getByRole("combobox")).toHaveProperty("value", "");
    expect(itemNames(menu)).toHaveLength(31);
    await user.keyboard("{Escape}");
  });

  test("'Kein System' clears the field; no match says so", async () => {
    const { user, onChange } = renderForm({
      options: { systems: systems(30) },
      value: { ...EMPTY, system: "element:sys_00" as LandscapeKey },
    });
    const menu = await openMenu(user, screen.getByRole("button", { name: /^System/ }));
    await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
    await user.keyboard("kein");
    expect(itemNames(menu)).toEqual(["Kein System"]);
    await user.keyboard("{Enter}");
    expect(onChange.mock.calls[0]?.[0]).toEqual({ system: null });

    const again = await openMenu(user, screen.getByRole("button", { name: /^System/ }));
    await user.keyboard("xyz");
    expect(itemNames(again)).toEqual([]);
    expect(again.textContent).toContain("Keine Treffer");
    // Enter without a match picks nothing.
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledTimes(1);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  /** Names that share letters with "Kein System" and "No system"; 13 more make the field show. */
  const NAMED: LinkOption<LandscapeKey>[] = [
    ...["Einkaufsportal", "Knowledge Base", "Paketportal", "SysLog"].map((label) => {
      const path = label.toLowerCase().replace(" ", "_");
      return { key: `element:${path}` as LandscapeKey, label, path };
    }),
    ...systems(13),
  ];
  const LINKED: StepLinkValue = { ...EMPTY, system: "element:sys_00" };

  test.each([
    { locale: "de", query: "sys", items: ["SysLog"], system: "element:syslog" },
    { locale: "de", query: "ein", items: ["Einkaufsportal"], system: "element:einkaufsportal" },
    {
      locale: "de",
      query: "ke",
      items: ["Paketportal", "Kein System"],
      system: "element:paketportal",
    },
    { locale: "de", query: "kein s", items: ["Kein System"], system: null },
    { locale: "en", query: "sys", items: ["SysLog"], system: "element:syslog" },
    {
      locale: "en",
      query: "no",
      items: ["Knowledge Base", "No system"],
      system: "element:knowledge_base",
    },
    { locale: "en", query: "no s", items: ["No system", "Knowledge Base"], system: null },
  ] as const)(
    "Enter on '$query' ($locale) picks $system",
    async ({ locale, query, items, system }) => {
      const { user, onChange } = renderForm({ options: { systems: NAMED }, value: LINKED, locale });
      const menu = await openMenu(user, screen.getByRole("button", { name: /^System/ }));
      await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
      await user.keyboard(query);
      expect(itemNames(menu)).toEqual(items);
      await user.keyboard("{Enter}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(onChange.mock.calls.map(([change]) => change)).toEqual([{ system }]);
    },
  );

  test("a query inside 'Kein System' without a system picks nothing", async () => {
    const { user, onChange } = renderForm({ options: { systems: systems(30) }, value: LINKED });
    const menu = await openMenu(user, screen.getByRole("button", { name: /^System/ }));
    await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
    await user.keyboard("system");
    expect(itemNames(menu)).toEqual([]);
    expect(menu.textContent).toContain("Keine Treffer");
    await user.keyboard("{Enter}");
    expect(onChange).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
  });

  test.each([
    { value: EMPTY, name: "Kein System" },
    { value: LINKED, name: "ERP Werk 1" },
  ])("picking '$name', the checked entry, changes nothing", async ({ value, name }) => {
    for (const count of [14, 30]) {
      const { user, onChange, unmount } = renderForm({
        options: { systems: systems(count) },
        value,
      });
      await openMenu(user, screen.getByRole("button", { name: /^System/ }), count > 14);
      const item = screen.getByRole(count > 14 ? "option" : "menuitemradio", { name });
      expect(count > 14 ? item.ariaSelected : item.ariaChecked).toBe("true");
      await user.click(item);
      await waitFor(() => expect(document.querySelector("[data-radix-menu-content]")).toBeNull());
      expect(onChange).not.toHaveBeenCalled();
      unmount();
    }
  });

  test("the entry Enter picks is marked while the field has focus, and is its active option", async () => {
    const onNewTool = vi.fn<() => void>();
    const { user } = renderForm({ options: { systems: systems(30) }, onNewTool });
    const menu = await openMenu(user, screen.getByRole("button", { name: /^System/ }));
    const field = within(menu).getByRole("combobox");
    const marked = () => {
      const items = [...menu.querySelectorAll("[data-picker-enter]")];
      expect(items.map(({ id }) => id)).toEqual(
        [field.getAttribute("aria-activedescendant")].filter((id) => id !== null),
      );
      return items.map((item) => item.textContent);
    };
    await waitFor(() => expect(marked()).toEqual(["Kein System"]));
    await user.keyboard("crm");
    expect(marked()).toEqual(["CRM Werk 1"]);
    // Enter goes to the item with focus now, not to the first.
    await user.keyboard("{ArrowDown}");
    expect(marked()).toEqual([]);
    await user.keyboard("{ArrowUp}");
    expect(marked()).toEqual(["CRM Werk 1"]);
    // The action after the entries is never what Enter picks.
    await user.keyboard("x");
    expect(itemNames(menu)).toEqual(["Neues Werkzeug…"]);
    expect(marked()).toEqual([]);
    await user.keyboard("{Escape}");
  });

  test("is a combobox with a listbox: no menu holds the search field", async () => {
    const { user } = renderForm({
      options: { systems: systems(30) },
      value: LINKED,
      onNewTool: () => undefined,
    });
    const button = screen.getByRole("button", { name: /^System/ });
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    const popup = await openMenu(user, button);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(button.getAttribute("aria-controls")).toBe(popup.id);
    expect(popup.getAttribute("aria-label")).toBe("Systeme suchen");
    const field = within(popup).getByRole("combobox", { name: "Systeme suchen", expanded: true });
    const list = within(popup).getByRole("listbox");
    expect(field.getAttribute("aria-controls")).toBe(list.id);
    expect(list.contains(field)).toBe(false);
    // Options and their group alone: no menu item, no separator.
    const roles = new Set([...list.querySelectorAll("[role]")].map((item) => item.role));
    expect([...roles].sort()).toEqual(["group", "option", "presentation"]);
    expect(
      within(list)
        .getAllByRole("option", { selected: true })
        .map((o) => o.textContent),
    ).toEqual(["ERP Werk 1"]);
    await user.keyboard("{Escape}");
  });

  test("'Neues Werkzeug…' stays offered whatever the query, and Enter never picks it", async () => {
    const onNewTool = vi.fn<() => void>();
    const { user, onChange } = renderForm({ options: { systems: systems(30) }, onNewTool });
    const menu = await openMenu(user, screen.getByRole("button", { name: /^System/ }));
    await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
    expect(itemNames(menu).at(-1)).toBe("Neues Werkzeug…");
    await user.keyboard("xyz");
    expect(itemNames(menu)).toEqual(["Neues Werkzeug…"]);
    expect(menu.textContent).toContain("Keine Treffer");
    await user.keyboard("{Enter}");
    expect(onNewTool).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();

    // ↓ reaches it, Enter on it opens the dialog.
    await press(user, "{ArrowDown}", "Neues Werkzeug…");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(onNewTool).toHaveBeenCalledOnce());
  });

  test("Experts also find an entry by its DSL path", async () => {
    const { user } = renderForm({ options: { systems: systems(30) }, technical: true });
    const menu = await openMenu(user, screen.getByRole("button", { name: /^System/ }));
    await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
    await user.keyboard("sys_2");
    expect(itemNames(menu)).toHaveLength(10);
    await user.keyboard("{Escape}");
  });
});

describe("the data and interface menus with more than 15 entries", () => {
  test("filter under their headings and add the pick", async () => {
    const options = data(10, 10);
    const { user, onChange } = renderForm({ options: { data: options } });
    const writes = screen.getByRole("group", { name: "Schreibt" });
    const menu = await openMenu(
      user,
      within(writes).getByRole("button", { name: "Daten hinzufügen" }),
    );
    const field = within(menu).getByRole("combobox", { name: "Daten suchen" });
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(menu.textContent).toContain("Stammdaten");
    expect(menu.textContent).toContain("Bewegungsdaten");

    await user.keyboard("stuck 1");
    expect(itemNames(menu)).toEqual(["Stückliste 1", "Stückliste 10"]);
    expect(menu.textContent).toContain("Stammdaten");
    expect(menu.textContent).not.toContain("Bewegungsdaten");

    await user.keyboard("{ArrowDown}");
    await press(user, "{ArrowDown}", "Stückliste 10");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onChange.mock.calls[0]?.[0]).toEqual({ writes: ["data:stückliste_10"] });
  });

  test("Über, in Expert mode, searches its interfaces", async () => {
    const { user, onChange } = renderForm({
      options: { interfaces: interfaces(20) },
      technical: true,
    });
    const via = screen.getByRole("group", { name: "Über" });
    const menu = await openMenu(
      user,
      within(via).getByRole("button", { name: "Schnittstelle hinzufügen" }),
    );
    const field = within(menu).getByRole("combobox", { name: "Schnittstellen suchen" });
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.keyboard("if_17");
    expect(itemNames(menu)).toEqual(["Schnittstelle 17if_17"]);
    await user.keyboard("{Enter}");
    expect(onChange.mock.calls[0]?.[0]).toEqual({ via: ["interface:if_17"] });
  });
});

describe("Beschrieben in Prozess", () => {
  const processButton = () => screen.getByRole("button", { name: /^Beschrieben in Prozess/ });
  /** The headings and items of the menu, in order. */
  const rows = (menu: HTMLElement) =>
    [...menu.querySelectorAll('[data-slot="dropdown-menu-label"], [role="option"]')].map(
      (row) => row.textContent,
    );

  test("lists every active process under its department, 'Kein Prozess' first", async () => {
    const { user } = renderForm({ options: { processes: processes(2) } });
    expect(processButton().textContent).toContain("Prozess wählen");
    const menu = await openMenu(user, processButton());
    expect(rows(menu)).toEqual([
      "Kein Prozess",
      "Einkauf",
      "Bestellen 1",
      "Bestellen 2",
      "Logistik",
      "Einlagern 1",
      "Einlagern 2",
      "Qualität",
      "Prüfen 1",
      "Prüfen 2",
    ]);
    // Also a short list has the search: type-ahead would not find a department.
    expect(within(menu).getByRole("combobox", { name: "Prozesse suchen" })).toBeDefined();
    await user.keyboard("{Escape}");
  });

  test("searches by process and by department; Enter picks and keeps the step's other links", async () => {
    const value: StepLinkValue = {
      system: "element:sys_00",
      manual: false,
      reads: ["data:a"],
      writes: ["data:b"],
      via: ["interface:if_1"],
      performer: "role:einkauf.a",
    };
    const { user, onChange } = renderForm({ options: { processes: processes(8) }, value });
    const menu = await openMenu(user, processButton());
    const field = within(menu).getByRole("combobox", { name: "Prozesse suchen" });
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.keyboard("qualitat");
    expect(rows(menu)).toEqual([
      "Qualität",
      ...Array.from({ length: 8 }, (_, i) => `Prüfen ${i + 1}`),
    ]);
    await user.clear(field);
    await user.keyboard("fax");
    // The archived process is not offered.
    expect(itemNames(menu)).toEqual([]);
    expect(menu.textContent).toContain("Keine Treffer");
    await user.clear(field);
    await user.keyboard("logistik 3");
    expect(rows(menu)).toEqual(["Logistik", "Einlagern 3"]);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      { calls: "process:logistik_einlagern_3" },
      { ...value, calls: "process:logistik_einlagern_3" },
    );
  });

  test("shows the process with its department; 'Kein Prozess' clears it", async () => {
    const value: StepLinkValue = { ...EMPTY, manual: true, calls: "process:einkauf_bestellen_2" };
    const { user, onChange } = renderForm({ options: { processes: processes(2) }, value });
    const button = screen.getByRole("button", {
      name: "Beschrieben in Prozess Bestellen 2 · Einkauf",
    });
    const menu = await openMenu(user, button);
    expect(within(menu).getByRole("option", { name: "Bestellen 2" }).ariaSelected).toBe("true");
    await user.click(within(menu).getByRole("option", { name: "Kein Prozess" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ calls: null }, { ...EMPTY, manual: true });
  });

  /** Real names that share letters with "Kein Prozess" and "No process". */
  const NAMED = (
    [
      ["einkauf", "Einkauf", "p2p", "Procure-to-Pay"],
      ["logistik", "Logistik", "ware_annehmen", "Ware annehmen und einlagern"],
      ["qs", "Qualität", "normen", "Normen prüfen"],
    ] as const
  ).map(
    ([department, departmentName, path, label]): ProcessOption => ({
      key: `process:${path}`,
      label,
      path,
      department: `org:${department}`,
      departmentName,
    }),
  );
  const LINKED: StepLinkValue = { ...EMPTY, calls: "process:zuvor" };

  test.each([
    { locale: "de", query: "pro", items: ["Procure-to-Pay"], calls: "process:p2p" },
    {
      locale: "de",
      query: "ein",
      // The own name before a match in the department, "Einkauf".
      items: ["Ware annehmen und einlagern", "Procure-to-Pay"],
      calls: "process:ware_annehmen",
    },
    { locale: "en", query: "proc", items: ["Procure-to-Pay"], calls: "process:p2p" },
    // The query begins both: the process comes first.
    { locale: "en", query: "no", items: ["Normen prüfen", "No process"], calls: "process:normen" },
    { locale: "en", query: "no pr", items: ["No process", "Normen prüfen"], calls: null },
    { locale: "de", query: "kein", items: ["Kein Prozess"], calls: null },
  ] as const)(
    "Enter on '$query' ($locale) picks $calls",
    async ({ locale, query, items, calls }) => {
      const { user, onChange } = renderForm({
        options: { processes: NAMED },
        value: LINKED,
        locale,
      });
      const button = document.querySelector<HTMLElement>("[data-called-process-field] button");
      if (button === null) throw new Error("no process field");
      const menu = await openMenu(user, button);
      await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
      await user.keyboard(query);
      expect(itemNames(menu)).toEqual(items);
      await user.keyboard("{Enter}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(onChange.mock.calls.map(([change]) => change)).toEqual([{ calls }]);
    },
  );

  test("finds a process by its own name before those its department brings in", async () => {
    const option = (department: string, departmentName: string, path: string, label: string) => ({
      key: `process:${path}` as ProcessKey,
      label,
      path,
      department: `org:${department}` as const,
      departmentName,
    });
    const { user, onChange } = renderForm({
      options: {
        processes: [
          option("montage", "Montage und Endprüfung", "motoren", "Getriebemotoren montieren"),
          option("montage", "Montage und Endprüfung", "getriebe", "Getriebe endprüfen"),
          option("qs", "Qualität", "pruefstand", "Endprüfung am Prüfstand"),
        ],
      },
    });
    const menu = await openMenu(user, processButton());
    await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
    await user.keyboard("endpr");
    expect(rows(menu)).toEqual([
      "Montage und Endprüfung",
      "Getriebe endprüfen",
      "Qualität",
      "Endprüfung am Prüfstand",
      "Montage und Endprüfung",
      "Getriebemotoren montieren",
    ]);
    await user.keyboard("{Enter}");
    expect(onChange.mock.calls[0]?.[0]).toEqual({ calls: "process:getriebe" });
  });

  test("does not offer the process the step is part of, unless the step names it", async () => {
    const own: ProcessOption = {
      key: "process:eigener",
      label: "Eigener Prozess",
      path: "eigener",
      department: "org:einkauf",
      departmentName: "Einkauf",
    };
    const options = { processes: [own, ...processes(1)] };
    const offered = async (value: StepLinkValue) => {
      const { user, unmount } = renderForm({ options, value });
      const names = itemNames(await openMenu(user, processButton()));
      unmount();
      return names;
    };
    expect(await offered(EMPTY)).not.toContain("Eigener Prozess");
    expect(await offered({ ...EMPTY, calls: own.key })).toContain("Eigener Prozess");
  });

  test("a long name can be read: it wraps in the list, and the field has it as a title", async () => {
    const [first] = processes(1);
    const long = {
      ...(first as ProcessOption),
      label: "Neue Variante konstruieren und in den Baukasten aufnehmen",
    };
    const { user } = renderForm({
      options: { processes: [long] },
      value: { ...EMPTY, calls: long.key },
    });
    expect(within(processButton()).getByTitle(`${long.label} · Einkauf`)).toBeDefined();
    const menu = await openMenu(user, processButton());
    expect(menu.className).toContain("min-w-80");
    const name = within(menu).getByTitle(long.label);
    expect(name.closest(".truncate")).toBeNull();
    await user.keyboard("{Escape}");
  });

  test("for Experts the closed System and process fields have name and path as a title", () => {
    const [system] = systems(1);
    const [called] = processes(1);
    const options = { systems: [system as LinkOption<LandscapeKey>], processes: processes(1) };
    const value: StepLinkValue = {
      ...EMPTY,
      system: "element:sys_00" as LandscapeKey,
      calls: (called as ProcessOption).key,
    };
    const { unmount } = renderForm({ options, value, technical: true });
    const systemButton = () => screen.getByRole("button", { name: "System ERP Werk 1" });
    expect(within(systemButton()).getByTitle("ERP Werk 1 · sys_00")).toBeDefined();
    expect(
      within(processButton()).getByTitle("Bestellen 1 · Einkauf · einkauf_bestellen_1"),
    ).toBeDefined();
    unmount();
    // Without the paths the name alone, and an empty field has no title.
    const other = renderForm({ options, value });
    expect(within(systemButton()).getByTitle("ERP Werk 1")).toBeDefined();
    other.unmount();
    renderForm({ options, technical: true });
    expect(processButton().querySelector("[title]")).toBeNull();
  });

  test("a query without a process picks nothing, also one inside 'Kein Prozess'", async () => {
    const { user, onChange } = renderForm({ options: { processes: NAMED }, value: LINKED });
    const menu = await openMenu(user, processButton());
    await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
    await user.keyboard("prozess");
    expect(itemNames(menu)).toEqual([]);
    expect(menu.textContent).toContain("Keine Treffer");
    await user.keyboard("{Enter}");
    expect(onChange).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
  });

  test("'Kein Prozess' on a step without one changes nothing", async () => {
    const { user, onChange } = renderForm({ options: { processes: NAMED } });
    const menu = await openMenu(user, processButton());
    await user.click(within(menu).getByRole("option", { name: "Kein Prozess" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onChange).not.toHaveBeenCalled();
  });

  test("says in one sentence what the step's own system, data and role mean", () => {
    renderForm({ options: { processes: processes(1) } });
    const hint = document.getElementById(processButton().getAttribute("aria-describedby") ?? "");
    expect(hint?.textContent).toBe(
      "Der Schritt behält System, Daten und Rolle: Sie sagen, was er übergibt und zurückbekommt.",
    );
  });

  test("names an archived process the step already calls, and marks it", () => {
    renderForm({
      options: { processes: processes(1) },
      value: { ...EMPTY, calls: "process:logistik_fax_ablegen" },
    });
    expect(processButton().textContent).toContain("Fax ablegen · Logistik");
    expect(screen.getByText("Archiviert").getAttribute("data-tone")).toBe("warning");
  });

  test("Experts see and search the DSL path; a process the model lacks shows its path", async () => {
    const { user } = renderForm({
      options: { processes: processes(1) },
      value: { ...EMPTY, calls: "process:weg" },
      technical: true,
    });
    expect(processButton().textContent).toContain("weg");
    const menu = await openMenu(user, processButton());
    await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
    await user.keyboard("qs_pr");
    expect(itemNames(menu)).toEqual(["Prüfen 1qs_prüfen_1"]);
    await user.keyboard("{Escape}");
  });

  test("in English", async () => {
    const { user } = renderForm({ options: { processes: processes(1) }, locale: "en" });
    const button = screen.getByRole("button", { name: "Described in process Choose a process" });
    expect(
      document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent,
    ).toBe("The step keeps its system, data and role: they say what it hands over and gets back.");
    const menu = await openMenu(user, button);
    expect(itemNames(menu)[0]).toBe("No process");
    expect(within(menu).getByRole("combobox", { name: "Search processes" })).toBeDefined();
    await user.keyboard("{Escape}");
  });
});

test("a long id never widens the page: a chip's breaks beside its remove button, a field's is cut", () => {
  const id = "auftragsbestaetigung_lieferant_mit_sehr_langer_kennung";
  renderForm({
    options: { systems: systems(1) },
    value: { ...EMPTY, system: "element:sys_00", reads: [`data:${id}`] },
    technical: true,
  });
  const reads = screen.getByRole("group", { name: "Liest" });
  const remove = within(reads).getByRole("button", { name: `Entfernen: ${id}` });
  expect(remove.className).toContain("shrink-0");
  expect(remove.parentElement?.className).toContain("max-w-full");
  expect(remove.previousElementSibling?.className).toContain("[overflow-wrap:anywhere]");
  // A closed field cuts its path instead, and long before the name (measured in a browser by
  // e2e/writes/process-edit.spec.ts).
  const system = within(screen.getByRole("button", { name: /^System/ })).getByText("sys_00");
  expect(system.className).toContain("min-w-0 shrink-[999] truncate");
});

describe("English", () => {
  test("the search field and its empty state", async () => {
    const { user } = renderForm({ options: { systems: systems(20) }, locale: "en" });
    const menu = await openMenu(user, screen.getByRole("button", { name: /^System/ }));
    const field = within(menu).getByRole("combobox", { name: "Search systems" });
    expect(field.getAttribute("placeholder")).toBe("Search …");
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.keyboard("xyz");
    expect(menu.textContent).toContain("No results");
    await user.keyboard("{Escape}");
  });
});

/**
 * A menu with an action after its entries (as "Neues Werkzeug…" at the end of the System menu):
 * the action is marked `data-picker-extra`, shown whatever the query, below "Keine Treffer".
 */
function MenuWithExtra(props: {
  readonly entries: readonly string[];
  readonly onPick: (entry: string) => void;
  readonly onExtra: () => void;
}) {
  const search = usePickerSearch({
    shown: pickerSearchShown(props.entries.length),
    label: "Einträge suchen",
    placeholder: "Suchen …",
  });
  const shown = props.entries.filter((entry) => search.matches([entry]));
  return (
    <DropdownMenu onOpenChange={search.onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button type="button">Menü</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className={search.contentClassName} {...search.contentProps}>
        {search.list(
          <>
            {shown.length === 0 && <DropdownMenuLabel>Keine Treffer</DropdownMenuLabel>}
            {shown.map((entry) => (
              <DropdownMenuItem key={entry} onSelect={() => props.onPick(entry)}>
                {entry}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem data-picker-extra="" onSelect={props.onExtra}>
              Neu …
            </DropdownMenuItem>
          </>,
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

describe("an action after the entries (data-picker-extra)", () => {
  const entries = Array.from({ length: 16 }, (_, i) => `Eintrag ${i + 1}`);

  function renderMenu() {
    const onPick = vi.fn<(entry: string) => void>();
    const onExtra = vi.fn<() => void>();
    render(<MenuWithExtra entries={entries} onPick={onPick} onExtra={onExtra} />);
    return { user: userEvent.setup({ delay: null }), onPick, onExtra };
  }

  test("is no match: Enter without matches picks nothing, and the action stays offered", async () => {
    const { user, onPick, onExtra } = renderMenu();
    const menu = await openMenu(user, screen.getByRole("button", { name: "Menü" }));
    const field = within(menu).getByRole("combobox", { name: "Einträge suchen" });
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.keyboard("xyz");
    expect(itemNames(menu)).toEqual(["Neu …"]);
    expect(menu.textContent).toContain("Keine Treffer");
    await user.keyboard("{Enter}");
    expect(onExtra).not.toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeDefined();

    // ↓ still reaches it.
    await press(user, "{ArrowDown}", "Neu …");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(onExtra).toHaveBeenCalledOnce());
  });

  test("Enter with matches picks the first match, not the action", async () => {
    const { user, onPick, onExtra } = renderMenu();
    const menu = await openMenu(user, screen.getByRole("button", { name: "Menü" }));
    await waitFor(() => expect(document.activeElement).toBe(within(menu).getByRole("combobox")));
    await user.keyboard("eintrag 16");
    expect(itemNames(menu)).toEqual(["Eintrag 16", "Neu …"]);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(onPick).toHaveBeenCalledWith("Eintrag 16"));
    expect(onExtra).not.toHaveBeenCalled();
  });
});
