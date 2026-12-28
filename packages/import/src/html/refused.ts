/** `nesting`: deeper than any browser shows; `parts`: more than a page can draw; `size`: too much text; `subset`: not to be written as Markdown. */
export type HtmlRefusal = "nesting" | "parts" | "size" | "subset";

/** Nothing of the page is read. */
export class HtmlRefused extends Error {
  readonly code: HtmlRefusal;
  constructor(code: HtmlRefusal) {
    super(code);
    this.name = "HtmlRefused";
    this.code = code;
  }
}
