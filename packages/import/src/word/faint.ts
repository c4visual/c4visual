import { hexColour, isSameColour } from "../document/colour";
import { Effects, eitherOf, laidOver, NOTHING_SAID, type Said, sharedSaid } from "./effects";
import { parseWordXml, type WordPackage, wordAttribute } from "./package";
import { onOff } from "./styles";

// Text of a Word file in the colour of what it stands on, white on white above all (#821). Only what the file says itself counts: a colour set at the text, and a
// ground set at the text, its paragraph or its cell, or white paper. Where a style shades anything, a drawing may lie behind the text, or an effect shows the letters that the text does not switch off itself, nobody can say it.

/** `undefined`: nobody can say it. */
type Ground = number | undefined;

const PAPER = 0xffffff;
/** No colour: what was there before a shading that says none. */
const NONE = -1;
const HIGHLIGHTS: Readonly<Record<string, number>> = {
  ...{ black: 0x000000, white: 0xffffff, yellow: 0xffff00, green: 0x00ff00, cyan: 0x00ffff },
  ...{ magenta: 0xff00ff, blue: 0x0000ff, red: 0xff0000, darkBlue: 0x000080, darkCyan: 0x008080 },
  ...{ darkGreen: 0x008000, darkMagenta: 0x800080, darkRed: 0x800000, darkYellow: 0x808000 },
  ...{ darkGray: 0x808080, lightGray: 0xc0c0c0 },
};
/** Text that is not shown, or that this reader leaves out. */
const PASSED_OVER =
  /^(?:mc:Fallback|w:(?:del|moveFrom|instrText|drawing|pict|object|pPrChange|rPrChange|tcPrChange|tblPrChange|tblPrExChange|sectPrChange))$/;
/** A drawing that the text does not make room for. */
const FLOATS = /wrapNone|position:\s*absolute/i;

type Attributes = () => Readonly<Record<string, string>>;

/** The ground a shading makes: the one before it when it says none. */
function shaded(attrs: Attributes, before: Ground): Ground {
  const attributes = attrs();
  const [kind = "clear", fill = "auto"] = [
    wordAttribute(attributes, "val"),
    wordAttribute(attributes, "fill"),
  ];
  if (kind === "solid") return hexColour(wordAttribute(attributes, "color"));
  if (kind !== "clear" && kind !== "nil") return undefined;
  return kind === "nil" || fill === "auto" ? before : hexColour(fill);
}

const onlyOn = (said: Said): Said => new Map([...said].filter(([, isOn]) => isOn));

/**
 * Whether an element of a look shades anything. Written down with nothing in it, as programs do, it shades nothing: in the defaults that would cost every text of the file
 * its mark. The name of a colour of the theme counts, also where no colour stands beside it.
 */
const isShade = (name: string, attrs: Attributes): boolean =>
  (name === "w:highlight" && wordAttribute(attrs(), "val") !== "none") ||
  (name === "w:shd" &&
    (shaded(attrs, NONE) !== NONE || wordAttribute(attrs(), "themeFill") !== undefined));

/** What a style, with those it is based on, does to the text: whether it shades it, and the effects it switches on and off. */
interface Look {
  readonly isShading: boolean;
  readonly effects: Said;
}

const KINDS = ["paragraph", "character", "table"] as const;
type Kind = (typeof KINDS)[number];

/** What holds for the whole file where nothing else is said. */
interface Defaults {
  effects: Said;
  /** Whether they shade every paragraph, and all letters. */
  isShading: boolean;
  areLettersShaded: boolean;
}

/** The looks of the styles, the style that each kind has when none is named, and the defaults of the file. */
function looksOf(xml: string | undefined, part: string) {
  interface Style {
    readonly kind: Kind | undefined;
    /** Of all tables or letters that name none, so what it says of nothing must not count. */
    readonly isForAll: boolean;
    basedOn?: string;
    isShading: boolean;
    effects: Said;
    /** What one of the parts of a table style switches on. */
    parts?: Said;
  }
  const styles = new Map<string, Style>();
  const shared = sharedSaid();
  let own: Style | undefined;
  let effects = new Effects();
  const defaults: Defaults = {
    ...{ effects: NOTHING_SAID, isShading: false, areLettersShaded: false },
  };
  const path: string[] = [];
  let skipped = 0;
  const standard: Partial<Record<Kind, string>> = {};
  if (xml !== undefined)
    parseWordXml(xml, part, {
      open(name, attrs) {
        if (skipped > 0 || PASSED_OVER.test(name)) {
          skipped++;
          return;
        }
        path.push(name);
        if (name === "w:style") {
          const id = wordAttribute(attrs(), "styleId") ?? "";
          const type = wordAttribute(attrs(), "type") ?? "paragraph";
          const kind = KINDS.find((one) => one === type);
          const isStandard = /^(?:1|true|on)$/.test(wordAttribute(attrs(), "default") ?? "");
          const isForAll = isStandard && kind !== "paragraph";
          own = { kind, isForAll, isShading: false, effects: NOTHING_SAID };
          styles.set(id, own);
          if (isStandard && kind !== undefined) standard[kind] = id;
        } else if (name === "w:rPr") effects = new Effects();
        else if (own === undefined) {
          const [at, around] = path.slice(-3);
          if (!isShade(name, attrs)) effects.read(path, attrs);
          else if (at === "w:rPrDefault" && around === "w:rPr") defaults.areLettersShaded = true;
          else if (at === "w:pPrDefault" && around === "w:pPr") defaults.isShading = true;
        } else if (name === "w:basedOn") own.basedOn = wordAttribute(attrs(), "val");
        else if (name === "w:shd" || name === "w:highlight")
          own.isShading ||= !own.isForAll || isShade(name, attrs);
        else effects.read(path, attrs);
      },
      close(name) {
        if (skipped > 0) {
          skipped--;
          return;
        }
        path.pop();
        if (name === "w:rPr" && path.at(-1) === "w:rPrDefault") defaults.effects = effects.said;
        else if (name === "w:rPr" && path.at(-1) === "w:style" && own !== undefined)
          own.effects = shared(eitherOf(own.effects, effects.said));
        // The parts of a table style have a look each, and nobody says here which one a text has: only what is on counts, and it stays on. The same for the mark at the
        // end of a paragraph.
        else if (name === "w:rPr" && own !== undefined && effects.said.size > 0)
          own.parts = shared(eitherOf(own.parts ?? NOTHING_SAID, onlyOn(effects.said)));
        if (name === "w:style") own = undefined;
      },
    });
  const known: Readonly<Record<Kind, Map<string | undefined, Look>>> = {
    ...{ paragraph: new Map(), character: new Map(), table: new Map() },
  };
  /** The look of the style with this name, if any, where one of this kind is meant. */
  const lookOf = (id: string | undefined, kind: Kind): Look => {
    const found = known[kind].get(id);
    if (found !== undefined) return found;
    const seen = new Set<string>();
    let isShading = false;
    const own = new Map<string, boolean>();
    let parts = NOTHING_SAID;
    for (let at = id; at !== undefined && !seen.has(at); at = styles.get(at)?.basedOn) {
      seen.add(at);
      const style = styles.get(at);
      // One that is not there may be Word's own.
      isShading ||= style === undefined || style.isShading || seen.size > 30;
      if (style === undefined) break;
      // The style itself comes before the one it is based on. One of another kind may not count at all, so it switches nothing off.
      for (const [effect, isOn] of style.effects)
        if (!own.has(effect) && (isOn || style.kind === kind)) own.set(effect, isOn);
      if (style.parts !== undefined) parts = eitherOf(parts, style.parts);
      if (seen.size > 30) break;
    }
    const effects = eitherOf(own, parts);
    // A table may stand in another one: what it switches off, the other one may still show.
    const look = { isShading, effects: shared(kind === "table" ? onlyOn(effects) : effects) };
    known[kind].set(id, look);
    return look;
  };
  return { lookOf, standard, defaults };
}

/** What a text stands on, and the effects that its tables, or the styles around it altogether, give it. */
interface Stand {
  ground: Ground;
  effects: Said;
}

/** The page, a table or a cell. */
interface Place extends Stand {
  /** Of a table: whether it has named its style already. */
  isStyled: boolean;
}

/** How many paragraphs hold a text in the colour of what it stands on. */
export function faintParagraphs(file: WordPackage): number {
  const xml = file.text(file.main);
  // Most files set no colour at all.
  if (!/:color\b/.test(xml)) return 0;
  const parts = [...file.relationships.values()].filter(({ external }) => !external);
  const textOf = (part: string) => (file.size(part) === undefined ? "" : file.text(part));
  const margins = parts.filter(({ type }) => /\/(?:header|footer)$/.test(type));
  const isFree =
    !FLOATS.test(xml) &&
    !/<\w*:?background\b/.test(xml.slice(0, 10_000)) &&
    !margins.some(({ target }) => FLOATS.test(textOf(target)));
  const styles = parts.find(({ type }) => type.endsWith("/styles"))?.target;
  const { lookOf, standard, defaults } = looksOf(
    styles === undefined ? undefined : textOf(styles),
    styles ?? "",
  );

  let count = 0;
  /** Of the page, of each table and of each cell, the innermost last. */
  const places: Place[] = [
    { ground: isFree ? PAPER : undefined, effects: NOTHING_SAID, isStyled: true },
  ];
  const place = () => places.at(-1) as Place;
  /** The table comes last: where a style of a paragraph says no more than the defaults do, Word may let the table win, so it switches nothing of it off. */
  const inParagraph = (effects: Said) =>
    laidOver(laidOver(laidOver(defaults.effects, effects), place().effects), ofLetters);
  /** The style of letters that name none. What it switches off would hold only for these. */
  const letters = lookOf(standard.character, "character");
  const ofLetters = onlyOn(letters.effects);
  const areLettersShaded = letters.isShading || defaults.areLettersShaded;
  const styleTable = (id: string | undefined) => {
    const { isShading, effects } = lookOf(id, "table");
    if (isShading) place().ground = undefined;
    place().effects = laidOver(place().effects, effects);
    place().isStyled = true;
  };
  const groundOf = (isShading: boolean) =>
    isShading || defaults.isShading ? undefined : place().ground;
  const path: string[] = [];
  let skipped = 0;
  let paragraph: (Stand & { isShaded: boolean; isCounted: boolean }) | undefined;
  let run:
    | (Stand & { colour?: number; isSaid: boolean; isHidden: boolean; own: Effects })
    | undefined;

  parseWordXml(xml, file.main, {
    open(name, attrs) {
      if (skipped > 0 || PASSED_OVER.test(name)) {
        skipped++;
        return;
      }
      const parent = path.at(-1);
      path.push(name);
      const id = () => wordAttribute(attrs(), "val");
      if (name === "w:tbl" || name === "w:tc")
        places.push({ ...place(), isStyled: name === "w:tc" });
      else if (name === "w:tblStyle") styleTable(id() ?? standard.table);
      // One that has named no style before its first row has the one of the file.
      else if (name === "w:tr" && !place().isStyled) styleTable(standard.table);
      else if (name === "w:p") {
        const { isShading, effects } = lookOf(standard.paragraph, "paragraph");
        paragraph = {
          ground: groundOf(isShading),
          effects: inParagraph(effects),
          ...{ isShaded: false, isCounted: false },
        };
      } else if (name === "w:pStyle" && parent === "w:pPr" && paragraph !== undefined) {
        const { isShading, effects } = lookOf(id() ?? standard.paragraph, "paragraph");
        if (!paragraph.isShaded) paragraph.ground = groundOf(isShading);
        paragraph.effects = inParagraph(effects);
      } else if (name === "w:r") {
        run = {
          ground: areLettersShaded ? undefined : paragraph?.ground,
          effects: paragraph?.effects ?? NOTHING_SAID,
          ...{ isSaid: false, isHidden: false },
          own: new Effects(),
        };
      } else if (parent === "w:rPr" && run !== undefined && path.at(-3) === "w:r") {
        if (name === "w:color") run.colour = hexColour(id());
        else if (name === "w:vanish") run.isHidden = onOff(attrs());
        else if (name === "w:rStyle") {
          const { isShading, effects } = lookOf(id(), "character");
          if (isShading && !run.isSaid) run.ground = undefined;
          run.effects = laidOver(run.effects, effects);
        } else if (name === "w:shd" && !run.isSaid) run.ground = shaded(attrs, run.ground);
        else if (name === "w:highlight" && id() !== "none") {
          run.ground = HIGHLIGHTS[id() ?? ""];
          run.isSaid = true;
        } else run.own.read(path, attrs);
      } else if (path.at(-3) === "w:rPr") run?.own.read(path, attrs);
      else if (name === "w:shd") {
        if (parent === "w:tcPr") place().ground = shaded(attrs, place().ground);
        else if (parent === "w:pPr" && paragraph !== undefined) {
          paragraph.ground = shaded(attrs, paragraph.ground);
          paragraph.isShaded = true;
        } else if (parent !== "w:rPr") place().ground = undefined;
      }
    },
    text(value) {
      if (skipped > 0 || path.at(-1) !== "w:t" || value.trim() === "") return;
      if (run === undefined || run.isHidden) return;
      if (paragraph === undefined || paragraph.isCounted) return;
      if (!isSameColour(run.colour, run.ground) || run.own.areSeenOver(run.effects)) return;
      paragraph.isCounted = true;
      count++;
    },
    close(name) {
      if (skipped > 0) {
        skipped--;
        return;
      }
      path.pop();
      if (name === "w:tbl" || name === "w:tc") places.pop();
      else if (name === "w:p") paragraph = undefined;
      else if (name === "w:r") run = undefined;
    },
  });
  return count;
}
