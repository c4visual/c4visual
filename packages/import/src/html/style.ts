import { attribute, type Element } from "./dom";

// What an element says of itself about being seen: by `hidden` and by its own style. What a style sheet hides or paints over is not known here.

/** What the elements below take over, until one of them says otherwise. */
export interface Inherited {
  /** `visibility`; it holds for pictures as well. */
  readonly isVisible: boolean;
  /** The letters: too small, without colour, or moved off the page. A picture among them is seen all the same. */
  readonly isTiny: boolean;
  readonly isClear: boolean;
  readonly isAway: boolean;
}

export const SEEN: Inherited = { isVisible: true, isTiny: false, isClear: false, isAway: false };

export const showsText = (look: Inherited) =>
  look.isVisible && !look.isTiny && !look.isClear && !look.isAway;

interface OwnStyle {
  /** Neither this element nor anything in it is seen. */
  readonly isGone: boolean;
  /** Gone, and its place too: a cell of a table that is gone in another way leaves an empty one behind. */
  readonly isRemoved: boolean;
  readonly isStruck: boolean;
  /** By its own `display` it stands on a line of its own, whatever element it is. */
  readonly isLine: boolean;
  /** Its children stand beside each other as boxes, with or without a space between them in the page. */
  readonly isRow: boolean;
  /** It is a box of its own in the line. */
  readonly isBox: boolean;
  readonly inherited: Partial<Inherited>;
}

/** So far to the left or above, in pixels, and something is off the page; to the right it has to be farther. */
const AWAY = -500;
const FAR = 3000;
/** Less than this cannot be read. */
const TINY = 2;
const FAINT = 0.05;

/** Each element is asked several times, and a style may be long. */
const known = new WeakMap<Element, OwnStyle>();

export function styleOf(element: Element): OwnStyle {
  const found = known.get(element);
  if (found !== undefined) return found;
  const own = read(element);
  known.set(element, own);
  return own;
}

export const isGone = (element: Element) => styleOf(element).isGone;

export const below = (look: Inherited, element: Element): Inherited => {
  const { inherited } = styleOf(element);
  return { ...look, ...inherited };
};

function read(element: Element): OwnStyle {
  const text = attribute(element, "style");
  const style = text === undefined || text === "" ? NONE : declarations(text);
  const display = style.get("display");
  const hidden = attribute(element, "hidden");
  // `until-found`: folded, a reader can open it. An own `display` wins over the attribute, as in a browser.
  const isHidden =
    hidden !== undefined && hidden.trim().toLowerCase() !== "until-found" && display === undefined;
  const isClosed = element.tagName === "dialog" && attribute(element, "open") === undefined;
  if (isHidden || (isClosed && display === undefined)) return GONE;
  if (style.size === 0) return PLAIN;
  return {
    isGone: display === "none" || isOffThePage(style, /^t[dh]$/.test(element.tagName)),
    isRemoved: display === "none",
    isLine: /^(?:block|flex|grid|table|table-row|list-item|flow-root)\b/.test(display ?? ""),
    isRow: /^(?:inline-|block |inline )?(?:flex|grid)$/.test(display ?? ""),
    isStruck: /\bline-through\b/.test(
      `${style.get("text-decoration") ?? ""} ${style.get("text-decoration-line") ?? ""}`,
    ),
    isBox:
      /^(?:inline-(?:block|table|flex|grid)|table-cell)$/.test(display ?? "") ||
      /^(?:left|right|inline-(?:start|end))$/.test(style.get("float") ?? ""),
    inherited: inheritedOf(style),
  };
}

type Style = ReadonlyMap<string, string>;
const NONE: Style = new Map();
const PLAIN: OwnStyle = {
  ...{ isGone: false, isRemoved: false, isStruck: false, isLine: false, isRow: false },
  isBox: false,
  inherited: {},
};
const GONE: OwnStyle = { ...PLAIN, isGone: true, isRemoved: true };

function inheritedOf(style: Style): Partial<Inherited> {
  const own: { -readonly [Name in keyof Inherited]?: Inherited[Name] } = {};
  const visibility = style.get("visibility");
  if (visibility !== undefined && !COPIED.has(visibility)) own.isVisible = visibility === "visible";

  const size = style.get("font-size");
  const pixels = lengthOf(size);
  if (pixels !== undefined) {
    if (pixels < TINY) own.isTiny = true;
    // A part of nothing is nothing.
    else if (!/(?:em|%|ex|ch)$/.test(size ?? "") || /rem$/.test(size ?? "")) own.isTiny = false;
  } else if (/^(?:x*-?(?:small|large)|medium|math)$/.test(size ?? "")) own.isTiny = false;

  const indent = lengthOf(style.get("text-indent"));
  if (indent !== undefined) own.isAway = isFar(indent);

  const color = colorOf(style.get("-webkit-text-fill-color") ?? style.get("color"));
  const paper = colorOf(style.get("background-color") ?? style.get("background"));
  const clip = style.get("background-clip") ?? style.get("-webkit-background-clip");
  // Letters cut out of a picture or a gradient have no colour of their own.
  if (clip === "text") own.isClear = false;
  else if (color !== undefined)
    own.isClear = color.alpha <= FAINT || (paper !== undefined && isSame(color, paper));
  else if (paper !== undefined && paper.alpha > FAINT && style.has("color") === false)
    own.isClear = false;
  return own;
}

const isFar = (pixels: number) => pixels < AWAY || pixels >= FAR;

function isOffThePage(style: Style, isCell: boolean): boolean {
  const pixels = (name: string) => lengthOf(style.get(name));
  if (style.get("content-visibility") === "hidden") return true;
  if ((partOf(style.get("opacity")) ?? 1) <= FAINT) return true;
  if ((partOf(inside(style.get("filter"), "opacity")) ?? 1) <= FAINT) return true;
  const transform = style.get("transform");
  for (const text of [
    style.get("zoom"),
    ...split(style.get("scale"), " "),
    ...["scale", "scalex", "scaley"].flatMap((name) => split(inside(transform, name), ",")),
  ])
    if ((partOf(text) ?? 1) === 0) return true;
  // A percentage is of its own size: that centres things as often as it hides them.
  for (const text of [
    ...split(style.get("translate"), " "),
    ...["translate", "translatex", "translatey", "translate3d"].flatMap((name) =>
      split(inside(transform, name), ","),
    ),
  ])
    if (!text.endsWith("%") && isFar(lengthOf(text) ?? 0)) return true;
  const position = style.get("position");
  if (position !== undefined && position !== "static") {
    const [top = 0, right = top, bottom = top, left = right] = split(style.get("inset"), " ").map(
      (text) => lengthOf(text) ?? 0,
    );
    if (isFar(pixels("left") ?? left) || isFar(pixels("right") ?? right)) return true;
    // Down is where one scrolls, but for what stays in its place on the screen.
    const [down, up] = [pixels("top") ?? top, pixels("bottom") ?? bottom];
    if (down < AWAY || up >= FAR || (position === "fixed" && (down >= FAR || up < AWAY)))
      return true;
  }
  const [marginTop, , , marginLeft] = sides(style, "margin");
  const [paddingTop, , , paddingLeft] = sides(style, "padding");
  if ((marginTop ?? 0) + (paddingTop ?? 0) < AWAY || (marginLeft ?? 0) + (paddingLeft ?? 0) < AWAY)
    return true;
  if (isCutAway(style)) return true;
  const overflow = `${style.get("overflow") ?? ""} ${style.get("overflow-x") ?? ""} ${style.get("overflow-y") ?? ""}`;
  // A cell is as wide and high as its text, whatever it says.
  if (isCell || !/\b(?:hidden|clip)\b/.test(overflow)) return false;
  return ["width", "height"].some((name) => {
    const least = pixels(`min-${name}`) ?? (style.has(`min-${name}`) ? 100 : 0);
    const most = Math.min(pixels(name) ?? 100, pixels(`max-${name}`) ?? 100);
    return Math.max(least, most) <= 1;
  });
}

/** `clip` and `clip-path` that leave nothing, as the usual way to speak to those who listen only. */
function isCutAway(style: Style): boolean {
  const [top, right, bottom, left] = split(inside(style.get("clip"), "rect"), /[\s,]+/).map(
    lengthOf,
  );
  if (top !== undefined && bottom !== undefined && bottom - top <= 1) return true;
  if (left !== undefined && right !== undefined && right - left <= 1) return true;
  const path = style.get("clip-path");
  const [edge] = split(inside(path, "inset"), " ");
  if (edge?.endsWith("%") && Number.parseFloat(edge) >= 50) return true;
  if ((lengthOf(split(inside(path, "circle"), " ")[0]) ?? 9) <= 1) return true;
  const corners = split(inside(path, "polygon"), ",").map((corner) => corner.trim());
  return corners.length > 0 && corners.every((corner) => corner === corners[0]);
}

/** Top, right, bottom and left of `margin` or `padding`, by the short form and the long ones. */
function sides(style: Style, name: string): (number | undefined)[] {
  const short = split(style.get(name), " ").map(lengthOf);
  const [top, right = top, bottom = top, left = right] = short;
  return [top, right, bottom, left].map(
    (value, at) =>
      lengthOf(style.get(`${name}-${["top", "right", "bottom", "left"][at]}`)) ?? value,
  );
}

// ---------------------------------------------------------------------------------------------------------- values

/** Values that say to take what stands around. */
const COPIED = new Set(["inherit", "unset", "revert", "revert-layer"]);
const PIXELS: Readonly<Record<string, number>> = {
  ...{ px: 1, pt: 4 / 3, pc: 16, cm: 37.8, mm: 3.78, q: 0.945, in: 96 },
  // Of a page of the usual size; only whether something is nothing or far away matters.
  ...{ em: 16, rem: 16, ex: 8, ch: 8, vw: 12, vh: 8, vmin: 8, vmax: 12, "%": 10 },
};
const NUMBER = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d{1,3})?)([a-z%]*)$/;

/** A length in pixels, about; `undefined` when it is none or not known here. */
function lengthOf(text: string | undefined): number | undefined {
  if (text === undefined || text.length > 60) return undefined;
  const [, number, unit = ""] =
    NUMBER.exec(/^calc\(([^()]*)\)$/.exec(text)?.[1]?.trim() ?? text) ?? [];
  if (number === undefined) return undefined;
  const value = Number(number);
  if (unit === "") return value === 0 ? 0 : undefined;
  const factor = PIXELS[unit];
  return factor === undefined ? undefined : value * factor;
}

/** Where the address in `url(` ends that begins at `at`. */
function closingOf(text: string, at: number): number {
  for (let place = at + 1; place < text.length; place++) {
    if (text[place] === "\\") place++;
    else if (text[place] === ")") return place;
  }
  return text.length;
}

/** A number, or a percentage as a part of one. */
function partOf(text: string | undefined): number | undefined {
  if (text === undefined || text.length > 60) return undefined;
  const [, number, unit] = NUMBER.exec(text.trim()) ?? [];
  if (number === undefined || (unit !== "" && unit !== "%")) return undefined;
  return unit === "%" ? Number(number) / 100 : Number(number);
}

/** What stands in the brackets of the function `name` in `text`. */
function inside(text: string | undefined, name: string): string | undefined {
  if (text === undefined || text.length > 2000) return undefined;
  const at = ` ${text}`.search(new RegExp(`[\\s,)]${name}\\(`));
  if (at < 0) return undefined;
  const start = at + name.length + 1;
  const end = text.indexOf(")", start);
  return end < 0 ? undefined : text.slice(start, end).trim();
}

const split = (text: string | undefined, by: string | RegExp): string[] =>
  text === undefined || text.length > 2000
    ? []
    : text
        .split(by)
        .map((part) => part.trim())
        .filter((part) => part !== "");

interface Color {
  readonly parts: readonly number[];
  readonly alpha: number;
}

const NAMED: Readonly<Record<string, string>> = {
  ...{
    white: "#ffffff",
    black: "#000000",
    red: "#ff0000",
    lime: "#00ff00",
    blue: "#0000ff",
    yellow: "#ffff00",
  },
  ...{
    gray: "#808080",
    grey: "#808080",
    silver: "#c0c0c0",
    green: "#008000",
    navy: "#000080",
    transparent: "#00000000",
  },
};

/** `undefined` for one that is not known here: a variable, a picture, a name of the long list. */
function colorOf(text: string | undefined): Color | undefined {
  if (text === undefined || text.length > 100) return undefined;
  const hex = /^#([0-9a-f]{3,8})$/.exec(
    Object.hasOwn(NAMED, text) ? (NAMED[text] as string) : text,
  )?.[1];
  if (hex !== undefined) {
    const long = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join("") : hex;
    if (long.length !== 6 && long.length !== 8) return undefined;
    const all = (long.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
    return { parts: all.slice(0, 3), alpha: (all[3] ?? 255) / 255 };
  }
  const [, name, list] = /^(rgb|hsl)a?\(([^()]*)\)$/.exec(text) ?? [];
  if (list === undefined) return undefined;
  const [first, second, third, fourth] = split(list, /[\s,/]+/);
  const parts = [first, second, third].map((part) => Number.parseFloat(part ?? ""));
  if (parts.some(Number.isNaN)) return undefined;
  // The two ways to write a colour are not compared with each other.
  return { parts: name === "hsl" ? [-1, ...parts] : parts, alpha: partOf(fourth) ?? 1 };
}

/** What shines through a background is not known here, so a transparent one hides no text. */
const SOLID = 0.9;

const isSame = (one: Color, other: Color) =>
  other.alpha >= SOLID &&
  one.parts.length === other.parts.length &&
  one.parts.every((part, at) => Math.abs(part - (other.parts[at] as number)) <= 3);

// ----------------------------------------------------------------------------------------------------- declarations

/** A browser passes over a value the property does not have, and the one before stays. */
const VALID: Readonly<Record<string, RegExp>> = {
  display:
    /^(?:none|contents|block|inline|inline-block|flow-root|list-item|run-in|ruby[a-z-]*|(?:inline-)?(?:flex|grid|table)|table-[a-z-]+|(?:block|inline|run-in) [a-z -]+|-webkit-(?:inline-)?box|-ms-[a-z]+|inherit|initial|unset|revert|revert-layer|var\(.*)$/,
  visibility: /^(?:visible|hidden|collapse|inherit|initial|unset|revert|revert-layer|var\(.*)$/,
  opacity:
    /^(?:[-+]?[\d.]+(?:e[-+]?\d+)?%?|calc\(.*|inherit|initial|unset|revert|revert-layer|var\(.*)$/,
  "font-size": /^(?:[-+]?[\d.]+(?:e[-+]?\d+)?[a-z%]*|[a-z-]+\(.*|[a-z-]+)$/,
  position:
    /^(?:static|relative|absolute|fixed|sticky|-webkit-sticky|inherit|initial|unset|revert|revert-layer|var\(.*)$/,
};
/** Names of no value at all, that some properties would take for one of theirs. */
const SIZES =
  /^(?:x*-?(?:small|large)|medium|math|smaller|larger|inherit|initial|unset|revert|revert-layer)$/;

/**
 * The declarations of a `style`, in small letters. The last one of a name counts, but for one that is `!important`. One pass over the text, with
 * the quotes, brackets, comments and escapes of CSS, so that neither hides a declaration nor makes one up.
 */
function declarations(text: string): Style {
  const found = new Map<string, string>();
  const important = new Set<string>();
  let name = "";
  let part = "";
  let isValue = false;
  let depth = 0;
  let quote = "";
  const end = () => {
    if (isValue) declare(name, part, found, important);
    name = "";
    part = "";
    isValue = false;
    depth = 0;
  };
  for (let at = 0; at < text.length; at++) {
    const sign = text[at] as string;
    if (sign === "\\") {
      const [whole = "", code] =
        /^\\(?:([0-9a-f]{1,6})(?:\r\n|\s)?|\r\n|[\s\S])/i.exec(text.slice(at, at + 9)) ?? [];
      if (code !== undefined) {
        const point = Number.parseInt(code, 16);
        part += point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "\uFFFD";
        // Outside of quotes a backslash before an end of line is a mistake, and the declaration none.
      } else part += /[\r\n\f]/.test(whole) ? (quote === "" ? "\uFFFD" : "") : whole.slice(1);
      at += Math.max(whole.length, 1) - 1;
    } else if (quote !== "") {
      if (sign === quote) quote = "";
      else part += sign;
    } else if (sign === '"' || sign === "'") {
      quote = sign;
      // What is quoted is no word of CSS.
      part += "\u0001";
    } else if (sign === "/" && text[at + 1] === "*") {
      const close = text.indexOf("*/", at + 2);
      at = close < 0 ? text.length : close + 1;
    } else if (sign === "(" && /(?:^|[^\w-])url$/i.test(part.slice(-4))) {
      // In an address without quotes nothing else begins, no comment either.
      if (/^\s*["']/.test(text.slice(at + 1, at + 50))) {
        depth++;
        part += sign;
      } else {
        part += "(\u0001)";
        at = closingOf(text, at);
      }
    } else if (sign === "(" || sign === "[" || sign === "{") {
      depth++;
      part += sign;
    } else if (sign === ")" || sign === "]" || sign === "}") {
      depth = Math.max(0, depth - 1);
      part += sign;
    } else if (sign === ";" && depth === 0) end();
    else if (sign === ":" && !isValue && depth === 0) {
      name = part;
      part = "";
      isValue = true;
    } else part += sign;
  }
  end();
  return found;
}

function declare(
  rawName: string,
  raw: string,
  found: Map<string, string>,
  important: Set<string>,
): void {
  const name = rawName.trim().toLowerCase();
  if (name === "" || name.length > 60) return;
  // Longer ones are pictures and the like: that there is one is all that counts.
  let value = raw.length > 5000 ? "\u0001" : raw.replace(/\s+/g, " ").trim().toLowerCase();
  let isImportant = false;
  const mark = value.lastIndexOf("!");
  if (mark >= 0 && value.slice(mark + 1).trim() === "important") {
    isImportant = true;
    value = value.slice(0, mark).trim();
  }
  if (value === "" || (important.has(name) && !isImportant)) return;
  if (VALID[name]?.test(value) === false) return;
  if (name === "font-size" && /^[a-z-]+$/.test(value) && !SIZES.test(value)) return;
  if (isImportant) important.add(name);
  found.set(name, value);
  if (name === "font") {
    // `font: 0/0 a`: the size is the first length in it.
    const size = value
      .split(" ")
      .map((part) => part.split("/", 1)[0] as string)
      .find((part) => NUMBER.test(part) && !/^[1-9]00$/.test(part));
    if (size !== undefined) found.set("font-size", size);
  }
}
