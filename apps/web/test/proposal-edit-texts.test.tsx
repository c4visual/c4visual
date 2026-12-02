// "Titel bearbeiten" on a proposal's review page: the author or a reviewer changes an open
// proposal's title and description in a dialog that starts from its texts, sends only what
// differs and shows the page with the new texts; refusals stay in the dialog or, when the proposal
// was closed meanwhile, go to the page. Who sees the button: proposal-actions.test.tsx and
// proposal-actions-rules.test.ts.
import { screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import {
  button,
  EXPERT,
  headerButtons,
  open,
  proposalServer,
  SABINE_KEYUSER,
} from "./proposal-action-fixtures";
import { mergedDetail, mergedReview } from "./proposal-review-fixtures";

const TITLE = "Messeleads.xlsx im Außendienst";
const DESCRIPTION = "Auf Messen erfassen wir Leads in einer Excel-Liste.";

async function openDialog(user: Awaited<ReturnType<typeof open>>["user"]) {
  await user.click(button("Titel bearbeiten") as HTMLButtonElement);
  const dialog = await screen.findByRole("dialog", {
    name: "Titel und Beschreibung von Vorschlag #10",
  });
  return {
    dialog,
    title: within(dialog).getByLabelText("Titel") as HTMLInputElement,
    description: within(dialog).getByLabelText("Beschreibung") as HTMLTextAreaElement,
    save: within(dialog).getByRole("button", { name: "Speichern" }) as HTMLButtonElement,
  };
}

test("the author changes the title, then the description: only what differs is sent, and the page shows it", async () => {
  const { server, user } = await open(SABINE_KEYUSER);

  const first = await openDialog(user);
  expect([first.title.value, first.description.value]).toEqual([TITLE, DESCRIPTION]);
  expect([first.title.maxLength, first.description.maxLength]).toEqual([120, 4000]);
  await user.clear(first.title);
  await user.type(first.title, "  Messeleads ins CRM ");
  await user.click(first.save);

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(server.writes).toEqual([{ write: "edit", body: { title: "Messeleads ins CRM" } }]);
  await screen.findByRole("heading", { level: 1, name: "Messeleads ins CRM" });
  // The proposal stays open, with its actions.
  expect(headerButtons()).toEqual(["Titel bearbeiten", "Zurückziehen"]);

  // The dialog opens with the new title; an emptied description is sent as "".
  const second = await openDialog(user);
  expect(second.title.value).toBe("Messeleads ins CRM");
  await user.clear(second.description);
  await user.click(second.save);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(server.writes[1]).toEqual({ write: "edit", body: { description: "" } });
  await screen.findByText("Ohne Beschreibung.");

  // Nothing changed: "Speichern" closes the dialog and sends nothing.
  const third = await openDialog(user);
  await user.click(third.save);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(server.writes).toHaveLength(2);
});

test("a reviewer: an empty title is asked for, Abbrechen sends nothing and the next opening starts over", async () => {
  const { server, user } = await open(EXPERT);

  const first = await openDialog(user);
  await user.clear(first.title);
  await user.type(first.title, "   ");
  await user.click(first.save);
  expect((await within(first.dialog).findByRole("alert")).textContent).toBe(
    "Bitte einen Titel angeben.",
  );
  expect(first.title.getAttribute("aria-invalid")).toBe("true");
  await user.type(first.description, " Mehr dazu.");
  await user.click(within(first.dialog).getByRole("button", { name: "Abbrechen" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(server.writes).toEqual([]);

  const second = await openDialog(user);
  expect([second.title.value, second.description.value]).toEqual([TITLE, DESCRIPTION]);
  expect(within(second.dialog).queryByRole("alert")).toBeNull();
});

test("forbidden stays in the dialog; closed meanwhile (409) closes it, the note shows and the page reloads", async () => {
  const forbidden = await open(
    SABINE_KEYUSER,
    proposalServer({
      refuse: { edit: { status: 403, code: "forbidden", details: { reason: "role" } } },
    }),
  );
  const refused = await openDialog(forbidden.user);
  await forbidden.user.type(refused.title, " neu");
  await forbidden.user.click(refused.save);
  expect((await within(refused.dialog).findByRole("alert")).textContent).toBe(
    "Ihre Rolle erlaubt diese Aktion nicht. Wenden Sie sich an die IT, wenn Sie sie brauchen.",
  );
  expect(screen.getByRole("dialog")).toBe(refused.dialog);
  forbidden.unmount();

  const { user } = await open(
    EXPERT,
    proposalServer({
      refuse: { edit: { status: 409, code: "proposal_not_open" } },
      after: { detail: mergedDetail(), review: mergedReview() },
    }),
  );
  const closed = await openDialog(user);
  await user.type(closed.title, " neu");
  await user.click(closed.save);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Der Vorschlag ist schon geschlossen.",
  );
  await screen.findByText("Übernommen.");
  // Merged: no edit any more, only the counter-change.
  expect(headerButtons()).toEqual(["Gegenänderung vorschlagen"]);
});

test("English: the button, the dialog and its fields", async () => {
  const { user } = await open(EXPERT, proposalServer({}), "en");
  await user.click(screen.getByRole("button", { name: "Edit title" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Title and description of proposal #10",
  });
  expect(within(dialog).getByLabelText("Title")).toBeTruthy();
  expect(within(dialog).getByLabelText("Description")).toBeTruthy();
  expect(within(dialog).getByRole("button", { name: "Save" })).toBeTruthy();
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
});
