/**
 * The Monaco theme from the design tokens (docs/design/README.md, "Monaco theme from the tokens").
 * Monaco takes colour values, not CSS variables, so the theme is built from the computed
 * `--c4v-*` values and defined again when the theme or the branding changes. Light and dark come
 * from the same mapping. Only types come from monaco-editor.
 */
import type { editor } from "monaco-editor/editor/editor.api";
import type { Theme } from "../../../theme/theme";

/** Reads one token's computed value by name (`surface` → `--c4v-surface`). */
export type TokenReader = (name: string) => string;

/** Monaco colour → token name, the table of the design README. */
export const MONACO_COLORS = {
  "editor.background": "surface",
  "editorGutter.background": "surface",
  "editor.foreground": "text",
  "editorCursor.foreground": "text",
  "editorLineNumber.activeForeground": "text",
  "editorLineNumber.foreground": "text-muted",
  // The cursor's line: a lighter shade (`MONACO_ALPHA`) framed by `surface-subtle`.
  "editor.lineHighlightBackground": "surface-subtle",
  "editor.lineHighlightBorder": "surface-subtle",
  "editor.selectionBackground": "accent-tint",
  // Opaque: Monaco draws a selection under the indent guides and every decoration.
  "editor.inactiveSelectionBackground": "track",
  "editorIndentGuide.background1": "border",
  "editorIndentGuide.activeBackground1": "border-control",
  "editorWhitespace.foreground": "border",
  "editorError.foreground": "error-line",
  "editorWarning.foreground": "warning-line",
  "editorInfo.foreground": "info-line",
  // The overview ruler's mark of an error: Monaco gives it a red of its own, while the warning's
  // and the info's marks follow the editor colours above.
  "editorOverviewRuler.errorForeground": "error-line",
  "editorWidget.background": "surface",
  "editorHoverWidget.background": "surface",
  "editorSuggestWidget.background": "surface",
  "editorWidget.border": "border-control",
  "editorHoverWidget.border": "border-control",
  "editorSuggestWidget.border": "border-control",
  "editorSuggestWidget.selectedBackground": "accent-tint",
  "editorSuggestWidget.highlightForeground": "accent",
  focusBorder: "accent-line",
  "scrollbarSlider.background": "border-control",
  "scrollbarSlider.hoverBackground": "connector",
  // The comparison: what the right side has more or other is the accent, what the
  // left side has is neutral, never a severity colour. The line and the text on it are the
  // family's line colour at a low alpha (`MONACO_ALPHA`); the marks of the comparison's own
  // overview ruler are the colour itself, as the ruler's other marks.
  "diffEditor.insertedLineBackground": "accent-line",
  "diffEditor.insertedTextBackground": "accent-line",
  "diffEditor.removedLineBackground": "connector",
  "diffEditor.removedTextBackground": "connector",
  "diffEditorOverview.insertedForeground": "accent-line",
  "diffEditorOverview.removedForeground": "connector",
  // The stripes where the other side has lines this side has not: Monaco's grey, from a token.
  "diffEditor.diagonalFill": "border-control",
  // Widget text and chrome, so no grey or blue default of Monaco's registry shows.
  foreground: "text",
  "editorWidget.foreground": "text",
  descriptionForeground: "text-3",
  "icon.foreground": "text-2",
  // The find widget's "Keine Ergebnisse" is no finding: `text-3`, as the palette's empty state.
  errorForeground: "text-3",
  "widget.border": "border-control",
  "textLink.foreground": "accent",
  "textLink.activeForeground": "accent-hover",
  // The Ctrl+hover link to a definition (gotoSymbol).
  "editorLink.activeForeground": "accent",
  // The quick fixes' light bulb: an icon as the others; the preferred fix's as a link.
  // Its menu is a list (`editorActionList.*` follow `editorWidget.*` and `list.activeSelection*`).
  "editorLightBulb.foreground": "text-2",
  "editorLightBulbAutoFix.foreground": "accent",
  "toolbar.hoverBackground": "surface-subtle",
  "toolbar.activeBackground": "track",
  "progressBar.background": "accent-line",
  // Lists (suggest, quick input, reference peek): the command palette's `accent-tint` selection.
  "list.activeSelectionBackground": "accent-tint",
  "list.activeSelectionForeground": "text",
  "list.inactiveSelectionBackground": "track",
  "list.inactiveSelectionForeground": "text",
  "list.hoverBackground": "surface-subtle",
  "list.highlightForeground": "accent",
  "list.focusHighlightForeground": "accent",
  // Quick input (F1, Ctrl+G): the command palette.
  "quickInput.background": "surface",
  "quickInput.foreground": "text",
  "quickInputTitle.background": "surface-subtle",
  "quickInputList.focusBackground": "accent-tint",
  "quickInputList.focusForeground": "text",
  "quickInputList.focusHighlightForeground": "accent",
  "pickerGroup.foreground": "text-muted",
  "pickerGroup.border": "border",
  "keybindingLabel.background": "surface",
  "keybindingLabel.foreground": "text-3",
  "keybindingLabel.border": "border-control",
  "keybindingLabel.bottomBorder": "border-control",
  // Inputs of the quick input, find and rename; a pressed toggle as the pressed pin toggle.
  "input.background": "surface",
  "input.foreground": "text",
  "input.border": "border-input",
  "input.placeholderForeground": "text-muted",
  "inputOption.activeBackground": "accent-tint",
  "inputOption.activeForeground": "accent",
  "inputOption.activeBorder": "accent-line",
  "inputOption.hoverBackground": "surface-subtle",
  "inputValidation.errorBackground": "error-bg",
  "inputValidation.errorBorder": "error-line",
  "inputValidation.warningBackground": "warning-bg",
  "inputValidation.warningBorder": "warning-line",
  "inputValidation.infoBackground": "info-bg",
  "inputValidation.infoBorder": "info-line",
  // Find: the current match as the selection with an `accent-line` border, the others neutral.
  // The other matches, the find range, the Ctrl+G line and the overview ruler's mark of a match
  // are translucent (`MONACO_ALPHA`).
  "editor.findMatchBackground": "accent-tint",
  "editor.findMatchBorder": "accent-line",
  "editor.findMatchHighlightBackground": "border-control",
  "editor.findRangeHighlightBackground": "track",
  "editor.rangeHighlightBackground": "track",
  "editorOverviewRuler.findMatchForeground": "connector",
  // The overview ruler's mark of the Ctrl+G line. Opaque: Monaco draws it under the other marks
  // (see `MONACO_ALPHA`).
  "editorOverviewRuler.rangeHighlightForeground": "connector",
  // Reference peek (Shift+F12): the editor's surface; the result list as the other lists.
  "peekView.border": "accent-line",
  "peekViewTitle.background": "surface-subtle",
  "peekViewTitleLabel.foreground": "text",
  "peekViewTitleDescription.foreground": "text-3",
  "peekViewEditor.background": "surface",
  "peekViewEditor.matchHighlightBackground": "border-control",
  "peekViewResult.background": "sidebar",
  "peekViewResult.fileForeground": "text",
  "peekViewResult.lineForeground": "text-2",
  "peekViewResult.selectionBackground": "accent-tint",
  "peekViewResult.selectionForeground": "text",
  "peekViewResult.matchHighlightBackground": "border-control",
  // Code in hovers (the language server's keys and keywords): Monaco 0.57 draws it in the hover's
  // foreground (`text`) on `textCodeBlock.background`, `surface-subtle` as the app's code blocks.
  // It reads no `textPreformat.*`; they are mapped so that a later Monaco reading them does not
  // fall back to its red.
  "textPreformat.foreground": "text",
  "textPreformat.background": "surface-subtle",
  "textCodeBlock.background": "surface-subtle",
} as const satisfies Readonly<Record<string, string>>;

/**
 * Colours Monaco draws over other decorations, with the alpha (two hex digits) that replaces the
 * token's: Monaco registers them as "must not be opaque". Opaque, the other find
 * matches hide their selections after Alt+Enter, "Find in selection" hides the selection and the
 * Ctrl+G line hides the indent guides. Those take 50 %: their tokens are already light, so
 * Monaco's own 20 to 33 % would leave the matches hardly visible.
 *
 * The other mapped colours with that flag were checked in the editor, light and dark. The
 * overview ruler's mark of a find match hides the marks under it on its line
 * when opaque (the selection's other occurrences, the word highlights, the matching bracket) and
 * takes 50 % too.
 *
 * The comparison's four backgrounds lie over the selection and the indent guides, and stack: the
 * changed characters of a changed line and every added or removed line show the text's colour
 * over the line's. A light token at a high alpha cannot do that: it marks a line weakly and still
 * hides most of a selection (half of `accent-tint` over Monaco's line background left a
 * selection on an added line 9 of 255 away from the line). So each side takes its
 * line colour at a low alpha, the same for the line and the text: 7 % of `accent-line` on the
 * right, 11 % of `connector` on the left. A changed line then shows about as `accent-tint` /
 * `track` on `surface` and the stacked shade a step further. The alphas are as strong as
 * comments (`text-muted`) allow: they keep 4.5:1 on the stacked shade on `surface`, in light and
 * dark (`test/editor-monaco.test.ts` checks the contrast and the steps). That holds for the
 * product's tokens: a branded accent darker than the default takes comments on the right side
 * lower in light, to about 4.1:1 at worst (black), an accepted limit. A selection under both
 * keeps over three quarters of its distance to `surface`.
 *
 * The comparison's own overview ruler does not depend on these alphas:
 * `diffEditorOverview.insertedForeground` / `.removedForeground` are mapped, opaque (nothing is
 * drawn under its marks). Unmapped, Monaco 0.57 draws the marks in the inserted and removed
 * text's colours with twice their alpha (`overviewRulerFeature.js`), hardly visible at 7 and 11 %.
 *
 * The cursor's line takes `surface-subtle` at 20 % (`33`), framed by the opaque
 * `editor.lineHighlightBorder` in `surface-subtle`, so the line stays visible: on the full shade
 * the lightest reference colours fell below 4.5:1 in light (teal 4.27:1, pink 4.47:1). On the
 * lighter shade every token colour of `MONACO_TOKEN_RULES` keeps 4.5:1, light and dark
 * (`test/editor-monaco.test.ts`); the frame lies around the text, not under it.
 *
 * Two hide nothing and stay opaque:
 * - `editor.inactiveSelectionBackground`: Monaco draws a selection first, under the indent guides
 *   and every decoration, and no line highlight while text is selected. Half of `track` would
 *   hardly show on `surface`.
 * - `editorOverviewRuler.rangeHighlightForeground` (the Ctrl+G line's mark): it has no z-index,
 *   and Monaco 0.57 draws the marks without one in the order of their colour texts. `connector`
 *   sorts before the others (`#a0a0a0`, the matching bracket; `rgba(…)`, the occurrences), so it
 *   is drawn first, and the problems, find matches and occurrences are drawn over it
 *   (`test/editor-monaco.test.ts` checks the order for both themes' `connector`).
 */
export const MONACO_ALPHA = {
  "editor.lineHighlightBackground": "33",
  "editor.findMatchHighlightBackground": "80",
  "editor.findRangeHighlightBackground": "80",
  "editor.rangeHighlightBackground": "80",
  "diffEditor.insertedLineBackground": "12",
  "diffEditor.insertedTextBackground": "12",
  "diffEditor.removedLineBackground": "1c",
  "diffEditor.removedTextBackground": "1c",
  "editorOverviewRuler.findMatchForeground": "80",
} as const satisfies Partial<Readonly<Record<keyof typeof MONACO_COLORS, string>>>;

/** A token rule of the table: a token (Monarch's, or a semantic token's type and modifiers). */
export interface MonacoTokenRule {
  readonly token: string;
  readonly color: string;
  /** Monaco's `bold` is drawn at 600 (`code-editor.css`): IBM Plex Mono SemiBold. */
  readonly fontStyle?: "italic" | "bold";
}

/**
 * Token colours by role (docs/design/README.md, "Editor"). Monarch is
 * the fast first pass (`keyword` of declarations, `attribute`, `string`, `number`, `operator`,
 * `comment`; identifiers stay `text`, the default rule); the language server's semantic tokens
 * follow (`@c4visual/dsl/semantic-tokens`) and are matched as `<type>.<modifier>`, so a reference
 * takes its family's rule. Literals share `code-string`, attribute keywords and operators are the
 * quiet `text-3`, declared ids `text` in SemiBold, comments `text-muted` in italic; references take
 * the palette's `*-border` hues (teal architecture, pink data, indigo physical), an unresolved one
 * stays `text` (its error underline says the rest).
 */
export const MONACO_TOKEN_RULES: readonly MonacoTokenRule[] = [
  { token: "", color: "text" },
  // Monarch's tokens; `string`, `number`, `operator` and `comment` are semantic token types too.
  { token: "keyword", color: "code-keyword" },
  { token: "attribute", color: "text-3" },
  { token: "string", color: "code-string" },
  { token: "number", color: "code-string" },
  { token: "operator", color: "text-3" },
  { token: "comment", color: "text-muted", fontStyle: "italic" },
  // The language server's semantic tokens.
  { token: "declarationKeyword", color: "code-keyword" },
  { token: "attributeKeyword", color: "text-3" },
  { token: "fixedValue", color: "code-string" },
  { token: "declaredId", color: "text", fontStyle: "bold" },
  { token: "reference", color: "text" },
  { token: "reference.architecture", color: "palette-teal-border" },
  { token: "reference.data", color: "palette-pink-border" },
  { token: "reference.physical", color: "palette-indigo-border" },
  { token: "unresolvedReference", color: "text" },
];

/** The theme name Monaco knows a theme by. */
export function monacoThemeName(theme: Theme): string {
  return `c4visual-${theme}`;
}

/**
 * A `#rgb`, `#rrggbb` or `#rrggbbaa` value as Monaco reads it (`#rrggbb[aa]`, lower case);
 * `undefined` for anything else, so Monaco keeps its default for that colour.
 */
export function monacoColor(value: string): string | undefined {
  const color = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(color)) {
    return `#${[...color.slice(1)].map((digit) => digit + digit).join("")}`;
  }
  return /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/.test(color) ? color : undefined;
}

/** The theme data for `theme` from the tokens `read` returns. No colour of Monaco's own themes. */
export function monacoTheme(read: TokenReader, theme: Theme): editor.IStandaloneThemeData {
  const colors: Record<string, string> = {};
  const alphas: Readonly<Record<string, string>> = MONACO_ALPHA;
  for (const [name, token] of Object.entries(MONACO_COLORS)) {
    const color = monacoColor(read(token));
    if (color === undefined) continue;
    const alpha = alphas[name];
    // `#rrggbb` (or a `#rrggbbaa` the branding set) with the colour's fixed alpha.
    colors[name] = alpha === undefined ? color : `${color.slice(0, 7)}${alpha}`;
  }
  const rules: editor.ITokenThemeRule[] = [];
  for (const rule of MONACO_TOKEN_RULES) {
    const color = monacoColor(read(rule.color));
    // Monaco's token rules take the hex digits without `#`.
    if (color === undefined) continue;
    rules.push({
      token: rule.token,
      foreground: color.slice(1),
      ...(rule.fontStyle === undefined ? {} : { fontStyle: rule.fontStyle }),
    });
  }
  return { base: theme === "dark" ? "vs-dark" : "vs", inherit: false, rules, colors };
}

/** Reads tokens from the computed style of `element` (the document root by default). */
export function computedTokens(element: Element = document.documentElement): TokenReader {
  const style = getComputedStyle(element);
  return (name) => style.getPropertyValue(`--c4v-${name}`).trim();
}
