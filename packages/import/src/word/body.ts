import type { WordLostKind } from "@c4visual/api-contract";
import { safeHref } from "@c4visual/markdown";
import { scriptOf } from "../scripts";
import type { Block, Inline, Paragraph, TextInline } from "./blocks";
import { damagedWord, WordFileError } from "./errors";
import type { LostContent } from "./lost";
import type { Lists } from "./numbering";
import { parseWordXml, wordAttribute } from "./package";
import {
  type CharacterFormat,
  onOff,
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
  /**
   * For a text that is searched and never edited: a merged cell repeats what stands in it, and a raised figure is written as one, because 10³ is not 103.
   * Without it both are as a person goes on writing: empty cells, and figures on the line.
   */
  readonly isForReading?: boolean;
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

/** The signs of an alphabet from `code` on. */
function letters(code: number, signs: string): Record<number, string> {
  return Object.fromEntries([...signs].map((sign, at) => [code + at, sign]));
}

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
    ...letters(0x41, "ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ"),
    ...letters(0x61, "αβχδεφγηιϕκλμνοπθρστυϖωξψζ"),
    // Digits, brackets and most signs are what they are in any font.
    ...Object.fromEntries(
      [..."!#%&()+,./0123456789:;<=>?[]_{|}"].map((sign) => [sign.charCodeAt(0), sign]),
    ),
    42: "∗",
    45: "−",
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
  "TEMPLATE",
];
/** Properties that name a person or a path, as content controls and the fields `DOCPROPERTY` and `INFO` do. */
const PERSON_PROPERTY =
  /creator|lastModifiedBy|lastSavedBy|author|manager|fileName|directory|template/i;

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

/**
 * What this reader finds its way in when Word offers a newer and an older way to say the same
 * (`mc:AlternateContent`): shapes, groups, charts and the like. For anything else, such as an emoji, ink or a
 * 3D model, the older way is a character or a picture.
 */
const UNDERSTOOD = /^(?:wps|wpg|wpc|wp14|w14|w15|a14|c14|cx\d*)$/;

/** Fields that show nothing, so nothing is missed without a result. */
const SILENT_FIELDS = ["XE", "TC", "TA", "RD", "SET", "ASK", "FILLIN", "PRIVATE", "ADVANCE"];
/** Fields in fields. Word stops at twenty. */
const MAX_FIELD_DEPTH = 50;

interface Field {
  /** Whether the field is one element (`w:fldSimple`) or spans runs. */
  readonly simple: boolean;
  instruction: string;
  result: boolean;
  /** Its result is left out. */
  leftOut: boolean;
  /** Whether it was counted that it is left out. */
  counted: boolean;
  /** Whether the result showed anything. */
  shown: boolean;
  link?: LinkTarget;
  /** A box to tick or a list to choose from, of the forms before Word 2007. */
  form?: { ticked?: boolean; readonly entries: string[]; chosen?: number; preset: number };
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
  /** Why the row is left out. */
  rowLeftOut: "deleted" | "hidden" | undefined;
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
  readonly pictures: OpenPicture[];
  other: WordLostKind | undefined;
  /** Shapes that show neither a text nor a picture. */
  shapes: number;
  /** Whether a text box in it has a text. */
  text: boolean;
  /** The text boxes being read: the pictures before each, and whether it has a text. */
  readonly boxes: { readonly pictures: number; text: boolean }[];
  /** Drawings in its text boxes: their pictures are its own. */
  depth: number;
}

interface OpenPicture {
  alternative: string;
  relationship?: string;
  linked: boolean;
  cropped: boolean;
  /** It stands in a hidden run of a text box. */
  readonly hidden: boolean;
}

/** What to do with the elements that are passed over, and at their end. */
interface Skip {
  depth: number;
  text: boolean;
  open?: (name: string, attrs: () => Readonly<Record<string, string>>) => void;
  end?: (hadText: boolean) => void;
}

interface LinkTarget {
  readonly address: string;
  /** Whether a user name or a password was taken out of it. */
  readonly hadSignIn: boolean;
  /** With a password, how a text that shows the address may write the two: `erika:geheim@`. */
  readonly signIns: readonly string[];
}

/**
 * The address of a link a browser may open, written so that it cannot leave its place in Markdown. A user name and a
 * password in it stay out: the text goes into git, where nobody gets them out again.
 */
function linkTarget(address: string): LinkTarget | undefined {
  const href = safeHref(address.trim());
  if (href === undefined) return undefined;
  const url = new URL(href);
  const hadSignIn = url.username !== "" || url.password !== "";
  const asWritten = /\/\/([^/?#]*@)/.exec(address)?.[1] ?? "";
  const signIns = [asWritten, unescaped(asWritten), `${url.username}:${url.password}@`];
  const hadPassword = url.password !== "";
  url.username = "";
  url.password = "";
  const written = url.href.replace(
    /[\s()<>|\\`]/g,
    (character) => `%${character.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()}`,
  );
  if (written.length > MAX_LINK) return undefined;
  return { address: written, hadSignIn, signIns: hadPassword ? signIns : [] };
}

function unescaped(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The text of one link without `words`, which may run over several of its parts. A link always keeps something to be seen. */
function withoutWords(parts: readonly TextInline[], words: readonly string[]): TextInline[] {
  const text = parts.map((part) => part.text).join("");
  const isCut = new Set<number>();
  for (const word of words) {
    if (word === "") continue;
    for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length))
      for (let sign = 0; sign < word.length; sign++) isCut.add(at + sign);
  }
  if (isCut.size === 0) return [...parts];
  let start = 0;
  const left = parts.flatMap((part): TextInline[] => {
    const from = start;
    start += part.text.length;
    const kept = part.text
      .split("")
      .filter((_, at) => !isCut.has(from + at))
      .join("");
    return kept === "" ? [] : [{ ...part, text: kept }];
  });
  const [first] = parts;
  const isSeen = left.some((part) => part.text.trim() !== "");
  return isSeen || first === undefined ? left : [{ ...first, text: first.link ?? "" }];
}

/** {@link linkTarget} for a reader that does not say what it took out. */
export const linkAddress = (address: string): string | undefined => linkTarget(address)?.address;

/** The start of a path; "/SCWM/MON" is a transaction, and "A: Maske" a sentence. */
const PATH_START =
  /^(?:[a-z]:[\\/]|\\\\|~?\/(?:users|home|volumes|private|mnt|media|tmp|var)\/|[a-z][\w+.-]*:\/\/)/i;
/** The end of a file's name; "Export als .png" is none. */
const PICTURE_FILE = /\S\.(?:png|jpe?g|gif|bmp|emf|wmf|tiff?|webp|svg|heic)$/i;

/** A picture's alternative text; older versions of Word wrote the name or the path of the picture's file there. */
function alternativeText(text: string | undefined): string {
  const clean = (text ?? "").replace(CONTROL, "").replace(/\s+/g, " ").trim();
  if (PATH_START.test(clean) || PICTURE_FILE.test(clean)) return "";
  return [...clean].slice(0, MAX_ALTERNATIVE_TEXT).join("").trim();
}

/** The address of a `HYPERLINK` field with the place in it. */
function fieldLink(instruction: string): string | undefined {
  const match = /^\s*HYPERLINK\s+(?:"([^"]*)"|([^\s\\"]\S*))/i.exec(instruction);
  const address = match?.[1] ?? match?.[2];
  const place = /\\l\s+"([^"]+)"/i.exec(instruction)?.[1];
  return address === undefined || address === "" ? undefined : withPlace(address, place);
}

function withPlace(address: string, place: string | undefined): string {
  return place === undefined || address.includes("#") ? address : `${address}#${place}`;
}

function fieldName(instruction: string): string {
  return /^\s*([A-Za-z]+)/.exec(instruction)?.[1]?.toUpperCase() ?? "";
}

/** Whether a field shows a person or a path from the file's properties. */
function isPropertyField(instruction: string): boolean {
  const name = fieldName(instruction);
  if (PROPERTY_FIELDS.includes(name)) return true;
  if (name !== "DOCPROPERTY" && name !== "INFO") return false;
  return PERSON_PROPERTY.test(/^\s*[A-Za-z]+\s+([^\\]*)/.exec(instruction)?.[1] ?? "");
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
  /** The properties being read (`w:pPr`, `w:rPr`, `w:trPr`), and how many elements are open in them. */
  private properties: { readonly of: "paragraph" | "run" | "row"; depth: number } | undefined;
  /** The runs being read: a reading aid above characters holds runs in a run. */
  private readonly runs: CharacterFormat[] = [];
  private capture: "text" | "instruction" | undefined;
  private readonly fields: Field[] = [];
  private readonly links: (LinkTarget | undefined)[] = [];
  /** What was taken out of the address of a link, by each text that is part of it. */
  private readonly signIns = new WeakMap<Inline, readonly string[]>();
  private readonly alternatives: { chosen: boolean; readonly skipped: boolean }[] = [];
  /** The content controls being read, whether the content of each is left out, and whether that was counted. */
  private readonly controls: { readonly isLeftOut: boolean; readonly isCounted: boolean }[] = [];
  /** How many of them are left out, and how many of those are counted: asked for every text, however deep it stands. */
  private controlsLeftOut = 0;
  private controlsCounted = 0;
  private inBoxText = false;
  private boxRunHidden = false;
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
    if (name === "mc:AlternateContent") this.alternatives.push({ chosen: false, skipped: false });
    else if (name === "mc:Choice" || name === "mc:Fallback") this.alternative(name, attrs);
    else if (this.drawing !== undefined) this.openInDrawing(this.drawing, name, attrs);
    else if (BEFORE_CHANGE.has(name)) {
      this.missMark("tracked_change");
      this.skip();
    } else if (this.properties !== undefined) {
      this.properties.depth++;
      if (this.properties.of === "paragraph") this.openInParagraphProperties(name, attrs);
      else if (this.properties.of === "row") this.openInRowProperties(name, attrs);
      else if (this.run !== undefined) readCharacterFormat(name, attrs, this.run);
    } else this.openInText(name, attrs);
  }

  private get run(): CharacterFormat | undefined {
    return this.runs.at(-1);
  }

  close(name: string): void {
    if (this.skipped !== undefined) {
      if (--this.skipped.depth > 0) return;
      const { end, text } = this.skipped;
      this.skipped = undefined;
      end?.(text);
      return;
    }
    if (name === "mc:AlternateContent") {
      const alternative = this.alternatives.pop();
      if (alternative?.skipped === true && !alternative.chosen) this.miss("shape");
      return;
    }
    if (name === "mc:Choice" || name === "mc:Fallback") return;
    if (this.drawing !== undefined) {
      this.closeInDrawing(this.drawing, name);
      return;
    }
    if (this.properties !== undefined) {
      // What was opened as a property ends as one: a stray cell in there must not end the cell around it.
      if (this.properties.depth-- === 0) this.properties = undefined;
      return;
    }
    switch (name) {
      case "w:p":
        this.endParagraph();
        return;
      case "w:r":
        this.runs.pop();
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
        while (this.fields.length > 0 && this.endField()?.simple !== true);
        return;
      case "w:sdtContent":
        this.endControl();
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
    if (this.drawing !== undefined) {
      const box = this.drawing.boxes.at(-1);
      if (box !== undefined && this.inBoxText && value.trim() !== "") box.text = true;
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
    this.miss(kind);
    this.skip();
  }

  /** Counts what the text lacks here, unless nothing of this place was to be in it. */
  private miss(kind: WordLostKind): void {
    if (!this.leftOut()) this.lost.add(kind);
  }

  /**
   * Counts a change or a comment, unless the place it stands in is counted as a whole. An instruction of a field and a
   * hint are not: nothing else would tell of a comment there.
   */
  private missMark(kind: "tracked_change" | "comment"): void {
    const isCounted =
      this.controlsCounted > 0 || this.fields.some(({ counted }) => counted) || this.inLeftOutRow();
    if (!isCounted) this.lost.add(kind);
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
        if (this.paragraph !== undefined) this.properties = { of: "paragraph", depth: 0 };
        return;
      case "w:r":
        this.runs.push({});
        return;
      case "w:rPr":
        if (this.run !== undefined) this.properties = { of: "run", depth: 0 };
        return;
      case "w:t":
        if (this.run !== undefined) this.capture = "text";
        return;
      case "w:instrText":
        this.capture = "instruction";
        return;
      case "w:tab":
      case "w:ptab":
        if (this.run !== undefined) this.addText(" ");
        return;
      case "w:br": {
        const type = wordAttribute(attrs(), "type");
        if (type === undefined || type === "textWrapping") this.addInline({ kind: "break" });
        else this.addText(" ");
        return;
      }
      case "w:cr":
        this.addInline({ kind: "break" });
        return;
      case "w:noBreakHyphen":
        this.addText("\u2011");
        return;
      case "w:sym":
        this.addSymbol(
          wordAttribute(attrs(), "font") ?? "",
          Number.parseInt(wordAttribute(attrs(), "char") ?? "", 16),
        );
        return;
      case "w:fldChar":
        this.fieldCharacter(wordAttribute(attrs(), "fldCharType"));
        return;
      case "w:fldSimple": {
        const instruction = wordAttribute(attrs(), "instr") ?? "";
        this.startField(true, instruction);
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
          shapes: 0,
          text: false,
          boxes: [],
          depth: 0,
        };
        return;
      case "w:checkBox":
      case "w:ddList":
      case "w:default":
      case "w:checked":
      case "w:result":
      case "w:listEntry":
        this.formField(name, attrs());
        return;
      case "w:ins":
      case "w:moveTo":
        this.missMark("tracked_change");
        return;
      case "w:del":
      case "w:moveFrom":
        this.missMark("tracked_change");
        this.skip({
          // A field may end in a text that was deleted.
          open: (inside, attributes) => {
            if (inside === "w:fldChar")
              this.fieldCharacter(wordAttribute(attributes(), "fldCharType"));
          },
        });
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
        this.miss("footnote");
        return;
      case "w:commentReference":
        this.missMark("comment");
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
        // One without a content must not speak for the next.
        this.control = undefined;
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
        if (table.row !== undefined) throw damagedWord("A row stands in a row");
        table.row = [];
        table.rowLeftOut = undefined;
        return;
      }
      case "w:trPr":
        if (this.tables.at(-1)?.row !== undefined) this.properties = { of: "row", depth: 0 };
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
      this.missMark("tracked_change");
      paragraph.joined = true;
    } else if (name === "w:ins" || name === "w:moveTo") this.missMark("tracked_change");
    else if (name === "w:headerReference" || name === "w:footerReference") {
      const id = attrs()["r:id"];
      if (id !== undefined) this.margins.add(id);
    } else readParagraphFormat(name, attrs, paragraph.format);
  }

  private openInRowProperties(name: string, attrs: () => Readonly<Record<string, string>>): void {
    const table = this.tables.at(-1);
    if (table?.row === undefined) return;
    if (name === "w:del") {
      this.missMark("tracked_change");
      table.rowLeftOut = "deleted";
    } else if (name === "w:ins") this.missMark("tracked_change");
    else if (name === "w:hidden" && onOff(attrs())) {
      // Also in a hint, which is not counted itself.
      if (this.controlsCounted === 0 && !this.inLeftOutRow()) this.lost.add("hidden_text");
      table.rowLeftOut ??= "hidden";
    } else if (name === "w:gridBefore")
      addCells(
        table.row,
        Math.min(MAX_COLUMNS, smallNumber(wordAttribute(attrs(), "val"), 1e9) ?? 0),
      );
  }

  /**
   * Whether the place being read belongs to a field whose result is left out, or to its instruction, to a content control
   * that is left out, or to a deleted or hidden row.
   */
  private leftOut(): boolean {
    return this.inLeftOutContent() || this.inLeftOutRow();
  }

  private inLeftOutContent(): boolean {
    return (
      this.controlsLeftOut > 0 || this.fields.some(({ result, leftOut }) => leftOut || !result)
    );
  }

  private inLeftOutRow(): boolean {
    return this.tables.some(({ rowLeftOut }) => rowLeftOut !== undefined);
  }

  private showsResult(): void {
    for (const field of this.fields) field.shown = true;
  }

  private addInline(inline: Inline): void {
    if (this.paragraph === undefined || this.leftOut()) return;
    if (this.run !== undefined && this.isHidden(this.run)) return;
    this.showsResult();
    this.paragraph.inlines.push(inline);
  }

  private isHidden(run: CharacterFormat): boolean {
    return this.toggled(run, "hidden");
  }

  /** What the run's character style says, else the paragraph's. */
  private styled(run: CharacterFormat): CharacterFormat {
    const own = run.style === undefined ? {} : this.context.styles.characters(run.style);
    return { ...this.context.styles.paragraph(this.paragraph?.style).characters, ...own };
  }

  /** Bold, italic and hidden of a paragraph style and a character style cancel each other out, as in Word. */
  private toggled(run: CharacterFormat, key: "bold" | "italic" | "hidden"): boolean {
    const direct = run[key];
    if (direct !== undefined) return direct;
    const { styles } = this.context;
    const own = run.style === undefined ? false : (styles.characters(run.style)[key] ?? false);
    return own !== (styles.paragraph(this.paragraph?.style).characters[key] ?? false);
  }

  /** `sign`: a character of a symbol font that was looked up before. */
  private addText(raw: string, sign = false): void {
    const { paragraph, run } = this;
    if (paragraph === undefined || run === undefined || this.leftOut()) return;
    const written = raw.replace(CONTROL, "").replace(/\u00ad/g, "");
    const text = sign ? written : this.signs(written, run);
    if (text === "") return;
    const visible = text.trim() !== "";
    if (this.isHidden(run)) {
      if (visible) this.lost.addAt("hidden_text", paragraph);
      return;
    }
    this.count(text.length);
    let shift: CharacterFormat["shifted"] = false;
    if (visible) {
      const styled = this.styled(run);
      if (run.struck ?? styled.struck) this.lost.addAt("strikethrough", paragraph);
      shift = run.shifted ?? styled.shifted ?? false;
      if (shift !== false) this.lost.addAt("raised_lowered", paragraph);
    }
    this.showsResult();
    const target = this.linkHere();
    const inline: Inline = {
      kind: "text",
      text: shift && this.context.isForReading ? scriptOf(text, shift === "raised") : text,
      bold: this.toggled(run, "bold"),
      italic: this.toggled(run, "italic"),
      ...(target === undefined ? {} : { link: target.address }),
    };
    if (target !== undefined && target.signIns.length > 0) this.signIns.set(inline, target.signIns);
    paragraph.inlines.push(inline);
  }

  private linkHere(): LinkTarget | undefined {
    return this.links.at(-1) ?? this.fields.findLast((field) => field.link !== undefined)?.link;
  }

  /** The text with the signs that a symbol font shows for its letters. */
  private signs(text: string, run: CharacterFormat): string {
    const font = run.symbols ?? this.styled(run).symbols ?? "";
    if (font === "" && !/[\uf000-\uf0ff]/.test(text)) return text;
    return text.replace(font === "" ? /[\uf000-\uf0ff]/g : /[^\s\u0100-\uefff]/g, (letter) => {
      const sign = SYMBOLS[font]?.[letter.charCodeAt(0) & 0xff];
      if (sign === undefined) this.lost.addAt("symbol", this.paragraph);
      return sign ?? "";
    });
  }

  private count(characters: number): void {
    this.characters += characters;
    if (this.characters > this.context.maxCharacters)
      throw new WordFileError("text_too_long", "The text is too long for one document");
  }

  private addSymbol(font: string, code: number): void {
    const symbol = SYMBOLS[font.toLowerCase()]?.[code & 0xff];
    if (symbol !== undefined) this.addText(symbol, true);
    else this.miss("symbol");
  }

  private endParagraph(): void {
    const { paragraph } = this;
    this.paragraph = undefined;
    if (paragraph === undefined) return;
    if (paragraph.joined) {
      // One by one: a paragraph may hold more of them than a call takes arguments.
      for (const inline of paragraph.inlines) this.carried.push(inline);
      return;
    }
    const inlines = this.withoutSignIns([...this.carried, ...paragraph.inlines]);
    this.carried = [];
    const style = this.context.styles.paragraph(paragraph.style);
    const outline = paragraph.format.outline ?? style.outline ?? 9;
    const list = paragraph.format.list ?? style.list;
    // An empty paragraph counts in its list, too: Word shows its number. So does one in a hidden row, but not
    // one in a deleted row.
    const number =
      list === undefined || list === "0" || this.inDeletedRow()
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
    // In the cell of a table it is written as a text (markdown.ts); in a frame it stays a heading.
    const heading = outline < 9 ? Math.min(outline + 1, 6) : 0;
    // A heading in the cell of a table is a text with its number; one in a frame is seen to in `endTable`.
    const numbered = heading === 0 || this.tables.length > 0;
    if (number !== undefined && (numbered ? !number.plain : number.number !== undefined))
      this.lost.add("numbering");
    this.addBlock({
      kind: "paragraph",
      inlines,
      heading,
      quote: style.quote,
      ...(number === undefined || !numbered ? {} : { list: number }),
    } satisfies Paragraph);
  }

  private inDeletedRow(): boolean {
    return this.tables.some(({ rowLeftOut }) => rowLeftOut === "deleted");
  }

  private addBlock(block: Block): void {
    this.targets.at(-1)?.push(block);
  }

  /** A paragraph whose end was deleted, and nothing follows it in its place. */
  private flushCarried(): void {
    if (this.carried.length === 0) return;
    const inlines = this.withoutSignIns(this.carried);
    this.carried = [];
    this.addBlock({ kind: "paragraph", inlines, heading: 0, quote: false });
  }

  // ---------------------------------------------------------------------------- fields and links

  private fieldCharacter(type: string | undefined): void {
    if (type === "begin") this.startField(false, "");
    else if (type === "separate") {
      if (this.fields.at(-1)?.simple === false) this.startResult();
    } else if (type === "end" && this.fields.at(-1)?.simple === false) this.endField();
  }

  private startField(simple: boolean, instruction: string): void {
    if (this.fields.length >= MAX_FIELD_DEPTH) throw damagedWord("Too many fields in fields");
    this.fields.push({
      simple,
      instruction,
      result: false,
      leftOut: false,
      counted: false,
      shown: false,
    });
  }

  /** What a box to tick or a list to choose from says about itself. */
  private formField(name: string, attributes: Readonly<Record<string, string>>): void {
    const field = this.fields.at(-1);
    if (field === undefined || field.result) return;
    if (name === "w:checkBox" || name === "w:ddList") {
      field.form = { entries: [], preset: 0 };
      return;
    }
    const { form } = field;
    if (form === undefined) return;
    const value = wordAttribute(attributes, "val");
    if (name === "w:listEntry") form.entries.push(value ?? "");
    else if (name === "w:result") form.chosen = smallNumber(value, 1000) ?? 0;
    else if (name === "w:checked") form.ticked = onOff(attributes);
    else {
      form.ticked ??= onOff(attributes);
      form.preset = smallNumber(value, 1000) ?? 0;
    }
  }

  /** Ends the innermost field. One without a result in the file says itself what it shows. */
  private endField(): Field | undefined {
    const field = this.fields.pop();
    if (field === undefined || field.shown || field.leftOut || this.leftOut()) return field;
    const { instruction, form } = field;
    const name = fieldName(instruction);
    const argument = /^\s*[A-Za-z]+\s+(.*)$/s.exec(instruction)?.[1]?.trim() ?? "";
    if (name === "FORMCHECKBOX") this.addText(form?.ticked === true ? "☒" : "☐");
    else if (name === "FORMDROPDOWN") this.addText(form?.entries[form.chosen ?? form.preset] ?? "");
    else if (field.result) return field;
    else if (name === "SYMBOL") {
      const code = /^(0x[0-9a-f]+|\d+)/i.exec(argument)?.[1];
      this.addSymbol(/\\f\s+"([^"]*)"/i.exec(argument)?.[1] ?? "", Number(code));
    } else if (name === "MACROBUTTON") this.addText(argument.replace(/^\S+\s*/, ""));
    else if (name === "EQ") this.lost.add("equation");
    else if (CONTENTS_FIELDS.includes(name)) this.leaveOutContents();
    else if (isPropertyField(instruction)) this.lost.add("property_field");
    else if (name !== "" && !SILENT_FIELDS.includes(name)) this.lost.add("field");
    return field;
  }

  private startResult(): void {
    const field = this.fields.at(-1);
    if (field === undefined || field.result) return;
    // Whether what is around the field is left out: the field itself still counts as its instruction.
    this.fields.pop();
    // Not the row: a field may go on behind it, and what it leaves out there must be counted.
    const outer = this.inLeftOutContent();
    this.fields.push(field);
    field.result = true;
    const name = fieldName(field.instruction);
    const kind = CONTENTS_FIELDS.includes(name)
      ? "table_of_contents"
      : isPropertyField(field.instruction)
        ? "property_field"
        : undefined;
    if (kind !== undefined) {
      field.leftOut = true;
      if (outer) return;
      field.counted = true;
      if (kind === "table_of_contents") this.leaveOutContents();
      else this.lost.add(kind);
    } else if (name === "HYPERLINK" && !outer) {
      const target = this.linkTo(fieldLink(field.instruction), (lost) => this.lost.add(lost));
      if (target !== undefined) field.link = target;
    }
  }

  private hyperlink(attributes: Readonly<Record<string, string>>): LinkTarget | undefined {
    const id = attributes["r:id"];
    const anchor = wordAttribute(attributes, "anchor");
    const target = id === undefined ? undefined : this.context.link(id);
    return this.linkTo(target === undefined ? undefined : withPlace(target, anchor));
  }

  /** Where a link in the text leads, and what is lost of it. */
  private linkTo(
    address: string | undefined,
    count = (lost: WordLostKind) => this.miss(lost),
  ): LinkTarget | undefined {
    const target = address === undefined ? undefined : linkTarget(address);
    if (target === undefined) count("link");
    else if (target.hadSignIn) count("link_sign_in");
    return target;
  }

  /** A link often shows its own address: a password that is taken out of the one must not stay in the other. */
  private withoutSignIns(inlines: Inline[]): Inline[] {
    const clean: Inline[] = [];
    for (let at = 0; at < inlines.length; ) {
      const words = this.signIns.get(inlines[at] as Inline);
      const parts: TextInline[] = [];
      for (let next = inlines[at]; words !== undefined && next?.kind === "text"; ) {
        if (this.signIns.get(next) !== words) break;
        parts.push(next);
        next = inlines[at + parts.length];
      }
      if (words === undefined) clean.push(inlines[at] as Inline);
      else for (const part of withoutWords(parts, words)) clean.push(part);
      at += Math.max(1, parts.length);
    }
    return clean;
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
    const isCounted = left !== undefined && left !== "hint" && !this.leftOut();
    if (isCounted) {
      if (left === "table_of_contents") this.leaveOutContents();
      else this.lost.add(left);
    }
    // Read all the same: the control may stand around a cell, whose place in the row stays.
    const isLeftOut = left !== undefined;
    this.controls.push({ isLeftOut, isCounted });
    if (isLeftOut) this.controlsLeftOut++;
    if (isCounted) this.controlsCounted++;
  }

  private endControl(): void {
    const control = this.controls.pop();
    if (control?.isLeftOut) this.controlsLeftOut--;
    if (control?.isCounted) this.controlsCounted--;
  }

  // ------------------------------------------------------------------------- pictures and shapes

  private alternative(name: string, attrs: () => Readonly<Record<string, string>>): void {
    const alternative = this.alternatives.at(-1);
    if (alternative === undefined) return;
    const understood =
      name === "mc:Fallback" ||
      (attrs().Requires ?? "").split(/\s+/).every((prefix) => UNDERSTOOD.test(prefix));
    if (!alternative.chosen && understood) {
      alternative.chosen = true;
      return;
    }
    if (!understood) this.alternatives.splice(-1, 1, { ...alternative, skipped: true });
    this.skip();
  }

  private embedded(): void {
    let kind: WordLostKind = "embedded_file";
    this.skip({
      open: (name, attrs) => {
        // The equations of Word 97 to 2003.
        if (name === "o:OLEObject" && /^Equation\./i.test(attrs().ProgID ?? "")) kind = "equation";
      },
      end: () => {
        this.miss(kind);
      },
    });
  }

  private openInDrawing(
    drawing: OpenDrawing,
    name: string,
    attrs: () => Readonly<Record<string, string>>,
  ): void {
    switch (name) {
      case "w:drawing":
      case "w:pict":
        drawing.depth++;
        return;
      case "w:r":
        this.boxRunHidden = false;
        return;
      case "w:vanish":
        this.boxRunHidden = onOff(attrs());
        return;
      case "w:t":
        this.inBoxText = !this.boxRunHidden;
        return;
      case "w:del":
      case "w:moveFrom":
        this.skip();
        return;
      case "a:hlinkClick":
        // The link of a picture.
        if (!this.leftOut()) this.lost.addAt("link", drawing);
        return;
      case "wp:docPr":
        drawing.alternative = attrs().descr ?? "";
        return;
      case "pic:pic":
        this.picture = {
          alternative: drawing.alternative,
          linked: false,
          cropped: false,
          hidden: this.boxRunHidden,
        };
        drawing.pictures.push(this.picture);
        return;
      case "pic:cNvPr":
        if (this.picture !== undefined && alternativeText(attrs().descr) !== "")
          this.picture.alternative = attrs().descr ?? "";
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
        drawing.shapes--;
        drawing.pictures.push({
          alternative: drawing.alternative,
          hidden: this.boxRunHidden,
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
        if (rule !== "t" && rule !== "true") drawing.shapes++;
        return;
      }
      case "v:shapetype":
        this.skip();
        return;
      // The strict variant writes shapes in the namespace of the drawing around them.
      case "wps:wsp":
      case "wp:wsp":
        drawing.shapes++;
        return;
      case "wps:txbx":
      case "wp:txbx":
      case "v:textbox":
        drawing.shapes--;
        drawing.boxes.push({ pictures: drawing.pictures.length, text: false });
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

  private closeInDrawing(drawing: OpenDrawing, name: string): void {
    switch (name) {
      case "w:drawing":
      case "w:pict":
        if (drawing.depth-- === 0) this.endDrawing();
        return;
      case "w:t":
        this.inBoxText = false;
        return;
      case "pic:pic":
        this.picture = undefined;
        return;
      case "wps:txbx":
      case "wp:txbx":
      case "v:textbox": {
        const box = drawing.boxes.pop();
        if (box === undefined) return;
        if (box.text) drawing.text = true;
        else if (box.pictures === drawing.pictures.length) drawing.shapes++;
        return;
      }
      default:
        return;
    }
  }

  private endDrawing(): void {
    const { drawing } = this;
    this.boxRunHidden = false;
    this.drawing = undefined;
    this.picture = undefined;
    if (drawing === undefined || this.leftOut()) return;
    if (this.run !== undefined && this.isHidden(this.run)) {
      this.lost.addAt("hidden_text", this.paragraph);
      return;
    }
    for (const picture of drawing.pictures) this.addPicture(picture);
    if (drawing.text) this.lost.add("text_box");
    if (drawing.other !== undefined) this.lost.add(drawing.other);
    // Nothing that is known, so something a reader sees and this one does not.
    const unknown =
      !drawing.older &&
      !drawing.text &&
      drawing.pictures.length === 0 &&
      drawing.other === undefined;
    if (drawing.shapes > 0 || unknown) this.lost.add("shape");
  }

  private addPicture(picture: OpenPicture): void {
    if (picture.hidden) {
      this.lost.addAt("hidden_text", this.paragraph);
      return;
    }
    if (picture.relationship === undefined) {
      this.lost.add(picture.linked ? "picture_linked" : "picture_broken");
      return;
    }
    const found = this.context.picture(picture.relationship);
    if ("lost" in found) {
      this.lost.add(found.lost);
      return;
    }
    if (picture.cropped) this.lost.add("picture_cropped");
    // A picture is written without the link around it.
    if (this.linkHere() !== undefined) this.lost.add("link");
    const alt = alternativeText(picture.alternative);
    this.addInline({ kind: "picture", address: found.address, alt });
  }

  // ------------------------------------------------------------------------------------- tables

  private startTable(): void {
    if (this.paragraph !== undefined) throw damagedWord("A table stands in a paragraph");
    if (this.tables.length >= MAX_TABLE_DEPTH) throw damagedWord("Too many tables in tables");
    this.flushCarried();
    this.tables.push({
      rows: [],
      row: undefined,
      rowLeftOut: undefined,
      span: 1,
      continued: false,
      uneven: false,
    });
  }

  private endCell(): void {
    this.flushCarried();
    const table = this.tables.at(-1);
    const blocks = this.targets.pop();
    if (table?.row === undefined || blocks === undefined)
      throw damagedWord("A cell ends outside a row");
    const isRepeated = this.context.isForReading === true;
    const above = table.rows.at(-1)?.[table.row.length];
    if (isRepeated && table.continued) addCells(table.row, table.span, above, true);
    else addCells(table.row, table.span, blocks, isRepeated);
    if (table.span > 1 || table.continued) table.uneven = true;
  }

  private endRow(): void {
    const table = this.tables.at(-1);
    if (table?.row === undefined) return;
    if (table.rowLeftOut === undefined && table.row.length > 0) table.rows.push(table.row);
    table.row = undefined;
    table.rowLeftOut = undefined;
  }

  private endTable(): void {
    const table = this.tables.pop();
    if (table === undefined) return;
    const cells = table.rows.flat();
    const [only] = cells;
    if (cells.every((cell) => cell.length === 0)) return;
    if (cells.length === 1 && only !== undefined) {
      // A frame around a note. In a cell it is just its text.
      for (const block of only) {
        const plain = block.kind === "paragraph" && block.heading > 0 && block.list?.plain;
        if (plain && this.tables.length === 0 && block.list?.number !== undefined)
          this.lost.add("numbering");
        this.addBlock(block);
      }
      return;
    }
    // Every row is filled up to the longest one, whatever little the file says about it.
    this.count(table.rows.length * table.rows.reduce((most, row) => Math.max(most, row.length), 0));
    if (table.uneven || this.tables.length > 0) this.lost.add("table_layout");
    this.addBlock({ kind: "table", rows: table.rows });
  }
}

/** Adds a cell as wide as `count` columns to a row: its content, then empty ones or the same again. */
function addCells(
  row: (readonly Block[])[],
  count: number,
  blocks: readonly Block[] = [],
  isRepeated = false,
): void {
  // Before they are added: a few bytes claim the widest cell there is.
  if (row.length + count > MAX_CELLS_PER_ROW) throw damagedWord("A row has too many cells");
  for (let column = 0; column < count; column++) row.push(column === 0 || isRepeated ? blocks : []);
}

/** Whether a side of a picture is cut off: thousandths of a percent, a fraction or a length. */
export function isCut(value: string | undefined): boolean {
  return value !== undefined && Number.parseFloat(value) > 0;
}
