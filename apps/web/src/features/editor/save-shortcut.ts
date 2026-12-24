import { useEffect } from "react";
import { isSaveShortcut } from "./editor-files";

/** A Radix dialog of the page or the shell that is open (rendered only while open, with `data-state`). */
export const OPEN_DIALOG =
  '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]';

/**
 * Ctrl+S anywhere on the page saves, never the browser's "Save page" (in Monaco too: the capture
 * phase comes first): the Editor and the process editor. Not while a dialog is open (the save
 * dialog itself, "Neues Werkzeug", a leave question), and once per press: a held key's repeats
 * open nothing more.
 */
export function useSaveShortcut(save: () => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSaveShortcut(event)) return;
      event.preventDefault();
      if (event.repeat || document.querySelector(OPEN_DIALOG) !== null) return;
      save();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [save]);
}
