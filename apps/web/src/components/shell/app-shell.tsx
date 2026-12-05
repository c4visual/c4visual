import { useMatches, useRouter } from "@tanstack/react-router";
import { MenuIcon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "../ui/dialog";
import { CommandPalette } from "./command-palette";
import { CommandPaletteProvider, isPaletteShortcut } from "./command-palette-context";
import { EDITOR_PADDING_SECTIONS, fillsWindow, isFullScreen } from "./navigation";
import { NavigationCollapseProvider, useNavigationCollapse } from "./navigation-collapse";
import { ScreenFrame } from "./public-demo";
import { Sidebar } from "./sidebar";
import { TopBar } from "./top-bar";
import { useNarrowNavigation } from "./use-narrow-navigation";

/**
 * Sidebar, top bar, content and palette. Below 780px the navigation is a modal sheet opened from
 * the top bar; content starts without stacked navigation. The sheet holds the
 * wide sidebar's labelled entries (220px, icon and name), never the icon rail: on touch a
 * tooltip never shows. From 780px the sidebar is wide or the 64px rail as the user
 * collapsed it, on every page alike; the editor pages keep the Editor designs' 24px page
 * padding. The matrix pages fill the window (`fillsWindow`): the frame
 * is the window's height and `main` the room under the top bar, so the page never scrolls and the
 * matrix scrolls in what is left. The editor in full screen (`isFullScreen`, `?full=1`) has
 * neither sidebar nor top bar: `main` fills the window without padding, and the page draws its own
 * slim header. Only the slots go empty, so the page under `main` never remounts (Monaco keeps its
 * undo stack, cursor and focus).
 */
export function AppShell(props: { readonly currentRef: string; readonly children: ReactNode }) {
  return (
    <NavigationCollapseProvider>
      <Shell {...props} />
    </NavigationCollapseProvider>
  );
}

function Shell({
  currentRef,
  children,
}: {
  readonly currentRef: string;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const narrow = useNarrowNavigation();
  const { collapsed: rail, toggle } = useNavigationCollapse();
  const router = useRouter();
  const [navigationOpen, setNavigationOpen] = useState(false);
  const desktopNavigation = useId();
  const editorPadding = useMatches({
    select: (matches) =>
      matches.some((match) =>
        EDITOR_PADDING_SECTIONS.some((section) => match.routeId.startsWith(section)),
      ),
  });
  const full = useMatches({
    select: (matches) => matches.some(isFullScreen),
  });
  const fillsPage = useMatches({
    select: (matches) => matches.some(fillsWindow),
  });
  const fill = fillsPage || full;
  useEffect(() => {
    if (!navigationOpen) return;
    if (!narrow) {
      setNavigationOpen(false);
      return;
    }
    // Let the router handle the link before removing its tap target from the DOM.
    return router.subscribe("onResolved", () => setNavigationOpen(false));
  }, [navigationOpen, narrow, router]);
  return (
    <CommandPaletteProvider>
      <Dialog open={narrow && navigationOpen} onOpenChange={setNavigationOpen}>
        <a
          href="#content"
          className="sr-only z-50 rounded-lg bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          {t("shell.skipToContent")}
        </a>
        <ScreenFrame
          fill={fill}
          className={cn(
            "flex bg-page font-sans text-text",
            rail || narrow ? "flex-nowrap" : "flex-wrap",
          )}
        >
          {!narrow && !full && (
            <Sidebar
              id={desktopNavigation}
              currentRef={currentRef}
              rail={rail}
              onToggleRail={toggle}
            />
          )}
          <div
            className={cn(
              "flex min-w-0 shrink grow-[999] basis-[560px] flex-col",
              fill && "h-full min-h-0",
            )}
          >
            {!full && (
              <TopBar
                currentRef={currentRef}
                navigation={
                  narrow ? (
                    <DialogTrigger asChild>
                      <Button size="icon" aria-label={t("shell.nav.open")}>
                        <MenuIcon aria-hidden="true" className="size-5" strokeWidth={1.8} />
                      </Button>
                    </DialogTrigger>
                  ) : undefined
                }
              />
            )}
            <main
              id="content"
              tabIndex={-1}
              className={cn(
                "flex flex-col outline-none",
                fill && "min-h-0 flex-1",
                full
                  ? "gap-0 p-0"
                  : narrow
                    ? "gap-4 px-4 pt-4 pb-8"
                    : editorPadding
                      ? "gap-4 px-6 pt-6 pb-8"
                      : "gap-6 px-8 pt-7 pb-12",
              )}
            >
              {children}
            </main>
          </div>
        </ScreenFrame>
        <DialogContent
          aria-describedby={undefined}
          className="top-0 left-0 flex h-dvh max-h-none w-[220px] max-w-full translate-none flex-col overflow-hidden rounded-none border-y-0 border-l-0 bg-sidebar"
          onKeyDown={(event) => {
            // Keep the existing global palette shortcut; do not leave this sheet behind it.
            if (isPaletteShortcut(event.nativeEvent)) setNavigationOpen(false);
          }}
          onCloseAutoFocus={(event) => {
            // The narrow opener no longer exists after resizing. Do not steal another dialog's focus.
            if (
              !narrow &&
              (document.activeElement === null || document.activeElement === document.body)
            ) {
              const nav = document.getElementById(desktopNavigation);
              const current =
                nav?.querySelector<HTMLElement>("[aria-current='page']") ??
                nav?.querySelector<HTMLElement>("a[href]");
              if (current !== undefined && current !== null) {
                event.preventDefault();
                current.focus();
              }
            }
          }}
        >
          <DialogTitle className="sr-only">{t("shell.nav.label")}</DialogTitle>
          <div className="flex shrink-0 justify-end px-2 pt-2">
            <DialogClose asChild>
              <Button size="icon" aria-label={t("shell.nav.close")}>
                <XIcon aria-hidden="true" className="size-5" strokeWidth={1.8} />
              </Button>
            </DialogClose>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
            <Sidebar currentRef={currentRef} />
          </div>
        </DialogContent>
      </Dialog>
      <CommandPalette currentRef={currentRef} />
    </CommandPaletteProvider>
  );
}
