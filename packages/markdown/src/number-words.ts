// Numbers in words: „dreizehn“, „zweimal“, „eine halbe Stunde“ (figures.ts, #837, #1021).
import { unitNamed } from "./units";

const inOrder = (words: string, from: number, step = 1) =>
  words.split(" ").map((word, at) => [word, from + at * step] as const);

const GERMAN = inOrder("zwei drei vier fünf sechs sieben acht neun", 2);
const ENGLISH = inOrder("two three four five six seven eight nine", 2);
const GERMAN_TENS = inOrder(
  "zwanzig dreißig vierzig fünfzig sechzig siebzig achtzig neunzig",
  20,
  10,
);
const ENGLISH_TENS = inOrder("twenty thirty forty fifty sixty seventy eighty ninety", 20, 10);

/** What a word counts, as it is written with digits. One alone is an article as well. */
export const WORDS: ReadonlyMap<string, string> = new Map(
  [
    ...GERMAN,
    ...ENGLISH,
    ...inOrder("zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn", 10),
    ...inOrder(
      "ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen",
      10,
    ),
    ...GERMAN_TENS,
    ...ENGLISH_TENS,
    ["dreissig", 30] as const,
    ...GERMAN_TENS.flatMap(([ten, tens]) =>
      [["ein", 1] as const, ...GERMAN].map(
        ([one, ones]) => [`${one}und${ten}`, tens + ones] as const,
      ),
    ),
    ...ENGLISH_TENS.flatMap(([ten, tens]) =>
      [["one", 1] as const, ...ENGLISH].map(
        ([one, ones]) => [`${ten}-${one}`, tens + ones] as const,
      ),
    ),
    ...["", "ein"].flatMap((one) => [
      [`${one}hundert`, 100] as const,
      [`${one}tausend`, 1000] as const,
    ]),
    ...GERMAN.flatMap(([one, ones]) => [
      [`${one}hundert`, ones * 100] as const,
      [`${one}tausend`, ones * 1000] as const,
    ]),
    ["hundred", 100] as const,
    ["thousand", 1000] as const,
  ].map(([word, value]) => [word, String(value)]),
);

/** Most sentences have none of these. */
const SOME = /mal|half|halb|viertel|quarter|once|twice|thrice/;
/** „noch einmal“ counts nothing, „einmal täglich“ and "once a day" do. */
const ONCE =
  /(?<!\p{L}|noch )(?:einmal|once)(?= (?:(?:pro|je|täglich|wöchentlich|monatlich|jährlich|stündlich|am tag|in der woche|im (?:monat|quartal|jahr)|per|daily|weekly|monthly|yearly)|(?:an?|every|each) (?:minute|hour|shift|day|week|month|quarter|year))(?!\p{L}))/gu;

/**
 * A text in small letters with the numbers that are more than one word, or a part of one, in digits: „zweimal“, „eine halbe Stunde“, „zweieinhalb Tage“, "three quarters of an hour". A half
 * and a quarter count only with their unit: „halb voll“ is no amount.
 */
export function withDigits(text: string): string {
  if (!SOME.test(text)) return text;
  const withUnit = (value: string) => (all: string, unit: string) =>
    unitNamed(unit) === undefined ? all : `${value} ${unit}`;
  const andHalf = (all: string, word: string) => {
    const whole = /^\d/.test(word) ? word : /^(?:ein|one)$/.test(word) ? "1" : WORDS.get(word);
    return whole === undefined ? all : `${whole}.5`;
  };
  return text
    .replace(ONCE, "1 mal")
    .replace(/(?<!\p{L})(?:twice|thrice)(?!\p{L})/gu, (word) =>
      word === "twice" ? "2 mal" : "3 mal",
    )
    .replace(/(?<!\p{L})(\p{L}{3,20})mal(?!\p{L})/gu, (all, word) =>
      WORDS.has(word) ? `${word} mal` : all,
    )
    .replace(/(?<!\p{L})anderthalb(?!\p{L})/gu, "1.5")
    .replace(/(?<!\p{L})(\p{L}{3,10})einhalb(?!\p{L})/gu, andHalf)
    .replace(/(?<!\p{L})halbe[nmrs]? (\p{L}{1,12})(?!\p{L})/gu, withUnit("0.5"))
    .replace(/(?<!\p{L})drei[ -]?viertel ?(\p{L}{1,12})(?!\p{L})/gu, withUnit("0.75"))
    .replace(/(?<!\p{L})viertel(?= \p{L}|\p{L}{4}) ?(\p{L}{1,12})(?!\p{L})/gu, withUnit("0.25"))
    .replace(/(?<!\p{L})(?:an?|one) (\p{L}{1,12}) and a half(?!\p{L})/gu, withUnit("1.5"))
    .replace(/(?<![\p{L}\d.,])(\p{L}{3,20}|\d{1,6}) and a half(?!\p{L})/gu, andHalf)
    .replace(/(?<!\p{L})half[ -](?:an? )?(\p{L}{1,12})(?!\p{L})/gu, withUnit("0.5"))
    .replace(
      /(?<!\p{L})three[ -]quarters?[ -](?:of an? )?(\p{L}{1,12})(?!\p{L})/gu,
      withUnit("0.75"),
    )
    .replace(/(?<!\p{L})quarter[ -](?:of an? )?(\p{L}{1,12})(?!\p{L})/gu, withUnit("0.25"));
}
