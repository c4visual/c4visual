// "Verwerfen" in the Editor's header and the process editor's save bar asks first: the
// tests that discard on the way to what they check answer the question here. Selectors, not role
// queries, which compute the role and the name of every element of a large page; a Radix
// dialog is in the document as soon as the click that opens it has rendered.
import { fireEvent } from "@testing-library/react";

/** The dialog opened last ("Änderungen verwerfen?" / "Discard changes?"), or an error. */
export function discardDialog(title = "Änderungen verwerfen?"): HTMLElement {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  const dialog = dialogs[dialogs.length - 1];
  if (dialog === undefined) throw new Error("no dialog asks before discarding");
  const shown = dialog.querySelector("h2")?.textContent;
  if (shown !== title) throw new Error(`the open dialog is "${shown}", not "${title}"`);
  return dialog;
}

/** The button of `dialog` with exactly this text. */
export function dialogButton(dialog: HTMLElement, text: string): HTMLButtonElement {
  const button = [...dialog.querySelectorAll("button")].find((each) => each.textContent === text);
  if (button === undefined) throw new Error(`the dialog has no button "${text}"`);
  return button;
}

/** Clicks the page's "Verwerfen" (`button`) and confirms the question. */
export function discardConfirmed(button: HTMLElement): void {
  fireEvent.click(button);
  fireEvent.click(dialogButton(discardDialog(), "Verwerfen"));
}
