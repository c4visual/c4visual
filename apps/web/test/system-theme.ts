// The OS colour scheme for tests: jsdom has no `matchMedia`. The stub also prefers reduced motion,
// so a drill-down on the canvas fits at once in web tests; the motion itself is tested in
// packages/diagram-ui/test/canvas-drill.test.tsx.

let systemListeners: Array<() => void> = [];

/**
 * Replaces `matchMedia` so `(prefers-color-scheme: dark)` matches when `theme` is dark;
 * `(prefers-reduced-motion: reduce)` always matches.
 */
export function mockSystemTheme(theme: "light" | "dark"): void {
  systemListeners = [];
  const matches = theme === "dark";
  window.matchMedia = (query: string) =>
    ({
      matches:
        (query === "(prefers-color-scheme: dark)" && matches) ||
        query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addEventListener: (_: string, listener: () => void) => systemListeners.push(listener),
      removeEventListener: (_: string, listener: () => void) => {
        systemListeners = systemListeners.filter((other) => other !== listener);
      },
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}

/** Switches the mocked system theme and notifies the listeners, as the browser does. */
export function changeSystemTheme(theme: "light" | "dark"): void {
  const listeners = systemListeners;
  mockSystemTheme(theme);
  systemListeners = listeners;
  for (const listener of listeners) listener();
}
