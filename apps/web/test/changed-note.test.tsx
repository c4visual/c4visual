// Where the amber note leads the keyboard after a refused save: the two halves of one rule (#1054, #1057, #1064). Whoever changes one of them breaks the other, as happened on `main` once.
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type FormEvent, useState } from "react";
import { expect, test } from "vitest";
import { ChangedNote } from "../src/components/changed-note";

/** One that was there before the note came. */
const REFUSAL = {};

/** A form with one field; its first save is refused, and the note comes when `isShown` says so. */
function Form(props: { readonly leavesFields: boolean; readonly onSave: () => void }) {
  const [refusal, setRefusal] = useState<object>();
  const [value, setValue] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (refusal === undefined) setRefusal({});
    else props.onSave();
  };
  // Without `leavesFields` Enter saves; with it the note comes while somebody types.
  const isShown = props.leavesFields ? value.length > 0 : refusal !== undefined;
  return (
    <form onSubmit={submit}>
      <input aria-label="Wert" value={value} onChange={(event) => setValue(event.target.value)} />
      {isShown && (
        <ChangedNote
          title="Inzwischen geändert"
          refusal={refusal ?? REFUSAL}
          leavesFields={props.leavesFields}
        >
          Jetzt anders
        </ChangedNote>
      )}
    </form>
  );
}

const field = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Wert" });

test("where Enter saves, the note takes the focus: a second Enter replaces nothing that nobody has read", async () => {
  let saves = 0;
  const user = userEvent.setup({ delay: null });
  render(<Form leavesFields={false} onSave={() => saves++} />);
  await user.click(field());
  await user.keyboard("{Enter}{Enter}");
  expect(screen.getByRole("alert").parentElement).toBe(document.activeElement);
  expect(saves).toBe(0);
});

test("where Enter saves nothing, it leaves the field alone: every key arrives", async () => {
  const user = userEvent.setup({ delay: null });
  render(<Form leavesFields onSave={() => undefined} />);
  await user.click(field());
  await user.keyboard("25");
  await act(async () => undefined);
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(field().value).toBe("25");
  expect(document.activeElement).toBe(field());
});
