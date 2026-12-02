import { useMemo, useSyncExternalStore } from "react";

/** The window's inner size in CSS pixels. */
export interface WindowSize {
  readonly width: number;
  readonly height: number;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

const innerWidth = () => window.innerWidth;
const innerHeight = () => window.innerHeight;
const none = () => undefined;

/**
 * The window's inner size, kept up to date on resize (also when "Präsentieren" goes full screen);
 * `undefined` where there is no window. For sizes that follow the window but cannot be written in
 * CSS (a diagram's height).
 */
export function useWindowSize(): WindowSize | undefined {
  const width = useSyncExternalStore(subscribe, innerWidth, none);
  const height = useSyncExternalStore(subscribe, innerHeight, none);
  return useMemo(
    () => (width === undefined || height === undefined ? undefined : { width, height }),
    [width, height],
  );
}
