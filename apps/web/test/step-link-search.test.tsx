// The search field of the step-linking pickers: a System, data or interface menu with more
// than 15 entries gets a search row at its top (focused on open, filters as you type, ↓ / ↑
// between the field and the items, Enter picks the first match, "Keine Treffer"); a menu with 15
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
  render(
    <I18nextProvider i18n={createI18n(props.locale ?? "de")}>
      <StepLinkForm
        value={props.value ?? EMPTY}
        options={options}
        technical={props.technical}
        onChange={onChange}
        {...(props.onNewTool === undefined ? {} : { onNewTool: props.onNewTool })}
      />
    </I18nextProvider>,
  );
  const user = userEvent.setup({ delay: null });
  return { user, onChange };
}

/** Opens a menu from its button with the keyboard. */
async function openMenu(user: ReturnType<typeof userEvent.setup>, button: HTMLElement) {
  button.focus();
  await user.keyboard("{Enter}");
  return screen.findByRole("menu");
}

/** Presses `key` and waits until the item named `name` has focus. */
async function press(user: ReturnType<typeof userEvent.setup>, key: string, name: string) {
  await user.keyboard(key);
  await waitFor(() => expect(document.activeElement?.textContent).toBe(name));
}

function itemNames(menu: HTMLElement): (string | null)[] {
  return [...menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')].map(
    (item) => item.textContent,
  );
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

describe("a menu with 15 entries or fewer", () => {
  test("stays the Radix menu with type-ahead", async () => {
    // "Kein System" and 14 systems.
    const { user } = renderForm({ options: { systems: systems(14) } });
    const menu = await openMenu(user, screen.getByRole("button", { name: /^System/ }));
    expect(within(menu).queryByRole("textbox")).toBeNull();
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
    );
    expect(within(menu).queryByRole("textbox")).toBeNull();
    expect(itemNames(menu)).toHaveLength(15);
  });
});

describe("the System menu with more than 15 entries", () => {
  test("opens with the search field focused; typing filters, Enter picks the first match", async () => {
    const { user, onChange } = renderForm({ options: { systems: systems(30) } });
    const button = screen.getByRole("button", { name: /^System/ });
    const menu = await openMenu(user, button);
    const field = within(menu).getByRole("textbox", { name: "Systeme suchen" });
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
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toEqual({ system: "element:sys_09" });
  });

  test("↓ moves to the first match, ↑ back to the field; the query empties on close", async () => {
    const { user, onChange } = renderForm({ options: { systems: systems(30) } });
    const button = screen.getByRole("button", { name: /^System/ });
    let menu = await openMenu(user, button);
    const field = within(menu).getByRole("textbox");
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
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(onChange.mock.calls[0]?.[0]).toEqual({ system: "element:sys_11" });

    menu = await openMenu(user, button);
    expect(within(menu).getByRole("textbox")).toHaveProperty("value", "");
    expect(itemNames(menu)).toHaveLength(31);
    await user.keyboard("{Escape}");
  });

  test("'Kein System' is an entry like the others; no match says so", async () => {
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
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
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
    const field = within(menu).getByRole("textbox", { name: "Daten suchen" });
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
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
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
    const field = within(menu).getByRole("textbox", { name: "Schnittstellen suchen" });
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
    [...menu.querySelectorAll('[data-slot="dropdown-menu-label"], [role="menuitemradio"]')].map(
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
    expect(within(menu).getByRole("textbox", { name: "Prozesse suchen" })).toBeDefined();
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
    const field = within(menu).getByRole("textbox", { name: "Prozesse suchen" });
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
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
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
    expect(within(menu).getByRole("menuitemradio", { name: "Bestellen 2" }).ariaChecked).toBe(
      "true",
    );
    await user.click(within(menu).getByRole("menuitemradio", { name: "Kein Prozess" }));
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
  const LINKED: StepLinkValue = { ...EMPTY, calls: "process:ware_annehmen" };

  test.each([
    { locale: "de", query: "pro", items: ["Procure-to-Pay"], calls: "process:p2p" },
    {
      locale: "de",
      query: "ein",
      items: ["Procure-to-Pay", "Ware annehmen und einlagern"],
      calls: "process:p2p",
    },
    { locale: "en", query: "proc", items: ["Procure-to-Pay"], calls: "process:p2p" },
    // The query begins both: the process comes first.
    { locale: "en", query: "no", items: ["Normen prüfen", "No process"], calls: "process:normen" },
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
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(onChange.mock.calls.map(([change]) => change)).toEqual([{ calls }]);
    },
  );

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
    await user.click(within(menu).getByRole("menuitemradio", { name: "Kein Prozess" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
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
    expect(within(menu).getByRole("textbox", { name: "Search processes" })).toBeDefined();
    await user.keyboard("{Escape}");
  });
});

describe("English", () => {
  test("the search field and its empty state", async () => {
    const { user } = renderForm({ options: { systems: systems(20) }, locale: "en" });
    const menu = await openMenu(user, screen.getByRole("button", { name: /^System/ }));
    const field = within(menu).getByRole("textbox", { name: "Search systems" });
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
    const field = within(menu).getByRole("textbox", { name: "Einträge suchen" });
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.keyboard("xyz");
    expect(itemNames(menu)).toEqual(["Neu …"]);
    expect(menu.textContent).toContain("Keine Treffer");
    await user.keyboard("{Enter}");
    expect(onExtra).not.toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeDefined();

    // ↓ still reaches it.
    await press(user, "{ArrowDown}", "Neu …");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(onExtra).toHaveBeenCalledOnce());
  });

  test("Enter with matches picks the first match, not the action", async () => {
    const { user, onPick, onExtra } = renderMenu();
    const menu = await openMenu(user, screen.getByRole("button", { name: "Menü" }));
    await waitFor(() => expect(document.activeElement).toBe(within(menu).getByRole("textbox")));
    await user.keyboard("eintrag 16");
    expect(itemNames(menu)).toEqual(["Eintrag 16", "Neu …"]);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(onPick).toHaveBeenCalledWith("Eintrag 16"));
    expect(onExtra).not.toHaveBeenCalled();
  });
});
