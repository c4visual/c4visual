// `DialogContent` returns the focus to the control that had it when the dialog opened.
// The app's dialogs are controlled and have no `DialogTrigger`; Radix returns the focus only to a
// trigger, so about 27 dialogs (the command palette, upload, import, decline, the save dialogs
// ...) left it on `<body>`. A caller's `onCloseAutoFocus` still decides when it prevents the
// event; the palette (`CommandDialog`) renders through the same panel.
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useRef, useState } from "react";
import { describe, expect, test } from "vitest";
import { CommandDialog, CommandInput, CommandList } from "../src/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../src/components/ui/dialog";

/** A controlled dialog without a trigger, opened by a button beside another control. */
function Page(props: {
  readonly content?: (close: () => void, other: () => HTMLElement | null) => ReactNode;
  readonly onCloseAutoFocus?: (event: Event, other: HTMLElement | null) => void;
  readonly removeOpener?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [gone, setGone] = useState(false);
  const other = useRef<HTMLButtonElement>(null);
  const close = () => {
    if (props.removeOpener === true) setGone(true);
    setOpen(false);
  };
  return (
    <>
      {!gone && (
        <button type="button" onClick={() => setOpen(true)}>
          Hochladen
        </button>
      )}
      <button type="button" ref={other}>
        Anderes
      </button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent onCloseAutoFocus={(event) => props.onCloseAutoFocus?.(event, other.current)}>
          <DialogTitle>Dateien hochladen</DialogTitle>
          <DialogDescription>Wählen Sie Dateien.</DialogDescription>
          {props.content?.(close, () => other.current)}
          <button type="button" onClick={close}>
            Abbrechen
          </button>
        </DialogContent>
      </Dialog>
    </>
  );
}

describe("DialogContent", () => {
  test("a controlled dialog without a trigger returns the focus to the control that opened it", async () => {
    const user = userEvent.setup();
    render(<Page />);
    const opener = screen.getByRole("button", { name: "Hochladen" });
    opener.focus();
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Dateien hochladen" });
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);

    // The dialog's own close control does the same.
    await user.keyboard("{Enter}");
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Abbrechen" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  test("a caller that prevents the close focus keeps its own", async () => {
    const user = userEvent.setup();
    render(
      <Page
        onCloseAutoFocus={(event, other) => {
          event.preventDefault();
          other?.focus();
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Hochladen" }));
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Anderes" }));
  });

  test("a caller's handler that prevents nothing still gets the default", async () => {
    const user = userEvent.setup();
    const seen: Event[] = [];
    render(<Page onCloseAutoFocus={(event) => seen.push(event)} />);
    const opener = screen.getByRole("button", { name: "Hochladen" });
    await user.click(opener);
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    expect(seen).toHaveLength(1);
    expect(document.activeElement).toBe(opener);
  });

  test("the focus that the choice moved elsewhere stays there", async () => {
    const user = userEvent.setup();
    render(
      <Page
        content={(close, other) => (
          <button
            type="button"
            onClick={() => {
              close();
              // What the choice opened takes the focus once the dialog is gone.
              setTimeout(() => other()?.focus(), 0);
            }}
          >
            Öffnen
          </button>
        )}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Hochladen" }));
    await user.click(await screen.findByRole("button", { name: "Öffnen" }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Anderes" }));
  });

  test("an opener that left the page gets no focus", async () => {
    const user = userEvent.setup();
    render(<Page removeOpener />);
    await user.click(screen.getByRole("button", { name: "Hochladen" }));
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: "Hochladen" })).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});

/** A first dialog whose entry closes it and opens a second one, as a palette entry does. */
function Chain() {
  const [open, setOpen] = useState<"none" | "palette" | "upload">("none");
  return (
    <>
      <button type="button" onClick={() => setOpen("palette")}>
        Suchen…
      </button>
      <Dialog open={open === "palette"} onOpenChange={(next) => !next && setOpen("none")}>
        <DialogContent>
          <DialogTitle>Befehle</DialogTitle>
          <DialogDescription>Suche</DialogDescription>
          <button type="button" onClick={() => setOpen("upload")}>
            Hochladen
          </button>
        </DialogContent>
      </Dialog>
      <Dialog open={open === "upload"} onOpenChange={(next) => !next && setOpen("none")}>
        <DialogContent>
          <DialogTitle>Dateien hochladen</DialogTitle>
          <DialogDescription>Wählen Sie Dateien.</DialogDescription>
          <button type="button" onClick={() => setOpen("none")}>
            Abbrechen
          </button>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The search button and the palette's dialog, as the shell has them. */
function Shell() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Suchen…
      </button>
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="Befehle"
        description="Suche"
        closeLabel="Schließen"
        closeHint="Esc"
      >
        <CommandInput placeholder="Suche" />
        <CommandList />
      </CommandDialog>
    </>
  );
}

describe("a dialog opened from a closing dialog", () => {
  test("returns the focus to the control that opened the first one", async () => {
    const user = userEvent.setup();
    render(<Chain />);
    const search = screen.getByRole("button", { name: "Suchen…" });
    search.focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("button", { name: "Hochladen" }));
    const upload = await screen.findByRole("dialog", { name: "Dateien hochladen" });
    expect(upload.contains(document.activeElement)).toBe(true);
    // The first dialog's close took nothing from the second one.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(upload.contains(document.activeElement)).toBe(true);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(search);

    // Nothing is left over: a dialog opened with the focus on <body> returns it nowhere.
    search.blur();
    fireEvent.click(search);
    await screen.findByRole("dialog", { name: "Befehle" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});

describe("CommandDialog", () => {
  test("the palette's dialog returns the focus to the search button on Escape", async () => {
    const user = userEvent.setup();
    render(<Shell />);
    const search = screen.getByRole("button", { name: "Suchen…" });
    search.focus();
    await user.keyboard("{Enter}");
    expect((await screen.findByRole("combobox")).matches(":focus")).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(search);
  });
});
