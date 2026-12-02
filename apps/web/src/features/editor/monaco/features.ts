/**
 * The Monaco features the editor uses, instead of `features/register.all` (290 KiB gzip in spike
 * 258). Editing: find, suggest, hover, go to definition, rename, quick fixes (codeAction: the light
 * bulb, Ctrl+. and their menu), folding, bracket matching, line comments, multiple
 * cursors, word highlights (the language server's document highlights). Keys: F1 opens the
 * command list (quickCommand), Ctrl+Shift+O the outline (quickOutline),
 * F8 the next problem (gotoError), Ctrl+G a line (gotoLine), Ctrl+M toggles whether Tab moves the
 * focus (toggleTabFocusMode). readOnlyMessage explains a keystroke in a read-only file; codicon
 * brings the icon font (ADR-0027); diffEditor brings the comparison's hunk toolbar (the revert
 * arrow between both sides: without it Monaco's diff editor draws no revert control);
 * documentSemanticTokens colours the words by the language server's semantic tokens.
 * A feature not listed here does not exist in the editor.
 *
 * Monaco's `features/` modules do not cover everything their names promise (0.57):
 * `features/suggest` registers only inline completions, so the completion widget (Ctrl+Space,
 * typing) comes from `suggestController` directly, as `editor.main` imports it; `gotoSymbol`
 * brings F12, Ctrl+click and Shift+F12, whose reference peek needs `referenceSearch`;
 * `features/semanticTokens` registers only the viewport (range) tokens, so the whole file's tokens
 * come from `documentSemanticTokens` directly, as `editor.main` imports it.
 */
import "monaco-editor/features/codicon/register";
import "monaco-editor/features/find/register";
import "monaco-editor/features/suggest/register";
import "monaco-editor/editor/contrib/suggest/browser/suggestController";
import "monaco-editor/features/hover/register";
import "monaco-editor/features/gotoSymbol/register";
import "monaco-editor/features/referenceSearch/register";
import "monaco-editor/features/rename/register";
import "monaco-editor/features/codeAction/register";
import "monaco-editor/features/folding/register";
import "monaco-editor/features/bracketMatching/register";
import "monaco-editor/features/comment/register";
import "monaco-editor/features/multicursor/register";
import "monaco-editor/features/wordHighlighter/register";
import "monaco-editor/features/quickCommand/register";
import "monaco-editor/features/quickOutline/register";
import "monaco-editor/features/gotoError/register";
import "monaco-editor/features/gotoLine/register";
import "monaco-editor/features/toggleTabFocusMode/register";
import "monaco-editor/features/readOnlyMessage/register";
import "monaco-editor/features/diffEditor/register";
import "monaco-editor/editor/contrib/semanticTokens/browser/documentSemanticTokens";
