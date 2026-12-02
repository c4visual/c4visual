// Tracks the drawing of the process editors a page mounts (`useDrawing`), so a test waits until
// the page has read and parsed the modeler's newest change: the drawing rests
// `DRAWING_DEBOUNCE_MS` before the page reads it (`saveXML`), then parses it, and on a busy CI
// runner that takes longer than `waitFor`'s one second together with the compile that follows. A
// test file wraps the hook in a module mock:
//
//   vi.mock("../src/features/process-edit/drawing", async (importOriginal) => {
//     const actual = await importOriginal<typeof import("../src/features/process-edit/drawing")>();
//     const { trackDrawing } = await import("./drawing-probe");
//     return { ...actual, useDrawing: trackDrawing(actual.useDrawing) };
//   });
//
// The page sends the parsed drawing on to its working copy in the same commit, so after
// `drawingSettled()` a test waits for that compile with `workingCopySettled()`. A file with a
// wait of its own (`process-edit-save.test.tsx`) reads `drawingsRead()` and `onDrawingChange`.
import { useEffect, useRef } from "react";
import type { useDrawing } from "../src/features/process-edit/drawing";
import { macrotask, until } from "./settle";

/** The mounted hooks whose drawing is not the parsed one of the modeler's newest change. */
const unread = new Set<object>();
const mounted = new Set<object>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of [...listeners]) listener();
}

/** Calls `listener` on every change of a tracked drawing; returns the unsubscribe. */
export function onDrawingChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The hook, unchanged, with whether its drawing lags behind the modeler's changes recorded. */
export function trackDrawing(hook: typeof useDrawing): typeof useDrawing {
  return (loadedXml, revision, read, baseXml) => {
    const drawing = hook(loadedXml, revision, read, baseXml);
    const self = useRef({}).current;
    // Unread until the drawing is parsed and is the one of the newest `revision`.
    const lagging = drawing === undefined || drawing.revision !== revision;
    useEffect(() => {
      mounted.add(self);
      if (lagging) unread.add(self);
      else unread.delete(self);
      changed();
    }, [self, lagging]);
    useEffect(
      () => () => {
        mounted.delete(self);
        unread.delete(self);
        changed();
      },
      [self],
    );
    return drawing;
  };
}

/** No mounted drawing lags behind the modeler (also true with no process editor mounted). */
export function drawingsRead(): boolean {
  return unread.size === 0;
}

function allRead(): boolean {
  return mounted.size > 0 && drawingsRead();
}

/**
 * Waits until a process editor is mounted and its drawing has caught up with every modeler change
 * (the debounce ran out, `saveXML` answered and the drawing parsed), and stays so for a turn of
 * the event loop. Only the test's timeout bounds the wait.
 */
export function drawingSettled(): Promise<void> {
  return until(async () => {
    for (;;) {
      await macrotask();
      if (allRead()) {
        await macrotask();
        if (allRead()) return;
        continue;
      }
      await new Promise<void>((resolve) => {
        const stop = onDrawingChange(() => {
          stop();
          resolve();
        });
      });
    }
  });
}
