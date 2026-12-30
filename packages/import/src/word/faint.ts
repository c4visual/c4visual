import { hexColour, isSameColour } from "../document/colour";
import { Effects } from "./effects";
import { parseWordXml, type WordPackage, wordAttribute } from "./package";
import { onOff } from "./styles";

// Text of a Word file in the colour of what it stands on, white on white above all (#821). Only what the file says itself counts: a colour set at the text, and a
// ground set at the text, its paragraph or its cell, or white paper. Where a style shades anything or has an effect, or a drawing may lie behind the text, nobody can say it.

/** `undefined`: nobody can say it. */
type Ground = number | undefined;

const PAPER = 0xffffff;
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

/** The styles that shade something or have an effect, themselves or by one they are based on, and the one a paragraph has when it names none. */
function shadingStyles(xml: string | undefined, part: string) {
  const styles = new Map<string, { basedOn?: string; isShading: boolean }>();
  let own: { basedOn?: string; isShading: boolean } | undefined;
  let effects = new Effects();
  const path: string[] = [];
  let standard: string | undefined;
  if (xml !== undefined)
    parseWordXml(xml, part, {
      open(name, attrs) {
        path.push(name);
        if (name === "w:style") {
          effects = new Effects();
          const id = wordAttribute(attrs(), "styleId") ?? "";
          own = { isShading: false };
          styles.set(id, own);
          const isStandard = /^(?:1|true|on)$/.test(wordAttribute(attrs(), "default") ?? "");
          if (isStandard && wordAttribute(attrs(), "type") === "paragraph") standard = id;
        } else if (own === undefined) return;
        else if (name === "w:basedOn") own.basedOn = wordAttribute(attrs(), "val");
        else if (name === "w:shd" || name === "w:highlight") own.isShading = true;
        else effects.read(path, attrs);
      },
      close(name) {
        path.pop();
        if (name !== "w:style") return;
        if (own !== undefined && effects.areSeen) own.isShading = true;
        own = undefined;
      },
    });
  const shades = (id: string | undefined): boolean => {
    const seen = new Set<string>();
    for (let at = id; at !== undefined && !seen.has(at); at = styles.get(at)?.basedOn) {
      seen.add(at);
      const style = styles.get(at);
      // One that is not there may be Word's own.
      if (style === undefined || style.isShading || seen.size > 30) return true;
    }
    return false;
  };
  return { shades, standard };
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
  const { shades, standard } = shadingStyles(
    styles === undefined ? undefined : textOf(styles),
    styles ?? "",
  );

  let count = 0;
  /** Of the page, of each table and of each cell, the innermost last. */
  const grounds: Ground[] = [isFree ? PAPER : undefined];
  const ground = () => grounds.at(-1);
  const path: string[] = [];
  let skipped = 0;
  let paragraph: { ground: Ground; isShaded: boolean; isCounted: boolean } | undefined;
  let run:
    | { colour?: number; ground: Ground; isSaid: boolean; isHidden: boolean; effects: Effects }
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
      if (name === "w:tbl" || name === "w:tc") grounds.push(ground());
      else if (name === "w:tblStyle") {
        if (shades(id())) grounds[grounds.length - 1] = undefined;
      } else if (name === "w:p")
        paragraph = {
          ground: shades(standard) ? undefined : ground(),
          ...{ isShaded: false, isCounted: false },
        };
      else if (name === "w:pStyle" && parent === "w:pPr" && paragraph !== undefined) {
        if (!paragraph.isShaded) paragraph.ground = shades(id()) ? undefined : ground();
      } else if (name === "w:r")
        run = {
          ...{ ground: paragraph?.ground, isSaid: false, isHidden: false },
          effects: new Effects(),
        };
      else if (parent === "w:rPr" && run !== undefined && path.at(-3) === "w:r") {
        if (name === "w:color") run.colour = hexColour(id());
        else if (name === "w:vanish") run.isHidden = onOff(attrs());
        else if (name === "w:rStyle" && !run.isSaid && shades(id())) run.ground = undefined;
        else if (name === "w:shd" && !run.isSaid) run.ground = shaded(attrs, run.ground);
        else if (name === "w:highlight" && id() !== "none") {
          run.ground = HIGHLIGHTS[id() ?? ""];
          run.isSaid = true;
        } else run.effects.read(path, attrs);
      } else if (path.at(-3) === "w:rPr") run?.effects.read(path, attrs);
      else if (name === "w:shd") {
        if (parent === "w:tcPr") grounds[grounds.length - 1] = shaded(attrs, ground());
        else if (parent === "w:pPr" && paragraph !== undefined) {
          paragraph.ground = shaded(attrs, paragraph.ground);
          paragraph.isShaded = true;
        } else if (parent !== "w:rPr") grounds[grounds.length - 1] = undefined;
      }
    },
    text(value) {
      if (skipped > 0 || path.at(-1) !== "w:t" || value.trim() === "") return;
      if (run === undefined || run.isHidden || run.effects.areSeen) return;
      if (paragraph === undefined || paragraph.isCounted) return;
      if (!isSameColour(run.colour, run.ground)) return;
      paragraph.isCounted = true;
      count++;
    },
    close(name) {
      if (skipped > 0) {
        skipped--;
        return;
      }
      path.pop();
      if (name === "w:tbl" || name === "w:tc") grounds.pop();
      else if (name === "w:p") paragraph = undefined;
      else if (name === "w:r") run = undefined;
    },
  });
  return count;
}
