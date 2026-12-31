// "Titel bearbeiten" on a proposal's review page: the author or a reviewer changes an open
// proposal's title and description in a dialog that starts from its texts, sends only what
// differs and shows the page with the new texts; refusals stay in the dialog or, when the proposal
// was closed meanwhile, go to the page. Who sees the button: proposal-actions.test.tsx and
// proposal-actions-rules.test.ts.
import type { ProposalDetail } from "@c4visual/api-contract";
import type { QueryClient } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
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

describe("somebody else saves while the dialog is open, and the page loads it (#1046)", () => {
  /** As the page loads the proposal again: with what somebody else has saved. */
  const load = async (
    queryClient: QueryClient,
    texts: { title?: string; description?: string },
  ) => {
    await act(async () => {
      queryClient.setQueryData<ProposalDetail>(
        ["proposals", 10, "detail"],
        (data) => data && { ...data, ...texts },
      );
    });
    // It has reached the page behind the dialog.
    const shown = texts.description || texts.title || "Ohne Beschreibung.";
    await waitFor(() => expect(document.querySelector("main")?.textContent).toContain(shown));
  };

  test("what I have not touched is not sent: the other description stays", async () => {
    const { server, user, queryClient } = await open(EXPERT);
    const dialog = await openDialog(user);
    await user.type(dialog.title, " neu");
    await load(queryClient, { description: "Von der Kollegin." });
    await user.click(dialog.save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.writes).toEqual([{ write: "edit", body: { title: `${TITLE} neu` } }]);
  });

  test("the same text, changed by both: it is shown before it is replaced", async () => {
    const { server, user, queryClient } = await open(EXPERT);
    const dialog = await openDialog(user);
    await user.type(dialog.description, " Mehr dazu.");
    await load(queryClient, { description: "Von der Kollegin.", title: "Anderer Titel" });
    await user.click(dialog.save);
    const note = await within(dialog.dialog).findByRole("alert");
    expect(note.textContent).toMatch(
      /diese Beschreibung gespeichert:Von der Kollegin\..*ersetzt das jetzt/,
    );
    // The title was not touched here: nothing is said of it.
    expect(note.textContent).not.toContain("Anderer Titel");
    expect(server.writes).toEqual([]);
    // Once more changed meanwhile, it is shown once more.
    await load(queryClient, { description: "" });
    await user.click(dialog.save);
    await waitFor(() =>
      expect(within(dialog.dialog).getByRole("alert").textContent).toContain("(leer)"),
    );
    expect(server.writes).toEqual([]);
    await user.click(dialog.save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.writes).toEqual([
      { write: "edit", body: { description: `${DESCRIPTION} Mehr dazu.` } },
    ]);
  });

  test("a double click and a second Enter do not replace what was only just shown", async () => {
    const { server, user, queryClient } = await open(EXPERT);
    const dialog = await openDialog(user);
    await user.type(dialog.title, " neu");
    await load(queryClient, { title: "Anderer Titel" });
    await user.dblClick(dialog.save);
    const note = await within(dialog.dialog).findByRole("alert");
    expect(server.writes).toEqual([]);
    await load(queryClient, { title: "Noch ein Titel" });
    await user.type(dialog.title, "{Enter}{Enter}");
    await waitFor(() => expect(note.textContent).toContain("Noch ein Titel"));
    expect(document.activeElement?.contains(note)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    await user.keyboard("{Enter}");
    expect(server.writes).toEqual([]);
    await user.click(dialog.save);
    await waitFor(() => expect(server.writes).toHaveLength(1));
  });

  test("the same change by both is none to ask about", async () => {
    const { server, user, queryClient } = await open(EXPERT);
    const dialog = await openDialog(user);
    await user.type(dialog.title, " neu");
    await load(queryClient, { title: `${TITLE} neu` });
    await user.click(dialog.save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.writes).toHaveLength(1);
  });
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
