import { parseWordXml, wordAttribute } from "./package";

// The styles of a Word file, as far as they say what a paragraph is: a heading, part of a list, a quote,
// and whether its text is bold, italic or hidden.

/** How characters look. `undefined` where nothing is said, so what is around it decides. */
export interface CharacterFormat {
  bold?: boolean;
  italic?: boolean;
  hidden?: boolean;
  /** Two switches: with one line, and with two. */
  struck?: boolean;
  struckTwice?: boolean;
  /** Raised or lowered. */
  shifted?: "raised" | "lowered" | false;
  /** The symbol font whose signs the letters stand for; empty for any other font. */
  symbols?: string;
  style?: string;
}

/** What a paragraph or a paragraph style says about its place in the text. */
export interface ParagraphFormat {
  /** 0 to 8 for the headings 1 to 9, 9 for body text. */
  outline?: number;
  /** The list (`w:numId`); `0` takes the paragraph out of its style's list. */
  list?: string;
  level?: number;
}

interface Style {
  readonly id: string;
  name: string;
  basedOn?: string;
  readonly characters: CharacterFormat;
  readonly paragraph: ParagraphFormat;
}

/** A paragraph style with everything it inherits. */
export interface ParagraphStyle extends ParagraphFormat {
  readonly characters: CharacterFormat;
  readonly quote: boolean;
  readonly contents: boolean;
  /** The styles it is made of, itself first. */
  readonly ids: readonly string[];
}

/** Word allows ten. */
const MAX_STYLE_DEPTH = 24;

/** The value of an on/off element such as `<w:b/>` or `<w:b w:val="0"/>`. */
export function onOff(attributes: Readonly<Record<string, string>>): boolean {
  const value = wordAttribute(attributes, "val");
  return value === undefined || !["0", "false", "off", "none"].includes(value.toLowerCase());
}

/** A whole number from 0 to `max`, else `undefined`. */
export function smallNumber(value: string | undefined, max: number): number | undefined {
  if (value === undefined || !/^\d{1,9}$/.test(value)) return undefined;
  const number = Number(value);
  return number <= max ? number : undefined;
}

/** Fonts that show a sign in place of each letter. */
const SYMBOL_FONTS = ["symbol", "webdings", "wingdings", "wingdings 2", "wingdings 3"];

const SHIFTS: Readonly<Record<string, "raised" | "lowered">> = {
  superscript: "raised",
  subscript: "lowered",
};

/** Takes one element of `w:rPr` into `format`. */
export function readCharacterFormat(
  name: string,
  attrs: () => Readonly<Record<string, string>>,
  format: CharacterFormat,
): void {
  if (name === "w:b") format.bold = onOff(attrs());
  else if (name === "w:i") format.italic = onOff(attrs());
  else if (name === "w:vanish") format.hidden = onOff(attrs());
  else if (name === "w:strike") format.struck = onOff(attrs());
  else if (name === "w:dstrike") format.struckTwice = onOff(attrs());
  else if (name === "w:vertAlign")
    format.shifted = SHIFTS[wordAttribute(attrs(), "val") ?? ""] ?? false;
  else if (name === "w:rFonts") {
    const attributes = attrs();
    const font = wordAttribute(attributes, "ascii") ?? wordAttribute(attributes, "hAnsi");
    if (font !== undefined)
      format.symbols = SYMBOL_FONTS.includes(font.toLowerCase()) ? font.toLowerCase() : "";
  } else if (name === "w:rStyle") {
    const style = wordAttribute(attrs(), "val");
    if (style !== undefined) format.style = style;
  }
}

/** Takes one element of `w:pPr` into `format`. */
export function readParagraphFormat(
  name: string,
  attrs: () => Readonly<Record<string, string>>,
  format: ParagraphFormat,
): void {
  if (name === "w:outlineLvl") {
    const outline = smallNumber(wordAttribute(attrs(), "val"), 9);
    if (outline !== undefined) format.outline = outline;
  } else if (name === "w:numId") {
    const list = wordAttribute(attrs(), "val");
    if (list !== undefined) format.list = list;
  } else if (name === "w:ilvl") {
    const level = smallNumber(wordAttribute(attrs(), "val"), 8);
    if (level !== undefined) format.level = level;
  }
}

export class Styles {
  private readonly styles = new Map<string, Style>();
  private defaultParagraph: string | undefined;
  private readonly paragraphs = new Map<string | undefined, ParagraphStyle>();
  private readonly characterStyles = new Map<string, CharacterFormat>();

  /** `xml` is the styles part, if the file has one. */
  constructor(xml: string | undefined, part: string) {
    if (xml === undefined) return;
    let style: Style | undefined;
    /** Inside the properties of a table's first row and the like, which are not the style's own. */
    let conditional = 0;
    parseWordXml(xml, part, {
      open: (name, attrs) => {
        if (name === "w:style") {
          const attributes = attrs();
          const id = wordAttribute(attributes, "styleId");
          if (id === undefined) return;
          style = { id, name: "", characters: {}, paragraph: {} };
          this.styles.set(id, style);
          const isDefault = wordAttribute(attributes, "default");
          if (
            wordAttribute(attributes, "type") === "paragraph" &&
            (isDefault === "1" || isDefault === "true")
          )
            this.defaultParagraph = id;
          return;
        }
        if (style === undefined) return;
        if (name === "w:tblStylePr") conditional++;
        if (conditional > 0) return;
        if (name === "w:name") style.name = wordAttribute(attrs(), "val")?.toLowerCase() ?? "";
        else if (name === "w:basedOn") {
          const parent = wordAttribute(attrs(), "val");
          if (parent !== undefined) style.basedOn = parent;
        } else {
          readCharacterFormat(name, attrs, style.characters);
          readParagraphFormat(name, attrs, style.paragraph);
        }
      },
      close: (name) => {
        if (name === "w:tblStylePr") conditional--;
        else if (name === "w:style") style = undefined;
      },
    });
  }

  /** The style and those it is based on, itself first. */
  private chain(id: string): Style[] {
    const chain: Style[] = [];
    let style = this.styles.get(id);
    while (style !== undefined && !chain.includes(style) && chain.length < MAX_STYLE_DEPTH) {
      chain.push(style);
      style = style.basedOn === undefined ? undefined : this.styles.get(style.basedOn);
    }
    return chain;
  }

  /** What the paragraph style `id` says; without one the file's default style. */
  paragraph(id: string | undefined): ParagraphStyle {
    const known = this.paragraphs.get(id);
    if (known !== undefined) return known;
    const chain = this.chain(
      id !== undefined && this.styles.has(id) ? id : (this.defaultParagraph ?? ""),
    );
    // Word keeps the English names of its own styles in every language: "heading 1", "Title".
    const named = (pattern: RegExp) => chain.some(({ name }) => pattern.test(name));
    const inherited = <K extends keyof ParagraphFormat>(key: K) =>
      chain.find(({ paragraph }) => paragraph[key] !== undefined)?.paragraph[key];
    // Google Docs says only by the name of a style that it is a heading.
    const outline = chain
      .map(({ name, paragraph }) => paragraph.outline ?? outlineOfName(name))
      .find((found) => found !== undefined);
    const list = inherited("list");
    const level = inherited("level");
    const style: ParagraphStyle = {
      ...(outline === undefined ? {} : { outline }),
      ...(list === undefined ? {} : { list }),
      ...(level === undefined ? {} : { level }),
      characters: merged(chain),
      quote: named(/^(?:intense )?quote$/),
      contents: named(/^(?:toc \d|toc heading|table of figures)$/),
      ids: chain.map((entry) => entry.id),
    };
    this.paragraphs.set(id, style);
    return style;
  }

  /** What the character style `id` says. */
  characters(id: string): CharacterFormat {
    let format = this.characterStyles.get(id);
    if (format === undefined) {
      format = merged(this.chain(id));
      this.characterStyles.set(id, format);
    }
    return format;
  }
}

function outlineOfName(name: string): number | undefined {
  if (name === "title") return 0;
  const level = /^heading ([1-9])$/.exec(name)?.[1];
  return level === undefined ? undefined : Number(level) - 1;
}

/** The formats of a style chain in one, the nearest style first. */
function merged(chain: readonly Style[]): CharacterFormat {
  const format: CharacterFormat = {};
  for (const { characters } of [...chain].reverse()) Object.assign(format, characters);
  return format;
}
