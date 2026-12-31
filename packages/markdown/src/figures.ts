import { ownNumbers } from "./heading-numbers";
import { WORDS, withDigits } from "./number-words";
import {
  type Cell,
  type HeadUnit,
  hasSameUnits,
  headUnitOf,
  isMoved,
  type Row,
  rowOf,
  shownRow,
  type Table,
  tableOf,
} from "./table-rows";
import type { Block, Inline } from "./tree";
import { markCases, unitNamed } from "./units";

// Which sentences of an old text that hold a number, an amount or a limit are gone or read differently in a new one (#837). By fixed rules, for German and English: whoever revises
// a text, or has it revised, sees at a glance where a rule may have changed. It says where to look, never that a rule is wrong, and never that none has changed: it does not find all.

/** `missing`: nothing like it is left. `number`: a number, its unit or its limit is gone or another one. `wording`: the numbers are there, the words are others. */
export interface ChangedFigure {
  readonly kind: "missing" | "number" | "wording";
  readonly before: string;
  /** What stands in its place now. */
  readonly after?: string;
}

const KINDS = ["missing", "number", "wording"] as const;

/** More changed sentences than this and a page would stand still while somebody writes; no instruction for people has so many. */
const MOST = 4000;
/** Nor has one so many sentences: the longest document that may be saved, 1 MB, has about 10,000 of the usual length. */
const MOST_SENTENCES = 20_000;

/**
 * The sentences of `before` with a number that do not stand in `after` any more as they were: first those whose number is gone, each kind in the order of the text. `undefined`: the
 * texts are too long to compare.
 */
export function changedFigures(
  before: readonly Block[],
  after: readonly Block[],
): ChangedFigure[] | undefined {
  const tables = new Map<string, Table>();
  const [oldLines, newLines] = [linesOf(before, tables), linesOf(after, tables)];
  const isGerman = readsGerman([...oldLines, ...newLines]);
  const [oldParts, newParts] = [partsOfAll(oldLines), partsOfAll(newLines)];
  if (oldParts === undefined || newParts === undefined) return undefined;
  const [old, now] = [sentencesOf(oldParts, isGerman), sentencesOf(newParts, isGerman)];
  // Each sentence of the new text stands for one of the old: of two copies one may be gone.
  const left = new Set(now);
  const open = new Set(old);
  for (const key of ["exact", "loose", "ones"] as const) {
    const takeFrom = new Map<string, ReturnType<typeof copiesOf>>();
    for (const [words, all] of Map.groupBy(left, (one) => one[key]))
      takeFrom.set(words, copiesOf(all));
    for (const one of [...open]) {
      const same = takeFrom.get(one[key])?.(one);
      if (same === undefined) continue;
      open.delete(one);
      left.delete(same);
    }
  }
  const changed = old.filter(
    (one) => (one.isRule || one.figures.length > 0 || one.units.length > 0) && open.has(one),
  );
  if (changed.length > MOST) return undefined;
  // What the new text leaves open is no rule that took the place of another one.
  const places = placesOf(now, (one) => left.has(one) && !one.isOpen);
  const partnerOf = partners(places, now.length);
  const heads = placesOf(now, (one) => left.has(one) && one.isHead);
  const headOf = partners(
    heads.filter((one) => !one.isPair),
    now.length,
  );
  const found = changed.flatMap((one): ChangedFigure[] => {
    if (one.units.length > 0) {
      // Of the head of a table only the unit of a column counts; its rows speak for themselves.
      const head = headOf(one);
      if (head?.row === undefined || one.row === undefined) return [];
      const isSame = hasSameUnits(
        { row: one.row, units: one.units },
        { row: head.row, units: head.units },
      );
      if (!isSame) return [{ kind: "number", before: one.text, after: head.text }];
    }
    const partner = partnerOf(one);
    if (!one.isRule) {
      // „Einmal täglich“ alone is no rule yet, but „zweimal täglich“ in its place is another one.
      const isOther = partner?.figures.some(
        (figure) => kindOfFigure(figure) === "time" && !one.figures.includes(figure),
      );
      if (one.figures.length === 0 || partner === undefined || !isOther) return [];
      return [{ kind: "number", before: one.text, after: partner.text }];
    }
    if (partner === undefined) return [{ kind: "missing", before: one.text }];
    const kind = hasAll(partner.figures, one.figures) ? "wording" : "number";
    // Moved beside an empty cell a value reads as before: then its column is named.
    return one.text === partner.text && one.row !== undefined && partner.row !== undefined
      ? [{ kind, before: shownRow(one.row), after: shownRow(partner.row) }]
      : [{ kind, before: one.text, after: partner.text }];
  });
  return KINDS.flatMap((kind) => found.filter((one) => one.kind === kind));
}

/** So many ways from place to place are looked at among sentences with the same words; more than these and one counts as changed. */
const MOST_WAYS = 50;

/**
 * Takes for a sentence the first one of `all`, which have its words, whose places did not change sides and whose cells stand in their columns. Those of one way stand in a row of their
 * own: a long text of one sentence is looked through once and not once for each copy (#1012).
 */
function copiesOf(all: readonly Sentence[]) {
  const queues = new Map(
    [...Map.groupBy(all.entries(), ([, one]) => wayName(one))].map(([name, row]) => [
      name,
      { row, next: 0 },
    ]),
  );
  const some = [...queues.values()].slice(0, MOST_WAYS);
  const without = new Set<string>();
  return (one: Sentence): Sentence | undefined => {
    const name = wayName(one);
    if (without.has(name)) return undefined;
    const own = queues.get(name);
    let first: typeof own;
    for (const queue of own === undefined ? some : [own, ...some]) {
      const head = queue.row[queue.next];
      if (head === undefined) continue;
      const best = first?.row[first.next];
      if (best !== undefined && head[0] >= best[0]) continue;
      if (!isOtherWay(one.way, head[1].way) && !isMoved(one.row, head[1].row)) first = queue;
    }
    // Nothing is put back, so the next one of this way finds none either.
    if (first === undefined) without.add(name);
    return first?.row[first.next++]?.[1];
  };
}

// ---------------------------------------------------------------------------------------------------------- sentences

interface Sentence {
  readonly text: string;
  /** Its place among all of the text, from 0 to 1. */
  readonly at: number;
  /** Each number with its unit and its limit, `>=5000 eur`. */
  readonly figures: readonly string[];
  /** Its words without endings and articles, numbers as `figures` has them. */
  readonly words: readonly string[];
  /** The same sentence, whatever its marks and signs. */
  readonly exact: string;
  /** The same but for articles, endings and the order of the words in each of its parts. */
  readonly loose: string;
  /** As `loose`, but with „eine“ as the number one: „Eine Schraube“ is „1 Schraube“, „die Schraube“ is not. */
  readonly ones: string;
  readonly way: Way | undefined;
  /** Of a row of a table: which cell stands in which column. */
  readonly row: Row | undefined;
  /** Of the head of a table: the unit of each column that has one. */
  readonly units: readonly HeadUnit[];
  /** It holds a number, or hangs on the sentence before it that does. */
  readonly isRule: boolean;
  /** It leaves something open: „Offen: …“. */
  readonly isOpen: boolean;
  readonly isHeading: boolean;
  /** Of the head of a table. */
  readonly isHead: boolean;
}

interface Line {
  readonly text: string;
  readonly isHeading: boolean;
  /** Of a row: its table, and the columns of the cells that are not empty. */
  readonly cells?: {
    readonly table: Table;
    readonly columns: readonly number[];
    readonly isHead: boolean;
  };
}

/** The text of a line; a new line inside a text is only where the file wraps. */
const plain = (nodes: readonly Inline[]): string =>
  nodes
    .map((node) => {
      if ("children" in node) return plain(node.children);
      if (node.kind === "break") return "\n";
      return node.kind === "text" || node.kind === "code" ? node.text.replace(/\s+/g, " ") : " ";
    })
    .join("");

/** Between two cells, in place of the dash that is shown: that one could be a minus. */
const CELL = "\uE000";

/** The lines of a text, the headings without their own numbers. */
function linesOf(blocks: readonly Block[], tables: Map<string, Table>): Line[] {
  const lines = allLinesOf(blocks, tables);
  const numbers = ownNumbers(lines.flatMap(({ text, isHeading }) => (isHeading ? [text] : [])));
  let at = 0;
  return lines.map((line) =>
    line.isHeading ? { ...line, text: line.text.slice(numbers[at++]) } : line,
  );
}

/** A row of a table is one line, since a cell alone says nothing. */
function allLinesOf(blocks: readonly Block[], tables: Map<string, Table>): Line[] {
  const lines = (all: readonly string[]) => all.map((text) => ({ text, isHeading: false }));
  return blocks.flatMap((block): Line[] => {
    switch (block.kind) {
      case "heading":
        return [{ text: plain(block.children), isHeading: true }];
      case "paragraph":
        return lines(plain(block.children).split("\n"));
      case "list":
        return block.items.flatMap((item) => allLinesOf(item.blocks, tables));
      case "quote":
        return allLinesOf(block.blocks, tables);
      case "table": {
        const [head = [], ...rows] = [block.head, ...block.rows].map((row) =>
          row.map((cell) => plain(cell).replace(/\s+/g, " ").trim()),
        );
        const table = tableOf(head, tables);
        return [head, ...rows].map((row, at) => {
          const columns = [...row.keys()].filter((column) => row[column] !== "");
          const text = columns.map((column) => row[column]).join(` ${CELL} `);
          return { text, isHeading: false, cells: { table, columns, isHead: at === 0 } };
        });
      }
      case "code":
        return lines(block.text.split("\n"));
      default:
        return [];
    }
  });
}

const GERMAN = /\b(?:der|die|das|und|ist|nicht|mit|den|ein|eine|auf|bei|ab|bis)\b/gi;
const ENGLISH = /\b(?:the|and|is|not|with|of|to|an|on|at|from|in)\b/gi;

/** In German „1,250“ is a little more than one, in English more than a thousand. */
function readsGerman(lines: readonly Line[]): boolean {
  let more = 0;
  for (const { text } of lines)
    more += (text.match(GERMAN)?.length ?? 0) - (text.match(ENGLISH)?.length ?? 0);
  return more >= 0;
}

/** Words that end with a point and no sentence. */
const SHORT =
  /(?:^|[\s(])(?:z\.\s?b|d\.\s?h|u\.\s?a|i\.\s?d\.\s?r|ca|nr|no|abs|abb|kap|art|bzw|usw|etc|evtl|ggf|inkl|exkl|max|min|mind|vgl|std|stk|tel|fig|e\.\s?g|i\.\s?e|approx|incl|[a-z]|\d{1,2})\.$/i;

function partsOf(line: string): string[] {
  const parts: string[] = [];
  let part: string[] = [];
  for (const piece of line
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?]["“”»)]?) /)) {
    part.push(piece);
    if (SHORT.test(piece.length > 12 ? piece.slice(-12) : ` ${piece}`)) continue;
    parts.push(part.join(" "));
    part = [];
  }
  if (part.length > 0) parts.push(part.join(" "));
  return parts.filter((one) => one !== "");
}

/** Such a sentence speaks of the limit that the one before it names. */
const HANGS_ON =
  /^(?:darunter|darüber|unterhalb|oberhalb|sonst|andernfalls|ansonsten|below (?:that|this|it)|above (?:that|this|it)|otherwise)(?![\p{L}])/iu;
const OPEN = /^\s*(?:offen|open)\s*:/i;

interface Parts extends Line {
  readonly parts: readonly string[];
}

/** Each line with its sentences; `undefined` when they are too many. */
function partsOfAll(lines: readonly Line[]): Parts[] | undefined {
  let count = 0;
  const all: Parts[] = [];
  for (const line of lines) {
    const parts = partsOf(line.text);
    count += parts.length;
    if (count > MOST_SENTENCES) return undefined;
    all.push({ ...line, parts });
  }
  return all;
}

/** The parts of a sentence, each with its words in one order. */
const partsSorted = (clauses: readonly (readonly string[])[], hasOnes = false) =>
  clauses
    .map((clause) => {
      const content = clause
        .filter((word) => !SMALL.has(word) || (hasOnes && ONE.has(word)))
        .map((word) => (hasOnes && ONE.has(word) ? "1" : stemOf(word)));
      // „5.000 … Leitung, 50.000 … Geschäftsführung“: with two amounts of one kind their order says which belongs to what.
      return hasTwoOfAKind(content) ? content.join(" ") : content.sort().join(" ");
    })
    // Which part stands first does not matter, but what stands in which part does: „A schließen und B öffnen“.
    .sort()
    .join(" | ");

function sentencesOf(lines: readonly Parts[], isGerman: boolean): Sentence[] {
  const all = lines.flatMap(({ text: line, isHeading, parts: own, cells }) => {
    const isOpen = OPEN.test(line);
    let isRule = false;
    // The cells of the row before this sentence: one can end in the middle of a row.
    let before = 0;
    return own.map((text, at) => {
      const begin = isHeading && at === 0 ? text.replace(HEADING_MINUS, "-") : text;
      const pieces = (cells === undefined ? [begin] : begin.split(CELL)).map((piece, index) => ({
        text: piece.trim(),
        // What stands before a dash says whether it is a minus.
        ...read(index === 0 ? piece : CELL + piece, isGerman),
      }));
      const said = {
        clauses: pieces.flatMap((piece) => piece.clauses),
        figures: pieces.flatMap((piece) => piece.figures),
      };
      const inRow = pieces.flatMap((piece, index): Cell[] => {
        const column = cells?.columns[before + index];
        if (column === undefined || piece.text === "") return [];
        return [{ column, text: piece.text, key: partsSorted(piece.clauses) }];
      });
      before += pieces.length - 1;
      const units = (cells?.isHead ? inRow : []).flatMap(({ column, text: head }): HeadUnit[] => {
        const unit = headUnitOf(head);
        return unit === undefined ? [] : [{ column, unit }];
      });
      isRule = said.figures.some((one) => !ONCE.test(one)) || (isRule && HANGS_ON.test(text));
      return {
        ...{ ...said, text: text.replaceAll(CELL, "–"), isRule, isOpen, isHeading, units },
        isHead: cells?.isHead ?? false,
        row: cells === undefined ? undefined : rowOf(cells.table, inRow),
      };
    });
  });
  return all.map(({ clauses, ...one }, at) => {
    const words = clauses.flat();
    const loose = partsSorted(clauses);
    return {
      ...{ ...one, at: at / all.length, exact: words.join(" "), loose },
      words: words.filter((word) => !SMALL.has(word)).map(stemOf),
      ones: words.some((word) => ONE.has(word)) ? partsSorted(clauses, true) : loose,
      way: wayOf(clauses),
    };
  });
}

/** Places by their first word, „tank“, and by their first two, „tank rot“. */
type Places = readonly [ReadonlySet<string>, ReadonlySet<string>];
/** Where something comes from and where it goes. */
interface Way {
  readonly source: Places;
  readonly target: Places;
}

const FROM = new Set("from aus von vom".split(" "));
const TO = new Set("in ins nach zu zum zur an ans auf to into onto".split(" "));
/** More places than this in one sentence, and it is no longer told which changed. */
const MOST_PLACES = 10;

function wayOf(clauses: readonly (readonly string[])[]): Way | undefined {
  const behind = (names: ReadonlySet<string>): Places => {
    const places = [new Set<string>(), new Set<string>()] as const;
    for (const clause of clauses)
      for (const [at, name] of clause.entries()) {
        if (!names.has(name)) continue;
        if (places[1].size === MOST_PLACES) return places;
        const words: string[] = [];
        for (const [index, word] of clause.slice(at + 1, at + 6).entries()) {
          if (/\d/.test(word) || FROM.has(word) || TO.has(word) || words.length === 2) break;
          // „in a tank“, but „in Tank A“.
          if (!SMALL.has(word) || (word === "a" && index > 0)) words.push(stemOf(word));
        }
        if (words[0] === undefined) continue;
        places[0].add(words[0]);
        places[1].add(words.join(" "));
      }
    return places;
  };
  const way = { source: behind(FROM), target: behind(TO) };
  return way.source[0].size === 0 || way.target[0].size === 0 ? undefined : way;
}

const wayName = ({ way, row }: Sentence) =>
  [
    ...(way === undefined ? [] : [...way.source, ...way.target]).map((places) =>
      [...places].sort().join(","),
    ),
    ...(row === undefined ? [] : [row.name]),
  ].join("|");

/**
 * With the same words, whether two places changed sides: „aus Tank Rot in Tank Blau“ and „aus Tank Blau in Tank Rot“. One must have gone from „aus“ to „in“ and another one back: a
 * sentence that was only turned round has every place on its side.
 */
function isOtherWay(one: Way | undefined, other: Way | undefined): boolean {
  if (one === undefined || other === undefined) return false;
  return ([0, 1] as const).some((at) => {
    const hasMoved = (side: keyof Way, back: keyof Way) =>
      [...one[side][at]].some(
        (name) =>
          !one[back][at].has(name) && other[back][at].has(name) && !other[side][at].has(name),
      );
    return hasMoved("source", "target") && hasMoved("target", "source");
  });
}

const unitOf = (word: string) => (/\d/.test(word) ? (word.split("_")[1] ?? "") : undefined);

function hasTwoOfAKind(words: readonly string[]): boolean {
  const units = words.flatMap((word) => unitOf(word) ?? []);
  return new Set(units).size < units.length;
}

// ------------------------------------------------------------------------------------------------------------ numbers

const group = (names: Readonly<Record<string, string>>) =>
  new Map(Object.entries(names).flatMap(([name, all]) => all.split(" ").map((one) => [one, name])));

/** How a number is limited, by the words before it. */
const LIMITS = group({
  ">=": "ab mindestens mind min wenigstens frühestens from least minimum ≥ >=",
  ">": "über mehr oberhalb übersteigt überschreitet übersteigen überschreiten over above exceeds exceed exceeding > more",
  "<=": "bis höchstens maximal max spätestens innerhalb binnen up most within until ≤ <= maximum",
  "<": "unter weniger unterhalb unterschreitet unterschreiten below under less fewer <",
});
const NOT: Readonly<Record<string, string>> = { ">": "<=", "<": ">=", ">=": "<", "<=": ">" };
/** Words that may stand between the limit and its number: „bis zu 5“, "more than 5", „innerhalb von 3“. */
const BETWEEN = new Set("zu zum als von einem einer den dem der to than at of a the".split(" "));
/** Behind the number: „5.000 EUR oder mehr“. */
const BEHIND = /^(?:oder|und|or|and) (mehr|höher|darüber|more|above|weniger|darunter|less|below)$/;

const MONEY = new Set(["eur", "usd", "chf", "gbp"]);
/** What there may be one of, as a rule: „nach einer Stunde“. */
const ONE_OF = new Set("sec minute hour day workday week month year person signature".split(" "));
const ONE = new Set("ein eine einen einem einer eines one".split(" "));

/** A number behind one of these names a place, and changes with every new line above it. */
const PLACES = new Set(
  "schritt schritte schritten punkt punkte punkten abschnitt kapitel kap seite seiten abbildung abb bild tabelle zeile spalte position pos nr nummer version iso din en iec step steps section chapter page pages figure fig table line row column item number no".split(
    " ",
  ),
);
/** Words that make no other rule: articles, and how a person is spoken to. */
const SMALL = new Set(
  "der die das den dem des ein eine einen einem einer eines the a an sie bitte you please".split(
    " ",
  ),
);

const TIME = /^(\d{1,2})[:.](\d{2})$/;
const DATE = /^\d{1,4}(?:[./-]\d{1,4}){2}$/;
/** Two capital letters or more and a number are a name: EK-2140, LA-6208, EK21. */
const CODE = /(?<![\p{L}\d])\p{Lu}{2,}[-_/]?\d[\p{L}\d_/-]*/gu;
/** „,5 mg“, "-.5 mm": the mark is part of the number. In „...5“, „§ .5“, „Abs.5“ and „.12.2025“ it is not. */
const NO_DIGIT_IN_FRONT = /(?<![\p{L}\d.,…/\\_§]|§ )[.,](?=\d+(?![.,:/]?\d))/gu;
/**
 * A minus that is not the plain sign at its number. The sign itself is one unless a number stands before it. So is a dash at its number, „Kühlraum –18 °C“, and one with a space behind it
 * after a word that waits for a number, „bei – 18 °C“, or before degrees no oven has, „Kühlraum – 18 °C“. Any other dash stands between two parts of a sentence, „Ofen vorheizen –
 * 180 °C“, and one between two numbers, also „2 °C – 8 °C“, is a range.
 */
const MINUS = new RegExp(
  [
    // No number and no short unit before it; „Halle 3 bei“ ends with a word.
    String.raw`(?<!\d\s?(?:[%°‰]\s?)?(?:(?!(?:bis|und|and|or|to|bei|auf|von|ab|um|mit|zu|at|of|is)(?!\p{L}))\p{L}{1,3})?\s?)`,
    String.raw`(?:[−‑]\s*|(?<=\S\s|[(])[–—]`,
    String.raw`|(?<=(?<!\p{L})(?:bei|auf|von|bis|ab|über|unter|zu|um|mit|zwischen|at|to|from|below|above|of|with|between|=|≥|≤|<|>)\s)[–—-]\s+`,
    String.raw`|(?<=\S\s|[(])[–—-]\s+(?=(?:[0-3]?\d|40)(?:[.,]\d+)?\s?(?:°\s?[cf]|℃|℉|grad)(?!\p{L})))(?=\d)`,
  ].join(""),
  "gu",
);
/**
 * „## - 18 °C lagern“: at the beginning of a heading a dash before degrees is a minus, since no word stands before it that it could part from them. A line of the text may begin with one
 * as the sign of a list.
 */
const HEADING_MINUS = /^\s*[–—-]\s+(?=\d+(?:[.,]\d+)?\s?(?:°\s?[cf]|℃|℉|grad)(?!\p{L}))/iu;
/**
 * „5-10“, and the letters of „5kg“. Both look for the sign behind the number first and for the number only there: a search that begins at the number reads „1.1.1.1“ once from each of its
 * digits, which took seconds for a long one (#1012).
 */
const RANGE = /(?=\s?-)(?<=(?<![\p{L}\d-])\d[\d.,:]*)\s?-\s?(?=\d[\d.,:]*(?![\p{L}\d-]))/gu;
const UNIT_AT_NUMBER = /(?=\p{L})(?<=(?<![\p{L}\d-])[-+]?\d[\d.,]*)(?!x)\p{L}+\d?(?![\p{L}\d-])/gu;
/** ½, also behind a whole number: 1½, 1 ½. */
const FRACTION = /(?:(\d)\s?)?([¼-¾⅐-⅞])/g;
/** A sign that begins or ends a word and is none of it; the sign of a number and of a unit is. */
const isPartOfWord = (sign: string | undefined) =>
  sign !== undefined && /[\p{L}\d%‰′″°€$£¥≥≤<>≠±⌀]/u.test(sign);

/** „½“ as 0.5. Four places tell a third from 0.33, and never look like thousands. */
const FRACTIONS = new Map(
  [..."¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞"].map((sign) => {
    const [above, below] = sign.normalize("NFKC").split("\u2044").map(Number) as [number, number];
    return [sign, (above / below).toFixed(4).slice(2)];
  }),
);
const decimalsOf = (fraction: string, isGerman: boolean) =>
  `${isGerman ? "," : "."}${FRACTIONS.get(fraction)}`;

function bare(token: string): string {
  let [start, end] = [0, token.length];
  while (start < end && !isPartOfWord(token[start])) {
    if (/[-+]/.test(token[start] as string) && /\d/.test(token[start + 1] ?? "")) break;
    start++;
  }
  while (end > start && !isPartOfWord(token[end - 1])) end--;
  return token.slice(start, end);
}

interface Said {
  /** Its words in small letters, by the parts between commas and „und“; each number is one word with its unit and its limit, `>=5000_eur`. */
  readonly clauses: string[][];
  readonly figures: string[];
}

function read(text: string, isGerman: boolean): Said {
  const tokens = withDigits(
    markCases(
      text
        .replace(
          CODE,
          (code) =>
            ` ${code.replace(/\d/g, (digit) => String.fromCodePoint(0x2460 + Number(digit)))} `,
        )
        .replaceAll("²", "2")
        .replaceAll("³", "3"),
    )
      .toLowerCase()
      .replace(/[\u00a0\u2009\u202f]/g, " "),
  )
    .replace(/(?<=\d\s?)(?:grad|degrees?) ([cf])(?:elsius|ahrenheit)(?!\p{L})/gu, "°$1")
    .replace(/(?<!\p{L}|\d\s?)minus (?=\d)/gu, "-")
    .replace(MINUS, "-")
    .replace(/[−‑]/g, "-")
    .replaceAll(CELL, ",")
    .replace(NO_DIGIT_IN_FRONT, "0$&")
    // 50 000 and 50 000,50, as some write it.
    .replace(/(?<![\d.,])(\d{1,3}) (?=\d{3}(?:[.,]\d+)?(?![.,]?\d))/g, "$1\u0001")
    .replaceAll("\u0001", "")
    .replace(FRACTION, (_, whole, one) => `${whole ?? "0"}${decimalsOf(one, isGerman)}`)
    .replace(/(?<!\d\s?)[~≈]\s?(?=[-+]?\d)/g, " ca ")
    .replaceAll("℃", "°c")
    .replaceAll("℉", "°f")
    .replace(/°\s?([cf])(?!\p{L})/gu, " °$1 ")
    .replace(/(\d)\s?([€$£¥%‰′″°])(?![cf](?!\p{L}))/gu, "$1 $2 ")
    .replace(/(>=|<=|[€$£¥≥≤<>≠±])\s?(?=[-+]?\d)/g, " $1 ")
    .replace(/(\d)\s?[–—]\s?(?=\d)/g, "$1 bis ")
    .replace(RANGE, " bis ")
    // „5kg“ and „5 kg“ are one; „5x“ and „100x200“ stay what they are.
    .replace(UNIT_AT_NUMBER, " $&")
    .replace(/[,;:](?=\s|$)|\s[–—-]\s/g, " , ")
    .split(/[\s"“”„»«‚‘()[\]{}…]+/)
    .map((token) => (token === "," ? token : bare(token)))
    .filter((token) => token !== "");
  const clauses: string[][] = [[]];
  const figures: string[] = [];
  /** The number before this one named a place: „Schritte 3 bis 5“. */
  let isPlace = false;
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at] as string;
    const clause = clauses.at(-1) as string[];
    if (token === ",") {
      if (clause.length > 0) clauses.push([]);
      continue;
    }
    const found = numberAt(tokens, at, isGerman, isPlace);
    if (found === undefined) {
      if (/^(?:und|and|oder|or)$/.test(token) && !startsNumber(tokens, at + 1) && clause.length > 0)
        clauses.push([token]);
      else {
        clause.push(WORDS.get(token) ?? token);
        if (!JOINS.has(token)) isPlace = false;
      }
      continue;
    }
    isPlace = found === "place";
    if (found === "place") {
      clause.push("#");
      continue;
    }
    const { value } = found;
    // Its currency may stand before it.
    let start = clause.length;
    let unit = unitNamed(tokens[at + 1]);
    if (unit !== undefined) at++;
    else if (MONEY.has(unitNamed(clause[start - 1]) ?? "")) unit = unitNamed(clause[--start]);
    // „5 bis 10 °C“: the first one is in degrees as well.
    else if (JOINS.has(tokens[at + 1] ?? "") && startsNumber(tokens, at + 2))
      unit = unitNamed(tokens[at + 3]);
    let limitAt = start - 1;
    while (limitAt >= start - 2 && BETWEEN.has(clause[limitAt] ?? "")) limitAt--;
    let limit = LIMITS.get(clause[limitAt] ?? "") ?? "";
    if (limit !== "" && /^(?:nicht|not|no)$/.test(clause[limitAt - 1] ?? "")) {
      limit = NOT[limit] ?? "";
      limitAt--;
    }
    if (limit !== "") start = limitAt;
    else {
      const [, behind = ""] = BEHIND.exec(tokens.slice(at + 1, at + 3).join(" ")) ?? [];
      if (behind !== "") {
        limit = /^(?:weniger|darunter|less|below)$/.test(behind) ? "<=" : ">=";
        at += 2;
      }
    }
    // The word of the limit is in the figure: „höchstens“ and „max.“ are one.
    clause.length = Math.max(0, start);
    const figure = `${limit}${unit === "clock" ? timeOf(value) : value}`;
    figures.push(unit === undefined ? figure : `${figure} ${unit}`);
    clause.push(unit === undefined ? figure : `${figure}_${unit}`);
  }
  return { clauses: clauses.filter((clause) => clause.length > 0), figures };
}

/** Words between two numbers of one kind. */
const JOINS = new Set("bis und to and oder or".split(" "));
const startsNumber = (tokens: readonly string[], at: number) => /^[-+]?\d/.test(tokens[at] ?? "");
const timeOf = (value: string) => {
  const [hour = "", minute = "00"] = value.split(/[:.]/);
  return `${Number(hour)}:${minute.padEnd(2, "0")}`;
};

/** The number at this place as `5000` or `2.5`; `place` for one that names a place in the text, `undefined` for any other word. */
function numberAt(
  tokens: readonly string[],
  at: number,
  isGerman: boolean,
  isAfterPlace: boolean,
): { readonly value: string } | "place" | undefined {
  const token = tokens[at] as string;
  const [before = "", next = ""] = [tokens[at - 1], tokens[at + 1]];
  const unit = unitNamed(next);
  const isLimited = LIMITS.has(before) || (BETWEEN.has(before) && LIMITS.has(tokens[at - 2] ?? ""));
  if (ONE.has(token)) return unit !== undefined && ONE_OF.has(unit) ? { value: "1" } : undefined;
  const word = WORDS.get(token);
  // „Die zwei Bildschirme“ is no rule yet, „fünf Proben“ is.
  if (word !== undefined)
    return word !== "2" || isLimited || unit !== undefined ? { value: word } : undefined;
  if (!/\d/.test(token)) return undefined;
  const isPlain = /^\d+(?:\.\d+)*$/.test(token);
  if (isPlain && unit === undefined && (PLACES.has(before) || (isAfterPlace && JOINS.has(before))))
    return "place";
  // So long without a mark between them they are the number of an order, not an amount.
  if (/^\d{7,}$/.test(token) && unit === undefined && !isLimited) return undefined;
  if (DATE.test(token) && !WHOLE.test(token))
    return { value: token.replace(/(?<!\d)0+(?=\d)/g, "") };
  const [, hour, minute] = TIME.exec(token) ?? [];
  if (hour !== undefined && (token.includes(":") || unit === "clock"))
    return { value: `${Number(hour)}:${minute}` };
  return { value: amountOf(token, isGerman) };
}

/** With one mark for the thousands, the same one all along: 1.200.500. */
const WHOLE = /^[-+]?[1-9]\d{0,2}([.,'’])\d{3}(?:\1\d{3})*$/;
/** With one for the decimals behind it, which is another one: 1.200,500. */
const DECIMAL = /^[-+]?(?:\d+|[1-9]\d{0,2}([.,'’])\d{3}(?:\1\d{3})*(?!\1))[.,]\d+$/;

/**
 * An amount in one form, whatever its marks; anything else with a digit in it as it is written, „100x200x5“. So is a number whose marks fit neither way of writing: two that may be
 * the same are different then (`~`), since a hint too many costs a glance and one too few a rule.
 */
function amountOf(token: string, isGerman: boolean): string {
  if (/^[-+]?\d+$/.test(token) || !/^[-+]?\d+(?:[.,'’]\d+)*$/.test(token)) return token;
  const marks = token.replace(/[-+\d]/g, "");
  const thousands = isGerman ? "." : ",";
  // One mark with three places behind it: the language says which of the two it is.
  if (WHOLE.test(token) && (marks.length > 1 || marks === thousands || /['’]/.test(marks)))
    return token.replace(/[^-+\d]/g, "");
  if (!DECIMAL.test(token) || (marks === thousands && /\D\d{3}$/.test(token))) return `~${token}`;
  const at = token.lastIndexOf(marks.at(-1) as string);
  const whole = token.slice(0, at).replace(/[^-+\d]/g, "");
  const rest = token.slice(at + 1).replace(/(?<!0)0+$/, "");
  return rest === "" ? whole : `${whole}.${rest}`;
}

/** A word without its ending, so that „Freigabeblatt drucken“ and „Freigabeblätter druckt“ are not told apart by grammar alone. */
const stemOf = (word: string) =>
  word.length > 4 && /^\p{L}+$/u.test(word) ? word.replace(/(?:e[nmrs]|et|st|[enst])$/u, "") : word;

// ----------------------------------------------------------------------------------------------------------- partners

type Counts = ReadonlyMap<string, number>;

interface Place extends Pick<Sentence, "text" | "at" | "figures" | "words" | "row" | "units"> {
  /** Two sentences that stand beside each other: one may have become two. */
  readonly isPair: boolean;
}

/**
 * The sentences that are free, and each with the next one. A pair is quoted as one text, so nothing may stand between the two: neither a sentence that is taken nor a heading. A step
 * of a list that became two steps is one.
 */
const placesOf = (all: readonly Sentence[], isFree: (one: Sentence) => boolean): Place[] =>
  all.flatMap((one, index): Place[] => {
    if (!isFree(one)) return [];
    const next = all[index + 1];
    const single = { ...one, isPair: false };
    if (next === undefined || !isFree(next) || one.isHeading || next.isHeading) return [single];
    return [
      single,
      {
        ...{
          text: `${one.text} ${next.text}`,
          at: one.at,
          isPair: true,
          row: undefined,
          units: [],
        },
        figures: [...one.figures, ...next.figures],
        words: [...one.words, ...next.words],
      },
    ];
  });

/** „einmal“, "once". */
const ONCE = /^(?:[<>]=?)?1 time$/;
/** `eur` of `>=5000 eur`; empty without a unit. */
const kindOfFigure = (figure: string) => figure.split(" ")[1] ?? "";

/** With less in common it is another sentence. */
const ALIKE = 0.4;
/** Enough for one that has all the numbers. */
const ALIKE_WITH_NUMBERS = 0.25;
const NUMBERS_COUNT = 0.15;
/** Another number of the same kind, „6.000 EUR“ for „5.000 EUR“: this half of a sentence says what became of it, the other one hides it. */
const OTHER_NUMBER_COUNTS = 0.12;
/** A word that stands in more places than this tells none of them from the others. */
const RARE = 60;
/** So many places are looked at for one sentence: those with its rare words, and those about where it stood, as in a table whose rows are alike. */
const [BY_WORDS, NEARBY] = [20, 12];

function partners(places: readonly Place[], sentences: number) {
  const index = new Map<string, number[]>();
  for (const [at, { words }] of places.entries())
    for (const word of new Set(words)) {
      const all = index.get(word);
      if (all === undefined) index.set(word, [at]);
      else all.push(at);
    }
  const near = (one: Sentence): number[] => {
    let [low, high] = [0, places.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((places[middle] as Place).at < one.at) low = middle + 1;
      else high = middle;
    }
    const from = Math.max(0, low - NEARBY);
    return Array.from(
      { length: Math.min(places.length, low + NEARBY) - from },
      (_, at) => from + at,
    );
  };
  // Counted once for each place: a very long sentence can be near to thousands of others (#1012).
  const counts = new Map<Place, { words: Counts; figures: Counts; kinds: ReadonlySet<string> }>();
  const countsOf = (place: Place) => {
    const { words, figures } = place;
    const known = counts.get(place) ?? {
      ...{ words: counted(words), figures: counted(figures) },
      kinds: new Set(figures.map(kindOfFigure)),
    };
    counts.set(place, known);
    return known;
  };
  return (one: Sentence): Place | undefined => {
    const own = { words: counted(one.words), figures: counted(one.figures) };
    const hits = new Map<number, number>();
    for (const word of own.words.keys()) {
      const all = index.get(word) ?? [];
      if (all.length <= RARE) for (const at of all) hits.set(at, (hits.get(at) ?? 0) + 1);
    }
    const byWords = [...hits]
      .sort(([a, x], [b, y]) => y - x || a - b)
      .slice(0, BY_WORDS)
      .map(([at]) => at);
    const kinds = [...new Set(one.figures.map(kindOfFigure))];
    let best: Place | undefined;
    let most = 0;
    for (const at of [...new Set([...byWords, ...near(one)])].sort((a, b) => a - b)) {
      const place = places[at] as Place;
      const there = countsOf(place);
      const alike =
        (2 * commonOf(own.words, there.words)) / (one.words.length + place.words.length);
      const hasNumbers =
        one.figures.length > 0 && commonOf(own.figures, there.figures) === one.figures.length;
      if (alike < (hasNumbers ? ALIKE_WITH_NUMBERS : ALIKE)) continue;
      // Of two that are equally alike the one that is nearer to where it stood.
      const far = Math.abs(place.at - one.at) * Math.min(0.1, 10 / Math.max(1, sentences));
      const numbers = hasNumbers
        ? NUMBERS_COUNT
        : kinds.some((kind) => there.kinds.has(kind))
          ? OTHER_NUMBER_COUNTS
          : 0;
      const score = alike + numbers - (place.isPair ? 0.05 : 0) - far;
      if (score > most) [best, most] = [place, score];
    }
    return best;
  };
}

const counted = (all: readonly string[]): Counts => {
  const counts = new Map<string, number>();
  for (const one of all) counts.set(one, (counts.get(one) ?? 0) + 1);
  return counts;
};

/** How many of the words of one text the other one has as well, each as often as it is there. */
function commonOf(a: Counts, b: Counts): number {
  let common = 0;
  for (const [one, count] of a) common += Math.min(count, b.get(one) ?? 0);
  return common;
}

/** Whether `all` holds each of `some`, as often as it is there. */
const hasAll = (all: readonly string[], some: readonly string[]) =>
  commonOf(counted(some), counted(all)) === some.length;
