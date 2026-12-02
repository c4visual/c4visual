/**
 * Monaco's keys in the app. Ctrl+K (Cmd+K) is the app's command palette, also inside the
 * editor: the editor panel takes it in the capture phase, so Monaco's chords that start with
 * it (Ctrl+K Ctrl+C, Ctrl+K Ctrl+0, …) can never fire. They are removed, so F1 lists no key that
 * does nothing, and the two worth a key get one without a chord: fold all Shift+Alt+0 and unfold
 * all Shift+Alt+J (VS Code's second keys behind the modifiers that its chord-free Shift+Alt+F and
 * Shift+Alt+A use; Ctrl+Alt would be AltGr on a German keyboard, where AltGr+0 types `}`). Ctrl+/
 * keeps toggling the line comment, Ctrl+Shift+[ and ] fold and unfold one block.
 *
 * Pure: `load-monaco.ts` passes Monaco's default keybindings (after `features.ts`) and whether
 * Monaco runs on a Mac, and adds the rules once per page (`editor.addKeybindingRules` is global).
 */
import type { editor } from "monaco-editor/editor/editor.api";
import type { DefaultKeybinding } from "monaco-editor/platform/keybinding/common/keybindingsRegistry";
import type { MonacoApi } from "./load-monaco";

type KeyApi = Pick<MonacoApi, "KeyCode" | "KeyMod">;

/** One key of a default keybinding, as Monaco decoded it for this platform. */
type Chord = NonNullable<DefaultKeybinding["keybinding"]>["chords"][number];

const FOLDING = "editorTextFocus && foldingEnabled";

/** The chord-free keys of the commands that lost their Ctrl+K chord and are worth a key. */
export function reboundKeys(monaco: KeyApi): readonly editor.IKeybindingRule[] {
  const { KeyCode, KeyMod } = monaco;
  return [
    {
      keybinding: KeyMod.Shift | KeyMod.Alt | KeyCode.Digit0,
      command: "editor.foldAll",
      when: FOLDING,
    },
    {
      keybinding: KeyMod.Shift | KeyMod.Alt | KeyCode.KeyJ,
      command: "editor.unfoldAll",
      when: FOLDING,
    },
  ];
}

/** The app's palette key (`isPaletteShortcut`): K with Ctrl or Cmd, without Shift or Alt. */
function isPaletteKey(chord: Chord, monaco: KeyApi): boolean {
  return (
    chord.keyCode === monaco.KeyCode.KeyK &&
    (chord.ctrlKey || chord.metaKey) &&
    !chord.shiftKey &&
    !chord.altKey
  );
}

/** A decoded key back as Monaco's number: Ctrl is `CtrlCmd` off a Mac and `WinCtrl` on one. */
function encode(chord: Chord, monaco: KeyApi, mac: boolean): number {
  const { KeyMod } = monaco;
  const ctrlCmd = mac ? chord.metaKey : chord.ctrlKey;
  const winCtrl = mac ? chord.ctrlKey : chord.metaKey;
  return (
    (ctrlCmd ? KeyMod.CtrlCmd : 0) |
    (chord.shiftKey ? KeyMod.Shift : 0) |
    (chord.altKey ? KeyMod.Alt : 0) |
    (winCtrl ? KeyMod.WinCtrl : 0) |
    (chord.keyCode ?? 0)
  );
}

/**
 * The rules for `editor.addKeybindingRules`: `-<command>` with the chord removes each default
 * two-key binding whose first key is the palette's, whatever its `when` (Monaco's removal rule),
 * then `reboundKeys`. Other keybindings stay as Monaco has them.
 */
export function editorKeybindingRules(
  monaco: KeyApi,
  defaults: readonly DefaultKeybinding[],
  mac: boolean,
): editor.IKeybindingRule[] {
  const removals = new Map<string, editor.IKeybindingRule>();
  for (const { keybinding, command } of defaults) {
    const [first, second, ...rest] = keybinding?.chords ?? [];
    if (command === null || second === undefined || rest.length > 0) continue;
    if (first === undefined || !isPaletteKey(first, monaco) || second.keyCode === undefined) {
      continue;
    }
    const rule = {
      keybinding: monaco.KeyMod.chord(encode(first, monaco, mac), encode(second, monaco, mac)),
      command: `-${command}`,
    };
    removals.set(`${rule.command} ${rule.keybinding}`, rule);
  }
  return [...removals.values(), ...reboundKeys(monaco)];
}
