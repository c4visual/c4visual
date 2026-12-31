// A form that was opened before a colleague saved (#1047): what only one of the two changed stays, what both changed is said before the save, from what to what. The pages are the real
// ones and the plans the engine's.
import type { UserRole } from "@c4visual/api-contract";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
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
    "departments/einkauf/einkauf.c4v",
    `department einkauf "Einkauf" {
  role disponent "Disponent" { count 3 uses erp, crm }
  role leitung "Leitung" { count 1 uses erp }
  process bestellen "Bestellen" {
    properties { business_owner "Leitung Einkauf" }
    step anlegen "Anlegen" { system erp reads kunde, artikel role disponent }
    step senden "Senden" { system erp }
  }
}
`,
  ],
]);

type World = Awaited<ReturnType<typeof twoPeople>>;

async function open(world: World, page: string, role: UserRole = "expert") {
  const app = await renderApp({
    url: `/r/main/${page}`,
    session: session({ role, departments: role === "keyuser" ? ["org:einkauf"] : [] }),
    preferences: { audience: "keyuser" },
    workspace: world.workspace,
    refs: world.refs,
    routes: world.routes,
  });
  return app.user;
}
type User = Awaited<ReturnType<typeof open>>;

const noteBox = () =>
  screen
    .queryAllByRole("alert")
    .find(({ textContent }) => textContent?.startsWith("Jemand hat hier inzwischen"));
const note = () => noteBox()?.textContent ?? "";
const save = async (user: User, name = "Speichern") => {
  const button = await shown(() =>
    screen.queryAllByRole<HTMLButtonElement>("button", { name }).find((one) => !one.disabled),
  );
  await user.click(button);
};

describe("„Fachlich verantwortlich“", () => {
  const opened = async (world: World, role?: UserRole) => {
    const user = await open(world, "process/bestellen", role);
    const line = await shown(() => document.querySelector<HTMLElement>("[data-process-owner]"));
    await user.click(within(line).getByRole("button", { name: /^Ändern/ }));
    const field = await screen.findByRole("combobox", { name: "Rolle oder Funktion" });
    const type = async (text: string) => {
      await user.clear(field);
      if (text !== "") await user.paste(text);
      await previewSettled();
    };
    return { user, type };
  };
  const OWNER = 'business_owner "Leitung Einkauf"';

  test("nobody else has changed anything: no note, and no other model is read", async () => {
    const world = await twoPeople(FILES);
    const { user, type } = await opened(world);
    const before = world.asked.length;
    await type("Leitung Logistik");
    expect(note()).toBe("");
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.asked.slice(before).filter((ref) => ref !== "main")).toEqual([]);
  });

  test.each(["expert", "keyuser"] as const)(
    "both have changed it: said to an %s before",
    async (role) => {
      const world = await twoPeople(FILES);
      const { user, type } = await opened(world, role);
      await world.colleague(OWNER, 'business_owner "Leitung Vertrieb"');
      await type("Leitung Logistik");
      await shown(noteBox);
      expect(note()).toBe(
        "Jemand hat hier inzwischen etwas geändertInzwischen geändert: Rolle oder Funktion, vorher Leitung Einkauf, jetzt Leitung Vertrieb.Ihre Änderung ersetzt das.",
      );
      await save(user, role === "expert" ? "Speichern" : "Vorschlag senden");
      await holds(() => world.sent.length === 1);
      expect(world.sent[0]?.operations).toEqual([
        expect.objectContaining({ op: "setProperty", value: "Leitung Logistik" }),
      ]);
    },
  );

  test("both have changed it to the same: nothing is left to save", async () => {
    const world = await twoPeople(FILES);
    const { type } = await opened(world);
    await world.colleague(OWNER, 'business_owner "Leitung Logistik"');
    await type("Leitung Logistik");
    await shown(() => screen.queryByText("Erst etwas ändern"));
    expect(note()).toBe("");
    expect(world.sent).toEqual([]);
  });

  test("something else in the workspace was changed: no note", async () => {
    const world = await twoPeople(FILES);
    const { user, type } = await opened(world);
    await world.colleague('system dms "DMS"', 'system dms "Ablage"');
    await type("Leitung Logistik");
    expect(note()).toBe("");
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).toContain("Ablage");
  });

  test("typed and put back, while a colleague changed it: it is told", async () => {
    const world = await twoPeople(FILES);
    const { user, type } = await opened(world);
    await world.colleague(OWNER, 'business_owner "Leitung Vertrieb"');
    await type("Leitung Logistik");
    await type("Leitung Einkauf");
    await shown(noteBox);
    expect(note()).toContain("vorher Leitung Einkauf, jetzt Leitung Vertrieb.");
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).toContain(OWNER);
  });

  test("changed after the preview: refused, the note comes with the focus, and a second click waits", async () => {
    const world = await twoPeople(FILES);
    const { user, type } = await opened(world);
    await type("Leitung Logistik");
    await world.colleague(OWNER, 'business_owner "Leitung Vertrieb"');
    await save(user);
    const button = () => screen.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
    // Drawn together; the focus follows a moment later.
    const box = await shown(() => (button().disabled ? noteBox() : undefined));
    await holds(() => box.parentElement === document.activeElement);
    expect(world.sent).toEqual([]);
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).toContain("Leitung Logistik");
  });

  test("changed and taken back by the colleague: no note", async () => {
    const world = await twoPeople(FILES);
    const { type } = await opened(world);
    await world.colleague(OWNER, 'business_owner "Leitung Vertrieb"');
    await world.colleague('business_owner "Leitung Vertrieb"', OWNER);
    await type("Leitung Logistik");
    expect(note()).toBe("");
  });

  test("somebody saves with every preview: a sentence and a button, no circle", async () => {
    const world = await twoPeople(FILES);
    const { user, type } = await opened(world);
    let saves = 0;
    world.beforeEachPreview(async () => {
      saves++;
      await world.colleague(
        /business_owner "[^"]*"/.exec(world.text())?.[0] ?? "",
        `business_owner "Nr. ${saves}"`,
      );
    });
    await type("Leitung Logistik");
    await shown(() => screen.queryByText(/ändert sich gerade laufend/));
    const tried = saves;
    expect(tried).toBeLessThan(6);
    world.beforeEachPreview(undefined);
    await user.click(screen.getByRole("button", { name: "Erneut versuchen" }));
    await shown(() => screen.queryByText(/jetzt/));
    expect(note()).toContain(`jetzt Nr. ${tried}.`);
    await save(user);
    await holds(() => world.sent.length === 1);
  });

  test("the newest state cannot be read: nothing is saved until it can", async () => {
    const world = await twoPeople(FILES);
    const { user, type } = await opened(world);
    await world.colleague(OWNER, 'business_owner "Leitung Vertrieb"');
    world.modelAway(true);
    await type("Leitung Logistik");
    const again = await shown(() => screen.queryByRole("button", { name: "Erneut versuchen" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Speichern" }).disabled).toBe(
      true,
    );
    world.modelAway(false);
    await user.click(again);
    await shown(() => screen.queryByText(/Ihre Änderung ersetzt das/));
  });

  test("the process is gone: said, and nothing comes back", async () => {
    const world = await twoPeople(FILES);
    const { type } = await opened(world);
    await world.colleague("process bestellen", "process einkaufen");
    await type("Leitung Logistik");
    await shown(() => screen.queryByText(/gibt es in main nicht/));
    expect(world.sent).toEqual([]);
  });
});

describe("the links of a step", () => {
  const opened = async (world: World) => {
    const user = await open(world, "process/bestellen?step=anlegen");
    await user.click(await screen.findByRole("button", { name: "Verknüpfung bearbeiten" }));
    const form = await screen.findByRole("region", { name: "Schritt verknüpfen" });
    return { user, form };
  };
  const READS = "reads kunde, artikel";

  const addData = async (user: User, form: HTMLElement, name: string) => {
    await user.click(
      within(form).getAllByRole("button", { name: /Daten hinzufügen/ })[0] as HTMLElement,
    );
    await user.click(await screen.findByRole("menuitem", { name: new RegExp(`^${name}`) }));
    await previewSettled();
  };
  const removeData = async (user: User, form: HTMLElement, name: string) => {
    await user.click(within(form).getByRole("button", { name: `Entfernen: ${name}` }));
    await previewSettled();
  };

  test.each([
    ["puts them in another order", "reads artikel, kunde", "add", "reads artikel, kunde, preis"],
    ["takes one away", "reads artikel", "add", "reads artikel, preis"],
    ["takes away the same", "reads artikel", "remove", undefined],
    ["adds the same", "reads kunde, artikel, preis", "add", undefined],
    ["adds another", "reads kunde, artikel, preis", "remove", "reads artikel, preis"],
  ] as const)("a colleague %s", async (_, theirs, mine, expected) => {
    const world = await twoPeople(FILES);
    const { user, form } = await opened(world);
    await world.colleague(READS, theirs);
    if (mine === "add") await addData(user, form, "Preis");
    else await removeData(user, form, "Kunde");
    expect(note()).toBe("");
    if (expected === undefined) {
      const button = screen.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
      await holds(() => button.disabled);
      return;
    }
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).toContain(expected);
  });

  test("another system by both: one line, and the colleague's other field stays", async () => {
    const world = await twoPeople(FILES);
    const { user, form } = await opened(world);
    await world.colleague(
      "system erp reads kunde, artikel role disponent",
      "manual reads kunde, artikel role leitung",
    );
    await user.click(within(form).getByRole("button", { name: /^System/ }));
    await user.click(await screen.findByRole("menuitemradio", { name: /^CRM/ }));
    await previewSettled();
    await shown(noteBox);
    expect(note()).toContain("geändert: System, vorher ERP, jetzt ohne IT (von Hand).");
    expect(note().match(/vorher/g)).toHaveLength(1);
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).toMatch(/system crm\s+reads kunde, artikel role leitung/);
  });

  test("the step is gone: it is not made again", async () => {
    const world = await twoPeople(FILES);
    const { user, form } = await opened(world);
    await world.colleague("step anlegen", "step erfassen");
    await addData(user, form, "Preis");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Speichern" }).disabled).toBe(
      true,
    );
    expect(world.sent).toEqual([]);
  });
});

describe("„Wer nutzt was“", () => {
  const opened = async (world: World) => {
    const user = await open(world, "my-area?department=org:einkauf");
    const card = await screen.findByRole("region", { name: "Rollen und Systeme" });
    await user.click(within(card).getByRole("button", { name: /Bearbeiten/ }));
    const box = (role: string) => screen.findByRole("group", { name: `Rolle ${role}` });
    return { user, box: await box("Disponent") };
  };
  const type = async (user: User, box: HTMLElement, field: string, text: string) => {
    const input = within(box).getByLabelText(field);
    await user.clear(input);
    if (text !== "") await user.paste(text);
    await previewSettled();
  };

  test("one renames a role, the other changes its number: both stay", async () => {
    const world = await twoPeople(FILES);
    const { user, box } = await opened(world);
    await world.colleague("count 3", "count 5");
    await type(user, box, "Name", "Disposition");
    expect(note()).toBe("");
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).toContain('role disponent "Disposition" { count 5 uses erp, crm }');
  });

  test("both have changed the number, one of them to nothing", async () => {
    const world = await twoPeople(FILES);
    const { user, box } = await opened(world);
    await world.colleague("count 3", "count 5");
    await type(user, box, "Personen", "");
    await shown(noteBox);
    expect(note()).toContain("geändert: Disponent, Personen, vorher 3, jetzt 5.");
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).not.toContain("count 5");
  });

  test("both take the same system away: no refusal, nothing is left to save", async () => {
    const world = await twoPeople(FILES);
    const { user, box } = await opened(world);
    await world.colleague("uses erp, crm", "uses erp");
    await user.click(within(box).getByRole("button", { name: "Entfernen: CRM" }));
    await previewSettled();
    await holds(
      () => screen.getByRole<HTMLButtonElement>("button", { name: "Speichern" }).disabled,
    );
    expect(screen.queryByText(/gibt es in main nicht/)).toBeNull();
  });

  test("a role is removed that somebody else has changed: all of it is said", async () => {
    const world = await twoPeople(FILES);
    const { user } = await opened(world);
    const box = await screen.findByRole("group", { name: "Rolle Leitung" });
    await world.colleague(
      "count 1 uses erp",
      'count 2 uses erp, dms description "Entscheidet allein" properties { kostenstelle "4711" }',
    );
    await user.click(within(box).getByRole("button", { name: /Rolle entfernen/ }));
    await previewSettled();
    await shown(() => screen.queryByText(/Beim Löschen geht auch das verloren/));
    for (const said of [/Personen.*1.*2/, /DMS/, /Entscheidet allein/, /kostenstelle.*4711/])
      expect(note()).toMatch(said);
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).not.toContain("role leitung");
  });

  test("a system is taken from a role, and a colleague has written what it is for", async () => {
    const world = await twoPeople(FILES);
    const { user, box } = await opened(world);
    await world.colleague("uses erp, crm }", 'uses erp uses crm "Reklamationen nachfassen" }');
    await user.click(within(box).getByRole("button", { name: "Entfernen: CRM" }));
    await previewSettled();
    await shown(noteBox);
    expect(note()).toContain(
      "geändert: Disponent, CRM, vorher nicht angegeben, jetzt Reklamationen nachfassen.Beim Löschen geht auch das verloren.",
    );
  });

  test("both remove the same role: nothing is said to go with it", async () => {
    const world = await twoPeople(FILES);
    const { user } = await opened(world);
    const box = await screen.findByRole("group", { name: "Rolle Leitung" });
    await world.colleague('  role leitung "Leitung" { count 1 uses erp }\n', "");
    await user.click(within(box).getByRole("button", { name: /Rolle entfernen/ }));
    await previewSettled();
    await holds(
      () => screen.getByRole<HTMLButtonElement>("button", { name: "Speichern" }).disabled,
    );
    expect(note()).toBe("");
  });
});
