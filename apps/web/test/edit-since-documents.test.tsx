// What a save takes back or a deletion takes along of somebody else's changes (#1047): the details of a document, a document and a process that are deleted. The rest is in `edit-since.test.tsx`.
import { screen, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { renderApp, session } from "./helpers";
import { holds, previewSettled, shown } from "./settle";
import { twoPeople } from "./two-people";

const BPMN = (name: string) => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d" targetNamespace="x">
  <process id="p"><startEvent id="start" /><task id="pruefen" name="${name}" /></process>
</definitions>
`;
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {}\nsystem dms "DMS" {}\n'],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  process annehmen "Ware annehmen" {
    step pruefen "Prüfen" { system erp }
    step buchen "Buchen" { system erp }
  }
  process lagern "Ware lagern" { step a "A" { manual } }
  process liefern "Ware liefern" { bpmn "liefern.bpmn" }
  local system liste "Lagerliste" { category spreadsheet }
  role lagerist "Lagerist" { uses liste }
  role leitung "Lagerleitung" {}
  document scan "Ware scannen" {
    kind work_instruction
    file "anleitungen/scan.md"
    describes annehmen
  }
}
`,
  ],
  ["departments/lager/liefern.bpmn", BPMN("Prüfen")],
  ["departments/lager/anleitungen/scan.md", "Den Scanner einschalten.\n"],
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
async function open(world: World, page: string, audience: "keyuser" | "expert" = "keyuser") {
  const app = await renderApp({
    ...{ url: `/r/main/${page}`, session: session({ role: "expert" }) },
    ...{ preferences: { audience }, workspace: world.workspace },
    ...{ refs: world.refs, routes: world.routes },
  });
  return app.user;
}
type User = Awaited<ReturnType<typeof open>>;

const noteBox = () =>
  screen
    .queryAllByRole("alert")
    .find(({ textContent }) => textContent?.startsWith("Jemand hat hier inzwischen"));
const note = () => noteBox()?.textContent ?? "";
const save = async (user: User) => {
  const dialog = await screen.findByRole("dialog");
  const button = await shown(() =>
    within(dialog)
      .queryAllByRole<HTMLButtonElement>("button", { name: "Speichern" })
      .find((one) => !one.disabled),
  );
  await user.click(button);
};

describe("the details of a document", () => {
  const opened = async (world: World) => {
    const user = await open(world, "e/documents/document%3Alager.scan/edit");
    await user.click(await screen.findByRole("button", { name: "Angaben ändern" }));
    return user;
  };
  const rename = async (user: User, name: string) => {
    const field = await screen.findByLabelText("Name");
    await user.clear(field);
    await user.paste(name);
  };
  const toDialog = async (user: User) => {
    const button = await shown(() =>
      screen
        .queryAllByRole<HTMLButtonElement>("button", { name: /^Speichern/ })
        .find((one) => !one.disabled),
    );
    await user.click(button);
    await screen.findByRole("dialog");
    await previewSettled();
  };

  test("one renames it, the other changes what it belongs to: both stay", async () => {
    const world = await twoPeople(FILES);
    const user = await opened(world);
    await world.colleague("describes annehmen", "describes annehmen\n    describes lagern");
    await rename(user, "Ware einscannen");
    await toDialog(user);
    expect(note()).toBe("");
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).toMatch(
      /document scan "Ware einscannen"[^}]*describes annehmen\s+describes lagern/,
    );
  });

  test("both have renamed it", async () => {
    const world = await twoPeople(FILES);
    const user = await opened(world);
    await world.colleague('"Ware scannen"', '"Scannen im Lager"');
    await rename(user, "Ware einscannen");
    await toDialog(user);
    await shown(noteBox);
    expect(note()).toContain("geändert: Name, vorher Ware scannen, jetzt Scannen im Lager.");
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).toContain('"Ware einscannen"');
  });

  test("both have given it the same name: nothing is left to save", async () => {
    const world = await twoPeople(FILES);
    const user = await opened(world);
    await world.colleague('"Ware scannen"', '"Ware einscannen"');
    await rename(user, "Ware einscannen");
    await toDialog(user);
    await shown(() => screen.queryByText("Erst etwas ändern"));
    expect(world.sent).toEqual([]);
  });
});

describe("deleting a document", () => {
  const opened = async (world: World) => {
    const user = await open(world, "e/documents/document%3Alager.scan/edit");
    return user;
  };
  const remove = async (user: User) => {
    await user.click(await screen.findByRole("button", { name: "Dokument löschen" }));
    await screen.findByRole("dialog");
    await previewSettled();
  };

  test("nobody else has changed it: no note", async () => {
    const world = await twoPeople(FILES);
    const user = await opened(world);
    await world.colleague('system dms "DMS"', 'system dms "Ablage"');
    await remove(user);
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(note()).toBe("");
  });

  test("its text, and its name", async () => {
    const world = await twoPeople(FILES);
    const user = await opened(world);
    await world.colleague("Den Scanner einschalten.", "Den Scanner laden und einschalten.");
    await world.colleague('"Ware scannen"', '"Scannen im Lager"');
    await remove(user);
    await shown(() =>
      screen.queryByText("Der Text von „Scannen im Lager“ wurde inzwischen geändert."),
    );
    expect(note()).toContain("Ware scannen");
    expect(note()).toContain("Scannen im Lager");
    expect(note()).toContain("Beim Löschen geht auch das verloren.");
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).not.toContain("document scan");
  });

  test("its text was changed after the preview: refused, then said", async () => {
    const world = await twoPeople(FILES);
    const user = await opened(world);
    await remove(user);
    await world.colleague("Den Scanner einschalten.", "Den Scanner laden und einschalten.");
    await save(user);
    await shown(() => screen.queryByText("Der Text von „Ware scannen“ wurde inzwischen geändert."));
    expect(world.sent).toEqual([]);
  });
});

describe("deleting a process", () => {
  const opened = async (world: World, process: string) => {
    const user = await open(world, `process/${process}`);
    const menu = await shown(() => screen.queryByRole("button", { name: "Weitere Aktionen" }));
    await user.click(menu);
    await user.click(await screen.findByRole("menuitem", { name: "Prozess löschen" }));
    await screen.findByRole("dialog");
    return user;
  };
  /** The dialog previews at once: the colleague saves before the page asks. */
  const before = async (world: World, from: string, to: string) => {
    let isDone = false;
    world.beforeEachPreview(async () => {
      if (isDone) return;
      isDone = true;
      await world.colleague(from, to);
    });
  };

  test("a step that was changed is said with old and new", async () => {
    const world = await twoPeople(FILES);
    await before(
      world,
      'step buchen "Buchen" { system erp }',
      'step buchen "Buchen" { system dms }',
    );
    const user = await opened(world, "annehmen");
    await shown(noteBox);
    expect(note()).toMatch(/Buchen.*ERP.*DMS/);
    // The document that describes it is asked about, as before.
    await user.click(await screen.findByRole("button", { name: "Abbrechen" }));
  });

  test("only its diagram", async () => {
    const world = await twoPeople(FILES);
    await before(world, 'name="Prüfen"', 'name="Prüfen und zählen"');
    const user = await opened(world, "liefern");
    await shown(() => screen.queryByText("Das Diagramm wurde inzwischen geändert."));
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).not.toContain("process liefern");
  });

  test("whether its diagram was changed cannot be read: nothing is deleted before", async () => {
    const world = await twoPeople(FILES);
    await before(world, 'name="Prüfen"', 'name="Prüfen und zählen"');
    world.textAway(true);
    const user = await opened(world, "liefern");
    const dialog = within(screen.getByRole("dialog"));
    const again = await shown(() => dialog.queryByRole("button", { name: "Erneut versuchen" }));
    expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Speichern" }).disabled).toBe(
      true,
    );
    world.textAway(false);
    await user.click(again);
    await shown(() => screen.queryByText("Das Diagramm wurde inzwischen geändert."));
  });

  const answer = async (user: User, name: string) => {
    const question = await shown(() => document.querySelector<HTMLElement>("[data-last-document]"));
    await user.click(within(question).getByRole("radio", { name }));
    await previewSettled();
  };

  test("the document that is deleted with it: its new text is said as well", async () => {
    const world = await twoPeople(FILES);
    const user = await opened(world, "annehmen");
    await shown(() => document.querySelector("[data-last-document]"));
    await world.colleague("Den Scanner einschalten.", "Eine Stunde Arbeit eines Kollegen.");
    await answer(user, "Löschen");
    await shown(noteBox);
    expect(note()).toContain("Der Text von „Ware scannen“ wurde inzwischen geändert.");
    await answer(user, "Für die Abteilung behalten");
    expect(note()).toBe("");
  });

  test("its document belongs to another process as well by now: it stays, and the summary says so", async () => {
    const world = await twoPeople(FILES);
    const user = await opened(world, "annehmen");
    await shown(() => document.querySelector("[data-last-document]"));
    await world.colleague("describes annehmen", "describes annehmen\n    describes lagern");
    await answer(user, "Löschen");
    const dialog = screen.getByRole("dialog");
    await holds(
      () => dialog.textContent?.includes("bleibt, weil es inzwischen auch anderswo steht") === true,
    );
    expect(dialog.textContent).not.toContain("wird gelöscht:");
    expect(note()).toBe("");
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.text()).toMatch(/document scan[^}]*describes lagern/);
    expect(world.text()).toContain("Den Scanner einschalten.");
  });

  test("somebody else has deleted it already: nothing is said to go with it", async () => {
    const world = await twoPeople(FILES);
    await before(world, '  process lagern "Ware lagern" { step a "A" { manual } }\n', "");
    await opened(world, "lagern");
    await shown(() => screen.queryByText(/gibt es in main nicht/));
    expect(note()).toBe("");
  });

  test("another process names it by now: said, listed, and deleted along only then", async () => {
    const world = await twoPeople(FILES);
    await before(
      world,
      'process liefern "Ware liefern" {',
      'process liefern "Ware liefern" { triggers lagern',
    );
    const user = await opened(world, "lagern");
    await shown(() => screen.queryByText("Inzwischen hinzugekommene Verweise: Ware liefern."));
    expect(document.querySelector('[data-references="own"]')?.textContent).toContain(
      "Ware liefern",
    );
    await save(user);
    await holds(() => world.sent.length === 1);
    expect(world.sent[0]?.operations).toEqual([
      { op: "removeProcess", process: "process:lagern", removeReferences: true },
    ]);
    expect(world.text()).not.toContain("lagern");
  });
});

describe("mapping a local element onto one of the catalog", () => {
  const opened = async (world: World) => {
    const user = await open(world, "review/local", "expert");
    const row = await screen.findByRole("article", { name: "Lagerliste" });
    await user.click(within(row).getByRole("button", { name: "Vorhandenem Element zuordnen" }));
    return { user, dialog: within(await screen.findByRole("dialog")) };
  };
  const choose = async (user: User, dialog: Awaited<ReturnType<typeof opened>>["dialog"]) => {
    await user.selectOptions(dialog.getByLabelText("Ziel"), "element:dms");
    await previewSettled();
  };
  const map = async (user: User, dialog: Awaited<ReturnType<typeof opened>>["dialog"]) =>
    user.click(
      await shown(() =>
        dialog
          .queryAllByRole<HTMLButtonElement>("button", { name: "Zuordnen" })
          .find((one) => !one.disabled),
      ),
    );
  const LISTE = 'system liste "Lagerliste" { category spreadsheet }';

  test("nobody has changed it: no note", async () => {
    const world = await twoPeople(FILES);
    const { user, dialog } = await opened(world);
    await world.colleague('process lagern "Ware lagern"', 'process lagern "Ware einlagern"');
    await choose(user, dialog);
    expect(note()).toBe("");
    await map(user, dialog);
    await holds(() => world.sent.length === 1);
    expect(world.text()).toContain("uses dms");
  });

  test("a colleague has described it, given it a module, and lets another role use it", async () => {
    const world = await twoPeople(FILES);
    const { user, dialog } = await opened(world);
    await world.colleague(
      LISTE,
      'system liste "Lagerliste" { category spreadsheet description "Mit Sperrbestand" module sperre "Sperrbestand" }',
    );
    await world.colleague(
      'role leitung "Lagerleitung" {}',
      'role leitung "Lagerleitung" { uses liste }',
    );
    await choose(user, dialog);
    await shown(noteBox);
    for (const said of [
      "Mit Sperrbestand",
      "Inzwischen hinzugekommene Verweise: Lagerleitung.",
      "Mit der lokalen Deklaration entfällt auch das.",
    ])
      expect(note()).toContain(said);
    expect(note()).toMatch(/Neu · 1.*Sperrbestand/);
    expect(document.querySelector('[data-reference^="role:lager.leitung"]')).not.toBeNull();
    await map(user, dialog);
    await holds(() => world.sent.length === 1);
    expect(world.text()).not.toContain("liste");
    expect(world.text().match(/uses dms/g)).toHaveLength(2);
  });

  test("the catalog element is another one by now: the plan is made on the newest, and nothing is said", async () => {
    const world = await twoPeople(FILES);
    const { user, dialog } = await opened(world);
    await world.colleague('system dms "DMS" {}', 'system dms "Dokumente" { category dms }');
    await choose(user, dialog);
    expect(note()).toBe("");
    await map(user, dialog);
    await holds(() => world.sent.length === 1);
    expect(world.text()).toContain('system dms "Dokumente" { category dms }');
  });

  test.each([
    ["the catalog element", 'system dms "DMS" {}\n', ""],
    ["the local one", `  local ${LISTE}\n  role lagerist "Lagerist" { uses liste }\n`, ""],
  ])("%s is gone: refused, as before", async (_, from, to) => {
    const world = await twoPeople(FILES);
    const { user, dialog } = await opened(world);
    await world.colleague(from, to);
    await choose(user, dialog);
    await shown(() => dialog.queryByText(/gibt es auf main nicht mehr/));
    expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Zuordnen" }).disabled).toBe(true);
    expect(world.sent).toEqual([]);
  });

  test("described after the preview: refused, then said", async () => {
    const world = await twoPeople(FILES);
    const { user, dialog } = await opened(world);
    await choose(user, dialog);
    await world.colleague(LISTE, LISTE.replace(" }", ' description "Mit Sperrbestand" }'));
    await map(user, dialog);
    await shown(noteBox);
    expect(note()).toContain("Mit Sperrbestand");
    expect(world.sent).toEqual([]);
  });
});
