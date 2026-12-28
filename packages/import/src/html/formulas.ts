import { cleanForeignText } from "@c4visual/markdown";
import {
  attribute,
  type Element,
  elementsBelow,
  isElement,
  isText,
  type Node,
  textBelow,
} from "./dom";
import { isGone } from "./style";

// A formula as the line of text it comes from (TeX), when it says the same as what is seen; else what is seen, on one line.

const MOST = 2000;

/** The text of a formula, without what is not to be seen in it. */
export function formulaOf(element: Element): string {
  const math =
    element.tagName === "math"
      ? element
      : [...elementsBelow(element)].find(({ tagName }) => tagName === "math");
  if (math === undefined) {
    const picture = [...elementsBelow(element)].find(({ tagName }) => tagName === "img");
    const alt = picture === undefined ? undefined : attribute(picture, "alt");
    return oneLine(
      alt === undefined || alt === "" ? textBelow(element, (one) => !isGone(one)) : bare(alt),
    );
  }
  const seen = oneLine(math.childNodes.map(written).join(""));
  const source = [...elementsBelow(math)].find(
    (one) => one.tagName === "annotation" && attribute(one, "encoding") === "application/x-tex",
  );
  for (const text of [
    source === undefined ? undefined : textBelow(source),
    attribute(math, "alttext"),
  ]) {
    const tex = text === undefined ? "" : oneLine(bare(text));
    if (tex !== "" && (seen === "" ? !/\p{L}{4}/u.test(words(tex)) : isSameFormula(tex, seen)))
      return tex;
  }
  return seen;
}

/** Nobody sees the source of a formula: a word in it that is not in the formula was put there for somebody else. */
function isSameFormula(tex: string, seen: string): boolean {
  const all = seen.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return (words(tex).match(/\p{L}{4,}/gu) ?? []).every((word) => all.includes(word.toLowerCase()));
}

const words = (tex: string) => tex.replace(/\\(?:begin|end)\s*\{[^{}]*\}|\\[A-Za-z]+/g, " ");

function bare(text: string): string {
  const tex = text.slice(0, MOST * 2).trim();
  const style = ["{\\displaystyle", "{\\textstyle"].find((start) => tex.startsWith(start));
  return style !== undefined && tex.endsWith("}") ? tex.slice(style.length, -1) : tex;
}

const oneLine = (text: string) =>
  cleanForeignText(cleanForeignText(text).replace(/\s+/g, " ").trim().slice(0, MOST));

/** What MathML shows, so that `10³` does not become `103`. */
function written(node: Node): string {
  if (isText(node)) return node.value;
  if (!isElement(node) || isGone(node) || node.tagName.startsWith("annotation")) return "";
  const parts = node.childNodes
    .filter((one) => isElement(one) || (isText(one) && one.value.trim() !== ""))
    .map(written);
  const [first = "", second = "", third = ""] = parts;
  switch (node.tagName) {
    case "msup":
      return `${first}^(${second})`;
    case "msub":
      return `${first}_(${second})`;
    case "msubsup":
      return `${first}_(${second})^(${third})`;
    case "mfrac":
      return `(${first})/(${second})`;
    case "msqrt":
      return `√(${parts.join("")})`;
    case "mroot":
      return `√[${second}](${first})`;
    default:
      return parts.join("");
  }
}
