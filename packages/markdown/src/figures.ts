import type { Block, Inline } from "./tree";

// Which sentences of an old text that hold a number, an amount or a limit are gone or read differently in a new one (#837). By fixed rules, for German and English: a person who revises
// a text, or has it revised, sees at a glance where a rule may have changed. It says where to look, never that a rule is wrong, and it cannot find a rule that has no number.

/** `missing`: nothing like it is left. `number`: a number, its unit or its limit is gone or another one. `wording`: the numbers are there, the words are others. */
export interface ChangedFigure {
  readonly kind: "missing" | "number" | "wording";
  readonly before: string;
  /** What stands in its place now. */
  readonly after?: string;
}

const KINDS = ["missing", "number", "wording"] as const;

/** The sentences of `before` with a number that do not stand in `after` any more as they were: first those whose number is gone, each kind in the order of the text. */
export function changedFigures(before: readonly Block[], after: readonly Block[]): ChangedFigure[] {
  const [old, now] = [sentencesOf(before), sentencesOf(after)];
  const exact = new Set(now.map(({ exact }) => exact));
  const loose = new Set(now.map(({ loose }) => loose));
  const lines = [...new Set(now.map(({ line }) => ` ${line} `))].join("\n");
  const isThere = (one: Sentence) =>
    exact.has(one.exact) || loose.has(one.loose) || lines.includes(` ${one.exact} `);
  const kept = new Set(old.filter(isThere).map(({ exact }) => exact));
  // One that another sentence of the old text has already is not what this one became.
  const free = now.filter(({ exact }) => !kept.has(exact));
  const places = placesOf(free);
  const index = indexOf(places);
  const found = old.flatMap((one): ChangedFigure[] => {
    if (!one.isRule || kept.has(one.exact)) return [];
    const partner = partnerOf(one, places, index);
    if (partner === undefined) return [{ kind: "missing", before: one.text }];
    const kind = hasAll(partner.figures, one.figures) ? "wording" : "number";
    return [{ kind, before: one.text, after: partner.text }];
  });
  return KINDS.flatMap((kind) => found.filter((one) => one.kind === kind));
}

// ---------------------------------------------------------------------------------------------------------- sentences

interface Sentence {
  readonly text: string;
  /** All of its line, as `exact`. */
  readonly line: string;
  /** Each number with its unit and its limit, `>=5000 eur`. */
  readonly figures: readonly string[];
  /** Its words without endings and articles, numbers as `figures` has them. */
  readonly words: readonly string[];
  /** The same sentence, whatever its marks and signs. */
  readonly exact: string;
  /** The same but for articles, endings and the order of its words. */
  readonly loose: string;
  /** It holds a number, or hangs on the sentence before it that does. */
  readonly isRule: boolean;
}

const plain = (nodes: readonly Inline[]): string =>
  nodes
    .map((node) => {
      if ("children" in node) return plain(node.children);
      if (node.kind === "break") return "\n";
      return node.kind === "text" || node.kind === "code" ? node.text : " ";
    })
    .join("");

/** The lines of a text; a row of a table is one, since a cell alone says nothing. */
function linesOf(blocks: readonly Block[]): string[] {
  return blocks.flatMap((block): string[] => {
    switch (block.kind) {
      case "heading":
      case "paragraph":
        return plain(block.children).split("\n");
      case "list":
        return block.items.flatMap((item) => linesOf(item.blocks));
      case "quote":
        return linesOf(block.blocks);
      case "table":
        return [block.head, ...block.rows].map((row) =>
          row
            .map((cell) => plain(cell).replace(/\s+/g, " ").trim())
            .filter((cell) => cell !== "")
            .join(" – "),
        );
      case "code":
        return block.text.split("\n");
      default:
        return [];
    }
  });
}

/** Words that end with a point and no sentence. */
const SHORT =
  /(?:^|[\s(])(?:z\.\s?b|d\.\s?h|u\.\s?a|i\.\s?d\.\s?r|ca|nr|no|abs|art|bzw|usw|etc|evtl|ggf|inkl|exkl|max|min|mind|vgl|std|stk|tel|e\.\s?g|i\.\s?e|approx|incl|[a-z]|\d{1,2})\.$/i;

function partsOf(line: string): string[] {
  const parts: string[] = [];
  let part = "";
  for (const piece of line
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?]["“”»)]?) /)) {
    part = part === "" ? piece : `${part} ${piece}`;
    if (SHORT.test(part)) continue;
    parts.push(part);
    part = "";
  }
  return part === "" ? parts : [...parts, part];
}

/** Such a sentence speaks of the limit that the one before it names. */
const HANGS_ON =
  /^(?:darunter|darüber|unterhalb|oberhalb|sonst|andernfalls|ansonsten|below (?:that|this|it)|above (?:that|this|it)|otherwise)(?![\p{L}])/iu;

/** What a text leaves open says no rule. */
const OPEN = /^\s*(?:offen|open)\s*:/i;

function sentencesOf(blocks: readonly Block[]): Sentence[] {
  return linesOf(blocks).flatMap((written) => {
    if (OPEN.test(written)) return [];
    const parts = partsOf(written);
    const said = parts.map(read);
    const line = said.map(({ words }) => words.join(" ")).join(" ");
    let isRule = false;
    return parts.map((text, at): Sentence => {
      const { figures, words } = said[at] as ReturnType<typeof read>;
      isRule = figures.length > 0 || (isRule && HANGS_ON.test(text));
      const content = words.filter((word) => !ARTICLES.has(word)).map(stemOf);
      return {
        ...{ text, line, figures, words: content, isRule, exact: words.join(" ") },
        // With two numbers their order says which belongs to what.
        loose: (figures.length > 1 ? content : [...content].sort()).join(" "),
      };
    });
  });
}

// ------------------------------------------------------------------------------------------------------------ numbers

const group = (names: Readonly<Record<string, string>>) =>
  new Map(Object.entries(names).flatMap(([name, all]) => all.split(" ").map((one) => [one, name])));

/** How a number is limited, by the words before it. */
const LIMITS = group({
  ">=": "ab mindestens mind min wenigstens frühestens from least ≥ >=",
  ">": "über mehr oberhalb übersteigt überschreitet übersteigen überschreiten over above exceeds exceed exceeding > more",
  "<=": "bis höchstens maximal max spätestens innerhalb binnen up most within until ≤ <= maximum",
  "<": "unter weniger unterhalb unterschreitet unterschreiten below under less fewer <",
});
const NOT: Readonly<Record<string, string>> = { ">": "<=", "<": ">=", ">=": "<", "<=": ">" };
/** Words that may stand between the limit and its number: „bis zu 5“, "more than 5", „innerhalb von 3“. */
const BETWEEN = new Set("zu zum als von einem einer den dem der to than at of a the".split(" "));
/** Behind the number: „5.000 EUR oder mehr“. */
const BEHIND =
  /^(?:oder|und|or|and) (mehr|höher|darüber|more|above|weniger|darunter|less|below)(?![\p{L}])/u;

const UNITS = group({
  eur: "eur euro euros €",
  usd: "usd $ dollar dollars",
  chf: "chf franken",
  gbp: "gbp £",
  "%": "% prozent percent",
  st: "stück stk stücke pieces pcs piece",
  sec: "sekunde sekunden s sek seconds second",
  minute: "min minute minuten minutes",
  hour: "stunde stunden h std hours hour",
  day: "tag tage tagen tages day days",
  workday: "arbeitstag arbeitstage arbeitstagen werktag werktage werktagen workday workdays",
  week: "woche wochen week weeks",
  month: "monat monate monaten months month",
  year: "jahr jahre jahren years year",
  clock: "uhr o'clock",
  kg: "kg kilo kilogramm",
  g: "g gramm",
  t: "t tonnen tonne",
  mm: "mm millimeter",
  cm: "cm zentimeter",
  m: "m meter metern",
  l: "l liter litern",
  "°c": "°c grad",
  // Two people, two signatures: a rule as good as an amount.
  person: "person personen persons people",
  signature: "unterschrift unterschriften signature signatures",
  bar: "bar",
  v: "v volt",
  a: "ampere",
  kw: "kw",
  nm: "nm",
});
const PER = new Set(["eur", "usd", "chf", "gbp"]);

const WORDS = new Map(
  [
    "zwei drei vier fünf sechs sieben acht neun zehn elf zwölf",
    "two three four five six seven eight nine ten eleven twelve",
  ].flatMap((all) => all.split(" ").map((word, at) => [word, String(at + 2)] as const)),
);
/** A number behind one of these names a place, and changes with every new line above it. */
const PLACES = new Set(
  "schritt schritte schritten punkt abschnitt kapitel seite abbildung abb bild tabelle zeile spalte position pos nr nummer version iso din en iec step steps section chapter page figure table line row column item number".split(
    " ",
  ),
);
const ARTICLES = new Set(
  "der die das den dem des ein eine einen einem einer eines the a an".split(" "),
);

const NUMBER = /^\d{1,3}(?:[.,'’]\d{3})+(?:[.,]\d{1,2})?$|^\d+(?:[.,]\d+)?$/;
/** Days, times and versions stay as they are written. */
const FIXED = /^\d{1,4}(?:[.:/-]\d{1,4}){1,3}\.?$/;

/** A sentence as words in small letters, each number as one word with its unit and its limit: „Ab 5.000 € netto“ is `>=5000 eur` and `netto`. */
function read(text: string): { readonly words: string[]; readonly figures: string[] } {
  const tokens = text
    .normalize("NFKC")
    .toLowerCase()
    // 50 000, as some write it, and what stands right at a number.
    .replace(/(?<![\d.,])(\d{1,3}) (?=\d{3}(?: \d{3})*(?![\d.,]))/g, "$1.")
    .replace(/(\d)\s?(€|\$|£|%|°c)/g, "$1 $2 ")
    .replace(/(€|\$|£|≥|≤|>=|<=|<|>)\s?(?=\d)/g, " $1 ")
    .replace(/(\d)(eur|kg|mm|cm|min|h|g|m|t|l|v|kw|nm|s)(?![\p{L}\d])/gu, "$1 $2")
    .replace(/(\d)\s?[–—-]\s?(?=\d+(?![\d.-]*[-.]\d))/g, "$1 bis ")
    .split(/[\s"“”„»«‚‘()[\]{}…]+/)
    .map((token) => token.replace(/^[^\p{L}\d€$£%°≥≤<>]+|[^\p{L}\d€$£%°≥≤<>]+$/gu, ""))
    .filter((token) => token !== "");
  const words: string[] = [];
  const figures: string[] = [];
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at] as string;
    const value = numberAt(tokens, at);
    if (value === undefined) {
      words.push(token);
      continue;
    }
    // Its currency may stand before it.
    let start = words.length;
    let unit = UNITS.get(tokens[at + 1] ?? "");
    if (unit !== undefined) at++;
    else if (PER.has(UNITS.get(words[start - 1] ?? "") ?? ""))
      unit = UNITS.get(words[--start] as string);
    let limitAt = start - 1;
    while (limitAt >= start - 2 && BETWEEN.has(words[limitAt] ?? "")) limitAt--;
    let limit = LIMITS.get(words[limitAt] ?? "") ?? "";
    if (limit !== "" && /^(?:nicht|not|no)$/.test(words[limitAt - 1] ?? "")) {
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
    // The words of the limit stay as they are: „mindestens“ for „ab“ is the same limit in other words.
    const said = words.slice(start).filter((word) => !UNITS.has(word) && !BETWEEN.has(word));
    words.length = start;
    const figure = `${limit}${value}${unit === undefined ? "" : ` ${unit}`}`;
    figures.push(figure);
    words.push(...said, figure.replaceAll(" ", "_"));
  }
  return { words, figures };
}

/** The number at this place as `5000` or `2.5`; `undefined` for a code, a place in a text and any other word. */
function numberAt(tokens: readonly string[], at: number): string | undefined {
  const token = tokens[at] as string;
  const [before = "", next = ""] = [tokens[at - 1], tokens[at + 1]];
  const word = WORDS.get(token);
  if (word !== undefined) {
    const isLimited =
      LIMITS.has(before) || (BETWEEN.has(before) && LIMITS.has(tokens[at - 2] ?? ""));
    return isLimited || UNITS.has(next) ? word : undefined;
  }
  if (!/^\d/.test(token) || PLACES.has(before)) return undefined;
  if (NUMBER.test(token)) {
    // So long without a mark between them they are the number of an order, not an amount.
    if (/^\d{7,}$/.test(token)) return undefined;
    const isGrouped = /^\d{1,3}(?:[.,'’]\d{3})+(?:[.,]\d{1,2})?$/.test(token);
    const [whole = "", part = ""] = isGrouped
      ? [token.replace(/[.,]\d{1,2}$/, "").replace(/\D/g, ""), /[.,](\d{1,2})$/.exec(token)?.[1]]
      : token.split(/[.,]/);
    const rest = (part ?? "").replace(/0+$/, "");
    return rest === "" ? whole : `${whole}.${rest}`;
  }
  return FIXED.test(token) ? token.replace(/\.$/, "") : undefined;
}

/** A word without its ending, so that „Freigabeblatt drucken“ and „Freigabeblätter druckt“ are not told apart by grammar alone. */
const stemOf = (word: string) =>
  word.length > 4 && /^\p{L}+$/u.test(word) ? word.replace(/(?:e[nmrs]|et|st|[enst])$/u, "") : word;

// ----------------------------------------------------------------------------------------------------------- partners

interface Place {
  readonly text: string;
  readonly figures: readonly string[];
  readonly words: readonly string[];
  /** Two sentences: one may have become two. */
  readonly isPair: boolean;
}

const placesOf = (all: readonly Sentence[]): Place[] =>
  all.flatMap((one, at): Place[] => {
    const next = all[at + 1];
    const single = { ...one, isPair: false };
    if (next === undefined) return [single];
    return [
      single,
      {
        text: `${one.text} ${next.text}`,
        figures: [...one.figures, ...next.figures],
        words: [...one.words, ...next.words],
        isPair: true,
      },
    ];
  });

/** With less in common it is another sentence. */
const ALIKE = 0.4;
/** Enough for one that has all the numbers. */
const ALIKE_WITH_NUMBERS = 0.25;

/** The places by the words in them, so that a long text is not compared sentence by sentence. */
type Index = ReadonlyMap<string, readonly (readonly [place: number, count: number])[]>;

function indexOf(places: readonly Place[]): Index {
  const index = new Map<string, (readonly [number, number])[]>();
  for (const [at, { words }] of places.entries())
    for (const [word, count] of counted(words)) {
      const all = index.get(word);
      if (all === undefined) index.set(word, [[at, count]]);
      else all.push([at, count]);
    }
  return index;
}

function partnerOf(one: Sentence, places: readonly Place[], index: Index): Place | undefined {
  const common = new Uint32Array(places.length);
  for (const [word, count] of counted(one.words))
    for (const [at, there] of index.get(word) ?? [])
      common[at] = (common[at] as number) + Math.min(count, there);
  let best: Place | undefined;
  let most = 0;
  for (const [at, place] of places.entries()) {
    const alike = (2 * (common[at] as number)) / (one.words.length + place.words.length);
    // Whether it has the numbers is asked only where it can matter: in a table all rows are alike.
    if (alike < ALIKE_WITH_NUMBERS || alike + 0.15 <= most) continue;
    const hasNumbers = one.figures.length > 0 && hasAll(place.figures, one.figures);
    if (alike < ALIKE && !hasNumbers) continue;
    const score = alike + (hasNumbers ? 0.15 : 0) - (place.isPair ? 0.05 : 0);
    if (score > most) [best, most] = [place, score];
  }
  return best;
}

const counted = (all: readonly string[]) => {
  const counts = new Map<string, number>();
  for (const one of all) counts.set(one, (counts.get(one) ?? 0) + 1);
  return counts;
};

/** Whether `all` holds each of `some`, as often as it is there. */
function hasAll(all: readonly string[], some: readonly string[]): boolean {
  const counts = counted(all);
  return [...counted(some)].every(([one, count]) => (counts.get(one) ?? 0) >= count);
}
