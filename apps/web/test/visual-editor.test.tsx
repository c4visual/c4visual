// The toolbar, the dialogs and pasting of the visual editor (#568) in the component itself: that each button is wired to
// its command and works on the selection, and what a clipboard with files becomes. What the commands do to a document is
// `document-commands.test.ts`; what is left of foreign HTML `document-paste.test.ts`.
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { shown } from "./settle";
import { clipboard, openEditor, pictureFile } from "./visual-editor-fixtures";
import { withoutLayout } from "./write-document-fixtures";

let restore: () => void;
beforeAll(() => {
  restore = withoutLayout();
});
afterAll(() => restore());

describe("the toolbar", () => {
  test("bold makes the selected words bold, shows it, and takes it back", async () => {
    const { user, select, tool, text } = openEditor("Menge genau prüfen\n");
    select("genau");
    expect(tool("Fett").getAttribute("aria-pressed")).toBe("false");
    await user.click(tool("Fett"));
    expect(text()).toBe("Menge **genau** prüfen\n");
    expect(tool("Fett").getAttribute("aria-pressed")).toBe("true");
    expect(tool("Kursiv").getAttribute("aria-pressed")).toBe("false");
    await user.click(tool("Fett"));
    expect(text()).toBe("Menge genau prüfen\n");
  });

  test.each([
    ["Kursiv", "*eins*\n"],
    ["Nummerierte Liste", "1. eins\n"],
    ["Aufzählung", "- eins\n"],
    ["Liste zum Abhaken", "- [ ] eins\n"],
    ["Hinweis", "> eins\n"],
    ["Code oder Meldung", "```\neins\n```\n"],
  ])("%s, and „Rückgängig“ and „Wiederholen“", async (name, written) => {
    const { user, select, tool, text } = openEditor("eins\n");
    select("eins");
    expect(tool("Rückgängig").disabled).toBe(true);
    await user.click(tool(name));
    expect(text()).toBe(written);
    await user.click(tool("Rückgängig"));
    expect(text()).toBe("eins\n");
    await user.click(tool("Wiederholen"));
    expect(text()).toBe(written);
  });

  test("the kind of the line becomes a heading", async () => {
    const { user, select, text } = openEditor("eins\n\nzwei\n");
    select("zwei");
    const line = screen.getByRole<HTMLSelectElement>("combobox", { name: "Art der Zeile" });
    await user.selectOptions(line, "Überschrift 2");
    expect(text()).toBe("eins\n\n## zwei\n");
    expect(line.value).toBe("2");
  });

  test("a box of a task list is ticked in the text", async () => {
    const { user, text } = openEditor("- [ ] eins\n- [ ] zwei\n");
    await user.click(screen.getAllByRole("checkbox")[1] as HTMLElement);
    expect(text()).toBe("- [ ] eins\n- [x] zwei\n");
  });

  test("a disabled editor offers nothing", () => {
    openEditor("eins\n", { disabled: true });
    const bar = within(screen.getByRole("toolbar", { name: "Text gestalten" }));
    for (const button of bar.getAllByRole<HTMLButtonElement>("button"))
      expect(button.disabled, button.title).toBe(true);
  });
});

describe("a table", () => {
  test("is put in by its button, which then opens what can be done with it", async () => {
    const { user, select, tool, text } = openEditor("Vorher\n");
    select("Vorher");
    await user.click(tool("Tabelle einfügen"));
    expect(text()).toBe("Vorher\n\n|  |  |\n| --- | --- |\n|  |  |\n|  |  |\n");
    expect(screen.queryByRole("button", { name: "Tabelle einfügen" })).toBeNull();
    expect(tool("Tabelle bearbeiten").disabled).toBe(false);
  });

  const TABLE = "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n";
  test.each([
    ["Zeile darüber", "| A | B |\n| --- | --- |\n|  |  |\n| 1 | 2 |\n| 3 | 4 |\n"],
    ["Zeile darunter", "| A | B |\n| --- | --- |\n| 1 | 2 |\n|  |  |\n| 3 | 4 |\n"],
    ["Spalte rechts", "| A |  | B |\n| --- | --- | --- |\n| 1 |  | 2 |\n| 3 |  | 4 |\n"],
    ["Zeile löschen", "| A | B |\n| --- | --- |\n| 3 | 4 |\n"],
    ["Spalte löschen", "| B |\n| --- |\n| 2 |\n| 4 |\n"],
    ["Tabelle löschen", ""],
  ])("„%s“ works at the cell of the cursor", async (name, written) => {
    const { user, select, tool, text } = openEditor(TABLE);
    select("1");
    tool("Tabelle bearbeiten").focus();
    await user.keyboard("{Enter}");
    const menu = await shown(() => screen.queryByRole("menu"));
    within(menu).getByRole("menuitem", { name }).focus();
    await user.keyboard("{Enter}");
    expect(text()).toBe(written);
  });
});

describe("a link", () => {
  const dialog = () => within(screen.getByRole("dialog", { name: "Link" }));
  const address = () => dialog().getByRole<HTMLInputElement>("textbox", { name: "Adresse" });

  test("of the selected words: only an address that leads somewhere is taken", async () => {
    const { user, select, tool, text } = openEditor("Siehe Handbuch dort\n");
    select("Handbuch");
    await user.click(tool("Link"));
    // The selected words are its text.
    expect(dialog().queryByRole("textbox", { name: "Text des Links" })).toBeNull();
    await user.click(address());
    await user.paste("javascript:alert(1)");
    await user.click(dialog().getByRole("button", { name: "Übernehmen" }));
    expect(dialog().getByText(/^Geben Sie eine Adresse ein/)).toBeDefined();
    expect(text()).toBe("Siehe Handbuch dort\n");
    await user.clear(address());
    await user.paste("www.a.example/handbuch");
    await user.click(dialog().getByRole("button", { name: "Übernehmen" }));
    expect(text()).toBe("Siehe [Handbuch](https://www.a.example/handbuch) dort\n");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("without a selection it asks for its words", async () => {
    const { user, cursorBehind, tool, text } = openEditor("Siehe \n\nEnde\n");
    cursorBehind("Ende");
    await user.click(tool("Link"));
    await user.click(address());
    await user.paste("it@a.example");
    await user.click(dialog().getByRole("textbox", { name: "Text des Links" }));
    await user.paste("Mail an die IT");
    await user.click(dialog().getByRole("button", { name: "Übernehmen" }));
    expect(text()).toBe("Siehe\n\nEnde[Mail an die IT](mailto:it@a.example)\n");
  });

  test("that is there shows its address, and goes with its words staying", async () => {
    const { user, cursorBehind, tool, text } = openEditor(
      "Siehe [Handbuch](https://a.example/h) dort\n",
    );
    cursorBehind("Hand");
    expect(tool("Link").getAttribute("aria-pressed")).toBe("true");
    await user.click(tool("Link"));
    expect(address().value).toBe("https://a.example/h");
    await user.click(dialog().getByRole("button", { name: "Link entfernen" }));
    expect(text()).toBe("Siehe Handbuch dort\n");
  });
});

describe("a clipboard with files", () => {
  const pictures = () => screen.queryByRole("dialog", { name: "Bild einfügen" });

  test.each([
    ["without text/html, as a screenshot tool leaves it", {}],
    [
      "with text/html that only names the picture, as a browser copies one",
      { "text/html": '<meta charset="utf-8"><img src="https://a.example/x.png" alt="x">' },
    ],
  ])("%s: the picture is asked about", async (_name, data) => {
    const { editor, cursorBehind, text } = openEditor("eins\n");
    cursorBehind("eins");
    fireEvent.paste(editor(), clipboard(data, [pictureFile("a.png")]));
    expect(pictures()).not.toBeNull();
    expect(text()).toBe("eins\n");
  });

  test("with words beside the picture, as Word and Excel leave it: the words are meant", () => {
    const { editor, cursorBehind, text } = openEditor("eins\n");
    cursorBehind("eins");
    const html = "<p class=MsoNormal>, <b>zwei</b></p>";
    fireEvent.paste(
      editor(),
      clipboard({ "text/html": html, "text/plain": ", zwei" }, [pictureFile("a.png")]),
    );
    expect(pictures()).toBeNull();
    expect(text()).toBe("eins, **zwei**\n");
  });

  test("two paragraphs pasted into a cell stay in this cell", () => {
    const { editor, cursorBehind, text } = openEditor("| A | B |\n| --- | --- |\n| 1 | 2 |\n");
    cursorBehind("1");
    fireEvent.paste(
      editor(),
      clipboard({ "text/html": "<p>, eins</p><p>und <b>zwei</b></p>", "text/plain": "x" }),
    );
    expect(text()).toBe("| A | B |\n| --- | --- |\n| 1, eins und **zwei** | 2 |\n");
  });
});
