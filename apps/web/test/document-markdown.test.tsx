// The text of a document as a page shows it (ADR-0049 §5, #559): elements for the closed subset, pictures by the
// address the server gave, and everything else as the text it is.
import type { DocumentPicture } from "@c4visual/api-contract";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { DocumentMarkdown } from "../src/features/documents/document-markdown";
import { createI18n } from "../src/i18n";

const [STORED, REMOVED, MISSING] = ["a", "b", "c"].map((digit) => digit.repeat(64)) as [
  string,
  string,
  string,
];
const PICTURES: DocumentPicture[] = [
  {
    hash: STORED,
    state: "stored",
    url: `/api/v1/pictures/${STORED}`,
    type: "image/png",
    width: 640,
    height: 480,
  },
  { hash: REMOVED, state: "removed" },
];

async function show(text: string) {
  const { container } = render(
    <I18nextProvider i18n={createI18n("de")}>
      <DocumentMarkdown text={text} pictures={PICTURES} />
    </I18nextProvider>,
  );
  await screen.findByText((_, element) => element?.hasAttribute("data-document-text") === true);
  return container.querySelector("[data-document-text]") as HTMLElement;
}

test("headings start below the page's own, lists, tables and tasks are real ones", async () => {
  const root = await show(
    "# Eins\n\n###### Sechs\n\n3. Schritt\n4. Schritt\n\n- [x] fertig\n- [ ] offen\n\n| A | B |\n|---|--:|\n| 1 | 2 |",
  );
  expect(within(root).getByRole("heading", { level: 2, name: "Eins" })).toBeDefined();
  expect(within(root).getByRole("heading", { level: 6, name: "Sechs" })).toBeDefined();
  expect(root.querySelector("ol")?.getAttribute("start")).toBe("3");
  const boxes = within(root).getAllByRole("checkbox") as HTMLInputElement[];
  expect(boxes.map(({ checked, disabled }) => [checked, disabled])).toEqual([
    [true, true],
    [false, true],
  ]);
  expect(within(root).getAllByRole("columnheader")).toHaveLength(2);
  expect(within(root).getByRole("cell", { name: "2" }).className).toContain("text-right");
});

test("a link opens a new tab without a referrer and shows where it leads", async () => {
  const root = await show(
    "[Anleitung](https://example.com/a), [IT](mailto:it@example.com), [böse](javascript:alert(1))",
  );
  const [web, mail, ...others] = within(root).getAllByRole("link");
  expect(others).toEqual([]);
  expect(web?.getAttribute("href")).toBe("https://example.com/a");
  expect(web?.getAttribute("title")).toBe("https://example.com/a");
  expect(web?.getAttribute("target")).toBe("_blank");
  expect(web?.getAttribute("rel")).toBe("noopener noreferrer");
  expect(mail?.getAttribute("href")).toBe("mailto:it@example.com");
  expect(root.textContent).toContain("[böse](javascript:alert(1))");
});

test("HTML is text", async () => {
  const root = await show("<img src=x onerror=alert(1)> <b>fett</b>\n\n<script>alert(1)</script>");
  expect(root.querySelector("img, b, script")).toBeNull();
  expect(root.textContent).toContain("<img src=x onerror=alert(1)> <b>fett</b>");
  expect(root.textContent).toContain("<script>alert(1)</script>");
});

test("a picture comes from the store and enlarges, also by keyboard; Escape brings back the focus", async () => {
  const user = userEvent.setup();
  const root = await show(`![Maske „Bestellung“](picture:${STORED.toUpperCase()})`);
  const picture = within(root).getByRole("img", { name: "Maske „Bestellung“" });
  expect(picture.getAttribute("src")).toBe(`/api/v1/pictures/${STORED}`);
  expect(picture.getAttribute("width")).toBe("640");
  const enlarge = within(root).getByRole("button", {
    name: "Bild vergrößern: Maske „Bestellung“",
  });
  enlarge.focus();
  await user.keyboard("{Enter}");
  const dialog = await screen.findByRole("dialog", { name: "Bild" });
  expect(within(dialog).getByRole("img", { name: "Maske „Bestellung“" })).toBeDefined();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(enlarge);
});

test("a picture that is gone, or that the server did not list, says so with its description", async () => {
  const root = await show(
    `![Maske](picture:${REMOVED})\n\n![Schild](picture:${MISSING})\n\n![Bild](https://example.com/a.png)`,
  );
  expect(root.querySelector("img")).toBeNull();
  expect(root.textContent).toContain("Bild entfernt: Maske");
  expect(root.textContent).toContain("Bild fehlt: Schild");
  expect(root.textContent).toContain("![Bild](https://example.com/a.png)");
});

test("numbered tasks keep their numbers, short rows of a table are filled with one cell", async () => {
  const root = await show("3. [ ] Drei\n4. [x] Vier\n\n| A | B | C |\n|---|---|---|\n| 1 |");
  for (const item of root.querySelectorAll("ol > li")) expect(item.className).toBe("");
  const cells = [...root.querySelectorAll("tbody td")] as HTMLTableCellElement[];
  expect(cells.map(({ colSpan }) => colSpan)).toEqual([1, 2]);
  const more = await show("| A | B |\n|---|---|\n| 1 | 2 | 3 wichtig |");
  expect(within(more).getByRole("cell", { name: "3 wichtig" })).toBeDefined();
});

test("a link without a label shows its address, a picture in one is named", async () => {
  const root = await show(
    `[](https://example.com/leer) [![](picture:${STORED})](https://example.com/bild)`,
  );
  const names = within(root)
    .getAllByRole("link")
    .map((link) => link.textContent);
  expect(names[0]).toContain("https://example.com/leer");
  expect(within(root).getByRole("link", { name: /Bild ohne Beschreibung/ })).toBeDefined();
  expect(within(root).queryByRole("button")).toBeNull();
});
