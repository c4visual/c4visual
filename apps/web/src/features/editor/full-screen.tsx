import { useNavigate } from "@tanstack/react-router";
import { Maximize2Icon, Minimize2Icon } from "lucide-react";
import { type ReactNode, type RefObject, useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { usePageTitle } from "../../theme/page-title";
import { useOpenedArchive, useRefName } from "../scenarios/archived-scenarios";
import { FindingChips } from "./file-tree";
import type { SeverityCounts } from "./file-tree-model";

/**
 * The editor's full screen (docs/product/views.md, "The DSL editor: colouring, full screen, Bausteine"):
 * `?full=1` in the URL, toggled by „Vollbild“ / „Vollbild verlassen (Esc)“ and Umschalt+Alt+V,
 * left by Esc unless a widget or dialog has the focus. The app shell hides its sidebar and top bar
 * (`isFullScreen` in `components/shell/navigation.ts`), the page draws `FullScreenHeader` instead
 * of its page header, and the panels take `EDITOR_FULL_LAYOUT`.
 */

/**
 * Umschalt+Alt+V (Shift+Option+V on macOS): toggles full screen. Shift+Alt as the editor's
 * folding keys, never Ctrl+Alt (AltGr on a German keyboard); F11 stays the browser's. By the key's
 * code, since Option+V types another character on macOS.
 */
export function isFullScreenShortcut(event: KeyboardEvent): boolean {
  return (
    event.shiftKey &&
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    (event.code === "KeyV" || event.key.toLowerCase() === "v")
  );
}

/** A Radix dialog that is open (they render only while open, with `data-state`). */
const OPEN_DIALOG = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]';

/**
 * Where Esc belongs to something else: a dialog, a menu or a list box (Radix, the palette), or one
 * of Monaco's widgets that holds the focus (find, rename, the command list).
 */
const OWNS_ESCAPE =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .monaco-editor .find-widget, .monaco-editor .rename-box, .quick-input-widget';

/**
 * Whether Esc leaves full screen: nobody handled it (Monaco's keybindings close its suggest,
 * find, rename and peek widgets and stop the key; Radix closes its dialogs and menus and marks
 * it handled), no dialog is open and the focus is in none of the places that own Esc.
 */
export function escapeLeaves(event: KeyboardEvent): boolean {
  if (event.key !== "Escape" || event.defaultPrevented) return false;
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return false;
  if (document.querySelector(OPEN_DIALOG) !== null) return false;
  const active = document.activeElement;
  return !(active instanceof Element && active.closest(OWNS_ESCAPE) !== null);
}

/**
 * The full screen's state and its toggle: the URL's `full` (replaced, as `?file=`, with the
 * history state kept, so the editor reveals nothing again). A toggle from one of the two buttons
 * puts the focus on the other one once it is drawn (`takesFocus`).
 */
export function useFullScreen(
  currentRef: string,
  full: boolean,
): {
  readonly toggle: () => void;
  readonly takesFocus: RefObject<boolean>;
} {
  const navigate = useNavigate();
  const takesFocus = useRef(false);
  const toggle = useCallback(() => {
    const active = document.activeElement;
    takesFocus.current = active instanceof Element && active.hasAttribute(TOGGLE_ATTRIBUTE);
    void navigate({
      to: "/r/$ref/editor",
      params: { ref: currentRef },
      search: (previous) => ({ ...previous, full: full ? undefined : 1 }),
      state: true,
      replace: true,
    });
  }, [navigate, currentRef, full]);
  // Umschalt+Alt+V anywhere on the page (in Monaco too: the capture phase comes first); not while
  // a dialog is open.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isFullScreenShortcut(event) || document.querySelector(OPEN_DIALOG) !== null) return;
      event.preventDefault();
      event.stopPropagation();
      toggle();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [toggle]);
  // Esc leaves, after everything else had the key (the bubble phase).
  useEffect(() => {
    if (!full) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!escapeLeaves(event)) return;
      event.preventDefault();
      toggle();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [full, toggle]);
  return { toggle, takesFocus };
}

const TOGGLE_ATTRIBUTE = "data-full-screen-toggle";

/**
 * „Vollbild“ (maximize icon, first in the page header's actions) or „Vollbild verlassen (Esc)“
 * (minimize icon, in the slim header): secondary buttons. The one drawn after a toggle from the
 * other takes the focus.
 */
export function FullScreenButton(props: {
  readonly full: boolean;
  readonly onToggle: () => void;
  readonly takesFocus: RefObject<boolean>;
}) {
  const { t } = useTranslation();
  const button = useRef<HTMLButtonElement>(null);
  const { takesFocus } = props;
  useEffect(() => {
    if (!takesFocus.current) return;
    takesFocus.current = false;
    button.current?.focus();
  }, [takesFocus]);
  const Icon = props.full ? Minimize2Icon : Maximize2Icon;
  return (
    <Button
      ref={button}
      data-full-screen-toggle=""
      title={t(props.full ? "editor.fullScreen.leaveTitle" : "editor.fullScreen.enterTitle")}
      aria-keyshortcuts={props.full ? "Escape Shift+Alt+V" : "Shift+Alt+V"}
      onClick={props.onToggle}
    >
      <Icon aria-hidden="true" className="size-4" strokeWidth={1.8} />
      {t(props.full ? "editor.fullScreen.leave" : "editor.fullScreen.enter")}
    </Button>
  );
}

/**
 * The full screen's slim header (56px, `surface`, one bottom border) in the page header's place:
 * „Editor“ (the page's h1), the ref, the open file's path in Plex Mono, „● n ungespeichert“, the
 * working copy's F/W/H chips (the whole working copy, as the save's gate sees it), then the
 * actions (`FullScreenButton` and the save actions). It names the page as the page header does.
 */
export function FullScreenHeader(props: {
  readonly currentRef: string;
  readonly path: string | undefined;
  readonly unsaved: number;
  readonly counts: SeverityCounts | undefined;
  readonly actions: ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRefName(props.currentRef);
  const archive = useOpenedArchive(props.currentRef);
  const title = t("editor.page.title");
  usePageTitle(title, props.currentRef, archive === undefined ? undefined : ref);
  const counts = props.counts;
  const findings =
    counts !== undefined && (counts.error > 0 || counts.warning > 0 || counts.info > 0);
  return (
    <div
      data-full-screen-header
      className="flex min-h-[56px] flex-none flex-wrap items-center gap-3 border-border border-b bg-surface px-4 py-2"
    >
      <h1 className="font-semibold text-base">{title}</h1>
      <span className="font-mono text-text-3 text-xs">{ref}</span>
      {props.path !== undefined && (
        <>
          <span aria-hidden="true" className="text-text-muted">
            ·
          </span>
          <span className="min-w-0 break-all font-mono text-[13px] text-text">{props.path}</span>
        </>
      )}
      {props.unsaved > 0 && (
        <span className="text-[13px] text-text-3">
          <span aria-hidden="true">●&nbsp;</span>
          {t("editor.fullScreen.unsaved", { count: props.unsaved })}
        </span>
      )}
      {findings && (
        <span className="inline-flex items-center gap-1.5 text-[13px] text-text-3">
          {t("editor.fullScreen.workingCopy")} <FindingChips counts={counts} />
        </span>
      )}
      <span className="flex-1" />
      <div className="flex flex-wrap items-center gap-2">{props.actions}</div>
    </div>
  );
}
