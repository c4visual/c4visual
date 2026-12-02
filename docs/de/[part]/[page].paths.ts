import { englishOnlyPages } from "../../../apps/docs/.vitepress/structure.ts";

/**
 * One German-frame page per English-only page (ADR-0011: Reference is English):
 * the English text with a note after its title, under `de/<part>/<page>`, so a reader of the German
 * site keeps its menu, sidebar and search. `markdown.ts` resolves the page's links against the
 * English page (`englishSource`).
 */
export default {
  paths: () =>
    englishOnlyPages().map(({ path, text }) => {
      const [part, page] = path.split("/");
      return { params: { part, page, source: path }, content: withNote(text) };
    }),
};

const NOTE = [
  "::: info Nur auf Englisch",
  "Diese Seite gibt es nur auf Englisch. Menü und Suche bleiben deutsch.",
  ":::",
].join("\n");

/** The text with the note after its first heading. */
function withNote(text: string): string {
  const end = text.indexOf("\n", text.indexOf("# "));
  return end === -1
    ? `${text}\n\n${NOTE}\n`
    : `${text.slice(0, end)}\n\n${NOTE}\n${text.slice(end)}`;
}
