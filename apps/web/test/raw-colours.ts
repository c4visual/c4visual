// The raw-colour check of test/tokens.test.ts: it skips comments, so an issue reference such as
// `(#240)` in a comment is no colour, while a hex value in code, a string or a template still is.
// The comment scanner is diagram-ui's, shared with that package's source checks.
import { stripComments } from "@c4visual/diagram-ui/test/strip-comments";

/** A hex colour (`#fff`, `#15171c80`) or a colour function (`rgba(`, `hsl(`, `oklch(`). */
const RAW_COLOUR = /#[0-9a-fA-F]{3,8}\b(?![\w-])|\b(rgba?|hsla?|oklch)\(/g;

/** The raw colours outside comments, each as `<line>: <match>`, in source order. */
export function rawColours(source: string, file: string): string[] {
  const code = stripComments(source, file.endsWith(".css") ? "css" : "script");
  return [...code.matchAll(RAW_COLOUR)].map(
    (match) => `${code.slice(0, match.index).split("\n").length}: ${match[0]}`,
  );
}
