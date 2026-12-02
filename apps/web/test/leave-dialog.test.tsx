// The one leave and discard dialog of the process editor, the Editor and the forms'
// `DiscardDialog`: the design's look in one place (520px, the footer's top border) and its
// focus handling for every caller. The callers' flows: process-edit.test.tsx,
// editor-drafts-page.test.tsx, edit-one-form.test.tsx.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, test } from "vitest";
import { LeaveDialog } from "../src/components/leave-dialog";

/** A button that asks; the dialog's choices count and close it. */
function Asking(props: { readonly keepFirst?: boolean }) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const choose = (choice: string) => {
    setChosen((list) => [...list, choice]);
    setOpen(false);
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Weg
      </button>
      <output>{chosen.join(",")}</output>
      <LeaveDialog
        open={open}
        title="Änderungen verwerfen?"
        description="Die Änderungen gehen verloren."
        leaveLabel="Verwerfen"
        keepLabel="Weiter bearbeiten"
        onLeave={() => choose("leave")}
        onKeep={() => choose("keep")}
        keepFirst={props.keepFirst}
      />
    </>
  );
}

describe("LeaveDialog", () => {
  test("shows the caller's texts with the design's footer and returns the focus to the control that asked", async () => {
    const user = userEvent.setup();
    render(<Asking />);
    const asking = screen.getByRole("button", { name: "Weg" });
    await user.click(asking);
    const dialog = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    expect(dialog.className).toContain("w-[520px]");
    expect(within(dialog).getByText("Die Änderungen gehen verloren.")).toBeTruthy();
    const leave = within(dialog).getByRole("button", { name: "Verwerfen" });
    const keep = within(dialog).getByRole("button", { name: "Weiter bearbeiten" });
    // The footer's 1px top border; the keep choice is the primary one, after the leave.
    expect(keep.parentElement?.className).toContain("border-t");
    expect(leave.parentElement).toBe(keep.parentElement);
    expect(leave.compareDocumentPosition(keep) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(keep);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("keep");
    expect(document.activeElement).toBe(asking);

    // Escape keeps as well; the leave choice is its own.
    await user.click(asking);
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("status").textContent).toBe("keep,keep");
    expect(document.activeElement).toBe(asking);
    await user.click(asking);
    await user.click(await screen.findByRole("button", { name: "Verwerfen" }));
    expect(screen.getByRole("status").textContent).toBe("keep,keep,leave");
    expect(document.activeElement).toBe(asking);
  });

  test("starts on the keep choice when it interrupts typing", async () => {
    const user = userEvent.setup();
    render(<Asking keepFirst />);
    await user.click(screen.getByRole("button", { name: "Weg" }));
    const dialog = await screen.findByRole("dialog");
    expect(document.activeElement).toBe(
      within(dialog).getByRole("button", { name: "Weiter bearbeiten" }),
    );
  });
});
