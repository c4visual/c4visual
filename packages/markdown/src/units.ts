// The units of the numbers in a text (figures.ts), whatever the way they are written, and the ones that only the size of a letter tells apart (#949).

const group = (names: Readonly<Record<string, string>>) =>
  new Map(Object.entries(names).flatMap(([name, all]) => all.split(" ").map((one) => [one, name])));

const UNITS = group({
  eur: "eur euro euros €",
  usd: "usd $ dollar dollars",
  chf: "chf franken",
  gbp: "gbp £",
  "%": "% prozent percent",
  "‰": "‰ promille",
  "′": "′",
  "″": "″",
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
  km: "km kilometer kilometern",
  inch: "zoll inch inches",
  l: "l liter litern",
  ml: "ml milliliter",
  "°c": "°c",
  "°f": "°f",
  "°": "° grad",
  // Two people, two signatures: a rule as good as an amount.
  person: "person personen persons people",
  signature: "unterschrift unterschriften signature signatures",
  bar: "bar",
  v: "v volt",
  ampere: "ᴀ ampere",
  kw: "kw kilowatt",
  time: "mal male times",
  turn: "umdrehung umdrehungen",
  // In small letters it is a nanometre.
  newtonmetre: "ɴm",
});
/** Those that stand for themselves, in the letters {@link markCases} gives them. */
const SYMBOLS = new Set(
  `mw ᴍw gw mwh kwh ᴍwh gwh mv kv ᴍv ma ka ᴍa mah ᴍah va kva ᴍva hz khz mhz ᴍhz ghz pa pᴀ hpa kpa mpa ᴍpa gpa mbar kj mj ᴍj mn kn ᴍn nm knm
  mg µg ᴍg dm µm ha cl dl hl ms ᴍs µs ns mꜱ µꜱ kꜱ ω mω kω ᴍω ohm mohm kohm ᴍohm w j n ᴋ mk ᴍk sv msv µsv ᴍsv ws mws kws ᴍws var mvar kvar ᴍvar mnm ᴍnm pf nf µf mf ᴍf µh mh ᴍh bit kbit mbit gbit kb kʙ mb ᴍb mʙ ᴍʙ gb gʙ tb tʙ rpm mol mmol
  m2 m3 cm2 cm3 mm2 mm3 km2 dm3`.split(/\s+/),
);

/** The unit a word names, one name for all ways to write it; also „l/min“. */
export function unitNamed(word: string | undefined): string | undefined {
  if (word === undefined) return undefined;
  const one = UNITS.get(word) ?? (SYMBOLS.has(word) ? word : undefined);
  if (one !== undefined || !word.includes("/")) return one;
  const parts = word.split("/").map((part) => (part === "" ? undefined : unitNamed(part)));
  return parts.includes(undefined) ? undefined : parts.join("/");
}

/** Whether a word is the sign of a unit, „kg“ and „l/min“, and no word that says something else as well: „Tag“, „min.“, „Größe M“. */
export const isSign = (word: string) =>
  unitNamed(word) !== undefined &&
  (/[^\p{L}]/u.test(word) ||
    (word.length > 1 &&
      (SYMBOLS.has(word) || /^(?:kg|[mck]m|ml|kw|bar|eur|usd|chf|gbp)$/.test(word))));

/** Small letters that no text has: what stood there as a capital still differs once all is in small letters. */
const CAPITAL: Readonly<Record<string, string>> = {
  ...{ A: "ᴀ", B: "ʙ", G: "ɢ", K: "ᴋ", N: "ɴ", S: "ꜱ", T: "ᴛ" },
};
const capital = (letter: string) => CAPITAL[letter] ?? letter;

/**
 * Mega and milli stand before these. Not where one of the two is no unit anybody uses, since then the other is written carelessly: „MM“ and „ML“ in capitals, „mbit/s“.
 */
const MEGA = /^M(?=(?:w[hs]?|v|va|var|ah?|pa|hz|j|n|nm|b|g|ω|Ω|ohm|sv|s|t|f|h|k)(?:$|[/·*]))/iu;

/** One part of a unit, „µS“ of „µS/cm“. Where only the size of a letter tells two units apart the capital is marked. */
function markPart(part: string): string {
  // Byte and bit, siemens and second.
  let marked = part.replace(/^([kKmMgGtT])B$/, "$1ʙ").replace(/^([mMµkK])S$/, "$1ꜱ");
  // Newton metre and nanometre, picoampere and pascal.
  marked = marked.replace(/^N(?=[mM]$)/, "ɴ").replace(/^pA$/, "pᴀ");
  return marked.startsWith("M") && MEGA.test(part) ? `ᴍ${marked.slice(1)}` : marked;
}

const SHORT_WORD = /(?<!\p{L})\p{L}{1,4}(?:[/·*]\p{L}{1,4}\d?)*(?!\p{L})/gu;
/** A letter alone is a unit only behind a number: „5 g“ and „5 G“, „16 A“. „5 M“ and „24 H“ are written carelessly. */
const ALONE = /(?<=\d[\s-]?)([ABGKNST])(?![\p{L}\d])/gu;

/** The text with its units marked, before it is put into small letters: „5 mW“ and „5 MW“ stay two. */
export function markCases(text: string): string {
  return text
    .replaceAll("μ", "µ")
    .replace(SHORT_WORD, (unit) =>
      unit
        .split(/([/·*])/)
        .map(markPart)
        .join(""),
    )
    .replace(ALONE, capital);
}
