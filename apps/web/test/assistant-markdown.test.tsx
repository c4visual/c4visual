// The assistant's Markdown in the interview conversation: a small subset as React elements, never
// markup from the text itself.
import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { AssistantMarkdown, parseBlocks } from "../src/features/interviews/assistant-markdown";

const html = (text: string) => render(<AssistantMarkdown text={text} />).container.innerHTML;
const view = (text: string) => render(<AssistantMarkdown text={text} />).container;

test("bold, italic and inline code become strong, em and code", () => {
  const root = view("Das **ERP** führt *die* Stammdaten, Rolle `role:einkauf.disponent`.");
  expect(root.querySelector("strong")?.textContent).toBe("ERP");
  expect(root.querySelector("em")?.textContent).toBe("die");
  expect(root.querySelector("code")?.textContent).toBe("role:einkauf.disponent");
  expect(root.textContent).toBe("Das ERP führt die Stammdaten, Rolle role:einkauf.disponent.");
});

test("underscores inside identifiers stay literal, around words they emphasise", () => {
  const root = view("Die Rolle einkauf_disponent und _wichtig_ und __sehr__.");
  expect(root.textContent).toBe("Die Rolle einkauf_disponent und wichtig und sehr.");
  expect([...root.querySelectorAll("em")].map((node) => node.textContent)).toEqual(["wichtig"]);
  expect([...root.querySelectorAll("strong")].map((node) => node.textContent)).toEqual(["sehr"]);
});

test("bullet and numbered lists, with the numbering's start", () => {
  const root = view("Offen sind:\n- Angebot\n- **Auftrag**\n\n3. Prüfen\n4. Freigeben");
  const bullets = root.querySelector("ul");
  expect([...(bullets?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual([
    "Angebot",
    "Auftrag",
  ]);
  expect(bullets?.querySelector("strong")?.textContent).toBe("Auftrag");
  const numbered = root.querySelector("ol");
  expect(numbered?.getAttribute("start")).toBe("3");
  expect(numbered?.querySelectorAll("li")).toHaveLength(2);
  expect(root.querySelector("p")?.textContent).toBe("Offen sind:");
});

test("paragraphs split at blank lines, single line breaks stay breaks", () => {
  const root = view("Erste Zeile\nzweite Zeile\n\nNeuer Absatz");
  const paragraphs = root.querySelectorAll("p");
  expect(paragraphs).toHaveLength(2);
  expect(paragraphs[0]?.querySelectorAll("br")).toHaveLength(1);
  expect(paragraphs[1]?.textContent).toBe("Neuer Absatz");
});

test("headings read as bold paragraphs, not as page headings", () => {
  const root = view("## Zusammenfassung\nText");
  expect(root.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull();
  expect(root.querySelector("p > strong")?.textContent).toBe("Zusammenfassung");
});

test("a fenced block stays literal code", () => {
  const root = view("```\n**nicht fett**\n<b>x</b>\n```");
  expect(root.querySelector("pre code")?.textContent).toBe("**nicht fett**\n<b>x</b>");
  expect(root.querySelector("strong, b")).toBeNull();
});

test("a link shows its label and its http(s) address as text, never as an anchor", () => {
  const root = view("Siehe [Handbuch](https://example.com/handbuch) und [Trick](javascript:void).");
  expect(root.querySelector("a")).toBeNull();
  expect(root.textContent).toContain("Handbuch (https://example.com/handbuch)");
  expect(root.textContent).not.toContain("javascript:");
});

test("HTML, scripts, images and event handlers in the text are shown as text", () => {
  const text =
    '<script>window.hacked = true</script><img src=x onerror="alert(1)"> **<b>fett</b>** ![bild](https://example.com/x.png) <a href="https://evil.example">klick</a>';
  const root = view(text);
  expect(root.querySelector("script, img, a, b, iframe, style")).toBeNull();
  expect(root.textContent).toContain("<script>window.hacked = true</script>");
  expect(root.textContent).toContain('<img src=x onerror="alert(1)">');
  expect(root.querySelector("strong")?.textContent).toBe("<b>fett</b>");
  expect((window as { hacked?: boolean }).hacked).toBeUndefined();
  expect(html(text)).not.toMatch(/<(script|img|a)\b/);
});

test("unclosed markers stay literal", () => {
  expect(view("2 * 3 = 6 und **offen und `code").textContent).toBe(
    "2 * 3 = 6 und **offen und `code",
  );
});

test("a heading's closing hashes go only after a space, the text in between stays", () => {
  const heading = (line: string) => {
    const [block] = parseBlocks(line);
    return block?.kind === "heading" ? block.text : null;
  };
  expect(heading("## Zusammenfassung ##")).toBe("Zusammenfassung");
  expect(heading("### Offene Punkte   #  ")).toBe("Offene Punkte");
  expect(heading("## Sprache C#")).toBe("Sprache C#");
  expect(heading("# ###")).toBe("");
  expect(heading("#Kein Titel")).toBeNull();
  expect(heading("####### Zu tief")).toBeNull();
});

test("a heading line with a long run of spaces parses in one pass", () => {
  // Linear work: a backtracking match would take minutes on this line.
  const line = `# A${" ".repeat(10_000)}B`;
  expect(parseBlocks(line)).toEqual([{ kind: "heading", text: `A${" ".repeat(10_000)}B` }]);
  expect(parseBlocks(`${line}${" ".repeat(10_000)}#`)).toEqual([
    { kind: "heading", text: `A${" ".repeat(10_000)}B` },
  ]);
});

test("many unclosed emphasis markers stay literal text", () => {
  // Each search for a closing marker is shared with the openings before it: linear, not quadratic.
  for (const text of ["*a ".repeat(20_000), "__a ".repeat(20_000)]) {
    const root = view(text);
    expect(root.textContent).toBe(text);
    expect(root.querySelector("em, strong")).toBeNull();
  }
});
