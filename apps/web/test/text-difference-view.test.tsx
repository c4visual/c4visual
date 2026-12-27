// The comparison a Key-User approves from (#629), as it is drawn: „Geänderte Stellen“ leaves out what stayed, „Ganzer Text“ shows
// all, and lists and tables stand in the frames of the reading view.
import type { DocumentPicture } from "@c4visual/api-contract";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { DocumentMarkdown } from "../src/features/documents/document-markdown";
import { TextDifference } from "../src/features/documents/text-difference-view";
import { createI18n } from "../src/i18n";

const HASH = "a".repeat(64);
const PICTURES: DocumentPicture[] = [
  {
    hash: HASH,
    state: "stored",
    url: `/api/v1/pictures/${HASH}`,
    type: "image/png",
    width: 640,
    height: 480,
  },
];
const side = (title: string, text: string) => ({ title, text, pictures: PICTURES });

async function show(before: string, after: string) {
  const { container } = render(
    <I18nextProvider i18n={createI18n("de")}>
      <TextDifference before={side("Bisher", before)} after={side("Neu", after)} />
    </I18nextProvider>,
  );
  await screen.findByRole("button", { name: "Ganzer Text" });
  const root = container.querySelector("[data-document-text]") as HTMLElement;
  return {
    root,
    whole: () => userEvent.click(screen.getByRole("button", { name: "Ganzer Text" })),
  };
}
/** The parts of a text, a list or a table, one line each. */
const lines = (parent: Element | null | undefined) =>
  [...(parent?.children ?? [])].map((child) => (child.textContent ?? "").trim());

const paragraphs = (changed: string) =>
  ["# Ablauf", "Eins", "Zwei", "Drei", `Vier ${changed} prüfen`, "Fünf", "Sechs", "Sieben"].join(
    "\n\n",
  );

test("a long text with one change: its neighbours, its heading and gaps; the whole text on demand", async () => {
  const { root, whole } = await show(paragraphs("einmal"), paragraphs("zweimal"));
  const change = "Vier Entfernt: einmalNeu: zweimal prüfen";
  expect(lines(root)).toEqual([
    "Ablauf",
    "… 2 Abschnitte unverändert",
    "Drei",
    change,
    "Fünf",
    "… 2 Abschnitte unverändert",
  ]);
  await whole();
  expect(lines(root)).toEqual([
    "Ablauf",
    "Eins",
    "Zwei",
    "Drei",
    change,
    "Fünf",
    "Sechs",
    "Sieben",
  ]);
});

test("a long list: the numbers stay, also behind a gap and with boxes", async () => {
  const steps = (sixth: string) =>
    ["a", "b", "c", "d", "e", sixth, "g", "h", "i"]
      .map((step, at) => `${at + 4}. [ ] ${step}`)
      .join("\n");
  const { root, whole } = await show(steps("[f](https://a.example) alt"), steps("f neu"));
  const list = root.querySelector("ol");
  const numbers = () => [...(list?.children ?? [])].map((item) => item.getAttribute("value"));
  expect(list?.getAttribute("start")).toBe("4");
  expect(numbers()).toEqual([null, "8", "9", "9", "10", null]);
  expect(lines(list).at(0)).toBe("… 4 Abschnitte unverändert");
  await whole();
  expect(numbers()).toEqual(["4", "5", "6", "7", "8", "9", "9", "10", "11", "12"]);
  for (const item of list?.children ?? []) expect(item.className).not.toContain("list-none");
});

test("a changed tick: the step stands there without it and with it", async () => {
  const { root } = await show("1. [ ] Prüfen\n2. [x] Buchen", "1. [x] Prüfen\n2. [x] Buchen");
  expect(lines(root.querySelector("ol"))).toEqual(["Entfernt: Prüfen", "Neu: Prüfen", "Buchen"]);
  const boxes = within(root).getAllByRole("checkbox") as HTMLInputElement[];
  expect(boxes.map(({ checked }) => checked)).toEqual([false, true, true]);
});

test("a list with another start is gone and new, with its numbers", async () => {
  const { root } = await show("5. Prüfen", "1. Prüfen");
  expect(root.querySelector("del ol")?.getAttribute("start")).toBe("5");
  expect(root.querySelector("ins ol")?.getAttribute("start")).toBe("1");
});

test("a quote is compared inside", async () => {
  const { root } = await show("> Den Leiter rufen und warten.", "> Den Meister rufen und warten.");
  const quote = root.querySelector("blockquote");
  expect(quote?.textContent).toBe("Den Entfernt: LeiterNeu: Meister rufen und warten.");
});

test("a long table: a gap over all columns, a new name in the head, a filler for a short row", async () => {
  const table = (head: string, last: string) =>
    [
      `| Feld | ${head} | Hinweis |`,
      "|---|---|---|",
      ...["a", "b", "c"].map((name) => `| ${name} | 1 | x |`),
      "| kurz |",
      last,
    ].join("\n");
  const { root, whole } = await show(
    table("Wert", "| Werk | 1000 | y |"),
    table("Inhalt", "| Werk | 2000 | y |"),
  );
  const [head, gap, short, changed] = [...root.querySelectorAll("tr")];
  expect(lines(head)).toEqual(["Feld", "Entfernt: WertNeu: Inhalt", "Hinweis"]);
  expect([gap?.textContent, gap?.querySelector("td")?.colSpan]).toEqual([
    "… 3 Zeilen unverändert",
    3,
  ]);
  expect(
    [...(short?.children ?? [])].map((cell) => (cell as HTMLTableCellElement).colSpan),
  ).toEqual([1, 2]);
  expect(lines(changed)).toEqual(["Werk", "Entfernt: 1000Neu: 2000", "y"]);
  await whole();
  expect(root.querySelectorAll("tr")).toHaveLength(6);
});

test("rows of different width: the old one gone, the new one there, both filled up", async () => {
  const { root } = await show(
    "| A | B | C |\n|---|---|---|\n| Werk | 1 |\n| x | y | z |",
    "| A | B | C |\n|---|---|---|\n| Werk | 1 | neu |\n| x | y | z |",
  );
  const rows = [...root.querySelectorAll("tbody tr")];
  expect(rows.map(lines)).toEqual([
    ["Entfernt: Werk", "1", ""],
    ["Neu: Werk", "1", "neu"],
    ["x", "y", "z"],
  ]);
});

test("a picture whose description alone changed is shown once, with both descriptions", async () => {
  const { root } = await show(`![Maske](picture:${HASH})`, `![Knopf](picture:${HASH})`);
  expect(root.querySelectorAll("img")).toHaveLength(1);
  expect(
    within(root).getByText("Beschreibung des Bildes: bisher „Maske“, jetzt „Knopf“"),
  ).toBeDefined();
});

test("a paragraph that was only wrapped otherwise is not shown as changed", async () => {
  render(
    <I18nextProvider i18n={createI18n("de")}>
      <TextDifference
        before={side("Bisher", "Ware sofort\nprüfen.")}
        after={side("Neu", "Ware sofort prüfen.")}
      />
    </I18nextProvider>,
  );
  expect(await screen.findByText("Am Text ändert sich nichts.")).toBeDefined();
});

test("what stayed is drawn as the page draws it", async () => {
  const text = [
    "1. [x] eins\n2. [ ] zwei",
    "- [ ] lose\n\n- [x] Liste\n\n  mit Absatz",
    "3. drei\n4. vier",
    "| A | B |\n|:-:|--:|\n| 1 |\n| 1 | 2 | 3 |",
    "### Titel",
    "> Zitat",
  ].join("\n\n");
  const { root, whole } = await show(`${text}\n\nalt`, `${text}\n\nneu`);
  await whole();
  const page = render(
    <I18nextProvider i18n={createI18n("de")}>
      <DocumentMarkdown text={text} pictures={[]} headingLevel={3} />
    </I18nextProvider>,
  );
  await page.findByText("Zitat");
  const read = page.container.querySelector("[data-document-text]")?.innerHTML ?? "";
  expect(read).toContain("vier");
  expect(root.innerHTML.startsWith(read)).toBe(true);
});
