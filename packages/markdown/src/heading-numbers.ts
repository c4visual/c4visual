// Whether a heading begins with its own number, „2.1 Waage einschalten“, or with an amount, „5 Minuten warten“ (figures.ts, #949).
import { unitNamed } from "./units";

/** The number, the point behind it, and the begin of what follows; never more of it, since a heading can be long. */
const NUMBERED = /^(\s*(\d+(?:\.\d+)*)(\.?)\s+)(\S{1,30})/u;
/** 1.000 and 10 000: no section has such a number. */
const THOUSANDS = /^\s*\d{1,3}(?:[. ]\d{3})+(?!\d)/;
/** „24. 12. geschlossen“ and „24. Dezember“ begin with a day. */
const DAY =
  /^\s*\d{1,2}\.\s(?:\d{1,2}\.\s|(?:januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)(?!\p{L}))/iu;
/** „5 % Zuschlag“, „3 x drücken“, „5 – 10 Minuten“. */
const AMOUNT = /^\s*\d+(?:\.\d+)*\s+(?:[%‰°€$£′″]|[x×](?!\p{L})|[–—-]\s*\d)/iu;

interface Start {
  readonly numbers: readonly number[];
  /** The number, the point behind it and the space. */
  readonly length: number;
  /** „3. Waage“: nobody writes an amount like that. */
  readonly hasPoint: boolean;
  /** A unit stands behind it. In small letters it is one for sure, „5 kg“; „2 Personen einweisen“ can be a title. */
  readonly unit: "sure" | "perhaps" | undefined;
}

function startOf(text: string): Start | undefined {
  const [all, own = "", number = "", point, next = ""] = NUMBERED.exec(text) ?? [];
  if (all === undefined || THOUSANDS.test(text) || DAY.test(text)) return undefined;
  const word = /^[\p{L}/]+/u.exec(next)?.[0];
  const isUnit = AMOUNT.test(text) || unitNamed(word?.toLowerCase()) !== undefined;
  return {
    ...{ numbers: number.split(".").map(Number), length: own.length, hasPoint: point !== "" },
    unit: !isUnit ? undefined : /^\p{Lu}/u.test(next) ? "perhaps" : "sure",
  };
}

/** 2.4 behind 2.3 or 2.3.1, and 2.1 behind 2. */
function isAfter(numbers: readonly number[], last: readonly number[]): boolean {
  const end = numbers.length - 1;
  if (!numbers.slice(0, end).every((one, at) => one === last[at])) return false;
  return last.length > 0 && last.length >= end && numbers[end] === (last[end] ?? 0) + 1;
}

/**
 * For each heading of a text how much of its start is its own number, which says nothing. A point behind it or between two numbers makes it one, and so does the order: „3 Schrauben
 * lösen“ is the third section where a second one stands before it or a fourth one behind it, and three screws elsewhere. With a unit behind it it is an amount, „5 kg einfüllen“;
 * only „2 Personen einweisen“ between a 1 and a 3 and „2.4 Stunden erfassen“ behind a 2.3 are titles. In doubt it is an amount: a hint too many costs a glance.
 */
export function ownNumbers(headings: readonly string[]): number[] {
  const starts = headings.map(startOf);
  const singles = starts.flatMap((start) =>
    start?.numbers.length === 1 ? [start.numbers[0] as number] : [],
  );
  // How far the sections count on from 1, whatever stands between them. One alone does not count.
  let sections = 0;
  for (const one of singles) if (one === sections + 1) sections++;
  let [section, single] = [0, 0];
  let last: readonly number[] = [];
  return starts.map((start, at) => {
    if (start === undefined) return 0;
    const { numbers, length, hasPoint, unit } = start;
    const follows = isAfter(numbers, last);
    last = numbers;
    if (numbers.length > 1)
      return hasPoint || unit === undefined || (unit === "perhaps" && follows) ? length : 0;
    const number = numbers[0] as number;
    const isNext = number === section + 1;
    if (isNext) section++;
    const [isBehind, isBefore] = [
      singles[single - 1] === number - 1,
      singles[single + 1] === number + 1,
    ];
    single++;
    // „2 Zeiten“ above a „2.1“.
    const child = starts[at + 1]?.numbers ?? [];
    if (hasPoint || (child.length > 1 && child[0] === number)) return length;
    if (unit !== undefined) return unit === "perhaps" && isBehind && isBefore ? length : 0;
    return (isNext && sections > 1) || isBehind || isBefore ? length : 0;
  });
}
