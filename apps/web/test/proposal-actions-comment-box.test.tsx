// The Rückfrage action of a proposal's review page: it opens the Gespräch's comment box
// (web-proposal-comments, `useProposalConversation().compose`) with "Als Rückfrage markieren"
// checked. Played against the real box of the route's slots.
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { saveAudience } from "../src/preferences/audience";
import {
  ADMIN,
  button,
  EXPERT,
  headerButtons,
  open,
  SABINE_EXPERT,
  SABINE_KEYUSER,
} from "./proposal-action-fixtures";

describe("Rückfrage", () => {
  test("Experts and admins in Expert mode see it, not on their own proposal nor as Key-Users", async () => {
    const expert = await open(EXPERT);
    expect(headerButtons()).toEqual(["Titel bearbeiten", "Ablehnen", "Rückfrage", "Übernehmen"]);
    expert.unmount();

    saveAudience("u-admin", "expert");
    const admin = await open(ADMIN);
    expect(headerButtons()).toEqual(["Titel bearbeiten", "Ablehnen", "Rückfrage", "Übernehmen"]);
    admin.unmount();

    const author = await open(SABINE_EXPERT);
    expect(headerButtons()).toEqual(["Titel bearbeiten", "Zurückziehen", "Ablehnen", "Übernehmen"]);
    author.unmount();

    await open(SABINE_KEYUSER);
    expect(headerButtons()).toEqual(["Titel bearbeiten", "Zurückziehen"]);
  });

  test("checks 'Als Rückfrage markieren' and focuses the comment box, writing nothing", async () => {
    const { user, server } = await open(EXPERT);
    const panel = await screen.findByRole("region", { name: "Gespräch" });
    const box = within(panel).getByRole("form", { name: "Kommentar" });
    const mark = within(box).getByRole("checkbox", {
      name: /Als Rückfrage markieren/,
    }) as HTMLInputElement;
    expect(mark.checked).toBe(false);

    await user.click(button("Rückfrage") as HTMLButtonElement);
    await waitFor(() => expect(mark.checked).toBe(true));
    expect(document.activeElement).toBe(within(box).getByLabelText("Kommentar"));
    // Asking writes nothing: the comment box sends the Rückfrage.
    expect(server.writes).toEqual([]);
  });
});
