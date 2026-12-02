/**
 * "Präsentieren" (Main and Capabilities designs; docs/product/views.md, "Presentation mode"): a
 * focus mode for workshops and design meetings (focus presentation, docs/design/README.md). Only
 * the diagram fills the screen: the page's other
 * content (header, KPI cards, filter row, legend, findings) is hidden (`invisible`, so it is
 * neither drawn, focusable nor read; dialogs and menus portalled into the frame stay visible),
 * and the diagram panel (`DiagramPanel`) covers the screen
 * with its canvas and a floating bar. The frame asks the browser to show it full screen
 * (Fullscreen API) where it may; where the browser refuses or cannot (an iPhone's Safari), the
 * focus layout applies inside the window, and the rest of the app is made `inert`. „Präsentation
 * beenden“ and Esc end it (full screen, the browser's Esc ends it, and so the focus mode).
 */
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";

interface Presentation {
  readonly active: boolean;
  readonly toggle: () => void;
  readonly end: () => void;
}

const PresentationContext = createContext<Presentation>({
  active: false,
  toggle: () => {},
  end: () => {},
});

function fullscreenSupported(element: HTMLElement): boolean {
  return document.fullscreenEnabled === true && typeof element.requestFullscreen === "function";
}

/**
 * Makes everything outside `element` inert (its ancestors' other children up to the body), for
 * the focus mode inside the window: the app's sidebar and top bar stay under the diagram, out of
 * the Tab order. Returns the undo; elements inert before stay inert.
 */
function inertOutside(element: HTMLElement): () => void {
  const changed: Element[] = [];
  for (
    let node: HTMLElement | null = element;
    node !== null && node !== node.ownerDocument.body;
    node = node.parentElement
  ) {
    for (const sibling of node.parentElement?.children ?? []) {
      if (sibling === node || sibling.hasAttribute("inert")) continue;
      sibling.setAttribute("inert", "");
      changed.push(sibling);
    }
  }
  return () => {
    for (const sibling of changed) sibling.removeAttribute("inert");
  };
}

/**
 * The part of a view page that is presented: the header, the KPIs, the diagram and the cards.
 * Outside a presentation it lays out like the shell's `<main>` (its gap). Presented, it is the
 * full-screen element and hides its content; the diagram panel inside it shows itself.
 */
export function PresentationFrame(props: { readonly children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  /** The control that started it, focused again at the end. */
  const opener = useRef<HTMLElement | null>(null);

  const end = useCallback(() => {
    setActive(false);
    if (frame.current !== null && document.fullscreenElement === frame.current) {
      void document.exitFullscreen().catch(() => {});
    }
  }, []);

  const start = useCallback(() => {
    const element = frame.current;
    if (element === null) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setActive(true);
    // A refusal (no user gesture, a policy) keeps the focus layout inside the window.
    if (fullscreenSupported(element)) void element.requestFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    // Leaving full screen (the browser's Esc) ends the focus mode; entering it changes nothing.
    let shown = false;
    const onChange = () => {
      const now = frame.current !== null && document.fullscreenElement === frame.current;
      if (shown && !now) setActive(false);
      shown = now;
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    const element = frame.current;
    if (!active || element === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) end();
    };
    document.addEventListener("keydown", onKeyDown);
    const undo = inertOutside(element);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      undo();
      const back = opener.current;
      opener.current = null;
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, [active, end]);

  const value = useMemo(
    () => ({ active, end, toggle: () => (active ? end() : start()) }),
    [active, end, start],
  );
  return (
    <PresentationContext.Provider value={value}>
      <div
        ref={frame}
        data-presenting={active ? "true" : undefined}
        className={cn("flex flex-col gap-[inherit]", active && "overflow-hidden bg-page text-text")}
      >
        {/* The content apart from the frame: dialogs and menus portalled into the full-screen
            frame (`usePortalContainer`) stay visible. */}
        <div
          data-presented-content
          className={cn("flex flex-col gap-[inherit]", active && "invisible")}
        >
          {props.children}
        </div>
      </div>
    </PresentationContext.Provider>
  );
}

/** Whether the page is being presented (false outside a `PresentationFrame`). */
export function usePresenting(): boolean {
  return useContext(PresentationContext).active;
}

/** Ends the presentation (the floating bar's „Präsentation beenden“). */
export function usePresentationEnd(): () => void {
  return useContext(PresentationContext).end;
}

/**
 * "Präsentieren": a secondary button in the page header's actions. It starts the presentation;
 * the floating bar's „Präsentation beenden“ ends it (the header is hidden meanwhile).
 */
export function PresentButton() {
  const { t } = useTranslation();
  const { toggle } = useContext(PresentationContext);
  return (
    <Button onClick={toggle} className="px-3.5 font-semibold">
      {t("explore.present.start")}
    </Button>
  );
}
