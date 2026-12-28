const RAISED = "0123456789+-=()ni";
const RAISED_AS =
  "\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079\u207a\u207b\u207c\u207d\u207e\u207f\u2071";
const LOWERED = "0123456789+-=()";
const LOWERED_AS =
  "\u2080\u2081\u2082\u2083\u2084\u2085\u2086\u2087\u2088\u2089\u208a\u208b\u208c\u208d\u208e";

/** A raised or lowered text as text shows it: "10" and a raised "5" are 10⁵ and never 105. */
export function scriptOf(text: string, isRaised: boolean): string {
  const [from, to] = isRaised ? [RAISED, RAISED_AS] : [LOWERED, LOWERED_AS];
  const signs = [...text.trim()].map((sign) => [...to][[...from].indexOf(sign)]);
  if (signs.every((sign) => sign !== undefined)) return signs.join("");
  // A mark such as * means the same on the line.
  return /[\p{L}\d]/u.test(text) ? `${isRaised ? "^" : "_"}${text.trim()}` : text.trim();
}
