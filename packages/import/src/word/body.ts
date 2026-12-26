import type { WordLostKind } from "@c4visual/api-contract";
import type { Block, Inline, Paragraph } from "./blocks";
import { damagedWord, WordFileError } from "./errors";
import type { LostContent } from "./lost";
import type { Lists } from "./numbering";
import { parseWordXml, wordAttribute } from "./package";
import {
  type CharacterFormat,
  type ParagraphFormat,
  readCharacterFormat,
  readParagraphFormat,
  type Styles,
  smallNumber,
} from "./styles";

// Reads the text part of a Word file into blocks. Only what is named here comes out; everything else is
// passed over, and what a reader would miss is counted. The part is read once, from start to end.

export interface BodyContext {
  readonly styles: Styles;
  readonly lists: Lists;
  readonly lost: LostContent;
  /** The most characters the text may have. */
  readonly maxCharacters: number;
  /** The address of the picture a relationship leads to, or why there is none. */
  picture(relationship: string): { readonly address: string } | { readonly lost: WordLostKind };
  /** The address outside the file a relationship leads to. */
  link(relationship: string): string | undefined;
}

/** Word's own limit of columns in a table; a file can claim millions. */
const MAX_COLUMNS = 63;
/** Other programs write more columns than Word; no real table has this many. */
const MAX_CELLS_PER_ROW = 500;
/** Tables in tables. Word allows more; nobody can read them. */
const MAX_TABLE_DEPTH = 20;
const MAX_LINK = 2000;
const MAX_ALTERNATIVE_TEXT = 300;

/** Characters XML can name and neither Markdown nor PostgreSQL should get; tabs and breaks are kept. */
const CONTROL = /[^\P{Cc}\t\n\r]|[\ufeff\ufffe\uffff]/gu;

/** Characters of the symbol fonts that Word itself puts into texts, as arrows and ticks. */
const SYMBOLS: Readonly<Record<string, Readonly<Record<number, string>>>> = {
  wingdings: {
    74: "☺",
    108: "●",
    110: "■",
    111: "□",
    167: "▪",
    168: "☐",
    216: "➢",
    223: "←",
    224: "→",
    225: "↑",
    226: "↓",
    232: "➔",
    240: "⇨",
    251: "✗",
    252: "✓",
    253: "☒",
    254: "☑",
  },
  symbol: {
    97: "α",
    98: "β",
    109: "µ",
    87: "Ω",
    163: "≤",
    171: "↔",
    172: "←",
    173: "↑",
    174: "→",
    175: "↓",
    176: "°",
    177: "±",
    179: "≥",
    180: "×",
    183: "•",
    184: "÷",
    185: "≠",
  },
};

/** Fields whose result lists the document's own places. */
const CONTENTS_FIELDS = ["TOC", "TOA", "INDEX"];
/** Fields that put a person or a path from the file's properties into the text. */
const PROPERTY_FIELDS = [
  "AUTHOR",
  "LASTSAVEDBY",
  "USERNAME",
  "USERINITIALS",
  "USERADDRESS",
  "FILENAME",
];
/** Properties that name a person, as content controls name them. */
const PERSON_PROPERTY = /creator|lastModifiedBy|author|manager/i;

/** Elements left out as a whole: the state before a tracked change. */
const BEFORE_CHANGE = new Set([
  "w:pPrChange",
  "w:rPrChange",
  "w:sectPrChange",
  "w:tblPrChange",
  "w:tblPrExChange",
  "w:tblGridChange",
  "w:trPrChange",
  "w:tcPrChange",
  "w:numberingChange",
]);

/** Kinds of drawing Word can only show with the picture it stores beside them (ink, 3D models). */
const PICTURE_ONLY = /^(?:wpi|aink|am3d)$/;

interface Field {
  /** Whether the field is one element (`w:fldSimple`) or spans runs. */
  readonly simple: boolean;
  instruction: string;
  result: boolean;
  /** Its result is left out. */
  leftOut: boolean;
  link?: string;
}

interface OpenParagraph {
  readonly format: ParagraphFormat;
  style?: string;
  inlines: Inline[];
  /** Its end was deleted in a tracked change: the next paragraph goes on in it. */
  joined: boolean;
}

interface OpenTable {
  readonly rows: (readonly Block[])[][];
  row: (readonly Block[])[] | undefined;
  rowDeleted: boolean;
  span: number;
  /** The cell goes on from the one above. */
  continued: boolean;
  /** Merged cells, or a table in a cell. */
  uneven: boolean;
}

/** A picture or shape while it is read. */
interface OpenDrawing {
  readonly older: boolean;
  alternative: string;
  pictures: OpenPicture[];
  other: WordLostKind | undefined;
  text: boolean;
}

interface OpenPicture {
  alternative: string;
  relationship?: string;
  linked: boolean;
  cropped: boolean;
}

/** What to do with the elements that are passed over, and at their end. */
interface Skip {
  depth: number;
  text: boolean;
  open?: (name: string, attrs: () => Readonly<Record<string, string>>) => void;
  end?: (hadText: boolean) => void;
}

/** The address of a link a browser may open, written so that it cannot leave its place in Markdown. */
export function linkAddress(address: string): string | undefined {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return undefined;
  }
  if (!["http:", "https:", "mailto:"].includes(url.protocol)) return undefined;
  const written = url.href.replace(
    /[\s()<>|\\`]/g,
    (character) => `%${character.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()}`,
  );
  return written.length <= MAX_LINK ? written : undefined;
}

/** A picture's alternative text; older versions of Word wrote the path of the picture's file there. */
function alternativeText(text: string | undefined): string {
  const clean = (text ?? "").replace(CONTROL, "").replace(/\s+/g, " ").trim();
  if (/^(?:[a-z]:|\\\\|\/)|^[a-z][\w+.-]*:\/\//i.test(clean)) return "";
  if (/\.(?:png|jpe?g|gif|bmp|emf|wmf|tiff?|webp|svg|heic)$/i.test(clean)) return "";
  return [...clean].slice(0, MAX_ALTERNATIVE_TEXT).join("").trim();
}

/** The address and the place of a `HYPERLINK` field. */
function fieldLink(instruction: string): string | undefined {
  const match = /^\s*HYPERLINK\s+(?:"([^"]*)"|([^\s\\"]\S*))/i.exec(instruction);
  return match?.[1] ?? match?.[2];
}

/** Reads the text part `part` of a Word file. */
export function readBody(xml: string, part: string, context: BodyContext): BodyContent {
  const reader = new BodyReader(context);
  parseWordXml(xml, part, {
    open: (name, attrs) => reader.open(name, attrs),
    close: (name) => reader.close(name),
    text: (value) => reader.text(value),
  });
  return reader.end();
}

export interface BodyContent {
  readonly blocks: readonly Block[];
  /** The relationships of the headers and footers its sections name. */
  readonly margins: ReadonlySet<string>;
}

class BodyReader {
  private readonly context: BodyContext;
  private readonly lost: LostContent;
  private readonly blocks: Block[] = [];
  private readonly margins = new Set<string>();
  /** Where paragraphs go: the text itself, or the cell being read. */
  private readonly targets: Block[][] = [this.blocks];
  private readonly tables: OpenTable[] = [];
  private paragraph: OpenParagraph | undefined;
  /** The start of a paragraph whose own end was deleted. */
  private carried: Inline[] = [];
  private inParagraphProperties = false;
  private inRowProperties = false;
  private run: CharacterFormat | undefined;
  private inRunProperties = false;
  private capture: "text" | "instruction" | undefined;
  private readonly fields: Field[] = [];
  private readonly links: (string | undefined)[] = [];
  private readonly alternatives: { chosen: boolean }[] = [];
  private drawing: OpenDrawing | undefined;
  private picture: OpenPicture | undefined;
  private skipped: Skip | undefined;
  /** What the properties of the content control just read say about its content. */
  private control: WordLostKind | "hint" | undefined;
  private characters = 0;

  constructor(context: BodyContext) {
    this.context = context;
    this.lost = context.lost;
  }

  open(name: string, attrs: () => Readonly<Record<string, string>>): void {
    if (this.skipped !== undefined) {
      this.skipped.depth++;
      this.skipped.open?.(name, attrs);
      return;
    }
    if (this.drawing !== undefined) this.openInDrawing(this.drawing, name, attrs);
    else if (BEFORE_CHANGE.has(name)) {
      this.lost.add("tracked_change");
      this.skip();
    } else if (this.inParagraphProperties) this.openInParagraphProperties(name, attrs);
    else if (this.inRunProperties && this.run !== undefined)
      readCharacterFormat(name, attrs, this.run);
    else if (this.inRowProperties) {
      if (name === "w:del") this.deleteRow();
      else if (name === "w:ins") this.lost.add("tracked_change");
      else if (name === "w:gridBefore") this.padRow(wordAttribute(attrs(), "val"));
    } else this.openInText(name, attrs);
  }

  close(name: string): void {
    if (this.skipped !== undefined) {
      if (--this.skipped.depth > 0) return;
      const { end, text } = this.skipped;
      this.skipped = undefined;
      end?.(text);
      return;
    }
    switch (name) {
      case "w:p":
        this.endParagraph();
        return;
      case "w:pPr":
        this.inParagraphProperties = false;
        return;
      case "w:rPr":
        if (!this.inParagraphProperties) this.inRunProperties = false;
        return;
      case "w:trPr":
        this.inRowProperties = false;
        return;
      case "w:r":
        this.run = undefined;
        return;
      case "w:t":
      case "w:instrText":
        this.capture = undefined;
        return;
      case "w:hyperlink":
        this.links.pop();
        return;
      case "w:fldSimple":
        // One that spans runs and never ended inside it ends with it.
        while (this.fields.length > 0 && this.fields.pop()?.simple !== true);
        return;
      case "w:drawing":
      case "w:pict":
        this.endDrawing();
        return;
      case "pic:pic":
        this.picture = undefined;
        return;
      case "mc:AlternateContent":
        this.alternatives.pop();
        return;
      case "w:tc":
        this.endCell();
        return;
      case "w:tr":
        this.endRow();
        return;
      case "w:tbl":
        this.endTable();
        return;
      default:
        return;
    }
  }

  text(value: string): void {
    if (this.skipped !== undefined) {
      if (!this.skipped.text && value.trim() !== "") this.skipped.text = true;
      return;
    }
    if (this.capture === "text") this.addText(value);
    else if (this.capture === "instruction") {
      const field = this.fields.at(-1);
      if (field !== undefined && !field.result && field.instruction.length < MAX_LINK * 2)
        field.instruction += value;
    }
  }

  end(): BodyContent {
    // Its missing end would have left out all that follows, or made one link of it, and nobody would know.
    if (this.fields.some(({ leftOut, result, link }) => leftOut || !result || link !== undefined))
      throw damagedWord("A field has no end");
    this.flushCarried();
    return { blocks: this.blocks, margins: this.margins };
  }

  // ------------------------------------------------------------------------------- the text itself

  private skip(options: Pick<Skip, "open" | "end"> = {}): void {
    this.skipped = { depth: 1, text: false, ...options };
  }

  private leaveOut(kind: WordLostKind): void {
    // What a table of contents or a file name leaves out is not missed a second time.
    if (!this.leftOut()) this.lost.add(kind);
    this.skip();
  }

  /** Counted once, however many paragraphs, fields and controls a table of contents is made of. */
  private leaveOutContents(): void {
    this.lost.addAt("table_of_contents", this);
  }

  private openInText(name: string, attrs: () => Readonly<Record<string, string>>): void {
    switch (name) {
      case "w:p":
        if (this.paragraph !== undefined) throw damagedWord("A paragraph stands in a paragraph");
        this.paragraph = { format: {}, inlines: [], joined: false };
        return;
      case "w:pPr":
        this.inParagraphProperties = this.paragraph !== undefined;
        return;
      case "w:r":
        this.run = {};
        return;
      case "w:rPr":
        this.inRunProperties = this.run !== undefined;
        return;
      case "w:t":
        if (this.run !== undefined) this.capture = "text";
        return;
      case "w:instrText":
        this.capture = "instruction";
        return;
      case "w:tab":
        if (this.run !== undefined) this.addText(" ");
        return;
      case "w:br": {
        const type = wordAttribute(attrs(), "type");
        if (type === undefined || type === "textWrapping") this.addInline({ kind: "break" });
        return;
      }
      case "w:cr":
        this.addInline({ kind: "break" });
        return;
      case "w:noBreakHyphen":
        this.addText("\u2011");
        return;
      case "w:sym":
        this.addSymbol(attrs());
        return;
      case "w:fldChar":
        this.fieldCharacter(wordAttribute(attrs(), "fldCharType"));
        return;
      case "w:fldSimple": {
        const instruction = wordAttribute(attrs(), "instr") ?? "";
        this.fields.push({ simple: true, instruction, result: false, leftOut: false });
        this.startResult();
        return;
      }
      case "w:hyperlink":
        this.links.push(this.hyperlink(attrs()));
        return;
      case "w:drawing":
      case "w:pict":
        this.drawing = {
          older: name === "w:pict",
          alternative: "",
          pictures: [],
          other: undefined,
          text: false,
        };
        return;
      case "mc:AlternateContent":
        this.alternatives.push({ chosen: false });
        return;
      case "mc:Choice":
      case "mc:Fallback":
        this.alternative(name, attrs);
        return;
      case "w:ins":
      case "w:moveTo":
        this.lost.add("tracked_change");
        return;
      case "w:del":
      case "w:moveFrom":
        this.leaveOut("tracked_change");
        return;
      case "w:object":
        this.embedded();
        return;
      case "w:altChunk":
      case "w:subDoc":
      case "w:control":
        this.leaveOut("embedded_file");
        return;
      case "w:footnoteReference":
      case "w:endnoteReference":
        if (!this.leftOut()) this.lost.add("footnote");
        return;
      case "w:commentReference":
        this.lost.add("comment");
        return;
      case "m:oMath":
      case "m:oMathPara":
        this.leaveOut("equation");
        return;
      case "w:rt":
        // The reading aid above East Asian characters.
        this.skip();
        return;
      case "w:sdt":
        return;
      case "w:sdtPr":
        this.contentControl();
        return;
      case "w:sdtContent":
        this.controlContent();
        return;
      case "w:headerReference":
      case "w:footerReference": {
        const id = attrs()["r:id"];
        if (id !== undefined) this.margins.add(id);
        return;
      }
      case "w:tbl":
        this.startTable();
        return;
      case "w:tr": {
        const table = this.tables.at(-1);
        if (table === undefined) throw damagedWord("A row stands outside a table");
        table.row = [];
        table.rowDeleted = false;
        return;
      }
      case "w:trPr":
        this.inRowProperties = this.tables.at(-1)?.row !== undefined;
        return;
      case "w:tc": {
        const table = this.tables.at(-1);
        if (table?.row === undefined) throw damagedWord("A cell stands outside a row");
        table.span = 1;
        table.continued = false;
        this.targets.push([]);
        return;
      }
      case "w:gridSpan": {
        const table = this.tables.at(-1);
        if (table === undefined) return;
        const value = wordAttribute(attrs(), "val");
        table.span = Math.max(1, Math.min(MAX_COLUMNS, smallNumber(value, 1e9) ?? 1));
        return;
      }
      case "w:vMerge": {
        const table = this.tables.at(-1);
        if (table !== undefined) table.continued = wordAttribute(attrs(), "val") !== "restart";
        return;
      }
      default:
        return;
    }
  }

  private openInParagraphProperties(
    name: string,
    attrs: () => Readonly<Record<string, string>>,
  ): void {
    const paragraph = this.paragraph;
    if (paragraph === undefined) return;
    if (name === "w:pStyle") {
      const style = wordAttribute(attrs(), "val");
      if (style !== undefined) paragraph.style = style;
    } else if (name === "w:del" || name === "w:moveFrom") {
      this.lost.add("tracked_change");
      paragraph.joined = true;
    } else if (name === "w:ins" || name === "w:moveTo") this.lost.add("tracked_change");
    else if (name === "w:headerReference" || name === "w:footerReference") {
      const id = attrs()["r:id"];
      if (id !== undefined) this.margins.add(id);
    } else readParagraphFormat(name, attrs, paragraph.format);
  }

  /** Whether the place being read belongs to a field whose result is left out, or to its instruction. */
  private leftOut(): boolean {
    return this.fields.some(({ result, leftOut }) => leftOut || !result);
  }

  private addInline(inline: Inline): void {
    if (this.paragraph === undefined || this.leftOut()) return;
    if (this.run !== undefined && this.isHidden(this.run)) return;
    this.paragraph.inlines.push(inline);
  }

  private isHidden(run: CharacterFormat): boolean {
    return run.hidden ?? this.styled(run).hidden ?? false;
  }

  /** What the run's character style says, else the paragraph's. */
  private styled(run: CharacterFormat): CharacterFormat {
    const own = run.style === undefined ? {} : this.context.styles.characters(run.style);
    return { ...this.context.styles.paragraph(this.paragraph?.style).characters, ...own };
  }

  /** Bold and italic of a paragraph style and a character style cancel each other out, as in Word. */
  private toggled(run: CharacterFormat, key: "bold" | "italic"): boolean {
    const direct = run[key];
    if (direct !== undefined) return direct;
    const { styles } = this.context;
    const own = run.style === undefined ? false : (styles.characters(run.style)[key] ?? false);
    return own !== (styles.paragraph(this.paragraph?.style).characters[key] ?? false);
  }

  private addText(raw: string): void {
    const { paragraph, run } = this;
    if (paragraph === undefined || run === undefined || this.leftOut()) return;
    const text = raw.replace(CONTROL, "").replace(/\u00ad/g, "");
    if (text === "") return;
    const visible = text.trim() !== "";
    if (this.isHidden(run)) {
      if (visible) this.lost.addAt("hidden_text", paragraph);
      return;
    }
    this.count(text.length);
    if (visible) {
      const styled = this.styled(run);
      if (run.struck ?? styled.struck) this.lost.addAt("strikethrough", paragraph);
      if (run.shifted ?? styled.shifted) this.lost.addAt("raised_lowered", paragraph);
    }
    const link = this.fields.findLast((field) => field.link !== undefined)?.link;
    const target = this.links.at(-1) ?? link;
    paragraph.inlines.push({
      kind: "text",
      text,
      bold: this.toggled(run, "bold"),
      italic: this.toggled(run, "italic"),
      ...(target === undefined ? {} : { link: target }),
    });
  }

  private count(characters: number): void {
    this.characters += characters;
    if (this.characters > this.context.maxCharacters)
      throw new WordFileError("text_too_long", "The text is too long for one document");
  }

  private addSymbol(attributes: Readonly<Record<string, string>>): void {
    const font = (wordAttribute(attributes, "font") ?? "").toLowerCase();
    const code = Number.parseInt(wordAttribute(attributes, "char") ?? "", 16) & 0xff;
    const symbol = SYMBOLS[font]?.[code];
    if (symbol !== undefined) this.addText(symbol);
    else if (!this.leftOut()) this.lost.add("symbol");
  }

  private endParagraph(): void {
    const { paragraph } = this;
    this.paragraph = undefined;
    this.run = undefined;
    if (paragraph === undefined) return;
    if (paragraph.joined) {
      this.carried.push(...paragraph.inlines);
      return;
    }
    const inlines = [...this.carried, ...paragraph.inlines];
    this.carried = [];
    const style = this.context.styles.paragraph(paragraph.style);
    const outline = paragraph.format.outline ?? style.outline ?? 9;
    const list = paragraph.format.list ?? style.list;
    // An empty paragraph counts in its list, too: Word shows its number.
    const number =
      list === undefined || list === "0"
        ? undefined
        : this.context.lists.next(
            list,
            paragraph.format.level ??
              style.level ??
              this.context.lists.levelOfStyle(list, style.ids) ??
              0,
          );
    const filled = inlines.some((inline) => inline.kind !== "text" || inline.text.trim() !== "");
    if (!filled) return;
    if (style.contents) {
      this.leaveOutContents();
      return;
    }
    const heading = outline < 9 && this.tables.length === 0 ? Math.min(outline + 1, 6) : 0;
    if (number !== undefined && (heading > 0 ? number.number !== undefined : !number.plain))
      this.lost.add("numbering");
    this.addBlock({
      kind: "paragraph",
      inlines,
      heading,
      quote: style.quote,
      ...(number === undefined || heading > 0 ? {} : { list: number }),
    } satisfies Paragraph);
  }

  private addBlock(block: Block): void {
    this.targets.at(-1)?.push(block);
  }

  /** A paragraph whose end was deleted, and nothing follows it in its place. */
  private flushCarried(): void {
    if (this.carried.length === 0) return;
    const inlines = this.carried;
    this.carried = [];
    this.addBlock({ kind: "paragraph", inlines, heading: 0, quote: false });
  }

  // ---------------------------------------------------------------------------- fields and links

  private fieldCharacter(type: string | undefined): void {
    if (type === "begin")
      this.fields.push({ simple: false, instruction: "", result: false, leftOut: false });
    else if (type === "separate") {
      if (this.fields.at(-1)?.simple === false) this.startResult();
    } else if (type === "end" && this.fields.at(-1)?.simple === false) this.fields.pop();
  }

  private startResult(): void {
    const outer = this.fields.slice(0, -1).some(({ result, leftOut }) => leftOut || !result);
    const field = this.fields.at(-1);
    if (field === undefined || field.result) return;
    field.result = true;
    const name = /^\s*([A-Za-z]+)/.exec(field.instruction)?.[1]?.toUpperCase() ?? "";
    const kind = CONTENTS_FIELDS.includes(name)
      ? "table_of_contents"
      : PROPERTY_FIELDS.includes(name)
        ? "property_field"
        : undefined;
    if (kind !== undefined) {
      field.leftOut = true;
      if (outer) return;
      if (kind === "table_of_contents") this.leaveOutContents();
      else this.lost.add(kind);
    } else if (name === "HYPERLINK" && !outer) {
      const address = linkAddress(fieldLink(field.instruction) ?? "");
      if (address === undefined) this.lost.add("link");
      else field.link = address;
    }
  }

  private hyperlink(attributes: Readonly<Record<string, string>>): string | undefined {
    const id = attributes["r:id"];
    const anchor = wordAttribute(attributes, "anchor");
    const target = id === undefined ? undefined : this.context.link(id);
    const address =
      target === undefined
        ? undefined
        : linkAddress(
            anchor === undefined || target.includes("#") ? target : `${target}#${anchor}`,
          );
    if (address === undefined && !this.leftOut()) this.lost.add("link");
    return address;
  }

  /** The properties of a content control: whether it is a table of contents, a hint or a person's name. */
  private contentControl(): void {
    let left: WordLostKind | "hint" | undefined;
    this.skip({
      open: (name, attrs) => {
        if (name === "w:docPartGallery") {
          if (wordAttribute(attrs(), "val") === "Table of Contents") left = "table_of_contents";
        } else if (name === "w:showingPlcHdr") left ??= "hint";
        else if (name === "w:dataBinding") {
          const path = wordAttribute(attrs(), "xpath") ?? "";
          if (/properties/i.test(path) && PERSON_PROPERTY.test(path)) left = "property_field";
        }
      },
      end: () => {
        this.control = left;
      },
    });
  }

  private controlContent(): void {
    const left = this.control;
    this.control = undefined;
    if (left === undefined) return;
    if (!this.leftOut()) {
      if (left === "table_of_contents") this.leaveOutContents();
      else if (left !== "hint") this.lost.add(left);
    }
    this.skip();
  }

  // ------------------------------------------------------------------------- pictures and shapes

  private alternative(name: string, attrs: () => Readonly<Record<string, string>>): void {
    const alternative = this.alternatives.at(-1);
    if (alternative === undefined) return;
    const picture = name === "mc:Choice" && PICTURE_ONLY.test(attrs().Requires ?? "");
    if (alternative.chosen || picture) this.skip();
    else alternative.chosen = true;
  }

  private embedded(): void {
    let kind: WordLostKind = "embedded_file";
    this.skip({
      open: (name, attrs) => {
        // The equations of Word 97 to 2003.
        if (name === "o:OLEObject" && /^Equation\./i.test(attrs().ProgID ?? "")) kind = "equation";
      },
      end: () => {
        if (!this.leftOut()) this.lost.add(kind);
      },
    });
  }

  private openInDrawing(
    drawing: OpenDrawing,
    name: string,
    attrs: () => Readonly<Record<string, string>>,
  ): void {
    switch (name) {
      case "mc:AlternateContent":
        this.alternatives.push({ chosen: false });
        return;
      case "mc:Choice":
      case "mc:Fallback":
        this.alternative(name, attrs);
        return;
      case "wp:docPr":
        drawing.alternative = attrs().descr ?? "";
        return;
      case "pic:pic":
        this.picture = { alternative: "", linked: false, cropped: false };
        drawing.pictures.push(this.picture);
        return;
      case "pic:cNvPr":
        if (this.picture !== undefined) this.picture.alternative = attrs().descr ?? "";
        return;
      case "a:blip": {
        if (this.picture === undefined) return;
        const { "r:embed": embedded, "r:link": linked } = attrs();
        if (embedded !== undefined && embedded !== "") this.picture.relationship = embedded;
        else if (linked !== undefined) this.picture.linked = true;
        return;
      }
      case "a:srcRect": {
        const cut = attrs();
        if (this.picture !== undefined && ["l", "t", "r", "b"].some((side) => isCut(cut[side])))
          this.picture.cropped = true;
        return;
      }
      case "v:imagedata": {
        const { "r:id": id, "r:href": linked, cropleft, croptop, cropright, cropbottom } = attrs();
        drawing.pictures.push({
          alternative: drawing.alternative,
          linked: id === undefined && linked !== undefined,
          cropped: [cropleft, croptop, cropright, cropbottom].some(isCut),
          ...(id === undefined ? {} : { relationship: id }),
        });
        return;
      }
      case "v:shape":
      case "v:rect":
      case "v:roundrect":
      case "v:oval":
      case "v:line":
      case "v:polyline":
      case "v:arc":
      case "v:curve": {
        const { alt, "o:hr": rule } = attrs();
        drawing.alternative = alt ?? "";
        // The line that Word draws for three hyphens.
        if (rule !== "t" && rule !== "true") drawing.other ??= "shape";
        return;
      }
      case "v:shapetype":
        this.skip();
        return;
      // The strict variant writes shapes in the namespace of the drawing around them.
      case "wps:wsp":
      case "wp:wsp":
        drawing.other ??= "shape";
        return;
      case "wps:txbx":
      case "wp:txbx":
      case "v:textbox":
        this.skip({
          end: (hadText) => {
            if (hadText) drawing.text = true;
          },
        });
        return;
      case "c:chart":
      case "cx:chart":
        drawing.other = "chart";
        return;
      case "dgm:relIds":
        drawing.other = "diagram";
        return;
      default:
        return;
    }
  }

  private endDrawing(): void {
    const { drawing } = this;
    this.drawing = undefined;
    this.picture = undefined;
    if (drawing === undefined || this.leftOut()) return;
    if (this.run !== undefined && this.isHidden(this.run)) {
      this.lost.addAt("hidden_text", this.paragraph);
      return;
    }
    for (const picture of drawing.pictures) {
      if (picture.relationship === undefined) {
        this.lost.add(picture.linked ? "picture_linked" : "picture_broken");
        continue;
      }
      const found = this.context.picture(picture.relationship);
      if ("lost" in found) {
        this.lost.add(found.lost);
        continue;
      }
      if (picture.cropped) this.lost.add("picture_cropped");
      const alt = alternativeText(picture.alternative) || alternativeText(drawing.alternative);
      this.addInline({ kind: "picture", address: found.address, alt });
    }
    if (drawing.text) this.lost.add("text_box");
    else if (drawing.other !== undefined && (drawing.pictures.length === 0 || !drawing.older))
      this.lost.add(drawing.other);
    else if (drawing.pictures.length === 0 && !drawing.older) this.lost.add("shape");
  }

  // ------------------------------------------------------------------------------------- tables

  private startTable(): void {
    if (this.paragraph !== undefined) throw damagedWord("A table stands in a paragraph");
    if (this.tables.length >= MAX_TABLE_DEPTH) throw damagedWord("Too many tables in tables");
    this.flushCarried();
    this.tables.push({
      rows: [],
      row: undefined,
      rowDeleted: false,
      span: 1,
      continued: false,
      uneven: false,
    });
  }

  private deleteRow(): void {
    const table = this.tables.at(-1);
    if (table === undefined) return;
    table.rowDeleted = true;
    this.lost.add("tracked_change");
  }

  private padRow(columns: string | undefined): void {
    const count = Math.min(MAX_COLUMNS, smallNumber(columns, 1e9) ?? 0);
    const row = this.tables.at(-1)?.row;
    for (let column = 0; column < count; column++) row?.push([]);
  }

  private endCell(): void {
    this.flushCarried();
    const table = this.tables.at(-1);
    const blocks = this.targets.pop() ?? [];
    if (table?.row === undefined) return;
    table.row.push(blocks);
    if (table.span > 1 || table.continued) table.uneven = true;
    for (let column = 1; column < table.span; column++) table.row.push([]);
  }

  private endRow(): void {
    const table = this.tables.at(-1);
    if (table?.row === undefined) return;
    if (table.row.length > MAX_CELLS_PER_ROW) throw damagedWord("A row has too many cells");
    if (!table.rowDeleted && table.row.length > 0) table.rows.push(table.row);
    table.row = undefined;
  }

  private endTable(): void {
    const table = this.tables.pop();
    if (table === undefined) return;
    const cells = table.rows.flat();
    const [only] = cells;
    if (cells.every((cell) => cell.length === 0)) return;
    if (cells.length === 1 && only !== undefined) {
      // A frame around a note. In a cell it is just its text.
      for (const block of only) this.addBlock(block);
      return;
    }
    // Every row is filled up to the longest one, whatever little the file says about it.
    this.count(table.rows.length * table.rows.reduce((most, row) => Math.max(most, row.length), 0));
    if (table.uneven || this.tables.length > 0) this.lost.add("table_layout");
    this.addBlock({ kind: "table", rows: table.rows });
  }
}

/** Whether a side of a picture is cut off: thousandths of a percent, a fraction or a length. */
function isCut(value: string | undefined): boolean {
  return value !== undefined && Number.parseFloat(value) > 0;
}
