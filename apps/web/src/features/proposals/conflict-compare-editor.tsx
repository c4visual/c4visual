/**
 * "Im Vergleich bearbeiten" in Monaco's diff editor (the conflict dialog of a proposal refresh):
 * the target's version read-only on the left, the edited text on the right, starting from git's
 * merge with conflict markers. Loaded lazily (`conflict-text-editor.tsx`), so Monaco, its
 * features and this module are editor chunks, never part of the initial download (bundle guard,
 * apps/web/CLAUDE.md "Editor"). When Monaco cannot load it says so (`onUnavailable`) and the
 * dialog shows a textarea instead. jsdom tests replace this module with a stub.
 */
import "../editor/monaco/code-editor.css";
import type { Locale } from "@c4visual/i18n";
import { useEffect, useId, useRef, useState } from "react";
import { useBranding } from "../../theme/branding-provider";
import { useTheme } from "../../theme/theme-provider";
import { editorLanguageOf } from "../editor/editor-files";
import { EditorTabHint } from "../editor/editor-tab-hint";
import { describeEditorInputs } from "../editor/monaco/editor-description";
import { DIFF_EDITOR_OPTIONS, editorOptions } from "../editor/monaco/editor-session";
import { loadMonaco, type MonacoApi } from "../editor/monaco/load-monaco";
import { computedTokens, monacoTheme, monacoThemeName } from "../editor/monaco/theme";

export interface ConflictCompareEditorProps {
  /** Repository-relative path of the conflicted file: its language. */
  readonly path: string;
  /** The proposal review reuses this surface with both sides read-only. */
  readonly readOnly?: boolean;
  /** The read-only side: the target's version (`""` when the target has no such file). */
  readonly original: string;
  readonly originalLabel: string;
  /** The edited text when the surface mounts; later edits only go out through `onChange`. */
  readonly value: string;
  readonly ariaLabel: string;
  readonly locale: Locale;
  readonly onChange: (text: string) => void;
  /** Monaco is shown. */
  readonly onReady: () => void;
  /** Monaco could not load: show the textarea. */
  readonly onUnavailable: () => void;
}

/** Models of this surface get their own scheme, apart from the editor page's (`c4visual`). */
const CONFLICT_URI_SCHEME = "c4visual-conflict";

let surfaces = 0;

export function ConflictCompareEditor(props: ConflictCompareEditorProps) {
  const container = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const latest = useRef(props);
  latest.current = props;
  const { theme } = useTheme();
  const branding = useBranding();
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const [monaco, setMonaco] = useState<MonacoApi>();
  /** The read-only side's model, which follows a new `original` (a preview naming the target). */
  const originalModel = useRef<{ getValue(): string; setValue(text: string): void } | null>(null);

  useEffect(() => {
    let disposed = false;
    let dispose: (() => void) | undefined;
    void (async () => {
      let api: MonacoApi;
      try {
        api = (await loadMonaco(latest.current.locale)).monaco;
      } catch {
        if (!disposed) latest.current.onUnavailable();
        return;
      }
      const element = container.current;
      if (disposed || element === null) return;
      const current = latest.current;
      const tokens = computedTokens();
      api.editor.defineTheme(
        monacoThemeName(themeRef.current),
        monacoTheme(tokens, themeRef.current),
      );
      const options = editorOptions(
        {
          ariaLabel: current.ariaLabel,
          readOnly: current.readOnly ?? false,
          readOnlyMessage: "",
          theme: themeRef.current,
        },
        tokens("font-mono") || "monospace",
      );
      const diff = api.editor.createDiffEditor(element, { ...options, ...DIFF_EDITOR_OPTIONS });
      surfaces += 1;
      const language = editorLanguageOf(current.path);
      const uri = (side: string) =>
        api.Uri.from({ scheme: CONFLICT_URI_SCHEME, path: `/${surfaces}/${side}/${current.path}` });
      const original = api.editor.createModel(current.original, language, uri("target"));
      const modified = api.editor.createModel(current.value, language, uri("edit"));
      for (const model of [original, modified]) {
        model.setEOL(api.editor.EndOfLineSequence.LF);
        model.updateOptions({ tabSize: 2, insertSpaces: true });
      }
      diff.setModel({ original, modified });
      originalModel.current = original;
      diff.getOriginalEditor().updateOptions({ ariaLabel: current.originalLabel });
      diff.getModifiedEditor().updateOptions({ ariaLabel: current.ariaLabel });
      const changes = modified.onDidChangeContent(() =>
        latest.current.onChange(modified.getValue()),
      );
      dispose = () => {
        originalModel.current = null;
        changes.dispose();
        // Monaco refuses a model disposed while a diff editor still shows it.
        diff.setModel(null);
        diff.dispose();
        original.dispose();
        modified.dispose();
      };
      setMonaco(api);
      current.onReady();
    })();
    return () => {
      disposed = true;
      dispose?.();
    };
  }, []);

  // The target's text can arrive after the surface mounted (a preview of new heads): the
  // read-only side shows it; the edited side is the user's and never replaced.
  useEffect(() => {
    const model = originalModel.current;
    if (monaco === undefined || model === null) return;
    if (model.getValue() !== props.original) model.setValue(props.original);
  }, [monaco, props.original]);

  useEffect(() => {
    const host = container.current;
    if (monaco === undefined || host === null) return;
    return describeEditorInputs(host, hintId);
  }, [monaco, hintId]);

  // The theme class and the branding style change after this effect: read the tokens next frame.
  useEffect(() => {
    if (monaco === undefined) return;
    void branding;
    const frame = requestAnimationFrame(() => {
      monaco.editor.defineTheme(monacoThemeName(theme), monacoTheme(computedTokens(), theme));
      monaco.editor.setTheme(monacoThemeName(theme));
    });
    return () => cancelAnimationFrame(frame);
  }, [monaco, theme, branding]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={container} className="c4v-code-editor min-h-0 w-full flex-1" />
      <EditorTabHint
        id={hintId}
        className="border-border border-t px-3 py-1 text-text-muted text-xs"
      />
    </div>
  );
}
