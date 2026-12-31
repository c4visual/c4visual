// How long the names of a drawing take, whatever stands in it (#1027): each text is one that took many seconds, or minutes, when a rule read the same signs again and again. Now each takes
// a small part of a second. So the limit has room for a slow machine, and what breaks the rule is far above it.
import { expect, test } from "vitest";
import { exchangeNames } from "../src/exchange-names";

const SIGNS = 1_000_000;
const LIMIT_MS = 3000;

test.each([
  ["tags that never end", "<a ", ""],
  ["signs that open a tag", "<", ""],
  ["tags with a quote that never ends", '<a "', ""],
  ["values that never end", "<a name='", ""],
  ["comments that never end", "<!--", ""],
  ["sections that never end", "<![CDATA[", ""],
  ["instructions that never end", "<?", ""],
  ["comments that never end among words", "<!--", "<text>"],
  ["sections that never end among words", "<![CDATA[", "<text>"],
  ["elements with words that never end", "<text>", ""],
  ["a tag with spaces only", " ", "<a"],
  ["a tag with names only", "b", "<a "],
  ["spaces after a name", "b   ", "<a "],
  ["a long name", " ", '<a name="'],
  ["characters that never end", "&#x1", "<text>"],
])("%s", (_, part, start) => {
  const xml = start + part.repeat(SIGNS / part.length);
  const from = Date.now();
  exchangeNames(xml, (words) => `${words}!`);
  expect(Date.now() - from).toBeLessThan(LIMIT_MS);
});
