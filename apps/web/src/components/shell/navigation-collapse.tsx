import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { loadNavigationCollapsed, saveNavigationCollapsed } from "../../preferences/navigation";
import { useNarrowNavigation } from "./use-narrow-navigation";

interface NavigationCollapseValue {
  /** The user's setting: the sidebar shown as the 64px icon rail. */
  readonly collapsed: boolean;
  /**
   * False below 780px, where the compact navigation (menu button and sheet) takes the
   * sidebar's place and the setting does not apply.
   */
  readonly available: boolean;
  readonly toggle: () => void;
}

const NavigationCollapseContext = createContext<NavigationCollapseValue | null>(null);

/** True for Ctrl+B (Windows, Linux) and ⌘ B (macOS), as the palette's Ctrl/⌘ K. */
export function isNavigationShortcut(event: KeyboardEvent): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "b"
  );
}

/**
 * True where the focus keeps its own keys: a text field, editable text, the Monaco editor and
 * the BPMN modeler (its canvas and its label editing). Ctrl/⌘ B does not toggle the menu there.
 */
export function keepsOwnKeys(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return (
    target.closest(
      "input, textarea, select, [contenteditable]:not([contenteditable='false']), .monaco-editor, .bjs-container, .djs-container",
    ) !== null
  );
}

/**
 * The navigation's collapse setting for every page: read before the first render, so a
 * page opens at its width without a jump, stored per browser (`preferences/navigation.ts`), and
 * toggled by the sidebar's button, the palette and Ctrl/⌘ B outside text fields, Monaco and the
 * BPMN modeler. No page sets it on its own.
 */
export function NavigationCollapseProvider({ children }: { readonly children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(loadNavigationCollapsed);
  const available = !useNarrowNavigation();

  const toggle = useCallback(() => {
    setCollapsed((current) => {
      saveNavigationCollapsed(!current);
      return !current;
    });
  }, []);

  useEffect(() => {
    if (!available) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isNavigationShortcut(event) || keepsOwnKeys(event.target))
        return;
      event.preventDefault();
      toggle();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [available, toggle]);

  const value = useMemo(() => ({ collapsed, available, toggle }), [collapsed, available, toggle]);
  return <NavigationCollapseContext value={value}>{children}</NavigationCollapseContext>;
}

export function useNavigationCollapse(): NavigationCollapseValue {
  const value = useContext(NavigationCollapseContext);
  if (value === null) throw new Error("useNavigationCollapse needs a <NavigationCollapseProvider>");
  return value;
}
