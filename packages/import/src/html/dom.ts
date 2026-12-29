import type { DefaultTreeAdapterTypes } from "parse5";

// The parser's tree, and ways through it that do not run out of stack: a page may nest as deep as it is long.

export type Node = DefaultTreeAdapterTypes.ChildNode;
export type Element = DefaultTreeAdapterTypes.Element;
export type Parent = DefaultTreeAdapterTypes.ParentNode;
export type Text = DefaultTreeAdapterTypes.TextNode;

export const isElement = (node: Node): node is Element => "tagName" in node;
export const isText = (node: Node): node is Text => node.nodeName === "#text";

export const attribute = (element: Element, name: string): string | undefined =>
  element.attrs.find((one) => one.name === name)?.value;

export const hasClass = (element: Element, names: ReadonlySet<string>): boolean => {
  const text = attribute(element, "class") ?? "";
  return text !== "" && text.split(/\s+/).some((name) => names.has(name));
};

export const relOf = (element: Element): ReadonlySet<string> =>
  new Set((attribute(element, "rel") ?? "").toLowerCase().split(/\s+/));

const all = () => true;

/** Every element below `from`, as it stands in the page; nothing in one that `enter` refuses. */
export function* elementsBelow(
  from: Parent,
  enter: (element: Element) => boolean = all,
): Generator<Element> {
  const open: Node[] = [...from.childNodes].reverse();
  for (let node = open.pop(); node !== undefined; node = open.pop()) {
    if (!isElement(node) || !enter(node)) continue;
    yield node;
    for (let at = node.childNodes.length - 1; at >= 0; at--) open.push(node.childNodes[at] as Node);
  }
}

/** The first of `from` and what is below it that `is` right, and no element inside one that is: so their contents never overlap. */
export function outermost(
  from: Parent,
  is: (element: Element) => boolean,
  enter: (element: Element) => boolean = all,
): Element[] {
  const found: Element[] = [];
  const mine = new Set<unknown>();
  for (const element of elementsBelow(from, (one) => !mine.has(one.parentNode) && enter(one))) {
    if (!is(element)) continue;
    found.push(element);
    mine.add(element);
  }
  return found;
}

/** The text below `from` as it is written, without what `enter` refuses. */
export function textBelow(from: Parent, enter: (element: Element) => boolean = all): string {
  return textNodesBelow(from, enter)
    .map(({ value }) => value)
    .join("");
}

export const textNodesBelow = (from: Parent, enter: (element: Element) => boolean): Text[] => [
  ...textsBelow(from, enter),
];

export function hasTextBelow(from: Parent, enter: (element: Element) => boolean = all): boolean {
  for (const { value } of textsBelow(from, enter)) if (/\S/.test(value)) return true;
  return false;
}

function* textsBelow(from: Parent, enter: (element: Element) => boolean): Generator<Text> {
  const open: Node[] = [...from.childNodes].reverse();
  for (let node = open.pop(); node !== undefined; node = open.pop()) {
    if (isText(node)) yield node;
    else if (isElement(node) && enter(node))
      for (let at = node.childNodes.length - 1; at >= 0; at--)
        open.push(node.childNodes[at] as Node);
  }
}
