// The raw-colour check of test/canvas-tokens.test.ts and test/bpmn-theme.test.ts (ADR-0012,
// docs/design/README.md): hex values, colour functions, Tailwind palette classes and CSS named
// colours break dark mode alike, so none may appear outside src/theme/tokens.css. Comments are
// skipped with the comment scanner of test/strip-comments.ts: they may cite issues
// and the colours of the designs.
import { stripComments } from "./strip-comments";

/** The CSS named colours (CSS Color 4), lower case. */
export const NAMED_COLOURS: readonly string[] = [
  "aliceblue",
  "antiquewhite",
  "aqua",
  "aquamarine",
  "azure",
  "beige",
  "bisque",
  "black",
  "blanchedalmond",
  "blue",
  "blueviolet",
  "brown",
  "burlywood",
  "cadetblue",
  "chartreuse",
  "chocolate",
  "coral",
  "cornflowerblue",
  "cornsilk",
  "crimson",
  "cyan",
  "darkblue",
  "darkcyan",
  "darkgoldenrod",
  "darkgray",
  "darkgreen",
  "darkgrey",
  "darkkhaki",
  "darkmagenta",
  "darkolivegreen",
  "darkorange",
  "darkorchid",
  "darkred",
  "darksalmon",
  "darkseagreen",
  "darkslateblue",
  "darkslategray",
  "darkslategrey",
  "darkturquoise",
  "darkviolet",
  "deeppink",
  "deepskyblue",
  "dimgray",
  "dimgrey",
  "dodgerblue",
  "firebrick",
  "floralwhite",
  "forestgreen",
  "fuchsia",
  "gainsboro",
  "ghostwhite",
  "gold",
  "goldenrod",
  "gray",
  "green",
  "greenyellow",
  "grey",
  "honeydew",
  "hotpink",
  "indianred",
  "indigo",
  "ivory",
  "khaki",
  "lavender",
  "lavenderblush",
  "lawngreen",
  "lemonchiffon",
  "lightblue",
  "lightcoral",
  "lightcyan",
  "lightgoldenrodyellow",
  "lightgray",
  "lightgreen",
  "lightgrey",
  "lightpink",
  "lightsalmon",
  "lightseagreen",
  "lightskyblue",
  "lightslategray",
  "lightslategrey",
  "lightsteelblue",
  "lightyellow",
  "lime",
  "limegreen",
  "linen",
  "magenta",
  "maroon",
  "mediumaquamarine",
  "mediumblue",
  "mediumorchid",
  "mediumpurple",
  "mediumseagreen",
  "mediumslateblue",
  "mediumspringgreen",
  "mediumturquoise",
  "mediumvioletred",
  "midnightblue",
  "mintcream",
  "mistyrose",
  "moccasin",
  "navajowhite",
  "navy",
  "oldlace",
  "olive",
  "olivedrab",
  "orange",
  "orangered",
  "orchid",
  "palegoldenrod",
  "palegreen",
  "paleturquoise",
  "palevioletred",
  "papayawhip",
  "peachpuff",
  "peru",
  "pink",
  "plum",
  "powderblue",
  "purple",
  "rebeccapurple",
  "red",
  "rosybrown",
  "royalblue",
  "saddlebrown",
  "salmon",
  "sandybrown",
  "seagreen",
  "seashell",
  "sienna",
  "silver",
  "skyblue",
  "slateblue",
  "slategray",
  "slategrey",
  "snow",
  "springgreen",
  "steelblue",
  "tan",
  "teal",
  "thistle",
  "tomato",
  "turquoise",
  "violet",
  "wheat",
  "white",
  "whitesmoke",
  "yellow",
  "yellowgreen",
];

/** A named colour as a whole word: `red`, not `--c4v-red-line`, `bored` or `#c4v-red`. */
const NAMED_COLOUR = new RegExp(`(?<![\\w#-])(?:${NAMED_COLOURS.join("|")})(?![\\w-])`, "gi");

/** Hex values, colour functions and Tailwind palette classes, in any declaration or class. */
const RAW_COLOUR = [
  /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g,
  /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/gi,
  /\b(?:bg|text|border|stroke|fill|ring|outline|shadow|from|via|to|divide|decoration|caret|accent)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})\b/g,
];

/**
 * Tailwind classes with a named colour as arbitrary value (`bg-[white]`, `text-[color:red]`).
 * The palette pattern above covers `bg-white` and `text-red-500`.
 */
const ARBITRARY_NAMED = new RegExp(
  `\\b(?:bg|text|border|stroke|fill|ring|outline|shadow|from|via|to|divide|decoration|caret|accent)-\\[(?:color:)?(?:${NAMED_COLOURS.join("|")})\\]`,
  "gi",
);

/**
 * CSS properties that carry a colour: `color`, `background*`, `fill`, `stroke`, `border*`,
 * `outline*`, the shadows, any `*-color` (`stop-color`, `caret-color`) and custom properties of
 * React Flow and bpmn.io that name one (`--xy-edge-stroke`, `--palette-background-color`).
 */
const CSS_COLOUR_PROPERTY =
  /^(?:color|fill|stroke|background(?:-[\w-]+)?|border(?:-[\w-]+)?|outline(?:-[\w-]+)?|box-shadow|text-shadow|[\w-]+-color|--[\w-]*(?:color|stroke|fill|background|border|outline|shadow)[\w-]*)$/i;

/** The same properties as keys of a React style object (`backgroundColor`, `"--xy-edge-stroke"`). */
const STYLE_COLOUR_KEY =
  /^(?:color|fill|stroke|background\w*|border\w*|outline\w*|boxShadow|textShadow|\w+Color|--[\w-]*(?:color|stroke|fill|background|border|outline|shadow)[\w-]*)$/;

/** `key: value` in a style object, the key bare or quoted; the value up to `,`, `;`, `}` or the line end. */
const STYLE_ENTRY = /(?<![\w$.-])(["']?)(--[\w-]+|[A-Za-z]\w*)\1\s*:\s*([^,;}\n]*)/g;

/** SVG colour attributes in JSX: `fill="red"`, `stroke={"black"}`. */
const JSX_COLOUR_ATTRIBUTE =
  /(?<![\w-])(?:fill|stroke|color|stopColor|floodColor|lightingColor)=\{?\s*(["'`])([^"'`]*)\1/g;

/** String literals in a piece of script. */
const STRING_LITERAL = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;

/** The named colours in one value, as written. */
function namedIn(value: string): string[] {
  return value.match(NAMED_COLOUR) ?? [];
}

/** Named colours in colour-bearing declarations of a stylesheet (comments already removed). */
function cssNamedColours(css: string): string[] {
  const hits: string[] = [];
  for (const [, body = ""] of css.matchAll(/\{([^{}]*)\}/g)) {
    for (const declaration of body.split(";")) {
      const colon = declaration.indexOf(":");
      if (colon < 0) continue;
      const property = declaration.slice(0, colon).trim();
      if (CSS_COLOUR_PROPERTY.test(property)) hits.push(...namedIn(declaration.slice(colon + 1)));
    }
  }
  return hits;
}

/** Named colours in string literals of colour-bearing style entries and JSX attributes. */
function scriptNamedColours(code: string): string[] {
  const hits: string[] = [];
  for (const [, , key = "", value = ""] of code.matchAll(STYLE_ENTRY)) {
    if (!STYLE_COLOUR_KEY.test(key)) continue;
    for (const [, , text = ""] of value.matchAll(STRING_LITERAL)) hits.push(...namedIn(text));
  }
  for (const [, , value = ""] of code.matchAll(JSX_COLOUR_ATTRIBUTE)) hits.push(...namedIn(value));
  return hits;
}

/**
 * The raw colours in `source` outside comments: hex values, colour functions, palette classes,
 * then named colours in colour-bearing declarations (`.css`) or style entries and SVG attributes
 * (scripts). `transparent`, `currentColor`, `inherit` and `none` are no colours here.
 */
export function rawColours(source: string, file: string): string[] {
  const css = file.endsWith(".css");
  const code = stripComments(source, css ? "css" : "script");
  const named = css ? cssNamedColours(code) : scriptNamedColours(code);
  return [
    ...RAW_COLOUR.flatMap((pattern) => code.match(pattern) ?? []),
    ...(code.match(ARBITRARY_NAMED) ?? []),
    ...named,
  ];
}
