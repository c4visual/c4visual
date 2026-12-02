/**
 * The mouse wheel over a diagram scrolls the page (the embedded-map pattern): a diagram
 * sits in a page that scrolls, so a plain wheel or a two-finger scroll over it must not zoom or
 * pan it. Zooming is a deliberate gesture: Ctrl + wheel (⌘ + wheel on Apple platforms), a
 * trackpad pinch (which browsers report as a wheel with `ctrlKey`), the zoom buttons and the
 * keys + / − / 0.
 *
 * `usePageWheel` keeps a plain wheel from the diagram library (React Flow's d3-zoom, bpmn-js's
 * ZoomScroll): a capture listener on the diagram area stops the event before it reaches their
 * listeners further in, and never prevents its default, so the browser scrolls the page. A wheel
 * with the zoom key passes through untouched and the library zooms as before. The first plain
 * wheel shows `WheelHint` for `WHEEL_HINT_DURATION`, then no hint for `WHEEL_HINT_PAUSE`.
 */
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import { useTranslate } from "../canvas/use-translate";
import { cx } from "../canvas/vocabulary";
import { browserIsApple } from "./platform";

/** How long the hint shows, in ms. */
export const WHEEL_HINT_DURATION = 1500;

/** From the start of one hint to the earliest start of the next, in ms. */
export const WHEEL_HINT_PAUSE = 5000;

/** The hint's fade, in ms (the `duration-150` of its classes); none with reduced motion. */
const WHEEL_HINT_FADE = 150;

/** `shown` while the hint is up, `leaving` while it fades out, `undefined` when there is none. */
export type WheelHintPhase = "shown" | "leaving" | undefined;

/**
 * Whether a wheel event is the zoom gesture: with Ctrl (also a trackpad pinch, on every
 * platform), or with ⌘ on Apple platforms.
 */
export function isZoomWheel(
  event: { readonly ctrlKey: boolean; readonly metaKey: boolean },
  apple: boolean,
): boolean {
  return event.ctrlKey || (apple && event.metaKey);
}

/**
 * While `enabled` (default), a wheel over `area` without the zoom key scrolls the page: it never
 * reaches the diagram inside and is never default-prevented. Returns the hint's phase for
 * `<WheelHint>`. Not enabled (a canvas where the page cannot scroll: "Präsentieren", a preview
 * that fills its window), every wheel reaches the diagram as before and there is no hint.
 */
export function usePageWheel(area: RefObject<HTMLElement | null>, enabled = true): WheelHintPhase {
  const [phase, setPhase] = useState<WheelHintPhase>(undefined);

  useEffect(() => {
    const element = area.current;
    if (element === null || !enabled) return;
    const apple = browserIsApple();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (run: () => void, delay: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        run();
      }, delay);
      timers.add(timer);
    };
    let quiet = false;
    const onWheel = (event: WheelEvent) => {
      if (isZoomWheel(event, apple)) return;
      // Capture phase, on an ancestor of the library's own listeners: they never see the event.
      event.stopPropagation();
      if (quiet) return;
      quiet = true;
      setPhase("shown");
      later(() => setPhase("leaving"), WHEEL_HINT_DURATION);
      later(() => setPhase(undefined), WHEEL_HINT_DURATION + WHEEL_HINT_FADE);
      later(() => {
        quiet = false;
      }, WHEEL_HINT_PAUSE);
    };
    // Passive: this listener never prevents the scroll.
    element.addEventListener("wheel", onWheel, { capture: true, passive: true });
    return () => {
      element.removeEventListener("wheel", onWheel, { capture: true });
      for (const timer of timers) clearTimeout(timer);
      setPhase(undefined);
    };
  }, [area, enabled]);

  return phase;
}

/**
 * The hint of `usePageWheel`, centred on the diagram area (its parent must be positioned): a
 * small light card naming the zoom gesture with the platform's key. Decoration for pointer
 * users (`aria-hidden`; the keyboard help and the zoom buttons name the other ways), it takes no
 * pointer events, so it never blocks the scroll. It fades in and out, not with reduced motion.
 */
export function WheelHint({ phase }: { readonly phase: WheelHintPhase }): ReactNode {
  const t = useTranslate();
  if (phase === undefined) return null;
  return (
    <div
      aria-hidden="true"
      data-wheel-hint={phase}
      className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4"
    >
      <span
        className={cx(
          "rounded-lg border border-border-control bg-surface px-3 py-1.5 text-center text-[13px] text-text-2 leading-5 shadow-sm transition-opacity duration-150 motion-reduce:transition-none starting:opacity-0",
          phase === "leaving" ? "opacity-0" : "opacity-100",
        )}
      >
        {t(browserIsApple() ? "canvas.wheelHint.apple" : "canvas.wheelHint.ctrl")}
      </span>
    </div>
  );
}

/**
 * The zoom a key asks for when the diagram has the focus: `+` (or `=`, the same key without
 * Shift) zooms in, `-` out, `0` shows the whole diagram. `undefined` for other keys, and with
 * Ctrl, ⌘ or Alt, which belong to the browser (its own page zoom) and the app's shortcuts.
 */
export function zoomKey(event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}): "in" | "out" | "fit" | undefined {
  if (event.ctrlKey || event.metaKey || event.altKey) return undefined;
  if (event.key === "+" || event.key === "=") return "in";
  if (event.key === "-") return "out";
  if (event.key === "0") return "fit";
  return undefined;
}
