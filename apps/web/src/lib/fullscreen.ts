/**
 * Where the Radix primitives (dialog, dropdown menu, popover) portal their content. The browser
 * draws only the full-screen element and what is inside it, so during "Präsentieren" a
 * dialog or menu portalled into `document.body` would open invisibly, and a modal dialog's
 * `pointer-events: none` on the body would leave the presented page looking frozen. While an
 * element is full screen, the content goes into that element; otherwise into the body (Radix's
 * default, `undefined`).
 */
import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void): () => void {
  document.addEventListener("fullscreenchange", onChange);
  return () => document.removeEventListener("fullscreenchange", onChange);
}

function fullscreenElement(): HTMLElement | undefined {
  const element = typeof document === "undefined" ? null : document.fullscreenElement;
  return element instanceof HTMLElement ? element : undefined;
}

/** The portal container for overlay content: the full-screen element, if any. */
export function usePortalContainer(): HTMLElement | undefined {
  return useSyncExternalStore(subscribe, fullscreenElement, () => undefined);
}
