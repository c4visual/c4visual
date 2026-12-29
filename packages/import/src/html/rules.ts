import type { KnowledgeLost } from "@c4visual/api-contract";
import { attribute, type Element, hasClass, isElement, isText } from "./dom";

// Which elements are what (#661, #662). An element named nowhere here gives its text and nothing else.

export type HtmlLostCode = KnowledgeLost["code"];

const list = (names: string) => new Set(names.split(" "));

/** Content that is no text of the page: programs, styles, what a person fills in, menus. */
const DROPPED = list(
  "head script style template noscript select textarea datalist option optgroup progress meter nav search",
);
const DROPPED_ROLES = list(
  "navigation banner contentinfo search dialog alertdialog menu menubar toolbar",
);
/** What wikis and documentation sites add to a text: links to edit it, its contents, boxes that lead elsewhere, numbers beside code. */
const DROPPED_CLASSES = list(
  "mw-editsection mw-jump-link mw-empty-elt mw-indicators toc navbox printfooter catlinks linenos linenodiv lineno line-numbers-rows",
);
const DROPPED_IDS = list("toc dw__toc catlinks");

export const EMBEDDED: ReadonlyMap<string, HtmlLostCode> = new Map([
  ["svg", "drawing"],
  ["canvas", "drawing"],
  ["map", "link"],
  ...["iframe", "object", "embed", "audio", "video", "applet", "frame"].map(
    (name) => [name, "embedded-file"] as const,
  ),
]);

/** Elements that begin a line of their own. Every other one is part of the line it stands in. */
export const BLOCKS = list(
  "address article aside blockquote body caption center dd details dialog dir div dl dt fieldset figcaption figure footer form frameset h1 h2 h3 h4 h5 h6 header hgroup hr html legend li listing main menu ol p plaintext pre section summary table tbody td tfoot th thead tr ul xmp",
);
export const BOLD = list("b strong dt summary");
export const ITALIC = list("i em");
export const CODE = list("code kbd samp tt");
export const PREFORMATTED = list("pre listing xmp plaintext");
export const LISTS = list("ul ol menu dir");
export const STRUCK = list("del s strike");

/** The part of the page that is its text, as well-known programs mark it. */
const TEXT_CLASSES = list("mw-parser-output wiki-content theme-doc-markdown dw-content");
const TEXT_IDS = list("dokuwiki__content");

/** A formula that stands in the page twice, for the eye and for programs. */
const FORMULAS = list("mwe-math-element katex");

const idIn = (element: Element, names: ReadonlySet<string>) =>
  names.has(attribute(element, "id") ?? "");

export const isMarkedText = (element: Element) =>
  hasClass(element, TEXT_CLASSES) || idIn(element, TEXT_IDS);

export const isFormula = (element: Element) =>
  element.tagName === "math" || hasClass(element, FORMULAS);

/** A program, a style, a menu: never text, and nothing that somebody hides either. */
export const isDropped = (element: Element) =>
  DROPPED.has(element.tagName) ||
  DROPPED_ROLES.has(attribute(element, "role") ?? "") ||
  hasClass(element, DROPPED_CLASSES) ||
  (hasClass(element, GUTTERS) && isNumbers(element)) ||
  idIn(element, DROPPED_IDS);

/** The margin beside a code, and also the space between two columns of a page, which may hold anything. */
const GUTTERS = list("gutter");
/** Each element is asked several times, and one may stand in the other. */
const numbers = new WeakMap<Element, boolean>();
function isNumbers(element: Element): boolean {
  const known = numbers.get(element);
  if (known !== undefined) return known;
  const isIt = element.childNodes.every((node) =>
    isText(node) ? /^[\s\d]*$/.test(node.value) : !isElement(node) || isNumbers(node),
  );
  numbers.set(element, isIt);
  return isIt;
}

/** The label of a tab is a text of the page, however it is made. */
export const isTab = (element: Element) => attribute(element, "role") === "tab";

/** The head, foot or margin of the page itself, when it does not stand in a text; a margin that is a note stays. */
export const isFrame = (element: Element) =>
  element.tagName === "header" ||
  element.tagName === "footer" ||
  (element.tagName === "aside" &&
    !/note|admonition|warn|tip|hint|info|callout|caution|danger/i.test(
      attribute(element, "class") ?? "",
    ));

const isSmall = (element: Element, most: number) =>
  ["width", "height"].some((name) => {
    const size = /^\s*(\d{1,4})(?:px)?\s*$/.exec(attribute(element, name) ?? "")?.[1];
    return size !== undefined && Number(size) <= most;
  });

/** A picture nobody looks at: it counts readers or keeps a space open. */
export const isPixel = (element: Element) => isSmall(element, 2);

/** A sign beside a text, no drawing anybody misses. One that says it is large is a drawing, also when it is hidden from those who listen. */
export const isIcon = (element: Element) =>
  element.tagName === "svg" &&
  (isSmall(element, 48) || (attribute(element, "aria-hidden") === "true" && !isLarge(element)));

const isLarge = (element: Element) =>
  ["width", "height"].every(
    (name) =>
      Number(/^\s*(\d{1,5})(?:\.\d+)?(?:px)?\s*$/.exec(attribute(element, name) ?? "")?.[1]) > 48,
  );
