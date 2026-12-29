import { attribute, type Element } from "./dom";
import { BLOCKS } from "./rules";

// What an element says of itself about being seen: by `hidden` and by its own style. What a style sheet hides or paints over is not known here.

/** What the elements below take over, until one of them says otherwise. */
export interface Inherited {
  /** `visibility`; it holds for pictures as well. */
  readonly isVisible: boolean;
  /** The letters: too small, without colour, or moved off the page. A picture among them is seen all the same. */
  readonly isTiny: boolean;
  readonly isClear: boolean;
  readonly isAway: boolean;
  /** In the colour of what lies behind them: white on white. */
  readonly isBlank: boolean;
  /** What lies behind them, where that is known. */
  readonly paper?: Color | undefined;
}

export const SEEN: Inherited = {
  ...{ isVisible: true, isTiny: false, isClear: false, isAway: false },
  isBlank: false,
};

export const showsText = (look: Inherited) =>
  look.isVisible && !look.isTiny && !look.isClear && !look.isAway && !look.isBlank;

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
  /** The colour of the letters, when it alone may hide them: no shadow or line is around them. */
  readonly ink?: Color | undefined;
  /** What lies behind the element around lies behind this one too, and nothing else does. */
  readonly isPlain: boolean;
  /** How its children stand, when its own `display` says that. */
  readonly layout?: Layout;
}

type Layout = "block" | "row" | "column" | "grid";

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
  const { inherited, ink, isPlain } = styleOf(element);
  const paper = inherited.paper ?? (isPlain ? look.paper : undefined);
  const isBlank =
    ink === undefined ? isPlain && look.isBlank : paper !== undefined && isSame(ink, paper);
  // A browser gives it a colour of its own.
  const isInked =
    /^(?:mark|button)$/.test(element.tagName) ||
    (element.tagName === "a" && attribute(element, "href") !== undefined);
  return { ...look, ...(isInked ? { isClear: false } : {}), ...inherited, paper, isBlank };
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
  const isPlain = isPlainPart(element, style);
  if (style.size === 0) return isPlain ? PLAIN : NOT_PLAIN;
  return {
    isGone: display === "none" || isOffThePage(element, style),
    isRemoved: display === "none",
    isLine: /^(?:block|flex|grid|table|table-row|list-item|flow-root)\b/.test(display ?? ""),
    isRow: /^(?:inline-|block |inline )?(?:flex|grid)$/.test(display ?? ""),
    isStruck: /\bline-through\b/.test(
      `${style.get("text-decoration") ?? ""} ${style.get("text-decoration-line") ?? ""}`,
    ),
    isBox:
      /^(?:inline-(?:block|table|flex|grid)|table-cell)$/.test(display ?? "") ||
      /^(?:left|right|inline-(?:start|end))$/.test(style.get("float") ?? ""),
    inherited: inheritedOf(element, style),
    ink:
      style.has("text-shadow") || style.has("-webkit-text-stroke") || isCutOut(style)
        ? undefined
        : inkOf(style),
    isPlain,
    ...(display === undefined ? {} : { layout: layoutOf(display, style) }),
  };
}

type Style = ReadonlyMap<string, string>;
const NONE: Style = new Map();
const PLAIN: OwnStyle = {
  ...{ isGone: false, isRemoved: false, isStruck: false, isLine: false, isRow: false },
  isBox: false,
  inherited: {},
  isPlain: true,
};
const NOT_PLAIN: OwnStyle = { ...PLAIN, isPlain: false };
const GONE: OwnStyle = { ...PLAIN, isGone: true, isRemoved: true };

function inheritedOf(element: Element, style: Style): Partial<Inherited> {
  const own: { -readonly [Name in keyof Inherited]?: Inherited[Name] } = {};
  const visibility = style.get("visibility");
  if (visibility !== undefined && !COPIED.has(visibility)) own.isVisible = visibility === "visible";

  const size = style.get("font-size");
  const pixels = lengthOf(size);
  if (pixels !== undefined) {
    if (pixels < TINY) own.isTiny = true;
    // A part of nothing is nothing.
    else if (!/^(?:em|%|ex|ch)$/.test(measureOf(size)?.unit ?? "")) own.isTiny = false;
  } else if (
    /^(?:x*-?(?:small|large)|medium|math)$/.test(size ?? "") ||
    // A sum with something in it that does not depend on the letters around.
    /^calc\(.*[\d.](?:px|pt|pc|mm|cm|in|rem|v[wh])/.test(size ?? "")
  )
    own.isTiny = false;

  const indent = lengthOf(style.get("text-indent"));
  // It moves the first line of a block, not a part of a line.
  if (indent !== undefined && !isPartOfLine(element, style)) own.isAway = isFar(indent);

  const color = inkOf(style);
  const paper = paperOf(style);
  if (isCutOut(style)) own.isClear = false;
  else if (color !== undefined) own.isClear = color.alpha <= FAINT;
  const isPicture = /url\(|gradient\(|image/.test(
    `${style.get("background") ?? ""} ${style.get("background-image") ?? ""}`,
  );
  // What shines through a background is not known here.
  if (paper !== undefined && paper.alpha >= SOLID && !isPicture) own.paper = paper;
  return own;
}

const inkOf = (style: Style) => colorOf(style.get("-webkit-text-fill-color") ?? style.get("color"));
const paperOf = (style: Style) => colorOf(style.get("background-color") ?? style.get("background"));
/** Letters cut out of a picture or a gradient have no colour of their own. */
const isCutOut = (style: Style) =>
  (style.get("background-clip") ?? style.get("-webkit-background-clip")) === "text";

/** Elements a style sheet gives no colours as a rule, unless they have a name for it. */
const PLAIN_PARTS = new Set("div p span font b strong i em u small big center".split(" "));
/** What a style may say of them without moving them, or putting something else behind or around the letters. */
const HARMLESS =
  /^(?:color|-webkit-text-fill-color|font|font-(?:size|weight|style|family)|line-height|letter-spacing|text-(?:align|decoration|indent)|mso-.*)$/;

const isPlainPart = (element: Element, style: Style) =>
  PLAIN_PARTS.has(element.tagName) &&
  !isNamed(element) &&
  [...style].every(
    ([name, value]) =>
      HARMLESS.test(name) ||
      (/^background(?:-color|-image)?$/.test(name) &&
        (value === "none" || (colorOf(value)?.alpha ?? 1) === 0)),
  );

function layoutOf(display: string, style: Style): Layout {
  if (/\bgrid$/.test(display)) return "grid";
  if (!/(?:flex|-webkit-(?:inline-)?box)$/.test(display)) return "block";
  return /\bcolumn/.test(`${style.get("flex-direction") ?? ""} ${style.get("flex-flow") ?? ""}`)
    ? "column"
    : "row";
}

/** How the element around puts this one. `unknown`: a style sheet may say it. */
function layoutAround({ parentNode }: Element): Layout | "unknown" {
  if (parentNode === null || !("tagName" in parentNode)) return "block";
  return styleOf(parentNode).layout ?? (isNamed(parentNode) ? "unknown" : "block");
}

/** A style sheet can say anything about it. */
const isNamed = (element: Element) =>
  attribute(element, "class") !== undefined || attribute(element, "id") !== undefined;

const isFar = (pixels: number) => pixels < AWAY || pixels >= FAR;

function isOffThePage(element: Element, style: Style): boolean {
  const pixels = (name: string) => lengthOf(style.get(name));
  if (style.get("content-visibility") === "hidden") return true;
  if ((partOf(style.get("opacity")) ?? 1) <= FAINT) return true;
  if ((partOf(inside(style.get("filter"), "opacity")) ?? 1) <= FAINT) return true;
  // A part of a line is neither moved nor made smaller.
  const isPart = isPartOfLine(element, style);
  const transform = isPart ? undefined : style.get("transform");
  for (const text of [
    // Nothing is as much as everything there.
    partOf(style.get("zoom")) === 0 ? undefined : style.get("zoom"),
    ...split(isPart ? undefined : style.get("scale"), " ").slice(0, 2),
    ...["scale", "scalex", "scaley", "scale3d"].flatMap((name) =>
      split(inside(transform, name), ","),
    ),
  ])
    if (Math.abs(partOf(text) ?? 1) * (lengthOf(style.get("font-size")) || 16) < 0.5) return true;
  // A percentage is of its own size: that centres things as often as it hides them.
  const moved = (text: string | undefined) =>
    text === undefined || text.endsWith("%") ? 0 : (lengthOf(text) ?? 0);
  const position = style.get("position");
  /** Down is where one scrolls, but for what stays in its place on the screen. */
  const isAbove = (down: number) => down < AWAY || (position === "fixed" && down >= FAR);
  for (const [across, down] of [
    split(isPart ? undefined : style.get("translate"), " "),
    split(inside(transform, "translate"), ","),
    split(inside(transform, "translate3d"), ","),
    [inside(transform, "translatex")],
    [undefined, inside(transform, "translatey")],
  ])
    if (isFar(moved(across)) || isAbove(moved(down))) return true;
  if (position !== undefined && position !== "static") {
    const [top = 0, right = top, bottom = top, left = right] = split(style.get("inset"), " ").map(
      (text) => lengthOf(text) ?? 0,
    );
    const [block, inline] = [flow(style, "inset", "block"), flow(style, "inset", "inline")];
    const [fromLeft, fromRight] = [
      pixels("left") ?? inline[0] ?? left,
      pixels("right") ?? inline[1] ?? right,
    ];
    if (isFar(fromLeft) || isFar(fromRight)) return true;
    const [down, up] = [pixels("top") ?? block[0] ?? top, pixels("bottom") ?? block[1] ?? bottom];
    if (isAbove(down) || up >= FAR || (position === "fixed" && up < AWAY)) return true;
    // All of its width, when nothing puts it elsewhere; a long word may still reach out of it.
    const isWhole = (from: number) => from + (pixels("width") ?? 0) <= -50;
    if (
      pixels("width") !== undefined &&
      ![...style.keys()].some((name) => /^(?:margin|padding|min-|trans|white-space)/.test(name)) &&
      ((position === "fixed" && (isWhole(fromLeft) || isWhole(fromRight))) ||
        (position === "absolute" && isWhole(fromLeft) && isAtEdge(element)))
    )
      return true;
  }
  const [marginTop, , , marginOfLeft = 0] = sides(style, "margin");
  // A column of a page is often moved by the width of another one.
  const marginLeft =
    style.has("float") && /%(?: |$)/.test(style.get("margin-left") ?? style.get("margin") ?? "")
      ? 0
      : marginOfLeft;
  const [paddingTop, paddingRight, paddingBottom, paddingLeft = 0] = sides(style, "padding");
  if ((marginTop ?? 0) + (paddingTop ?? 0) < AWAY || marginLeft + paddingLeft < AWAY) return true;
  if (isCutAway(style)) return true;
  const overflow = `${style.get("overflow") ?? ""} ${style.get("overflow-x") ?? ""} ${style.get("overflow-y") ?? ""}`;
  // One that scrolls shows nothing either when it has no size.
  if (!/\b(?:hidden|clip|auto|scroll)\b/.test(overflow) || !hasSize(element, style)) return false;
  const around = layoutAround(element);
  const isScrolled = !/\b(?:hidden|clip)\b/.test(overflow);
  // Between others in a row or column it may grow, also when only a style sheet says so, as of the part of a page that scrolls.
  const mayGrow = isFlexible(style) || (isScrolled && isNamed(element));
  const size = (name: string) => {
    // A part of a height nobody has given is as high as the text.
    const text = style.get(name);
    return name.endsWith("height") && text?.endsWith("%") ? undefined : lengthOf(text);
  };
  return (
    [
      ["width", "row", paddingRight],
      ["height", "column", paddingBottom],
    ] as const
  ).some(([name, axis, behind = 0]) => {
    const least = size(`min-${name}`) ?? (style.has(`min-${name}`) ? 100 : 0);
    const grows = mayGrow && (around === axis || around === "unknown");
    const own = grows ? 100 : (size(name) ?? 100);
    // What stands in it reaches into the space behind it.
    return Math.max(least, Math.min(own, size(`max-${name}`) ?? 100)) + behind <= 1;
  });
}

function isFlexible(style: Style): boolean {
  const [grow = "0", ...more] = split(style.get("flex"), " ");
  const basis = style.get("flex-basis") ?? more.find((part) => !/^[\d.]+$/.test(part));
  return (
    grow === "auto" ||
    (partOf(style.get("flex-grow") ?? grow) ?? 1) > 0 ||
    (basis !== undefined && basis !== "auto" && lengthOf(basis) !== 0)
  );
}

/** At least as large as their text, whatever they say. */
const AS_LARGE_AS_TEXT = new Set("table caption thead tbody tfoot tr td th fieldset".split(" "));

const isOutOfFlow = (style: Style) =>
  /^(?:absolute|fixed)$/.test(style.get("position") ?? "") ||
  /^(?:left|right|inline-(?:start|end))$/.test(style.get("float") ?? "");

/** Whether a width and a height count for it. */
function hasSize(element: Element, style: Style): boolean {
  const { tagName } = element;
  if (isOutOfFlow(style)) return tagName !== "table" && tagName !== "fieldset";
  const display = style.get("display");
  if (display !== undefined && /^(?:contents|(?:inline-)?table.*)$/.test(display)) return false;
  if (display === undefined && AS_LARGE_AS_TEXT.has(tagName)) return false;
  return !isPartOfLine(element, style);
}

/** Neither a block nor a box: it has no size, and nothing moves it. */
function isPartOfLine(element: Element, style: Style): boolean {
  if (isOutOfFlow(style) || element.tagName === "button") return false;
  const display = style.get("display");
  if (display === undefined ? BLOCKS.has(element.tagName) : display !== "inline") return false;
  // Between others in a row, a column or a grid everything is a block.
  return !/^(?:row|column|grid)$/.test(layoutAround(element));
}

/** Whether nothing around can have put it in the middle of the page, where a note beside the text stands left of its own place. */
function isAtEdge(element: Element): boolean {
  for (let at = element.parentNode; at !== null && "tagName" in at; at = at.parentNode)
    if (
      !(PLAIN_PARTS.has(at.tagName) || at.tagName === "body" || at.tagName === "html") ||
      isNamed(at) ||
      attribute(at, "style") !== undefined
    )
      return false;
  return true;
}

/** `clip` and `clip-path` that leave nothing, as the usual way to speak to those who listen only. */
function isCutAway(style: Style): boolean {
  const [top, right, bottom, left] = split(inside(style.get("clip"), "rect"), /[\s,]+/).map(
    lengthOf,
  );
  if (top !== undefined && bottom !== undefined && bottom - top <= 1) return true;
  if (left !== undefined && right !== undefined && right - left <= 1) return true;
  const path = style.get("clip-path");
  const edges = split(inside(path, "inset")?.split(" round ", 1)[0], " ").map((edge) =>
    edge.endsWith("%") ? Number.parseFloat(edge) : 0,
  );
  const [above = 0, after = above, under = above, ahead = after] = edges;
  if (above + under >= 100 || after + ahead >= 100) return true;
  if ((lengthOf(split(inside(path, "circle"), " ")[0]) ?? 9) <= 1) return true;
  const corners = split(inside(path, "polygon"), ",").map((corner) => corner.trim());
  return corners.length > 0 && corners.every((corner) => corner === corners[0]);
}

/** Top, right, bottom and left of `margin` or `padding`, by the short form and the long ones. */
function sides(style: Style, name: string): (number | undefined)[] {
  const short = split(style.get(name), " ").map(lengthOf);
  const [top, right = top, bottom = top, left = right] = short;
  const [block, inline] = [flow(style, name, "block"), flow(style, name, "inline")];
  const own = (side: string) => lengthOf(style.get(`${name}-${side}`));
  return [
    own("top") ?? block[0] ?? top,
    own("right") ?? inline[1] ?? right,
    own("bottom") ?? block[1] ?? bottom,
    own("left") ?? inline[0] ?? left,
  ];
}

/** Start and end of the names that go with the direction of the text. To which side it goes makes no difference here. */
function flow(style: Style, name: string, axis: "block" | "inline"): (number | undefined)[] {
  const [start, end = start] = split(style.get(`${name}-${axis}`), " ").map(lengthOf);
  return [
    lengthOf(style.get(`${name}-${axis}-start`)) ?? start,
    lengthOf(style.get(`${name}-${axis}-end`)) ?? end,
  ];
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

interface Measure {
  readonly value: number;
  readonly unit: string;
}

/** A length in pixels, about; `undefined` when it is none or not known here. */
function lengthOf(text: string | undefined): number | undefined {
  const measure = measureOf(text);
  if (measure === undefined) return undefined;
  const { value, unit } = measure;
  if (unit === "") return value === 0 ? 0 : undefined;
  const factor = PIXELS[unit];
  return factor === undefined ? undefined : value * factor;
}

function measureOf(text: string | undefined): Measure | undefined {
  if (text === undefined || text.length > 60) return undefined;
  const sum = /^calc\((.*)\)$/.exec(text)?.[1];
  if (sum !== undefined) {
    const measure = calculated(sum);
    // A number is no length, not even nothing.
    return measure?.unit === "" ? undefined : measure;
  }
  const [, number, unit = ""] = NUMBER.exec(text) ?? [];
  return number === undefined ? undefined : { value: Number(number), unit };
}

/** What a short `calc` comes to. Two units in one sum are not known here: how much a part of the page is depends on the screen. */
function calculated(text: string): Measure | undefined {
  const parts =
    text.match(/[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d{1,3})?[a-z%]*|[-+*/()]|\S/g) ?? [];
  let at = 0;
  const single = (): Measure | undefined => {
    const part = parts[at++] ?? "";
    if (part !== "(") {
      const [, number, unit = ""] = NUMBER.exec(part) ?? [];
      return number === undefined ? undefined : { value: Number(number), unit };
    }
    const inner = sum();
    return parts[at++] === ")" ? inner : undefined;
  };
  const product = (): Measure | undefined => {
    let left = single();
    while (parts[at] === "*" || parts[at] === "/") {
      const isTimes = parts[at++] === "*";
      const right = single();
      if (left === undefined || right === undefined) return undefined;
      if (right.unit !== "" && (left.unit !== "" || !isTimes)) return undefined;
      const value: number = isTimes ? left.value * right.value : left.value / right.value;
      left = { value, unit: left.unit || right.unit };
    }
    return left;
  };
  const sum = (): Measure | undefined => {
    let left = product();
    while (parts[at] === "+" || parts[at] === "-") {
      const sign = parts[at++] === "+" ? 1 : -1;
      const right = product();
      if (left === undefined || right === undefined || left.unit !== right.unit) return undefined;
      left = { value: left.value + sign * right.value, unit: left.unit };
    }
    return left;
  };
  const found = sum();
  return at === parts.length && Number.isFinite(found?.value) ? found : undefined;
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
  /** In which way it is written: two are compared only when that is the same. Without one nothing but {@link alpha} is known. */
  readonly space?: "rgb" | "hsl";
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
    return { space: "rgb", parts: all.slice(0, 3), alpha: (all[3] ?? 255) / 255 };
  }
  const [, name, list] = /^(rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\(([^()]*)\)$/.exec(text) ?? [];
  if (list === undefined) return undefined;
  const faint = /\/\s*(\S+)$/.exec(list)?.[1];
  if (faint === "none") return { parts: [], alpha: 0 };
  if (name !== "rgb" && name !== "hsl") return { parts: [], alpha: partOf(faint) ?? 1 };
  const [first, second, third, fourth] = split(list, /[\s,/]+/);
  const parts = [first, second, third].map((part) => Number.parseFloat(part ?? ""));
  if (parts.some(Number.isNaN)) return undefined;
  return { space: name, parts, alpha: partOf(fourth) ?? 1 };
}

/** What shines through a background is not known here, so a transparent one hides no text. */
const SOLID = 0.9;

const isSame = (one: Color, other: Color) =>
  other.alpha >= SOLID &&
  one.space !== undefined &&
  one.space === other.space &&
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
  // The short name says all of it anew.
  if (name === "background")
    for (const part of ["background-color", "background-image", "background-clip"])
      if (!important.has(part)) found.delete(part);
  if (name === "font") {
    // `font: 0/0 a`: the size is the first length in it.
    const size = value
      .split(" ")
      .map((part) => part.split("/", 1)[0] as string)
      .find((part) => NUMBER.test(part) && !/^[1-9]00$/.test(part));
    if (size !== undefined) found.set("font-size", size);
  }
}
