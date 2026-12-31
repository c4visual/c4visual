// The Monaco side of the editor without Monaco: the theme from the tokens, the .c4v highlighting
// against the grammar, and the editor session against a fake of the Monaco namespace (the E2E
// suite runs the real one); both comparisons' diff options, the feature list, the
// keys without Ctrl+K chords, the cancellation filter and the overview ruler colours that
// a theme change forgets: the find marks' and every model's (against Monaco's own find
// decorations); the status line's ↑ and ↓ and the error marks beside the line numbers.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import tokensCss from "@c4visual/diagram-ui/theme/tokens.css?raw";
import { c4visualMonarch } from "@c4visual/dsl/monarch";
import { FindDecorations } from "monaco-editor/editor/contrib/find/browser/findDecorations";
import { describe, expect, test } from "vitest";
import grammar from "../../../packages/dsl/src/c4visual.langium?raw";
import {
  c4visualLanguage,
  DECLARATION_KEYWORDS,
  STATEMENT_DECLARATION_KEYWORDS,
} from "../src/features/editor/monaco/c4v-highlighting";
import {
  createEditorSession,
  DIFF_EDITOR_OPTIONS,
  editorOptions,
  PROBLEM_COMMANDS,
} from "../src/features/editor/monaco/editor-session";
import {
  bindErrorMarks,
  ERROR_MARK_CLASS,
  errorLines,
} from "../src/features/editor/monaco/error-marks";
import featuresSource from "../src/features/editor/monaco/features.ts?raw";
import { editorKeybindingRules, reboundKeys } from "../src/features/editor/monaco/keybindings";
import {
  FIND_MARK_DECORATIONS,
  forgetFindMarkColors,
  forgetRulerMarkColors,
  isMonacoCancellation,
  type MonacoApi,
} from "../src/features/editor/monaco/load-monaco";
import loadMonacoSource from "../src/features/editor/monaco/load-monaco.ts?raw";
import {
  MONACO_ALPHA,
  MONACO_COLORS,
  MONACO_TOKEN_RULES,
  monacoColor,
  monacoTheme,
  type TokenReader,
} from "../src/features/editor/monaco/theme";
import conflictCompareSource from "../src/features/proposals/conflict-compare-editor.tsx?raw";

/** The tokens of one block of tokens.css (`:root` or `.dark`), dark over light. */
function tokens(theme: "light" | "dark"): TokenReader {
  const block = (selector: string) =>
    new Map(
      [
        ...(tokensCss.split(`${selector} {`)[1]?.split("}")[0] ?? "").matchAll(
          /--c4v-([\w-]+):\s*([^;]+);/g,
        ),
      ].map(([, name, value]) => [name as string, (value as string).trim()]),
    );
  const light = block(":root");
  const values = theme === "dark" ? new Map([...light, ...block(".dark")]) : light;
  return (name) => values.get(name) ?? "";
}

type Rgb = readonly [number, number, number];

/** `#rrggbb` as its three channels. */
function rgb(color: string): Rgb {
  const channel = (at: number) => Number.parseInt(color.slice(at, at + 2), 16);
  return [channel(1), channel(3), channel(5)];
}

/** `color` at `alpha` (0 to 1) drawn over `under`. */
function over(under: Rgb, color: Rgb, alpha: number): Rgb {
  const blend = (at: 0 | 1 | 2) => under[at] + (color[at] - under[at]) * alpha;
  return [blend(0), blend(1), blend(2)];
}

/** WCAG 2 contrast ratio of two colours. */
function contrast(one: Rgb, other: Rgb): number {
  const linear = (value: number) => {
    const share = value / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  };
  const luminance = ([red, green, blue]: Rgb) =>
    0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a) as [
    number,
    number,
  ];
  return (light + 0.05) / (dark + 0.05);
}

/** How far apart two colours are: the largest difference of a channel, of 255. */
function distance(one: Rgb, other: Rgb): number {
  return Math.max(...one.map((value, at) => Math.abs(value - (other[at] as number))));
}

describe("theme", () => {
  test("every mapped token exists in tokens.css, in both themes", () => {
    const names = [
      ...Object.values(MONACO_COLORS),
      ...MONACO_TOKEN_RULES.map((rule) => rule.color),
    ];
    for (const theme of ["light", "dark"] as const) {
      const read = tokens(theme);
      for (const name of names) expect(monacoColor(read(name)), `${theme} ${name}`).toBeDefined();
    }
  });

  test("light and dark come from the same mapping, without Monaco's own colours", () => {
    const light = monacoTheme(tokens("light"), "light");
    const dark = monacoTheme(tokens("dark"), "dark");

    expect(light).toMatchObject({ base: "vs", inherit: false });
    expect(dark).toMatchObject({ base: "vs-dark", inherit: false });
    expect(light.colors["editor.background"]).toBe("#ffffff");
    expect(dark.colors["editor.background"]).toBe("#1c1d1b");
    expect(light.colors["editor.selectionBackground"]).toBe(tokens("light")("accent-tint"));
    expect(dark.colors["editorError.foreground"]).toBe(tokens("dark")("error-line"));
    expect(Object.keys(dark.colors).sort()).toEqual(Object.keys(MONACO_COLORS).sort());
    expect(light.rules).toEqual([
      { token: "", foreground: "15171c" },
      { token: "keyword", foreground: "1f4aae" },
      { token: "attribute", foreground: "4d525c" },
      { token: "string", foreground: "7a3e9d" },
      { token: "number", foreground: "7a3e9d" },
      { token: "operator", foreground: "4d525c" },
      { token: "comment", foreground: "626772", fontStyle: "italic" },
      { token: "declarationKeyword", foreground: "1f4aae" },
      { token: "attributeKeyword", foreground: "4d525c" },
      { token: "fixedValue", foreground: "7a3e9d" },
      { token: "declaredId", foreground: "15171c", fontStyle: "bold" },
      { token: "reference", foreground: "15171c" },
      { token: "reference.architecture", foreground: "1f8379" },
      { token: "reference.data", foreground: "c63c84" },
      { token: "reference.physical", foreground: "5254c9" },
      { token: "unresolvedReference", foreground: "15171c" },
    ]);
  });

  test("a branded accent changes the theme; values Monaco cannot read are left out", () => {
    const read: TokenReader = (name) =>
      name === "accent-tint" ? "#ABC" : name === "accent" ? "rgb(1, 2, 3)" : tokens("light")(name);
    const theme = monacoTheme(read, "light");
    expect(theme.colors["editor.selectionBackground"]).toBe("#aabbcc");
    expect(theme.colors["editorSuggestWidget.highlightForeground"]).toBeUndefined();
    expect(monacoColor(" #12345678 ")).toBe("#12345678");
    expect(monacoColor("#12345")).toBeUndefined();
  });

  test("lists, quick input, find and peek take the tokens, never Monaco's blue", () => {
    // Monaco's light / dark values of colours the editor's lists and widgets show.
    const monacoBlues: Readonly<Record<string, readonly [string, string]>> = {
      "list.activeSelectionBackground": ["#0060c0", "#04395e"],
      "list.highlightForeground": ["#0066bf", "#2aaaff"],
      "quickInputList.focusBackground": ["#0060c0", "#04395e"],
      "pickerGroup.foreground": ["#0066bf", "#3794ff"],
      "inputOption.activeBorder": ["#007acc", "#007acc"],
      "inputValidation.infoBorder": ["#007acc", "#007acc"],
      "progressBar.background": ["#0e70c0", "#0e70c0"],
      "textLink.foreground": ["#006ab1", "#3794ff"],
      "editorLink.activeForeground": ["#0000ff", "#4e94ce"],
      "editorOverviewRuler.rangeHighlightForeground": ["#007acc99", "#007acc99"],
      "peekViewResult.selectionBackground": ["#3399ff33", "#3399ff33"],
      "peekViewEditor.background": ["#f2f8fc", "#001f33"],
      "editorLightBulbAutoFix.foreground": ["#007acc", "#75beff"],
    };
    for (const theme of ["light", "dark"] as const) {
      const read = tokens(theme);
      const { colors } = monacoTheme(read, theme);
      for (const [name, blues] of Object.entries(monacoBlues)) {
        expect(colors[name], `${theme} ${name}`).toBeDefined();
        expect(blues, `${theme} ${name}`).not.toContain(colors[name]);
      }
      // The command palette's look: `accent-tint` selection with `text`, `accent` matches.
      for (const name of [
        "list.activeSelectionBackground",
        "quickInputList.focusBackground",
        "editorSuggestWidget.selectedBackground",
        "peekViewResult.selectionBackground",
        "editor.findMatchBackground",
        "inputOption.activeBackground",
      ]) {
        expect(colors[name], `${theme} ${name}`).toBe(read("accent-tint"));
      }
      for (const name of [
        "list.activeSelectionForeground",
        "list.inactiveSelectionForeground",
        "quickInputList.focusForeground",
        "peekViewResult.selectionForeground",
        "quickInput.foreground",
        "input.foreground",
      ]) {
        expect(colors[name], `${theme} ${name}`).toBe(read("text"));
      }
      for (const name of [
        "list.highlightForeground",
        "list.focusHighlightForeground",
        "quickInputList.focusHighlightForeground",
        "inputOption.activeForeground",
      ]) {
        expect(colors[name], `${theme} ${name}`).toBe(read("accent"));
      }
      expect(colors["list.hoverBackground"]).toBe(read("surface-subtle"));
      expect(colors["list.inactiveSelectionBackground"]).toBe(read("track"));
      expect(colors["pickerGroup.foreground"]).toBe(read("text-muted"));
      expect(colors["quickInput.background"]).toBe(read("surface"));
      expect(colors["widget.border"]).toBe(read("border-control"));
      // The find and rename fields are inputs: the darker input border.
      expect(colors["input.border"]).toBe(read("border-input"));
      // Find: the current match bordered in `accent-line`, the others and the scope neutral.
      expect(colors["editor.findMatchBorder"]).toBe(read("accent-line"));
      expect(colors["editor.findMatchHighlightBackground"]).toBe(`${read("border-control")}80`);
      expect(colors["editor.findRangeHighlightBackground"]).toBe(`${read("track")}80`);
      expect(colors["editorOverviewRuler.rangeHighlightForeground"]).toBe(read("connector"));
      expect(colors["editorLink.activeForeground"]).toBe(read("accent"));
      // "Keine Ergebnisse" is no finding: no severity colour.
      expect(colors.errorForeground).toBe(read("text-3"));
    }
  });

  test("the colours Monaco draws over other decorations are translucent", () => {
    // Monaco registers them as "must not be opaque": over a selection or the indent guides an
    // opaque colour hides them (after Alt+Enter every match but the current one; in the
    // comparison a selection on a changed, added or removed line), and an opaque mark of a find
    // match hides the overview ruler's marks under it.
    const translucent = [
      ["editor.lineHighlightBackground", "surface-subtle", "33"],
      ["editor.findMatchHighlightBackground", "border-control", "80"],
      ["editor.findRangeHighlightBackground", "track", "80"],
      ["editor.rangeHighlightBackground", "track", "80"],
      ["diffEditor.insertedLineBackground", "accent-line", "12"],
      ["diffEditor.insertedTextBackground", "accent-line", "12"],
      ["diffEditor.removedLineBackground", "connector", "1c"],
      ["diffEditor.removedTextBackground", "connector", "1c"],
      ["editorOverviewRuler.findMatchForeground", "connector", "80"],
    ] as const;
    expect(Object.keys(MONACO_ALPHA).sort()).toEqual(translucent.map(([name]) => name).sort());
    for (const theme of ["light", "dark"] as const) {
      const read = tokens(theme);
      const { colors } = monacoTheme(read, theme);
      for (const [name, token, alpha] of translucent) {
        expect(MONACO_COLORS[name]).toBe(token);
        expect(MONACO_ALPHA[name]).toBe(alpha);
        expect(read(token), `${theme} ${token}`).toMatch(/^#[0-9a-f]{6}$/);
        // The token's `#rrggbb` with the colour's fixed alpha.
        expect(colors[name], `${theme} ${name}`).toBe(`${read(token)}${alpha}`);
      }
      // Every other colour keeps the token's value as it is.
      for (const [name, token] of Object.entries(MONACO_COLORS)) {
        if (name in MONACO_ALPHA) continue;
        expect(colors[name], `${theme} ${name}`).toBe(monacoColor(read(token)));
      }
    }
    // A branded `#rrggbbaa` value gets the fixed alpha too, never its own.
    const branded = monacoTheme(
      (name) =>
        name === "track" ? "#112233ff" : name === "connector" ? "#445566ff" : tokens("light")(name),
      "light",
    );
    expect(branded.colors["editor.rangeHighlightBackground"]).toBe("#11223380");
    expect(branded.colors["diffEditor.removedTextBackground"]).toBe("#4455661c");
  });

  // Checked in the real editor, light and dark, in both comparisons: no green or red
  // line, the changed characters and a selection show on a changed line.
  test("the comparison marks changes in the accent and neutral, never in Monaco's green and red", () => {
    // Monaco 0.57's own values, which show for every colour the table leaves out.
    const monacoDefaults: Readonly<Record<string, readonly string[]>> = {
      "diffEditor.insertedLineBackground": ["#9bb95533"],
      "diffEditor.removedLineBackground": ["#ff000033"],
      "diffEditor.insertedTextBackground": ["#9ccc2c40", "#9ccc2c33"],
      "diffEditor.removedTextBackground": ["#ff000033"],
      "diffEditor.diagonalFill": ["#22222233", "#cccccc33"],
    };
    const sides = [
      ["inserted", "accent-line"],
      ["removed", "connector"],
    ] as const;
    for (const theme of ["light", "dark"] as const) {
      const read = tokens(theme);
      const { colors } = monacoTheme(read, theme);
      for (const [name, defaults] of Object.entries(monacoDefaults)) {
        expect(colors[name], `${theme} ${name}`).toBeDefined();
        expect(defaults, `${theme} ${name}`).not.toContain(colors[name]);
      }
      expect(colors["diffEditor.diagonalFill"]).toBe(read("border-control"));
      const surface = rgb(read("surface"));
      // The cursor line's frame (`surface-subtle`) is the faintest shade the editor shows that
      // marks a line (the line's own background is lighter still).
      const faintest = distance(rgb(read("surface-subtle")), surface);
      for (const [side, token] of sides) {
        const line = `diffEditor.${side}LineBackground` as const;
        const text = `diffEditor.${side}TextBackground` as const;
        // One colour for the line and the text on it, and no severity colour.
        expect(MONACO_COLORS[line]).toBe(token);
        expect(MONACO_COLORS[text]).toBe(token);
        expect(MONACO_ALPHA[text]).toBe(MONACO_ALPHA[line]);
        // Monaco writes a CSS alpha with two decimals.
        const alpha = Math.round((Number.parseInt(MONACO_ALPHA[line], 16) / 255) * 100) / 100;
        const color = rgb(read(token));
        // A changed line, and over it the changed characters; an added or removed line shows
        // the stacked shade as a whole.
        const changedLine = over(surface, color, alpha);
        const stacked = over(changedLine, color, alpha);
        // Each shade is at least as far from the one under it as the cursor's line from `surface`.
        expect(distance(changedLine, surface), `${theme} ${side} line`).toBeGreaterThanOrEqual(
          faintest,
        );
        expect(distance(stacked, changedLine), `${theme} ${side} text`).toBeGreaterThanOrEqual(
          faintest,
        );
        // The text stays readable on the strongest shade: comments (`text-muted`) are the
        // faintest text of the editor.
        for (const ink of ["text", "text-muted", "code-keyword", "code-string"]) {
          expect(contrast(rgb(read(ink)), stacked), `${theme} ${side} ${ink}`).toBeGreaterThan(4.5);
        }
        // A selection lies under both layers and keeps over three quarters of its distance.
        expect((1 - alpha) ** 2, `${theme} ${side} selection`).toBeGreaterThan(0.75);
      }
      // The comparison's own overview ruler: the colours themselves, opaque. Unmapped, Monaco
      // 0.57 takes the text's colour with twice its alpha, hardly visible at these alphas.
      expect(colors["diffEditorOverview.insertedForeground"]).toBe(read("accent-line"));
      expect(colors["diffEditorOverview.removedForeground"]).toBe(read("connector"));
    }
  });

  // Every token colour of the table keeps 4.5:1 where code stands: on `surface` and
  // on the cursor's line (`surface-subtle` at its alpha over `surface`, Monaco's two decimals),
  // in light and dark. On the full `surface-subtle` teal and pink fell below it in light.
  test("every token colour keeps 4.5:1 on `surface` and on the cursor's line, light and dark", () => {
    expect(MONACO_COLORS["editor.lineHighlightBackground"]).toBe("surface-subtle");
    expect(MONACO_COLORS["editor.lineHighlightBorder"]).toBe("surface-subtle");
    const alpha =
      Math.round(
        (Number.parseInt(MONACO_ALPHA["editor.lineHighlightBackground"], 16) / 255) * 100,
      ) / 100;
    const colors = [...new Set(MONACO_TOKEN_RULES.map((rule) => rule.color))];
    expect(colors).toEqual(
      expect.arrayContaining([
        "palette-teal-border",
        "palette-pink-border",
        "palette-indigo-border",
        "text-muted",
      ]),
    );
    for (const theme of ["light", "dark"] as const) {
      const read = tokens(theme);
      const surface = rgb(read("surface"));
      const cursorLine = over(surface, rgb(read("surface-subtle")), alpha);
      // Still a shade of its own, framed by the opaque border.
      expect(distance(cursorLine, surface), theme).toBeGreaterThan(0);
      const { colors: mapped } = monacoTheme(read, theme);
      expect(mapped["editor.lineHighlightBorder"]).toBe(read("surface-subtle"));
      for (const color of colors) {
        const ink = rgb(read(color));
        expect(contrast(ink, surface), `${theme} ${color} on surface`).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(ink, cursorLine),
          `${theme} ${color} on the cursor's line`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  // Monaco 0.57 gives the error's mark a red of its own (`rgba(255, 18, 18, 0.7)`), while the
  // warning's and the info's marks default to the editor's colours.
  test("the overview ruler's mark of an error is `error-line`, not Monaco's red", () => {
    const mapped: Readonly<Record<string, string>> = MONACO_COLORS;
    for (const theme of ["light", "dark"] as const) {
      const read = tokens(theme);
      const { colors } = monacoTheme(read, theme);
      expect(colors["editorOverviewRuler.errorForeground"]).toBe(read("error-line"));
      expect(colors["editorOverviewRuler.errorForeground"]).toBe(colors["editorError.foreground"]);
      expect(colors["editorWarning.foreground"]).toBe(read("warning-line"));
      expect(colors["editorInfo.foreground"]).toBe(read("info-line"));
    }
    // Mapped, they would need the same token as the editor colour they default to.
    for (const severity of ["warning", "info"] as const) {
      const mark = mapped[`editorOverviewRuler.${severity}Foreground`];
      if (mark !== undefined) expect(mark).toBe(`${severity}-line`);
    }
  });

  // The two other "must not be opaque" colours of the table hide nothing (checked in the editor):
  // Monaco draws a selection under the guides and every decoration, and the Ctrl+G line's mark
  // under the overview ruler's other marks.
  test("the inactive selection and the Ctrl+G line's mark stay opaque", () => {
    // Monaco 0.57 draws the marks without a z-index in the order of their colour texts. The
    // others are `#a0a0a0` (the matching bracket) and `rgba(…)` texts (the selection's and the
    // words' occurrences), which sort after every `#…`: a `connector` before `#a0a0a0` is drawn
    // first. A `connector` after it would hide the bracket's mark and needs an alpha.
    const monacoBracketMark = "#a0a0a0";
    for (const theme of ["light", "dark"] as const) {
      const read = tokens(theme);
      const { colors } = monacoTheme(read, theme);
      expect(colors["editor.inactiveSelectionBackground"]).toBe(read("track"));
      const mark = colors["editorOverviewRuler.rangeHighlightForeground"];
      expect(mark).toBe(read("connector"));
      expect(mark, `${theme} connector`).toMatch(/^#[0-9a-f]{6}$/);
      expect((mark as string) < monacoBracketMark, `${theme} ${mark}`).toBe(true);
    }
  });

  // Monaco 0.57 reads only `textCodeBlock.background` for hover code (its text is the hover's
  // foreground); the `textPreformat.*` rows only keep a later Monaco off its red.
  test("code in hovers is `text` on `surface-subtle`, not Monaco's red", () => {
    for (const theme of ["light", "dark"] as const) {
      const read = tokens(theme);
      const { colors } = monacoTheme(read, theme);
      expect(colors["textPreformat.foreground"]).toBe(read("text"));
      expect(colors["textPreformat.foreground"]).not.toBe("#a31515");
      expect(colors["textPreformat.background"]).toBe(read("surface-subtle"));
      expect(colors["textCodeBlock.background"]).toBe(read("surface-subtle"));
    }
  });
});

describe(".c4v highlighting", () => {
  /** Keywords that start a parser rule followed by `name=` (declarations), or by a target. */
  function grammarKeywords(assignment: RegExp): string[] {
    return [
      ...new Set(
        [...grammar.matchAll(new RegExp(`'(\\w+)'\\s+${assignment.source}`, "g"))].map(
          ([, keyword]) => keyword as string,
        ),
      ),
    ].sort();
  }

  test("the keyword lists follow the grammar", () => {
    // `propertyScale` declares no element (no `name=`), but it is a top-level declaration.
    const declarations = [
      ...grammarKeywords(/name=/),
      ...grammarKeywords(/property=/),
      "local",
    ].sort();
    expect([...DECLARATION_KEYWORDS]).toEqual(declarations);
    const statements = grammarKeywords(/targets?\+?=/);
    expect([...STATEMENT_DECLARATION_KEYWORDS]).toEqual(
      declarations.filter((keyword) => statements.includes(keyword)),
    );
    // Every declaration keyword is a keyword of the generated Monarch grammar (a soft keyword such
    // as `measure` is tokenised by its soft-keyword rules).
    const monarchKeywords = [...c4visualMonarch.keywords, ...c4visualMonarch.softKeywords];
    expect(DECLARATION_KEYWORDS.filter((k) => !monarchKeywords.includes(k))).toEqual([]);
  });

  const language = c4visualLanguage();
  interface TestAction {
    token?: string;
    next?: string;
    cases?: Record<string, { token: string }>;
  }
  const initial = (language.tokenizer.initial ?? []) as {
    regex?: RegExp;
    action?: TestAction | TestAction[];
  }[];

  /** The token of `action` for `word`, cases resolved. */
  function tokenOf(action: TestAction | undefined, word: string): string | undefined {
    const cases = action?.cases;
    if (cases === undefined) return action?.token;
    // The first case that lists the word, as Monarch tries them, else the default.
    const declaration = cases["@declarationKeywords"];
    if (declaration && (language.declarationKeywords as string[]).includes(word)) {
      return declaration.token;
    }
    const soft = cases["@softDeclarationKeywords"];
    if (soft && (language.softDeclarationKeywords as string[]).includes(word)) return soft.token;
    const keyword = cases["@keywords"];
    if (keyword && (language.keywords as string[]).includes(word)) return keyword.token;
    return cases["@default"]?.token;
  }

  /**
   * The token the first rule matching at the start of `text` gives (cases resolved); of a group
   * rule, the token of its last group with a word. `midLine`: `text` stands after other tokens of
   * its line, where Monarch skips the rules that start with `^`.
   */
  function tokenAt(text: string, midLine = false): string | undefined {
    for (const rule of initial) {
      // `/@symbols/` names the language's symbol pattern.
      const regex = rule.regex?.source === "@symbols" ? (language.symbols as RegExp) : rule.regex;
      if (!(regex instanceof RegExp)) continue;
      if (midLine && regex.source.startsWith("^")) continue;
      const match = new RegExp(`^(?:${regex.source})`).exec(text);
      if (match === null) continue;
      const { action } = rule;
      if (!Array.isArray(action)) return tokenOf(action, match[0]);
      const word = match.slice(1).findLastIndex((group) => /\w/.test(group ?? ""));
      return tokenOf(action[word], match[word + 1] ?? "");
    }
    return undefined;
  }

  test.each([
    ['interface crm_erp crm -> erp "Angebote" {', "keyword"],
    ['system erp "ERP" {', "keyword"],
    ["department vertrieb {", "keyword"],
    ['role sachbearbeiter "Sachbearbeitung"', "keyword"],
    ["step Task_1 {", "keyword"],
    ['local system excel "Excel"', "keyword"],
    ['propertyScale criticality "niedrig"', "keyword"],
    ["system erp", "attribute"],
    // A document's `describes interface crm_erp` (spec 1.6), and its declaration.
    ["interface crm_erp", "attribute"],
    ["  document bestellen", "keyword"],
    ["  describes p2p", "attribute"],
    ["role vertrieb.sachbearbeiter }", "attribute"],
    ["protocol rest", "attribute"],
    ["carries angebot", "attribute"],
    ["owner it", "attribute"],
    ["systems", "identifier"],
    ["crm_erp", "identifier"],
    // Soft keywords (spec §2): coloured at a statement start only, like the attribute keywords.
    ["  unit mengeneinheit", "attribute"],
    ["{ type code", "attribute"],
    ["unit.part -> db", "identifier"],
    ["units", "identifier"],
    // The words spec 1.2 adds: `table` and `column` are declarations now, coloured
    // as a declaration keyword like the soft `measure` and `field`.
    ["  table rechnungspos", "keyword"],
    ["{ column netto", "keyword"],
    ["schema.part -> db", "identifier"],
    ["tables", "identifier"],
    // Every symbol is an operator in the first pass, braces and parentheses too.
    ["{ }", "operator"],
    ["} ", "operator"],
    ["(a - b)", "operator"],
    ["-> erp", "operator"],
    [", umsatz", "operator"],
    // Numbers are literals, as strings (`code-string`).
    ["100", "number"],
  ])("%s starts with %s", (text, token) => {
    expect(tokenAt(text)).toBe(token);
  });

  test("a soft keyword after a statement keyword and a properties key are identifiers", () => {
    // `leading field`, `owner type`: after the statement keyword, mid-line.
    expect(tokenAt("field", true)).toBe("identifier");
    expect(tokenAt("type }", true)).toBe("identifier");
    // After `{` a statement starts, also mid-line: `field` declares a field there (spec 1.1).
    expect(tokenAt("{ field x", true)).toBe("keyword");
    expect(tokenAt("{ unit x", true)).toBe("attribute");
    expect(tokenAt("measure", true)).toBe("identifier");
    expect(tokenAt("properties {")).toBe("attribute");
    const block = language.tokenizer.properties as { regex?: RegExp; action?: TestAction }[];
    const word = block.find((rule) => rule.regex?.test("type") === true);
    expect(word?.action?.token).toBe("identifier");
    expect(block.find((rule) => rule.regex?.test("}") === true)?.action).toEqual({
      token: "operator",
      next: "@pop",
    });
  });

  test('"""…""" text blocks span lines with the string token', () => {
    const plain = (action: TestAction | TestAction[] | undefined) =>
      Array.isArray(action) ? undefined : action;
    expect(initial.some((rule) => plain(rule.action)?.token === "TEXT_BLOCK")).toBe(false);
    const open = initial.find((rule) => plain(rule.action)?.next === "@textBlock");
    expect(open?.regex?.source).toBe('"""');
    expect(plain(open?.action)?.token).toBe("string");
    const block = language.tokenizer.textBlock as { regex: RegExp; action: { token: string } }[];
    expect(block.map((rule) => rule.action.token)).toEqual(["string", "string", "string"]);
    expect(block.find((rule) => rule.regex.source === '"""')).toMatchObject({
      action: { next: "@pop" },
    });
  });
});

// --- editor session -------------------------------------------------------------------------------

interface FakeModel {
  value: string;
  readonly language: string;
  readonly uri: string;
  eol?: number;
  options?: unknown;
  edits: number;
  /** Each edit made in the program, and each end of an undo step, in their order. */
  steps: ("edit" | "end")[];
  disposed: boolean;
  listeners: (() => void)[];
}

function fakeMonaco() {
  const models = new Map<string, FakeModel>();
  const calls: string[] = [];
  type Position = { lineNumber: number; column: number };
  type ViewState = { position: Position; selection: unknown };
  let cursorListener: ((event: { position: Position }) => void) | undefined;
  /** The editor with the text focus: the plain one or the comparison's right side. */
  const focus = { owner: undefined as "plain" | "right" | undefined };
  const editor = {
    options: undefined as unknown,
    model: undefined as FakeModel | undefined,
    position: { lineNumber: 1, column: 1 },
    views: new Map<string, unknown>(),
    setModel(model: FakeModel | undefined) {
      editor.model = model;
      editor.position = { lineNumber: 1, column: 1 };
      editor.selection = undefined;
    },
    saveViewState: (): ViewState => ({ position: editor.position, selection: editor.selection }),
    restoreViewState(state: ViewState) {
      editor.position = state.position;
      editor.selection = state.selection;
      cursorListener?.({ position: editor.position });
    },
    setPosition(position: { lineNumber: number; column: number }) {
      editor.position = position;
      editor.selection = undefined;
      cursorListener?.({ position });
    },
    selection: undefined as unknown,
    setSelection(range: {
      startLineNumber: number;
      startColumn: number;
      endLineNumber: number;
      endColumn: number;
    }) {
      // As Monaco: the cursor is at the selection's end.
      editor.selection = range;
      editor.position = { lineNumber: range.endLineNumber, column: range.endColumn };
      cursorListener?.({ position: editor.position });
    },
    revealPositionInCenter: (position: unknown) => calls.push(`reveal ${JSON.stringify(position)}`),
    revealRangeInCenter: (range: unknown) => calls.push(`reveal range ${JSON.stringify(range)}`),
    getPosition: () => editor.position,
    focus() {
      focus.owner = "plain";
      calls.push("focus");
    },
    hasTextFocus: () => focus.owner === "plain",
    layout: () => calls.push("layout"),
    trigger: (source: string, command: string) => calls.push(`trigger ${source} ${command}`),
    updateOptions: (options: unknown) => calls.push(`options ${JSON.stringify(options)}`),
    onDidChangeCursorPosition(listener: typeof cursorListener) {
      cursorListener = listener;
      return { dispose: () => calls.push("dispose cursor") };
    },
    dispose: () => calls.push("dispose editor"),
  };
  const textModel = (model: FakeModel) => ({
    getValue: () => model.value,
    setEOL: (eol: number) => {
      model.eol = eol;
    },
    updateOptions: (options: object) => {
      model.options = { ...(model.options as object | undefined), ...options };
    },
    getFullModelRange: () => "all",
    pushEditOperations(_: unknown, edits: { text: string }[]) {
      model.edits += 1;
      model.steps.push("edit");
      model.value = edits[0]?.text ?? model.value;
      for (const listener of model.listeners) listener();
    },
    pushStackElement: () => model.steps.push("end"),
    onDidChangeContent(listener: () => void) {
      model.listeners.push(listener);
      return { dispose: () => model.listeners.splice(model.listeners.indexOf(listener), 1) };
    },
    dispose() {
      model.disposed = true;
      models.delete(model.uri);
    },
    model,
  });
  const handles = new Map<FakeModel, ReturnType<typeof textModel>>();
  type Handle = ReturnType<typeof textModel>;
  const diff = {
    created: 0,
    options: undefined as unknown,
    model: null as { original: FakeModel; modified: FakeModel } | null,
    originalOptions: [] as unknown[],
    modifiedOptions: [] as unknown[],
    cursor: undefined as typeof cursorListener,
    disposed: false,
    /** The right side's own view of the file: Monaco starts it at 1:1 with each model. */
    right: { position: { lineNumber: 1, column: 1 }, selection: undefined as unknown },
  };
  const monaco = {
    Uri: {
      parse: (value: string) => ({ toString: () => value }),
      from: ({ scheme, path }: { scheme: string; path: string }) => ({
        toString: () => `${scheme}:${path}`,
      }),
    },
    editor: {
      EndOfLineSequence: { LF: 0, CRLF: 1 },
      create(_: HTMLElement, options: unknown) {
        editor.options = options;
        return {
          ...editor,
          setModel: (handle: ReturnType<typeof textModel> | null) => editor.setModel(handle?.model),
        };
      },
      createDiffEditor(_: HTMLElement, options: unknown) {
        diff.created += 1;
        diff.options = options;
        // One modified editor per diff editor, as Monaco's.
        const modifiedEditor = {
          updateOptions: (options: unknown) => diff.modifiedOptions.push(options),
          setSelection(range: { endLineNumber: number; endColumn: number }) {
            diff.right.selection = range;
            diff.right.position = { lineNumber: range.endLineNumber, column: range.endColumn };
            calls.push(`select right ${JSON.stringify(range)}`);
            diff.cursor?.({ position: diff.right.position });
          },
          setPosition(position: Position) {
            diff.right = { position, selection: undefined };
            calls.push(`position right ${JSON.stringify(position)}`);
            diff.cursor?.({ position });
          },
          revealRangeInCenter: (range: unknown) =>
            calls.push(`reveal range right ${JSON.stringify(range)}`),
          revealPositionInCenter: (position: unknown) =>
            calls.push(`reveal right ${JSON.stringify(position)}`),
          getPosition: () => diff.right.position,
          saveViewState: (): ViewState | null => (diff.model === null ? null : { ...diff.right }),
          restoreViewState(state: ViewState) {
            diff.right = { ...state };
            diff.cursor?.({ position: state.position });
          },
          focus() {
            focus.owner = "right";
            calls.push("focus right");
          },
          hasTextFocus: () => focus.owner === "right",
          trigger: (source: string, command: string) =>
            calls.push(`trigger right ${source} ${command}`),
          getModel: () => (diff.model === null ? null : handles.get(diff.model.modified)),
          onDidChangeCursorPosition(listener: typeof cursorListener) {
            diff.cursor = listener;
            return { dispose() {} };
          },
        };
        return {
          setModel(model: { original: Handle; modified: Handle } | null) {
            diff.model =
              model === null
                ? null
                : { original: model.original.model, modified: model.modified.model };
            diff.right = { position: { lineNumber: 1, column: 1 }, selection: undefined };
          },
          layout: () => calls.push("layout diff"),
          getOriginalEditor: () => ({
            updateOptions: (options: unknown) => diff.originalOptions.push(options),
          }),
          getModifiedEditor: () => modifiedEditor,
          dispose() {
            diff.disposed = true;
          },
        };
      },
      createModel(value: string, language: string, uri: { toString(): string }) {
        const model: FakeModel = {
          value,
          language,
          uri: uri.toString(),
          edits: 0,
          steps: [],
          disposed: false,
          listeners: [],
        };
        models.set(model.uri, model);
        const handle = textModel(model);
        handles.set(model, handle);
        return handle;
      },
      getModel: (uri: { toString(): string }) => {
        const model = models.get(uri.toString());
        return model === undefined ? null : handles.get(model);
      },
      defineTheme: (name: string, data: { base: string }) =>
        calls.push(`define ${name} ${data.base}`),
      setTheme: (name: string) => calls.push(`theme ${name}`),
      remeasureFonts: () => calls.push("remeasure"),
    },
  };
  return { monaco: monaco as unknown as MonacoApi, models, editor, calls, diff, focus };
}

describe("editor session", () => {
  const FILES = new Map([
    ["c4visual.json", "{}\n"],
    ["catalog/systems.c4v", 'system erp "ERP" {}\n'],
  ]);

  function start() {
    const fake = fakeMonaco();
    const changes: [string, string][] = [];
    const origins: (object | undefined)[] = [];
    const cursors: string[] = [];
    const element = document.createElement("div");
    const session = createEditorSession(fake.monaco, element, {
      ariaLabel: "Source",
      readOnly: false,
      readOnlyMessage: "Read-only",
      theme: "light",
      tokens: tokens("light"),
      onChange: (path, text, origin) => {
        changes.push([path, text]);
        origins.push(origin);
      },
      onCursor: ({ line, column }) => cursors.push(`${line}:${column}`),
    });
    return { ...fake, session, changes, origins, cursors, element };
  }

  test("starts with the theme from the tokens and the design's options", () => {
    const { calls, editor } = start();

    expect(calls.slice(0, 2)).toEqual(["define c4visual-light vs", "theme c4visual-light"]);
    expect(editor.options).toMatchObject({
      fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
      fontSize: 13,
      lineHeight: 20,
      wordWrap: "on",
      fontLigatures: false,
      minimap: { enabled: false },
      bracketPairColorization: { enabled: false },
      readOnly: false,
      readOnlyMessage: { value: "Read-only" },
      ariaLabel: "Source",
      theme: "c4visual-light",
    });
    expect(
      editorOptions(
        { ariaLabel: "x", readOnly: true, readOnlyMessage: "y", theme: "dark" },
        "mono",
      ),
    ).toMatchObject({ readOnly: true, theme: "c4visual-dark", fontFamily: "mono" });
  });

  test("one LF model per file at c4visual:/<path>; edits from outside are one undoable edit", () => {
    const { session, models, changes } = start();
    session.syncFiles(FILES, undefined);

    expect([...models.values()].map((model) => [model.uri, model.language, model.eol])).toEqual([
      ["c4visual:/c4visual.json", "plaintext", 0],
      ["c4visual:/catalog/systems.c4v", "c4visual", 0],
    ]);
    // No bracket-pair colours: the editor option does not reach the models.
    for (const model of models.values()) {
      expect(model.options).toEqual({
        tabSize: 2,
        insertSpaces: true,
        bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false },
      });
    }

    // The page hands back what the editor reported: no edit.
    const typed = models.get("c4visual:/c4visual.json") as FakeModel;
    typed.value = '{ "a": 1 }\n';
    for (const listener of typed.listeners) listener();
    expect(changes).toEqual([["c4visual.json", '{ "a": 1 }\n']]);
    session.syncFiles(new Map([...FILES, ["c4visual.json", '{ "a": 1 }\n']]), undefined);
    expect(typed.edits).toBe(0);

    // Discard: the loaded text comes back as one edit, and the page hears of it.
    session.syncFiles(FILES, new Map([["c4visual.json", {}]]));
    expect(typed.edits).toBe(1);
    expect(typed.value).toBe("{}\n");
    expect(changes.at(-1)).toEqual(["c4visual.json", "{}\n"]);
    // A step of its own: joined to the last letters typed, undo would take back both (#1078).
    expect(typed.steps).toEqual(["end", "edit", "end"]);

    // A file that is gone loses its model.
    session.syncFiles(new Map([["c4visual.json", "{}\n"]]), undefined);
    expect([...models.keys()]).toEqual(["c4visual:/c4visual.json"]);
  });

  describe("the page is behind what is typed (#1074)", () => {
    const path = "catalog/systems.c4v";
    const typing = () => {
      const { session, models, changes } = start();
      session.syncFiles(FILES, undefined);
      const model = models.get(`c4visual:/${path}`) as FakeModel;
      const type = (value: string) => {
        model.value = value;
        for (const listener of model.listeners) listener();
      };
      const back = (text: string, origins?: ReadonlyMap<string, object>) =>
        session.syncFiles(new Map([...FILES, [path, text]]), origins);
      return { model, changes, type, back };
    };

    test("an older text that comes back leaves the newer one alone, also one that somebody has passed through before", () => {
      const { model, changes, type, back } = typing();
      for (const text of ["a", "ab", "a", "ac", "acd"]) type(text);
      // Some come late, and React leaves some out.
      for (const text of ["a", "ab", "a", "acd"]) {
        back(text);
        expect([model.value, model.edits]).toEqual(["acd", 0]);
      }
      expect(changes.map(([, text]) => text)).toEqual(["a", "ab", "a", "ac", "acd"]);
    });

    test("a text from elsewhere wins, also while the page is behind and when it was typed before", () => {
      const { model, changes, type, back } = typing();
      for (const text of ["a", "ab"]) type(text);
      const discard = new Map([[path, {}]]);
      back("a", discard);
      expect([model.value, model.edits, changes.at(-1)]).toEqual(["a", 1, [path, "a"]]);
      // It holds once: what is typed after it stays, though the page still names it.
      type("ax");
      back("a", discard);
      expect(model.value).toBe("ax");
      back("a", new Map([[path, {}]]));
      expect(model.value).toBe("a");
    });

    test("it says of each change which text it was made in, also of the one it takes itself", () => {
      const { session, models, origins } = start();
      const [loading, newer] = [{ is: "load" }, { is: "newer" }];
      session.syncFiles(FILES, new Map([[path, loading]]));
      const model = models.get(`c4visual:/${path}`) as FakeModel;
      model.value = "a";
      for (const listener of model.listeners) listener();
      session.syncFiles(new Map([...FILES, [path, "theirs"]]), new Map([[path, newer]]));
      expect(origins).toEqual([loading, newer]);
    });

    test("another file's text from elsewhere is taken while this one is typed in", () => {
      const { session, models } = start();
      session.syncFiles(FILES, undefined);
      const typed = models.get(`c4visual:/${path}`) as FakeModel;
      typed.value = "ab";
      for (const listener of typed.listeners) listener();
      const files = new Map([
        ["c4visual.json", "{ }\n"],
        [path, "a"],
      ]);
      session.syncFiles(files, new Map([["c4visual.json", {}]]));
      expect(typed.value).toBe("ab");
      expect(models.get("c4visual:/c4visual.json")).toMatchObject({ value: "{ }\n", edits: 1 });
    });
  });

  test("open shows a file, reveals the position and keeps the view state per file", () => {
    const { session, editor, calls, cursors } = start();
    session.syncFiles(FILES, undefined);

    session.open("catalog/systems.c4v", { line: 1, column: 8 });
    expect(editor.model?.uri).toBe("c4visual:/catalog/systems.c4v");
    expect(calls).toContain('reveal {"lineNumber":1,"column":8}');
    expect(cursors.at(-1)).toBe("1:8");

    session.open("c4visual.json");
    expect(cursors.at(-1)).toBe("1:1");
    session.open("catalog/systems.c4v");
    expect(cursors.at(-1)).toBe("1:8");
    session.open("missing.c4v");
    expect(editor.model?.uri).toBe("c4visual:/catalog/systems.c4v");
  });

  test("a file whose text is gone for a moment gets its new model; nothing shown takes no file", () => {
    const { session, editor, models, cursors } = start();
    session.syncFiles(FILES, undefined);
    session.open("catalog/systems.c4v", { line: 1, column: 8 });

    session.showNothing();
    expect(editor.model).toBeUndefined();
    session.open("catalog/systems.c4v");
    expect(editor.model?.uri).toBe("c4visual:/catalog/systems.c4v");
    expect(cursors.at(-1)).toBe("1:8");

    // Discarded and loaded again (a document): the old model is gone, so the new one is attached.
    session.syncFiles(new Map([["c4visual.json", "{}\n"]]), undefined);
    session.showNothing();
    session.syncFiles(FILES, undefined);
    session.open("catalog/systems.c4v");
    expect(editor.model).toBe(models.get("c4visual:/catalog/systems.c4v"));
    expect(editor.model?.disposed).not.toBe(true);
  });

  test("open with an end selects the range from the position, as the problems panel does", () => {
    const { session, editor, calls, cursors } = start();
    session.syncFiles(FILES, undefined);
    const range = { startLineNumber: 1, startColumn: 8, endLineNumber: 1, endColumn: 11 };

    session.open("catalog/systems.c4v", { line: 1, column: 8, end: { line: 1, column: 11 } });
    expect(editor.selection).toEqual(range);
    expect(calls).toContain(`reveal range ${JSON.stringify(range)}`);
    expect(calls.filter((call) => call.startsWith("reveal {"))).toEqual([]);
    expect(cursors.at(-1)).toBe("1:11");

    // A range over lines.
    session.open("catalog/systems.c4v", { line: 1, column: 1, end: { line: 2, column: 2 } });
    expect(editor.selection).toEqual({
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 2,
      endColumn: 2,
    });
  });

  test("open focuses the shown editor after the reveal only when asked to", () => {
    const { session, calls, cursors } = start();
    session.syncFiles(FILES, undefined);
    const range = { startLineNumber: 1, startColumn: 8, endLineNumber: 1, endColumn: 11 };

    // A reload or a pasted link: the range is selected, the focus stays where it is.
    session.open("catalog/systems.c4v", { line: 1, column: 8, end: { line: 1, column: 11 } });
    expect(calls.filter((call) => call.startsWith("focus"))).toEqual([]);

    // A click: the focus moves into the editor after the range is selected, as in VS Code.
    calls.length = 0;
    session.open("catalog/systems.c4v", {
      line: 1,
      column: 8,
      end: { line: 1, column: 11 },
      focus: true,
    });
    expect(calls).toEqual([`reveal range ${JSON.stringify(range)}`, "focus"]);

    // In a comparison the plain editor is hidden: the right side, the file's own, selects the
    // range before it takes the focus, so typing goes where the finding is.
    session.compare({ text: "x\n", ariaLabel: "Fassung aus main" });
    calls.length = 0;
    cursors.length = 0;
    session.open("catalog/systems.c4v", {
      line: 1,
      column: 8,
      end: { line: 1, column: 11 },
      focus: true,
    });
    expect(calls).toEqual([
      `select right ${JSON.stringify(range)}`,
      `reveal range right ${JSON.stringify(range)}`,
      "focus right",
    ]);
    // The status row's cursor is the right side's.
    expect(cursors.at(-1)).toBe("1:11");

    // Without an end the right side's cursor moves.
    calls.length = 0;
    session.open("catalog/systems.c4v", { line: 1, column: 2, focus: true });
    const position = { lineNumber: 1, column: 2 };
    expect(calls).toEqual([
      `position right ${JSON.stringify(position)}`,
      `reveal right ${JSON.stringify(position)}`,
      "focus right",
    ]);
    expect(cursors.at(-1)).toBe("1:2");
  });

  test("a click that leads into a compared file selects the range on its right side", () => {
    const { session, editor, calls, cursors, diff, focus, element } = start();
    const SYSTEMS = "catalog/systems.c4v";
    const hosts = () => [...element.children].map((child) => (child as HTMLElement).hidden);
    const range = { startLineNumber: 1, startColumn: 8, endLineNumber: 1, endColumn: 11 };
    const click = { line: 1, column: 8, end: { line: 1, column: 11 }, focus: true };
    session.syncFiles(FILES, undefined);
    session.open("c4visual.json");
    session.compare(undefined);

    // As the page does: `open`, then `compare` for a compared file. The plain editor selects the
    // range and takes the focus; the right side, laid out, takes both over.
    calls.length = 0;
    session.open(SYSTEMS, click);
    session.compare({ text: "x\n", ariaLabel: "Fassung aus main" });
    expect(calls).toEqual([
      `reveal range ${JSON.stringify(range)}`,
      "focus",
      "layout diff",
      "focus right",
    ]);
    expect(hosts()).toEqual([true, false]);
    expect(diff.right).toEqual({ position: { lineNumber: 1, column: 11 }, selection: range });
    expect(cursors.at(-1)).toBe("1:11");

    // The user moves on the right side; a click then leads into another compared file. The
    // comparison of the first file ends before the plain editor, laid out, shows the other one.
    session.editors()[0]?.setPosition({ lineNumber: 1, column: 3 });
    focus.owner = undefined;
    calls.length = 0;
    session.open("c4visual.json", { line: 1, column: 2, focus: true });
    expect(hosts()).toEqual([false, true]);
    expect(diff.model).toBeNull();
    expect(calls).toEqual(["layout", 'reveal {"lineNumber":1,"column":2}', "focus"]);
    session.compare({ text: "{ }\n", ariaLabel: "Fassung aus main" });
    expect(diff.model?.modified.uri).toBe("c4visual:/c4visual.json");
    expect(diff.right).toEqual({ position: { lineNumber: 1, column: 2 }, selection: undefined });
    expect(focus.owner).toBe("right");
    expect(cursors.at(-1)).toBe("1:2");

    // A tab switch back, without a reveal and with the focus on the tab: the first file's
    // comparison opens where its right side was, and the focus stays where it is.
    focus.owner = undefined;
    calls.length = 0;
    session.open(SYSTEMS);
    session.compare({ text: "x\n", ariaLabel: "Fassung aus main" });
    expect(calls).toEqual(["layout", "layout diff"]);
    expect(diff.right.position).toEqual({ lineNumber: 1, column: 3 });
    expect(cursors.at(-1)).toBe("1:3");

    // Another text for the same file keeps the place, and the focus of the right side.
    session.editors()[0]?.setSelection(range);
    session.editors()[0]?.focus();
    calls.length = 0;
    session.compare({ text: "y\n", ariaLabel: "Fassung aus main" });
    expect(calls).toEqual(["layout", "focus", "layout diff", "focus right"]);
    expect(diff.right).toEqual({ position: { lineNumber: 1, column: 11 }, selection: range });

    // "Vergleich schließen": the plain editor continues where the right side was.
    session.editors()[0]?.setPosition({ lineNumber: 1, column: 5 });
    calls.length = 0;
    session.compare(undefined);
    expect(hosts()).toEqual([false, true]);
    expect(calls).toEqual(["layout", "focus"]);
    expect(editor.position).toEqual({ lineNumber: 1, column: 5 });
    expect(editor.selection).toBeUndefined();
    expect(cursors.at(-1)).toBe("1:5");

    // A click into a file that is not compared, from a comparison: the plain editor is laid out
    // before it reveals the range.
    session.compare({ text: "x\n", ariaLabel: "Fassung aus main" });
    focus.owner = undefined;
    calls.length = 0;
    session.open("c4visual.json", { line: 1, column: 1, focus: true });
    session.compare(undefined);
    expect(calls).toEqual(["layout", 'reveal {"lineNumber":1,"column":1}', "focus"]);
    expect(hosts()).toEqual([false, true]);
  });

  test("open without an end, or with one not after the position, only moves the cursor", () => {
    const { session, editor, calls, cursors } = start();
    session.syncFiles(FILES, undefined);

    session.open("catalog/systems.c4v", { line: 1, column: 8 });
    expect(editor.selection).toBeUndefined();
    expect(cursors.at(-1)).toBe("1:8");

    for (const end of [
      { line: 1, column: 8 },
      { line: 1, column: 3 },
    ]) {
      session.open("catalog/systems.c4v", { line: 1, column: 8, end });
      expect(editor.selection).toBeUndefined();
      expect(cursors.at(-1)).toBe("1:8");
    }
    expect(calls.filter((call) => call.startsWith("reveal range"))).toEqual([]);
  });

  test("compare shows the open file in the diff editor beside a read-only text, and back", () => {
    const { session, models, diff, element, changes, cursors } = start();
    const SYSTEMS = "catalog/systems.c4v";
    const hosts = () => [...element.children].map((child) => (child as HTMLElement).hidden);
    session.syncFiles(FILES, undefined);
    session.open(SYSTEMS);
    expect(hosts()).toEqual([false, true]);
    expect(diff.created).toBe(0);
    // The language features' editors: the plain one alone, the comparison's right side first.
    expect(session.editors()).toEqual([session.editor]);

    session.compare({ text: 'system erp "ERP (SAP)" {}\n', ariaLabel: "Fassung aus main" });
    expect(hosts()).toEqual([true, false]);
    // The shared diff options (pinned under "diff editor options"), over the editor's own.
    expect(diff.options).toMatchObject({ ...DIFF_EDITOR_OPTIONS, fontSize: 13, readOnly: false });
    // The right side is the file's own model; the left one a model the language client skips.
    const original = models.get("c4visual-compare:/catalog/systems.c4v");
    expect(original).toMatchObject({ language: "c4visual", value: 'system erp "ERP (SAP)" {}\n' });
    expect(original?.options).toEqual({
      bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false },
    });
    expect(diff.model?.modified).toBe(models.get(`c4visual:/${SYSTEMS}`));
    expect(diff.model?.original).toBe(original);
    expect(diff.originalOptions.at(-1)).toEqual({ ariaLabel: "Fassung aus main" });
    expect(diff.modifiedOptions.at(-1)).toEqual({ ariaLabel: "Source" });
    const [right, plain, ...more] = session.editors();
    expect(right?.updateOptions).toBeDefined();
    expect(right).not.toBe(session.editor);
    expect(plain).toBe(session.editor);
    expect(more).toEqual([]);
    // Typing on the right is an edit of the file; its cursor is the status row's.
    const modified = models.get(`c4visual:/${SYSTEMS}`) as FakeModel;
    modified.value = 'system erp "ERP (SAP)" {}\n';
    for (const listener of modified.listeners) listener();
    expect(changes.at(-1)).toEqual([SYSTEMS, 'system erp "ERP (SAP)" {}\n']);
    diff.cursor?.({ position: { lineNumber: 1, column: 5 } });
    expect(cursors.at(-1)).toBe("1:5");
    session.update({ ariaLabel: "Quelltext", readOnly: true, readOnlyMessage: "Nur lesen" });
    expect(diff.modifiedOptions.at(-1)).toMatchObject({ ariaLabel: "Quelltext", readOnly: true });

    // Another text replaces the left model; the diff editor is made once.
    session.compare({ text: "x\n", ariaLabel: "Fassung aus main" });
    expect(diff.created).toBe(1);
    expect(original?.disposed).toBe(true);

    session.compare(undefined);
    expect(hosts()).toEqual([false, true]);
    expect(diff.model).toBeNull();
    expect(session.editors()).toEqual([session.editor]);
    expect([...models.keys()].some((uri) => uri.startsWith("c4visual-compare:"))).toBe(false);

    // A compared file that goes away leaves the diff editor first.
    session.compare({ text: "x\n", ariaLabel: "Fassung aus main" });
    session.syncFiles(new Map([["c4visual.json", "{}\n"]]), undefined);
    expect(diff.model).toBeNull();
    expect(hosts()).toEqual([false, true]);
    session.dispose();
    expect(diff.disposed).toBe(true);
  });

  // Monaco's themes are global: a diff editor created with the session's first theme would set
  // it back for every editor on the page.
  test("the first comparison after a theme switch starts in the theme shown, not the first one", () => {
    const { session, diff, calls } = start();
    session.syncFiles(FILES, undefined);
    session.open("catalog/systems.c4v");
    session.applyTheme("dark", tokens("dark"));
    expect(calls.slice(-2)).toEqual(["define c4visual-dark vs-dark", "theme c4visual-dark"]);

    session.compare({ text: "x\n", ariaLabel: "Fassung aus main" });
    expect(diff.created).toBe(1);
    expect(diff.options).toMatchObject({ theme: "c4visual-dark" });
    expect(calls.filter((call) => call.startsWith("theme ")).at(-1)).toBe("theme c4visual-dark");

    // Without a switch it is the theme the session started with.
    const first = start();
    first.session.syncFiles(FILES, undefined);
    first.session.open("catalog/systems.c4v");
    first.session.compare({ text: "x\n", ariaLabel: "Fassung aus main" });
    expect(first.diff.options).toMatchObject({ theme: "c4visual-light" });
  });

  test("↑ and ↓ run F8's and Umschalt+F8's marker navigation in the shown editor, after its focus", () => {
    expect(PROBLEM_COMMANDS).toEqual({
      next: "editor.action.marker.nextInFiles",
      previous: "editor.action.marker.prevInFiles",
    });
    const { session, calls, focus } = start();
    session.syncFiles(FILES, undefined);
    session.open("catalog/systems.c4v");

    session.goToProblem("next");
    expect(calls.slice(-2)).toEqual([
      "focus",
      "trigger status-line editor.action.marker.nextInFiles",
    ]);
    expect(focus.owner).toBe("plain");
    // In a comparison the right side shows the file: it goes there.
    session.compare({ text: "x\n", ariaLabel: "Fassung aus main" });
    session.goToProblem("previous");
    expect(calls.slice(-2)).toEqual([
      "focus right",
      "trigger right status-line editor.action.marker.prevInFiles",
    ]);
  });

  test("updates read-only and the label, defines the theme again and disposes everything", () => {
    const { session, models, calls } = start();
    session.syncFiles(FILES, undefined);

    session.update({ ariaLabel: "Quelltext", readOnly: true, readOnlyMessage: "Nur lesen" });
    expect(calls.at(-1)).toBe(
      'options {"ariaLabel":"Quelltext","readOnly":true,"readOnlyMessage":{"value":"Nur lesen"}}',
    );
    session.applyTheme("dark", tokens("dark"));
    expect(calls.slice(-2)).toEqual(["define c4visual-dark vs-dark", "theme c4visual-dark"]);

    session.dispose();
    expect(calls.slice(-2)).toEqual(["dispose cursor", "dispose editor"]);
    expect(models.size).toBe(0);
  });
});

describe("error marks beside the line numbers", () => {
  const ERROR = 8;
  const WARNING = 4;

  test("the lines where an error starts, with their count; warnings and hints get none", () => {
    const lines = errorLines(
      [
        { severity: ERROR, startLineNumber: 28 },
        { severity: WARNING, startLineNumber: 3 },
        { severity: ERROR, startLineNumber: 5 },
        { severity: ERROR, startLineNumber: 28 },
        { severity: 2, startLineNumber: 7 },
      ],
      ERROR,
    );
    expect([...lines]).toEqual([
      [5, 1],
      [28, 2],
    ]);
  });

  /** Monaco's markers and decorations of two models, as `bindErrorMarks` reads and sets them. */
  function fakeMarkers() {
    type Marker = { severity: number; startLineNumber: number };
    type Decoration = {
      range: { startLineNumber: number; endLineNumber: number };
      options: { lineNumberClassName: string; lineNumberHoverMessage: { value: string } };
    };
    const markers = new Map<string, Marker[]>();
    const decorations = new Map<string, Map<string, Decoration>>();
    let ids = 0;
    let markerListener: ((uris: readonly { toString(): string }[]) => void) | undefined;
    let disposeListener: ((model: unknown) => void) | undefined;
    const model = (uri: string) => ({
      uri: { toString: () => uri },
      deltaDecorations(old: string[], next: Decoration[]) {
        const own = decorations.get(uri) ?? new Map<string, Decoration>();
        for (const id of old) own.delete(id);
        const added = next.map((decoration) => {
          ids += 1;
          own.set(String(ids), decoration);
          return String(ids);
        });
        decorations.set(uri, own);
        return added;
      },
    });
    const models = new Map([
      ["c4visual:/a.c4v", model("c4visual:/a.c4v")],
      ["c4visual:/b.c4v", model("c4visual:/b.c4v")],
    ]);
    const monaco = {
      MarkerSeverity: { Hint: 1, Info: 2, Warning: WARNING, Error: ERROR },
      editor: {
        getModels: () => [...models.values()],
        getModel: (uri: { toString(): string }) => models.get(uri.toString()) ?? null,
        getModelMarkers: ({ resource }: { resource: { toString(): string } }) =>
          markers.get(resource.toString()) ?? [],
        onDidChangeMarkers(listener: typeof markerListener) {
          markerListener = listener;
          return {
            dispose: () => {
              markerListener = undefined;
            },
          };
        },
        onWillDisposeModel(listener: typeof disposeListener) {
          disposeListener = listener;
          return {
            dispose: () => {
              disposeListener = undefined;
            },
          };
        },
      },
    };
    /** The marked lines of a model: line → hover text, each with the mark's class. */
    const marked = (uri: string) =>
      Object.fromEntries(
        [...(decorations.get(uri)?.values() ?? [])].map((decoration) => {
          expect(decoration.options.lineNumberClassName).toBe(ERROR_MARK_CLASS);
          expect(decoration.range.endLineNumber).toBe(decoration.range.startLineNumber);
          return [
            decoration.range.startLineNumber,
            decoration.options.lineNumberHoverMessage.value,
          ];
        }),
      );
    const publish = (uri: string, next: Marker[]) => {
      markers.set(uri, next);
      markerListener?.([{ toString: () => uri }]);
    };
    return {
      monaco: monaco as unknown as MonacoApi,
      marked,
      publish,
      listening: () => markerListener !== undefined || disposeListener !== undefined,
    };
  }

  test("marks the error lines of every model, follows the markers and removes the marks on dispose", () => {
    const fake = fakeMarkers();
    fake.publish("c4visual:/a.c4v", [{ severity: ERROR, startLineNumber: 28 }]);
    const marks = bindErrorMarks(fake.monaco, (line, count) => `${count} Fehler in Zeile ${line}`);
    expect(fake.marked("c4visual:/a.c4v")).toEqual({ 28: "1 Fehler in Zeile 28" });
    expect(fake.marked("c4visual:/b.c4v")).toEqual({});

    // A new finding on b, a fixed one on a; a warning is no mark.
    fake.publish("c4visual:/b.c4v", [
      { severity: ERROR, startLineNumber: 2 },
      { severity: ERROR, startLineNumber: 2 },
      { severity: WARNING, startLineNumber: 4 },
    ]);
    fake.publish("c4visual:/a.c4v", []);
    expect(fake.marked("c4visual:/a.c4v")).toEqual({});
    expect(fake.marked("c4visual:/b.c4v")).toEqual({ 2: "2 Fehler in Zeile 2" });

    marks.dispose();
    expect(fake.marked("c4visual:/b.c4v")).toEqual({});
    expect(fake.listening()).toBe(false);
  });

  test("the glyph margin stays off; the mark is SeverityIcon's octagon in error-line beside the number", () => {
    expect(
      editorOptions({ ariaLabel: "x", readOnly: false, readOnlyMessage: "y", theme: "light" }, "m")
        .glyphMargin,
    ).toBe(false);
    // Vite gives a stylesheet to a test as an empty module: read the file.
    const codeEditorCss = readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        "../src/features/editor/monaco/code-editor.css",
      ),
      "utf8",
    );
    expect(codeEditorCss).toContain(`.line-numbers.${ERROR_MARK_CLASS}::before`);
    expect(codeEditorCss).toContain("background-color: var(--c4v-error-line);");
    // SeverityIcon's error octagon and cross (diagram-ui, shared/severity.tsx).
    expect(codeEditorCss).toContain("M5.5 1.5h5l4 4v5l-4 4h-5l-4-4v-5z");
    expect(codeEditorCss).toContain("m6 6 4 4M10 6l-4 4");
  });
});

describe("diff editor options", () => {
  test("both comparisons are side by side in their narrow boxes, from one constant", () => {
    expect(DIFF_EDITOR_OPTIONS).toEqual({
      originalEditable: false,
      renderSideBySide: true,
      // The editor panel and the refresh dialog are narrower than Monaco's 900px breakpoint for
      // the inline view.
      useInlineViewWhenSpaceIsLimited: false,
      diffAlgorithm: "advanced",
      ignoreTrimWhitespace: false,
    });
    // The refresh's conflict dialog (stubbed in jsdom) takes the same constant over its options.
    expect(conflictCompareSource).toContain("{ ...options, ...DIFF_EDITOR_OPTIONS }");
  });
});

describe("features", () => {
  test("the completion widget, the reference peek and the diff hunk toolbar are loaded, not only Monaco's feature names", () => {
    const source = featuresSource;
    expect(source).toContain(
      'import "monaco-editor/editor/contrib/suggest/browser/suggestController";',
    );
    expect(source).toContain('import "monaco-editor/features/referenceSearch/register";');
    // The diff editor's hunk toolbar (its revert arrows) is filled only by this feature.
    expect(source).toContain('import "monaco-editor/features/diffEditor/register";');
    // The quick fixes' light bulb, Ctrl+. and their menu.
    expect(source).toContain('import "monaco-editor/features/codeAction/register";');
  });

  test("only Monaco's own cancellations are kept from the page", () => {
    const canceled = new Error("Canceled");
    canceled.name = "Canceled";
    expect(isMonacoCancellation(canceled)).toBe(true);
    expect(isMonacoCancellation(new Error("Canceled"))).toBe(false);
    expect(isMonacoCancellation("Canceled")).toBe(false);
  });
});

// Monaco 0.57 keeps the colour of a find match's mark in the overview ruler on shared decoration
// options and resets it on a theme change only for the decorations a model has then.
describe("find marks after a theme change", () => {
  const theme = (type: string, color: string) => ({
    type,
    getColor: () => ({ toString: () => color }),
  });

  test("the marks take the new theme's colour when no match was shown at the change", () => {
    for (const name of FIND_MARK_DECORATIONS) {
      // Monaco's own options: a Monaco bump that renames one fails here.
      const mark = FindDecorations[name].overviewRuler;
      expect(mark, name).not.toBeNull();
      forgetFindMarkColors(FindDecorations);
      expect(mark?.getColor(theme("light", "#8a8f9880")), name).toBe("#8a8f9880");
      // Kept: the next theme's marks would come in this colour.
      expect(mark?.getColor(theme("dark", "#6f747d80")), name).toBe("#8a8f9880");
      forgetFindMarkColors(FindDecorations);
      expect(mark?.getColor(theme("dark", "#6f747d80")), name).toBe("#6f747d80");
    }
    forgetFindMarkColors(FindDecorations);
  });

  test("a Monaco without one of the options is left as it is; every theme change forgets", () => {
    const forgotten: string[] = [];
    forgetFindMarkColors({
      _FIND_MATCH_DECORATION: {
        overviewRuler: { invalidateCachedColor: () => forgotten.push("match") },
      },
      _FIND_MATCH_ONLY_OVERVIEW_DECORATION: { overviewRuler: null },
    });
    expect(forgotten).toEqual(["match"]);
    // The listener is on Monaco's theme service, so the conflict dialog's themes count too.
    expect(loadMonacoSource.replace(/\s+/g, " ")).toContain(
      "StandaloneServices.get(IStandaloneThemeService).onDidColorThemeChange(() => { forgetFindMarkColors(FindDecorations); forgetRulerMarkColors(monaco.editor.getModels()); });",
    );
  });
});

// The same cache on every decoration's options: Monaco resets it on a theme change only for the
// model an editor shows then, and the session keeps one model per file.
describe("ruler marks of the files not shown at a theme change", () => {
  const theme = (type: string, color: string) => ({
    type,
    getColor: () => ({ toString: () => color }),
  });

  test("a finding's mark takes the new theme's colour when its file is opened again", () => {
    // Monaco's own class for a mark's colour, as a finding's decoration has it.
    const options = FindDecorations._FIND_MATCH_DECORATION;
    const file = { getOverviewRulerDecorations: () => [{ options }] };
    forgetRulerMarkColors([file]);
    expect(options.overviewRuler?.getColor(theme("light", "#b3261e"))).toBe("#b3261e");
    // Kept: opened again after the switch, the file's marks would come in this colour.
    expect(options.overviewRuler?.getColor(theme("dark", "#e5534b"))).toBe("#b3261e");
    forgetRulerMarkColors([{ getOverviewRulerDecorations: () => [] }, file]);
    expect(options.overviewRuler?.getColor(theme("dark", "#e5534b"))).toBe("#e5534b");
    forgetRulerMarkColors([file]);
  });

  test("a decoration without a mark or without Monaco's method is left as it is", () => {
    const forgotten: string[] = [];
    forgetRulerMarkColors([
      {
        getOverviewRulerDecorations: () => [
          { options: {} },
          { options: { overviewRuler: null } },
          { options: { overviewRuler: { color: "#b3261e" } } },
          { options: { overviewRuler: { invalidateCachedColor: () => forgotten.push("a") } } },
        ],
      },
      {
        getOverviewRulerDecorations: () => [
          { options: { overviewRuler: { invalidateCachedColor: () => forgotten.push("b") } } },
        ],
      },
    ]);
    expect(forgotten).toEqual(["a", "b"]);
  });
});

describe("keys", () => {
  // Monaco's own numbers (KeyMod, KeyCode, KeyMod.chord), as its keybinding registry has them.
  const CTRL_CMD = 2048;
  const SHIFT = 1024;
  const ALT = 512;
  const WIN_CTRL = 256;
  const KEY = { KeyC: 33, KeyJ: 40, KeyK: 41, Digit0: 21, F12: 70, Slash: 90 };
  const chord = (first: number, second: number) => (first | ((second & 0xffff) << 16)) >>> 0;
  const keys = {
    KeyMod: { CtrlCmd: CTRL_CMD, Shift: SHIFT, Alt: ALT, WinCtrl: WIN_CTRL, chord },
    KeyCode: KEY,
  } as unknown as Parameters<typeof editorKeybindingRules>[0];

  const press = (
    keyCode: number,
    modifiers: { ctrl?: boolean; shift?: boolean; meta?: boolean } = {},
  ) => ({
    ctrlKey: modifiers.ctrl ?? false,
    shiftKey: modifiers.shift ?? false,
    altKey: false,
    metaKey: modifiers.meta ?? false,
    keyCode,
  });
  const binding = (command: string, ...chords: ReturnType<typeof press>[]) => ({
    command,
    keybinding: { chords },
  });
  const ctrl = { ctrl: true };

  test("every chord after the palette's Ctrl+K is removed, whatever its when; other keys stay", () => {
    const rules = editorKeybindingRules(
      keys,
      [
        binding("editor.action.addCommentLine", press(KEY.KeyK, ctrl), press(KEY.KeyC, ctrl)),
        binding("editor.foldAll", press(KEY.KeyK, ctrl), press(KEY.Digit0, ctrl)),
        // One command, two chords (Monaco's web and desktop variants): both go, each once.
        binding("editor.action.revealDefinitionAside", press(KEY.KeyK, ctrl), press(KEY.F12)),
        binding("editor.action.revealDefinitionAside", press(KEY.KeyK, ctrl), press(KEY.F12, ctrl)),
        binding("editor.action.revealDefinitionAside", press(KEY.KeyK, ctrl), press(KEY.F12, ctrl)),
        // Not the palette's key: Ctrl+/, a chord after Ctrl+J, one after Ctrl+Shift+K.
        binding("editor.action.commentLine", press(KEY.Slash, ctrl)),
        binding("other.ctrlJ", press(KEY.KeyJ, ctrl), press(KEY.KeyC, ctrl)),
        binding("other.ctrlShiftK", press(KEY.KeyK, { ctrl: true, shift: true }), press(KEY.KeyC)),
        { command: null, keybinding: { chords: [press(KEY.KeyK, ctrl), press(KEY.KeyC)] } },
        { command: "unbound", keybinding: null },
      ],
      false,
    );

    expect(rules).toEqual([
      {
        keybinding: chord(CTRL_CMD | KEY.KeyK, CTRL_CMD | KEY.KeyC),
        command: "-editor.action.addCommentLine",
      },
      { keybinding: chord(CTRL_CMD | KEY.KeyK, CTRL_CMD | KEY.Digit0), command: "-editor.foldAll" },
      {
        keybinding: chord(CTRL_CMD | KEY.KeyK, KEY.F12),
        command: "-editor.action.revealDefinitionAside",
      },
      {
        keybinding: chord(CTRL_CMD | KEY.KeyK, CTRL_CMD | KEY.F12),
        command: "-editor.action.revealDefinitionAside",
      },
      ...reboundKeys(keys),
    ]);
  });

  test("on a Mac, Cmd is CtrlCmd and Ctrl is WinCtrl; both K keys open the palette there", () => {
    const rules = editorKeybindingRules(
      keys,
      [
        binding(
          "editor.foldAll",
          press(KEY.KeyK, { meta: true }),
          press(KEY.Digit0, { meta: true }),
        ),
        binding("winCtrl.chord", press(KEY.KeyK, ctrl), press(KEY.KeyC, ctrl)),
      ],
      true,
    );

    expect(rules.slice(0, 2)).toEqual([
      { keybinding: chord(CTRL_CMD | KEY.KeyK, CTRL_CMD | KEY.Digit0), command: "-editor.foldAll" },
      { keybinding: chord(WIN_CTRL | KEY.KeyK, WIN_CTRL | KEY.KeyC), command: "-winCtrl.chord" },
    ]);
  });

  test("fold all is Shift+Alt+0 and unfold all Shift+Alt+J, without a chord, while folding is on", () => {
    expect(reboundKeys(keys)).toEqual([
      {
        keybinding: SHIFT | ALT | KEY.Digit0,
        command: "editor.foldAll",
        when: "editorTextFocus && foldingEnabled",
      },
      {
        keybinding: SHIFT | ALT | KEY.KeyJ,
        command: "editor.unfoldAll",
        when: "editorTextFocus && foldingEnabled",
      },
    ]);
  });
});

test("code-editor.css draws Monaco's bold token class at 600, the bundled SemiBold", () => {
  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../src/features/editor/monaco/code-editor.css"),
    "utf8",
  );
  expect(css).toMatch(/\.mtkb\s*\{\s*font-weight:\s*600;/u);
});
