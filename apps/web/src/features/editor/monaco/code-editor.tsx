/**
 * The Monaco surface of the editor page, loaded lazily (`editor-page.tsx`): Monaco, its features,
 * its worker, the language client and this module are editor chunks, never part of the initial
 * download (bundle guard, apps/web/CLAUDE.md "Editor"). jsdom tests replace this module with a
 * stub.
 */
import "./code-editor.css";
import { DECLARATION_TEMPLATES } from "@c4visual/dsl/templates";
import type { Locale } from "@c4visual/i18n";
import type { RenamedKeys } from "@c4visual/model";
import { useEffect, useRef, useState } from "react";
import { useBranding } from "../../../theme/branding-provider";
import { useTheme } from "../../../theme/theme-provider";
import { enumLabel, usePlainT } from "../../views/text";
import type { LanguageServerListener } from "../../working-copy/client";
import { C4V_LANGUAGE, editorLanguageOf, editorPath } from "../editor-files";
import { browserConnection } from "../language-client/browser-connection";
import {
  type CursorDeclaration,
  type CursorPlace,
  createDeclarationTracker,
  type DeclarationTracker,
} from "../language-client/declaration-tracker";
import { createLanguageClient, type LanguageClient } from "../language-client/lsp-client";
import type { TextOrigins } from "../working-copy-store";
import { describeEditorInputs } from "./editor-description";
import {
  type CompareText,
  type CursorPosition,
  createEditorSession,
  type EditorSession,
  type ProblemDirection,
} from "./editor-session";
import { bindErrorMarks } from "./error-marks";
import { type InsertRequest, insertInto } from "./insert";
import { bindLanguageFeatures } from "./language-features";
import { loadMonaco, type MonacoApi } from "./load-monaco";
import { computedTokens } from "./theme";

export interface CodeEditorProps {
  /** Every file of the working copy with its current text; the editor keeps a model per file. */
  readonly files: ReadonlyMap<string, string>;
  /** Where the texts come from that nobody typed here: only these replace what stands in the editor. */
  readonly origins: TextOrigins | undefined;
  /** The file shown; one of `files`. `undefined` while the open file has no text to show. */
  readonly path: string | undefined;
  /** Where to put the cursor when `path`, `line` or `column` change (1-based). */
  readonly line?: number;
  readonly column?: number;
  /**
   * The end of the range to select from `line` and `column` (1-based, exclusive, as Monaco
   * counts): a finding's whole range. Without one, or with one not after the start, only the
   * cursor moves.
   */
  readonly endLine?: number;
  readonly endColumn?: number;
  /**
   * A new value reveals `line` and `column` (and selects up to the end) again, also when they did
   * not change and the cursor moved since: a second click on the same finding or source link
   * (the location's `reveal`, `editor-search.ts`).
   */
  readonly reveal?: number;
  /**
   * Monaco takes the focus after it reveals: the reveal came from a click on a finding or a source
   * link in this page load (`useRevealFocus`), not from a reload or a pasted link.
   */
  readonly revealFocus?: boolean;
  /**
   * A file picked in the file search (Ctrl+P): once it is the file shown, the editor takes the
   * focus and says so (`onFocusTaken`), which ends the request.
   */
  readonly focusRequest?: FocusRequest;
  readonly onFocusTaken?: () => void;
  readonly readOnly: boolean;
  /**
   * Shows `path` in Monaco's diff editor beside this read-only text (the ref's newer version of
   * the file); `undefined` for the plain editor.
   */
  readonly compare?: CompareText;
  /** The text a keystroke in a read-only file shows. */
  readonly readOnlyMessage: string;
  /** Accessible name of the text area. */
  readonly ariaLabel: string;
  /** Visible Tab exit advice for the actual plain and comparison inputs. */
  readonly describedBy?: string;
  /** The UI language; Monaco's own texts take the language of the first load (`onReady`). */
  readonly locale: Locale;
  /** `origin`: of the text it was typed into (`TextOrigins`). */
  readonly onChange: (path: string, text: string, origin?: object) => void;
  readonly onCursor: (position: CursorPosition) => void;
  /** Monaco is shown; `locale` is the language of its own texts for the rest of the page. */
  readonly onReady: (info: { readonly locale: Locale }) => void;
  /**
   * Monaco could not be loaded (a chunk failed to download): nothing is shown, and the page says
   * so. A later mount tries again (`loadMonaco` keeps no failed load).
   */
  readonly onUnavailable?: () => void;
  /**
   * The working-copy worker's language server (`WorkingCopy.languageServer`): markers, hover,
   * completion, definition, references, rename and the quick fixes come from it.
   */
  readonly languageServer: (listener: LanguageServerListener) => () => void;
  /** Go to definition or references led to another file: open it at `position`. */
  readonly onOpenFile: (path: string, position: CursorPosition) => void;
  /** A rename (F2) or a promote (quick fix) was applied to the files: record its keys (old → new). */
  readonly onRenamed: (renamedKeys: RenamedKeys) => void;
  /** A quick fix creates the file `path` with `text` (a promote into a new catalog file). */
  readonly onCreateFile: (path: string, text: string) => void;
  /** A refactoring deletes the file `path` if it is there (a deleted process's diagram). */
  readonly onDeleteFile: (path: string) => void;
  /**
   * The keyed declaration at the cursor (`c4v/declarationAt`), shortly after the cursor moved,
   * the shown file changed or its text changed: the live preview follows it.
   */
  readonly onDeclaration: (found: CursorDeclaration) => void;
  /**
   * Monaco is shown: `navigate` goes to the next or previous finding as F8 and Umschalt+F8 do (the
   * status line's ↑ and ↓); `undefined` once the surface is gone.
   */
  readonly onProblemNavigation?: (navigate: ProblemNavigation | undefined) => void;
  /**
   * A template or an element of the „Bausteine | Elemente“ panel to insert at the cursor of the
   * shown file: applied once per id, when it names the shown file (`insertInto`).
   */
  readonly insertRequest?: InsertRequest;
}

/** Goes to the next or previous finding in the shown editor (`EditorSession.goToProblem`). */
export type ProblemNavigation = (direction: ProblemDirection) => void;

/** The file whose editor takes the focus once it is shown (`CodeEditorProps.focusRequest`). */
export interface FocusRequest {
  readonly path: string;
}

const MONO_FONT = '13px "IBM Plex Mono"';

/** The ids of the declaration templates, whose names label the completion's snippets. */
const TEMPLATE_IDS: ReadonlySet<string> = new Set(
  DECLARATION_TEMPLATES.map((template) => template.id),
);

/** A snippet row's description: its template's name, or "Vorlage". */
function templateLabel(t: ReturnType<typeof usePlainT>, template: string | undefined): string {
  return template !== undefined && TEMPLATE_IDS.has(template)
    ? t(`editor.blocks.templates.${template}.name`)
    : t("editor.completion.snippet");
}

/**
 * One language client per worker port: the language server is initialized once, and the surface
 * may mount again on the same worker (after the last tab closed). A port that ends (a stopped or
 * replaced worker) disposes its client.
 */
const clients = new WeakMap<MessagePort, LanguageClient>();

function clientFor(port: MessagePort): LanguageClient {
  let client = clients.get(port);
  if (client === undefined) {
    client = createLanguageClient(browserConnection(port));
    clients.set(port, client);
  }
  return client;
}

function endClient(port: MessagePort | undefined): void {
  if (port === undefined) return;
  clients.get(port)?.dispose();
  clients.delete(port);
}

/** The cursor of `instance` in its shown model, as the declaration tracker asks for it. */
function cursorPlace(
  instance: EditorSession["editor"],
  position: CursorPosition,
): CursorPlace | undefined {
  const model = instance.getModel();
  const path = model === null ? undefined : editorPath(model.uri);
  if (model === null || path === undefined) return undefined;
  return {
    uri: model.uri.toString(),
    path,
    position: { line: position.line - 1, character: position.column - 1 },
    c4v: editorLanguageOf(path) === C4V_LANGUAGE,
  };
}

export function CodeEditor(props: CodeEditorProps) {
  const container = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  // One per mounted editor (StrictMode mounts twice): created and disposed with the session.
  const tracker = useRef<DeclarationTracker>(undefined);
  const [session, setSession] = useState<{ monaco: MonacoApi; session: EditorSession }>();
  const t = usePlainT();
  const kindLabel = useRef((keyword: string) => enumLabel(t, "elementKind", keyword));
  kindLabel.current = (keyword) => enumLabel(t, "elementKind", keyword);
  const snippetLabel = useRef((template: string | undefined) => templateLabel(t, template));
  snippetLabel.current = (template) => templateLabel(t, template);
  const markLabel = useRef((line: number, count: number) =>
    t("editor.status.errorMark", { line, count }),
  );
  markLabel.current = (line, count) => t("editor.status.errorMark", { line, count });
  const { theme } = useTheme();
  const branding = useBranding();
  const themeRef = useRef(theme);
  themeRef.current = theme;

  useEffect(() => {
    let disposed = false;
    let created: EditorSession | undefined;
    let marks: { dispose(): void } | undefined;
    const tracking = createDeclarationTracker((found) => latest.current.onDeclaration(found));
    tracker.current = tracking;
    void (async () => {
      let loaded: Awaited<ReturnType<typeof loadMonaco>>;
      try {
        loaded = await loadMonaco(latest.current.locale);
      } catch {
        if (!disposed) latest.current.onUnavailable?.();
        return;
      }
      const { monaco, locale } = loaded;
      // Monaco measures its font once: wait for Plex Mono, then measure again when all are in.
      await document.fonts?.load(MONO_FONT).catch(() => undefined);
      const element = container.current;
      if (disposed || element === null) return;
      const current = latest.current;
      created = createEditorSession(monaco, element, {
        ariaLabel: current.ariaLabel,
        readOnly: current.readOnly,
        readOnlyMessage: current.readOnlyMessage,
        theme: themeRef.current,
        tokens: computedTokens(),
        onChange: (path, text, origin) => {
          latest.current.onChange(path, text, origin);
          tracking.refresh();
        },
        onCursor: (position) => {
          latest.current.onCursor(position);
          const place = created === undefined ? undefined : cursorPlace(created.editor, position);
          if (place !== undefined) tracking.move(place);
        },
      });
      marks = bindErrorMarks(monaco, (line, count) => markLabel.current(line, count));
      void document.fonts?.ready.then(() => created?.remeasureFonts());
      setSession({ monaco, session: created });
      current.onReady({ locale });
    })();
    return () => {
      disposed = true;
      marks?.dispose();
      created?.dispose();
      tracking.dispose();
    };
  }, []);

  useEffect(() => {
    if (session === undefined) return;
    const report = latest.current.onProblemNavigation;
    report?.((direction) => session.session.goToProblem(direction));
    return () => report?.(undefined);
  }, [session]);

  useEffect(() => {
    session?.session.syncFiles(props.files, props.origins);
  }, [session, props.files, props.origins]);

  // After `syncFiles`: the models of the files exist when the language client opens them.
  const { languageServer } = props;
  useEffect(() => {
    if (session === undefined) return;
    const features = bindLanguageFeatures(session.monaco, () => session.session.editors(), {
      // Monaco goes on in the editor it opened from at once (F8 into another file looks for the
      // marker at its cursor), so the file shows at the place now; the page's tab and URL follow
      // and reveal the same place again.
      onOpen: (path, position) => {
        session.session.open(path, { line: position.line, column: position.column });
        latest.current.onOpenFile(path, position);
      },
      onRenamed: (renamedKeys) => latest.current.onRenamed(renamedKeys),
      onCreateFile: (path, text) => latest.current.onCreateFile(path, text),
      onDeleteFile: (path) => latest.current.onDeleteFile(path),
      kindLabel: (keyword) => kindLabel.current(keyword),
      snippetLabel: (template) => snippetLabel.current(template),
    });
    const tracking = tracker.current;
    let current: MessagePort | undefined;
    const stop = languageServer((port) => {
      if (port !== current) endClient(current);
      current = port;
      const client = port === undefined ? undefined : clientFor(port);
      features.connect(client);
      tracking?.connect(client);
    });
    return () => {
      stop();
      features.dispose();
      tracking?.connect(undefined);
    };
  }, [session, languageServer]);

  const { line, column, endLine, endColumn, reveal, revealFocus } = props;
  useEffect(() => {
    void reveal;
    if (props.path === undefined) {
      session?.session.showNothing();
      return;
    }
    session?.session.open(props.path, {
      line,
      column,
      ...(endLine === undefined || endColumn === undefined
        ? {}
        : { end: { line: endLine, column: endColumn } }),
      ...(revealFocus === true && line !== undefined ? { focus: true } : {}),
    });
  }, [session, props.path, line, column, endLine, endColumn, reveal, revealFocus]);

  // After `open`: the comparison is of the file shown.
  const compareText = props.compare?.text;
  const compareLabel = props.compare?.ariaLabel ?? "";
  useEffect(() => {
    if (session === undefined) return;
    void props.path;
    session.session.compare(
      compareText === undefined ? undefined : { text: compareText, ariaLabel: compareLabel },
    );
  }, [session, props.path, compareText, compareLabel]);

  // After `open` and `compare`: the shown editor of the picked file takes the focus (in a
  // comparison its right side). No position is revealed: the file keeps its cursor.
  const { focusRequest } = props;
  useEffect(() => {
    if (session === undefined || focusRequest === undefined) return;
    if (focusRequest.path !== props.path) return;
    session.session.open(focusRequest.path, { focus: true });
    latest.current.onFocusTaken?.();
  }, [session, props.path, focusRequest]);

  // After `open` and `compare`: the panel's insert goes into the editor that shows the file.
  const { insertRequest } = props;
  const inserted = useRef<number>(undefined);
  useEffect(() => {
    if (session === undefined || insertRequest === undefined) return;
    if (insertRequest.path !== props.path || inserted.current === insertRequest.id) return;
    inserted.current = insertRequest.id;
    const [shown] = session.session.editors();
    if (shown !== undefined) insertInto(shown, insertRequest);
  }, [session, props.path, insertRequest]);

  useEffect(() => {
    session?.session.update({
      ariaLabel: props.ariaLabel,
      readOnly: props.readOnly,
      readOnlyMessage: props.readOnlyMessage,
    });
  }, [session, props.ariaLabel, props.readOnly, props.readOnlyMessage]);

  // After sync/open/compare/update: both diff sides exist, with their final input attributes.
  useEffect(() => {
    const host = container.current;
    if (session === undefined || host === null || props.describedBy === undefined) return;
    // A new model or comparison can create replacement DOM inputs.
    void props.path;
    void compareText;
    void compareLabel;
    return describeEditorInputs(host, props.describedBy);
  }, [session, props.path, compareText, compareLabel, props.describedBy]);

  // The theme class and the branding style change after this effect (parents' effects run
  // later), so read the tokens in the next frame.
  useEffect(() => {
    if (session === undefined) return;
    void branding;
    const frame = requestAnimationFrame(() => session.session.applyTheme(theme, computedTokens()));
    return () => cancelAnimationFrame(frame);
  }, [session, theme, branding]);

  return <div ref={container} className="c4v-code-editor h-full min-h-0 w-full" />;
}
