// The forms that compare nothing (#1064): a save is refused, since something has changed since the preview, and the new preview fails as well. There is a button that leads on, and it does.
import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { openEditPanel, renderApp, session } from "./helpers";
import { holds, previewSettled, shown } from "./settle";
import { twoPeople } from "./two-people";

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/data.c4v",
    `system erp "ERP" {}
masterData kunde "Kunde" {
  group adresse "Adresse" { leading erp attributes "Straße", "Ort" }
}
`,
  ],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  role lagerist "Lagerist" { uses liste }
  local system liste "Lagerliste" { category spreadsheet }
  process lagern "Lagern" { step a "A" { manual } }
}
`,
  ],
]);

type User = Awaited<ReturnType<typeof renderApp>>["user"];
interface Case {
  readonly page: string;
  readonly open: (user: User) => Promise<HTMLElement>;
  readonly submit: string;
  readonly saved: string;
}
const dialogBehind = async (user: User, button: HTMLElement) => {
  await user.click(button);
  return screen.findByRole("dialog");
};

const CASES: Readonly<Record<string, Case>> = {
  "„In den Katalog übernehmen“": {
    page: "review/local",
    open: async (user) => {
      const row = await screen.findByRole("article", { name: "Lagerliste" });
      return dialogBehind(
        user,
        within(row).getByRole("button", { name: "In den Katalog übernehmen" }),
      );
    },
    submit: "Übernehmen",
    saved: "\nsystem liste",
  },
  "„Attribute in Felder umwandeln“": {
    page: "masterdata/kunde",
    open: async (user) =>
      dialogBehind(
        user,
        await screen.findByRole("button", { name: "Attribute in Felder umwandeln" }),
      ),
    submit: "Umwandeln",
    saved: "field ort",
  },
  "the first value stream": {
    page: "process",
    open: async (user) =>
      dialogBehind(
        user,
        await shown(() => document.querySelector<HTMLElement>("[data-starter-stream]")),
      ),
    submit: "Speichern",
    saved: "valueStream",
  },
  "the panel „Änderung vorschlagen“": {
    page: "my-area?department=org:lager",
    open: async (user) => {
      const panel = await openEditPanel(user);
      await user.click(within(panel).getByRole("radio", { name: "Beschreibung korrigieren" }));
      await user.click(within(panel).getByRole("textbox", { name: "Beschreibung" }));
      await user.paste("Nimmt die Ware an");
      return panel;
    },
    submit: "Speichern",
    saved: "Nimmt die Ware an",
  },
  "„Neuer Prozess“": {
    page: "my-area?department=org:lager",
    open: async (user) => {
      const card = await screen.findByRole("region", { name: "Meine Prozesse" });
      const dialog = await dialogBehind(
        user,
        within(card).getByRole("button", { name: "Neuer Prozess" }),
      );
      await user.click(within(dialog).getByRole("textbox", { name: "Name" }));
      await user.paste("Ware zählen");
      await user.click(within(dialog).getByRole("radio", { name: /Schritte auflisten/ }));
      await user.click(within(dialog).getByRole("textbox", { name: "Schritt 1" }));
      await user.paste("Zählen");
      return dialog;
    },
    submit: "Speichern",
    saved: "Ware zählen",
  },
};

test.each(Object.entries(CASES))("%s", async (_, { page, open, submit, saved }) => {
  const world = await twoPeople(FILES);
  const { user } = await renderApp({
    ...{ url: `/r/main/${page}`, session: session({ role: "expert" }) },
    ...{ preferences: { audience: "expert" as const }, workspace: world.workspace },
    ...{ refs: world.refs, routes: world.routes },
  });
  const form = within(await open(user));
  const button = () => form.queryAllByRole<HTMLButtonElement>("button", { name: submit }).at(-1);
  const click = async () =>
    user.click(await shown(() => (button()?.disabled === false ? button() : undefined)));
  await previewSettled();

  world.planAway(true);
  await click();
  const again = await shown(() => form.queryByRole("button", { name: "Erneut versuchen" }));
  expect(button()?.disabled).toBe(true);
  expect(world.sent).toEqual([]);

  world.planAway(false);
  await user.click(again);
  await click();
  await holds(() => world.sent.length === 1);
  expect(world.text()).toContain(saved);
});
