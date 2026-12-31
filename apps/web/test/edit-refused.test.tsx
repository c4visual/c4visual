// Each form after a save that was refused because a colleague had saved in between (#1047). Every one goes through the same walk: nobody's change is lost in silence, there is always a way on, and
// nothing takes the focus from somebody who types.
import { screen, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { renderApp, session } from "./helpers";
import { holds, previewSettled, shown } from "./settle";
import { twoPeople } from "./two-people";

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/systems.c4v",
    `system erp "ERP" {}
system crm "CRM" {}
system dms "DMS" {}
masterData kunde "Kunde" {}
masterData artikel "Artikel" {}
masterData preis "Preis" {}
`,
  ],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  role lagerist "Lagerist" { count 3 uses erp, crm }
  role leitung "Leitung" { count 1 uses erp, liste }
  local system liste "Lagerliste" { category spreadsheet }
  process annehmen "Annehmen" {
    properties { business_owner "Leitung Lager" }
    step pruefen "Prüfen" { system erp reads kunde, artikel role lagerist }
  }
  process lagern "Lagern" { step a "A" { manual } }
  document scan "Scannen" {
    kind work_instruction
    file "scan.md"
    describes annehmen
  }
}
`,
  ],
  ["departments/lager/scan.md", "Den Scanner einschalten.\n"],
]);

const rects = Range.prototype.getClientRects;
beforeAll(() => {
  // jsdom lays nothing out; the editor asks where the cursor is.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterAll(() => {
  Range.prototype.getClientRects = rects;
});

type World = Awaited<ReturnType<typeof twoPeople>>;
const openPage = async (world: World, page: string) =>
  (
    await renderApp({
      ...{ url: `/r/main/${page}`, session: session({ role: "expert" }) },
      ...{ preferences: { audience: "expert" as const }, workspace: world.workspace },
      ...{ refs: world.refs, routes: world.routes },
    })
  ).user;
type User = Awaited<ReturnType<typeof openPage>>;

const alerts = () => screen.queryAllByRole("alert").map(({ textContent }) => textContent ?? "");
const noteBox = () =>
  screen
    .queryAllByRole("alert")
    .find(({ textContent }) => textContent?.startsWith("Jemand hat hier inzwischen"));
/** The refusal of a save, as every form says it. */
const isRefused = () => alerts().some((text) => REFUSED.test(text));
const hasFocus = () =>
  noteBox() !== undefined && noteBox()?.parentElement === document.activeElement;
const REFUSED = /main wurde inzwischen geändert\. Prüfen Sie die neue Vorschau/;
const input = (label: string | RegExp, within_: HTMLElement = document.body) =>
  within(within_).getByLabelText<HTMLInputElement>(label);
const retype = async (user: User, field: HTMLInputElement, text: string) => {
  await user.clear(field);
  await user.paste(text);
};

interface Form {
  /** Opens the form and makes a change. */
  readonly start: (world: World) => Promise<User>;
  readonly submit?: string;
  /** In a dialog, or in the page. */
  readonly isDialog: boolean;
  /** A colleague changes what the form changes as well, or what goes with it. */
  readonly conflict: readonly [string, string];
  readonly again: readonly [string, string];
  /** What the save has written. */
  readonly saved: (text: string) => boolean;
  /** A field to type on in; every key has to arrive. */
  readonly field?: () => HTMLInputElement;
  /** Opens it again on the page after „Abbrechen“. */
  readonly reopen: (user: User) => Promise<void>;
}

const openOwner = async (user: User) => {
  const line = await shown(() => document.querySelector<HTMLElement>("[data-process-owner]"));
  await user.click(within(line).getByRole("button", { name: /^Ändern/ }));
  await retype(
    user,
    await screen.findByRole("combobox", { name: "Rolle oder Funktion" }),
    "Logistik",
  );
};
const openStep = async (user: User) => {
  await user.click(await screen.findByRole("button", { name: "Verknüpfung bearbeiten" }));
  const form = await screen.findByRole("region", { name: "Schritt verknüpfen" });
  await user.click(within(form).getByRole("button", { name: /^System/ }));
  await user.click(await screen.findByRole("menuitemradio", { name: /^CRM/ }));
};
const openRoles = async (user: User) => {
  const card = await screen.findByRole("region", { name: "Rollen und Systeme" });
  await user.click(within(card).getByRole("button", { name: /Bearbeiten/ }));
  await retype(
    user,
    input("Personen", await screen.findByRole("group", { name: "Rolle Lagerist" })),
    "7",
  );
};
const openDetails = async (user: User) => {
  const details = screen.queryByRole("button", { name: "Angaben ändern" });
  if (details !== null) await user.click(details);
  await retype(user, await screen.findByLabelText("Name"), "Einscannen");
  await user.click(
    await shown(() =>
      screen
        .queryAllByRole<HTMLButtonElement>("button", { name: /^Speichern/ })
        .find((one) => !one.disabled),
    ),
  );
  await screen.findByRole("dialog");
};
const openProcess = async (user: User) => {
  await user.click(await screen.findByRole("button", { name: "Weitere Aktionen" }));
  await user.click(await screen.findByRole("menuitem", { name: "Prozess löschen" }));
  await screen.findByRole("dialog");
};
const openDocument = async (user: User) => {
  await user.click(await screen.findByRole("button", { name: "Dokument löschen" }));
  await screen.findByRole("dialog");
};
const openMapping = async (user: User) => {
  const row = await screen.findByRole("article", { name: "Lagerliste" });
  await user.click(within(row).getByRole("button", { name: "Vorhandenem Element zuordnen" }));
  await user.selectOptions(
    within(await screen.findByRole("dialog")).getByLabelText("Ziel"),
    "element:dms",
  );
};
const form = (page: string, reopen: (user: User) => Promise<void>) => ({
  reopen,
  start: async (world: World) => {
    const user = await openPage(world, page);
    await (page.endsWith("/edit")
      ? screen.findByRole("button", { name: "Angaben ändern" })
      : undefined);
    await reopen(user);
    await previewSettled();
    return user;
  },
});

const FORMS: Readonly<Record<string, Form>> = {
  "„Fachlich verantwortlich“": {
    ...form("process/annehmen", openOwner),
    isDialog: true,
    conflict: ['business_owner "Leitung Lager"', 'business_owner "Vertrieb"'],
    again: ['business_owner "Vertrieb"', 'business_owner "Einkauf"'],
    saved: (text) => text.includes('business_owner "Logistik'),
    field: () => screen.getByRole<HTMLInputElement>("combobox", { name: "Rolle oder Funktion" }),
  },
  "the links of a step": {
    ...form("process/annehmen?step=pruefen", openStep),
    isDialog: false,
    conflict: ["system erp reads", "system dms reads"],
    again: ["system dms reads", "manual reads"],
    saved: (text) => /step pruefen[^}]*system crm/.test(text),
  },
  "„Wer nutzt was“": {
    ...form("my-area?department=org:lager", openRoles),
    isDialog: false,
    conflict: ["count 3", "count 4"],
    again: ["count 4", "count 5"],
    saved: (text) => /role lagerist[^}]*count 7/.test(text),
    field: () => input("Personen", screen.getByRole("group", { name: "Rolle Lagerist" })),
  },
  "the details of a document": {
    ...form("e/documents/document%3Alager.scan/edit", openDetails),
    isDialog: true,
    conflict: ['document scan "Scannen"', 'document scan "Scan"'],
    again: ['document scan "Scan"', 'document scan "Scanner"'],
    saved: (text) => text.includes('document scan "Einscannen"'),
  },
  "deleting a process": {
    ...form("process/lagern", openProcess),
    isDialog: true,
    conflict: ['step a "A" { manual }', 'step a "A" { system erp }'],
    again: ['step a "A" { system erp }', 'step a "A" { system crm }'],
    saved: (text) => !text.includes("process lagern"),
  },
  "deleting a document": {
    ...form("e/documents/document%3Alager.scan/edit", openDocument),
    isDialog: true,
    conflict: ["Den Scanner einschalten.", "Den Scanner laden."],
    again: ['document scan "Scannen"', 'document scan "Scan"'],
    saved: (text) => !text.includes("document scan"),
  },
  "mapping a local element": {
    ...form("review/local", openMapping),
    isDialog: true,
    submit: "Zuordnen",
    conflict: ["{ category spreadsheet }", '{ category spreadsheet description "Gesperrte" }'],
    again: ['description "Gesperrte"', 'description "Alle"'],
    saved: (text) => !text.includes("liste") && text.includes("dms"),
  },
};
/** In a file every form writes, but nothing that any of them touches. */
const HARMLESS = [
  'department lager "Lager" {',
  'department lager "Lager" {\n  // Stand 2026',
] as const;

describe.each(Object.entries(FORMS))("%s, refused, then", (_, one) => {
  const at = () => (one.isDialog ? screen.getByRole("dialog") : document.body);
  const button = () =>
    within(at())
      .queryAllByRole<HTMLButtonElement>("button", { name: one.submit ?? "Speichern" })
      .at(-1);
  const click = async (user: User) =>
    user.click(await shown(() => (button()?.disabled === false ? button() : undefined)));
  const refused = async (change: readonly [string, string]) => {
    const world = await twoPeople(FILES);
    const user = await one.start(world);
    await world.colleague(...change);
    await click(user);
    await holds(() => isRefused() || noteBox() !== undefined);
    expect(world.sent).toEqual([]);
    return { world, user };
  };
  const isSaved = async (world: World) => {
    await holds(() => world.sent.length === 1);
    expect(one.saved(world.text())).toBe(true);
  };

  test("no conflict: said, and the next click saves both", async () => {
    const { world, user } = await refused(HARMLESS);
    await previewSettled();
    expect(isRefused()).toBe(true);
    expect(noteBox()).toBeUndefined();
    await click(user);
    await isSaved(world);
    expect(world.text()).toContain("Stand 2026");
  });

  test("a conflict: the note has the focus, the button waits, then it saves", async () => {
    const { world, user } = await refused(one.conflict);
    // Drawn together; the focus follows a moment later.
    await shown(() => (button()?.disabled === true ? noteBox() : undefined));
    await holds(hasFocus);
    await click(user);
    await isSaved(world);
  });

  test("the comparison fails: a way on, and nothing is saved before", async () => {
    const world = await twoPeople(FILES);
    const user = await one.start(world);
    await world.colleague(...one.conflict);
    world.modelAway(true);
    await click(user);
    const again = await shown(() =>
      within(at()).queryByRole("button", { name: "Erneut versuchen" }),
    );
    expect(button()?.disabled).toBe(true);
    world.modelAway(false);
    await user.click(again);
    await shown(noteBox);
    await click(user);
    await isSaved(world);
  });

  test("the ref moves once more: refused again, and said again", async () => {
    const { world, user } = await refused(one.conflict);
    await shown(noteBox);
    await shown(() => (button()?.disabled === false ? button() : undefined));
    await world.colleague(...one.again);
    await click(user);
    const before = noteBox()?.textContent;
    await holds(() => noteBox() !== undefined && noteBox()?.textContent !== before);
    expect(world.sent).toEqual([]);
    await holds(hasFocus);
    await click(user);
    await isSaved(world);
  });

  test("cancelled and opened again: nothing of it is left, and it saves", async () => {
    const { world, user } = await refused(HARMLESS);
    await previewSettled();
    await user.click(
      within(at()).getAllByRole("button", { name: "Abbrechen" }).at(-1) as HTMLElement,
    );
    const leave = screen.queryByRole("button", { name: "Verwerfen" });
    if (leave !== null) await user.click(leave);
    await one.reopen(user);
    await previewSettled();
    expect(isRefused()).toBe(false);
    await click(user);
    await isSaved(world);
  });

  test.runIf(one.field !== undefined)(
    "typing on: every key arrives, also when a note comes",
    async () => {
      const { world, user } = await refused(HARMLESS);
      await previewSettled();
      await world.colleague(...one.conflict);
      const field = one.field?.() as HTMLInputElement;
      await user.click(field);
      await user.keyboard("{Control>}a{/Control}");
      // The preview of the first key is there before the next one.
      await user.keyboard("7");
      await previewSettled();
      await user.keyboard("8");
      await previewSettled();
      await user.keyboard("9");
      expect(field.value).toBe("789");
      expect(document.activeElement).toBe(field);
    },
  );
});

test("the reviewer's case: the note that comes while somebody types answers no save", async () => {
  const world = await twoPeople(FILES);
  const user = await openPage(world, "my-area?department=org:lager");
  await openRoles(user);
  await previewSettled();
  await world.colleague("count 1", "count 4");
  await user.click(
    await shown(() =>
      screen
        .queryAllByRole<HTMLButtonElement>("button", { name: "Speichern" })
        .find((one) => !one.disabled),
    ),
  );
  await holds(isRefused);
  await previewSettled();
  const count = input("Personen", screen.getByRole("group", { name: "Rolle Leitung" }));
  await user.click(count);
  await user.keyboard("{Control>}a{/Control}2");
  await shown(noteBox);
  await user.keyboard("5");
  expect(count.value).toBe("25");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Speichern" }).disabled).toBe(true);
});

test("a list that is merged takes no refusal away that nobody has read", async () => {
  const world = await twoPeople(FILES);
  const user = await openPage(world, "process/annehmen?step=pruefen");
  await user.click(await screen.findByRole("button", { name: "Verknüpfung bearbeiten" }));
  await user.click(await screen.findByRole("button", { name: "Entfernen: Kunde" }));
  await previewSettled();
  await world.colleague("reads kunde, artikel", "reads kunde, artikel, preis");
  await user.click(
    await shown(() =>
      screen
        .queryAllByRole<HTMLButtonElement>("button", { name: "Speichern" })
        .find((one) => !one.disabled),
    ),
  );
  await holds(isRefused);
  await previewSettled();
  expect(isRefused()).toBe(true);
  expect(world.sent).toEqual([]);
});
